import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  DocumentRecord,
  WhitelistGroup,
  CaptureLogEntry,
  AgentStatusInfo,
  DetectedGroup,
  ExportPackageRecord,
  PreservationQueueItem,
  QueueItemStatus,
  DocumentStatus,
  IdentificationStatus,
  IdentificationMethod,
  AnalysisQueueItem,
  AviationAnalysisStatus,
} from '../../src/types';
import { resolveConfigPath } from '../pathUtils';
import { CONFIG } from '../config';
import { DatabaseAdapter } from './interfaces';

function resolveSqliteDbPath(): string {
  return CONFIG.resolvedDatabasePath;
}

const DEFAULT_DB_FILE = resolveSqliteDbPath();
const DATA_DIR = path.dirname(DEFAULT_DB_FILE);

export const INITIAL_GROUPS: WhitelistGroup[] = [];

export class SqliteDatabaseAdapter implements DatabaseAdapter {
  public readonly mode: 'local' | 'firebase' = 'local';
  private db: DatabaseSync;
  private dbFilePath: string;
  private agentStartedAt: string;

  constructor(dbPath: string = DEFAULT_DB_FILE) {
    this.dbFilePath = path.isAbsolute(dbPath) ? dbPath : path.resolve(CONFIG.resolvedDataRoot, dbPath);
    const dir = path.dirname(this.dbFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new DatabaseSync(this.dbFilePath);
    this.initSchema();
    this.agentStartedAt = this.getOrInitAgentStartedAt();
    this.migrateFromJsonIfNeeded();
    try {
      const backup = this.createBackupAndWhitelistExport('startup');
      console.log(`[QualiArchive] Backup do banco: ${backup.databaseBackupPath}`);
      console.log(`[QualiArchive] Whitelist exportada (${backup.authorizedGroups} grupo(s) autorizado(s)): ${backup.whitelistExportPath}`);
    } catch (err: any) {
      console.error('[QualiArchive] FALHA ao criar backup/exportar whitelist na inicialização:', err?.message || err);
    }
  }

  private writeAtomicFile(finalPath: string, content: Buffer | string): void {
    const dir = path.dirname(finalPath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = path.join(dir, `.tmp-${process.pid}-${crypto.randomUUID()}-${path.basename(finalPath)}`);
    try {
      const fd = fs.openSync(tempPath, 'wx');
      try {
        fs.writeFileSync(fd, content);
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(tempPath, finalPath);
    } catch (err) {
      try { fs.unlinkSync(tempPath); } catch (_) {}
      throw err;
    }
  }

  private pruneBackups(prefix: string, keep = 14): void {
    try {
      const dir = CONFIG.resolvedBackupsPath;
      const files = fs.readdirSync(dir)
        .filter((f) => f.startsWith(prefix))
        .map((f) => ({ f, mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const old of files.slice(keep)) {
        try { fs.unlinkSync(path.join(dir, old.f)); } catch (_) {}
      }
    } catch (_) {}
  }

  public exportWhitelist(): { whitelistExportPath: string; authorizedGroups: number; totalGroups: number } {
    const groups = this.getGroups();
    const payload = {
      exportedAt: new Date().toISOString(),
      databasePath: this.dbFilePath,
      totalGroups: groups.length,
      authorizedGroups: groups.filter((g) => g.authorized && g.status === 'ATIVO').length,
      groups,
    };
    const stamp = payload.exportedAt.replace(/[:.]/g, '-');
    const whitelistExportPath = path.join(CONFIG.resolvedBackupsPath, `whitelist-${stamp}.json`);
    this.writeAtomicFile(whitelistExportPath, JSON.stringify(payload, null, 2));
    // Cópia estável para restauração rápida.
    this.writeAtomicFile(path.join(CONFIG.resolvedBackupsPath, 'whitelist-latest.json'), JSON.stringify(payload, null, 2));
    this.pruneBackups('whitelist-20');
    return { whitelistExportPath, authorizedGroups: payload.authorizedGroups, totalGroups: payload.totalGroups };
  }

  public createDatabaseBackup(reason = 'manual'): { databaseBackupPath: string; sizeBytes: number; sha256: string } {
    const dir = CONFIG.resolvedBackupsPath;
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const databaseBackupPath = path.join(dir, `qualiarchive-${stamp}-${reason}.db`);
    const tempPath = path.join(dir, `.tmp-${process.pid}-${crypto.randomUUID()}.db`);
    try {
      this.db.prepare('VACUUM INTO ?').run(tempPath);
      const buffer = fs.readFileSync(tempPath);
      if (buffer.length === 0) throw new Error('Backup do banco gerado vazio.');
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      fs.renameSync(tempPath, databaseBackupPath);
      this.pruneBackups('qualiarchive-20');
      return { databaseBackupPath, sizeBytes: buffer.length, sha256 };
    } catch (err) {
      try { fs.unlinkSync(tempPath); } catch (_) {}
      throw err;
    }
  }

  public createBackupAndWhitelistExport(reason = 'manual'): {
    databaseBackupPath: string; whitelistExportPath: string; authorizedGroups: number; totalGroups: number; sizeBytes: number; sha256: string;
  } {
    const backup = this.createDatabaseBackup(reason);
    const whitelist = this.exportWhitelist();
    return { ...backup, ...whitelist };
  }

  private exportWhitelistQuietly(): void {
    try { this.exportWhitelist(); } catch (err: any) {
      console.error('[QualiArchive] Falha ao exportar whitelist após alteração de grupo:', err?.message || err);
    }
  }

  public getDbFilePath(): string {
    return this.dbFilePath;
  }

  private initSchema(): void {
    // Ativa WAL mode para alta performance e estabilidade concorrente
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS groups (
        id TEXT PRIMARY KEY,
        jid TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ATIVO',
        description TEXT,
        authorized INTEGER NOT NULL DEFAULT 1,
        known_jids TEXT,
        captured_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_groups_jid ON groups(jid);
      CREATE INDEX IF NOT EXISTS idx_groups_status ON groups(status);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        whatsapp_message_id TEXT UNIQUE,
        group_id TEXT,
        sender_id TEXT,
        sender_name TEXT,
        timestamp TEXT,
        has_media INTEGER DEFAULT 0,
        raw_content TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_wamid ON messages(whatsapp_message_id);

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        group_id TEXT NOT NULL,
        group_name TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        whatsapp_message_id TEXT,
        whatsapp_media_id TEXT,
        original_file_name TEXT NOT NULL,
        stored_file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        extension TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        physical_path TEXT NOT NULL,
        status TEXT NOT NULL,
        duplicate_of TEXT,
        duplicate_detected INTEGER DEFAULT 0,
        document_type TEXT,
        document_number TEXT,
        identification_status TEXT,
        identification_method TEXT,
        identification_confidence REAL DEFAULT 0.0,
        received_at TEXT NOT NULL,
        captured_at TEXT,
        created_at TEXT NOT NULL,
        page_count INTEGER,
        meta_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_documents_sha256 ON documents(sha256);
      CREATE INDEX IF NOT EXISTS idx_documents_wamid ON documents(whatsapp_message_id);
      CREATE INDEX IF NOT EXISTS idx_documents_group ON documents(group_id);
      CREATE INDEX IF NOT EXISTS idx_documents_received ON documents(received_at);

      CREATE TABLE IF NOT EXISTS preservation_queue (
        id TEXT PRIMARY KEY,
        whatsapp_message_id TEXT UNIQUE NOT NULL,
        group_id TEXT NOT NULL,
        group_name TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        received_at TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        document_id TEXT,
        raw_message_data TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_queue_status ON preservation_queue(status);
      CREATE INDEX IF NOT EXISTS idx_queue_wamid ON preservation_queue(whatsapp_message_id);

      CREATE TABLE IF NOT EXISTS analysis_queue (
        id TEXT PRIMARY KEY,
        document_id TEXT UNIQUE NOT NULL,
        original_file_name TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        suggested_file_name TEXT,
        aviation_data_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_analysis_queue_status ON analysis_queue(status);
      CREATE INDEX IF NOT EXISTS idx_analysis_queue_docid ON analysis_queue(document_id);

      CREATE TABLE IF NOT EXISTS logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        time_formatted TEXT NOT NULL,
        document_id TEXT,
        group_id TEXT,
        group_name TEXT,
        step TEXT NOT NULL,
        message TEXT NOT NULL,
        level TEXT NOT NULL,
        details TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON logs(timestamp);

      CREATE TABLE IF NOT EXISTS detected_groups (
        jid TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        participants_count INTEGER,
        description TEXT,
        last_sender_name TEXT
      );

      CREATE TABLE IF NOT EXISTS exports (
        id TEXT PRIMARY KEY,
        year INTEGER NOT NULL,
        month INTEGER NOT NULL,
        period_formatted TEXT NOT NULL,
        total_documents INTEGER NOT NULL,
        total_size_bytes INTEGER NOT NULL,
        zip_storage_path TEXT NOT NULL,
        zip_file_name TEXT NOT NULL,
        zip_size_bytes INTEGER NOT NULL,
        checksum_sha256 TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        status TEXT NOT NULL,
        validation_json TEXT,
        summary_json TEXT
      );

      CREATE TABLE IF NOT EXISTS agent_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pending_group_messages (
        whatsapp_message_id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        group_name TEXT,
        sender_id TEXT,
        sender_name TEXT,
        timestamp TEXT,
        has_media INTEGER DEFAULT 0,
        file_name TEXT,
        mime_type TEXT,
        raw_message_data TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pending_group_messages_group ON pending_group_messages(group_id);

      -- Auto-autorização inserida com padrão false caso ainda não exista
      INSERT OR IGNORE INTO agent_meta (key, value) VALUES ('autoAuthorizeGroups', 'false');
    `);
  }

  private getOrInitAgentStartedAt(): string {
    const row = this.db.prepare('SELECT value FROM agent_meta WHERE key = ?').get('agentStartedAt') as { value: string } | undefined;
    if (row && row.value) {
      return row.value;
    }
    const startedAt = new Date().toISOString();
    this.db.prepare('INSERT OR REPLACE INTO agent_meta (key, value) VALUES (?, ?)').run('agentStartedAt', startedAt);
    return startedAt;
  }

  private migrateFromJsonIfNeeded(): void {
    const row = this.db.prepare('SELECT count(*) as count FROM groups').get() as { count: number } | undefined;
    if (!row || row.count === 0) {
      const stmt = this.db.prepare(`
        INSERT INTO groups (id, jid, name, status, description, authorized, captured_count, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const g of INITIAL_GROUPS) {
        stmt.run(
          g.id,
          g.jid,
          g.name,
          g.status,
          g.description || null,
          g.status === 'ATIVO' ? 1 : 0,
          g.capturedCount || 0,
          g.createdAt || new Date().toISOString(),
          g.updatedAt || new Date().toISOString()
        );
      }
    }
  }

  // ==========================================
  // DOCUMENTOS
  // ==========================================

  public getNextDocumentId(): string {
    const row = this.db.prepare(`
      SELECT id FROM documents WHERE id LIKE 'DOC-%' ORDER BY rowid DESC LIMIT 1
    `).get() as { id: string } | undefined;

    if (!row) {
      return 'DOC-000001';
    }

    const match = row.id.match(/^DOC-(\d+)$/);
    if (!match) {
      return `DOC-${Date.now().toString().slice(-6)}`;
    }

    const nextNum = parseInt(match[1], 10) + 1;
    return `DOC-${String(nextNum).padStart(6, '0')}`;
  }

  private mapDocumentRow(row: any): DocumentRecord {
    let meta: any = {};
    if (row.meta_json) {
      try {
        meta = JSON.parse(row.meta_json);
      } catch {}
    }

    return {
      id: row.id,
      source: row.source,
      groupId: row.group_id,
      groupName: row.group_name,
      senderId: row.sender_id,
      senderName: row.sender_name,
      whatsappMessageId: row.whatsapp_message_id,
      whatsappMediaId: row.whatsapp_media_id,
      originalFileName: row.original_file_name,
      storedFileName: row.stored_file_name,
      mimeType: row.mime_type,
      extension: row.extension,
      sizeBytes: Number(row.size_bytes),
      sha256: row.sha256,
      storagePath: row.storage_path,
      physicalPath: row.physical_path,
      status: row.status as DocumentStatus,
      duplicateOf: row.duplicate_of,
      duplicateDetected: Boolean(row.duplicate_detected),
      documentType: row.document_type || 'DOCUMENTO_GERAL',
      documentNumber: row.document_number,
      identificationStatus: (row.identification_status as IdentificationStatus) || 'PENDENTE',
      identificationMethod: (row.identification_method as IdentificationMethod) || 'NAO_APLICADO',
      identificationConfidence: Number(row.identification_confidence || 0.0),
      receivedAt: row.received_at,
      capturedAt: row.captured_at,
      createdAt: row.created_at,
      pageCount: row.page_count ? Number(row.page_count) : undefined,
      internalFileName: row.stored_file_name,
      ...meta,
    };
  }

  public getAllDocuments(): DocumentRecord[] {
    const rows = this.db.prepare('SELECT * FROM documents ORDER BY created_at DESC').all() as any[];
    return rows.map((r) => this.mapDocumentRow(r));
  }

  public getDocumentById(id: string): DocumentRecord | undefined {
    const row = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as any;
    return row ? this.mapDocumentRow(row) : undefined;
  }

  public findDocumentByHash(hash: string): DocumentRecord | undefined {
    const row = this.db.prepare('SELECT * FROM documents WHERE sha256 = ? LIMIT 1').get(hash) as any;
    return row ? this.mapDocumentRow(row) : undefined;
  }

  public findDocumentByWhatsAppMessageId(messageId: string): DocumentRecord | undefined {
    const row = this.db.prepare('SELECT * FROM documents WHERE whatsapp_message_id = ? LIMIT 1').get(messageId) as any;
    return row ? this.mapDocumentRow(row) : undefined;
  }

  public queryDocuments(filters: {
    groupId?: string;
    month?: string;
    date?: string;
    sha256?: string;
    documentType?: string;
    documentNumber?: string;
    status?: string;
  }): DocumentRecord[] {
    let sql = 'SELECT * FROM documents WHERE 1=1';
    const params: any[] = [];

    if (filters.groupId) {
      sql += ' AND group_id = ?';
      params.push(filters.groupId);
    }
    if (filters.month && filters.month !== 'ALL') {
      sql += ' AND (received_at LIKE ? OR created_at LIKE ? OR captured_at LIKE ?)';
      params.push(`${filters.month}%`, `${filters.month}%`, `${filters.month}%`);
    }
    if (filters.date) {
      sql += ' AND (received_at LIKE ? OR created_at LIKE ? OR captured_at LIKE ?)';
      params.push(`${filters.date}%`, `${filters.date}%`, `${filters.date}%`);
    }
    if (filters.sha256) {
      sql += ' AND sha256 = ?';
      params.push(filters.sha256);
    }
    if (filters.documentType) {
      sql += ' AND document_type = ?';
      params.push(filters.documentType);
    }
    if (filters.documentNumber) {
      sql += ' AND document_number = ?';
      params.push(filters.documentNumber);
    }
    if (filters.status) {
      sql += ' AND status = ?';
      params.push(filters.status);
    }

    sql += ' ORDER BY created_at DESC';
    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapDocumentRow(r));
  }

  public async insertDocument(doc: DocumentRecord): Promise<void> {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO documents (
        id, source, group_id, group_name, sender_id, sender_name,
        whatsapp_message_id, whatsapp_media_id, original_file_name, stored_file_name,
        mime_type, extension, size_bytes, sha256, storage_path, physical_path,
        status, duplicate_of, duplicate_detected, document_type, document_number,
        identification_status, identification_method, identification_confidence,
        received_at, captured_at, created_at, page_count, meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      doc.id,
      doc.source || 'WHATSAPP',
      doc.groupId || 'DESCONHECIDO',
      doc.groupName || 'DESCONHECIDO',
      doc.senderId || 'DESCONHECIDO',
      doc.senderName || doc.senderId || 'Remetente WhatsApp',
      doc.whatsappMessageId || null,
      doc.whatsappMediaId || null,
      doc.originalFileName || 'arquivo.bin',
      doc.storedFileName || 'arquivo.bin',
      doc.mimeType || 'application/octet-stream',
      doc.extension || 'bin',
      doc.sizeBytes || 0,
      doc.sha256 || '',
      doc.storagePath || '',
      doc.physicalPath || doc.storagePath || '',
      doc.status || 'CAPTURADO',
      doc.duplicateOf || null,
      doc.duplicateDetected ? 1 : 0,
      doc.documentType || 'OUTROS',
      doc.documentNumber || null,
      doc.identificationStatus || 'PENDENTE',
      doc.identificationMethod || 'METADADOS',
      doc.identificationConfidence ?? 0.0,
      doc.receivedAt || new Date().toISOString(),
      doc.capturedAt || null,
      doc.createdAt || new Date().toISOString(),
      doc.pageCount || null,
      JSON.stringify(doc)
    );

    // Incrementa contador do grupo
    this.db.prepare('UPDATE groups SET captured_count = captured_count + 1 WHERE id = ? OR jid = ?').run(doc.groupId, doc.groupId);
  }

  public async updateDocument(id: string, updates: Partial<DocumentRecord>): Promise<DocumentRecord | undefined> {
    const existing = this.getDocumentById(id);
    if (!existing) return undefined;

    const merged = { ...existing, ...updates };
    await this.insertDocument(merged);
    return merged;
  }

  public async deleteDocument(id: string): Promise<boolean> {
    try {
      this.db.prepare('DELETE FROM analysis_queue WHERE document_id = ?').run(id);
    } catch (_) {}
    const res = this.db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public async deleteDocumentMetadata(id: string): Promise<{ deleted: boolean; document?: DocumentRecord }> {
    const doc = this.getDocumentById(id);
    if (!doc) {
      return { deleted: false };
    }
    const deleted = await this.deleteDocument(id);
    return { deleted, document: doc };
  }

  // ==========================================
  // FILA DE PRESERVAÇÃO
  // ==========================================

  private mapQueueRow(row: any): PreservationQueueItem {
    let rawMsg: any = null;
    if (row.raw_message_data) {
      try {
        rawMsg = JSON.parse(row.raw_message_data);
      } catch {}
    }

    return {
      id: row.id,
      whatsappMessageId: row.whatsapp_message_id,
      groupId: row.group_id,
      groupName: row.group_name,
      senderId: row.sender_id,
      senderName: row.sender_name,
      fileName: row.file_name,
      mimeType: row.mime_type,
      receivedAt: row.received_at,
      status: row.status as QueueItemStatus,
      attempts: Number(row.attempts),
      lastError: row.last_error,
      documentId: row.document_id,
      rawMessageData: rawMsg,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public getQueueItems(status?: QueueItemStatus): PreservationQueueItem[] {
    let sql = 'SELECT * FROM preservation_queue';
    const params: any[] = [];
    if (status) {
      sql += ' WHERE status = ?';
      params.push(status);
    }
    sql += ' ORDER BY created_at ASC';
    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapQueueRow(r));
  }

  public getQueueItemByMessageId(messageId: string): PreservationQueueItem | undefined {
    const row = this.db.prepare('SELECT * FROM preservation_queue WHERE whatsapp_message_id = ?').get(messageId) as any;
    return row ? this.mapQueueRow(row) : undefined;
  }

  public isMessageProcessedOrQueued(messageId: string): boolean {
    const doc = this.findDocumentByWhatsAppMessageId(messageId);
    if (doc) return true;

    const row = this.db.prepare(`
      SELECT id FROM preservation_queue WHERE whatsapp_message_id = ? AND status != 'FAILED' LIMIT 1
    `).get(messageId);

    return Boolean(row);
  }

  public async enqueuePreservationItem(
    item: Omit<PreservationQueueItem, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<PreservationQueueItem | null> {
    const existing = this.getQueueItemByMessageId(item.whatsappMessageId);
    if (existing) {
      return null;
    }

    const id = `queue_${item.whatsappMessageId}`;
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO preservation_queue (
        id, whatsapp_message_id, group_id, group_name, sender_id, sender_name,
        file_name, mime_type, received_at, status, attempts, last_error,
        document_id, raw_message_data, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      item.whatsappMessageId,
      item.groupId,
      item.groupName,
      item.senderId,
      item.senderName,
      item.fileName,
      item.mimeType,
      item.receivedAt,
      item.status || 'QUEUED',
      item.attempts || 0,
      item.lastError || null,
      item.documentId || null,
      item.rawMessageData ? JSON.stringify(item.rawMessageData) : null,
      now,
      now
    );

    return this.getQueueItemByMessageId(item.whatsappMessageId) || null;
  }

  public async updateQueueItemStatus(
    messageId: string,
    status: QueueItemStatus,
    extra?: Partial<PreservationQueueItem>
  ): Promise<void> {
    const item = this.getQueueItemByMessageId(messageId);
    if (!item) return;

    const now = new Date().toISOString();
    let attempts = item.attempts;
    if (status === 'DOWNLOADING') {
      attempts = item.attempts + 1;
    }
    if (extra?.attempts !== undefined) {
      attempts = extra.attempts;
    }

    const lastError = extra?.lastError !== undefined ? extra.lastError : item.lastError;
    const documentId = extra?.documentId !== undefined ? extra.documentId : item.documentId;

    this.db.prepare(`
      UPDATE preservation_queue
      SET status = ?, attempts = ?, last_error = ?, document_id = ?, updated_at = ?
      WHERE whatsapp_message_id = ?
    `).run(status, attempts, lastError || null, documentId || null, now, messageId);
  }

  public resetRecoverableQueueItems(): number {
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE preservation_queue
      SET status = 'QUEUED',
          last_error = 'Processo reiniciado. Reenfileirado para nova tentativa.',
          updated_at = ?
      WHERE status = 'DOWNLOADING' AND attempts < 5
    `).run(now);
    return Number(result.changes || 0);
  }

  // ==========================================
  // FILA DE ANÁLISE AERONÁUTICA (FASE 1)
  // ==========================================

  private mapAnalysisQueueRow(row: any): AnalysisQueueItem {
    let aviationData: any = null;
    if (row.aviation_data_json) {
      try {
        aviationData = JSON.parse(row.aviation_data_json);
      } catch {}
    }

    return {
      id: row.id,
      documentId: row.document_id,
      originalFileName: row.original_file_name,
      status: row.status as AviationAnalysisStatus,
      attempts: Number(row.attempts || 0),
      lastError: row.last_error,
      suggestedFileName: row.suggested_file_name,
      aviationData,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public async enqueueAnalysisItem(item: {
    documentId: string;
    originalFileName: string;
    status?: AviationAnalysisStatus;
  }): Promise<AnalysisQueueItem | null> {
    const existing = this.getAnalysisQueueItem(item.documentId);
    if (existing) {
      if (existing.status === 'PENDING' || existing.status === 'PROCESSING') {
        return existing;
      }
      // Se já estava concluído ou com falha, re-enfileira resetando status para PENDING
      await this.updateAnalysisQueueItem(item.documentId, {
        status: item.status || 'PENDING',
        originalFileName: item.originalFileName,
        attempts: 0,
        lastError: null,
        suggestedFileName: null,
      });
      return this.getAnalysisQueueItem(item.documentId) || null;
    }

    const id = `queue_analysis_${item.documentId}`;
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO analysis_queue (
        id, document_id, original_file_name, status, attempts, last_error,
        suggested_file_name, aviation_data_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      item.documentId,
      item.originalFileName,
      item.status || 'PENDING',
      0,
      null,
      null,
      null,
      now,
      now
    );

    return this.getAnalysisQueueItem(item.documentId) || null;
  }

  public getAnalysisQueueItems(status?: AviationAnalysisStatus): AnalysisQueueItem[] {
    let sql = 'SELECT * FROM analysis_queue';
    const params: any[] = [];
    if (status) {
      sql += ' WHERE status = ?';
      params.push(status);
    }
    sql += ' ORDER BY created_at ASC';
    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapAnalysisQueueRow(r));
  }

  public getAnalysisQueueItem(documentId: string): AnalysisQueueItem | undefined {
    const row = this.db.prepare('SELECT * FROM analysis_queue WHERE document_id = ?').get(documentId) as any;
    return row ? this.mapAnalysisQueueRow(row) : undefined;
  }

  public async updateAnalysisQueueItem(
    documentId: string,
    updates: Partial<AnalysisQueueItem>
  ): Promise<void> {
    const item = this.getAnalysisQueueItem(documentId);
    if (!item) return;

    const now = new Date().toISOString();
    const status = updates.status !== undefined ? updates.status : item.status;
    const attempts = updates.attempts !== undefined ? updates.attempts : item.attempts;
    const lastError = updates.lastError !== undefined ? updates.lastError : item.lastError;
    const suggestedFileName =
      updates.suggestedFileName !== undefined ? updates.suggestedFileName : item.suggestedFileName;
    const aviationDataJson =
      updates.aviationData !== undefined
        ? (updates.aviationData ? JSON.stringify(updates.aviationData) : null)
        : (item.aviationData ? JSON.stringify(item.aviationData) : null);

    this.db.prepare(`
      UPDATE analysis_queue
      SET status = ?, attempts = ?, last_error = ?, suggested_file_name = ?, aviation_data_json = ?, updated_at = ?
      WHERE document_id = ?
    `).run(
      status,
      attempts,
      lastError || null,
      suggestedFileName || null,
      aviationDataJson,
      now,
      documentId
    );
  }

  public resetRecoverableAnalysisItems(): number {
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE analysis_queue
      SET status = 'PENDING',
          last_error = 'Processo reiniciado. Reenfileirado para análise.',
          updated_at = ?
      WHERE status = 'PROCESSING' AND attempts < 3
    `).run(now);
    return Number(result.changes || 0);
  }

  // ==========================================
  // GRUPOS
  // ==========================================

  private mapGroupRow(row: any): WhitelistGroup {
    let knownJids: string[] = [row.jid];
    if (row.known_jids) {
      try {
        knownJids = JSON.parse(row.known_jids);
      } catch {}
    }

    return {
      id: row.id,
      jid: row.jid,
      name: row.name,
      status: row.status as 'ATIVO' | 'INATIVO',
      description: row.description,
      capturedCount: Number(row.captured_count),
      authorized: Boolean(row.authorized),
      knownJids,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public getGroups(): WhitelistGroup[] {
    const rows = this.db.prepare('SELECT * FROM groups ORDER BY created_at ASC').all() as any[];
    return rows.map((r) => this.mapGroupRow(r));
  }

  public getGroupByJid(jid: string): WhitelistGroup | undefined {
    if (!jid) return undefined;
    const rawTrimmed = jid.trim();
    if (!rawTrimmed) return undefined;
    const cleanSearch = rawTrimmed.toLowerCase();
    const normalizedSearchJid = cleanSearch
      .replace(/:\d+@/, '@')
      .replace(/@.*$/, '')
      .trim();

    const rows = this.getGroups();
    for (const g of rows) {
      if (!g.jid) continue;
      const cleanGjid = g.jid.toLowerCase().trim();
      const normalizedGjid = cleanGjid
        .replace(/:\d+@/, '@')
        .replace(/@.*$/, '')
        .trim();

      if (g.jid === rawTrimmed || cleanGjid === cleanSearch) return g;
      if (normalizedGjid && normalizedSearchJid && normalizedGjid === normalizedSearchJid) return g;

      if (g.knownJids && Array.isArray(g.knownJids)) {
        for (const kj of g.knownJids) {
          const cleanKj = kj.toLowerCase().trim();
          const normalizedKj = cleanKj
            .replace(/:\d+@/, '@')
            .replace(/@.*$/, '')
            .trim();
          if (cleanKj === cleanSearch || (normalizedKj && normalizedKj === normalizedSearchJid)) {
            return g;
          }
        }
      }
    }
    return undefined;
  }

  public getGroupById(id: string): WhitelistGroup | undefined {
    if (!id) return undefined;
    const cleanId = id.trim().toLowerCase();
    const rows = this.getGroups();
    return rows.find((g) => g.id.toLowerCase() === cleanId);
  }

  public getGroupByJidOrId(jidOrId: string): WhitelistGroup | undefined {
    if (!jidOrId) return undefined;
    const clean = jidOrId.trim();
    return this.getGroupByJid(clean) || this.getGroupById(clean);
  }

  public getGroupByIdOrName(idOrNameOrJid: string): WhitelistGroup | undefined {
    // REGRA DEFINITIVA: O JID é a única identidade do grupo.
    // Busca estritamente por JID ou ID interno. O nome do grupo NUNCA pode ser usado
    // para identificar, vincular ou transferir autorização entre grupos.
    return this.getGroupByJidOrId(idOrNameOrJid);
  }

  public isGroupAuthorized(groupIdOrJid: string): { authorized: boolean; group?: WhitelistGroup; reason?: string } {
    if (!groupIdOrJid) {
      return { authorized: false, reason: 'Identificador do grupo (JID) não fornecido.' };
    }
    const cleanJid = groupIdOrJid.trim();

    // REGRA DEFINITIVA: ID interno (grp_...) NUNCA pode autorizar capturas do WhatsApp
    if (cleanJid.startsWith('grp_')) {
      return { authorized: false, reason: 'ID interno técnico não é uma identidade WhatsApp válida para autorização.' };
    }

    // Procura o grupo EXCLUSIVAMENTE pelo JID real do WhatsApp
    const group = this.getGroupByJid(cleanJid);
    if (!group) {
      return { authorized: false, reason: 'Grupo não cadastrado na lista autorizada.' };
    }
    if (group.status !== 'ATIVO' || !group.authorized) {
      return { authorized: false, group, reason: 'Grupo está inativo na whitelist.' };
    }
    return { authorized: true, group };
  }

  public addGroup(name: string, description?: string, jid?: string): WhitelistGroup {
    const now = new Date().toISOString();
    const cleanJid = (jid || '').trim();

    // REGRA ABSOLUTA (Seção 11 e 12): JID real é OBRIGATÓRIO. Não criar identidades fictícias.
    if (!cleanJid || (!cleanJid.endsWith('@g.us') && !cleanJid.includes('@'))) {
      throw new Error('JID real do WhatsApp é obrigatório para cadastrar grupo (ex: 120363001@g.us).');
    }

    // 1. REGRA: Procura SOMENTE pelo JID real (NUNCA por nome)
    const existing = this.getGroupByJid(cleanJid);

    if (existing) {
      const knownJids = existing.knownJids ? [...existing.knownJids] : [];
      if (!knownJids.includes(cleanJid)) {
        knownJids.push(cleanJid);
      }
      const finalDesc: string = description || existing.description || '';
      this.db.prepare(`
        UPDATE groups
        SET jid = ?,
            name = CASE WHEN ? != 'Nome indisponível' AND ? != '' THEN ? ELSE name END,
            description = COALESCE(?, description),
            status = 'ATIVO',
            authorized = 1,
            known_jids = ?,
            updated_at = ?
        WHERE id = ?
      `).run(cleanJid, name, name, name, finalDesc, JSON.stringify(knownJids), now, existing.id);

      this.recordDetectedGroup(cleanJid, name || existing.name);

      const updated = (this.getGroupByJid(cleanJid) || this.getGroupById(existing.id))!;
      this.exportWhitelistQuietly();
      return updated;
    }

    // 2. Novo grupo com este JID: gera novo registro único
    // O nome idêntico NÃO pode fazer grupos diferentes herdarem autorização ou se fundirem.
    const id = `grp_${Date.now().toString().slice(-4)}_${Math.random().toString(36).substring(2, 6)}`;
    const knownJids = JSON.stringify([cleanJid]);

    this.db.prepare(`
      INSERT INTO groups (id, jid, name, status, description, authorized, known_jids, captured_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, cleanJid, name, 'ATIVO', description || '', 1, knownJids, 0, now, now);

    this.recordDetectedGroup(cleanJid, name);
    const created = (this.getGroupByJid(cleanJid) || this.getGroupById(id))!;
    this.exportWhitelistQuietly();
    return created;
  }

  public async toggleGroup(idOrJid: string): Promise<WhitelistGroup | undefined> {
    return this.toggleGroupStatus(idOrJid);
  }

  public toggleGroupStatus(idOrJid: string): WhitelistGroup | undefined {
    const group = this.getGroupById(idOrJid) || this.getGroupByJid(idOrJid);
    if (!group) return undefined;

    const newStatus = group.status === 'ATIVO' ? 'INATIVO' : 'ATIVO';
    const newAuth = newStatus === 'ATIVO' ? 1 : 0;
    const now = new Date().toISOString();

    this.db.prepare('UPDATE groups SET status = ?, authorized = ?, updated_at = ? WHERE id = ?').run(
      newStatus,
      newAuth,
      now,
      group.id
    );
    this.exportWhitelistQuietly();
    return this.getGroupById(group.id);
  }

  public async deleteGroup(idOrJid: string): Promise<{ deleted: boolean; group?: WhitelistGroup }> {
    const group = this.getGroupById(idOrJid) || this.getGroupByJid(idOrJid);
    if (!group) {
      return { deleted: false };
    }
    this.db.prepare('DELETE FROM groups WHERE id = ?').run(group.id);
    this.exportWhitelistQuietly();
    return { deleted: true, group };
  }

  public async updateGroup(
    idOrJid: string,
    updates: { name?: string; description?: string; status?: 'ATIVO' | 'INATIVO' }
  ): Promise<WhitelistGroup | undefined> {
    const group = this.getGroupById(idOrJid) || this.getGroupByJid(idOrJid);
    if (!group) return undefined;

    const name = updates.name !== undefined ? updates.name : group.name;
    const description = updates.description !== undefined ? updates.description : group.description;
    const status = updates.status !== undefined ? updates.status : group.status;
    const authorized = status === 'ATIVO' ? 1 : 0;
    const now = new Date().toISOString();

    this.db.prepare(`
      UPDATE groups
      SET name = ?, description = ?, status = ?, authorized = ?, updated_at = ?
      WHERE id = ?
    `).run(name, description || '', status, authorized, now, group.id);
    this.exportWhitelistQuietly();
    return this.getGroupById(group.id);
  }

  public updateGroupNameByJid(jid: string, name: string): void {
    if (!jid || !name || name === 'Nome indisponível') return;
    const group = this.getGroupByJid(jid);
    if (group && group.name !== name) {
      this.db.prepare('UPDATE groups SET name = ?, updated_at = ? WHERE id = ?').run(
        name,
        new Date().toISOString(),
        group.id
      );
    }
    this.recordDetectedGroup(jid, name);
  }

  public syncParticipatingGroup(jid: string, name: string): void {
    const cleanJid = (jid || '').trim();
    if (!cleanJid) return;

    // 1. REGRA: Procurar o grupo SOMENTE pelo JID real (NUNCA por nome)
    const existing = this.getGroupByJid(cleanJid);

    // 2. Se o JID já existir:
    // - atualizar nome/metadados se fornecido;
    // - preservar status existente;
    // - preservar authorized existente.
    if (existing) {
      const cleanName = (name && name !== 'Nome indisponível' && name.trim().length > 0) ? name.trim() : existing.name;
      this.db.prepare(`
        UPDATE groups
        SET name = ?,
            updated_at = ?
        WHERE id = ?
      `).run(cleanName, new Date().toISOString(), existing.id);
      this.recordDetectedGroup(cleanJid, cleanName);
      return;
    }

    // 3. Se auto-autorização estiver habilitada, autoriza o grupo imediatamente
    if (this.isAutoAuthorizeEnabled()) {
      const cleanName = (name && name !== 'Nome indisponível' && name.trim().length > 0) ? name.trim() : `Grupo WhatsApp (${cleanJid.substring(0, 15)})`;
      this.addGroup(cleanName, 'Autorizado automaticamente via WhatsApp', cleanJid);
      return;
    }

    // 4. Se não estiver autorizado, registra como detectado
    this.recordDetectedGroup(cleanJid, name);
  }

  public recordDetectedGroup(jid: string, name: string, senderName?: string): void {
    const cleanJid = (jid || '').trim();
    if (!cleanJid) return;
    const now = new Date().toISOString();
    const existing = this.db.prepare('SELECT jid FROM detected_groups WHERE jid = ?').get(cleanJid);

    if (existing) {
      this.db.prepare(`
        UPDATE detected_groups
        SET name = CASE WHEN ? != 'Nome indisponível' THEN ? ELSE name END,
            last_seen_at = ?,
            last_sender_name = COALESCE(?, last_sender_name)
        WHERE jid = ?
      `).run(name, name, now, senderName || null, cleanJid);
    } else {
      this.db.prepare(`
        INSERT INTO detected_groups (jid, name, detected_at, last_seen_at, last_sender_name)
        VALUES (?, ?, ?, ?, ?)
      `).run(cleanJid, name, now, now, senderName || null);
    }
  }

  public getDetectedGroups(): DetectedGroup[] {
    const rows = this.db.prepare('SELECT * FROM detected_groups ORDER BY last_seen_at DESC').all() as any[];
    const detectedMap = new Map<string, DetectedGroup>();

    // 1. Grupos registrados na tabela detected_groups
    for (const r of rows) {
      const authCheck = this.isGroupAuthorized(r.jid);
      const isAuth = authCheck.authorized;
      const groupName = authCheck.group?.name && authCheck.group.name !== 'Nome indisponível' ? authCheck.group.name : r.name;
      detectedMap.set(r.jid, {
        jid: r.jid,
        name: groupName,
        subject: groupName,
        lastMessageAt: r.last_seen_at,
        lastSenderName: r.last_sender_name,
        messageCount: r.participants_count ? Number(r.participants_count) : 0,
        isAuthorized: isAuth,
        authorized: isAuth,
        active: isAuth,
        detectedAt: r.detected_at,
        lastSeenAt: r.last_seen_at,
        participantsCount: r.participants_count ? Number(r.participants_count) : undefined,
        description: r.description || authCheck.group?.description,
      });
    }

    // 2. Garante que todos os grupos da tabela 'groups' com JID real do WhatsApp também apareçam aqui
    const authorizedGroups = this.getGroups();
    for (const g of authorizedGroups) {
      if (g.jid && (g.jid.includes('@') || g.jid.includes('-'))) {
        const existing = detectedMap.get(g.jid);
        if (existing) {
          existing.isAuthorized = g.status === 'ATIVO';
          existing.authorized = g.status === 'ATIVO';
          existing.active = g.status === 'ATIVO';
          if (g.name && (!existing.name || existing.name === 'Nome indisponível')) {
            existing.name = g.name;
            existing.subject = g.name;
          }
        } else {
          detectedMap.set(g.jid, {
            jid: g.jid,
            name: g.name,
            subject: g.name,
            lastMessageAt: g.updatedAt || g.createdAt,
            lastSenderName: undefined,
            messageCount: g.capturedCount || 0,
            isAuthorized: g.status === 'ATIVO',
            authorized: g.status === 'ATIVO',
            active: g.status === 'ATIVO',
            detectedAt: g.createdAt,
            lastSeenAt: g.updatedAt || g.createdAt,
            description: g.description,
          });
        }
      }
    }

    return Array.from(detectedMap.values()).sort((a, b) => {
      // Prioridade: grupos autorizados primeiro, depois mais recentes
      if (a.isAuthorized !== b.isAuthorized) {
        return a.isAuthorized ? -1 : 1;
      }
      const timeB = new Date(b.lastSeenAt || b.lastMessageAt || 0).getTime();
      const timeA = new Date(a.lastSeenAt || a.lastMessageAt || 0).getTime();
      return timeB - timeA;
    });
  }

  public async authorizeDetectedGroup(jid: string, customName?: string): Promise<WhitelistGroup> {
    const detected = this.db.prepare('SELECT * FROM detected_groups WHERE jid = ?').get(jid) as any;
    const name = customName || detected?.name || jid;
    const desc = detected?.description || 'Grupo autorizado no banco local SQLite via conector Baileys';

    // Grava como ATIVO no banco local
    const group = this.addGroup(name, desc, jid);

    // Atualiza nome em detected_groups
    this.recordDetectedGroup(jid, group.name);

    return group;
  }

  public async deauthorizeDetectedGroup(jid: string): Promise<WhitelistGroup | undefined> {
    const group = this.getGroupByJid(jid) || this.getGroupById(jid);
    if (!group) return undefined;

    const now = new Date().toISOString();
    this.db.prepare('UPDATE groups SET status = ?, authorized = 0, updated_at = ? WHERE id = ?').run(
      'INATIVO',
      now,
      group.id
    );
    this.exportWhitelistQuietly();
    return this.getGroupById(group.id);
  }

  public async authorizeAllDetectedGroups(): Promise<{ authorizedCount: number; groups: WhitelistGroup[] }> {
    const detected = this.getDetectedGroups();
    const authorizedList: WhitelistGroup[] = [];

    for (const d of detected) {
      if (!d.isAuthorized && d.jid) {
        const name = d.name !== 'Nome indisponível' ? d.name : `Grupo WhatsApp (${d.jid.substring(0, 15)})`;
        const grp = this.addGroup(name, 'Autorizado em lote no banco local SQLite', d.jid);
        authorizedList.push(grp);
      }
    }

    return {
      authorizedCount: authorizedList.length,
      groups: this.getGroups(),
    };
  }

  public isAutoAuthorizeEnabled(): boolean {
    const row = this.db.prepare('SELECT value FROM agent_meta WHERE key = ?').get('autoAuthorizeGroups') as { value: string } | undefined;
    return row?.value === 'true' || row?.value === '1';
  }

  public setAutoAuthorizeEnabled(enabled: boolean): void {
    this.db.prepare('INSERT OR REPLACE INTO agent_meta (key, value) VALUES (?, ?)').run('autoAuthorizeGroups', enabled ? 'true' : 'false');
  }

  public getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM agent_meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value;
  }

  public setMeta(key: string, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO agent_meta (key, value) VALUES (?, ?)').run(key, value);
  }

  // ==========================================
  // PENDING GROUP MESSAGES BUFFER
  // ==========================================

  public savePendingGroupMessage(msg: {
    whatsappMessageId: string;
    groupId: string;
    groupName: string;
    senderId: string;
    senderName: string;
    timestamp: string;
    hasMedia: boolean;
    fileName?: string;
    mimeType?: string;
    rawMessageData: any;
  }): void {
    const now = new Date().toISOString();
    const rawJson = typeof msg.rawMessageData === 'string' ? msg.rawMessageData : JSON.stringify(msg.rawMessageData);
    this.db.prepare(`
      INSERT OR REPLACE INTO pending_group_messages
      (whatsapp_message_id, group_id, group_name, sender_id, sender_name, timestamp, has_media, file_name, mime_type, raw_message_data, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      msg.whatsappMessageId,
      msg.groupId,
      msg.groupName || msg.groupId,
      msg.senderId,
      msg.senderName,
      msg.timestamp,
      msg.hasMedia ? 1 : 0,
      msg.fileName || null,
      msg.mimeType || null,
      rawJson,
      now
    );
  }

  public getPendingGroupMessages(groupId?: string): any[] {
    if (groupId) {
      return this.db.prepare('SELECT * FROM pending_group_messages WHERE group_id = ?').all(groupId) as any[];
    }
    return this.db.prepare('SELECT * FROM pending_group_messages').all() as any[];
  }

  public deletePendingGroupMessage(whatsappMessageId: string): void {
    this.db.prepare('DELETE FROM pending_group_messages WHERE whatsapp_message_id = ?').run(whatsappMessageId);
  }

  public async processAllPendingMessagesForAuthorizedGroups(): Promise<number> {
    const authorized = this.getGroups().filter((g) => g.status === 'ATIVO' && g.authorized);
    let enqueued = 0;

    for (const group of authorized) {
      const messages = this.getPendingGroupMessages(group.jid);
      // Também verifica pelo ID interno se houver
      const altMessages = group.id !== group.jid ? this.getPendingGroupMessages(group.id) : [];
      const allMsgs = [...messages, ...altMessages];

      for (const row of allMsgs) {
        if (!row.has_media || !row.raw_message_data) continue;
        try {
          const rawData = JSON.parse(row.raw_message_data);
          const queue = (await import('../preservationQueue')).preservationQueue;
          await queue.enqueue({
            whatsappMessageId: row.whatsapp_message_id,
            groupId: group.jid,
            groupName: group.name,
            senderId: row.sender_id,
            senderName: row.sender_name,
            fileName: row.file_name || 'anexo.bin',
            mimeType: row.mime_type || 'application/octet-stream',
            rawMessageData: rawData,
          });
          this.deletePendingGroupMessage(row.whatsapp_message_id);
          enqueued++;
        } catch (err) {
          console.warn(`[Sqlite] Erro ao enfileirar mensagem pendente ${row.whatsapp_message_id}:`, err);
        }
      }
    }

    return enqueued;
  }

  // ==========================================
  // EXPORTS
  // ==========================================

  private mapExportRow(row: any): ExportPackageRecord {
    let validation: any = { documentsValidated: 0, hashesMatched: 0, allMatch: true, validatedAt: row.generated_at };
    let summary: any = { typesCount: {}, groupsCount: {} };

    if (row.validation_json) {
      try {
        validation = JSON.parse(row.validation_json);
      } catch {}
    }
    if (row.summary_json) {
      try {
        summary = JSON.parse(row.summary_json);
      } catch {}
    }

    const periodParts = String(row.period_formatted || '').split('/');
    const isDailyFormat = periodParts.length >= 3;
    const day = summary?.day !== undefined ? Number(summary.day) : (isDailyFormat ? parseInt(periodParts[2], 10) : undefined);
    const periodType = summary?.periodType || (row.period_formatted === 'TODOS_OS_PERIODOS' ? 'ALL' : (isDailyFormat ? 'DAILY' : 'MONTHLY'));

    return {
      id: row.id,
      year: Number(row.year),
      month: Number(row.month),
      day: !isNaN(day as number) ? day : undefined,
      periodType,
      periodFormatted: row.period_formatted,
      partNumber: summary?.partNumber !== undefined ? Number(summary.partNumber) : undefined,
      isAutoGenerated: summary?.isAutoGenerated === true,
      documentIds: Array.isArray(summary?.documentIds) ? summary.documentIds : undefined,
      totalDocuments: Number(row.total_documents),
      totalSizeBytes: Number(row.total_size_bytes),
      zipStoragePath: row.zip_storage_path,
      zipFileName: row.zip_file_name,
      zipSizeBytes: Number(row.zip_size_bytes),
      checksumSha256: row.checksum_sha256,
      generatedAt: row.generated_at,
      status: row.status as 'CONCLUIDO' | 'PROCESSANDO' | 'ERRO',
      validation,
      summary,
    };
  }

  public getExports(): ExportPackageRecord[] {
    const rows = this.db.prepare('SELECT * FROM exports ORDER BY generated_at DESC').all() as any[];
    return rows.map((r) => this.mapExportRow(r));
  }

  public getExportById(id: string): ExportPackageRecord | undefined {
    const row = this.db.prepare('SELECT * FROM exports WHERE id = ?').get(id) as any;
    return row ? this.mapExportRow(row) : undefined;
  }

  public async insertExport(exp: ExportPackageRecord): Promise<void> {
    this.db.prepare(`
      INSERT OR REPLACE INTO exports (
        id, year, month, period_formatted, total_documents, total_size_bytes,
        zip_storage_path, zip_file_name, zip_size_bytes, checksum_sha256,
        generated_at, status, validation_json, summary_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      exp.id,
      exp.year,
      exp.month,
      exp.periodFormatted,
      exp.totalDocuments,
      exp.totalSizeBytes,
      exp.zipStoragePath,
      exp.zipFileName,
      exp.zipSizeBytes,
      exp.checksumSha256,
      exp.generatedAt,
      exp.status,
      JSON.stringify(exp.validation || {}),
      JSON.stringify(exp.summary || {})
    );
  }

  // ==========================================
  // LOGS
  // ==========================================

  public getLogs(limit = 100): CaptureLogEntry[] {
    const rows = this.db.prepare('SELECT * FROM logs ORDER BY timestamp DESC LIMIT ?').all(limit) as any[];
    return rows.map((r) => {
      let details: any = undefined;
      if (r.details) {
        try {
          details = JSON.parse(r.details);
        } catch {}
      }
      return {
        id: r.id,
        timestamp: r.timestamp,
        timeFormatted: r.time_formatted,
        documentId: r.document_id,
        groupId: r.group_id,
        groupName: r.group_name,
        step: r.step,
        message: r.message,
        level: r.level as any,
        details,
      };
    });
  }

  private logCounter = 0;

  public addLog(entry: Omit<CaptureLogEntry, 'id' | 'timestamp' | 'timeFormatted'>): CaptureLogEntry {
    const now = new Date();
    this.logCounter = (this.logCounter + 1) % 1000000;
    const id = `log_${Date.now()}_${process.hrtime.bigint()}_${this.logCounter}_${crypto.randomUUID()}`;
    const timestamp = now.toISOString();
    const timeFormatted = now.toLocaleTimeString('pt-BR');

    try {
      this.db.prepare(`
        INSERT OR REPLACE INTO logs (id, timestamp, time_formatted, document_id, group_id, group_name, step, message, level, details)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        timestamp,
        timeFormatted,
        entry.documentId || null,
        entry.groupId || null,
        entry.groupName || null,
        entry.step,
        entry.message,
        entry.level,
        entry.details ? JSON.stringify(entry.details) : null
      );
    } catch (insertErr) {
      console.warn('[SqliteDatabaseAdapter] Aviso ao gravar log:', insertErr);
    }

    return {
      id,
      timestamp,
      timeFormatted,
      ...entry,
    };
  }

  // ==========================================
  // AGENTE / STATUS
  // ==========================================

  public getAgentStatus(): AgentStatusInfo {
    const now = Date.now();
    const started = new Date(this.agentStartedAt).getTime();
    const uptimeSeconds = Math.floor((now - started) / 1000);

    const activeGroupsRow = this.db.prepare("SELECT COUNT(*) as count FROM groups WHERE status = 'ATIVO'").get() as { count: number };
    const validDocsRow = this.db.prepare("SELECT COUNT(*) as count FROM documents WHERE status = 'CAPTURADO'").get() as { count: number };
    const duplicatesRow = this.db.prepare("SELECT COUNT(*) as count FROM documents WHERE status = 'DUPLICADO'").get() as { count: number };
    const errorsRow = this.db.prepare("SELECT COUNT(*) as count FROM documents WHERE status = 'ERRO'").get() as { count: number };
    const lastDoc = this.db.prepare('SELECT received_at, original_file_name FROM documents ORDER BY created_at DESC LIMIT 1').get() as { received_at: string; original_file_name: string } | undefined;

    const totalCaptured = (validDocsRow?.count || 0) + (duplicatesRow?.count || 0);

    return {
      whatsappConnected: true,
      connectionMethod: 'GATEWAY_WEB',
      agentRunning: true,
      monitoredGroupsCount: activeGroupsRow?.count || 0,
      totalCaptured,
      totalDuplicates: duplicatesRow?.count || 0,
      totalErrors: errorsRow?.count || 0,
      lastReceivedAt: lastDoc?.received_at || null,
      lastReceivedFile: lastDoc?.original_file_name || null,
      uptimeSeconds,
      startedAt: this.agentStartedAt,
    };
  }

  public restartAgent(): { previousStartedAt: string; newStartedAt: string } {
    const previousStartedAt = this.agentStartedAt;
    const newStartedAt = new Date().toISOString();
    this.agentStartedAt = newStartedAt;
    this.db.prepare('INSERT OR REPLACE INTO agent_meta (key, value) VALUES (?, ?)').run('agentStartedAt', newStartedAt);
    return { previousStartedAt, newStartedAt };
  }

  public clearTestArtifacts(): void {
    this.cleanTestDataForProduction();
  }

  public cleanTestDataForProduction(): {
    deletedGroupsCount: number;
    deletedDocsCount: number;
    deletedExportsCount: number;
  } {
    // 1. Identificar grupos de teste (nome contendo TESTE/TEST, JID simulado 120363999... ou 120363000...)
    const testGroups = this.db.prepare(`
      SELECT id, name, jid FROM groups 
      WHERE UPPER(name) LIKE '%TESTE%' 
         OR UPPER(name) LIKE '%TEST%' 
         OR jid LIKE '120363999%' 
         OR jid LIKE '120363000%'
         OR UPPER(description) LIKE '%TESTE%'
    `).all() as any[];

    const testGroupNames = testGroups.map((g: any) => g.name);

    // 2. Identificar documentos associados a testes ou grupos de teste
    const testDocs = this.db.prepare(`
      SELECT id, group_name, group_id, stored_file_name, physical_path FROM documents
      WHERE UPPER(group_name) LIKE '%TESTE%'
         OR UPPER(group_name) LIKE '%TEST%'
         OR group_id LIKE '120363999%'
         OR group_id LIKE '120363000%'
         OR UPPER(original_file_name) LIKE '%TESTE%'
         OR original_file_name LIKE '%test%'
         OR id LIKE 'DOC-TEST-%'
    `).all() as any[];

    // Deletar arquivos físicos dos documentos de teste
    const archiveRoot = CONFIG.resolvedArchivePath;
    for (const doc of testDocs) {
      if (doc.physical_path && fs.existsSync(doc.physical_path)) {
        try { fs.unlinkSync(doc.physical_path); } catch (_) {}
      }
    }

    // Deletar diretórios físicos das pastas de teste dentro de data/arquivos
    for (const groupName of testGroupNames) {
      const groupDir = path.join(archiveRoot, groupName);
      if (fs.existsSync(groupDir)) {
        try { fs.rmSync(groupDir, { recursive: true, force: true }); } catch (_) {}
      }
    }

    // Verificar e remover outras pastas contendo 'TESTE' em data/arquivos
    if (fs.existsSync(archiveRoot)) {
      try {
        const subdirs = fs.readdirSync(archiveRoot);
        for (const sub of subdirs) {
          if (/TESTE/i.test(sub)) {
            try { fs.rmSync(path.join(archiveRoot, sub), { recursive: true, force: true }); } catch (_) {}
          }
        }
      } catch (_) {}
    }

    // 3. Deletar documentos de teste do banco
    let deletedDocsCount = 0;
    if (testDocs.length > 0) {
      const resDocs = this.db.prepare(`
        DELETE FROM documents
        WHERE UPPER(group_name) LIKE '%TESTE%'
           OR UPPER(group_name) LIKE '%TEST%'
           OR group_id LIKE '120363999%'
           OR group_id LIKE '120363000%'
           OR UPPER(original_file_name) LIKE '%TESTE%'
           OR original_file_name LIKE '%test%'
           OR id LIKE 'DOC-TEST-%'
      `).run();
      deletedDocsCount = Number(resDocs.changes);
    }

    // 4. Deletar grupos de teste do banco
    let deletedGroupsCount = 0;
    if (testGroups.length > 0) {
      const resGroups = this.db.prepare(`
        DELETE FROM groups 
        WHERE UPPER(name) LIKE '%TESTE%' 
           OR UPPER(name) LIKE '%TEST%' 
           OR jid LIKE '120363999%' 
           OR jid LIKE '120363000%'
           OR UPPER(description) LIKE '%TESTE%'
      `).run();
      deletedGroupsCount = Number(resGroups.changes);
    }

    // 5. Limpar filas de preservação, análise e mensagens pendentes de teste
    this.db.exec(`
      DELETE FROM preservation_queue WHERE whatsapp_message_id LIKE '%test%' OR group_id LIKE '120363999%';
      DELETE FROM analysis_queue WHERE document_id LIKE 'DOC-TEST-%' OR original_file_name LIKE '%test%' OR document_id NOT IN (SELECT id FROM documents);
      DELETE FROM pending_group_messages WHERE whatsapp_message_id LIKE '%test%' OR group_id LIKE '120363999%';
      DELETE FROM messages WHERE whatsapp_message_id LIKE '%test%' OR group_id LIKE '120363999%';
    `);

    // 6. Deletar pacotes ZIP de teste de exports/
    let deletedExportsCount = 0;
    const testExports = this.db.prepare(`
      SELECT id, zip_file_name FROM exports
      WHERE UPPER(id) LIKE '%TEST%'
         OR UPPER(zip_file_name) LIKE '%TEST%'
         OR id LIKE 'EXP-2026-%'
         OR summary_json LIKE '%Financeiro%'
    `).all() as any[];

    const exportsDir = path.resolve(process.cwd(), 'exports');
    if (fs.existsSync(exportsDir)) {
      try {
        const files = fs.readdirSync(exportsDir);
        for (const file of files) {
          const isTestFile = testExports.some((exp: any) => file.includes(exp.id) || file.includes(exp.zip_file_name)) ||
                             /EXP-2026-|TEST|Financeiro/i.test(file);
          if (isTestFile) {
            try { fs.unlinkSync(path.join(exportsDir, file)); } catch (_) {}
          }
        }
      } catch (_) {}
    }
    if (testExports.length > 0) {
      const resExp = this.db.prepare(`
        DELETE FROM exports
        WHERE UPPER(id) LIKE '%TEST%'
           OR UPPER(zip_file_name) LIKE '%TEST%'
           OR id LIKE 'EXP-2026-%'
           OR summary_json LIKE '%Financeiro%'
      `).run();
      deletedExportsCount = Number(resExp.changes);
    }

    this.addLog({
      step: 'LIMPEZA_PRODUCAO',
      message: `Ambiente limpo para produção: ${deletedGroupsCount} grupos, ${deletedDocsCount} documentos e ${deletedExportsCount} exports de teste removidos.`,
      level: 'INFO',
    });

    return {
      deletedGroupsCount,
      deletedDocsCount,
      deletedExportsCount,
    };
  }

  public resetDatabaseForProduction(): {
    documentsCleared: number;
    groupsCleared: number;
    exportsCleared: number;
  } {
    const docCount = (this.db.prepare('SELECT count(*) as count FROM documents').get() as any)?.count || 0;
    const grpCount = (this.db.prepare('SELECT count(*) as count FROM groups').get() as any)?.count || 0;
    const expCount = (this.db.prepare('SELECT count(*) as count FROM exports').get() as any)?.count || 0;

    // Remove arquivos físicos de documentos
    const archiveRoot = CONFIG.resolvedArchivePath;
    if (fs.existsSync(archiveRoot)) {
      try {
        const subdirs = fs.readdirSync(archiveRoot);
        for (const sub of subdirs) {
          try { fs.rmSync(path.join(archiveRoot, sub), { recursive: true, force: true }); } catch (_) {}
        }
      } catch (_) {}
    }

    // Remove pacotes exports
    const exportsDir = path.resolve(process.cwd(), 'exports');
    if (fs.existsSync(exportsDir)) {
      try {
        const zips = fs.readdirSync(exportsDir);
        for (const z of zips) {
          if (z.endsWith('.zip')) {
            try { fs.unlinkSync(path.join(exportsDir, z)); } catch (_) {}
          }
        }
      } catch (_) {}
    }

    this.db.exec(`
      DELETE FROM documents;
      DELETE FROM groups;
      DELETE FROM exports;
      DELETE FROM preservation_queue;
      DELETE FROM pending_group_messages;
      DELETE FROM messages;
      DELETE FROM capture_logs;
      DELETE FROM detected_groups;
    `);

    this.addLog({
      step: 'RESET_PRODUCAO_TOTAL',
      message: `Banco e diretórios resetados com sucesso para início de produção com 0 resíduos.`,
      level: 'SUCCESS',
    });

    return {
      documentsCleared: docCount,
      groupsCleared: grpCount,
      exportsCleared: expCount,
    };
  }

  public close(): void {
    try {
      this.db.close();
    } catch (_) {}
  }
}
