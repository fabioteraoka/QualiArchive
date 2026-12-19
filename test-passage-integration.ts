/**
 * Ligação do fluxo de passagem ao servidor/conector — prova LOCAL com rede
 * simulada (fakes de Neon/Drive), sem credencial real e sem documento real.
 *
 * Cobre: modo desligado não altera; PASSAGE_MODE=on sem credencial avisa
 * sem apagar nada; restauração de whitelist/sessão na subida; captura
 * roteada pela fila; falha de upload não apaga o temporário nem some com o
 * item; retry reusa o temporário; reenvio não duplica.
 *
 * Rodar: npm run test:passage
 */
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassageService, md5Hex, saveSessionSnapshot } from './server/passage/passageService';
import {
  PassageRuntime,
  createPassageState,
  setPassageStateOverride,
  PassageLocalDb,
  PassageLocalGroup,
} from './server/passage/runtime';
import {
  PassageGroup,
  PassageQueueItem,
  PassageStateStore,
  PassageStatus,
  PassageFileStore,
  StoredFileInfo,
} from './server/passage/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualiarchive-passage-int-'));
process.env.QUALIARCHIVE_HOME = path.join(root, 'home');
delete process.env.PASSAGE_MODE;

class FakeStateStore implements PassageStateStore {
  groups = new Map<string, PassageGroup>();
  queue = new Map<string, PassageQueueItem>();
  meta = new Map<string, string>();
  async init() {}
  async upsertGroup(g: PassageGroup) { this.groups.set(g.jid, { ...g }); }
  async listGroups() { return [...this.groups.values()]; }
  async registerReceived(item: PassageQueueItem) {
    const existing = this.queue.get(item.messageId);
    if (existing) return { ...existing };
    this.queue.set(item.messageId, { ...item });
    return { ...item };
  }
  async getQueueItem(id: string) {
    const item = this.queue.get(id);
    return item ? { ...item } : undefined;
  }
  async updateQueueItem(id: string, updates: Partial<PassageQueueItem>) {
    const item = this.queue.get(id);
    if (item) this.queue.set(id, { ...item, ...updates });
  }
  async listQueueItems(status?: PassageStatus) {
    return [...this.queue.values()].filter((i) => !status || i.status === status);
  }
  async getMeta(key: string) { return this.meta.get(key); }
  async setMeta(key: string, value: string) { this.meta.set(key, value); }
}

class FakeFileStore implements PassageFileStore {
  files = new Map<string, StoredFileInfo>();
  failUploads = false;
  uploads = 0;
  async putIfAbsent(args: { idempotencyKey: string; remotePath: string; buffer: Buffer; mimeType: string }) {
    const existing = this.files.get(args.idempotencyKey);
    if (existing) return { ...existing, alreadyExisted: true };
    if (this.failUploads) throw new Error('upload simulado falhou');
    this.uploads++;
    const info: StoredFileInfo = {
      remoteId: `fake-${this.files.size + 1}`,
      remotePath: args.remotePath,
      sizeBytes: args.buffer.length,
      md5: md5Hex(args.buffer),
      alreadyExisted: false,
    };
    this.files.set(args.idempotencyKey, info);
    return info;
  }
  async stat(idempotencyKey: string) {
    const found = this.files.get(idempotencyKey);
    return found ? { ...found, alreadyExisted: true } : undefined;
  }
}

class FakeLocalDb implements PassageLocalDb {
  groups: PassageLocalGroup[] = [];
  logs: string[] = [];
  getGroups() { return this.groups.map((g) => ({ ...g })); }
  addGroup(name: string, _description?: string, jid?: string) {
    const existing = this.groups.find((g) => g.jid === jid);
    if (existing) { existing.name = name; existing.status = 'ATIVO'; existing.authorized = true; return existing; }
    const group: PassageLocalGroup = { jid: jid!, name, status: 'ATIVO', authorized: true };
    this.groups.push(group);
    return group;
  }
  updateGroup(jid: string, updates: { name?: string; status?: 'ATIVO' | 'INATIVO' }) {
    const group = this.groups.find((g) => g.jid === jid);
    if (group) {
      if (updates.status) { group.status = updates.status; group.authorized = updates.status === 'ATIVO'; }
      if (updates.name) group.name = updates.name;
    }
    return group;
  }
  addLog(entry: { step: string; message: string; level: any }) { this.logs.push(entry.step); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(label: string, check: () => boolean, timeoutMs = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout esperando: ${label}`);
    await sleep(25);
  }
}

async function main() {
  const sessionKey = crypto.randomBytes(32).toString('base64');
  const fakeDb = new FakeLocalDb();

  // 1) Modo desligado/ausente: estado off, nada é tocado
  assert.strictEqual(createPassageState(fakeDb, {}).mode, 'off');
  assert.strictEqual(createPassageState(fakeDb, { PASSAGE_MODE: 'off' }).mode, 'off');

  // 2) PASSAGE_MODE=on sem credencial: erro claro com NOMES, sem apagar nada
  fakeDb.groups.push({ jid: '111@g.us', name: 'Local', status: 'ATIVO', authorized: true });
  const errState = createPassageState(fakeDb, { PASSAGE_MODE: 'on' });
  assert.strictEqual(errState.mode, 'error');
  if (errState.mode === 'error') {
    for (const name of ['DATABASE_URL', 'GOOGLE_DRIVE_CLIENT_ID', 'GOOGLE_DRIVE_REFRESH_TOKEN', 'QUALIARCHIVE_SESSION_KEY']) {
      assert.ok(errState.missing.includes(name), `faltante deveria listar ${name}`);
    }
    assert.ok(!errState.message.includes('postgres'), 'mensagem não pode vazar valor de credencial');
  }
  const badKey = createPassageState(fakeDb, {
    PASSAGE_MODE: 'on', DATABASE_URL: 'x', GOOGLE_DRIVE_CLIENT_ID: 'x',
    GOOGLE_DRIVE_CLIENT_SECRET: 'x', GOOGLE_DRIVE_REFRESH_TOKEN: 'x',
    QUALIARCHIVE_SESSION_KEY: Buffer.from('curta').toString('base64'),
  });
  assert.strictEqual(badKey.mode, 'error', 'chave de sessão inválida deve ser apontada');
  assert.strictEqual(fakeDb.groups.length, 1, 'whitelist local intacta no erro de configuração');

  // 3) Restauração na subida: whitelist externa vence, local-only sobe,
  //    sessão restaurada do snapshot, pendente visível
  const state = new FakeStateStore();
  const files = new FakeFileStore();
  const tempDir = path.join(root, 'passage-temp');
  await state.upsertGroup({ jid: '222@g.us', name: 'Grupo Externo', status: 'ATIVO', updatedAt: '2026-12-19T00:00:00Z' });
  await state.upsertGroup({ jid: '333@g.us', name: 'Grupo Desligado', status: 'INATIVO', updatedAt: '2026-12-19T00:00:00Z' });
  await state.registerReceived({
    messageId: 'PEND-1', groupJid: '222@g.us', groupName: 'Grupo Externo', senderId: 's',
    senderName: 'Teste', fileName: 'pendente.pdf', mimeType: 'application/pdf',
    receivedAt: '2026-12-19T10:00:00Z', status: 'PENDENTE', attempts: 1,
    rawMessageData: { key: { remoteJid: '222@g.us', id: 'PEND-1' }, message: {} },
    createdAt: '2026-12-19T10:00:00Z', updatedAt: '2026-12-19T10:00:00Z',
  });
  const authBefore = path.join(root, 'auth-before');
  fs.mkdirSync(authBefore, { recursive: true });
  fs.writeFileSync(path.join(authBefore, 'creds.json'), JSON.stringify({ me: { id: 'teste' } }));
  await saveSessionSnapshot(state, authBefore, sessionKey);

  fakeDb.groups.push({ jid: '333@g.us', name: 'Grupo Desligado', status: 'ATIVO', authorized: true });
  const service = new PassageService(state, files, tempDir);
  const runtime = new PassageRuntime(service, sessionKey, fakeDb);
  const authAfter = path.join(root, 'auth-after'); // Render "caiu": pasta nova/vazia
  const summary = await runtime.init(authAfter);
  assert.ok(fakeDb.groups.find((g) => g.jid === '222@g.us' && g.status === 'ATIVO'), 'grupo externo restaurado');
  assert.strictEqual(fakeDb.groups.find((g) => g.jid === '333@g.us')?.status, 'INATIVO', 'INATIVO externo vence local');
  assert.strictEqual(state.groups.get('111@g.us')?.status, 'ATIVO', 'grupo só local empurrado para fora');
  assert.strictEqual(summary.sessionRestored, true);
  assert.ok(fs.readFileSync(path.join(authAfter, 'creds.json'), 'utf8').includes('teste'), 'sessão restaurada');
  assert.strictEqual(summary.pending.length, 1, 'pendente do estado externo visível na subida');
  // init de novo no mesmo processo: mesmo resultado, sem loop nem duplicar
  assert.strictEqual((await runtime.init(authAfter)).pending.length, 1);

  // Exclusão local não ressuscita: sync marca INATIVO fora
  fakeDb.groups = fakeDb.groups.filter((g) => g.jid !== '222@g.us');
  await runtime.syncLocalWhitelist();
  assert.strictEqual(state.groups.get('222@g.us')?.status, 'INATIVO');

  // 4) Captura roteada pela fila real de preservação
  const { db } = await import('./server/db');
  const { preservationQueue } = await import('./server/preservationQueue');
  const groupJid = '120363000000000001@g.us';
  await db.addGroup('Grupo de Teste Passagem', 'teste', groupJid);
  const queueRuntime = new PassageRuntime(service, sessionKey, db as any);
  setPassageStateOverride({ mode: 'on', runtime: queueRuntime });

  const pdf = Buffer.from('%PDF-1.4 arquivo de teste passagem\n%%EOF\n');
  let downloads = 0;
  preservationQueue.setCustomDownloader(async () => { downloads++; return pdf; });
  files.failUploads = true;
  await preservationQueue.enqueue({
    whatsappMessageId: 'MSG-1', groupId: groupJid, groupName: 'Grupo de Teste Passagem',
    senderId: 's1', senderName: 'Teste', fileName: 'doc-teste.pdf',
    mimeType: 'application/pdf', receivedAt: '2026-12-19T12:00:00Z',
    rawMessageData: { key: { remoteJid: groupJid, id: 'MSG-1' }, messageTimestamp: 1766145600, message: { documentMessage: {} } } as any,
  });
  await waitFor('item pendente visível após falha de upload', () => {
    const item = db.getQueueItems().find((q: any) => q.whatsappMessageId === 'MSG-1');
    return item?.status === 'QUEUED' && /passagem/i.test(item.lastError || '');
  });
  assert.strictEqual(state.queue.get('MSG-1')?.status, 'PENDENTE', 'item PENDENTE no estado externo');
  assert.strictEqual(files.uploads, 0);
  const tempFiles = fs.readdirSync(tempDir).filter((f) => f.includes('MSG-1'));
  assert.strictEqual(tempFiles.length, 1, 'temporário preservado após falha de upload');

  // Retry: mídia "expirou" no WhatsApp, mas o temporário preservado basta
  files.failUploads = false;
  preservationQueue.setCustomDownloader(async () => { throw new Error('CDN 404 simulado'); });
  (preservationQueue as any).retryDelays.delete('MSG-1');
  await preservationQueue.processQueue();
  await waitFor('item PRESERVED após retry', () =>
    db.getQueueItems().find((q: any) => q.whatsappMessageId === 'MSG-1')?.status === 'PRESERVED');
  assert.strictEqual(files.uploads, 1, 'um único upload confirmado');
  assert.strictEqual(state.queue.get('MSG-1')?.status, 'ARQUIVADO');
  assert.strictEqual(fs.readdirSync(tempDir).filter((f) => f.includes('MSG-1')).length, 0,
    'temporário apagado só após upload confirmado');

  // 5) Reenvio não duplica: fila local ignora e passagem deduplica sem baixar
  const dup = await preservationQueue.enqueue({
    whatsappMessageId: 'MSG-1', groupId: groupJid, groupName: 'Grupo de Teste Passagem',
    senderId: 's1', senderName: 'Teste', fileName: 'doc-teste.pdf',
    mimeType: 'application/pdf', receivedAt: '2026-12-19T12:00:00Z',
    rawMessageData: { key: { remoteJid: groupJid, id: 'MSG-1' }, messageTimestamp: 1766145600, message: { documentMessage: {} } } as any,
  });
  assert.strictEqual(dup, null, 'reenvio ignorado pela fila');
  const again = await queueRuntime.archive(
    { messageId: 'MSG-1', groupJid, groupName: 'Grupo de Teste Passagem', senderId: 's1',
      senderName: 'Teste', fileName: 'doc-teste.pdf', mimeType: 'application/pdf',
      receivedAt: '2026-12-19T12:00:00Z' },
    async () => { throw new Error('não deveria baixar de novo'); }
  );
  assert.strictEqual(again.status, 'ARQUIVADO');
  assert.strictEqual(again.deduplicated, true);
  assert.strictEqual(files.uploads, 1, 'sem duplicar arquivo no destino');

  // 6) Modo desligado: captura segue o caminho local atual (documento local)
  setPassageStateOverride({ mode: 'off' });
  preservationQueue.setCustomDownloader(async () => pdf);
  await preservationQueue.enqueue({
    whatsappMessageId: 'MSG-LOCAL', groupId: groupJid, groupName: 'Grupo de Teste Passagem',
    senderId: 's1', senderName: 'Teste', fileName: 'local.pdf',
    mimeType: 'application/pdf', receivedAt: '2026-12-19T12:05:00Z',
    rawMessageData: { key: { remoteJid: groupJid, id: 'MSG-LOCAL' }, messageTimestamp: 1766145900, message: { documentMessage: {} } } as any,
  });
  await waitFor('item local PRESERVED', () =>
    db.getQueueItems().find((q: any) => q.whatsappMessageId === 'MSG-LOCAL')?.status === 'PRESERVED');
  assert.ok(db.findDocumentByWhatsAppMessageId('MSG-LOCAL'), 'modo desligado preserva local como hoje');
  assert.strictEqual(state.queue.has('MSG-LOCAL'), false, 'modo desligado não toca o estado externo');

  setPassageStateOverride(null);
  preservationQueue.setCustomDownloader(null);
  console.log('PASS test-passage-integration: off intacto, erro de credencial claro, restauração, captura roteada, falha sem apagar, retry do temporário, dedupe');
  process.exit(0);
}

main().catch((err) => {
  console.error('FAIL test-passage-integration:', err);
  process.exit(1);
});
