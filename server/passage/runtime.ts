import fs from 'fs';
import path from 'path';
import { CONFIG } from '../config';
import { DriveFileStore } from './driveFileStore';
import { NeonStateStore } from './neonStateStore';
import {
  IncomingMedia,
  PassageService,
  SESSION_SNAPSHOT_META_KEY,
  sessionSnapshotFingerprint,
} from './passageService';
import {
  ArchivedDocumentCounts,
  ArchivedDocumentSort,
  PassageQueueItem,
  PassageResult,
} from './types';
import { setBounded } from '../memoryLimits';

export const ARCHIVED_CACHE_TTL_MS = 5 * 60_000;
export const SESSION_SNAPSHOT_DEBOUNCE_MS = 10_000;
export const PACKAGE_SAVE_DEBOUNCE_MS = 120_000;

/**
 * Ligação do núcleo de passagem ao servidor/conector.
 *
 * - PASSAGE_MODE desligado/ausente: estado 'off', nada muda no fluxo atual.
 * - PASSAGE_MODE=on com credencial faltando/inválida: estado 'error' com os
 *   NOMES das variáveis faltantes (nunca valores). O servidor avisa de forma
 *   clara uma vez, segue no fluxo local e NÃO apaga whitelist/arquivos nem
 *   entra em loop de restart.
 * - PASSAGE_MODE=on completo: na subida restaura whitelist e snapshot
 *   criptografado da sessão do estado externo, e a fila de preservação
 *   arquiva pela passagem (ver preservationQueue).
 */

export interface PassageLocalGroup {
  jid: string;
  name: string;
  status: 'ATIVO' | 'INATIVO';
  authorized?: boolean;
}

/** Superfície mínima do banco local usada pela ligação (injetável em teste). */
export interface PassageLocalDb {
  getGroups(): PassageLocalGroup[];
  addGroup(name: string, description?: string, jid?: string): unknown;
  updateGroup(
    idOrJid: string,
    updates: { name?: string; status?: 'ATIVO' | 'INATIVO' }
  ): Promise<unknown> | unknown;
  addLog?(entry: { step: string; message: string; level: 'INFO' | 'WARN' | 'ERROR' | 'SUCCESS' }): unknown;
}

export interface PassageInitSummary {
  groupsRestored: number;
  groupsPushed: number;
  sessionRestored: boolean;
  pending: PassageQueueItem[];
}

const REQUIRED_ENV = [
  'DATABASE_URL',
  'GOOGLE_DRIVE_CLIENT_ID',
  'GOOGLE_DRIVE_CLIENT_SECRET',
  'GOOGLE_DRIVE_REFRESH_TOKEN',
  'QUALIARCHIVE_SESSION_KEY',
] as const;

/** Nomes das variáveis faltantes/inválidas (nunca os valores). */
export function passageMissingEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const missing: string[] = [];
  for (const name of REQUIRED_ENV) {
    if (!env[name] || !String(env[name]).trim()) missing.push(name);
  }
  const key = env.QUALIARCHIVE_SESSION_KEY;
  if (key && key.trim() && Buffer.from(key.trim(), 'base64').length !== 32) {
    missing.push('QUALIARCHIVE_SESSION_KEY (deve ser base64 de 32 bytes)');
  }
  return missing;
}

export function isPassageModeOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.PASSAGE_MODE || '').trim().toLowerCase() === 'on';
}

export class PassageRuntime {
  private initPromise: Promise<PassageInitSummary> | null = null;
  private snapshotTimer: NodeJS.Timeout | null = null;
  private snapshotInFlight = false;
  private snapshotDirtyDir: string | null = null;
  private lastSavedSessionFingerprint: string | null = null;
  public lastInitError: string | null = null;

  constructor(
    private service: PassageService,
    private sessionKey: string | undefined,
    private localDb: PassageLocalDb
  ) {}

  /**
   * Subida: restaura whitelist (estado externo vence para JIDs conhecidos;
   * grupos só locais são empurrados para fora na primeira vez) e o snapshot
   * da sessão quando não há credencial local. Idempotente por processo:
   * uma falha não vira loop — fica registrada e o fluxo local continua.
   */
  init(authDir: string): Promise<PassageInitSummary> {
    if (!this.initPromise) {
      this.initPromise = this.doInit(authDir).catch((err: any) => {
        this.lastInitError = err?.message || String(err);
        throw err;
      });
    }
    return this.initPromise;
  }

  private async doInit(authDir: string): Promise<PassageInitSummary> {
    await this.service.init();

    const external = await this.service.listAllGroups();
    const externalByJid = new Map(external.map((g) => [g.jid, g]));
    const localByJid = new Map(this.localDb.getGroups().map((g) => [g.jid, g]));
    let groupsRestored = 0;
    let groupsPushed = 0;

    for (const group of external) {
      const local = localByJid.get(group.jid);
      if (group.status === 'ATIVO') {
        if (!local || local.status !== 'ATIVO' || local.authorized === false) {
          await this.localDb.addGroup(group.name, 'Restaurado do estado externo (passagem)', group.jid);
          groupsRestored++;
        }
      } else if (local && local.status === 'ATIVO') {
        await this.localDb.updateGroup(group.jid, { status: 'INATIVO' });
        groupsRestored++;
      }
    }
    // Primeira ligação: whitelist que só existia local passa a morar fora.
    for (const local of this.localDb.getGroups()) {
      if (!externalByJid.has(local.jid)) {
        await this.service.markGroup({
          jid: local.jid,
          name: local.name,
          status: local.status === 'ATIVO' && local.authorized !== false ? 'ATIVO' : 'INATIVO',
          updatedAt: new Date().toISOString(),
        });
        groupsPushed++;
      }
    }

    // Sessão: só restaura se não há credencial local (não sobrescreve uma
    // sessão viva com snapshot mais velho; 405/logout limpam o local e a
    // restauração não se repete neste processo — sem loop).
    let sessionRestored = false;
    const credsPath = path.join(authDir, 'creds.json');
    if (!fs.existsSync(credsPath) || fs.statSync(credsPath).size === 0) {
      sessionRestored = await this.service.restoreSession(authDir, this.sessionKey);
    }

    const pending = await this.service.pendingItems();
    const summary = { groupsRestored, groupsPushed, sessionRestored, pending };
    console.log(
      `[Passagem] Estado externo restaurado: ${groupsRestored} grupo(s) restaurado(s), ` +
      `${groupsPushed} empurrado(s), sessão ${sessionRestored ? 'restaurada do snapshot' : 'local/ausente (QR se preciso)'}, ` +
      `${pending.length} item(ns) pendente(s).`
    );
    this.localDb.addLog?.({
      step: 'PASSAGEM_RESTAURADA',
      message: `Fluxo de passagem ativo: whitelist restaurada do estado externo (${groupsRestored} grupo(s)), sessão ${sessionRestored ? 'restaurada sem QR (a confirmar na conexão)' : 'sem snapshot válido — QR pode ser pedido'}, ${pending.length} pendente(s) visível(is).`,
      level: 'SUCCESS',
    });
    return summary;
  }

  /** Empurra a whitelist local atual para o estado externo (após marcar/desmarcar grupo). */
  async syncLocalWhitelist(): Promise<void> {
    const localJids = new Set(this.localDb.getGroups().map((g) => g.jid));
    // Grupo excluído localmente não pode ressuscitar na próxima subida.
    for (const external of await this.service.listAllGroups()) {
      if (!localJids.has(external.jid) && external.status === 'ATIVO') {
        await this.service.markGroup({ ...external, status: 'INATIVO', updatedAt: new Date().toISOString() });
      }
    }
    for (const local of this.localDb.getGroups()) {
      await this.service.markGroup({
        jid: local.jid,
        name: local.name,
        status: local.status === 'ATIVO' && local.authorized !== false ? 'ATIVO' : 'INATIVO',
        updatedAt: new Date().toISOString(),
      });
    }
  }

  /**
   * Arquiva pelo fluxo de passagem. O download só é chamado se não houver
   * temporário preservado de uma tentativa anterior (retry pós-falha de
   * upload não depende de a mídia ainda existir no WhatsApp).
   */
  async archive(media: IncomingMedia, download: () => Promise<Buffer>): Promise<PassageResult> {
    const result = await this.service.processMedia(media, download);
    // Recém-arquivado não fica escondido pelo cache de 5 minutos.
    if (result.status === 'ARQUIVADO') this.invalidateArchivedCache();
    return result;
  }

  /** Produção: mídia em stream para temporário, sem Buffer inteiro na RAM. */
  async archiveToFile(
    media: IncomingMedia,
    downloadToFile: (tempPath: string) => Promise<void>
  ): Promise<PassageResult> {
    const result = await this.service.processMediaToFile(media, downloadToFile);
    if (result.status === 'ARQUIVADO') this.invalidateArchivedCache();
    return result;
  }

  /** true se a mensagem já está arquivada fora — reenvio não rebaixa nem duplica. */
  async isArchived(messageId: string): Promise<boolean> {
    return this.service.isArchived(messageId);
  }

  async pendingItems(): Promise<PassageQueueItem[]> {
    return this.service.pendingItems();
  }

  private queueCountsCache: { at: number; counts: Awaited<ReturnType<PassageService['queueCounts']>> } | null = null;

  /** Fila agregada com cache de 60s: health frequente não martela o Neon. */
  async queueCounts() {
    if (this.queueCountsCache && Date.now() - this.queueCountsCache.at < 60_000) {
      return this.queueCountsCache.counts;
    }
    const counts = await this.service.queueCounts();
    this.queueCountsCache = { at: Date.now(), counts };
    return counts;
  }

  private archivedCache = new Map<
    string,
    { at: number; items: PassageQueueItem[] }
  >();
  private archivedInFlight = new Map<string, Promise<PassageQueueItem[]>>();
  private archivedCountsCache: {
    at: number;
    key: string;
    counts: ArchivedDocumentCounts;
  } | null = null;
  private archivedCountsInFlight: {
    key: string;
    promise: Promise<ArchivedDocumentCounts>;
  } | null = null;

  invalidateArchivedCache(): void {
    this.archivedCache.clear();
    this.archivedCountsCache = null;
  }

  /**
   * Página recente de arquivados para a tela. Cache de 5 minutos +
   * invalidação imediata ao arquivar: polling da UI não martela o Neon,
   * mas arquivo novo aparece na próxima consulta após o arquivamento.
   */
  async archivedDocuments(
    limit = 200,
    offset = 0,
    sort: ArchivedDocumentSort = 'message'
  ): Promise<PassageQueueItem[]> {
    const safeLimit = Math.min(500, Math.max(1, Math.floor(limit) || 200));
    const safeOffset = Math.max(0, Math.floor(offset) || 0);
    const key = `${safeLimit}:${safeOffset}:${sort}`;
    const cached = this.archivedCache.get(key);
    if (cached && Date.now() - cached.at < ARCHIVED_CACHE_TTL_MS) {
      return cached.items;
    }
    const inFlight = this.archivedInFlight.get(key);
    if (inFlight) return inFlight;
    const promise = this.service
      .listArchivedDocuments(safeLimit, safeOffset, sort)
      .then((items) => {
        setBounded(this.archivedCache, key, { at: Date.now(), items }, 4);
        return items;
      })
      .finally(() => this.archivedInFlight.delete(key));
    this.archivedInFlight.set(key, promise);
    return promise;
  }

  /** Totais SQL por grupo; resposta pequena, cache igual ao da lista. */
  async archivedCounts(
    excludeMessageIds: string[] = []
  ): Promise<ArchivedDocumentCounts> {
    const excluded = [...new Set(excludeMessageIds.filter(Boolean))].sort();
    const key = JSON.stringify(excluded);
    if (
      this.archivedCountsCache?.key === key &&
      Date.now() - this.archivedCountsCache.at < ARCHIVED_CACHE_TTL_MS
    ) {
      return this.archivedCountsCache.counts;
    }
    if (this.archivedCountsInFlight?.key === key) {
      return this.archivedCountsInFlight.promise;
    }
    const promise = this.service
      .countArchivedDocuments(excluded)
      .then((counts) => {
        this.archivedCountsCache = { at: Date.now(), key, counts };
        return counts;
      })
      .finally(() => {
        if (this.archivedCountsInFlight?.key === key) {
          this.archivedCountsInFlight = null;
        }
      });
    this.archivedCountsInFlight = { key, promise };
    return promise;
  }

  async archivedDocument(
    messageId: string
  ): Promise<PassageQueueItem | undefined> {
    return this.service.getArchivedDocument(messageId);
  }

  /** Texto de atendimento -> registro normalizado na fila da Passagem. */
  async captureTextMessage(input: {
    messageId: string;
    groupJid: string;
    groupName: string;
    senderId: string;
    senderName: string;
    receivedAt: string;
    text: string;
  }) {
    return this.service.captureTextMessage(input);
  }

  async getHistoryAnchor(groupJid: string, kind: 'newest' | 'oldest') {
    return this.service.getHistoryAnchor(groupJid, kind);
  }

  async setHistoryAnchor(groupJid: string, kind: 'newest' | 'oldest', anchor: { id: string; fromMe: boolean; participant?: string; timestampSec: number }) {
    return this.service.setHistoryAnchor(groupJid, kind, anchor);
  }

  async exportServiceReportPackage() {
    return this.service.exportServiceReportPackage();
  }

  async serviceReportCounts() {
    return this.service.serviceReportCounts();
  }

  async saveServiceReportPackageToDrive() {
    return this.service.saveServiceReportPackageToDrive();
  }

  private packageSaveTimer: NodeJS.Timeout | null = null;

  /**
   * Texto novo capturado -> pacote salvo no Drive sozinho (debounce de
   * 2 min para agrupar rajada e não reler o pacote cumulativo no Neon a
   * cada texto), sem conferência do Fabio: quem verifica é
   * o PCP na Passagem. Falha fica visível no log e o botão manual tenta
   * de novo; nada é marcado como enviado sem recibo da Passagem.
   */
  schedulePackageSaveToDrive(): void {
    if (this.packageSaveTimer) return;
    this.packageSaveTimer = setTimeout(() => {
      this.packageSaveTimer = null;
      this.service
        .saveServiceReportPackageToDrive()
        .then((saved) => {
          this.localDb.addLog?.({
            step: 'PASSAGEM_PACOTE_DRIVE',
            message: saved.alreadyExisted
              ? `Pacote para a Passagem já estava no Drive (${saved.count} registro(s), sem duplicar).`
              : `Pacote para a Passagem salvo no Drive: ${saved.fileName} (${saved.count} registro(s): ${saved.counts.pendenteEnvio} pronto(s), ${saved.counts.revisao} em revisão). PCP importa e verifica na Passagem.`,
            level: 'SUCCESS',
          });
        })
        .catch((err: any) => {
          this.localDb.addLog?.({
            step: 'PASSAGEM_PACOTE_DRIVE_ERRO',
            message: `Falha ao salvar pacote da Passagem no Drive: ${err?.message || err}. Registros seguem guardados; use o botão "Salvar pacote no Drive" para tentar de novo.`,
            level: 'ERROR',
          });
        });
    }, PACKAGE_SAVE_DEBOUNCE_MS);
    this.packageSaveTimer.unref?.();
  }

  /**
   * Snapshot da sessão com debounce de 10s: creds.update dispara muitas
   * vezes. O timer não é adiado indefinidamente; saveSessionNow força.
   */
  scheduleSessionSnapshot(authDir: string): void {
    this.snapshotDirtyDir = authDir;
    if (this.snapshotTimer) return;
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null;
      this.flushSessionSnapshot().catch(() => {});
    }, SESSION_SNAPSHOT_DEBOUNCE_MS);
    this.snapshotTimer.unref?.();
  }

  async flushSessionSnapshot(): Promise<void> {
    if (this.snapshotInFlight || !this.snapshotDirtyDir) return;
    const authDir = this.snapshotDirtyDir;
    this.snapshotDirtyDir = null;
    this.snapshotInFlight = true;
    try {
      const fingerprint = sessionSnapshotFingerprint(authDir);
      if (fingerprint !== this.lastSavedSessionFingerprint) {
        await this.service.saveSession(authDir, this.sessionKey);
        this.lastSavedSessionFingerprint = fingerprint;
      }
    } catch (err: any) {
      console.warn('[Passagem] Falha ao salvar snapshot da sessão (sessão local intacta):', err?.message || err);
    } finally {
      this.snapshotInFlight = false;
      if (this.snapshotDirtyDir) this.scheduleSessionSnapshot(this.snapshotDirtyDir);
    }
  }

  async saveSessionNow(authDir: string): Promise<void> {
    if (this.snapshotTimer) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    this.snapshotDirtyDir = authDir;
    await this.flushSessionSnapshot();
  }

  /** Logout explícito: o snapshot externo não pode ressuscitar a sessão. */
  async clearSessionSnapshot(): Promise<void> {
    try {
      await this.service.clearSession();
      this.lastSavedSessionFingerprint = null;
    } catch (err: any) {
      console.warn('[Passagem] Falha ao limpar snapshot da sessão no logout:', err?.message || err);
    }
  }

}

export type PassageState =
  | { mode: 'off' }
  | { mode: 'error'; missing: string[]; message: string }
  | { mode: 'on'; runtime: PassageRuntime };

export function createPassageState(
  localDb: PassageLocalDb,
  env: NodeJS.ProcessEnv = process.env,
  serviceOverride?: PassageService
): PassageState {
  if (!isPassageModeOn(env)) return { mode: 'off' };
  const missing = passageMissingEnv(env);
  if (missing.length > 0 && !serviceOverride) {
    return {
      mode: 'error',
      missing,
      message:
        `PASSAGE_MODE=on mas faltam variáveis: ${missing.join(', ')}. ` +
        'Fluxo de passagem NÃO ligado; seguindo no modo local sem apagar whitelist nem arquivos. ' +
        'Configure as variáveis no Render e reinicie uma vez.',
    };
  }
  const service =
    serviceOverride ??
    new PassageService(
      NeonStateStore.fromEnv(),
      DriveFileStore.fromEnv(),
      path.join(CONFIG.resolvedDataRoot, 'passage-temp')
    );
  return { mode: 'on', runtime: new PassageRuntime(service, env.QUALIARCHIVE_SESSION_KEY, localDb) };
}

let cachedState: PassageState | null = null;
let overrideState: PassageState | null = null;

/** Estado único do processo, lido do ambiente na primeira chamada. */
export function getPassageState(localDb: PassageLocalDb): PassageState {
  if (overrideState) return overrideState;
  if (!cachedState) cachedState = createPassageState(localDb);
  return cachedState;
}

/** Só para testes: injeta um estado simulado (null volta ao ambiente). */
export function setPassageStateOverride(state: PassageState | null): void {
  overrideState = state;
  if (!state) cachedState = null;
}

export { SESSION_SNAPSHOT_META_KEY };
