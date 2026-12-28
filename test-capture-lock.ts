import assert from 'node:assert';
import {
  CaptureLock,
  NeonCaptureLock,
  resolveCaptureOwner,
  resolveRecentCaptureHours,
  runCaptureWindow,
} from './server/captureLock';

// Dono/janela recente por env, com padrão seguro
assert.strictEqual(resolveCaptureOwner({} as any), 'render');
assert.strictEqual(resolveCaptureOwner({ QUALIARCHIVE_CAPTURE_OWNER: ' Railway ' } as any), 'railway');
assert.strictEqual(resolveRecentCaptureHours({} as any), 2);
assert.strictEqual(resolveRecentCaptureHours({ QUALIARCHIVE_CAPTURE_RECENT_HOURS: '0' } as any), 0);
assert.strictEqual(resolveRecentCaptureHours({ QUALIARCHIVE_CAPTURE_RECENT_HOURS: '99' } as any), 24);

// SQL da trava: aquisição atômica com expiração de 45 min e dono
const queries: { sql: string; params: unknown[] }[] = [];
const fakeQuery = async (sql: string, params: unknown[] = []) => {
  queries.push({ sql, params });
  if (sql.includes('UPDATE capture_lock') && sql.includes('RETURNING')) return [{ owner: params[0] }];
  if (sql.includes('INSERT INTO capture_window')) {
    return [{ id: 7, owner: params[0], started_at: '2026-12-28T12:00:00.000Z' }];
  }
  if (sql.includes('FROM capture_window')) {
    return [{ owner: 'render', finished_at: '2026-12-28T11:00:00.000Z', result: 'started' }];
  }
  return [];
};
const store = new NeonCaptureLock('', fetch, fakeQuery as any);
assert.strictEqual(await store.acquire('railway'), true);
const acquireSql = queries.find((q) => q.sql.includes('UPDATE capture_lock'))!;
assert.ok(acquireSql.sql.includes('owner IS NULL OR expires_at < now() OR owner = $1'));
assert.deepStrictEqual(acquireSql.params, ['railway', '45']);
const win = await store.startWindow('railway');
assert.strictEqual(win.id, 7);
await store.finishWindow(7, 'started', { '1@g.us': { historyRequested: true } });
const finishSql = queries.find((q) => q.sql.includes('UPDATE capture_window'))!;
assert.ok(finishSql.sql.includes('finished_at = now()'));
assert.strictEqual((await store.lastFinishedWindow())?.owner, 'render');
assert.ok(queries.some((q) => q.sql.includes('CREATE TABLE IF NOT EXISTS capture_lock')));
assert.ok(queries.some((q) => q.sql.includes('CREATE TABLE IF NOT EXISTS capture_window')));

// Fake de trava para a orquestração da janela
function fakeLock(over: Partial<CaptureLock> = {}) {
  const state = { released: 0, finished: [] as [number, string][], nextId: 1 };
  const lock: CaptureLock = {
    init: async () => {},
    acquire: async () => true,
    renew: async () => true,
    release: async () => { state.released++; },
    startWindow: async (owner) => ({ id: state.nextId++, owner, startedAt: new Date().toISOString() }),
    finishWindow: async (id, result) => { state.finished.push([id, result]); },
    lastFinishedWindow: async () => null,
    ...over,
  };
  return { lock, state };
}

// 1. Trava com outro motor: não conecta, registra skip
{
  const { lock, state } = fakeLock({ acquire: async () => false });
  let captured = 0;
  const out = await runCaptureWindow('railway', {
    lock,
    capture: async () => { captured++; return { connected: true }; },
  });
  assert.strictEqual(out.skipped, 'lock-held');
  assert.strictEqual(out.started, false);
  assert.strictEqual(captured, 0);
  assert.deepStrictEqual(state.finished.map((f) => f[1]), ['skipped-lock-held']);
}

// 2. Captura recente de outro dono: não conecta e libera a trava
{
  const { lock, state } = fakeLock({
    lastFinishedWindow: async () => ({
      owner: 'render',
      finishedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      result: 'started',
    }),
  });
  let captured = 0;
  const out = await runCaptureWindow('railway', {
    lock,
    releaseLockAfter: false,
    capture: async () => { captured++; return { connected: true }; },
  });
  assert.strictEqual(out.skipped, 'recent-other-owner');
  assert.strictEqual(captured, 0);
  assert.strictEqual(state.released, 1);
}

// 3. fullHistory ignora captura recente, mas nunca a trava
{
  const { lock } = fakeLock({
    lastFinishedWindow: async () => ({
      owner: 'render',
      finishedAt: new Date().toISOString(),
      result: 'started',
    }),
  });
  const out = await runCaptureWindow('railway', {
    lock,
    fullHistory: true,
    capture: async () => ({ connected: true, groupsCount: 16, groups: { '1@g.us': {} } }),
  });
  assert.strictEqual(out.started, true);
  assert.strictEqual(out.groupsCount, 16);
}

// 4. Sucesso registra janela com contagens por grupo
{
  const { lock, state } = fakeLock();
  const out = await runCaptureWindow('render', {
    lock,
    capture: async () => ({
      connected: true,
      groups: { '1@g.us': { name: 'A', historyRequested: true } },
      groupsCount: 16,
      historyRequestsSent: 11,
    }),
  });
  assert.strictEqual(out.connected, true);
  assert.strictEqual(out.historyRequestsSent, 11);
  assert.deepStrictEqual(state.finished.map((f) => f[1]), ['started']);
  assert.strictEqual(state.released, 1); // padrão libera ao fim
}

// 5. Neon inacessível ao pegar a trava: falha fechada, sem conectar
{
  const { lock } = fakeLock({
    acquire: async () => { throw new Error('neon down'); },
  });
  let captured = 0;
  const out = await runCaptureWindow('railway', {
    lock,
    capture: async () => { captured++; return { connected: true }; },
  });
  assert.strictEqual(out.skipped, 'lock-unavailable');
  assert.strictEqual(captured, 0);
}

// 6. Erro na captura registra e libera (sem keepLockOnError)
{
  const { lock, state } = fakeLock();
  await assert.rejects(
    runCaptureWindow('render', {
      lock,
      capture: async () => { throw new Error('boom'); },
    }),
    /boom/
  );
  assert.deepStrictEqual(state.finished.map((f) => f[1]), ['error']);
  assert.strictEqual(state.released, 1);
}

// 7. Sem trava (fluxo local): captura direto, como antes
{
  const out = await runCaptureWindow('render', {
    lock: null,
    capture: async () => ({ connected: false }),
  });
  assert.deepStrictEqual(
    { started: out.started, connected: out.connected },
    { started: true, connected: false }
  );
}

console.log('test-capture-lock OK');
