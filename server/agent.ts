import { db } from './db';
import { storage } from './storage';
import { DocumentRecord, DocumentStatus } from '../src/types';

export interface IncomingWhatsAppPayload {
  groupId: string;
  groupName?: string;
  senderId: string;
  senderName: string;
  fileName: string;
  mimeType: string;
  fileBuffer: Buffer;
  receivedAt?: string;
  whatsappMessageId?: string;
  mediaId?: string;
}

export interface CaptureResult {
  success: boolean;
  document?: DocumentRecord;
  error?: string;
  reason?: 'GRUPO_NAO_AUTORIZADO' | 'ANEXO_INVALIDO' | 'FALHA_PROCESSAMENTO';
}

export class WhatsAppCaptureAgent {
  /**
   * Main capture pipeline fulfilling strict non-destructive preservation
   */
  public async processIncomingAttachment(payload: IncomingWhatsAppPayload): Promise<CaptureResult> {
    const receivedTime = payload.receivedAt || new Date().toISOString();
    const groupIdentifier = payload.groupId || payload.groupName || 'DESCONHECIDO';

    // 1. Log: Anexo identificado
    db.addLog({
      step: 'ANEXO_IDENTIFICADO',
      message: `Anexo identificado: ${payload.fileName} (${payload.mimeType || 'application/octet-stream'}) de ${payload.senderName || payload.senderId}`,
      level: 'INFO',
      groupId: payload.groupId,
      groupName: payload.groupName,
    });

    // 2. Validate Whitelist strictly before proceeding with download/saving
    const authCheck = db.isGroupAuthorized(groupIdentifier);
    if (!authCheck.authorized) {
      db.addLog({
        step: 'GRUPO_REJEITADO',
        message: `Grupo '${payload.groupName || payload.groupId}' REJEITADO: Não consta na lista branca autorizada ou está inativo. Download cancelado e anexo descartado.`,
        level: 'WARN',
        groupId: payload.groupId,
        groupName: payload.groupName,
      });

      return {
        success: false,
        reason: 'GRUPO_NAO_AUTORIZADO',
        error: `Grupo '${payload.groupName || payload.groupId}' não autorizado para captura.`,
      };
    }

    const authorizedGroup = authCheck.group!;

    // 3. Log: Download iniciado
    db.addLog({
      step: 'DOWNLOAD_INICIADO',
      message: `Iniciando download e decodificação do anexo '${payload.fileName}'...`,
      level: 'INFO',
      groupId: authorizedGroup.id,
      groupName: authorizedGroup.name,
    });

    try {
      const buffer = payload.fileBuffer;
      if (!buffer || buffer.length === 0) {
        throw new Error('Arquivo vazio ou corrompido no recebimento.');
      }

      // 4. Log: Download concluído
      db.addLog({
        step: 'DOWNLOAD_CONCLUIDO',
        message: `Download concluído com sucesso (${(buffer.length / 1024).toFixed(1)} KB). Bytes originais preservados.`,
        level: 'INFO',
        groupId: authorizedGroup.id,
        groupName: authorizedGroup.name,
      });

      // 5. Calculate SHA-256 (no OCR, no resize, no compression, no alteration)
      const sha256 = storage.computeSha256(buffer);
      db.addLog({
        step: 'HASH_CALCULADO',
        message: `SHA-256 calculado: ${sha256}`,
        level: 'INFO',
        groupId: authorizedGroup.id,
        groupName: authorizedGroup.name,
      });

      // 6. Duplicate check against existing documents
      const existingDoc = db.findDocumentByHash(sha256);
      let status: DocumentStatus = 'CAPTURADO';
      let duplicateDetected = false;
      let duplicateOf: string | null = null;

      if (existingDoc) {
        status = 'DUPLICADO';
        duplicateDetected = true;
        duplicateOf = existingDoc.id;
        db.addLog({
          step: 'DUPLICIDADE_DETECTADA',
          message: `Duplicidade detectada: Arquivo possui mesmo hash SHA-256 do documento ${existingDoc.id}. Preservando novo registro sem sobrescrever o anterior.`,
          level: 'WARN',
          documentId: existingDoc.id,
          groupId: authorizedGroup.id,
        });
      }

      // 7. Generate internal document ID
      const docId = db.getNextDocumentId();

      // Check PDF page count if applicable (metadata only, without modifying buffer)
      let pageCount: number | undefined = undefined;
      if (
        payload.fileName.toLowerCase().endsWith('.pdf') ||
        (payload.mimeType && payload.mimeType.toLowerCase().includes('pdf'))
      ) {
        pageCount = storage.countPdfPages(buffer);
      }

      // 8. Store file strictly preserving original bytes in private storage
      const storageResult = storage.saveOriginalFile(docId, payload.fileName, buffer, {
        source: 'WHATSAPP_EVOLUTION_API',
        whatsappMessageId: payload.whatsappMessageId || null,
        mediaId: payload.mediaId || null,
        groupId: authorizedGroup.id,
        groupName: authorizedGroup.name,
        senderId: payload.senderId,
        senderName: payload.senderName,
        mimeType: payload.mimeType,
        pageCount,
      });

      db.addLog({
        step: 'ARQUIVO_ARMAZENADO',
        message: `Arquivo armazenado intacto em: ${storageResult.storagePath}/${storageResult.storedFileName}`,
        level: 'SUCCESS',
        documentId: docId,
        groupId: authorizedGroup.id,
      });

      // 9. Register Document in Database with complete metadata
      const capturedAt = new Date().toISOString();
      const documentRecord: DocumentRecord = {
        id: docId,
        source: 'WHATSAPP_EVOLUTION_API',
        whatsappMessageId: payload.whatsappMessageId || null,
        mediaId: payload.mediaId || null,
        groupId: authorizedGroup.id,
        groupName: authorizedGroup.name,
        senderId: payload.senderId,
        senderName: payload.senderName,
        originalFileName: payload.fileName,
        internalFileName: storageResult.storedFileName,
        storedFileName: storageResult.storedFileName,
        mimeType: payload.mimeType || 'application/octet-stream',
        extension: storageResult.extension,
        sizeBytes: storageResult.sizeBytes,
        sha256: storageResult.sha256,
        receivedAt: receivedTime,
        capturedAt,
        status,
        storagePath: storageResult.storagePath,
        retryCount: 0,
        lastError: null,
        errorMessage: null,
        duplicateDetected,
        duplicateOf,
        createdAt: capturedAt,
        pageCount,
      };

      db.insertDocument(documentRecord);

      db.addLog({
        step: 'METADADOS_REGISTRADOS',
        message: `Metadados do documento ${docId} registrados no banco. STATUS: ${status}`,
        level: 'SUCCESS',
        documentId: docId,
        groupId: authorizedGroup.id,
      });

      return {
        success: true,
        document: documentRecord,
      };
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const docId = db.getNextDocumentId();

      db.addLog({
        step: 'ERRO',
        message: `Erro ao capturar anexo '${payload.fileName}': ${errorMsg}`,
        level: 'ERROR',
        documentId: docId,
        groupId: authorizedGroup.id,
      });

      // Record error document to prevent silent loss
      const errorRecord: DocumentRecord = {
        id: docId,
        source: 'WHATSAPP_EVOLUTION_API',
        whatsappMessageId: payload.whatsappMessageId || null,
        mediaId: payload.mediaId || null,
        groupId: authorizedGroup.id,
        groupName: authorizedGroup.name,
        senderId: payload.senderId,
        senderName: payload.senderName,
        originalFileName: payload.fileName,
        internalFileName: 'error.bin',
        storedFileName: 'error.bin',
        mimeType: payload.mimeType || 'application/octet-stream',
        extension: 'bin',
        sizeBytes: 0,
        sha256: '',
        receivedAt: receivedTime,
        capturedAt: null,
        status: 'ERRO',
        storagePath: '',
        retryCount: 0,
        lastError: errorMsg,
        errorMessage: errorMsg,
        duplicateDetected: false,
        duplicateOf: null,
        createdAt: new Date().toISOString(),
      };
      db.insertDocument(errorRecord);

      return {
        success: false,
        reason: 'FALHA_PROCESSAMENTO',
        error: errorMsg,
        document: errorRecord,
      };
    }
  }

  /**
   * Retry processing an error document
   */
  public async retryDocument(docId: string): Promise<DocumentRecord | null> {
    const doc = db.getDocumentById(docId);
    if (!doc || (doc.status !== 'ERRO' && doc.status !== 'PENDENTE')) return null;

    db.addLog({
      step: 'RETRY',
      message: `Tentativa de reprocessamento para o documento ${docId} (Tentativa #${doc.retryCount + 1})`,
      level: 'INFO',
      documentId: docId,
      groupId: doc.groupId,
    });

    doc.retryCount += 1;
    doc.status = 'PENDENTE';
    doc.lastError = 'Tentativa de reprocessamento agendada. Aguardando reaquisição de dados do gateway.';
    doc.errorMessage = doc.lastError;
    db.updateDocument(docId, doc);

    return doc;
  }
}

export const agent = new WhatsAppCaptureAgent();
