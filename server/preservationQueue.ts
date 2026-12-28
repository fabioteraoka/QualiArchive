import { downloadMediaMessage, WASocket } from '@whiskeysockets/baileys';
import pino from 'pino';
import fs from 'fs';
import { pipeline } from 'stream/promises';
import { boundedEnvInt } from './memoryLimits';
import { db } from './db';
import { agent } from './agent';
import {
  PreservationQueueItem,
  MinimalMediaMessageData,
} from '../src/types';
import { getPassageState } from './passage/runtime';
import { downloadMediaWithRecovery, normalizeMediaMessageBytes, describeMediaForLog, isMediaMacMismatchError, withTimeout } from './mediaDownload';

// 512 MB: um download por vez; mídia grande não dobra Buffer/cópias.
// Concorrência 2 avaliada em 2026-12-28 e mantida em 1: no modo local o
// item inteiro vira Buffer e, na passagem, download+upload disputariam
// CPU/banda do plano gratuito; o gargalo é retry/reupload, não o slot.
// Quem quiser testar sobe QUALIARCHIVE_MAX_CONCURRENT_DOWNLOADS=2 (teto).
export const MAX_CONCURRENT_DOWNLOADS = boundedEnvInt('QUALIARCHIVE_MAX_CONCURRENT_DOWNLOADS', 1, 1, 2);

/** Resumo agregado da fila para a health (sem ids nem nomes). */
export function summarizePreservationQueue(
  items: PreservationQueueItem[],
  activeDownloads = 0
): {
  total: number;
  queued: number;
  downloading: number;
  preserved: number;
  failed: number;
  pendingRetry: number;
  activeDownloads: number;
  lastArchivedAt: string | null;
} {
  let lastArchivedAt: string | null = null;
  for (const item of items) {
    if (item.status !== 'PRESERVED') continue;
    const at = item.updatedAt || item.receivedAt;
    if (at && (!lastArchivedAt || at > lastArchivedAt)) lastArchivedAt = at;
  }
  return {
    total: items.length,
    queued: items.filter((q) => q.status === 'QUEUED').length,
    downloading: items.filter((q) => q.status === 'DOWNLOADING').length,
    preserved: items.filter((q) => q.status === 'PRESERVED').length,
    failed: items.filter((q) => q.status === 'FAILED').length,
    pendingRetry: items.filter((q) => q.status === 'QUEUED' && q.lastError).length,
    activeDownloads,
    lastArchivedAt,
  };
}

/**
 * Próximo item da fila: mídia mais recente primeiro (CDN do WhatsApp
 * expira; arquivo novo tem mais chance de baixar e é o operacional).
 * Itens antigos não são descartados — drenam depois, com retry/reupload.
 */
export function pickNextQueuedItem(
  queuedItems: PreservationQueueItem[],
  active: ReadonlySet<string> | ReadonlyMap<string, unknown>,
  retryDelays: ReadonlySet<string>
): PreservationQueueItem | undefined {
  return [...queuedItems]
    .filter((q) => !active.has(q.whatsappMessageId) && !retryDelays.has(q.whatsappMessageId))
    .sort((a, b) => String(b.receivedAt || '').localeCompare(String(a.receivedAt || '')))[0];
}
export const MAX_ATTEMPTS = 3;
export const BACKOFF_DELAYS_MS = [2000, 5000, 10000]; // 2s, 5s, 10s
export const DISK_RETRY_DELAYS_MS = [5000, 15000, 30000, 60000, 120000, 300000];
/** Timeout total por item (download+arquivamento). Sem isso 2 itens travados prendem os 2 slots para sempre. */
export const ITEM_TIMEOUT_MS = Number(process.env.QUALIARCHIVE_ITEM_TIMEOUT_MS || 180_000);
/** Watchdog: slot ocupado além disso é liberado e o item volta visível para a fila. */
export const WATCHDOG_MS = Number(process.env.QUALIARCHIVE_WATCHDOG_MS || ITEM_TIMEOUT_MS + 60_000);

const DISK_ERROR_CODES = new Set([
  'EACCES', 'EPERM', 'ENOSPC', 'EROFS', 'EIO', 'ENOTDIR', 'EFBIG', 'EDQUOT',
  'SQLITE_FULL', 'SQLITE_CANTOPEN', 'SQLITE_IOERR', 'SQLITE_READONLY',
]);

/** Erro de disco/permissão nunca vira FAILED: fica QUEUED e retoma sozinho. */
export function isDiskOrPermissionError(err: any): boolean {
  const code = String(err?.code || err?.errorCode || '').toUpperCase();
  if (DISK_ERROR_CODES.has(code)) return true;
  const msg = String(err?.message || err || '');
  return /\b(EACCES|EPERM|ENOSPC|EROFS|EIO|ENOTDIR|EFBIG|EDQUOT|SQLITE_FULL|SQLITE_CANTOPEN|SQLITE_IOERR|SQLITE_READONLY)\b/.test(msg)
    || /permission denied|operation not permitted|no space left|read-only file system|disk quota|database or disk is full/i.test(msg)
    || /não gravável|nao gravavel|sem espaço|sem permiss/i.test(msg);
}

export function diskRetryDelayMs(attempt: number): number {
  return DISK_RETRY_DELAYS_MS[Math.min(Math.max(attempt - 1, 0), DISK_RETRY_DELAYS_MS.length - 1)];
}

function restoreBuffers(obj: any): any {
  if (!obj || typeof obj !== 'object') return obj;
  if (obj.type === 'Buffer' && Array.isArray(obj.data)) {
    return Buffer.from(obj.data);
  }
  for (const k of Object.keys(obj)) {
    obj[k] = restoreBuffers(obj[k]);
  }
  return obj;
}

function prepareMessageForDownload(rawMsg: MinimalMediaMessageData): any {
  const cleanMsg: Record<string, any> = {};
  if (rawMsg.message) {
    for (const [key, val] of Object.entries(rawMsg.message)) {
      if (val !== undefined && val !== null) {
        cleanMsg[key] = restoreBuffers(JSON.parse(JSON.stringify(val)));
      }
    }
  }

  return normalizeMediaMessageBytes({
    ...rawMsg,
    message: cleanMsg,
  });
}

export class PreservationQueueService {
  private sock: WASocket | null = null;
  private activeDownloads: Map<string, number> = new Map();
  private watchdogTimer: any = null;
  private retryDelays: Set<string> = new Set();
  private isProcessing = false;
  private customDownloader: ((item: PreservationQueueItem) => Promise<Buffer>) | null = null;

  public setSocket(sock: WASocket | null): void {
    this.sock = sock;
    if (sock) {
      this.processQueue().catch((err) => {
        console.error('[Queue] Erro ao disparar fila após setSocket:', err);
      });
    }
  }

  public setCustomDownloader(fn: ((item: PreservationQueueItem) => Promise<Buffer>) | null): void {
    this.customDownloader = fn;
  }

  /**
   * Verifica se a mensagem já foi processada ou já está na fila ativa (Idempotência pré-download)
   */
  public isAlreadyProcessedOrQueued(messageId: string): boolean {
    return db.isMessageProcessedOrQueued(messageId);
  }

  /**
   * Enfileira uma nova mensagem para preservação garantindo idempotência
   */
  public async enqueue(item: {
    whatsappMessageId: string;
    groupId: string;
    groupName: string;
    senderId: string;
    senderName: string;
    fileName: string;
    mimeType: string;
    receivedAt?: string;
    rawMessageData: MinimalMediaMessageData;
  }): Promise<PreservationQueueItem | null> {
    const { whatsappMessageId } = item;

    // Idempotência estrita antes de qualquer download
    if (this.isAlreadyProcessedOrQueued(whatsappMessageId)) {
      return null;
    }

    console.log(`[Queue] discovered messageId=${whatsappMessageId}`);
    db.addLog({
      step: 'FILA_DESCOBERTA',
      message: `[Queue] discovered messageId=${whatsappMessageId} (${item.fileName})`,
      level: 'INFO',
      groupId: item.groupId,
      groupName: item.groupName,
    });

    const queued = await db.enqueuePreservationItem({
      whatsappMessageId,
      groupId: item.groupId,
      groupName: item.groupName,
      senderId: item.senderId,
      senderName: item.senderName,
      fileName: item.fileName,
      mimeType: item.mimeType,
      receivedAt: item.receivedAt || new Date().toISOString(),
      status: 'QUEUED',
      attempts: 0,
      rawMessageData: item.rawMessageData,
    });

    if (queued) {
      console.log(`[Queue] queued messageId=${whatsappMessageId}`);
      db.addLog({
        step: 'FILA_ENFILEIRADO',
        message: `[Queue] queued messageId=${whatsappMessageId}`,
        level: 'INFO',
        groupId: item.groupId,
        groupName: item.groupName,
      });

      this.processQueue().catch((err) => {
        console.error('[Queue] Erro ao disparar fila:', err);
      });
    }

    return queued;
  }

  /**
   * Retoma itens pendentes no boot ou na reconexão (crash recovery)
   */
  public async resumePending(sock?: WASocket | null): Promise<void> {
    if (sock) {
      this.sock = sock;
    }

    const items = db.getQueueItems();
    for (const item of items) {
      if (item.status === 'DOWNLOADING') {
        // Nunca descartar na retomada: a causa pode ter sido disco/permissão.
        console.log(`[Queue] recuperando item interrompido messageId=${item.whatsappMessageId} de DOWNLOADING para QUEUED`);
        await db.updateQueueItemStatus(item.whatsappMessageId, 'QUEUED', {
          lastError: 'Download interrompido por encerramento do processo. Reenfileirado para nova tentativa.',
        });
      }
    }

    await this.processQueue();
  }

  /**
   * Processador da fila com controle de concorrência e singleton lock
   */
  public async processQueue(): Promise<void> {
    if (this.isProcessing) {
      return;
    }
    this.isProcessing = true;

    try {
      // Se não temos socket nem downloader customizado, aguardar conexão
      if (!this.sock && !this.customDownloader) {
        return;
      }

      while (this.activeDownloads.size < MAX_CONCURRENT_DOWNLOADS) {
        const queuedItems = db.getQueueItems('QUEUED');
        const availableItem = pickNextQueuedItem(queuedItems, this.activeDownloads, this.retryDelays);

        if (!availableItem) {
          break; // Não há mais itens prontos para download
        }

        this.activeDownloads.set(availableItem.whatsappMessageId, Date.now());
        this.ensureWatchdog();

        // Dispara o download sem bloquear o while (concorrência de até MAX_CONCURRENT_DOWNLOADS)
        this.processItem(availableItem).catch((err) => {
          console.error(`[Queue] Erro não capturado em processItem (${availableItem.whatsappMessageId}):`, err);
        });
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private ensureWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => { this.runWatchdog().catch(() => {}); }, 15_000);
    this.watchdogTimer.unref?.();
  }

  /** Libera slot travado: item volta QUEUED com erro visível, nunca descartado. */
  public async runWatchdog(now = Date.now()): Promise<number> {
    let freed = 0;
    for (const [messageId, startedAt] of [...this.activeDownloads.entries()]) {
      if (now - startedAt < WATCHDOG_MS) continue;
      this.activeDownloads.delete(messageId);
      freed++;
      const item = db.getQueueItems().find((q) => q.whatsappMessageId === messageId);
      db.addLog({
        step: 'FILA_WATCHDOG',
        message: `Watchdog liberou slot travado de '${item?.fileName || messageId}' após ${Math.round((now-startedAt)/1000)}s; item volta para a fila, sem descarte.`,
        level: 'WARN', groupId: item?.groupId, groupName: item?.groupName,
        details: { messageId, fileName: item?.fileName },
      });
      if (item?.status === 'DOWNLOADING') {
        await db.updateQueueItemStatus(messageId, 'QUEUED', {
          lastError: `Timeout/watchdog: download travado por mais de ${Math.round(WATCHDOG_MS/1000)}s; slot liberado, item aguardando nova tentativa (não descartado).`,
        });
      }
      this.retryDelays.add(messageId);
      const t = setTimeout(() => { this.retryDelays.delete(messageId); this.processQueue().catch(() => {}); }, 60_000);
      t.unref?.();
    }
    if (this.activeDownloads.size === 0 && this.watchdogTimer) { clearInterval(this.watchdogTimer); this.watchdogTimer = null; }
    if (freed) this.processQueue().catch(() => {});
    return freed;
  }

  /**
   * Processa o download e preservação de um item individual
   */
  private async processItem(item: PreservationQueueItem): Promise<void> {
    const messageId = item.whatsappMessageId;

    // Antes de baixar, verificar whatsappMessageId para evitar duplicação
    const foundDoc = db.findDocumentByWhatsAppMessageId(messageId);
    const existingDoc = foundDoc && foundDoc.status !== 'ERRO' ? foundDoc : undefined;
    if (existingDoc) {
      console.log(`[Queue] Mensagem ${messageId} já preservada anteriormente (${existingDoc.id}). Marcando como PRESERVED.`);
      await db.updateQueueItemStatus(messageId, 'PRESERVED', {
        documentId: existingDoc.id,
        lastError: null,
      });
      this.activeDownloads.delete(messageId);
      return;
    }

    const currentAttempt = item.attempts + 1;

    console.log(`[Queue] downloading messageId=${messageId}`);
    db.addLog({
      step: 'FILA_DOWNLOAD_INICIADO',
      message: `[Queue] downloading messageId=${messageId} (tentativa ${currentAttempt})`,
      level: 'INFO',
      groupId: item.groupId,
      groupName: item.groupName,
    });

    await db.updateQueueItemStatus(messageId, 'DOWNLOADING', {
      attempts: currentAttempt,
    });

    const downloadBuffer = async (): Promise<Buffer> => {
      let buffer: Buffer;
      if (this.customDownloader) {
        buffer = await withTimeout(this.customDownloader(item), ITEM_TIMEOUT_MS, 'download de mídia');
      } else {
        const rawMsg = item.rawMessageData;
        if (!rawMsg || !rawMsg.message) {
          throw new Error('Metadados mínimos de mídia ausentes para download.');
        }
        const msgToDownload = prepareMessageForDownload(rawMsg);
        // Recuperação de mídia: re-download 3x; persistindo MAC mismatch/
        // CDN, pede reupload ao remetente (link/chave novos) e baixa de
        // novo. Sem isso o item prendia em retry infinito (ver mediaDownload).
        console.warn(`[Queue] mídia messageId=${messageId}`, describeMediaForLog(msgToDownload));
        const downloadVariant = async (msg: any): Promise<Buffer> => {
          const sockDownload = (this.sock as any)?.downloadMediaMessage;
          const download = sockDownload
            ? (m: any) => sockDownload(m, 'buffer', {}, {
                logger: pino({ level: 'silent' }) as any,
                reuploadRequest: this.sock?.updateMediaMessage as any,
              })
            : (m: any) => downloadMediaMessage(m, 'buffer', {}, {
                logger: pino({ level: 'silent' }) as any,
                reuploadRequest: this.sock?.updateMediaMessage as any,
              });
          try {
            return (await download(msg)) as Buffer;
          } catch (err: any) {
            if (!isMediaMacMismatchError(err)) throw err;
            // MAC com directPath: tentar só a url original (auth própria)
            // e vice-versa antes de pedir reupload ao remetente.
            const kind = Object.keys(msg.message ?? {})[0];
            const media = kind ? msg.message[kind] : null;
            if (media?.url && media?.directPath) {
              const urlOnly = JSON.parse(JSON.stringify(msg));
              delete urlOnly.message[kind].directPath;
              try {
                return (await download(normalizeMediaMessageBytes(urlOnly))) as Buffer;
              } catch { /* segue para o erro original */ }
            }
            throw err;
          }
        };
        buffer = await downloadMediaWithRecovery(
          downloadVariant,
          msgToDownload,
          this.sock?.updateMediaMessage
            ? async (msg: any) => this.sock!.updateMediaMessage(msg)
            : null,
          {
            onEvent: (event) => {
              if (event.type === 'reupload-requested') {
                console.warn(`[Queue] pedindo reupload ao remetente messageId=${messageId}: ${event.error}`);
                db.addLog({
                  step: 'FILA_REUPLOAD_SOLICITADO',
                  message: `Download de '${item.fileName}' falhou (${event.error}); pedindo reupload ao remetente pelo WhatsApp para baixar com link/chave novos.`,
                  level: 'WARN',
                  groupId: item.groupId,
                  groupName: item.groupName,
                  details: { messageId, fileName: item.fileName, error: event.error },
                });
              } else if (event.type === 'reupload-failed') {
                console.warn(`[Queue] reupload não atendido messageId=${messageId}: ${event.error}`);
                db.addLog({
                  step: 'FILA_REUPLOAD_FALHOU',
                  message: `Reupload de '${item.fileName}' não foi atendido (${event.error}); item segue registrado, sem descarte.`,
                  level: 'WARN',
                  groupId: item.groupId,
                  groupName: item.groupName,
                  details: { messageId, fileName: item.fileName, error: event.error },
                });
              } else {
                console.warn(`[Queue] re-download messageId=${messageId} após tentativa ${event.attempt}: ${event.error}`);
              }
            },
          }
        );
      }
      if (!buffer || buffer.length === 0) {
        throw new Error('Buffer de mídia retornado está vazio.');
      }
      return buffer;
    };

    const downloadToFile = async (tempPath: string): Promise<void> => {
      if (this.customDownloader) {
        const buffer = await withTimeout(this.customDownloader(item), ITEM_TIMEOUT_MS, 'download de mídia');
        if (!buffer || buffer.length === 0) throw new Error('Buffer de mídia retornado está vazio.');
        fs.writeFileSync(tempPath, buffer);
        return;
      }
      const rawMsg = item.rawMessageData;
      if (!rawMsg || !rawMsg.message) throw new Error('Metadados mínimos de mídia ausentes para download.');
      const msgToDownload = prepareMessageForDownload(rawMsg);
      console.warn(`[Queue] mídia stream messageId=${messageId}`, describeMediaForLog(msgToDownload));
      const downloadVariantToFile = async (msg: any): Promise<void> => {
        const sockDownload = (this.sock as any)?.downloadMediaMessage;
        const download = sockDownload
          ? (m: any) => sockDownload(m, 'stream', {}, {
              logger: pino({ level: 'silent' }) as any,
              reuploadRequest: this.sock?.updateMediaMessage as any,
            })
          : (m: any) => downloadMediaMessage(m, 'stream', {}, {
              logger: pino({ level: 'silent' }) as any,
              reuploadRequest: this.sock?.updateMediaMessage as any,
            });
        const writeStream = async (m: any): Promise<void> => {
          const stream = await download(m);
          // Baileys 'stream' devolve Readable; alguns mocks/versões podem
          // devolver Buffer — aceitar sem quebrar, mas produção é stream.
          if (Buffer.isBuffer(stream)) {
            fs.writeFileSync(tempPath, stream);
          } else {
            await pipeline(stream as any, fs.createWriteStream(tempPath));
          }
          if (!fs.existsSync(tempPath) || fs.statSync(tempPath).size === 0) {
            throw new Error('Buffer de mídia retornado está vazio.');
          }
        };
        try {
          await writeStream(msg);
        } catch (err: any) {
          try { fs.unlinkSync(tempPath); } catch { /* parcial removido */ }
          if (!isMediaMacMismatchError(err)) throw err;
          const kind = Object.keys(msg.message ?? {})[0];
          const media = kind ? msg.message[kind] : null;
          if (media?.url && media?.directPath) {
            const urlOnly = JSON.parse(JSON.stringify(msg));
            delete urlOnly.message[kind].directPath;
            try {
              await writeStream(normalizeMediaMessageBytes(urlOnly));
              return;
            } catch {
              try { fs.unlinkSync(tempPath); } catch { /* parcial removido */ }
            }
          }
          throw err;
        }
      };
      try {
        await downloadMediaWithRecovery(
          async (msg: any) => {
            await downloadVariantToFile(msg);
            // Recovery só usa truthiness/tamanho via arquivo; devolver
            // marcador pequeno evita reter a mídia inteira na RAM.
            return Buffer.alloc(1);
          },
          msgToDownload,
          this.sock?.updateMediaMessage
            ? async (msg: any) => this.sock!.updateMediaMessage(msg)
            : null,
          {
            onEvent: (event) => {
              if (event.type === 'retry') {
                try { fs.unlinkSync(tempPath); } catch { /* parcial removido */ }
              }
              console.warn(`[Queue] mídia stream ${event.type} messageId=${messageId}: ${event.error}`);
            },
          }
        );
      } catch (err) {
        try { fs.unlinkSync(tempPath); } catch { /* parcial removido */ }
        throw err;
      }
    };

    try {
      // Fluxo de passagem (PASSAGE_MODE=on): arquivo definitivo fora do
      // Render. Desligado, o caminho abaixo é exatamente o atual.
      const passage = getPassageState(db);
      if (passage.mode === 'on') {
        // Reenvio do que já está arquivado fora: não rebaixa nem duplica.
        const alreadyArchived = await passage.runtime.isArchived(messageId).catch(() => false);
        if (alreadyArchived) {
          await db.updateQueueItemStatus(messageId, 'PRESERVED', { lastError: null });
          console.log(`[Passagem] messageId=${messageId} já arquivado no destino definitivo; duplicata ignorada.`);
          return;
        }
        const result = await withTimeout(passage.runtime.archiveToFile(
          {
            messageId,
            groupJid: item.groupId,
            groupName: item.groupName,
            senderId: item.senderId,
            senderName: item.senderName,
            fileName: item.fileName,
            mimeType: item.mimeType,
            receivedAt: item.receivedAt,
            rawMessageData: item.rawMessageData,
          },
          downloadToFile
        ), ITEM_TIMEOUT_MS, 'arquivamento definitivo (passagem)').catch((err: any) => ({
          messageId,
          status: 'PENDENTE' as const,
          deduplicated: false,
          error: err?.message || String(err),
          errorKind: (err?.code === 'ITEM_TIMEOUT' ? 'DOWNLOAD' : 'UPLOAD') as 'DOWNLOAD' | 'UPLOAD',
        }));
        if (result.status !== 'ARQUIVADO') {
          if (result.errorKind === 'DOWNLOAD') {
            // Download (WhatsApp) ≠ upload (destino): retry limitado e
            // falha visível pedindo reenvio — nunca loop infinito nem
            // aviso de "disco/permissão" para erro de mídia.
            const downloadErr: any = new Error(
              result.error || 'Falha no download do WhatsApp.'
            );
            downloadErr.code = 'DOWNLOAD_FAILED';
            throw downloadErr;
          }
          const pendingErr: any = new Error(
            `Arquivo aguardando arquivamento definitivo (passagem): ${result.error || 'falha no upload'}`
          );
          pendingErr.code = 'PASSAGE_PENDING';
          throw pendingErr;
        }
        await db.updateQueueItemStatus(messageId, 'PRESERVED', { lastError: null });
        console.log(`[Passagem] arquivado messageId=${messageId} destino=${result.remotePath}`);
        db.addLog({
          step: 'PASSAGEM_ARQUIVADO',
          message: `Arquivo '${item.fileName}' arquivado no destino definitivo (${result.remotePath}), tamanho/hash conferidos; temporário apagado.`,
          level: 'SUCCESS',
          groupId: item.groupId,
          groupName: item.groupName,
          details: { messageId, remotePath: result.remotePath, sha256: result.sha256, deduplicated: result.deduplicated },
        });
        return;
      }

      const buffer = await downloadBuffer();

      // Alimenta o pipeline existente de preservação (First preserve; understanding later)
      const captureResult = await withTimeout(agent.processIncomingAttachment({
        groupId: item.groupId,
        groupName: item.groupName,
        senderId: item.senderId,
        senderName: item.senderName,
        fileName: item.fileName,
        mimeType: item.mimeType,
        fileBuffer: buffer,
        whatsappMessageId: item.whatsappMessageId,
        receivedAt: item.receivedAt,
      }), ITEM_TIMEOUT_MS, 'preservação local');

      if (!captureResult.success) {
        const captureErr: any = new Error(captureResult.error || captureResult.reason || 'Falha na preservação do arquivo.');
        captureErr.code = (captureResult as any).errorCode;
        throw captureErr;
      }

      const documentId = captureResult.document?.id || null;

      await db.updateQueueItemStatus(messageId, 'PRESERVED', {
        documentId,
        lastError: null,
      });

      console.log(`[Queue] preserved messageId=${messageId} documentId=${documentId}`);
      db.addLog({
        step: 'FILA_PRESERVADO',
        message: `[Queue] preserved messageId=${messageId} documentId=${documentId}`,
        level: 'SUCCESS',
        documentId: documentId || undefined,
        groupId: item.groupId,
        groupName: item.groupName,
      });
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      const isCdnExpired =
        errMsg.includes('Failed to fetch stream') ||
        errMsg.includes('404') ||
        errMsg.includes('not found') ||
        errMsg.includes('Media re-upload failed');

      if (isDiskOrPermissionError(err) || err?.code === 'PASSAGE_PENDING') {
        const delayMs = diskRetryDelayMs(currentAttempt);
        const pendingError = err?.code === 'PASSAGE_PENDING'
          ? `${errMsg} (tentativa ${currentAttempt}, nova em ${Math.round(delayMs / 1000)}s; item pendente visível, temporário preservado)`
          : `Aguardando disco/permissão para arquivar (tentativa ${currentAttempt}, nova em ${Math.round(delayMs / 1000)}s): ${errMsg}`;
        console.warn(`[Queue] ${err?.code === 'PASSAGE_PENDING' ? 'arquivamento definitivo pendente' : 'disco/permissão indisponível'}; item permanece QUEUED messageId=${messageId}: ${errMsg}`);
        db.addLog({
          step: err?.code === 'PASSAGE_PENDING' ? 'PASSAGEM_PENDENTE_UPLOAD' : 'FILA_AGUARDANDO_DISCO',
          message: err?.code === 'PASSAGE_PENDING'
            ? `Arquivo '${item.fileName}' já baixado, aguardando arquivamento definitivo no destino; não foi descartado e retomará sozinho. ${errMsg}`
            : `Arquivo '${item.fileName}' aguardando disco/permissão; não foi descartado e retomará sozinho. ${errMsg}`,
          level: 'WARN',
          groupId: item.groupId,
          groupName: item.groupName,
          details: { messageId, fileName: item.fileName, attempt: currentAttempt, retryInMs: delayMs },
        });
        await db.updateQueueItemStatus(messageId, 'QUEUED', {
          attempts: currentAttempt,
          lastError: pendingError,
        });
        this.retryDelays.add(messageId);
        const timer = setTimeout(() => {
          this.retryDelays.delete(messageId);
          this.processQueue().catch(() => {});
        }, delayMs);
        timer.unref?.();
      } else if ((err?.code === 'DOWNLOAD_FAILED' || err?.code === 'ITEM_TIMEOUT') && currentAttempt >= MAX_ATTEMPTS) {
        // Download esgotou re-download + reupload: falha VISÍVEL, registro
        // preservado na fila e no estado externo — pedir reenvio no grupo.
        // Nada é descartado em silêncio; retryFailed reenfileira quando quiser.
        const friendlyError = `${errMsg} Tentativas esgotadas (re-download e reupload automático). Arquivo não descartado: registro preservado, pedir reenvio no grupo.`;
        console.warn(`[Queue] download esgotado messageId=${messageId} (${item.fileName}): ${errMsg}`);
        db.addLog({
          step: 'FILA_FALHA_DOWNLOAD',
          message: `Download de '${item.fileName}' não concluído após ${MAX_ATTEMPTS} tentativas com re-download e reupload automático: ${errMsg} Arquivo não descartado; pedir reenvio no grupo.`,
          level: 'WARN',
          groupId: item.groupId,
          groupName: item.groupName,
          details: { messageId, fileName: item.fileName, originalError: errMsg },
        });
        // Nunca encerrar como perdido: volta para a fila com espera longa.
        // Remetente offline agora pode atender o reupload depois; no
        // restart/reconexão a fila retoma na hora.
        await db.updateQueueItemStatus(messageId, 'QUEUED', {
          attempts: 0,
          lastError: friendlyError,
        });
        this.retryDelays.add(messageId);
        const longTimer = setTimeout(() => {
          this.retryDelays.delete(messageId);
          this.processQueue().catch(() => {});
        }, 60 * 60 * 1000);
        longTimer.unref?.();
      } else if (isCdnExpired && err?.code !== 'DOWNLOAD_FAILED') {
        const friendlyError = 'Mídia expirada nos servidores do WhatsApp (CDN 404). Reenvio necessário pelo remetente.';
        console.warn(`[Queue] media expired on WhatsApp CDN for messageId=${messageId} (${item.fileName})`);
        db.addLog({
          step: 'FILA_MIDIA_EXPIRADA',
          message: `Mídia '${item.fileName}' (messageId: ${messageId}) não está mais acessível nos servidores do WhatsApp (CDN 404 / expirada).`,
          level: 'WARN',
          groupId: item.groupId,
          groupName: item.groupName,
          details: { messageId, fileName: item.fileName, originalError: errMsg },
        });

        await db.updateQueueItemStatus(messageId, 'FAILED', {
          attempts: currentAttempt,
          lastError: friendlyError,
        });
      } else if (currentAttempt < MAX_ATTEMPTS) {
        const delayMs = BACKOFF_DELAYS_MS[currentAttempt - 1] || 10000;
        console.log(`[Queue] retry messageId=${messageId} attempt=${currentAttempt}`);
        db.addLog({
          step: 'FILA_RETRY',
          message: `[Queue] retry messageId=${messageId} attempt=${currentAttempt} (aguardando ${delayMs / 1000}s): ${errMsg}`,
          level: 'WARN',
          groupId: item.groupId,
          groupName: item.groupName,
        });

        await db.updateQueueItemStatus(messageId, 'QUEUED', {
          attempts: currentAttempt,
          lastError: errMsg,
        });

        this.retryDelays.add(messageId);
        setTimeout(() => {
          this.retryDelays.delete(messageId);
          this.processQueue().catch(() => {});
        }, delayMs);
      } else {
        console.warn(`[Queue] download attempts exceeded for messageId=${messageId}`);
        db.addLog({
          step: 'FILA_FALHA_DOWNLOAD',
          message: `Download do item '${item.fileName}' (messageId: ${messageId}) não concluído após ${MAX_ATTEMPTS} tentativas: ${errMsg}`,
          level: 'WARN',
          groupId: item.groupId,
          groupName: item.groupName,
        });

        await db.updateQueueItemStatus(messageId, 'FAILED', {
          attempts: currentAttempt,
          lastError: errMsg,
        });
      }
    } finally {
      this.activeDownloads.delete(messageId);
      // Próxima rodada do worker
      this.processQueue().catch(() => {});
    }
  }

  public getActiveDownloadsCount(): number {
    return this.activeDownloads.size;
  }

  /** Fila agregada para /api/health: prova se julga por isto, não por totalCaptured. */
  public getQueueSummary() {
    return summarizePreservationQueue(db.getQueueItems(), this.activeDownloads.size);
  }

  /**
   * Reenfileira itens que falharam para nova tentativa de download
   */
  public async retryFailed(): Promise<number> {
    const failedItems = db.getQueueItems('FAILED');
    let count = 0;
    for (const item of failedItems) {
      await db.updateQueueItemStatus(item.whatsappMessageId, 'QUEUED', {
        attempts: 0,
        lastError: null,
      });
      count++;
    }
    if (count > 0) {
      db.addLog({
        step: 'FILA_RETRY_TODOS',
        message: `Reenfileirados ${count} item(ns) da fila de preservação para nova tentativa de download.`,
        level: 'INFO',
      });
      this.processQueue().catch((err) => {
        console.error('[Queue] Erro ao disparar fila após retryFailed:', err);
      });
    }
    return count;
  }
}

export const preservationQueue = new PreservationQueueService();
