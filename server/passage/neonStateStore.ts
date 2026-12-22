import {
  PassageGroup,
  PassageQueueItem,
  PassageStateStore,
  PassageStatus,
  ServiceReportRecord,
  ServiceReportStore,
} from './types';

type FetchFn = typeof fetch;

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
       RETURNING *`,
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
      'SELECT * FROM qualiarchive_queue WHERE message_id = $1',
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

  async listQueueItems(status?: PassageStatus): Promise<PassageQueueItem[]> {
    // ARQUIVADO alimenta a aba de capturados (consulta frequente): sem o
    // raw_message_data (JSON pesado, só serve para rebaixar pendente).
    if (status === 'ARQUIVADO') {
      const rows = await this.query<any>(
        `SELECT message_id, group_jid, group_name, sender_id, sender_name,
                file_name, mime_type, received_at, status, attempts, sha256,
                size_bytes, remote_path, remote_id, last_error,
                created_at, updated_at
           FROM qualiarchive_queue
          WHERE status = 'ARQUIVADO'
          ORDER BY received_at DESC`
      );
      return rows.map(rowToItem);
    }
    const rows = status
      ? await this.query<any>(
          'SELECT * FROM qualiarchive_queue WHERE status = $1 ORDER BY received_at',
          [status]
        )
      : await this.query<any>('SELECT * FROM qualiarchive_queue ORDER BY received_at');
    return rows.map(rowToItem);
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
       RETURNING *`,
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
      'SELECT * FROM qualiarchive_service_reports WHERE idempotency_key = $1',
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
          'SELECT * FROM qualiarchive_service_reports WHERE status = $1 ORDER BY received_at',
          [status]
        )
      : await this.query<any>(
          'SELECT * FROM qualiarchive_service_reports ORDER BY received_at'
        );
    return rows.map(rowToServiceReport);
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
        ORDER BY received_at`,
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
    payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
    rawText: r.raw_text,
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
    rawMessageData: r.raw_message_data ?? undefined,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}
