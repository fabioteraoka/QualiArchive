import {
  ArchivedDocumentCounts,
  ArchivedDocumentSort,
  HistoryAnchorRecord,
  PassageGroup,
  PassageQueueCounts,
  PassageQueueItem,
  PassageStateStore,
  PassageStatus,
  ServiceReportCounts,
  ServiceReportRecord,
  ServiceReportStore,
} from './types';

type FetchFn = typeof fetch;

// Listagens nunca trazem raw_message_data: ele só serve ao re-download e
// inflava a transferência do Neon em consultas repetidas da tela/fila.
const QUEUE_COLUMNS = `message_id, group_jid, group_name, sender_id, sender_name,
  file_name, mime_type, received_at, status, attempts, sha256, size_bytes,
  remote_path, remote_id, last_error, created_at, updated_at`;

// Payload/rawText só são necessários para montar o pacote da Passagem.
const SERVICE_REPORT_COLUMNS = `idempotency_key, message_id, group_jid, group_name,
  sender_id, sender_name, received_at, service_order, report_date, registration,
  status, payload, raw_text, issues, linked_documents, created_at, updated_at`;

const SERVICE_REPORT_SUMMARY_COLUMNS = `idempotency_key, message_id, group_jid, group_name,
  sender_id, sender_name, received_at, service_order, report_date, registration,
  status, issues, linked_documents, created_at, updated_at`;

function boundedLimit(limit: number | undefined, fallback: number, max: number): number {
  if (!Number.isFinite(limit)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(limit as number)));
}

function boundedOffset(offset: number | undefined): number {
  if (!Number.isFinite(offset)) return 0;
  return Math.max(0, Math.floor(offset as number));
}

/**
 * Estado externo no Neon Postgres (plano gratuito) via SQL-over-HTTP,
 * sem dependência nova: POST https://<host>/sql com a connection string
 * no header. A connection string vive só em DATABASE_URL (env do Render).
 *
 * NÃO testado contra um Neon real: exige a conta/projeto do Fabio.
 * A lógica de SQL é coberta por teste com fetch simulado.
 */
export class NeonStateStore implements PassageStateStore, ServiceReportStore {
  private endpoint: string;

  constructor(
    private connectionString: string,
    private fetchFn: FetchFn = fetch
  ) {
    if (!connectionString) {
      throw new Error('DATABASE_URL (Neon) ausente: whitelist/fila não têm onde sobreviver ao restart.');
    }
    const host = new URL(connectionString).host;
    this.endpoint = `https://${host}/sql`;
  }

  static fromEnv(fetchFn?: FetchFn): NeonStateStore {
    return new NeonStateStore(process.env.DATABASE_URL || '', fetchFn);
  }

  private async query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.fetchFn(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Neon-Connection-String': this.connectionString,
      },
      body: JSON.stringify({ query: sql, params }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Neon SQL falhou (${res.status}): ${text.slice(0, 300)}`);
    }
    const body: any = await res.json();
    return (body.rows || []) as T[];
  }

  async init(): Promise<void> {
    await this.query(`
      CREATE TABLE IF NOT EXISTS qualiarchive_groups (
        jid TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await this.query(`
      CREATE TABLE IF NOT EXISTS qualiarchive_queue (
        message_id TEXT PRIMARY KEY,
        group_jid TEXT NOT NULL,
        group_name TEXT NOT NULL,
        sender_id TEXT NOT NULL DEFAULT '',
        sender_name TEXT NOT NULL DEFAULT '',
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL DEFAULT '',
        received_at TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL,
        attempts INT NOT NULL DEFAULT 0,
        sha256 TEXT,
        size_bytes BIGINT,
        remote_path TEXT,
        remote_id TEXT,
        last_error TEXT,
        raw_message_data JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await this.query(`
      CREATE TABLE IF NOT EXISTS qualiarchive_service_reports (
        idempotency_key TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        group_jid TEXT NOT NULL,
        group_name TEXT NOT NULL DEFAULT '',
        sender_id TEXT NOT NULL DEFAULT '',
        sender_name TEXT NOT NULL DEFAULT '',
        received_at TIMESTAMPTZ NOT NULL,
        service_order TEXT,
        report_date DATE,
        registration TEXT,
        status TEXT NOT NULL DEFAULT 'PENDENTE_ENVIO',
        payload JSONB NOT NULL,
        raw_text TEXT NOT NULL,
        issues JSONB NOT NULL DEFAULT '[]',
        linked_documents JSONB NOT NULL DEFAULT '[]',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await this.query(`
      CREATE TABLE IF NOT EXISTS qualiarchive_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    // Índices das consultas leves/frequentes; não alteram dados nem contrato.
    await this.query(
      'CREATE INDEX IF NOT EXISTS qualiarchive_queue_status_received_idx ON qualiarchive_queue (status, received_at DESC)'
    );
    await this.query(
      'CREATE INDEX IF NOT EXISTS qualiarchive_queue_group_received_idx ON qualiarchive_queue (group_jid, received_at DESC)'
    );
    await this.query(
      'CREATE INDEX IF NOT EXISTS qualiarchive_reports_status_received_idx ON qualiarchive_service_reports (status, received_at)'
    );
    await this.query(
      'CREATE INDEX IF NOT EXISTS qualiarchive_reports_group_received_idx ON qualiarchive_service_reports (group_jid, received_at DESC)'
    );
  }

  async upsertGroup(group: PassageGroup): Promise<void> {
    await this.query(
      `INSERT INTO qualiarchive_groups (jid, name, status, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (jid) DO UPDATE
         SET name = EXCLUDED.name, status = EXCLUDED.status, updated_at = EXCLUDED.updated_at`,
      [group.jid, group.name, group.status, group.updatedAt]
    );
  }

  async listGroups(): Promise<PassageGroup[]> {
    const rows = await this.query<any>(
      'SELECT jid, name, status, updated_at FROM qualiarchive_groups ORDER BY name'
    );
    return rows.map((r) => ({
      jid: r.jid,
      name: r.name,
      status: r.status,
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  async registerReceived(item: PassageQueueItem): Promise<PassageQueueItem> {
    const rows = await this.query<any>(
      `INSERT INTO qualiarchive_queue
         (message_id, group_jid, group_name, sender_id, sender_name, file_name,
          mime_type, received_at, status, attempts, raw_message_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (message_id) DO NOTHING
       RETURNING ${QUEUE_COLUMNS}`,
      [
        item.messageId, item.groupJid, item.groupName, item.senderId, item.senderName,
        item.fileName, item.mimeType, item.receivedAt, item.status, item.attempts,
        item.rawMessageData ? JSON.stringify(item.rawMessageData) : null,
      ]
    );
    if (rows.length > 0) return rowToItem(rows[0]);
    const existing = await this.getQueueItem(item.messageId);
    if (!existing) throw new Error(`Fila: item ${item.messageId} sumiu após registro.`);
    return existing;
  }

  async getQueueItem(messageId: string): Promise<PassageQueueItem | undefined> {
    const rows = await this.query<any>(
      `SELECT ${QUEUE_COLUMNS} FROM qualiarchive_queue WHERE message_id = $1`,
      [messageId]
    );
    return rows.length ? rowToItem(rows[0]) : undefined;
  }

  async updateQueueItem(messageId: string, updates: Partial<PassageQueueItem>): Promise<void> {
    const columns: Record<string, unknown> = {
      status: updates.status,
      attempts: updates.attempts,
      sha256: updates.sha256,
      size_bytes: updates.sizeBytes,
      remote_path: updates.remotePath,
      remote_id: updates.remoteId,
      last_error: updates.lastError,
    };
    const sets: string[] = [];
    const params: unknown[] = [messageId];
    for (const [column, value] of Object.entries(columns)) {
      if (value !== undefined) {
        params.push(value);
        sets.push(`${column} = $${params.length}`);
      }
    }
    if (sets.length === 0) return;
    sets.push('updated_at = now()');
    await this.query(
      `UPDATE qualiarchive_queue SET ${sets.join(', ')} WHERE message_id = $1`,
      params
    );
  }

  async listQueueItems(
    status?: PassageStatus,
    options: { limit?: number; offset?: number } = {}
  ): Promise<PassageQueueItem[]> {
    const limit = boundedLimit(options.limit, status === 'ARQUIVADO' ? 200 : 1000, 1000);
    const offset = boundedOffset(options.offset);
    const order = status === 'ARQUIVADO' ? 'received_at DESC' : 'received_at ASC';
    const rows = status
      ? await this.query<any>(
          `SELECT ${QUEUE_COLUMNS} FROM qualiarchive_queue
            WHERE status = $1 ORDER BY ${order} LIMIT $2 OFFSET $3`,
          [status, limit, offset]
        )
      : await this.query<any>(
          `SELECT ${QUEUE_COLUMNS} FROM qualiarchive_queue
            ORDER BY ${order} LIMIT $1 OFFSET $2`,
          [limit, offset]
        );
    return rows.map(rowToItem);
  }

  async listArchivedDocuments(
    limit = 200,
    offset = 0,
    sort: ArchivedDocumentSort = 'message'
  ): Promise<PassageQueueItem[]> {
    const safeLimit = boundedLimit(limit, 200, 1000);
    const safeOffset = boundedOffset(offset);
    // Captura = updated_at do arquivamento; mensagem = received_at.
    // A flag de mesmo conteúdo compara o SHA com arquivados de outro
    // grupo na base toda, sem baixar a lista inteira.
    const order =
      sort === 'capture'
        ? 'q.updated_at DESC, q.received_at DESC'
        : 'q.received_at DESC, q.updated_at DESC';
    const rows = await this.query<any>(
      `SELECT ${QUEUE_COLUMNS.split(',').map((c) => `q.${c.trim()}`).join(', ')},
              EXISTS (
                SELECT 1 FROM qualiarchive_queue other
                 WHERE other.status = 'ARQUIVADO'
                   AND other.sha256 IS NOT NULL
                   AND other.sha256 = q.sha256
                   AND other.group_jid <> q.group_jid
              ) AS same_content_other_group
         FROM qualiarchive_queue q
        WHERE q.status = 'ARQUIVADO'
        ORDER BY ${order} LIMIT $1 OFFSET $2`,
      [safeLimit, safeOffset]
    );
    return rows.map(rowToItem);
  }

  async countArchivedDocuments(
    excludeMessageIds: string[] = []
  ): Promise<ArchivedDocumentCounts> {
    const excluded = [...new Set(excludeMessageIds.filter(Boolean))];
    const rows = await this.query<any>(
      `SELECT group_jid, COUNT(*)::int AS total
         FROM qualiarchive_queue
        WHERE status = 'ARQUIVADO'
          AND NOT EXISTS (
            SELECT 1
              FROM jsonb_array_elements_text($1::jsonb) AS excluded(id)
             WHERE excluded.id = qualiarchive_queue.message_id
          )
        GROUP BY group_jid`,
      [JSON.stringify(excluded)]
    );
    const byGroup: Record<string, number> = {};
    let total = 0;
    for (const row of rows) {
      const count = Number(row.total || 0);
      byGroup[row.group_jid] = count;
      total += count;
    }
    return { total, byGroup };
  }

  async getArchivedDocument(messageId: string): Promise<PassageQueueItem | undefined> {
    const rows = await this.query<any>(
      `SELECT ${QUEUE_COLUMNS} FROM qualiarchive_queue
        WHERE message_id = $1 AND status = 'ARQUIVADO' LIMIT 1`,
      [messageId]
    );
    return rows.length ? rowToItem(rows[0]) : undefined;
  }

  async isArchived(messageId: string): Promise<boolean> {
    const rows = await this.query<any>(
      `SELECT 1 AS found FROM qualiarchive_queue
        WHERE message_id = $1 AND status = 'ARQUIVADO' LIMIT 1`,
      [messageId]
    );
    return rows.length > 0;
  }

  /** Agregado SQL da fila: uma linha, sem baixar itens (health/prova). */
  async queueCounts(): Promise<PassageQueueCounts> {
    const rows = await this.query<any>(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status IN ('RECEBIDO', 'PENDENTE'))::int AS queued,
         COUNT(*) FILTER (WHERE status = 'BAIXANDO')::int AS downloading,
         COUNT(*) FILTER (WHERE status = 'ARQUIVADO')::int AS preserved,
         COUNT(*) FILTER (WHERE status = 'ERRO')::int AS failed,
         COUNT(*) FILTER (WHERE status IN ('RECEBIDO', 'PENDENTE') AND last_error IS NOT NULL)::int AS pending_retry,
         MAX(updated_at) FILTER (WHERE status = 'ARQUIVADO') AS last_archived_at
       FROM qualiarchive_queue`
    );
    const row = rows[0] || {};
    return {
      total: Number(row.total || 0),
      queued: Number(row.queued || 0),
      downloading: Number(row.downloading || 0),
      preserved: Number(row.preserved || 0),
      failed: Number(row.failed || 0),
      pendingRetry: Number(row.pending_retry || 0),
      lastArchivedAt: row.last_archived_at ? new Date(row.last_archived_at).toISOString() : null,
    };
  }

  async listPendingQueueItems(limit = 1000): Promise<PassageQueueItem[]> {
    const rows = await this.query<any>(
      `SELECT ${QUEUE_COLUMNS} FROM qualiarchive_queue
        WHERE status IN ('PENDENTE', 'RECEBIDO', 'BAIXANDO')
        ORDER BY received_at ASC LIMIT $1`,
      [boundedLimit(limit, 1000, 1000)]
    );
    return rows.map(rowToItem);
  }

  async findHistoryAnchor(
    groupJid: string,
    kind: 'newest' | 'oldest'
  ): Promise<HistoryAnchorRecord | undefined> {
    const order = kind === 'newest' ? 'DESC' : 'ASC';
    const rows = await this.query<any>(
      `SELECT message_id, sender_id, received_at
         FROM (
           SELECT message_id, sender_id, received_at
             FROM qualiarchive_queue WHERE group_jid = $1
           UNION ALL
           SELECT message_id, sender_id, received_at
             FROM qualiarchive_service_reports WHERE group_jid = $1
         ) AS known
        ORDER BY received_at ${order}
        LIMIT 1`,
      [groupJid]
    );
    if (!rows.length) return undefined;
    return {
      id: rows[0].message_id,
      fromMe: false,
      participant: rows[0].sender_id || undefined,
      timestampSec: Math.floor(new Date(rows[0].received_at).getTime() / 1000),
    };
  }

  async upsertServiceReport(
    record: ServiceReportRecord
  ): Promise<{ record: ServiceReportRecord; deduplicated: boolean }> {
    const rows = await this.query<any>(
      `INSERT INTO qualiarchive_service_reports
         (idempotency_key, message_id, group_jid, group_name, sender_id, sender_name,
          received_at, service_order, report_date, registration, status,
          payload, raw_text, issues, linked_documents)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING ${SERVICE_REPORT_SUMMARY_COLUMNS}`,
      [
        record.idempotencyKey, record.messageId, record.groupJid, record.groupName,
        record.senderId, record.senderName, record.receivedAt, record.serviceOrder,
        record.reportDate, record.registration, record.status,
        JSON.stringify(record.payload), record.rawText,
        JSON.stringify(record.issues), JSON.stringify(record.linkedDocuments),
      ]
    );
    if (rows.length > 0) return { record: rowToServiceReport(rows[0]), deduplicated: false };
    const existing = await this.query<any>(
      `SELECT ${SERVICE_REPORT_SUMMARY_COLUMNS}
         FROM qualiarchive_service_reports WHERE idempotency_key = $1`,
      [record.idempotencyKey]
    );
    if (!existing.length) throw new Error(`Registro ${record.idempotencyKey} sumiu após inserção.`);
    return { record: rowToServiceReport(existing[0]), deduplicated: true };
  }

  async listServiceReports(
    status?: ServiceReportRecord['status']
  ): Promise<ServiceReportRecord[]> {
    const rows = status
      ? await this.query<any>(
          `SELECT ${SERVICE_REPORT_COLUMNS} FROM qualiarchive_service_reports
            WHERE status = $1 ORDER BY received_at`,
          [status]
        )
      : await this.query<any>(
          `SELECT ${SERVICE_REPORT_COLUMNS} FROM qualiarchive_service_reports
            ORDER BY received_at`
        );
    return rows.map(rowToServiceReport);
  }

  async listServiceReportsForPackage(): Promise<ServiceReportRecord[]> {
    const rows = await this.query<any>(
      `SELECT ${SERVICE_REPORT_COLUMNS} FROM qualiarchive_service_reports
        WHERE status IN ('PENDENTE_ENVIO', 'REVISAO')
        ORDER BY received_at`
    );
    return rows.map(rowToServiceReport);
  }

  async countServiceReports(): Promise<ServiceReportCounts> {
    const rows = await this.query<any>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'PENDENTE_ENVIO')::int AS pendente_envio,
         COUNT(*) FILTER (WHERE status = 'REVISAO')::int AS revisao
       FROM qualiarchive_service_reports`
    );
    const pendenteEnvio = Number(rows[0]?.pendente_envio || 0);
    const revisao = Number(rows[0]?.revisao || 0);
    return { pendenteEnvio, revisao, total: pendenteEnvio + revisao };
  }

  async findArchivedDocuments(
    groupJid: string,
    terms: string[]
  ): Promise<{ messageId: string; fileName: string; remotePath?: string | null }[]> {
    if (terms.length === 0) return [];
    const rows = await this.query<any>(
      `SELECT message_id, file_name, remote_path FROM qualiarchive_queue
        WHERE group_jid = $1 AND status = 'ARQUIVADO'
          AND file_name ~* ('(^|[^0-9])(' || $2 || ')([^0-9]|$)')
        ORDER BY received_at
        LIMIT 50`,
      [groupJid, terms.join('|')]
    );
    return rows.map((r) => ({
      messageId: r.message_id,
      fileName: r.file_name,
      remotePath: r.remote_path ?? null,
    }));
  }

  async getMeta(key: string): Promise<string | undefined> {
    const rows = await this.query<any>(
      'SELECT value FROM qualiarchive_meta WHERE key = $1',
      [key]
    );
    return rows.length ? String(rows[0].value) : undefined;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.query(
      `INSERT INTO qualiarchive_meta (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, value]
    );
  }
}

function rowToServiceReport(r: any): ServiceReportRecord {
  return {
    idempotencyKey: r.idempotency_key,
    messageId: r.message_id,
    groupJid: r.group_jid,
    groupName: r.group_name || '',
    senderId: r.sender_id || '',
    senderName: r.sender_name || '',
    receivedAt: new Date(r.received_at).toISOString(),
    serviceOrder: r.service_order ?? null,
    reportDate: r.report_date
      ? new Date(r.report_date).toISOString().slice(0, 10)
      : null,
    registration: r.registration ?? null,
    status: r.status,
    payload:
      typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload || {},
    rawText: r.raw_text || '',
    issues: typeof r.issues === 'string' ? JSON.parse(r.issues) : r.issues || [],
    linkedDocuments:
      typeof r.linked_documents === 'string'
        ? JSON.parse(r.linked_documents)
        : r.linked_documents || [],
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

function rowToItem(r: any): PassageQueueItem {
  return {
    messageId: r.message_id,
    groupJid: r.group_jid,
    groupName: r.group_name,
    senderId: r.sender_id || '',
    senderName: r.sender_name || '',
    fileName: r.file_name,
    mimeType: r.mime_type || '',
    receivedAt: new Date(r.received_at).toISOString(),
    status: r.status,
    attempts: Number(r.attempts || 0),
    sha256: r.sha256 ?? null,
    sizeBytes: r.size_bytes == null ? null : Number(r.size_bytes),
    remotePath: r.remote_path ?? null,
    remoteId: r.remote_id ?? null,
    lastError: r.last_error ?? null,
    sameContentOtherGroup: r.same_content_other_group === true,
    rawMessageData: r.raw_message_data ?? undefined,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}
