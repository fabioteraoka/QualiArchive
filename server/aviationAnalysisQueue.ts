import fs from 'fs';
import { db } from './db';
import { storage } from './storage';
import { extractAviationText } from './aviationTextExtractor';
import { classifyAviationDocument } from './aviationClassifier';
import { isSupportedAviationImage, analyzeAviationImage } from './aviationVisualAnalyzer';
import {
  AnalysisQueueItem,
  AviationAnalysisStatus,
  DocumentRecord,
} from '../src/types';

export const MAX_CONCURRENT_ANALYSIS = 1; // 512 MB: análise lê arquivo/base64
export const MAX_ANALYSIS_ATTEMPTS = 2;
export const ANALYSIS_TIMEOUT_MS = 10000;

export class AviationAnalysisQueueService {
  private activeJobs: Set<string> = new Set();
  private isProcessing = false;

  /**
   * Enfileira um documento para análise aeronáutica de forma não-bloqueante
   * Garantias:
   * - Ocorre estritamente após a confirmação da preservação física e registro no SQLite.
   * - Não bloqueia a captura do WhatsApp nem o pipeline de recepção.
   * - Idempotente: se o documento já estiver na fila, não duplica.
   */
  public async enqueue(documentId: string, originalFileName: string): Promise<AnalysisQueueItem | null> {
    if (!documentId) return null;

    try {
      if (!db.enqueueAnalysisItem) {
        return null;
      }

      const item = await db.enqueueAnalysisItem({
        documentId,
        originalFileName,
        status: 'PENDING',
      });

      console.log(`[AviationAnalysis] Enfileirado documentId=${documentId} (${originalFileName})`);
      db.addLog({
        step: 'ANALISE_ENFILEIRADA',
        message: `Documento ${documentId} (${originalFileName}) enfileirado para análise aeronáutica determinística.`,
        level: 'INFO',
        documentId,
      });

      // Dispara o processamento assíncrono em segundo plano sem aguardar
      setImmediate(() => {
        this.processQueue().catch((err) => {
          console.error('[AviationAnalysis] Erro inesperado ao processar fila:', err);
        });
      });

      return item;
    } catch (err: any) {
      console.warn(`[AviationAnalysis] Falha não-bloqueante ao enfileirar doc ${documentId}:`, err?.message || err);
      return null;
    }
  }

  /**
   * Recupera itens interrompidos após reinicialização do servidor
   */
  public async recoverAndProcessQueue(): Promise<{ recoveredCount: number; pendingCount: number }> {
    try {
      let recovered = 0;
      if (db.resetRecoverableAnalysisItems) {
        recovered = db.resetRecoverableAnalysisItems();
      }

      const pending = db.getAnalysisQueueItems ? db.getAnalysisQueueItems('PENDING') : [];

      console.log(`[AviationAnalysis] Fila recuperada: ${recovered} tarefas retomadas, ${pending.length} pendentes.`);

      if (pending.length > 0) {
        setImmediate(() => {
          this.processQueue().catch(() => {});
        });
      }

      return {
        recoveredCount: recovered,
        pendingCount: pending.length,
      };
    } catch (err: any) {
      console.warn('[AviationAnalysis] Erro ao recuperar fila de análise:', err?.message || err);
      return { recoveredCount: 0, pendingCount: 0 };
    }
  }

  /**
   * Executa um ciclo de processamento da fila respeitando limite de concorrência
   */
  public async processQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      if (!db.getAnalysisQueueItems) return;

      while (this.activeJobs.size < MAX_CONCURRENT_ANALYSIS) {
        const pendingItems = db.getAnalysisQueueItems('PENDING');
        const nextItem = pendingItems.find((it: AnalysisQueueItem) => !this.activeJobs.has(it.documentId));

        if (!nextItem) break;

        this.activeJobs.add(nextItem.documentId);

        // Processa o item em segundo plano sem travar o loop
        this.processItem(nextItem)
          .catch((err) => {
            console.error(`[AviationAnalysis] Erro ao processar doc ${nextItem.documentId}:`, err);
          })
          .finally(() => {
            this.activeJobs.delete(nextItem.documentId);
            // Continua esvaziando a fila
            setImmediate(() => {
              this.processQueue().catch(() => {});
            });
          });
      }
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Processa individualmente um documento com timeout e tratamento defensivo
   */
  private async processItem(item: AnalysisQueueItem): Promise<void> {
    const { documentId, originalFileName } = item;
    const currentAttempt = item.attempts + 1;

    try {
      if (!db.updateAnalysisQueueItem) return;

      await db.updateAnalysisQueueItem(documentId, {
        status: 'PROCESSING',
        attempts: currentAttempt,
      });

      // Busca documento preservado no SQLite
      const doc = db.getDocumentById(documentId);
      if (!doc) {
        throw new Error(`Documento ${documentId} não encontrado no banco de dados.`);
      }

      // Executa análise com timeout estrito de segurança
      const result = await Promise.race([
        this.executeAnalysis(doc),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout de análise excedido (${ANALYSIS_TIMEOUT_MS}ms)`)), ANALYSIS_TIMEOUT_MS)
        ),
      ]);

      // Atualiza a fila de análise
      await db.updateAnalysisQueueItem(documentId, {
        status: result.status,
        suggestedFileName: result.suggestedFileName,
        aviationData: result.aviationData,
        lastError: result.lastError || null,
      });

      // Atualiza o documento no banco com os metadados aeronáuticos e nome sugerido
      // Sem alterar bytes, SHA-256 ou caminho físico!
      await db.updateDocument(documentId, {
        analysisStatus: result.status,
        suggestedFileName: result.suggestedFileName,
        aviationData: result.aviationData,
        lastError: result.lastError || null,
      });

      db.addLog({
        step: 'ANALISE_CONCLUIDA',
        message: `Análise aeronáutica concluída para ${documentId}: Status=${result.status} | Sugestão='${result.suggestedFileName}' | Confiança=${result.aviationData?.confidence}`,
        level: result.status === 'COMPLETED' ? 'SUCCESS' : 'INFO',
        documentId,
        details: {
          suggestedFileName: result.suggestedFileName,
          aircraft: result.aviationData?.aircraftRegistration,
          documentType: result.aviationData?.documentTypeLabel,
          evidenceCount: result.aviationData?.evidence?.length || 0,
        },
      });

      console.log(`[AviationAnalysis] Sucesso para ${documentId}: status=${result.status}, suggested=${result.suggestedFileName}`);
    } catch (err: any) {
      const errorMsg = err?.message || String(err);
      console.warn(`[AviationAnalysis] Falha ao analisar ${documentId} (tentativa ${currentAttempt}/${MAX_ANALYSIS_ATTEMPTS}):`, errorMsg);

      if (!db.updateAnalysisQueueItem) return;

      if (currentAttempt < MAX_ANALYSIS_ATTEMPTS) {
        // Reenfileira para uma nova tentativa
        await db.updateAnalysisQueueItem(documentId, {
          status: 'PENDING',
          attempts: currentAttempt,
          lastError: errorMsg,
        });
      } else {
        // Falha definitiva após limite de tentativas:
        // Mantém documento íntegro e seguro, marcando como FAILED/INCONCLUSIVE sem quebrar custódia
        await db.updateAnalysisQueueItem(documentId, {
          status: 'FAILED',
          attempts: currentAttempt,
          lastError: errorMsg,
          suggestedFileName: originalFileName,
        });

        await db.updateDocument(documentId, {
          analysisStatus: 'FAILED',
          suggestedFileName: originalFileName,
          lastError: errorMsg,
        });

        db.addLog({
          step: 'ANALISE_FALHA',
          message: `Análise aeronáutica não concluída para ${documentId}: ${errorMsg}. Nome original e integridade preservados.`,
          level: 'WARN',
          documentId,
        });
      }
    }
  }

  /**
   * Executa a extração e classificação em modo estritamente somente-leitura
   */
  private async executeAnalysis(doc: DocumentRecord): Promise<{
    status: AviationAnalysisStatus;
    suggestedFileName: string;
    aviationData: any;
    lastError?: string | null;
  }> {
    const filePath = doc.physicalPath || doc.storagePath;

    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error(`Arquivo físico não encontrado para leitura: ${filePath}`);
    }

    // Leitura somente-leitura dos bytes preservados
    const fileBuffer = fs.readFileSync(filePath);

    // Validação estrita de integridade: assegura que o arquivo nunca foi modificado
    const currentSha256 = storage.computeSha256(fileBuffer);
    if (currentSha256.toLowerCase() !== doc.sha256.toLowerCase()) {
      throw new Error(`Divergência de hash SHA-256 ao abrir arquivo para análise! Esperado: ${doc.sha256}, Real: ${currentSha256}`);
    }

    // Fase 2: Se for imagem suportada (JPG, PNG, WEBP), direciona para análise visual
    if (isSupportedAviationImage(doc.originalFileName, doc.mimeType)) {
      const visualResult = await analyzeAviationImage(
        fileBuffer,
        doc.originalFileName,
        doc.mimeType,
        doc.receivedAt
      );
      return {
        status: visualResult.status,
        suggestedFileName: visualResult.suggestedFileName,
        aviationData: visualResult.aviationData,
        lastError: visualResult.lastError || null,
      };
    }

    // Fase 1: Extração determinística de texto para documentos, planilhas e PDFs (máx 5MB)
    const extraction = extractAviationText(fileBuffer, doc.originalFileName, doc.mimeType);

    // Classificação de regras aeronáuticas e geração de nome sugerido sanitizado
    const classification = classifyAviationDocument(
      extraction.text,
      doc.originalFileName,
      doc.mimeType,
      doc.receivedAt
    );

    return {
      status: classification.status,
      suggestedFileName: classification.suggestedFileName,
      aviationData: classification.aviationData,
      lastError: null,
    };
  }

  /**
   * Força a reanálise de um documento específico (solicitado via API ou UI)
   */
  public async reanalyzeDocument(documentId: string): Promise<AnalysisQueueItem | null> {
    const doc = db.getDocumentById(documentId);
    if (!doc) {
      throw new Error(`Documento ${documentId} não encontrado.`);
    }

    if (db.updateAnalysisQueueItem && db.getAnalysisQueueItem) {
      const existing = db.getAnalysisQueueItem(documentId);
      if (existing) {
        await db.updateAnalysisQueueItem(documentId, {
          status: 'PENDING',
          attempts: 0,
          lastError: null,
        });
      } else if (db.enqueueAnalysisItem) {
        await db.enqueueAnalysisItem({
          documentId,
          originalFileName: doc.originalFileName,
          status: 'PENDING',
        });
      }
    }

    setImmediate(() => {
      this.processQueue().catch(() => {});
    });

    return db.getAnalysisQueueItem ? db.getAnalysisQueueItem(documentId) || null : null;
  }
}

export const aviationAnalysisQueue = new AviationAnalysisQueueService();
