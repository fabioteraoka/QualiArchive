import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import { db } from './server/db';
import { storage } from './server/storage';
import { agent } from './server/agent';
import { testRunner } from './server/testRunner';
import { baileysConnector } from './server/baileysConnector';
import { apiV1Router } from './server/apiV1';
import { exportService, handleExportDownload } from './server/exportService';
import { preservationQueue } from './server/preservationQueue';
import { aviationAnalysisQueue } from './server/aviationAnalysisQueue';
import { exec } from 'child_process';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import { resolveConfigPath } from './server/pathUtils';
import { CONFIG, printStartupPaths, validateWritableDataPaths } from './server/config';
import { getPassageState } from './server/passage/runtime';
import {
  archivedMessageIdFromDocumentId,
  mergeCapturedDocuments,
  passageItemToDocumentRecord,
  withArchivedGroupCounts,
} from './server/passage/archivedDocuments';
import type { DocumentRecord } from './src/types';
import { boundedEnvInt, memorySnapshot } from './server/memoryLimits';
import os from 'os';


// Prevenção de quebra do processo por eventos não tratados de sockets/streams (ex: TypeError: terminated)
process.on('uncaughtException', (err: any) => {
  console.warn('[Process] Exceção não capturada interceptada (uncaughtException):', err?.message || err);
});

process.on('unhandledRejection', (reason: any) => {
  console.warn('[Process] Rejeição de Promise interceptada (unhandledRejection):', (reason as any)?.message || reason);
});

function resolvePort(): number {
  const portArgIdx = process.argv.indexOf('--port');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const val = parseInt(process.argv[portArgIdx + 1], 10);
    if (!isNaN(val)) return val;
  }
  if (process.env.PORT) {
    const val = parseInt(process.env.PORT, 10);
    if (!isNaN(val)) return val;
  }
  return 3000;
}

const PORT = resolvePort();
const upload = multer({
  // Disco temporário: upload manual não ocupa 50 MB de RAM por arquivo.
  storage: multer.diskStorage({ destination: os.tmpdir() }),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
});
function readUploadedFileBuffer(file: Express.Multer.File): Buffer {
  try {
    return fs.readFileSync(file.path);
  } finally {
    try { fs.unlinkSync(file.path); } catch { /* temporário já removido */ }
  }
}

async function startServer() {
  const app = express();

  // Diretório raiz físico centralizado (CONFIG.resolvedArchivePath / LOCAL_ARCHIVE_PATH - Seção 17)
  const activePath = CONFIG.resolvedArchivePath;

  // Sem raiz absoluta e gravável, não inicia: é assim que grupos/arquivos somem em silêncio.
  validateWritableDataPaths();

  // Log claro e padronizado na inicialização informando os caminhos efetivamente utilizados (Seção 34)
  printStartupPaths();

  // Fluxo de passagem (PASSAGE_MODE=on): restaura whitelist/sessão do estado
  // externo antes de qualquer conexão. Desligado, nada muda. Credencial
  // faltando ou falha de restauração: aviso claro uma vez, sem apagar
  // whitelist/arquivos e sem loop de restart — segue no fluxo local.
  const syncPassageWhitelist = () => {
    const passage = getPassageState(db);
    if (passage.mode === 'on') {
      passage.runtime.syncLocalWhitelist().catch((err: any) =>
        console.warn('[Passagem] Falha ao sincronizar whitelist:', err?.message || err)
      );
    }
  };
  const passageBoot = getPassageState(db);
  if (passageBoot.mode === 'error') {
    console.error(`[Passagem] ${passageBoot.message}`);
    db.addLog({ step: 'PASSAGEM_CONFIG_ERRO', message: passageBoot.message, level: 'ERROR' });
  } else if (passageBoot.mode === 'on') {
    try {
      const summary = await passageBoot.runtime.init(baileysConnector.getAuthDir());
      // Pendentes do estado externo voltam para a fila local (dedup por
      // messageId nos dois lados); o download espera o socket conectar.
      for (const item of summary.pending) {
        if (item.rawMessageData) {
          await preservationQueue.enqueue({
            whatsappMessageId: item.messageId,
            groupId: item.groupJid,
            groupName: item.groupName,
            senderId: item.senderId,
            senderName: item.senderName,
            fileName: item.fileName,
            mimeType: item.mimeType,
            receivedAt: item.receivedAt,
            rawMessageData: item.rawMessageData as any,
          }).catch((err: any) => console.warn('[Passagem] Falha ao reenfileirar pendente:', err?.message || err));
        }
      }
    } catch (err: any) {
      const message = `Falha ao restaurar estado externo da passagem na subida (${err?.message || err}). Whitelist/arquivos locais preservados; seguindo no fluxo local.`;
      console.error(`[Passagem] ${message}`);
      db.addLog({ step: 'PASSAGEM_RESTAURACAO_ERRO', message, level: 'ERROR' });
    }
  }

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // Request logger for API routes
  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/documents') || req.path.startsWith('/groups') || req.path === '/health' || req.path === '/logs') {
      console.log(`[API] ${req.method} ${req.path}`);
    }
    next();
  });

  // ==========================================
  // SPECIFIED API ROUTES (Section 24)
  // ==========================================

  // 1. GET /health & /api/health (Público - Render Healthcheck)
  const handleHealth = async (req: Request, res: Response) => {
    const status = db.getAgentStatus();
    // Fila real mora no Neon (passagem): container novo zera a local e a
    // health mentiria 0. Agregado com cache de 60s no runtime.
    let queue: Record<string, unknown> = { ...preservationQueue.getQueueSummary(), source: 'local' };
    const passageForHealth = getPassageState(db);
    if (passageForHealth.mode === 'on') {
      try {
        const counts = await passageForHealth.runtime.queueCounts();
        queue = { ...counts, activeDownloads: preservationQueue.getActiveDownloadsCount(), source: 'passage' };
      } catch { /* health nunca cai por causa do Neon: fica a fila local */ }
    }
    res.json({
      status: 'ok',
      service: 'QualiArchive WhatsApp Capture Agent',
      version: '1.0.0-poc',
      uptimeSeconds: status.uptimeSeconds,
      whatsappConnected: status.whatsappConnected,
      monitoredGroupsCount: status.monitoredGroupsCount,
      totalCaptured: status.totalCaptured,
      passageMode: getPassageState(db).mode,
      memory: memorySnapshot(),
      captureWindow: baileysConnector.getCaptureWindowStatus(),
      activeDownloads: preservationQueue.getActiveDownloadsCount(),
      queue,
      timestamp: new Date().toISOString(),
    });
  };
  app.get('/health', handleHealth);
  app.get('/api/health', handleHealth);

  // Janela de captura sob demanda (acordar a cada 6h é o cron externo;
  // este endpoint é o botão protegido). Sem token configurado, desligado.
  app.post('/api/capture/wake', async (req: Request, res: Response) => {
    const expected = (process.env.QUALIARCHIVE_WAKE_TOKEN || '').trim();
    if (!expected) {
      return res.status(503).json({ ok: false, error: 'QUALIARCHIVE_WAKE_TOKEN não configurado.' });
    }
    const auth = String(req.headers.authorization || '');
    const provided = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : String(req.headers['x-wake-token'] || '');
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ ok: false, error: 'Token inválido.' });
    }
    const fullHistory = req.body?.fullHistory === true;
    const result = await baileysConnector.requestCaptureWindow(fullHistory);
    return res.status(202).json({ ok: true, ...result, captureWindow: baileysConnector.getCaptureWindowStatus() });
  });

  // 2. GET /groups & /api/groups
  const handleGetGroups = async (req: Request, res: Response) => {
    const groups = db.getGroups();
    // Contador por grupo inclui os arquivados no Drive (Neon): no modo
    // passagem o capturedCount local fica zerado. Falha no Neon não
    // apaga a tela: devolve os grupos locais e avisa no log.
    const passage = getPassageState(db);
    if (passage.mode !== 'on') {
      res.json(groups);
      return;
    }
    try {
      const local = db.getAllDocuments();
      const localMessageIds = local
        .map((doc) => doc.whatsappMessageId)
        .filter(Boolean) as string[];
      const counts = await passage.runtime.archivedCounts(localMessageIds);
      res.json(withArchivedGroupCounts(groups, local, counts.byGroup));
    } catch (err: any) {
      console.warn('[Passagem] Falha ao contar arquivados por grupo; mostrando contador local:', err?.message || err);
      res.json(groups);
    }
  };
  app.get('/groups', handleGetGroups);
  app.get('/api/groups', handleGetGroups);

  // POST /groups & /api/groups (Add new group to whitelist - Seção 11 e 12: JID OBRIGATÓRIO)
  const handleAddGroup = (req: Request, res: Response) => {
    const { name, description, jid } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Nome do grupo é obrigatório.' });
      return;
    }
    const cleanJid = typeof jid === 'string' ? jid.trim() : '';
    if (!cleanJid || (!cleanJid.endsWith('@g.us') && !cleanJid.includes('@'))) {
      res.status(400).json({
        error: 'JID real do WhatsApp é obrigatório para cadastrar grupo (ex: 120363001@g.us).',
      });
      return;
    }
    try {
      const created = db.addGroup(name.trim(), description, cleanJid);
      syncPassageWhitelist();
      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Falha ao cadastrar grupo.' });
    }
  };
  app.post('/groups', handleAddGroup);
  app.post('/api/groups', handleAddGroup);

  // POST /groups/:id/toggle & /api/groups/:id/toggle (Toggle ATIVO / INATIVO)
  const handleToggleGroup = (req: Request, res: Response) => {
    const updated = db.toggleGroupStatus(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Grupo não encontrado.' });
      return;
    }
    syncPassageWhitelist();
    res.json(updated);
  };
  app.post('/groups/:id/toggle', handleToggleGroup);
  app.post('/api/groups/:id/toggle', handleToggleGroup);

  // DELETE /groups/:id & /api/groups/:id (Real exclusion from whitelist - Parte 2)
  const handleDeleteGroup = async (req: Request, res: Response) => {
    const idOrJid = req.params.id;
    const result = await db.deleteGroup(idOrJid);
    if (!result.deleted) {
      res.status(404).json({ error: 'Grupo não encontrado na lista autorizada.' });
      return;
    }
    syncPassageWhitelist();
    res.json({
      success: true,
      message: 'Grupo excluído da whitelist com sucesso. Documentos e logs anteriores foram preservados.',
      group: result.group,
    });
  };
  app.delete('/groups/:id', handleDeleteGroup);
  app.delete('/api/groups/:id', handleDeleteGroup);

  // PUT /groups/:id & /api/groups/:id (Edit friendly name & description - Parte 3)
  const handleUpdateGroup = (req: Request, res: Response) => {
    const idOrJid = req.params.id;
    const { name, description } = req.body;
    const updated = db.updateGroup(idOrJid, { name, description });
    if (!updated) {
      res.status(404).json({ error: 'Grupo não encontrado.' });
      return;
    }
    res.json({
      success: true,
      message: 'Grupo atualizado com sucesso.',
      group: updated,
    });
  };
  app.put('/groups/:id', handleUpdateGroup);
  app.put('/api/groups/:id', handleUpdateGroup);
  app.patch('/api/groups/:id', handleUpdateGroup);

  // GET /api/groups/:jid/metadata (Parte 1 - Item 9)
  const handleGetGroupMetadata = async (req: Request, res: Response) => {
    const jid = decodeURIComponent(req.params.jid);
    const meta = await baileysConnector.fetchGroupMetadata(jid);
    const existingGroup = db.getGroupByJidOrId(jid);
    const detected = db.getDetectedGroups().find((d) => d.jid === jid);

    const subject = meta?.subject || existingGroup?.name || detected?.name || 'Nome indisponível';

    res.json({
      jid,
      name: subject,
      subject,
      description: meta?.description || existingGroup?.description,
      participantsCount: meta?.participantsCount,
      owner: meta?.owner,
      lastMessageAt: detected?.lastMessageAt || null,
      messageCount: detected?.messageCount || 0,
      authorized: Boolean(existingGroup && existingGroup.status === 'ATIVO'),
      active: Boolean(existingGroup && existingGroup.status === 'ATIVO'),
      online: Boolean(meta),
    });
  };
  app.get('/groups/:jid/metadata', handleGetGroupMetadata);
  app.get('/api/groups/:jid/metadata', handleGetGroupMetadata);

  // POST /api/groups/:jid/refresh-name (Parte 1 - Item 10)
  const handleRefreshGroupName = async (req: Request, res: Response) => {
    const jid = decodeURIComponent(req.params.jid);
    const meta = await baileysConnector.fetchGroupMetadata(jid);

    if (meta && meta.subject) {
      const existingGroup = db.getGroupByJidOrId(jid);
      res.json({
        success: true,
        message: `Nome atualizado com sucesso para '${meta.subject}'.`,
        name: meta.subject,
        subject: meta.subject,
        group: existingGroup,
        participantsCount: meta.participantsCount,
      });
      return;
    }

    const currentName = db.getGroupByJidOrId(jid)?.name || db.getDetectedGroups().find(d => d.jid === jid)?.name || 'Nome indisponível';
    res.json({
      success: false,
      message: 'Não foi possível consultar os metadados no WhatsApp. Verifique se o WhatsApp está conectado.',
      name: currentName,
      subject: currentName,
    });
  };
  app.post('/groups/:jid/refresh-name', handleRefreshGroupName);
  app.post('/api/groups/:jid/refresh-name', handleRefreshGroupName);

  // Capturados = banco local + arquivados no Drive (Neon). No modo
  // passagem o local fica vazio de propósito; sem mesclar, a aba mostrava
  // zero. Falha no Neon não apaga a tela: devolve o local e avisa no log.
  const listCapturedDocuments = async (
    limit = 200,
    offset = 0,
    sort: 'message' | 'capture' = 'message'
  ): Promise<{ documents: DocumentRecord[]; total: number }> => {
    const local = db.getAllDocuments();
    const passage = getPassageState(db);
    const sortLocal = (docs: DocumentRecord[]) =>
      [...docs].sort((a, b) => {
        const key = (d: DocumentRecord) =>
          sort === 'capture' ? d.capturedAt || d.receivedAt : d.receivedAt;
        return +new Date(key(b)) - +new Date(key(a));
      });
    if (passage.mode !== 'on') {
      return { documents: sortLocal(local).slice(offset, offset + limit), total: local.length };
    }
    try {
      const localMessageIds = local
        .map((d) => d.whatsappMessageId)
        .filter(Boolean) as string[];
      const [archived, counts] = await Promise.all([
        passage.runtime.archivedDocuments(limit, offset, sort),
        passage.runtime.archivedCounts(localMessageIds),
      ]);
      // Documentos locais legados entram só na primeira página; páginas
      // seguintes são a continuação dos arquivados no Drive/Neon.
      const documents = mergeCapturedDocuments(
        offset === 0 ? local : [],
        archived,
        sort
      );
      return { documents, total: local.length + counts.total };
    } catch (err: any) {
      console.warn('[Passagem] Falha ao listar arquivados do Neon; mostrando só o local:', err?.message || err);
      return {
        documents: offset === 0 ? sortLocal(local).slice(0, limit) : [],
        total: local.length,
      };
    }
  };

  const findCapturedDocument = async (id: string): Promise<DocumentRecord | undefined> => {
    const local = db.getDocumentById(id);
    if (local) return local;
    const messageId = archivedMessageIdFromDocumentId(id);
    const passage = getPassageState(db);
    if (!messageId || passage.mode !== 'on') return undefined;
    const item = await passage.runtime.archivedDocument(messageId).catch(() => undefined);
    return item ? passageItemToDocumentRecord(item) : undefined;
  };

  // 3. GET /documents & /api/documents
  const handleGetDocuments = async (req: Request, res: Response) => {
    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(500, Math.max(1, Math.floor(rawLimit)))
      : 200;
    const offset = Number.isFinite(rawOffset)
      ? Math.max(0, Math.floor(rawOffset))
      : 0;
    const sort = req.query.sort === 'capture' ? 'capture' : 'message';
    const { documents, total } = await listCapturedDocuments(limit, offset, sort);
    // Total/ordenação em header: corpo continua array (contrato atual).
    res.setHeader('X-Total-Count', String(total));
    res.setHeader('X-Documents-Sort', sort);
    res.json(documents);
  };
  app.get('/documents', handleGetDocuments);
  app.get('/api/documents', handleGetDocuments);

  // 4. GET /documents/:id & /api/documents/:id
  const handleGetDocById = async (req: Request, res: Response) => {
    const doc = await findCapturedDocument(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }
    res.json(doc);
  };
  app.get('/documents/:id', handleGetDocById);
  app.get('/api/documents/:id', handleGetDocById);

  // 5. GET /documents/:id/file & /api/documents/:id/file (Download/Stream original file intact)
  const handleGetDocFile = async (req: Request, res: Response) => {
    const doc = await findCapturedDocument(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }

    // Arquivado no Drive: o arquivo definitivo não está no disco do
    // Render; abre direto no Drive pelo fileId registrado no Neon.
    if (doc.archivedInDrive) {
      if (doc.driveUrl) {
        res.redirect(doc.driveUrl);
        return;
      }
      res.status(404).json({
        error: `Arquivo arquivado no Drive (${doc.remotePath || 'caminho não registrado'}), sem link direto registrado.`,
      });
      return;
    }

    if (doc.status === 'ERRO' || !doc.storagePath) {
      res.status(404).json({ error: 'Arquivo indisponível ou em estado de erro.' });
      return;
    }

    const fileData = await storage.getStoredFile(
      doc.storagePath,
      doc.storedFileName || doc.internalFileName || 'original.bin',
      doc.id
    );
    if (!fileData) {
      res.status(404).json({ error: 'Arquivo físico não localizado no storage.' });
      return;
    }

    // Set headers for download / viewing with original file name
    res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', fileData.buffer.length);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(doc.originalFileName)}"`
    );
    res.send(fileData.buffer);
  };
  app.get('/documents/:id/file', handleGetDocFile);
  app.get('/api/documents/:id/file', handleGetDocFile);

  // 6. GET /logs & /api/logs (Section 18)
  const handleGetLogs = (req: Request, res: Response) => {
    const limit = boundedEnvInt('x', Math.min(500, Math.max(1, parseInt(req.query.limit as string, 10) || 100)), 1, 500, {});
    res.json(db.getLogs(limit));
  };
  app.get('/logs', handleGetLogs);
  app.get('/api/logs', handleGetLogs);

  // ==========================================
  // VERSIONED REST API v1 (Enterprise Integration)
  // GET /api/v1/documents
  // GET /api/v1/documents/:id
  // GET /api/v1/documents/:id/download
  // GET /api/v1/groups
  // GET /api/v1/logs
  // GET /api/v1/exports
  // POST /api/v1/exports
  app.use('/api/v1', apiV1Router);

  // Rotas de Análise e Nomenclatura Aeronáutica (Fase 1)
  app.post('/api/documents/:id/reanalyze', async (req: Request, res: Response) => {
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

  app.get('/api/aviation/queue', (req: Request, res: Response) => {
    const status = req.query.status as any;
    const items = db.getAnalysisQueueItems ? db.getAnalysisQueueItems(status) : [];
    res.json({
      total: items.length,
      data: items,
    });
  });

  // Operational internal dashboard routes for exports (reusing exportService safely)
  app.get('/api/exports', (req: Request, res: Response) => {
    const exportsList = db.getExports();
    res.json({
      total: exportsList.length,
      data: exportsList,
    });
  });

  app.post('/api/exports', async (req: Request, res: Response) => {
    try {
      const now = new Date();
      const allDocuments = req.body.allDocuments === true;
      const year = req.body.year ? parseInt(req.body.year, 10) : now.getFullYear();
      const month = req.body.month ? parseInt(req.body.month, 10) : now.getMonth() + 1;
      const day = req.body.day !== undefined && req.body.day !== null ? parseInt(req.body.day, 10) : undefined;
      const date = req.body.date ? String(req.body.date) : undefined;

      if (!allDocuments && (month < 1 || month > 12)) {
        res.status(400).json({ error: 'Mês inválido. Deve ser entre 1 e 12.' });
        return;
      }
      if (day !== undefined && (day < 1 || day > 31)) {
        res.status(400).json({ error: 'Dia inválido. Deve ser entre 1 e 31.' });
        return;
      }

      const exportRecord = await exportService.generateMonthlyExport({ year, month, day, date, allDocuments });
      const monthPadded = String(month).padStart(2, '0');
      const dayPadded = day ? String(day).padStart(2, '0') : '';
      const periodLabel = allDocuments
        ? 'com todo o acervo local'
        : day
        ? `diário para ${year}/${monthPadded}/${dayPadded}`
        : `mensal para ${year}/${monthPadded}`;

      res.status(201).json({
        success: true,
        message: `Pacote de exportação ${periodLabel} gerado com sucesso.`,
        export: exportRecord,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // Status de auto-exportação em lotes de tamanho configurável (Modelo 2: Diário ou Mensal)
  app.get('/api/exports/auto-status', (req: Request, res: Response) => {
    try {
      const year = req.query.year ? parseInt(req.query.year as string, 10) : undefined;
      const month = req.query.month ? parseInt(req.query.month as string, 10) : undefined;
      const day = req.query.day ? parseInt(req.query.day as string, 10) : undefined;
      const status = exportService.getAutoExportStatus(year, month, day);
      res.json(status);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // Configuração da auto-exportação (ativar/desativar, tamanho do limite, granularidade diária/mensal)
  app.post('/api/exports/auto-config', (req: Request, res: Response) => {
    try {
      const { enabled, thresholdBytes, granularity } = req.body;
      const config = exportService.setAutoExportConfig({ enabled, thresholdBytes, granularity });
      res.json({ success: true, config });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // Fechar lote atual sob demanda e gerar o pacote imediatamente
  app.post('/api/exports/close-batch', async (req: Request, res: Response) => {
    try {
      const now = new Date();
      const year = req.body.year ? parseInt(req.body.year, 10) : now.getFullYear();
      const month = req.body.month ? parseInt(req.body.month, 10) : now.getMonth() + 1;
      const day = req.body.day !== undefined && req.body.day !== null ? parseInt(req.body.day, 10) : undefined;
      const exportRecord = await exportService.forceCloseCurrentBatch(year, month, day);
      if (!exportRecord) {
        res.status(400).json({ error: 'Nenhum arquivo capturado pendente para fechar lote neste período.' });
        return;
      }
      res.status(201).json({
        success: true,
        message: `Lote ${exportRecord.periodFormatted} fechado com sucesso!`,
        export: exportRecord,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // Empacotamento Inteligente por IA (Varredura de grupos selecionados e fechamento diário automático)
  app.post('/api/exports/ai-package', async (req: Request, res: Response) => {
    try {
      const { groupIds, thresholdBytes, syncWhatsApp } = req.body;
      if (!Array.isArray(groupIds) || groupIds.length === 0) {
        res.status(400).json({
          error: 'É necessário selecionar ao menos um grupo para o empacotamento por IA.',
        });
        return;
      }

      const result = await exportService.packageAllDaysByAi({
        groupIds,
        thresholdBytes: thresholdBytes ? parseInt(thresholdBytes, 10) : undefined,
        syncWhatsApp: syncWhatsApp !== false,
      });

      res.status(200).json(result);
    } catch (err: any) {
      console.error('[AI Packager Error]', err);
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // Download export package zip
  app.get('/api/exports/:id/download', handleExportDownload);
  app.head('/api/exports/:id/download', handleExportDownload);
  app.get('/exports/:id/download', handleExportDownload);
  app.head('/exports/:id/download', handleExportDownload);

  app.post('/api/maintenance/backup', async (_req: Request, res: Response) => {
    try {
      if (typeof (db as any).createBackupAndWhitelistExport !== 'function') {
        res.status(501).json({ error: 'Backup não disponível neste modo de armazenamento.' });
        return;
      }
      const result = (db as any).createBackupAndWhitelistExport('manual');
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // Limpar dados e grupos de teste para preparação de produção (somente manual)
  const handleCleanTestData = async (req: Request, res: Response) => {
    try {
      let adapterCleanup = { deletedGroupsCount: 0, deletedDocsCount: 0, deletedExportsCount: 0 };
      if (typeof (db as any).cleanTestDataForProduction === 'function') {
        adapterCleanup = (db as any).cleanTestDataForProduction();
      }

      // Limpar diretório físico de exports caso reste algum arquivo órfão
      try {
        const exportsDir = exportService.getExportsDir();
        if (fs.existsSync(exportsDir)) {
          for (const f of fs.readdirSync(exportsDir)) {
            if (/TEST|2026-09-10|2026-10-09|2026-10-11/i.test(f)) {
              const p = path.join(exportsDir, f);
              try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) {}
            }
          }
        }
      } catch (_) {}

      // Limpar diretórios vazios ou de teste em data/arquivos
      try {
        const archiveDir = storage.getBaseDir();
        if (fs.existsSync(archiveDir)) {
          for (const folder of fs.readdirSync(archiveDir)) {
            if (/TESTE|Financeiro/i.test(folder)) {
              const fullF = path.join(archiveDir, folder);
              try { fs.rmSync(fullF, { recursive: true, force: true }); } catch (_) {}
            }
          }
        }
      } catch (_) {}

      db.addLog({
        step: 'PRODUCAO_LIMPEZA_CONCLUIDA',
        message: `Ambiente limpo e preparado para produção: ${adapterCleanup.deletedDocsCount} documento(s) e ${adapterCleanup.deletedGroupsCount} grupo(s) de teste removidos.`,
        level: 'SUCCESS',
      });

      res.json({
        success: true,
        message: `Ambiente preparado para produção com sucesso! ${adapterCleanup.deletedDocsCount} documento(s), ${adapterCleanup.deletedGroupsCount} grupo(s) e ${adapterCleanup.deletedExportsCount} pacotes de teste foram removidos.`,
        deletedDocsCount: adapterCleanup.deletedDocsCount,
        deletedGroupsCount: adapterCleanup.deletedGroupsCount,
        deletedExportsCount: adapterCleanup.deletedExportsCount,
      });
    } catch (err: any) {
      console.error('[Clean Test Data Error]', err);
      res.status(500).json({ error: err?.message || String(err) });
    }
  };

  app.post('/api/admin/clean-test-data', handleCleanTestData);
  app.post('/api/maintenance/clean-test-data', handleCleanTestData);

  // Reset total para produção (0 grupos, 0 documentos, 0 exports)
  app.post('/api/maintenance/reset-for-production', async (req: Request, res: Response) => {
    try {
      let resetStats = { documentsCleared: 0, groupsCleared: 0, exportsCleared: 0 };
      if (typeof (db as any).resetDatabaseForProduction === 'function') {
        resetStats = (db as any).resetDatabaseForProduction();
      }
      res.json({
        success: true,
        message: 'Sistema resetado com sucesso para início de produção com 0 resíduos.',
        ...resetStats,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // ==========================================
  // EXTENDED OPERATIONAL API ROUTES FOR POC
  // ==========================================

  // Agent Status
  app.get('/api/status', async (req: Request, res: Response) => {
    const baseStatus = db.getAgentStatus();
    const baileysStatus = baileysConnector.getStatus();
    // Contador da aba/badge inclui os arquivados no Drive (Neon), senão
    // fica zerado no modo passagem mesmo com a lista cheia.
    const localDocuments = db.getAllDocuments();
    let totalCaptured = localDocuments.filter(
      (d) => d.status === 'CAPTURADO' || d.status === 'DUPLICADO'
    ).length;
    const passage = getPassageState(db);
    if (passage.mode === 'on') {
      try {
        const localMessageIds = localDocuments
          .map((doc) => doc.whatsappMessageId)
          .filter(Boolean) as string[];
        const counts = await passage.runtime.archivedCounts(localMessageIds);
        totalCaptured += counts.total;
      } catch (err: any) {
        console.warn('[Passagem] Falha ao contar arquivados no Neon; status mostra só o local:', err?.message || err);
      }
    }
    res.json({
      ...baseStatus,
      totalCaptured,
      whatsappConnected: baileysStatus.status === 'CONECTADO',
      baileys: baileysStatus,
    });
  });

  // ==========================================
  // BAILEYS LOCAL DIRECT CONNECTOR API (Item 1, 2, 3, 4, 5, 6)
  // ==========================================

  // ==========================================
  // PACOTE QUALIARCHIVE -> PASSAGEM DE SERVIÇO
  // Textos normalizados aguardando o PCP: status (só contagem),
  // download do JSON qualiarchive-passagem-v1 e salvamento no Drive.
  // Sem conferência do Fabio; verificação é do PCP na Passagem.
  // ==========================================
  const handlePassagePackageStatus = async (_req: Request, res: Response) => {
    const passage = getPassageState(db);
    if (passage.mode !== 'on') {
      return res.status(503).json({ mode: passage.mode, message: passage.mode === 'error' ? passage.message : 'Fluxo de passagem desligado (PASSAGE_MODE).' });
    }
    try {
      const counts = await passage.runtime.serviceReportCounts();
      res.json({ mode: 'on', format: 'qualiarchive-passagem-v1', ...counts });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  };
  app.get('/api/passagem/pacote/status', handlePassagePackageStatus);
  app.get('/api/passage/package/status', handlePassagePackageStatus);

  const handlePassagePackageDownload = async (_req: Request, res: Response) => {
    const passage = getPassageState(db);
    if (passage.mode !== 'on') {
      return res.status(503).json({ mode: passage.mode, message: passage.mode === 'error' ? passage.message : 'Fluxo de passagem desligado (PASSAGE_MODE).' });
    }
    try {
      const pkg = await passage.runtime.exportServiceReportPackage();
      const stamp = pkg.generatedAt.replace(/[:.]/g, '-').slice(0, 19);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="qualiarchive-passagem-${stamp}.json"`);
      res.send(JSON.stringify(pkg));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  };
  app.get('/api/passagem/pacote/download', handlePassagePackageDownload);
  app.get('/api/passage/package/download', handlePassagePackageDownload);

  const handlePassagePackageSaveDrive = async (_req: Request, res: Response) => {
    const passage = getPassageState(db);
    if (passage.mode !== 'on') {
      return res.status(503).json({ mode: passage.mode, message: passage.mode === 'error' ? passage.message : 'Fluxo de passagem desligado (PASSAGE_MODE).' });
    }
    try {
      const saved = await passage.runtime.saveServiceReportPackageToDrive();
      db.addLog({
        step: 'PASSAGEM_PACOTE_DRIVE',
        message: saved.alreadyExisted
          ? `Pacote para a Passagem já estava no Drive (${saved.count} registro(s), sem duplicar).`
          : `Pacote para a Passagem salvo no Drive: ${saved.fileName} (${saved.count} registro(s)). PCP importa e verifica na Passagem.`,
        level: 'SUCCESS',
      });
      res.json({ ok: true, ...saved, driveFolder: 'QualiArchive/Passagem de Servico/pacotes' });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || String(err) });
    }
  };
  app.post('/api/passagem/pacote/salvar-drive', handlePassagePackageSaveDrive);
  app.post('/api/passage/package/save-drive', handlePassagePackageSaveDrive);

  // GET /api/baileys/status
  app.get('/api/baileys/status', (req: Request, res: Response) => {
    res.json(baileysConnector.getStatus());
  });

  // POST /api/baileys/connect (Starts Baileys & generates QR code)
  app.post('/api/baileys/connect', async (req: Request, res: Response) => {
    baileysConnector.connect().catch((err) => {
      console.error('Error starting Baileys connector:', err);
    });
    res.json({
      message: 'Iniciando conector local Baileys...',
      status: baileysConnector.getStatus(),
    });
  });

  // POST /api/baileys/disconnect
  app.post('/api/baileys/disconnect', async (req: Request, res: Response) => {
    await baileysConnector.disconnect();
    res.json({
      message: 'Conexão Baileys desconectada.',
      status: baileysConnector.getStatus(),
    });
  });

  // POST /api/baileys/logout (Clears local session so new QR code can be scanned)
  app.post('/api/baileys/logout', async (req: Request, res: Response) => {
    await baileysConnector.logout();
    res.json({
      message: 'Sessão WhatsApp desconectada e credenciais limpas.',
      status: baileysConnector.getStatus(),
    });
  });

  // GET /api/baileys/detected-groups
  app.get('/api/baileys/detected-groups', (req: Request, res: Response) => {
    res.json(db.getDetectedGroups());
  });

  // POST /api/baileys/authorize-group (Authorizes detected group with 1 click)
  app.post('/api/baileys/authorize-group', async (req: Request, res: Response) => {
    const { jid, name } = req.body;
    if (!jid || typeof jid !== 'string') {
      res.status(400).json({ error: 'JID do grupo é obrigatório.' });
      return;
    }
    const group = await db.authorizeDetectedGroup(jid, name);
    syncPassageWhitelist();
    if (typeof (db as any).processAllPendingMessagesForAuthorizedGroups === 'function') {
      (db as any).processAllPendingMessagesForAuthorizedGroups().then(() => {
        preservationQueue.processQueue().catch(() => {});
      }).catch((e: any) => console.warn('[Authorize] Erro ao processar buffer de pendentes:', e));
    }
    res.json({
      success: true,
      message: `Grupo ${group.name} autorizado com sucesso no banco local.`,
      group,
    });
  });

  // POST /api/baileys/deauthorize-group (Revokes authorization for a specific group)
  app.post('/api/baileys/deauthorize-group', async (req: Request, res: Response) => {
    const { jid } = req.body;
    if (!jid || typeof jid !== 'string') {
      res.status(400).json({ error: 'JID do grupo é obrigatório.' });
      return;
    }
    if (typeof (db as any).deauthorizeDetectedGroup === 'function') {
      const group = await (db as any).deauthorizeDetectedGroup(jid);
      if (group) {
        res.json({
          success: true,
          message: `Grupo ${group.name} desautorizado com sucesso.`,
          group,
        });
        return;
      }
    }
    // Fallback: busca pelo JID e inativa
    const existing = db.getGroupByJidOrId(jid);
    if (existing) {
      const updated = await db.updateGroup(existing.id, { status: 'INATIVO' });
      syncPassageWhitelist();
      res.json({
        success: true,
        message: `Grupo ${existing.name} desautorizado com sucesso.`,
        group: updated,
      });
      return;
    }
    res.status(404).json({ error: 'Grupo não encontrado no banco de dados.' });
  });

  // POST /api/baileys/authorize-all-groups (1-click bulk authorization)
  app.post('/api/baileys/authorize-all-groups', async (req: Request, res: Response) => {
    if (typeof db.authorizeAllDetectedGroups === 'function') {
      const result = await db.authorizeAllDetectedGroups();
      syncPassageWhitelist();
      if (typeof (db as any).processAllPendingMessagesForAuthorizedGroups === 'function') {
        (db as any).processAllPendingMessagesForAuthorizedGroups().then(() => {
          preservationQueue.processQueue().catch(() => {});
        }).catch((e: any) => console.warn('[AuthorizeAll] Erro ao processar buffer de pendentes:', e));
      }
      res.json({
        success: true,
        message: `${result.authorizedCount} grupo(s) autorizado(s) no banco local com sucesso.`,
        ...result,
      });
    } else {
      res.status(501).json({ error: 'Operação não suportada pelo adaptador atual.' });
    }
  });

  // POST /api/baileys/sync-all-authorized-groups (Scan & fetch all authorized groups)
  app.post('/api/baileys/sync-all-authorized-groups', async (req: Request, res: Response) => {
    try {
      const result = await baileysConnector.syncAllAuthorizedGroups(req.body?.fullHistory === true || req.query.fullHistory === '1');
      res.json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      console.error('[Baileys] Erro ao sincronizar todos os grupos autorizados:', err);
      res.status(500).json({ error: `Erro ao sincronizar grupos autorizados: ${err?.message || err}` });
    }
  });

  // GET & POST /api/baileys/auto-authorize
  app.get('/api/baileys/auto-authorize', (req: Request, res: Response) => {
    const enabled = typeof db.isAutoAuthorizeEnabled === 'function' ? db.isAutoAuthorizeEnabled() : false;
    res.json({ autoAuthorize: enabled });
  });

  app.post('/api/baileys/auto-authorize', (req: Request, res: Response) => {
    const enabled = Boolean(req.body.enabled);
    if (typeof db.setAutoAuthorizeEnabled === 'function') {
      db.setAutoAuthorizeEnabled(enabled);
      res.json({
        success: true,
        autoAuthorize: enabled,
        message: enabled
          ? 'Auto-autorização ativada: novos grupos detectados serão autorizados automaticamente no banco local.'
          : 'Auto-autorização desativada.',
      });
    } else {
      res.status(501).json({ error: 'Operação não suportada pelo adaptador atual.' });
    }
  });

  // POST /api/baileys/sync-groups (Forces active groups resync)
  app.post('/api/baileys/sync-groups', async (req: Request, res: Response) => {
    await baileysConnector.syncActiveGroups();
    res.json({
      success: true,
      message: 'Grupos do WhatsApp sincronizados com sucesso.',
      detectedGroups: db.getDetectedGroups(),
    });
  });

  // GET /api/baileys/queue (List queue items with status and errors)
  app.get('/api/baileys/queue', (req: Request, res: Response) => {
    const statusFilter = req.query.status as any;
    const items = db.getQueueItems(statusFilter);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 100));
    res.json({
      total: items.length,
      // rawMessageData é pesado e não precisa ir para a tela.
      items: items.slice(0, limit).map(({ rawMessageData: _raw, ...item }: any) => item),
      summary: {
        total: items.length,
        preserved: items.filter((q) => q.status === 'PRESERVED').length,
        downloading: items.filter((q) => q.status === 'DOWNLOADING').length,
        queued: items.filter((q) => q.status === 'QUEUED').length,
        failed: items.filter((q) => q.status === 'FAILED').length,
      },
    });
  });

  // POST /api/baileys/queue/retry-failed (Re-queues failed downloads)
  app.post('/api/baileys/queue/retry-failed', async (req: Request, res: Response) => {
    try {
      const count = await preservationQueue.retryFailed();
      res.json({
        success: true,
        requeuedCount: count,
        message: `${count} item(ns) reenfileirado(s) para nova tentativa de download.`,
      });
    } catch (err: any) {
      res.status(500).json({ error: `Erro ao reprocessar fila: ${err?.message || err}` });
    }
  });

  // Restart Agent (Section 20 & Test 12)
  app.post('/api/agent/restart', (req: Request, res: Response) => {
    const result = db.restartAgent();
    res.json({
      message: 'Agente reiniciado com sucesso. Dados preservados.',
      ...result,
      status: db.getAgentStatus(),
    });
  });

  // ==========================================
  // STORAGE DIRECTORY CONFIGURATION & EXPLORER API
  // ==========================================

  // Helper to count files and calculate size recursively
  const getStorageFolderStats = (dir: string) => {
    let totalFiles = 0;
    let totalSizeBytes = 0;
    const scan = (curr: string) => {
      if (!fs.existsSync(curr)) return;
      try {
        const entries = fs.readdirSync(curr, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(curr, entry.name);
          if (entry.isDirectory()) {
            scan(full);
          } else if (entry.isFile() && !entry.name.endsWith('.meta.json')) {
            totalFiles++;
            try {
              totalSizeBytes += fs.statSync(full).size;
            } catch (_) {}
          }
        }
      } catch (_) {}
    };
    scan(dir);
    return { totalFiles, totalSizeBytes };
  };

  // GET /api/storage/config
  app.get('/api/storage/config', (req: Request, res: Response) => {
    const currentBaseDir = CONFIG.resolvedArchivePath;
    const configuredPath = CONFIG.configuredArchiveRoot;
    const stats = getStorageFolderStats(currentBaseDir);

    res.json({
      currentPath: configuredPath,
      configuredPath,
      physicalPath: currentBaseDir,
      defaultPath: CONFIG.configuredArchiveRoot,
      isCustom: false,
      exists: fs.existsSync(currentBaseDir),
      totalFiles: stats.totalFiles,
      totalSizeBytes: stats.totalSizeBytes,
      platform: process.platform,
    });
  });

  // POST /api/storage/config (Informativo - alteração dinâmica desativada conforme arquitetura oficial)
  app.post('/api/storage/config', (req: Request, res: Response) => {
    const currentBaseDir = CONFIG.resolvedArchivePath;
    const stats = getStorageFolderStats(currentBaseDir);

    res.json({
      success: false,
      message: 'Alteração dinâmica da raiz física desativada. A raiz oficial é definida exclusivamente por LOCAL_ARCHIVE_PATH.',
      currentPath: CONFIG.configuredArchiveRoot,
      configuredPath: CONFIG.configuredArchiveRoot,
      physicalPath: currentBaseDir,
      exists: fs.existsSync(currentBaseDir),
      totalFiles: stats.totalFiles,
      totalSizeBytes: stats.totalSizeBytes,
      platform: process.platform,
    });
  });

  // POST /api/storage/verify
  app.post('/api/storage/verify', (req: Request, res: Response) => {
    try {
      const physicalDir = CONFIG.resolvedArchivePath;
      if (!fs.existsSync(physicalDir)) {
        fs.mkdirSync(physicalDir, { recursive: true });
      }
      const testFile = path.join(physicalDir, `.test_write_${Date.now()}.tmp`);
      fs.writeFileSync(testFile, 'qualiarchive_test_ok', 'utf-8');
      fs.unlinkSync(testFile);
      res.json({
        success: true,
        message: `Pasta validada com sucesso! Leitura e gravação operando normalmente em: ${physicalDir}`,
        physicalDir,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: `Falha ao testar permissões na pasta: ${err?.message || err}`,
      });
    }
  });

  // GET /api/storage/explore
  app.get('/api/storage/explore', (req: Request, res: Response) => {
    const currentBaseDir = CONFIG.resolvedArchivePath;
    if (!fs.existsSync(currentBaseDir)) {
      res.json({
        currentPath: currentBaseDir,
        exists: false,
        files: [],
        subdirectories: [],
        totalFiles: 0,
        totalSizeBytes: 0,
      });
      return;
    }

    const filesList: Array<{
      name: string;
      relativePath: string;
      fullPath: string;
      sizeBytes: number;
      mtime: string;
      extension: string;
    }> = [];
    const subdirsSet = new Set<string>();

    const traverse = (dir: string) => {
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const name = entry.name;
          if (name.startsWith('.') || name === 'baileys_auth' || name === 'node_modules') {
            continue;
          }
          const full = path.join(dir, name);
          const rel = path.relative(currentBaseDir, full);
          if (entry.isDirectory()) {
            subdirsSet.add(rel.replace(/\\/g, '/'));
            traverse(full);
          } else if (entry.isFile() && !name.endsWith('.meta.json') && !name.endsWith('.tmp') && !name.endsWith('.db')) {
            try {
              const stat = fs.statSync(full);
              filesList.push({
                name,
                relativePath: rel.replace(/\\/g, '/'),
                fullPath: full,
                sizeBytes: stat.size,
                mtime: stat.mtime.toISOString(),
                extension: path.extname(name).replace(/^\./, ''),
              });
            } catch (_) {}
          }
        }
      } catch (_) {}
    };

    traverse(currentBaseDir);
    filesList.sort((a, b) => new Date(b.mtime).getTime() - new Date(a.mtime).getTime());
    const totalSizeBytes = filesList.reduce((acc, f) => acc + f.sizeBytes, 0);

    const limitQuery = req.query.limit ? Number(req.query.limit) : 2500;
    const effectiveLimit = isNaN(limitQuery) || limitQuery <= 0 ? 2500 : limitQuery;

    res.json({
      currentPath: currentBaseDir,
      exists: true,
      files: filesList.slice(0, effectiveLimit),
      totalFiles: filesList.length,
      totalSizeBytes,
      subdirectories: Array.from(subdirsSet).sort(),
    });
  });

  // POST /api/storage/open-folder
  app.post('/api/storage/open-folder', (req: Request, res: Response) => {
    const currentBaseDir = CONFIG.resolvedArchivePath;
    const configuredPath = CONFIG.configuredArchiveRoot;
    const isWindows = process.platform === 'win32';

    if (isWindows) {
      const command = `explorer.exe "${currentBaseDir.replace(/\//g, '\\')}"`;
      exec(command, (err) => {
        res.json({
          success: !err,
          isRemoteEnvironment: false,
          currentPath: currentBaseDir,
          configuredPath,
          message: err
            ? `Não foi possível abrir o Explorer automaticamente: ${err.message}`
            : `Pasta aberta no Windows Explorer: ${currentBaseDir}`,
        });
      });
    } else {
      res.json({
        success: false,
        isRemoteEnvironment: true,
        currentPath: currentBaseDir,
        configuredPath,
        message: 'O servidor está em execução no ambiente Web/Cloud (Linux). Navegadores web não possuem permissão para abrir o Windows Explorer local do usuário. Utilize a opção "Sincronizar com Pasta do Computador" ou baixe a pasta completa em ZIP!',
      });
    }
  });

  // GET /api/storage/file (Download individual file from storage folder)
  app.get('/api/storage/file', (req: Request, res: Response) => {
    const rawPath = (req.query.path as string) || '';
    if (!rawPath) {
      res.status(400).json({ error: 'Parâmetro path é obrigatório.' });
      return;
    }
    const currentBaseDir = CONFIG.resolvedArchivePath;
    const safeRel = path.normalize(rawPath).replace(/^(\.\.[\/\\])+/, '');
    const candidate1 = path.join(currentBaseDir, safeRel);
    const candidate2 = path.isAbsolute(rawPath) ? rawPath : '';

    let targetFile = '';
    if (fs.existsSync(candidate1) && fs.statSync(candidate1).isFile()) {
      targetFile = candidate1;
    } else if (candidate2 && fs.existsSync(candidate2) && fs.statSync(candidate2).isFile()) {
      targetFile = candidate2;
    }

    if (!targetFile) {
      res.status(404).json({ error: 'Arquivo físico não encontrado na pasta de armazenamento.' });
      return;
    }

    const fileName = path.basename(targetFile);
    res.download(targetFile, fileName);
  });

  // GET /api/storage/download-all-zip (Download entire storage folder as ZIP)
  app.get('/api/storage/download-all-zip', (req: Request, res: Response) => {
    try {
      const currentBaseDir = CONFIG.resolvedArchivePath;
      if (!fs.existsSync(currentBaseDir)) {
        res.status(404).json({ error: 'A pasta de armazenamento ainda não foi criada.' });
        return;
      }

      const zip = new AdmZip();
      zip.addLocalFolder(currentBaseDir);
      const zipBuffer = zip.toBuffer();

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', zipBuffer.length);
      res.setHeader('Content-Disposition', 'attachment; filename="QualiArchive_Arquivos_Computador.zip"');
      res.send(zipBuffer);
    } catch (err: any) {
      if (!res.headersSent) {
        res.status(500).json({ error: `Falha ao gerar arquivo ZIP da pasta: ${err?.message || err}` });
      }
    }
  });

  // GET /documents/:path(*)/download fallback
  app.get('/documents/:path(*)/download', (req: Request, res: Response) => {
    const relPath = req.params.path;
    const currentBaseDir = CONFIG.resolvedArchivePath;
    const safeRel = path.normalize(relPath).replace(/^(\.\.[\/\\])+/, '');
    const targetFile = path.join(currentBaseDir, safeRel);
    if (fs.existsSync(targetFile) && fs.statSync(targetFile).isFile()) {
      res.download(targetFile, path.basename(targetFile));
      return;
    }
    const doc = db.getDocumentById(relPath);
    if (doc) {
      res.redirect(`/documents/${doc.id}/file`);
      return;
    }
    res.status(404).json({ error: 'Arquivo não encontrado.' });
  });

  // Direct manual capture / simulation with file upload
  app.post('/api/documents/capture', upload.single('file'), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Nenhum arquivo enviado.' });
        return;
      }

      const { groupId, groupName, senderId, senderName } = req.body;
      const targetGroupId = (groupId || '').trim();
      if (!targetGroupId) {
        res.status(400).json({ error: 'Identificador do grupo (JID ou ID autorizado) é obrigatório.' });
        return;
      }

      const originalFileName = req.file.originalname || 'documento_sem_nome.bin';
      const mimeType = req.file.mimetype || 'application/octet-stream';

      const result = await agent.processIncomingAttachment({
        groupId: targetGroupId,
        groupName: groupName,
        senderId: senderId || '5511999990000@s.whatsapp.net',
        senderName: senderName || 'Colaborador WhatsApp',
        fileName: originalFileName,
        mimeType,
        fileBuffer: readUploadedFileBuffer(req.file),
      });

      if (!result.success) {
        res.status(result.reason === 'GRUPO_NAO_AUTORIZADO' ? 403 : 500).json(result);
        return;
      }

      res.status(201).json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  // POST /api/documents/custody-and-package (Guarda localmente no computador e ao mesmo tempo empacota - Seção 14 e 16)
  app.post('/api/documents/custody-and-package', upload.single('file'), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Nenhum arquivo enviado.' });
        return;
      }

      const { groupId, groupJid, groupName, senderName, packageNow } = req.body;
      const originalFileName = req.file.originalname || 'documento_local.bin';
      const mimeType = req.file.mimetype || 'application/octet-stream';

      // 1. Identificador estrito do grupo (JID ou ID autorizado - NUNCA por nome)
      const targetIdentifier = (groupJid || groupId || '').trim();
      if (!targetIdentifier) {
        res.status(400).json({ error: 'Identificador do grupo (JID ou ID cadastrado) é obrigatório.' });
        return;
      }

      const grp = db.getGroupByJidOrId(targetIdentifier);

      if (!grp) {
        res.status(403).json({ error: `Grupo '${targetIdentifier}' não consta na lista autorizada.` });
        return;
      }
      if (grp.status !== 'ATIVO') {
        res.status(403).json({ error: `Grupo '${grp.name}' (${grp.jid || grp.id}) está inativo na whitelist.` });
        return;
      }

      const targetGroupId = grp.jid || grp.id;
      const targetGroupName = grp.name;

      const result = await agent.processIncomingAttachment({
        groupId: targetGroupId,
        groupName: targetGroupName,
        senderId: 'sistema_local@qualiarchive',
        senderName: senderName || 'Operador Local QualiArchive',
        fileName: originalFileName,
        mimeType,
        fileBuffer: readUploadedFileBuffer(req.file),
      });

      if (!result.success) {
        res.status(result.reason === 'GRUPO_NAO_AUTORIZADO' ? 403 : 500).json(result);
        return;
      }

      // Se solicitado empacotamento imediato
      let exportRecord = undefined;
      const shouldPackage = packageNow === true || packageNow === 'true';
      if (shouldPackage) {
        const now = new Date();
        exportRecord = await exportService.generateMonthlyExport({
          year: now.getFullYear(),
          month: now.getMonth() + 1,
          allDocuments: true,
        });
      }

      res.status(201).json({
        success: true,
        message: shouldPackage
          ? `Documento '${originalFileName}' guardado com sucesso na pasta local do computador e empacotado no ZIP ${exportRecord?.id}!`
          : `Documento '${originalFileName}' guardado com sucesso na pasta local do computador!`,
        document: result.document,
        export: exportRecord,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  // Retry document processing (Section 19)
  app.post('/api/documents/:id/retry', async (req: Request, res: Response) => {
    const doc = await agent.retryDocument(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Documento não encontrado ou não está em status de ERRO.' });
      return;
    }
    res.json(doc);
  });

  // Test Suite API (Section 25)
  app.get('/api/tests', (req: Request, res: Response) => {
    res.json(testRunner.getTestDefinitions());
  });

  app.post('/api/tests/:id/run', async (req: Request, res: Response) => {
    const id = parseInt(req.params.id, 10);
    const result = await testRunner.runSingleTest(id);
    res.json(result);
  });

  app.post('/api/tests/run-all', async (req: Request, res: Response) => {
    const definitions = testRunner.getTestDefinitions();
    const results = [];
    for (const test of definitions) {
      const resItem = await testRunner.runSingleTest(test.id);
      results.push(resItem);
    }
    res.json(results);
  });

  // Diagnostic Mode API (Item 23) - Exposes operational status without ANY secrets
  const handleDiagnostic = async (req: Request, res: Response) => {
    const status = db.getAgentStatus();
    const evoUrl = process.env.EVOLUTION_API_URL
      ? process.env.EVOLUTION_API_URL.replace(/\/+$/, '')
      : null;
    const instance = process.env.EVOLUTION_INSTANCE_NAME || null;
    const hasKey = Boolean(process.env.EVOLUTION_API_KEY);
    const webhookSecretConfigured = Boolean(
      process.env.WHATSAPP_WEBHOOK_SECRET || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
    );

    let reachable = false;
    if (evoUrl && hasKey) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2500);
        const pingRes = await fetch(`${evoUrl}/instance/fetchInstances`, {
          method: 'GET',
          headers: { apikey: process.env.EVOLUTION_API_KEY! },
          signal: controller.signal,
        });
        clearTimeout(timeout);
        reachable = pingRes.ok;
      } catch {
        reachable = false;
      }
    }

    const logs = db.getLogs(50);
    const lastWebhookLog = logs.find(
      (l) =>
        l.step.includes('WEBHOOK') ||
        l.step.includes('GRUPO') ||
        l.step.includes('ANEXO') ||
        l.step.includes('MENSAGEM')
    );
    const lastErrorLog = logs.find((l) => l.level === 'ERROR' || l.step === 'ERRO');

    const fbStatus = status.firebase;
    const isLocalMode = db.mode === 'local';

    res.json({
      serverStatus: 'ONLINE',
      serverUptimeSeconds: status.uptimeSeconds,
      nodeVersion: process.version,
      storageMode: isLocalMode ? 'LOCAL' : 'FIREBASE',
      firebaseStatus: isLocalMode ? 'DESATIVADO' : (fbStatus?.initialized ? 'OPERACIONAL' : 'INDISPONIVEL'),
      storageLocalStatus: 'ATIVO',
      statusFirestore: isLocalMode ? 'DESATIVADO' : (fbStatus?.firestoreStatus || 'INDISPONIVEL'),
      statusStorage: isLocalMode ? 'DESATIVADO' : (fbStatus?.storageStatus || 'INDISPONIVEL'),
      statusLocalFallback: 'ATIVO',
      lastSyncError: isLocalMode ? null : (fbStatus?.lastSyncError || null),
      localStoragePath: storage.getBaseDir(),
      localDatabasePath: db.getDbFilePath(),
      localBaileysPath: baileysConnector.getAuthDir(),
      localExportsPath: exportService.getExportsDir(),
      evolutionApiConfigured: Boolean(evoUrl && hasKey),
      evolutionApiUrl: evoUrl,
      evolutionInstanceName: instance,
      evolutionApiReachable: reachable,
      webhookEndpoint: '/api/webhook/whatsapp',
      webhookSecretConfigured,
      lastEventReceived: lastWebhookLog
        ? {
            timestamp: lastWebhookLog.timestamp,
            step: lastWebhookLog.step,
            groupJid: lastWebhookLog.groupId || null,
            message: lastWebhookLog.message,
          }
        : null,
      lastError: lastErrorLog ? lastErrorLog.message : null,
    });
  };
  app.get('/api/diagnostic', handleDiagnostic);
  app.get('/diagnostic', handleDiagnostic);

  // Helper: Download media from Evolution API if not in base64 payload
  async function fetchMediaFromEvolution(
    messageData: unknown,
    instanceName?: string
  ): Promise<{ buffer: Buffer; mimeType?: string } | null> {
    const baseUrl = process.env.EVOLUTION_API_URL;
    const apiKey = process.env.EVOLUTION_API_KEY;
    const instance = instanceName || process.env.EVOLUTION_INSTANCE_NAME || 'impacto-qualiarchive';

    if (!baseUrl || !apiKey) return null;

    try {
      const cleanUrl = baseUrl.replace(/\/+$/, '');
      const res = await fetch(`${cleanUrl}/chat/getBase64FromMediaMessage/${encodeURIComponent(instance)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': apiKey,
        },
        body: JSON.stringify({
          message: messageData,
          convertToMp4: false,
        }),
      });

      if (res.ok) {
        const json = (await res.json()) as { base64?: string; mimetype?: string };
        if (json?.base64) {
          return {
            buffer: Buffer.from(json.base64, 'base64'),
            mimeType: json.mimetype,
          };
        }
      }
    } catch (err: unknown) {
      // NEVER log tokens or sensitive data
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.error('[Evolution API] Media download error:', errorMsg);
    }
    return null;
  }

  // Webhook receiver for real WhatsApp Gateways (Evolution API / Baileys)
  app.post('/api/webhook/whatsapp', async (req: Request, res: Response) => {
    // 1. Validate secret token if configured in environment (NEVER logging tokens)
    const webhookSecret = process.env.WHATSAPP_WEBHOOK_SECRET || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    if (webhookSecret) {
      const incomingToken =
        (req.headers['apikey'] as string) ||
        (req.headers['x-api-key'] as string) ||
        (req.headers['x-webhook-token'] as string) ||
        (req.query.token as string);

      if (!incomingToken || incomingToken !== webhookSecret) {
        db.addLog({
          step: 'WEBHOOK_EVENT',
          message: 'Tentativa de webhook rejeitada: token de autenticação ausente ou inválido.',
          level: 'WARN',
        });
        res.status(401).json({ error: 'Não autorizado. Token de webhook inválido.' });
        return;
      }
    }

    const payload = req.body || {};

    // 2. Log: Webhook recebido
    db.addLog({
      step: 'WEBHOOK_RECEBIDO',
      message: 'Webhook recebido com sucesso do gateway WhatsApp.',
      level: 'INFO',
    });

    const data = payload.data || payload;
    const msg = data.message || {};
    const key = data.key || {};
    const remoteJid: string = key.remoteJid || data.remoteJid || data.sender || '';
    const pushName: string = data.pushName || data.senderName || 'Remetente';
    const senderId: string = key.participant || data.participant || remoteJid;

    // Handle system events (like connection.update, qrcode.updated, etc.)
    if (!remoteJid) {
      if (payload.event) {
        db.addLog({
          step: 'WEBHOOK_EVENT',
          message: `Evento de status do gateway recebido: ${payload.event}`,
          level: 'INFO',
        });
      }
      res.json({ received: true });
      return;
    }

    // 3. Log: Grupo identificado
    db.addLog({
      step: 'GRUPO_IDENTIFICADO',
      message: `Grupo / Remetente identificado no webhook: ${remoteJid}`,
      level: 'INFO',
      groupId: remoteJid,
    });

    // 4. Requirement 9: Validar o grupo pela lista branca antes de baixar ou salvar qualquer arquivo
    const authCheck = db.isGroupAuthorized(remoteJid);
    if (!authCheck.authorized) {
      db.addLog({
        step: 'GRUPO_REJEITADO',
        message: `Grupo '${remoteJid}' REJEITADO: Não consta na lista branca autorizada ou está inativo. Download cancelado e anexo descartado.`,
        level: 'WARN',
        groupId: remoteJid,
      });
      res.json({ received: true, status: 'REJECTED_UNAUTHORIZED_GROUP' });
      return;
    }

    // Log: Grupo autorizado
    db.addLog({
      step: 'GRUPO_AUTORIZADO',
      message: `Grupo '${authCheck.group?.name || remoteJid}' AUTORIZADO para monitoramento.`,
      level: 'INFO',
      groupId: remoteJid,
      groupName: authCheck.group?.name,
    });

    // 5. Requirement 10: Receber um evento real de texto sem criar documento
    const docMsg =
      msg.documentMessage ||
      msg.documentWithCaptionMessage?.message?.documentMessage ||
      msg.imageMessage ||
      msg.audioMessage ||
      msg.videoMessage;

    const hasBase64 = Boolean(data.base64 || payload.base64 || data.mediaBuffer);

    if (!docMsg && !hasBase64) {
      db.addLog({
        step: 'MENSAGEM_TEXTO',
        message: `Mensagem de texto simples recebida no grupo '${authCheck.group?.name || remoteJid}'. Sem anexos. Descartada sem gerar documento.`,
        level: 'INFO',
        groupId: remoteJid,
        groupName: authCheck.group?.name,
      });
      res.json({ received: true, status: 'IGNORED_TEXT_ONLY' });
      return;
    }

    // 6. Requirement 11: Anexo identificado & download de documento/imagem
    const isDoc = Boolean(msg.documentMessage || msg.documentWithCaptionMessage?.message?.documentMessage);
    const isImg = Boolean(msg.imageMessage);
    const fileName =
      docMsg?.fileName ||
      docMsg?.title ||
      (isImg ? `IMG_${Date.now()}.jpg` : isDoc ? `DOC_${Date.now()}.pdf` : 'anexo.bin');
    const mimeType =
      docMsg?.mimetype || (isImg ? 'image/jpeg' : isDoc ? 'application/pdf' : 'application/octet-stream');

    db.addLog({
      step: 'ANEXO_IDENTIFICADO',
      message: `Anexo identificado: ${fileName} (${mimeType})`,
      level: 'INFO',
      groupId: remoteJid,
      groupName: authCheck.group?.name,
    });

    db.addLog({
      step: 'DOWNLOAD_INICIADO',
      message: `Iniciando download do anexo '${fileName}'...`,
      level: 'INFO',
      groupId: remoteJid,
    });

    let buffer: Buffer | null = null;
    if (data.base64 || payload.base64) {
      buffer = Buffer.from(data.base64 || payload.base64, 'base64');
    } else if (data.mediaBuffer) {
      buffer = Buffer.from(data.mediaBuffer, 'base64');
    } else {
      // Baixar da Evolution API se configurada
      const mediaResult = await fetchMediaFromEvolution(
        msg,
        payload.instance || process.env.EVOLUTION_INSTANCE_NAME
      );
      if (mediaResult?.buffer) {
        buffer = mediaResult.buffer;
      }
    }

    if (!buffer || buffer.length === 0) {
      db.addLog({
        step: 'ERRO',
        message: `Falha ao obter buffer binário do anexo '${fileName}'. Verifique a configuração do webhook.base64 ou EVOLUTION_API_KEY.`,
        level: 'ERROR',
        groupId: remoteJid,
      });
      res.status(422).json({ error: 'Buffer do arquivo não pôde ser recuperado.' });
      return;
    }

    // Process attachment preserving original bytes, calculating hash, registering metadata
    const result = await agent.processIncomingAttachment({
      groupId: remoteJid,
      groupName: authCheck.group?.name || remoteJid,
      senderId,
      senderName: pushName,
      fileName,
      mimeType,
      fileBuffer: buffer,
      whatsappMessageId: key.id || undefined,
      mediaId: docMsg?.fileSha256 || docMsg?.url || key.id || undefined,
    });

    res.json({ received: true, result });
  });

  // Preservation Queue inspection endpoint
  app.get('/api/preservation-queue', (_req: Request, res: Response) => {
    const items = db.getQueueItems();
    res.json({
      success: true,
      total: items.length,
      items,
    });
  });

  // Global API error handler ensuring structured JSON responses and preventing raw HTML 500
  app.use((err: any, req: Request, res: Response, next: any) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/documents') || req.path.startsWith('/groups')) {
      console.error(`[API Error] ${req.method} ${req.path}:`, err);
      if (!res.headersSent) {
        res.status(500).json({ error: err?.message || 'Erro interno no servidor' });
        return;
      }
    }
    next(err);
  });

  // Explicit 404 JSON handler for all API, document, group, and health endpoints so they NEVER fall through to Vite SPA index.html
  app.use(['/api', '/api/v1', '/documents', '/groups', '/health', '/logs', '/exports'], (req: Request, res: Response) => {
    res.status(404).json({ error: `Rota de API '${req.method} ${req.originalUrl}' não encontrada.` });
  });

  // ==========================================
  // VITE MIDDLEWARE / STATIC ASSETS
  // ==========================================
  app.use('/public', express.static(path.join(process.cwd(), 'public')));
  app.use('/src/assets', express.static(path.join(process.cwd(), 'src/assets')));

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[QualiArchive POC] Server running on http://0.0.0.0:${PORT}`);

    // Retomada da fila de preservação no boot da aplicação (crash recovery)
    preservationQueue.resumePending().catch((err) => {
      console.warn('[Queue] Falha ao retomar itens pendentes no boot:', err?.message || err);
    });

    // Retomada da fila de análise aeronáutica no boot (crash recovery)
    aviationAnalysisQueue.recoverAndProcessQueue().catch((err) => {
      console.warn('[AviationAnalysis] Falha ao recuperar fila de análise no boot:', err?.message || err);
    });

    // Auto-reconexão Baileys no boot se existir sessão salva em BAILEYS_AUTH_PATH (Render / Local)
    if (baileysConnector.hasExistingAuth()) {
      console.log(`[Baileys] Sessão persistida encontrada em ${baileysConnector.getAuthDir()}. Restaurando conexão WhatsApp automaticamente...`);
      baileysConnector.connect().catch((err) => {
        console.warn('[Baileys] Falha na auto-reconexão WhatsApp no boot:', err?.message || err);
      });
    }
  });

  // Graceful Shutdown controlado (Seção 33)
  let isShuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[Process] Sinal ${signal} recebido. Iniciando encerramento controlado...`);

    try {
      // 1. Fechar conexão do Baileys
      console.log('[Shutdown] Encerrando conexão Baileys...');
      await baileysConnector.disconnect().catch(() => {});

      // 2. Fechar banco de dados SQLite
      console.log('[Shutdown] Fechando banco SQLite...');
      if (typeof (db as any).close === 'function') {
        (db as any).close();
      }

      // 3. Encerrar servidor HTTP
      console.log('[Shutdown] Encerrando servidor HTTP...');
      server.close(() => {
        console.log('[Shutdown] Servidor QualiArchive finalizado com sucesso.');
        process.exit(0);
      });

      // Timeout forçado caso haja sockets travados
      setTimeout(() => {
        console.warn('[Shutdown] Forçando encerramento após tempo limite.');
        process.exit(0);
      }, 4000).unref();
    } catch (shutdownErr) {
      console.error('[Shutdown] Erro durante encerramento controlado:', shutdownErr);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('[QualiArchive POC] Fatal startup error:', err);
  process.exit(1);
});
