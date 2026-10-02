import fs from 'fs';
import path from 'path';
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
} from '../../src/types';
import { resolveConfigPath } from '../pathUtils';
import { DatabaseAdapter } from './interfaces';

function resolveSqliteDbPath(): string {
  const envPath = process.env.SQLITE_DATABASE_PATH || process.env.DATABASE_PATH;
  if (envPath && !envPath.endsWith('.json')) {
    return resolveConfigPath(envPath, 'data/qualiarchive.db');
  }
  if (envPath && envPath.endsWith('.json')) {
    const dir = path.dirname(resolveConfigPath(envPath, 'data/qualiarchive.db'));
    return path.join(dir, 'qualiarchive.db');
  }
  return resolveConfigPath(undefined, 'data/qualiarchive.db');
}

const DEFAULT_DB_FILE = resolveSqliteDbPath();
const DATA_DIR = path.dirname(DEFAULT_DB_FILE);

export const INITIAL_GROUPS: WhitelistGroup[] = [
  {
    id: 'grp_01',
    jid: '120363024829384729@g.us',
    name: 'IMPACTO - TESTE',
    status: 'ATIVO',
    description: 'Grupo principal de homologação e testes de campo',
    capturedCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'grp_02',
    jid: '120363024829384730@g.us',
    name: 'IMPACTO - MANUTENÇÃO',
    status: 'INATIVO',
    description: 'Grupo operacional das equipes técnicas de manutenção de campo',
    capturedCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'grp_03',
    jid: '120363024829384731@g.us',
    name: 'IMPACTO - QUALIDADE',
    status: 'INATIVO',
    description: 'Grupo de auditoria e registros do SGQ / QualiGest',
    capturedCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

export class SqliteDatabaseAdapter implements DatabaseAdapter {
  public readonly mode: 'local' | 'firebase' = 'local';
  private db: DatabaseSync;
  private dbFilePath: string;
  private agentStartedAt: string;

  constructor(dbPath: string = DEFAULT_DB_FILE) {
    this.dbFilePath = dbPath;
    const dir = path.dirname(this.dbFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new DatabaseSync(this.dbFilePath);
    this.initSchema();
    this.agentStartedAt = this.getOrInitAgentStartedAt();
    this.migrateFromJsonIfNeeded();
  }

  public getDbFilePath(): string {
    return this.dbFilePath;
  }

  private initSchema(): void {
    // Ativa WAL mode para alta performance e estabilidade concorrente
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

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

      -- Auto-autorização desabilitada por padrão: somente grupos explicitamente autorizados são salvos
      UPDATE agent_meta SET value = 'false' WHERE key = 'autoAuthorizeGroups';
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
    const countRow = this.db.prepare('SELECT COUNT(*) as count FROM groups').get() as { count: number };
    if (countRow && countRow.count > 0) {
      return; // Já inicializado
    }

    const jsonPath = path.join(DATA_DIR, 'qualiarchive_db.json');
    if (fs.existsSync(jsonPath)) {
      try {
        console.log(`[SQLite] Migrando dados do JSON legado (${jsonPath}) para SQLite...`);
        const content = fs.readFileSync(jsonPath, 'utf-8');
        const parsed = JSON.parse(content);

        // Migrar Grupos
        if (Array.isArray(parsed.groups) && parsed.groups.length > 0) {
          const insertGroup = this.db.prepare(`
            INSERT OR IGNORE INTO groups (id, jid, name, status, description, authorized, known_jids, captured_count, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const g of parsed.groups) {
            const knownJids = JSON.stringify([g.jid]);
            insertGroup.run(
              g.id,
              g.jid,
              g.name,
              g.status || 'ATIVO',
              g.description || '',
              g.status === 'ATIVO' ? 1 : 0,
              knownJids,
              g.capturedCount || 0,
              g.createdAt || new Date().toISOString(),
              g.updatedAt || new Date().toISOString()
            );
          }
        }

        // Migrar Documentos
        if (Array.isArray(parsed.documents) && parsed.documents.length > 0) {
          const insertDoc = this.db.prepare(`
            INSERT OR IGNORE INTO documents (
              id, source, group_id, group_name, sender_id, sender_name,
              whatsapp_message_id, whatsapp_media_id, original_file_name, stored_file_name,
              mime_type, extension, size_bytes, sha256, storage_path, physical_path,
              status, duplicate_of, duplicate_detected, document_type, document_number,
              identification_status, identification_method, identification_confidence,
              received_at, captured_at, created_at, page_count, meta_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const d of parsed.documents) {
            insertDoc.run(
              d.id,
              d.source || 'WHATSAPP',
              d.groupId,
              d.groupName || '',
              d.senderId || '',
              d.senderName || '',
              d.whatsappMessageId || null,
              d.whatsappMediaId || null,
              d.originalFileName || 'documento.bin',
              d.storedFileName || d.originalFileName || 'documento.bin',
              d.mimeType || 'application/octet-stream',
              d.extension || 'bin',
              d.sizeBytes || 0,
              d.sha256 || '',
              d.storagePath || '',
              d.physicalPath || d.storagePath || '',
              d.status || 'CAPTURADO',
              d.duplicateOf || null,
              d.duplicateDetected ? 1 : 0,
              d.documentType || 'DOCUMENTO_GERAL',
              d.documentNumber || null,
              d.identificationStatus || 'PENDENTE',
              d.identificationMethod || 'NAO_APLICADO',
              d.identificationConfidence || 0.0,
              d.receivedAt || new Date().toISOString(),
              d.capturedAt || null,
              d.createdAt || new Date().toISOString(),
              d.pageCount || null,
              JSON.stringify(d)
            );
          }
        }

        // Migrar Fila
        if (Array.isArray(parsed.preservationQueue) && parsed.preservationQueue.length > 0) {
          const insertQueue = this.db.prepare(`
            INSERT OR IGNORE INTO preservation_queue (
              id, whatsapp_message_id, group_id, group_name, sender_id, sender_name,
              file_name, mime_type, received_at, status, attempts, last_error,
              document_id, raw_message_data, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const q of parsed.preservationQueue) {
            insertQueue.run(
              q.id,
              q.whatsappMessageId,
              q.groupId,
              q.groupName || '',
              q.senderId || '',
              q.senderName || '',
              q.fileName || 'arquivo.bin',
              q.mimeType || 'application/octet-stream',
              q.receivedAt || new Date().toISOString(),
              q.status || 'QUEUED',
              q.attempts || 0,
              q.lastError || null,
              q.documentId || null,
              q.rawMessageData ? JSON.stringify(q.rawMessageData) : null,
              q.createdAt || new Date().toISOString(),
              q.updatedAt || new Date().toISOString()
            );
          }
        }

        // Migrar Logs
        if (Array.isArray(parsed.logs) && parsed.logs.length > 0) {
          const insertLog = this.db.prepare(`
            INSERT OR IGNORE INTO logs (id, timestamp, time_formatted, document_id, group_id, group_name, step, message, level, details)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const l of parsed.logs) {
            insertLog.run(
              l.id,
              l.timestamp || new Date().toISOString(),
              l.timeFormatted || '',
              l.documentId || null,
              l.groupId || null,
              l.groupName || null,
              l.step || 'INFO',
              l.message || '',
              l.level || 'INFO',
              l.details ? JSON.stringify(l.details) : null
            );
          }
        }

        // Migrar Exports
        if (Array.isArray(parsed.exports) && parsed.exports.length > 0) {
          const insertExport = this.db.prepare(`
            INSERT OR IGNORE INTO exports (
              id, year, month, period_formatted, total_documents, total_size_bytes,
              zip_storage_path, zip_file_name, zip_size_bytes, checksum_sha256,
              generated_at, status, validation_json, summary_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const e of parsed.exports) {
            insertExport.run(
              e.id,
              e.year,
              e.month,
              e.periodFormatted,
              e.totalDocuments || 0,
              e.totalSizeBytes || 0,
              e.zipStoragePath || '',
              e.zipFileName || '',
              e.zipSizeBytes || 0,
              e.checksumSha256 || '',
              e.generatedAt || new Date().toISOString(),
              e.status || 'CONCLUIDO',
              e.validation ? JSON.stringify(e.validation) : null,
              e.summary ? JSON.stringify(e.summary) : null
            );
          }
        }

        console.log('[SQLite] Migração concluída com sucesso!');
        return;
      } catch (err) {
        console.error('[SQLite] Erro ao migrar do JSON legado:', err);
      }
    }

    // Inicializa grupos padrão se vazio
    const insertGroup = this.db.prepare(`
      INSERT OR IGNORE INTO groups (id, jid, name, status, description, authorized, known_jids, captured_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const g of INITIAL_GROUPS) {
      insertGroup.run(
        g.id,
        g.jid,
        g.name,
        g.status,
        g.description || '',
        g.status === 'ATIVO' ? 1 : 0,
        JSON.stringify([g.jid]),
        0,
        g.createdAt,
        g.updatedAt
      );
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
      doc.source,
      doc.groupId,
      doc.groupName,
      doc.senderId,
      doc.senderName,
      doc.whatsappMessageId || null,
      doc.whatsappMediaId || null,
      doc.originalFileName,
      doc.storedFileName,
      doc.mimeType,
      doc.extension,
      doc.sizeBytes,
      doc.sha256,
      doc.storagePath,
      doc.physicalPath || doc.storagePath,
      doc.status,
      doc.duplicateOf || null,
      doc.duplicateDetected ? 1 : 0,
      doc.documentType,
      doc.documentNumber || null,
      doc.identificationStatus,
      doc.identificationMethod,
      doc.identificationConfidence,
      doc.receivedAt,
      doc.capturedAt,
      doc.createdAt,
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

  public getGroupByIdOrName(idOrNameOrJid: string): WhitelistGroup | undefined {
    if (!idOrNameOrJid) return undefined;
    const rawTrimmed = idOrNameOrJid.trim();
    const cleanSearch = rawTrimmed.toLowerCase();
    // Normaliza WhatsApp JID: remove sufixo de dispositivo (:1, :12) e domínio (@g.us, @s.whatsapp.net)
    const normalizedSearchJid = cleanSearch
      .replace(/:\d+@/, '@')
      .replace(/@.*$/, '')
      .trim();

    const rows = this.getGroups();

    // 1. PRIORIDADE MÁXIMA: Match direto por JID exato ou normalizado no jid ou known_jids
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

    // 2. Match por ID interno (ex: grp_01)
    const byInternalId = rows.find((g) => g.id === rawTrimmed || g.id.toLowerCase() === cleanSearch);
    if (byInternalId) return byInternalId;

    // 3. Fallback por Nome (apenas se for nome real e não genérico)
    if (cleanSearch !== 'nome indisponível' && cleanSearch !== 'grupo whatsapp' && cleanSearch.length > 2) {
      const byName = rows.find((g) => g.name && g.name.trim().toLowerCase() === cleanSearch);
      if (byName) return byName;
    }

    return undefined;
  }

  public isGroupAuthorized(groupIdOrJidOrName: string): { authorized: boolean; group?: WhitelistGroup; reason?: string } {
    const group = this.getGroupByIdOrName(groupIdOrJidOrName);
    if (!group) {
      return { authorized: false, reason: 'Grupo não cadastrado na lista autorizada.' };
    }
    if (group.status !== 'ATIVO') {
      return { authorized: false, group, reason: 'Grupo está inativo na whitelist.' };
    }
    return { authorized: true, group };
  }

  public addGroup(name: string, description?: string, jid?: string): WhitelistGroup {
    const now = new Date().toISOString();
    const cleanJid = jid ? jid.trim() : undefined;

    // 1. Verifica se já existe um grupo com este JID ou com este nome
    let existing: WhitelistGroup | undefined = undefined;
    if (cleanJid) {
      existing = this.getGroupByIdOrName(cleanJid);
    }
    if (!existing && name && name !== 'Nome indisponível') {
      existing = this.getGroupByIdOrName(name);
    }

    if (existing) {
      const actualJid = cleanJid || existing.jid;
      const knownJids = existing.knownJids ? [...existing.knownJids] : [];
      if (actualJid && !knownJids.includes(actualJid)) {
        knownJids.push(actualJid);
      }
      const finalJid: string = actualJid || existing.jid || `${existing.id}@g.us`;
      const finalDesc: string = description || existing.description || '';
      this.db.prepare(`
        UPDATE groups
        SET jid = ?,
            name = CASE WHEN ? != 'Nome indisponível' THEN ? ELSE name END,
            description = COALESCE(?, description),
            status = 'ATIVO',
            authorized = 1,
            known_jids = ?,
            updated_at = ?
        WHERE id = ?
      `).run(finalJid, name, name, finalDesc, JSON.stringify(knownJids), now, existing.id);

      if (actualJid) {
        this.recordDetectedGroup(actualJid, name || existing.name);
      }

      return this.getGroupByIdOrName(existing.id)!;
    }

    // 2. Novo grupo
    const id = `grp_${Date.now().toString().slice(-4)}_${Math.random().toString(36).substring(2, 6)}`;
    const actualJid = cleanJid || `${id}@g.us`;
    const knownJids = JSON.stringify([actualJid]);

    this.db.prepare(`
      INSERT INTO groups (id, jid, name, status, description, authorized, known_jids, captured_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, actualJid, name, 'ATIVO', description || '', 1, knownJids, 0, now, now);

    if (actualJid) {
      this.recordDetectedGroup(actualJid, name);
    }

    return this.getGroupByIdOrName(id)!;
  }

  public async toggleGroup(idOrJid: string): Promise<WhitelistGroup | undefined> {
    return this.toggleGroupStatus(idOrJid);
  }

  public toggleGroupStatus(idOrJid: string): WhitelistGroup | undefined {
    const group = this.getGroupByIdOrName(idOrJid);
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

    return this.getGroupByIdOrName(group.id);
  }

  public async deleteGroup(idOrJid: string): Promise<{ deleted: boolean; group?: WhitelistGroup }> {
    const group = this.getGroupByIdOrName(idOrJid);
    if (!group) {
      return { deleted: false };
    }
    this.db.prepare('DELETE FROM groups WHERE id = ?').run(group.id);
    return { deleted: true, group };
  }

  public async updateGroup(
    idOrJid: string,
    updates: { name?: string; description?: string; status?: 'ATIVO' | 'INATIVO' }
  ): Promise<WhitelistGroup | undefined> {
    const group = this.getGroupByIdOrName(idOrJid);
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

    return this.getGroupByIdOrName(group.id);
  }

  public updateGroupNameByJid(jid: string, name: string): void {
    if (!jid || !name || name === 'Nome indisponível') return;
    const group = this.getGroupByIdOrName(jid);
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

    // 1. Tenta achar grupo existente por JID ou por Nome (preserva autorização prévia e vincula JID real)
    let existing = this.getGroupByIdOrName(cleanJid);
    if (!existing && name && name !== 'Nome indisponível' && name.trim().length > 1) {
      existing = this.getGroupByIdOrName(name);
    }

    // Se já foi cadastrado e autorizado previamente pelo usuário, vincula o JID real e preserva status ATIVO
    if (existing) {
      const knownJids = existing.knownJids ? [...existing.knownJids] : [];
      if (!knownJids.includes(cleanJid)) {
        knownJids.push(cleanJid);
      }
      this.db.prepare(`
        UPDATE groups
        SET jid = CASE WHEN jid LIKE 'grp_%@g.us' OR jid = '' OR jid LIKE '1203630248293847%' THEN ? ELSE jid END,
            name = CASE WHEN ? != 'Nome indisponível' AND ? != '' THEN ? ELSE name END,
            known_jids = ?,
            updated_at = ?
        WHERE id = ?
      `).run(cleanJid, name, name, name, JSON.stringify(knownJids), new Date().toISOString(), existing.id);
    }
    // IMPORTANTE: NÃO autoriza automaticamente grupos novos ao logar no WhatsApp!
    // Todos os grupos do celular são gravados em detected_groups,
    // garantindo que somente os grupos explicitamente autorizados fiquem marcados como ATIVOS.

    // Registra/atualiza em detected_groups para que a lista fique sempre sincronizada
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
    const group = this.getGroupByIdOrName(jid);
    if (!group) return undefined;

    const now = new Date().toISOString();
    this.db.prepare('UPDATE groups SET status = ?, authorized = 0, updated_at = ? WHERE id = ?').run(
      'INATIVO',
      now,
      group.id
    );

    return this.getGroupByIdOrName(group.id);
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

    return {
      id: row.id,
      year: Number(row.year),
      month: Number(row.month),
      periodFormatted: row.period_formatted,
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

  public addLog(entry: Omit<CaptureLogEntry, 'id' | 'timestamp' | 'timeFormatted'>): CaptureLogEntry {
    const now = new Date();
    const id = `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const timestamp = now.toISOString();
    const timeFormatted = now.toLocaleTimeString('pt-BR');

    this.db.prepare(`
      INSERT INTO logs (id, timestamp, time_formatted, document_id, group_id, group_name, step, message, level, details)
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
    this.db.exec(`
      DELETE FROM documents WHERE id LIKE 'DOC-TEST-%' OR original_file_name LIKE '%test%';
      DELETE FROM preservation_queue WHERE whatsapp_message_id LIKE '%test%';
    `);
  }

  public close(): void {
    try {
      this.db.close();
    } catch (_) {}
  }
}
