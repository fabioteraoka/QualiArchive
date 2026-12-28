/**
 * Redução de tráfego Neon: consultas leves, cache e snapshot por hash.
 * Rodar: npx tsx test-neon-traffic.ts
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NeonStateStore } from './server/passage/neonStateStore';
import { PassageService } from './server/passage/passageService';
import { PassageRuntime } from './server/passage/runtime';
import { withArchivedGroupCounts } from './server/passage/archivedDocuments';

type Query = { sql: string; params: unknown[] };
const queries: Query[] = [];

const queueRow = {
  message_id: 'MSG1',
  group_jid: '120363@g.us',
  group_name: 'Grupo',
  sender_id: '5511',
  sender_name: 'Mecânico',
  file_name: 'OS.pdf',
  mime_type: 'application/pdf',
  received_at: '2026-12-23T10:00:00.000Z',
  status: 'ARQUIVADO',
  attempts: 1,
  sha256: 'a'.repeat(64),
  size_bytes: 123,
  remote_path: 'Grupo/2026/12/23/OS.pdf',
  remote_id: 'drive1',
  last_error: null,
  created_at: '2026-12-23T10:00:01.000Z',
  updated_at: '2026-12-23T10:00:02.000Z',
};

const reportSummaryRow = {
  idempotency_key: 'os:VCP1/26|2026-12-23|CS-TSU',
  message_id: 'TXT1',
  group_jid: '120363@g.us',
  group_name: 'Grupo',
  sender_id: '5511',
  sender_name: 'Mecânico',
  received_at: '2026-12-23T10:00:00.000Z',
  service_order: 'VCP1/26',
  report_date: '2026-12-23',
  registration: 'CS-TSU',
  status: 'PENDENTE_ENVIO',
  issues: [],
  linked_documents: [],
  created_at: '2026-12-23T10:00:01.000Z',
  updated_at: '2026-12-23T10:00:01.000Z',
};

const fetchMock = async (_url: string, init: any) => {
  const body = JSON.parse(init.body);
  const sql = String(body.query);
  queries.push({ sql, params: body.params || [] });
  let rows: any[] = [];
  if (sql.includes('COUNT(*) FILTER')) {
    rows = [{ pendente_envio: 3, revisao: 2 }];
  } else if (sql.includes('GROUP BY group_jid')) {
    rows = [
      { group_jid: '120363@g.us', total: 10 },
      { group_jid: '999@g.us', total: 2 },
    ];
  } else if (sql.includes('UNION ALL')) {
    rows = [{
      message_id: 'MSG-ANCHOR',
      sender_id: '5511',
      received_at: '2026-12-23T11:00:00.000Z',
    }];
  } else if (sql.includes('SELECT 1 AS found')) {
    rows = [{ found: 1 }];
  } else if (sql.includes('INSERT INTO qualiarchive_service_reports')) {
    rows = [reportSummaryRow];
  } else if (sql.includes('FROM qualiarchive_queue')) {
    rows = [queueRow];
  }
  return {
    ok: true,
    status: 200,
    json: async () => ({ rows }),
    text: async () => '',
  } as Response;
};

async function main() {
  const store = new NeonStateStore(
    'postgresql://user:pass@example.neon.tech/db?sslmode=require',
    fetchMock as any
  );

  await store.init();
  assert.equal(queries.filter((q) => q.sql.includes('CREATE INDEX IF NOT EXISTS')).length, 4);

  queries.length = 0;
  const counts = await store.countServiceReports();
  assert.deepEqual(counts, { pendenteEnvio: 3, revisao: 2, total: 5 });
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /COUNT\(\*\) FILTER/);
  assert.doesNotMatch(queries[0].sql, /payload|raw_text/);

  queries.length = 0;
  const archived = await store.listArchivedDocuments(200, 400);
  assert.equal(archived.length, 1);
  assert.deepEqual(queries[0].params, [200, 400]);
  assert.match(queries[0].sql, /LIMIT \$1 OFFSET \$2/);
  assert.match(queries[0].sql, /ORDER BY q\.received_at DESC/);
  assert.match(queries[0].sql, /same_content_other_group/);

  queries.length = 0;
  await store.listArchivedDocuments(200, 0, 'capture');
  assert.match(queries[0].sql, /ORDER BY q\.updated_at DESC/);
  assert.doesNotMatch(queries[0].sql, /raw_message_data|SELECT \*/);

  queries.length = 0;
  const archivedCounts = await store.countArchivedDocuments(['MSG-LOCAL', 'MSG-LOCAL']);
  assert.deepEqual(archivedCounts, {
    total: 12,
    byGroup: { '120363@g.us': 10, '999@g.us': 2 },
  });
  assert.match(queries[0].sql, /COUNT\(\*\)::int/);
  assert.deepEqual(queries[0].params, [JSON.stringify(['MSG-LOCAL'])]);
  assert.doesNotMatch(queries[0].sql, /raw_message_data|file_name/);

  queries.length = 0;
  const anchor = await store.findHistoryAnchor('120363@g.us', 'newest');
  assert.equal(anchor?.id, 'MSG-ANCHOR');
  assert.deepEqual(queries[0].params, ['120363@g.us']);
  assert.match(queries[0].sql, /UNION ALL/);
  assert.match(queries[0].sql, /LIMIT 1/);
  assert.doesNotMatch(queries[0].sql, /raw_message_data|payload|raw_text/);

  queries.length = 0;
  assert.equal(await store.isArchived('MSG1'), true);
  assert.match(queries[0].sql, /SELECT 1 AS found/);
  assert.doesNotMatch(queries[0].sql, /raw_message_data|file_name/);

  queries.length = 0;
  await store.listPendingQueueItems(1000);
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /status IN \('PENDENTE', 'RECEBIDO', 'BAIXANDO'\)/);
  assert.doesNotMatch(queries[0].sql, /raw_message_data|SELECT \*/);

  queries.length = 0;
  await store.registerReceived({
    messageId: 'MSG1',
    groupJid: '120363@g.us',
    groupName: 'Grupo',
    senderId: '5511',
    senderName: 'Mecânico',
    fileName: 'OS.pdf',
    mimeType: 'application/pdf',
    receivedAt: '2026-12-23T10:00:00.000Z',
    status: 'RECEBIDO',
    attempts: 0,
    rawMessageData: { heavy: true },
    createdAt: '2026-12-23T10:00:00.000Z',
    updatedAt: '2026-12-23T10:00:00.000Z',
  });
  assert.doesNotMatch(queries[0].sql, /RETURNING \*/);
  assert.doesNotMatch(queries[0].sql.split('RETURNING')[1], /raw_message_data/);

  queries.length = 0;
  const upserted = await store.upsertServiceReport({
    idempotencyKey: reportSummaryRow.idempotency_key,
    messageId: 'TXT1',
    groupJid: '120363@g.us',
    groupName: 'Grupo',
    senderId: '5511',
    senderName: 'Mecânico',
    receivedAt: '2026-12-23T10:00:00.000Z',
    serviceOrder: 'VCP1/26',
    reportDate: '2026-12-23',
    registration: 'CS-TSU',
    status: 'PENDENTE_ENVIO',
    payload: { heavy: true },
    rawText: 'texto completo',
    issues: [],
    linkedDocuments: [],
    createdAt: '2026-12-23T10:00:00.000Z',
    updatedAt: '2026-12-23T10:00:00.000Z',
  });
  assert.equal(upserted.deduplicated, false);
  assert.doesNotMatch(queries[0].sql, /RETURNING \*/);
  assert.doesNotMatch(queries[0].sql.split('RETURNING')[1], /payload|raw_text/);

  // Service usa caminho otimizado e não lista relatórios/fila inteiros.
  let listReportsCalls = 0;
  let listQueueCalls = 0;
  const optimizedState: any = {
    async getMeta() { return undefined; },
    async setMeta() {},
    async findHistoryAnchor() {
      return { id: 'A1', fromMe: false, timestampSec: 123 };
    },
    async countServiceReports() {
      return { pendenteEnvio: 1, revisao: 1, total: 2 };
    },
    async listServiceReports() { listReportsCalls++; return []; },
    async listQueueItems() { listQueueCalls++; return []; },
  };
  const service = new PassageService(optimizedState, {} as any, os.tmpdir());
  assert.deepEqual(await service.serviceReportCounts(), {
    pendenteEnvio: 1,
    revisao: 1,
    total: 2,
  });
  assert.equal((await service.getHistoryAnchor('g@g.us', 'newest'))?.id, 'A1');
  assert.equal((await service.getHistoryAnchor('g@g.us', 'newest'))?.id, 'A1');
  assert.equal(listReportsCalls, 0);
  assert.equal(listQueueCalls, 0);

  // Contagem por grupo a partir de totais SQL, sem duplicar local.
  const groups = withArchivedGroupCounts(
    [{
      id: 'GRP1',
      jid: '120363@g.us',
      name: 'Grupo',
      status: 'ATIVO',
      authorized: true,
      capturedCount: 0,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    } as any],
    [{
      groupId: '120363@g.us',
      whatsappMessageId: 'MSG-LOCAL',
    } as any],
    { '120363@g.us': 10 }
  );
  assert.equal(groups[0].capturedCount, 11);

  // Cache de arquivados/contagens e invalidação ao arquivar.
  let archivedListCalls = 0;
  let archivedCountCalls = 0;
  let saveSessionCalls = 0;
  const fakeService: any = {
    async listArchivedDocuments() {
      archivedListCalls++;
      return [{ messageId: `MSG${archivedListCalls}` }];
    },
    async countArchivedDocuments() {
      archivedCountCalls++;
      return { total: archivedCountCalls, byGroup: {} };
    },
    async processMedia(media: any) {
      return {
        messageId: media.messageId,
        status: 'ARQUIVADO',
        deduplicated: false,
      };
    },
    async saveSession() { saveSessionCalls++; },
    async clearSession() {},
  };
  const runtime = new PassageRuntime(fakeService, 'key', {
    getGroups: () => [],
    addGroup: () => {},
    updateGroup: () => {},
  });
  await runtime.archivedDocuments();
  await runtime.archivedDocuments();
  await runtime.archivedCounts([]);
  await runtime.archivedCounts([]);
  assert.equal(archivedListCalls, 1);
  assert.equal(archivedCountCalls, 1);
  await runtime.archive({ messageId: 'NEW' } as any, async () => Buffer.from('x'));
  await runtime.archivedDocuments();
  await runtime.archivedCounts([]);
  assert.equal(archivedListCalls, 2);
  assert.equal(archivedCountCalls, 2);

  // Snapshot: mesmo conteúdo não grava de novo; conteúdo novo grava.
  const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qualiarchive-session-'));
  try {
    fs.writeFileSync(path.join(authDir, 'creds.json'), '{"a":1}');
    runtime.scheduleSessionSnapshot(authDir);
    await runtime.flushSessionSnapshot();
    runtime.scheduleSessionSnapshot(authDir);
    await runtime.flushSessionSnapshot();
    assert.equal(saveSessionCalls, 1);
    fs.writeFileSync(path.join(authDir, 'creds.json'), '{"a":2}');
    runtime.scheduleSessionSnapshot(authDir);
    await runtime.flushSessionSnapshot();
    assert.equal(saveSessionCalls, 2);
  } finally {
    fs.rmSync(authDir, { recursive: true, force: true });
  }

  console.log('test-neon-traffic: OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
