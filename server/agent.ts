import fs from 'fs';
import { db } from './db';
import { storage } from './storage';
import { exportService } from './exportService';
import { aviationAnalysisQueue } from './aviationAnalysisQueue';
import { DocumentRecord, DocumentStatus, IdentificationStatus, IdentificationMethod } from '../src/types';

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
  errorCode?: string;
  reason?: 'GRUPO_NAO_AUTORIZADO' | 'ANEXO_INVALIDO' | 'FALHA_PROCESSAMENTO' | 'FALHA_INTEGRIDADE';
}

export class WhatsAppCaptureAgent {
  /**
   * Deterministic initial document classifier:
   * Extracts initial document type and document number strictly by file name / metadata pattern.
   * NEVER runs OCR or sends documents to AI.
   */
  private classifyInitialMetadata(fileName: string): {
    documentType: string;
    documentNumber: string | null;
    identificationStatus: IdentificationStatus;
    identificationMethod: IdentificationMethod;
    identificationConfidence: number;
  } {
    const lower = fileName.toLowerCase();

    // Ordem de Serviço (OS)
    const osMatch = fileName.match(/(?:OS|ORDEM[_\s-]?SERVICO)[_\s-]?([A-Z0-9_-]+)/i);
    if (osMatch) {
      return {
        documentType: 'ORDEM_SERVICO',
        documentNumber: osMatch[1] || null,
        identificationStatus: 'IDENTIFICADO',
        identificationMethod: 'PADRAO_NOME_ARQUIVO',
        identificationConfidence: 0.85,
      };
    }

    // Relatório de Campo ou Diário
    if (lower.includes('relatorio') || lower.includes('rdo') || lower.includes('diario')) {
      const relMatch = fileName.match(/(?:RELATORIO|RDO|DIARIO)[_\s-]?([A-Z0-9_-]+)/i);
      return {
        documentType: 'RELATORIO_CAMPO',
        documentNumber: relMatch ? relMatch[1] : null,
        identificationStatus: 'IDENTIFICADO',
        identificationMethod: 'PADRAO_NOME_ARQUIVO',
        identificationConfidence: 0.8,
      };
    }

    // Livro de Bordo
    if (lower.includes('livro') || lower.includes('bordo')) {
      const lbMatch = fileName.match(/(?:LIVRO|BORDO)[_\s-]?([A-Z0-9_-]+)/i);
      return {
        documentType: 'LIVRO_BORDO',
        documentNumber: lbMatch ? lbMatch[1] : null,
        identificationStatus: 'IDENTIFICADO',
        identificationMethod: 'PADRAO_NOME_ARQUIVO',
        identificationConfidence: 0.85,
      };
    }

    // Fotos de Campo
    if (['jpg', 'jpeg', 'png', 'webp'].some((ext) => lower.endsWith('.' + ext))) {
      return {
        documentType: 'FOTO_CAMPO',
        documentNumber: null,
        identificationStatus: 'IDENTIFICADO',
        identificationMethod: 'REGRAS_METADADOS',
        identificationConfidence: 0.7,
      };
    }

    // Planilhas
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
      return {
        documentType: 'PLANILHA_MEDICAO',
        documentNumber: null,
        identificationStatus: 'IDENTIFICADO',
        identificationMethod: 'REGRAS_METADADOS',
        identificationConfidence: 0.75,
      };
    }

    // Documento Geral
    return {
      documentType: 'DOCUMENTO_GERAL',
      documentNumber: null,
      identificationStatus: 'PENDENTE',
      identificationMethod: 'NAO_APLICADO',
      identificationConfidence: 0.0,
    };
  }

  /**
   * Main capture pipeline fulfilling strict non-destructive preservation:
   * 1. Check whitelist
   * 2. Calculate SHA-256 BEFORE registering document
   * 3. Save original untouched file to Cloud Storage for Firebase and local mirror
   * 4. Register in Cloud Firestore documents collection
   * 5. Never alter original file, never OCR, never AI
   */
  public async processIncomingAttachment(payload: IncomingWhatsAppPayload): Promise<CaptureResult> {
    const receivedTime = payload.receivedAt || new Date().toISOString();
    const cleanGroupId = (payload.groupId || '').trim();

    // Seção 9: groupId (JID) é obrigatório. Sem fallback para groupName ou DESCONHECIDO
    if (!cleanGroupId) {
      db.addLog({
        step: 'GRUPO_REJEITADO',
        message: 'Captura rejeitada: Identificador do grupo (JID) é obrigatório. O arquivo nunca deve entrar na custódia.',
        level: 'WARN',
      });
      return {
        success: false,
        reason: 'GRUPO_NAO_AUTORIZADO',
        error: 'Identificador do grupo (JID) não fornecido.',
      };
    }

    // 1. Log: Anexo identificado
    db.addLog({
      step: 'ANEXO_IDENTIFICADO',
      message: `Anexo identificado: ${payload.fileName} (${payload.mimeType || 'application/octet-stream'}) de ${payload.senderName || payload.senderId}`,
      level: 'INFO',
      groupId: cleanGroupId,
      groupName: payload.groupName,
    });

    // 2. Validate Whitelist strictly by JID before proceeding with download/saving (Seção 8, 9, 32)
    const authCheck = db.isGroupAuthorized(cleanGroupId);
    if (!authCheck.authorized) {
      db.addLog({
        step: 'GRUPO_REJEITADO',
        message: `Grupo '${cleanGroupId}' REJEITADO: Não consta na lista branca autorizada ou está inativo. Download cancelado e anexo não custodiado. O arquivo nunca deve entrar na custódia.`,
        level: 'WARN',
        groupId: cleanGroupId,
        groupName: payload.groupName,
      });

      return {
        success: false,
        reason: 'GRUPO_NAO_AUTORIZADO',
        error: `Grupo '${cleanGroupId}' não autorizado para captura.`,
      };
    }

    const authorizedGroup = authCheck.group!;
    const effectiveGroupJid = authorizedGroup.jid || cleanGroupId;

    // 3. Log: Download iniciado
    db.addLog({
      step: 'DOWNLOAD_INICIADO',
      message: `Iniciando download e decodificação do anexo '${payload.fileName}'...`,
      level: 'INFO',
      groupId: effectiveGroupJid,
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
        groupId: effectiveGroupJid,
        groupName: authorizedGroup.name,
      });

      // 5. Calculate SHA-256 BEFORE registering document (Item 3 & 4)
      const sha256 = storage.computeSha256(buffer);
      db.addLog({
        step: 'HASH_CALCULADO',
        message: `SHA-256 gerado antes do registro: ${sha256}`,
        level: 'INFO',
        groupId: effectiveGroupJid,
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
          groupId: effectiveGroupJid,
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

      // 8. Initial Classification (strictly metadata/filename based, NO OCR, NO AI)
      const classification = this.classifyInitialMetadata(payload.fileName);

      // 9. Store file strictly preserving original bytes
      const storageResult = await storage.saveOriginalFile(docId, payload.fileName, buffer, {
        source: 'WHATSAPP',
        whatsappMessageId: payload.whatsappMessageId || null,
        whatsappMediaId: payload.mediaId || null,
        groupId: effectiveGroupJid,
        groupName: authorizedGroup.name,
        senderId: payload.senderId,
        senderName: payload.senderName,
        mimeType: payload.mimeType,
        sha256,
        receivedAt: receivedTime,
        status,
        duplicateDetected,
        duplicateOf,
        pageCount,
        documentType: classification.documentType,
        documentNumber: classification.documentNumber,
        identificationStatus: classification.identificationStatus,
      });

      // 9.1 Validação de Integridade pós-gravação física (Seção 19)
      const physicalFilePath = storageResult.absoluteFilePath;
      if (!fs.existsSync(physicalFilePath)) {
        throw new Error(`Arquivo físico não encontrado no caminho gravado: ${physicalFilePath}`);
      }
      const physicalBuffer = fs.readFileSync(physicalFilePath);
      const physicalSha256 = storage.computeSha256(physicalBuffer);
      if (physicalSha256.toLowerCase() !== sha256.toLowerCase()) {
        try { fs.unlinkSync(physicalFilePath); } catch (_) {}
        db.addLog({
          step: 'FALHA_INTEGRIDADE',
          message: `FALHA DE INTEGRIDADE: SHA-256 do arquivo gravado (${physicalSha256}) difere do buffer recebido (${sha256}). Documento não preservado.`,
          level: 'ERROR',
          documentId: docId,
          groupId: effectiveGroupJid,
        });
        return {
          success: false,
          reason: 'FALHA_INTEGRIDADE',
          error: 'Falha de integridade: SHA-256 do arquivo gravado diverge do buffer recebido.',
        };
      }

      db.addLog({
        step: 'INTEGRIDADE_CONFIRMADA',
        message: `Integridade física confirmada: SHA-256 do arquivo em disco idêntico ao buffer recebido (${sha256}).`,
        level: 'INFO',
        documentId: docId,
        groupId: effectiveGroupJid,
      });

      db.addLog({
        step: 'ARQUIVO_ARMAZENADO',
        message: `Arquivo original gravado em '${storageResult.storagePath}'. Bytes intactos. Metadados metadata.json criados no diretório do storage.`,
        level: 'SUCCESS',
        documentId: docId,
        groupId: effectiveGroupJid,
        groupName: authorizedGroup.name,
      });

      // 10. Register Document in SQLite database
      const docRecord: DocumentRecord = {
        id: docId,
        source: 'WHATSAPP',
        whatsappMessageId: payload.whatsappMessageId || null,
        whatsappMediaId: payload.mediaId || null,
        groupId: effectiveGroupJid,
        groupName: authorizedGroup.name,
        senderId: payload.senderId,
        senderName: payload.senderName,
        originalFileName: payload.fileName,
        storedFileName: storageResult.storedFileName,
        internalFileName: storageResult.storedFileName,
        mimeType: payload.mimeType || 'application/octet-stream',
        extension: storageResult.extension,
        sizeBytes: storageResult.sizeBytes,
        sha256,
        receivedAt: receivedTime,
        capturedAt: new Date().toISOString(),
        status,
        storagePath: storageResult.storagePath,
        physicalPath: storageResult.absoluteFilePath,
        retryCount: 0,
        duplicateDetected,
        duplicateOf,
        documentType: classification.documentType,
        documentNumber: classification.documentNumber,
        identificationStatus: classification.identificationStatus,
        identificationMethod: classification.identificationMethod,
        identificationConfidence: classification.identificationConfidence,
        createdAt: new Date().toISOString(),
        pageCount,
        syncedToFirebase: storageResult.uploadedToCloud,
      };

      await db.insertDocument(docRecord);

      // Fila de Análise Aeronáutica (Fase 1) - Estritamente assíncrona e não-bloqueante
      // A captura do WhatsApp NUNCA aguarda a análise e falhas não afetam a custódia
      try {
        aviationAnalysisQueue.enqueue(docId, payload.fileName).catch((err) => {
          console.warn(`[Agent] Falha não-crítica ao enfileirar análise para doc ${docId}:`, err?.message || err);
        });
      } catch (err) {
        console.warn(`[Agent] Falha não-crítica ao disparar análise para doc ${docId}:`, err);
      }

      // Trigger automático do Modelo 2: gera pacotes em lote assim que arquivos somarem 5MB
      const docDate = docRecord.receivedAt
        ? new Date(docRecord.receivedAt)
        : (docRecord.createdAt ? new Date(docRecord.createdAt) : new Date());
      const validDocDate = isNaN(docDate.getTime()) ? new Date() : docDate;
      exportService.checkAndTriggerAutoBatchExport({
        targetYear: validDocDate.getFullYear(),
        targetMonth: validDocDate.getMonth() + 1,
        maxBatches: 2,
      }).catch((err) => {
        console.warn('[AutoExport] Falha na verificação de lote pós-captura:', err?.message || err);
      });

      db.addLog({
        step: 'DOCUMENTO_REGISTRADO',
        message: `Documento ${docId} registrado com sucesso no SQLite local com status '${status}'. Nome físico: '${storageResult.storedFileName}' | Hash: ${sha256.substring(0, 10)}...`,
        level: 'SUCCESS',
        documentId: docId,
        groupId: effectiveGroupJid,
        groupName: authorizedGroup.name,
      });

      return {
        success: true,
        document: docRecord,
      };
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const errorCode = (err as any)?.code ? String((err as any).code) : undefined;
      const isDiskError = /^(EACCES|EPERM|ENOSPC|EROFS|EIO|ENOTDIR|EFBIG|EDQUOT|SQLITE_FULL|SQLITE_CANTOPEN|SQLITE_IOERR|SQLITE_READONLY)$/.test(errorCode || '')
        || /\b(EACCES|EPERM|ENOSPC|EROFS|EIO|ENOTDIR|EFBIG|EDQUOT)\b|permission denied|no space left|read-only file system/i.test(errorMsg);
      if (isDiskError) {
        // Não registrar documento ERRO: a fila mantém o item pendente e retoma
        // quando o disco voltar, sem bloquear a nova tentativa como duplicado.
        db.addLog({
          step: 'ERRO_DISCO_CAPTURA',
          message: `Disco/permissão indisponível ao arquivar '${payload.fileName}': ${errorMsg}. Item permanece pendente na fila.`,
          level: 'ERROR',
          groupId: effectiveGroupJid,
          groupName: authorizedGroup.name,
        });
        return { success: false, reason: 'FALHA_PROCESSAMENTO', error: errorMsg, errorCode };
      }

      const errDocId = db.getNextDocumentId();
      const errRecord: DocumentRecord = {
        id: errDocId,
        source: 'WHATSAPP',
        whatsappMessageId: payload.whatsappMessageId || null,
        whatsappMediaId: payload.mediaId || null,
        groupId: effectiveGroupJid,
        groupName: authorizedGroup.name,
        senderId: payload.senderId,
        senderName: payload.senderName,
        originalFileName: payload.fileName,
        storedFileName: 'error.bin',
        internalFileName: 'error.bin',
        mimeType: payload.mimeType || 'application/octet-stream',
        extension: payload.fileName.split('.').pop() || 'bin',
        sizeBytes: payload.fileBuffer ? payload.fileBuffer.length : 0,
        sha256: payload.fileBuffer ? storage.computeSha256(payload.fileBuffer) : 'ERRO_BUFFER',
        receivedAt: receivedTime,
        capturedAt: null,
        status: 'ERRO',
        storagePath: '',
        retryCount: 0,
        lastError: errorMsg,
        duplicateDetected: false,
        documentType: 'NAO_CLASSIFICADO',
        documentNumber: null,
        identificationStatus: 'NAO_IDENTIFICADO',
        identificationMethod: 'NAO_APLICADO',
        identificationConfidence: 0.0,
        createdAt: new Date().toISOString(),
      };

      await db.insertDocument(errRecord);

      db.addLog({
        step: 'ERRO_CAPTURA',
        message: `Falha na captura do anexo '${payload.fileName}': ${errorMsg}. Registrado como erro para retry.`,
        level: 'ERROR',
        documentId: errDocId,
        groupId: effectiveGroupJid,
        groupName: authorizedGroup.name,
      });

      return {
        success: false,
        reason: 'FALHA_PROCESSAMENTO',
        error: errorMsg,
        errorCode,
        document: errRecord,
      };
    }
  }

  /**
   * Retry mechanism for documents in ERRO state
   */
  public async retryDocument(docId: string): Promise<DocumentRecord | null> {
    const doc = db.getDocumentById(docId);
    if (!doc || doc.status !== 'ERRO') {
      return null;
    }

    db.addLog({
      step: 'RETRY_INICIADO',
      message: `Iniciando reprocessamento manual do documento ${docId} (tentativa ${(doc.retryCount || 0) + 1})...`,
      level: 'INFO',
      documentId: docId,
      groupId: doc.groupId,
      groupName: doc.groupName,
    });

    const updated = await db.updateDocument(docId, {
      retryCount: (doc.retryCount || 0) + 1,
      lastError: null,
      status: 'RECEBIDO',
    });

    return updated || null;
  }
}

export const agent = new WhatsAppCaptureAgent();
