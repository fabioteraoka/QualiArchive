import { downloadMediaMessage, WASocket } from '@whiskeysockets/baileys';
import pino from 'pino';
import { db } from './db';
import { agent } from './agent';
import {
  PreservationQueueItem,
  MinimalMediaMessageData,
} from '../src/types';

export const MAX_CONCURRENT_DOWNLOADS = 2;
export const MAX_ATTEMPTS = 3;
export const BACKOFF_DELAYS_MS = [2000, 5000, 10000]; // 2s, 5s, 10s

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

  return {
    ...rawMsg,
    message: cleanMsg,
  };
}

export class PreservationQueueService {
  private sock: WASocket | null = null;
  private activeDownloads: Set<string> = new Set();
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
        if (item.attempts < MAX_ATTEMPTS) {
          console.log(`[Queue] recuperando item interrompido messageId=${item.whatsappMessageId} de DOWNLOADING para QUEUED`);
          await db.updateQueueItemStatus(item.whatsappMessageId, 'QUEUED', {
            lastError: 'Download interrompido por encerramento do processo. Reenfileirado para nova tentativa.',
          });
        } else {
          console.warn(`[Queue] item excedeu tentativas antes do reinício messageId=${item.whatsappMessageId}`);
          await db.updateQueueItemStatus(item.whatsappMessageId, 'FAILED', {
            lastError: 'Excedeu limite de tentativas após recuperação de reinício.',
          });
        }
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
        const availableItem = queuedItems.find(
          (q) => !this.activeDownloads.has(q.whatsappMessageId) && !this.retryDelays.has(q.whatsappMessageId)
        );

        if (!availableItem) {
          break; // Não há mais itens prontos para download
        }

        this.activeDownloads.add(availableItem.whatsappMessageId);

        // Dispara o download sem bloquear o while (concorrência de até MAX_CONCURRENT_DOWNLOADS)
        this.processItem(availableItem).catch((err) => {
          console.error(`[Queue] Erro não capturado em processItem (${availableItem.whatsappMessageId}):`, err);
        });
      }
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Processa o download e preservação de um item individual
   */
  private async processItem(item: PreservationQueueItem): Promise<void> {
    const messageId = item.whatsappMessageId;

    // Antes de baixar, verificar whatsappMessageId para evitar duplicação
    const existingDoc = db.findDocumentByWhatsAppMessageId(messageId);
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
      message: `[Queue] downloading messageId=${messageId} (tentativa ${currentAttempt}/${MAX_ATTEMPTS})`,
      level: 'INFO',
      groupId: item.groupId,
      groupName: item.groupName,
    });

    await db.updateQueueItemStatus(messageId, 'DOWNLOADING', {
      attempts: currentAttempt,
    });

    try {
      let buffer: Buffer;

      if (this.customDownloader) {
        buffer = await this.customDownloader(item);
      } else {
        const rawMsg = item.rawMessageData;
        if (!rawMsg || !rawMsg.message) {
          throw new Error('Metadados mínimos de mídia ausentes para download.');
        }

        const msgToDownload = prepareMessageForDownload(rawMsg);

        buffer = (await downloadMediaMessage(
          msgToDownload as any,
          'buffer',
          {},
          {
            logger: pino({ level: 'silent' }) as any,
            reuploadRequest: this.sock?.updateMediaMessage as any,
          }
        )) as Buffer;
      }

      if (!buffer || buffer.length === 0) {
        throw new Error('Buffer de mídia retornado está vazio.');
      }

      // Alimenta o pipeline existente de preservação (First preserve; understanding later)
      const captureResult = await agent.processIncomingAttachment({
        groupId: item.groupId,
        groupName: item.groupName,
        senderId: item.senderId,
        senderName: item.senderName,
        fileName: item.fileName,
        mimeType: item.mimeType,
        fileBuffer: buffer,
        whatsappMessageId: item.whatsappMessageId,
        receivedAt: item.receivedAt,
      });

      if (!captureResult.success) {
        throw new Error(captureResult.error || captureResult.reason || 'Falha na preservação do arquivo.');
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

      if (isCdnExpired) {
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
