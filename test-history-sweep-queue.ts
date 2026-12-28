import assert from 'node:assert';
import { planHistorySweep, applyHistoryRequestResult } from './server/historySweep';
import { NeonStateStore } from './server/passage/neonStateStore';
import {
  summarizePreservationQueue,
  pickNextQueuedItem,
  MAX_CONCURRENT_DOWNLOADS,
} from './server/preservationQueue';

const g = (n: string) => ({ jid: `${n}@g.us`, name: n });

// 1. Grupo paginando não é reiniciado nem re-pedido; os demais pedem página
{
  const pages = new Map([['a@g.us', 7], ['b@g.us', 20]]);
  const plan = planHistorySweep([g('a'), g('b'), g('c')], pages);
  assert.deepStrictEqual(plan.inFlight.map((x) => x.jid), ['a@g.us', 'b@g.us']);
  assert.deepStrictEqual(plan.toRequest.map((x) => x.jid), ['c@g.us']);
  // progresso intacto após planejar
  assert.strictEqual(pages.get('a@g.us'), 7);
}

// 2. fullHistory explícito reinicia todos (manual continua possível)
{
  const pages = new Map([['a@g.us', 7]]);
  const plan = planHistorySweep([g('a'), g('b')], pages, { fullHistory: true });
  assert.deepStrictEqual(plan.toRequest.map((x) => x.jid), ['a@g.us', 'b@g.us']);
  assert.strictEqual(plan.inFlight.length, 0);
}

// 3. Retry mirado: onlyJids só tenta os sem âncora, ignora o resto
{
  const pages = new Map([['a@g.us', 3]]);
  const plan = planHistorySweep([g('a'), g('b'), g('c')], pages, {
    onlyJids: ['b@g.us', 'c@g.us'],
  });
  assert.deepStrictEqual(plan.toRequest.map((x) => x.jid), ['b@g.us', 'c@g.us']);
  assert.strictEqual(plan.inFlight.length, 0);
  assert.strictEqual(pages.get('a@g.us'), 3);
}

// 4. Sem âncora não infla pagesLeft; pedido aceito entra com o teto
{
  const pages = new Map<string, number>([['x@g.us', 20]]);
  applyHistoryRequestResult(pages, 'x@g.us', false, 20);
  assert.strictEqual(pages.has('x@g.us'), false);
  applyHistoryRequestResult(pages, 'y@g.us', true, 20);
  assert.strictEqual(pages.get('y@g.us'), 20);
}

// 5. JID que não é grupo fica fora do plano
{
  const plan = planHistorySweep([{ jid: '1@s.whatsapp.net', name: 'dm' }], new Map());
  assert.strictEqual(plan.toRequest.length + plan.inFlight.length, 0);
}

// 6. Resumo da fila para a health + último arquivamento
{
  const item = (status: string, over: any = {}) => ({
    whatsappMessageId: Math.random().toString(36),
    status,
    receivedAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
    lastError: null,
    ...over,
  }) as any;
  const summary = summarizePreservationQueue(
    [
      item('QUEUED'),
      item('QUEUED', { lastError: 'retry' }),
      item('DOWNLOADING'),
      item('PRESERVED', { updatedAt: '2026-12-28T11:00:00.000Z' }),
      item('PRESERVED', { updatedAt: '2026-12-28T12:30:00.000Z' }),
      item('FAILED'),
    ],
    1
  );
  assert.deepStrictEqual(summary, {
    total: 6,
    queued: 2,
    downloading: 1,
    preserved: 2,
    failed: 1,
    pendingRetry: 1,
    activeDownloads: 1,
    lastArchivedAt: '2026-12-28T12:30:00.000Z',
  });
  assert.strictEqual(summarizePreservationQueue([]).lastArchivedAt, null);
}

// 7. Fila prioriza mídia mais recente; ativo/retry fora da vez
{
  const item = (id: string, receivedAt: string) =>
    ({ whatsappMessageId: id, receivedAt, status: 'QUEUED' }) as any;
  const queued = [
    item('old', '2026-12-20T10:00:00.000Z'),
    item('new', '2026-12-28T10:00:00.000Z'),
    item('mid', '2026-12-25T10:00:00.000Z'),
  ];
  assert.strictEqual(pickNextQueuedItem(queued, new Set(), new Set())?.whatsappMessageId, 'new');
  assert.strictEqual(
    pickNextQueuedItem(queued, new Set(['new']), new Set(['mid']))?.whatsappMessageId,
    'old'
  );
  assert.strictEqual(pickNextQueuedItem([], new Set(), new Set()), undefined);
}

// 8. Concorrência segue 1 por padrão (0,5 GB; teto env = 2)
assert.strictEqual(MAX_CONCURRENT_DOWNLOADS, 1);

// 9. Fila da passagem agregada em SQL (health não baixa itens nem raw)
{
  const queries: string[] = [];
  const fetchMock = async (_url: string, init: any) => {
    queries.push(JSON.parse(init.body).query);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        rows: [{
          total: 1327, queued: 1300, downloading: 0, preserved: 26,
          failed: 0, pending_retry: 133,
          last_archived_at: '2026-12-28T15:00:00.000Z',
        }],
      }),
      text: async () => '',
    } as Response;
  };
  const store = new NeonStateStore(
    'postgresql://user:pass@example.neon.tech/db?sslmode=require',
    fetchMock as any
  );
  const counts = await store.queueCounts();
  assert.deepStrictEqual(counts, {
    total: 1327, queued: 1300, downloading: 0, preserved: 26,
    failed: 0, pendingRetry: 133,
    lastArchivedAt: '2026-12-28T15:00:00.000Z',
  });
  assert.strictEqual(queries.length, 1);
  assert.ok(!/raw_message_data|file_name/.test(queries[0]));
}

console.log('test-history-sweep-queue OK');
