import { Router, Request, Response, NextFunction } from 'express';
import { db } from './db';
import { storage } from './storage';
import { exportService, handleExportDownload } from './exportService';
import { aviationAnalysisQueue } from './aviationAnalysisQueue';

export const apiV1Router = Router();

// Simple API Key authentication middleware
const authenticateApiKey = (req: Request, res: Response, next: NextFunction) => {
  const configuredApiKey = process.env.QUALIS_API_KEY;
  // If a key is configured in env, require it; otherwise permit internal POC requests with bearer or x-api-key
  const authHeader = req.headers.authorization;
  const apiKeyHeader = req.headers['x-api-key'] as string;

  const token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : apiKeyHeader;

  if (configuredApiKey && configuredApiKey.trim().length > 0) {
    if (!token || token !== configuredApiKey) {
      res.status(401).json({
        error: 'Não autorizado. Forneça uma chave de API válida no header Authorization: Bearer <token> ou x-api-key.',
      });
      return;
    }
  } else {
    // If no key configured yet, allow access but remind via response header
    res.setHeader('X-Auth-Notice', 'QUALIS_API_KEY not configured in environment. Running in development mode.');
  }

  next();
};

apiV1Router.use(authenticateApiKey);

/**
 * GET /api/v1/documents
 * Query params: groupId, month (YYYY-MM), date (YYYY-MM-DD), sha256, documentType, documentNumber, status
 */
apiV1Router.get('/documents', (req: Request, res: Response) => {
  const { groupId, month, date, sha256, documentType, documentNumber, status } = req.query;

  const documents = db.queryDocuments({
    groupId: groupId as string,
    month: month as string,
    date: date as string,
    sha256: sha256 as string,
    documentType: documentType as string,
    documentNumber: documentNumber as string,
    status: status as string,
  });

  res.json({
    total: documents.length,
    filters: {
      groupId: groupId || null,
      month: month || null,
      date: date || null,
      sha256: sha256 || null,
      documentType: documentType || null,
      documentNumber: documentNumber || null,
      status: status || null,
    },
    data: documents,
  });
});

/**
 * GET /api/v1/documents/:id
 */
apiV1Router.get('/documents/:id', (req: Request, res: Response) => {
  const doc = db.getDocumentById(req.params.id);
  if (!doc) {
    res.status(404).json({ error: `Documento '${req.params.id}' não encontrado.` });
    return;
  }
  res.json(doc);
});

/**
 * GET /api/v1/documents/:id/download
 * Streams the physical original file without altering bytes
 */
apiV1Router.get('/documents/:id/download', async (req: Request, res: Response) => {
  const doc = db.getDocumentById(req.params.id);
  if (!doc) {
    res.status(404).json({ error: `Documento '${req.params.id}' não encontrado.` });
    return;
  }

  if (doc.status === 'ERRO' || !doc.storagePath) {
    res.status(404).json({ error: 'Arquivo indisponível ou em estado de erro.' });
    return;
  }

  const fileData = await storage.getStoredFile(doc.storagePath, doc.storedFileName, doc.id);
  if (!fileData) {
    res.status(404).json({ error: 'Arquivo físico não localizado no Cloud Storage ou storage local.' });
    return;
  }

  res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
  res.setHeader('Content-Length', fileData.buffer.length);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${encodeURIComponent(doc.originalFileName)}"`
  );
  res.send(fileData.buffer);
});

/**
 * GET /api/v1/groups
 */
apiV1Router.get('/groups', (req: Request, res: Response) => {
  const groups = db.getGroups();
  res.json({
    total: groups.length,
    data: groups,
  });
});

/**
 * GET /api/v1/logs
 */
apiV1Router.get('/logs', (req: Request, res: Response) => {
  const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 100;
  const logs = db.getLogs(limit);
  res.json({
    total: logs.length,
    data: logs,
  });
});

/**
 * GET /api/v1/exports
 */
apiV1Router.get('/exports', (req: Request, res: Response) => {
  const exports = db.getExports();
  res.json({
    total: exports.length,
    data: exports,
  });
});

/**
 * POST /api/v1/exports
 * Body: { year?: number, month?: number }
 */
apiV1Router.post('/exports', async (req: Request, res: Response) => {
  try {
    const now = new Date();
    const year = req.body.year ? parseInt(req.body.year, 10) : now.getFullYear();
    const month = req.body.month ? parseInt(req.body.month, 10) : now.getMonth() + 1;

    if (month < 1 || month > 12) {
      res.status(400).json({ error: 'Mês inválido. Deve ser entre 1 e 12.' });
      return;
    }

    const exportRecord = await exportService.generateMonthlyExport({ year, month });
    res.status(201).json({
      success: true,
      message: `Pacote de exportação mensal para ${year}/${String(month).padStart(2, '0')} gerado com sucesso.`,
      export: exportRecord,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/**
 * GET /api/v1/exports/:id/download
 */
apiV1Router.get('/exports/:id/download', handleExportDownload);
apiV1Router.head('/exports/:id/download', handleExportDownload);

/**
 * POST /api/v1/documents/:id/validate-pre-delete
 * Pre-deletion validation: checks export existence and hash match before deletion
 */
apiV1Router.post('/documents/:id/validate-pre-delete', async (req: Request, res: Response) => {
  try {
    const report = await exportService.validatePreDelete(req.params.id);
    res.json(report);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || String(err) });
  }
});

/**
 * DELETE /api/v1/documents/:id/metadata
 * Exclusão estrita apenas de metadados do Firestore / Banco, preservando arquivos físicos do Storage
 */
apiV1Router.delete('/documents/:id/metadata', async (req: Request, res: Response) => {
  try {
    const confirmed = req.body?.confirmed === true || req.query?.confirmed === 'true';
    if (!confirmed) {
      res.status(400).json({
        error: 'Confirmação obrigatória. Envie { "confirmed": true } no corpo da requisição ou ?confirmed=true para autorizar a exclusão de metadados.',
      });
      return;
    }

    const result = await db.deleteDocumentMetadata(req.params.id);
    if (!result.deleted) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }

    res.json({
      success: true,
      message: `Metadados do documento '${req.params.id}' excluídos do Cloud Firestore. O arquivo original no Cloud Storage foi mantido intacto.`,
      document: result.document,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/**
 * DELETE /api/v1/documents/:id/physical-file
 * Exclusão do arquivo no Storage (operação separada da exclusão de metadados)
 */
apiV1Router.delete('/documents/:id/physical-file', async (req: Request, res: Response) => {
  try {
    const confirmed = req.body?.confirmed === true || req.query?.confirmed === 'true';
    if (!confirmed) {
      res.status(400).json({
        error: 'Confirmação obrigatória. Envie { "confirmed": true } no corpo da requisição ou ?confirmed=true para autorizar a exclusão física do Storage.',
      });
      return;
    }

    const doc = db.getDocumentById(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }

    const delRes = await storage.deletePhysicalFile(doc.storagePath);
    db.addLog({
      step: 'ARQUIVO_STORAGE_EXCLUIDO',
      message: `Arquivo físico do documento '${doc.id}' foi removido do Cloud Storage / mirror local. Metadados no banco permanecem inalterados.`,
      level: 'WARN',
      documentId: doc.id,
      groupId: doc.groupId,
      groupName: doc.groupName,
    });

    res.json({
      success: true,
      message: `Arquivo físico do documento '${doc.id}' removido do Storage.`,
      details: delRes,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/**
 * GET /api/v1/aviation/queue
 */
apiV1Router.get('/aviation/queue', (req: Request, res: Response) => {
  const status = req.query.status as any;
  const items = db.getAnalysisQueueItems ? db.getAnalysisQueueItems(status) : [];
  res.json({
    total: items.length,
    data: items,
  });
});

/**
 * POST /api/v1/aviation/reanalyze/:id
 */
apiV1Router.post('/aviation/reanalyze/:id', async (req: Request, res: Response) => {
  try {
    const queueItem = await aviationAnalysisQueue.reanalyzeDocument(req.params.id);
    res.json({
      success: true,
      message: `Análise do documento '${req.params.id}' reenfileirada com sucesso.`,
      queueItem,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

