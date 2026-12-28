import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  ArchivedDocumentCounts,
  ArchivedDocumentSort,
  HistoryAnchorRecord,
  PassageFileStore,
  PassageGroup,
  PassageQueueCounts,
  PassageQueueItem,
  PassageResult,
  PassageStateStore,
  ServiceReportCounts,
  ServiceReportRecord,
  ServiceReportStore,
} from './types';
import {
  parseServiceReport,
  serviceReportDocumentTerms,
  serviceReportIdempotencyKey,
} from './serviceReportParser';
import { buildServiceReportPackage, serviceReportPackageFileName, ServiceReportPackage } from './serviceReportPackage';
import { setBounded } from '../memoryLimits';

export const SESSION_SNAPSHOT_META_KEY = 'baileys-session-snapshot-v1';

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function md5Hex(buffer: Buffer): string {
  return crypto.createHash('md5').update(buffer).digest('hex');
}

/** SHA-256 + MD5 lendo o temporário em stream (sem Buffer do arquivo todo). */
export async function hashFile(filePath: string): Promise<{ sha256: string; md5: string; sizeBytes: number }> {
  const sha = crypto.createHash('sha256');
  const md5 = crypto.createHash('md5');
  let sizeBytes = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    const buf = chunk as Buffer;
    sizeBytes += buf.length;
    sha.update(buf);
    md5.update(buf);
  }
  return { sha256: sha.digest('hex'), md5: md5.digest('hex'), sizeBytes };
}

/** Nome seguro para pasta/arquivo no destino (sem separadores nem controle). */
export function sanitizeSegment(raw: string, fallback = 'sem-nome'): string {
  const clean = (raw || '')
    .normalize('NFKD')
    .replace(/[\\/:*?\"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return clean || fallback;
}

/** grupo/AAAA/MM/DD/arquivo — data da mensagem, fuso America/Sao_Paulo. */
export function buildRemotePath(groupName: string, receivedAtIso: string, fileName: string): string {
  const date = new Date(receivedAtIso);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return [
    sanitizeSegment(groupName, 'grupo'),
    get('year'),
    get('month'),
    get('day'),
    sanitizeSegment(fileName, 'arquivo'),
  ].join('/');
}

export interface IncomingMedia {
  messageId: string;
  groupJid: string;
  groupName: string;
  senderId: string;
  senderName: string;
  fileName: string;
  mimeType: string;
  receivedAt: string;
  rawMessageData?: unknown;
}

/**
 * Núcleo do fluxo de passagem.
 *
 * Regras que não podem quebrar:
 * 1. O evento é registrado no banco externo ANTES do download.
 * 2. O temporário do Render só é apagado depois do upload confirmado
 *    (tamanho e MD5 conferidos; SHA-256 fica gravado no banco).
 * 3. Reenvio/retry da mesma mensagem não duplica arquivo nem registro.
 * 4. Falha de upload deixa o item PENDENTE com erro visível — nunca some
 *    em silêncio e nunca apaga a única cópia antes da confirmação.
 */
export class PassageService {
  private historyAnchorCache = new Map<string, HistoryAnchorRecord>();

  constructor(
    private state: PassageStateStore,
    private files: PassageFileStore,
    private tempDir: string
  ) {}

  async init(): Promise<void> {
    fs.mkdirSync(this.tempDir, { recursive: true });
    await this.state.init();
  }

  async markGroup(group: PassageGroup): Promise<void> {
    await this.state.upsertGroup(group);
  }

  /** Whitelist lida do banco externo: sobrevive a restart/hibernação. */
  async authorizedGroups(): Promise<PassageGroup[]> {
    return (await this.state.listGroups()).filter((g) => g.status === 'ATIVO');
  }


  /** Âncora de histórico por grupo (chave da mensagem mais recente/mais antiga conhecida). */
  async getHistoryAnchor(
    groupJid: string,
    kind: 'newest' | 'oldest'
  ): Promise<HistoryAnchorRecord | undefined> {
    const cacheKey = `${kind}:${groupJid}`;
    const cached = this.historyAnchorCache.get(cacheKey);
    if (cached) return cached;

    const raw = await this.state.getMeta(`history_anchor_${kind}:${groupJid}`);
    if (raw) {
      try {
        const anchor = JSON.parse(raw) as HistoryAnchorRecord;
        setBounded(this.historyAnchorCache, cacheKey, anchor, 128);
        return anchor;
      } catch { /* cai para fallback */ }
    }

    // Neon: uma consulta filtrada por grupo, LIMIT 1, sem raw/payload.
    // O fallback em memória só resta para stores de teste/legados.
    let anchor: HistoryAnchorRecord | undefined;
    if (typeof this.state.findHistoryAnchor === 'function') {
      anchor = await this.state.findHistoryAnchor(groupJid, kind).catch(() => undefined);
    } else {
      const queue = (await this.state.listQueueItems().catch(() => []))
        .filter((i) => i.groupJid === groupJid)
        .map((i) => ({ id: i.messageId, participant: i.senderId || undefined, at: +new Date(i.receivedAt) }));
      const reports = typeof (this.state as any).listServiceReports === 'function'
        ? ((await (this.state as any).listServiceReports().catch(() => [])) as any[])
            .filter((r) => r.groupJid === groupJid)
            .map((r) => ({ id: r.messageId, participant: r.senderId || undefined, at: +new Date(r.receivedAt) }))
        : [];
      const all = [...queue, ...reports].filter((x) => x.id && x.at > 0)
        .sort((a, b) => a.at - b.at);
      if (all.length) {
        const it = kind === 'newest' ? all[all.length - 1] : all[0];
        anchor = {
          id: it.id,
          fromMe: false,
          participant: it.participant,
          timestampSec: Math.floor(it.at / 1000),
        };
      }
    }
    if (anchor) setBounded(this.historyAnchorCache, cacheKey, anchor, 128);
    return anchor;
  }

  async setHistoryAnchor(
    groupJid: string,
    kind: 'newest' | 'oldest',
    anchor: HistoryAnchorRecord
  ): Promise<void> {
    const cur = await this.getHistoryAnchor(groupJid, kind).catch(() => undefined);
    if (cur) {
      if (kind === 'newest' && cur.timestampSec >= anchor.timestampSec) return;
      if (kind === 'oldest' && cur.timestampSec <= anchor.timestampSec) return;
    }
    await this.state.setMeta(`history_anchor_${kind}:${groupJid}`, JSON.stringify(anchor));
    setBounded(this.historyAnchorCache, `${kind}:${groupJid}`, anchor, 128);
  }

  async processMedia(
    media: IncomingMedia,
    download: () => Promise<Buffer>
  ): Promise<PassageResult> {
    return this.processMediaInternal(media, async (tempPath) => {
      const buffer = await download();
      if (!buffer || buffer.length === 0) throw new Error('Download retornou buffer vazio.');
      fs.mkdirSync(this.tempDir, { recursive: true });
      fs.writeFileSync(tempPath, buffer);
    });
  }

  /** Produção: download em stream direto para o temporário, sem Buffer inteiro. */
  async processMediaToFile(
    media: IncomingMedia,
    downloadToFile: (tempPath: string) => Promise<void>
  ): Promise<PassageResult> {
    return this.processMediaInternal(media, downloadToFile);
  }

  private async processMediaInternal(
    media: IncomingMedia,
    downloadToFile: (tempPath: string) => Promise<void>
  ): Promise<PassageResult> {
    const now = new Date().toISOString();
    const registered = await this.state.registerReceived({
      messageId: media.messageId,
      groupJid: media.groupJid,
      groupName: media.groupName,
      senderId: media.senderId,
      senderName: media.senderName,
      fileName: media.fileName,
      mimeType: media.mimeType,
      receivedAt: media.receivedAt,
      status: 'RECEBIDO',
      attempts: 0,
      rawMessageData: media.rawMessageData,
      createdAt: now,
      updatedAt: now,
    });

    if (registered.status === 'ARQUIVADO') {
      return {
        messageId: media.messageId,
        status: 'ARQUIVADO',
        sha256: registered.sha256 || undefined,
        sizeBytes: registered.sizeBytes || undefined,
        remotePath: registered.remotePath || undefined,
        remoteId: registered.remoteId || undefined,
        deduplicated: true,
      };
    }

    const attempt = (registered.attempts || 0) + 1;
    await this.state.updateQueueItem(media.messageId, {
      status: 'BAIXANDO',
      attempts: attempt,
      updatedAt: new Date().toISOString(),
    });

    const tempPath = path.join(
      this.tempDir,
      `${sanitizeSegment(media.messageId, 'msg')}-${sanitizeSegment(media.fileName, 'arquivo')}`
    );

    // Fase do erro separa download (WhatsApp) de upload (destino): só
    // upload vira pendente que retoma sozinho; download tem retry limitado.
    let phase: 'DOWNLOAD' | 'UPLOAD' = 'DOWNLOAD';
    try {
      // Retry após falha de upload reusa o temporário preservado: a mídia
      // pode ter expirado no WhatsApp, e a única cópia está aqui.
      const hasTemp = fs.existsSync(tempPath) && fs.statSync(tempPath).size > 0;
      if (hasTemp) phase = 'UPLOAD';
      if (!hasTemp) {
        fs.mkdirSync(this.tempDir, { recursive: true });
        await downloadToFile(tempPath);
      }
      phase = 'UPLOAD';
      const { sha256, md5, sizeBytes } = await hashFile(tempPath);
      if (sizeBytes === 0) {
        throw new Error('Download retornou arquivo vazio.');
      }
      const remotePath = buildRemotePath(media.groupName, media.receivedAt, media.fileName);
      const idempotencyKey = `${media.messageId}:${sha256}`;

      await this.state.updateQueueItem(media.messageId, {
        sha256,
        sizeBytes,
        remotePath,
        updatedAt: new Date().toISOString(),
      });

      const stored = this.files.putFileIfAbsent
        ? await this.files.putFileIfAbsent({
            idempotencyKey,
            remotePath,
            filePath: tempPath,
            sizeBytes,
            mimeType: media.mimeType || 'application/octet-stream',
          })
        : await this.files.putIfAbsent({
            idempotencyKey,
            remotePath,
            buffer: fs.readFileSync(tempPath),
            mimeType: media.mimeType || 'application/octet-stream',
          });

      // Confirmação antes de apagar: tamanho sempre; MD5 quando o destino expõe.
      if (stored.sizeBytes !== sizeBytes) {
        throw new Error(
          `Tamanho divergente no destino: esperado ${sizeBytes}, recebido ${stored.sizeBytes}.`
        );
      }
      if (stored.md5 && stored.md5.toLowerCase() !== md5) {
        throw new Error('MD5 divergente no destino; temporário preservado para nova tentativa.');
      }

      await this.state.updateQueueItem(media.messageId, {
        status: 'ARQUIVADO',
        remoteId: stored.remoteId,
        remotePath: stored.remotePath,
        lastError: null,
        updatedAt: new Date().toISOString(),
      });

      // Só agora o temporário do Render pode sair.
      try { fs.unlinkSync(tempPath); } catch { /* já removido */ }

      return {
        messageId: media.messageId,
        status: 'ARQUIVADO',
        sha256,
        sizeBytes,
        remotePath: stored.remotePath,
        remoteId: stored.remoteId,
        deduplicated: stored.alreadyExisted,
      };
    } catch (err: any) {
      const raw = err?.message || String(err);
      const message =
        phase === 'DOWNLOAD'
          ? `Falha no download do WhatsApp: ${raw}`
          : `Falha no arquivamento definitivo (upload): ${raw}`;
      // PENDENTE visível e retomável; temporário NÃO é apagado aqui.
      await this.state.updateQueueItem(media.messageId, {
        status: 'PENDENTE',
        lastError: message,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
      return {
        messageId: media.messageId,
        status: 'PENDENTE',
        deduplicated: false,
        error: message,
        errorKind: phase,
      };
    }
  }

  /**
   * Texto de grupo autorizado: se tiver cara de relatório de atendimento,
   * normaliza, liga aos documentos arquivados da mesma OS/HILs e persiste
   * na fila de envio para a Passagem de Serviço (pacote exportável, sem
   * integração direta). Conversa comum devolve null e nada é gravado.
   */
  async captureTextMessage(input: {
    messageId: string;
    groupJid: string;
    groupName: string;
    senderId: string;
    senderName: string;
    receivedAt: string;
    text: string;
  }): Promise<{ record: ServiceReportRecord; deduplicated: boolean } | null> {
    const parsed = parseServiceReport(input.text);
    if (!parsed.isServiceReport) return null;
    const store = this.state as Partial<ServiceReportStore>;
    if (typeof store.upsertServiceReport !== 'function') {
      throw new Error('Estado externo sem suporte a registros de texto (ServiceReportStore).');
    }
    const linkedDocuments =
      typeof store.findArchivedDocuments === 'function'
        ? await store.findArchivedDocuments(
            input.groupJid,
            serviceReportDocumentTerms(parsed)
          ).catch(() => [])
        : [];
    const { rawText: _raw, ...payload } = parsed;
    const now = new Date().toISOString();
    return store.upsertServiceReport({
      idempotencyKey: serviceReportIdempotencyKey(parsed, input.messageId),
      messageId: input.messageId,
      groupJid: input.groupJid,
      groupName: input.groupName,
      senderId: input.senderId,
      senderName: input.senderName,
      receivedAt: input.receivedAt,
      serviceOrder: parsed.serviceOrder,
      reportDate: parsed.date,
      registration: parsed.registration,
      status: parsed.issues.length > 0 ? 'REVISAO' : 'PENDENTE_ENVIO',
      payload: payload as unknown as Record<string, unknown>,
      rawText: input.text,
      issues: parsed.issues,
      linkedDocuments,
      createdAt: now,
      updatedAt: now,
    });
  }

  /** Pacote JSON dos registros aguardando envio/revisão, para importar na Passagem. */
  async exportServiceReportPackage(): Promise<ServiceReportPackage> {
    const store = this.state as Partial<ServiceReportStore>;
    if (typeof store.listServiceReports !== 'function') {
      throw new Error('Estado externo sem suporte a registros de texto (ServiceReportStore).');
    }
    const records = (
      typeof store.listServiceReportsForPackage === 'function'
        ? await store.listServiceReportsForPackage()
        : [
            ...(await store.listServiceReports('PENDENTE_ENVIO')),
            ...(await store.listServiceReports('REVISAO')),
          ]
    ).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
    return buildServiceReportPackage(records);
  }

  /** Contagem dos textos aguardando a Passagem (sem expor conteúdo). */
  async serviceReportCounts(): Promise<ServiceReportCounts> {
    const store = this.state as Partial<ServiceReportStore>;
    if (typeof store.countServiceReports === 'function') {
      return store.countServiceReports();
    }
    // Fallback só para stores de teste/legados; Neon usa COUNT SQL.
    const pkg = await this.exportServiceReportPackage();
    return { ...pkg.counts, total: pkg.count };
  }

  /**
   * Salva o pacote qualiarchive-passagem-v1 no Drive (pasta
   * "Passagem de Servico/pacotes" dentro da raiz QualiArchive), com
   * tamanho/MD5 conferidos. Idempotente pelo packageId: salvar de novo
   * sem texto novo não duplica arquivo. Os registros NÃO viram ENVIADO
   * aqui — isso só com o recibo da Passagem; a dedupe lá é pela
   * idempotencyKey de cada registro. Verificação é do PCP, na Passagem.
   */
  async saveServiceReportPackageToDrive(): Promise<{
    packageId: string;
    count: number;
    counts: { pendenteEnvio: number; revisao: number };
    fileName: string;
    remotePath: string;
    remoteId: string;
    sizeBytes: number;
    alreadyExisted: boolean;
  }> {
    const pkg = await this.exportServiceReportPackage();
    const fileName = serviceReportPackageFileName(new Date(pkg.generatedAt));
    // JSON compacto: pacote cumulativo não precisa de indentação na RAM/Drive.
    const buffer = Buffer.from(JSON.stringify(pkg), 'utf8');
    const remotePath = `Passagem de Servico/pacotes/${fileName}`;
    const stored = await this.files.putIfAbsent({
      // v4: saudação/intro não vira empresa + aliases CMA CGM; força arquivo novo
      // em vez de reconhecer o pacote antigo com empresa errada.
      idempotencyKey: `passagem-pacote:v4:${pkg.packageId}`,
      remotePath,
      buffer,
      mimeType: 'application/json',
    });
    if (!stored.alreadyExisted) {
      if (stored.sizeBytes !== buffer.length) {
        throw new Error(`Tamanho divergente no Drive: esperado ${buffer.length}, recebido ${stored.sizeBytes}.`);
      }
      if (stored.md5 && stored.md5.toLowerCase() !== md5Hex(buffer)) {
        throw new Error('MD5 divergente no Drive; pacote não confirmado.');
      }
    }
    return {
      packageId: pkg.packageId,
      count: pkg.count,
      counts: pkg.counts,
      fileName: stored.remotePath.split('/').pop() || fileName,
      remotePath: stored.remotePath,
      remoteId: stored.remoteId,
      sizeBytes: stored.sizeBytes,
      alreadyExisted: stored.alreadyExisted,
    };
  }

  async listAllGroups(): Promise<PassageGroup[]> {
    return this.state.listGroups();
  }

  async getQueueItem(messageId: string): Promise<PassageQueueItem | undefined> {
    return this.state.getQueueItem(messageId);
  }

  /** Arquivos já arquivados no destino definitivo (página recente da tela). */
  async listArchivedDocuments(
    limit = 200,
    offset = 0,
    sort: ArchivedDocumentSort = 'message'
  ): Promise<PassageQueueItem[]> {
    if (typeof this.state.listArchivedDocuments === 'function') {
      return this.state.listArchivedDocuments(limit, offset, sort);
    }
    const items = await this.state.listQueueItems('ARQUIVADO', { limit: 1000 });
    const key = (i: PassageQueueItem) => (sort === 'capture' ? i.updatedAt : i.receivedAt);
    return items
      .sort((a, b) => +new Date(key(b)) - +new Date(key(a)))
      .slice(offset, offset + limit);
  }

  async countArchivedDocuments(
    excludeMessageIds: string[] = []
  ): Promise<ArchivedDocumentCounts> {
    if (typeof this.state.countArchivedDocuments === 'function') {
      return this.state.countArchivedDocuments(excludeMessageIds);
    }
    const excluded = new Set(excludeMessageIds);
    const archived = (await this.state.listQueueItems('ARQUIVADO', { limit: 1000 }))
      .filter((item) => !excluded.has(item.messageId));
    const byGroup: Record<string, number> = {};
    for (const item of archived) byGroup[item.groupJid] = (byGroup[item.groupJid] || 0) + 1;
    return { total: archived.length, byGroup };
  }

  async getArchivedDocument(messageId: string): Promise<PassageQueueItem | undefined> {
    if (typeof this.state.getArchivedDocument === 'function') {
      return this.state.getArchivedDocument(messageId);
    }
    const item = await this.state.getQueueItem(messageId);
    return item?.status === 'ARQUIVADO' ? item : undefined;
  }

  async isArchived(messageId: string): Promise<boolean> {
    if (typeof this.state.isArchived === 'function') {
      return this.state.isArchived(messageId);
    }
    return (await this.state.getQueueItem(messageId))?.status === 'ARQUIVADO';
  }

  async restoreSession(authDir: string, keyBase64: string | undefined): Promise<boolean> {
    return restoreSessionSnapshot(this.state, authDir, keyBase64);
  }

  async saveSession(authDir: string, keyBase64: string | undefined): Promise<void> {
    await saveSessionSnapshot(this.state, authDir, keyBase64);
  }

  async clearSession(): Promise<void> {
    await this.state.setMeta(SESSION_SNAPSHOT_META_KEY, '');
  }

  /** Fila agregada; SQL no Neon, fallback por lista limitada em teste/local. */
  async queueCounts(): Promise<PassageQueueCounts> {
    if (typeof this.state.queueCounts === 'function') return this.state.queueCounts();
    const items = await this.state.listQueueItems(undefined, { limit: 1000 });
    let lastArchivedAt: string | null = null;
    for (const item of items) {
      if (item.status === 'ARQUIVADO' && (!lastArchivedAt || item.updatedAt > lastArchivedAt)) {
        lastArchivedAt = item.updatedAt;
      }
    }
    return {
      total: items.length,
      queued: items.filter((i) => i.status === 'RECEBIDO' || i.status === 'PENDENTE').length,
      downloading: items.filter((i) => i.status === 'BAIXANDO').length,
      preserved: items.filter((i) => i.status === 'ARQUIVADO').length,
      failed: items.filter((i) => i.status === 'ERRO').length,
      pendingRetry: items.filter(
        (i) => (i.status === 'RECEBIDO' || i.status === 'PENDENTE') && i.lastError
      ).length,
      lastArchivedAt,
    };
  }

  async pendingItems(limit = 1000): Promise<PassageQueueItem[]> {
    if (typeof this.state.listPendingQueueItems === 'function') {
      return this.state.listPendingQueueItems(limit);
    }
    const pending = await this.state.listQueueItems('PENDENTE', { limit });
    const received = await this.state.listQueueItems('RECEBIDO', { limit });
    const downloading = await this.state.listQueueItems('BAIXANDO', { limit });
    return [...pending, ...received, ...downloading].slice(0, limit);
  }
}

// ---------------------------------------------------------------------------
// Snapshot criptografado da sessão do WhatsApp (pasta de auth do Baileys)
// ---------------------------------------------------------------------------

function sessionKeyFromEnv(raw: string | undefined): Buffer {
  if (!raw) {
    throw new Error(
      'QUALIARCHIVE_SESSION_KEY ausente. Gere 32 bytes aleatórios em base64 e ' +
      'guarde só em variável de ambiente do Render (nunca no Git/Drive/log).'
    );
  }
  const key = Buffer.from(raw.trim(), 'base64');
  if (key.length !== 32) {
    throw new Error('QUALIARCHIVE_SESSION_KEY deve ser base64 de exatamente 32 bytes (AES-256).');
  }
  return key;
}

/** Hash determinístico do conteúdo da sessão; ciphertext muda a cada IV. */
export function sessionSnapshotFingerprint(authDir: string): string {
  const hash = crypto.createHash('sha256');
  for (const name of fs.readdirSync(authDir).sort()) {
    const full = path.join(authDir, name);
    if (!fs.statSync(full).isFile()) continue;
    hash.update(name);
    hash.update('\0');
    hash.update(fs.readFileSync(full));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function encryptSessionSnapshot(authDir: string, keyBase64: string | undefined): string {
  const key = sessionKeyFromEnv(keyBase64);
  const files: Record<string, string> = {};
  for (const name of fs.readdirSync(authDir)) {
    const full = path.join(authDir, name);
    if (fs.statSync(full).isFile()) {
      files[name] = fs.readFileSync(full).toString('base64');
    }
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify({ v: 1, files }), 'utf8'),
    cipher.final(),
  ]);
  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: ciphertext.toString('base64'),
  });
}

export function decryptSessionSnapshot(
  snapshot: string,
  authDir: string,
  keyBase64: string | undefined
): number {
  const key = sessionKeyFromEnv(keyBase64);
  const parsed = JSON.parse(snapshot);
  if (parsed?.alg !== 'aes-256-gcm') throw new Error('Snapshot de sessão em formato desconhecido.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  const { files } = JSON.parse(plain) as { files: Record<string, string> };
  fs.mkdirSync(authDir, { recursive: true });
  let restored = 0;
  for (const [name, base64] of Object.entries(files)) {
    // Só nome de arquivo simples: snapshot nunca escreve fora da pasta de auth.
    const safeName = path.basename(name);
    fs.writeFileSync(path.join(authDir, safeName), Buffer.from(base64, 'base64'));
    restored++;
  }
  return restored;
}

export async function saveSessionSnapshot(
  state: PassageStateStore,
  authDir: string,
  keyBase64: string | undefined
): Promise<void> {
  await state.setMeta(SESSION_SNAPSHOT_META_KEY, encryptSessionSnapshot(authDir, keyBase64));
}

/** true se havia snapshot e ele foi restaurado; QR continua sendo o fallback. */
export async function restoreSessionSnapshot(
  state: PassageStateStore,
  authDir: string,
  keyBase64: string | undefined
): Promise<boolean> {
  const snapshot = await state.getMeta(SESSION_SNAPSHOT_META_KEY);
  if (!snapshot) return false;
  decryptSessionSnapshot(snapshot, authDir, keyBase64);
  return true;
}
