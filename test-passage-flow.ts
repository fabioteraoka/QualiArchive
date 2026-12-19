/**
 * Prova mínima LOCAL do fluxo de passagem (Render só de passagem +
 * estado externo + arquivo definitivo). Sem conta nova, sem rede real,
 * sem documento real: grupo e arquivos são de teste.
 *
 * Simula: marcar grupo, arquivar PDF e foto, "cair" (apagar temporário e
 * sessão local), voltar restaurando whitelist/sessão do estado externo,
 * reenviar o mesmo arquivo sem duplicar e falhar upload sem perder o item.
 *
 * Rodar: npx tsx test-passage-flow.ts
 */
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  PassageService,
  restoreSessionSnapshot,
  saveSessionSnapshot,
  sha256Hex,
  md5Hex,
} from './server/passage/passageService';
import { NeonStateStore } from './server/passage/neonStateStore';
import { DriveFileStore } from './server/passage/driveFileStore';
import {
  PassageGroup,
  PassageQueueItem,
  PassageStateStore,
  PassageStatus,
  PassageFileStore,
  StoredFileInfo,
} from './server/passage/types';

// --- Fakes que representam o que fica FORA do Render -----------------------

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
  files = new Map<string, { info: StoredFileInfo; buffer: Buffer }>();
  failNextUpload = false;
  uploads = 0;
  async putIfAbsent(args: {
    idempotencyKey: string; remotePath: string; buffer: Buffer; mimeType: string;
  }): Promise<StoredFileInfo> {
    const existing = this.files.get(args.idempotencyKey);
    if (existing) return { ...existing.info, alreadyExisted: true };
    if (this.failNextUpload) {
      this.failNextUpload = false;
      throw new Error('upload simulado falhou');
    }
    this.uploads++;
    const info: StoredFileInfo = {
      remoteId: `fake-${this.files.size + 1}`,
      remotePath: args.remotePath,
      sizeBytes: args.buffer.length,
      md5: md5Hex(args.buffer),
      alreadyExisted: false,
    };
    this.files.set(args.idempotencyKey, { info, buffer: Buffer.from(args.buffer) });
    return info;
  }
  async stat(idempotencyKey: string) {
    const found = this.files.get(idempotencyKey);
    return found ? { ...found.info, alreadyExisted: true } : undefined;
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualiarchive-passage-'));
  const tempDir = path.join(root, 'render-temp');
  const authDir = path.join(root, 'baileys_auth');
  const sessionKey = crypto.randomBytes(32).toString('base64');

  const state = new FakeStateStore();   // = Neon (fora do Render)
  const files = new FakeFileStore();    // = Drive (fora do Render)

  // 1) Grupo de teste marcado + sessão salva fora do Render
  let service = new PassageService(state, files, tempDir);
  await service.init();
  await service.markGroup({
    jid: '120363000000000000@g.us',
    name: 'Grupo de Teste QualiArchive',
    status: 'ATIVO',
    updatedAt: new Date().toISOString(),
  });
  fs.mkdirSync(authDir, { recursive: true });
  fs.writeFileSync(path.join(authDir, 'creds.json'), JSON.stringify({ me: 'teste' }));
  fs.writeFileSync(path.join(authDir, 'session-1.json'), JSON.stringify({ k: 1 }));
  await saveSessionSnapshot(state, authDir, sessionKey);
  assert.ok(![...state.meta.values()].join('').includes('teste'), 'snapshot não pode guardar sessão em claro');

  // 2) Um PDF e uma foto de teste
  const pdf = Buffer.from('%PDF-1.4 arquivo de teste QualiArchive\n%%EOF\n');
  const photo = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from('foto-de-teste'),
    Buffer.from([0xff, 0xd9]),
  ]);
  const base = {
    groupJid: '120363000000000000@g.us',
    groupName: 'Grupo de Teste QualiArchive',
    senderId: '5511999999999@s.whatsapp.net',
    senderName: 'Teste',
    receivedAt: '2026-12-19T17:10:00.000Z',
  };
  const pdfResult = await service.processMedia(
    { ...base, messageId: 'MSG-PDF-1', fileName: 'teste.pdf', mimeType: 'application/pdf' },
    async () => pdf
  );
  const photoResult = await service.processMedia(
    { ...base, messageId: 'MSG-FOTO-1', fileName: 'teste.jpg', mimeType: 'image/jpeg' },
    async () => photo
  );
  assert.strictEqual(pdfResult.status, 'ARQUIVADO');
  assert.strictEqual(photoResult.status, 'ARQUIVADO');
  assert.strictEqual(pdfResult.sha256, sha256Hex(pdf));
  assert.match(pdfResult.remotePath || '', /^Grupo de Teste QualiArchive\/2026\/12\/19\/teste\.pdf$/);
  assert.strictEqual(fs.readdirSync(tempDir).length, 0, 'temporário apaga só depois de confirmar');

  // 3) "Caiu": Render perde temporário e sessão local; estado externo fica
  fs.rmSync(tempDir, { recursive: true, force: true });
  fs.rmSync(authDir, { recursive: true, force: true });

  // 4) Voltou: nova instância, whitelist e sessão restauradas de fora
  service = new PassageService(state, files, tempDir);
  await service.init();
  const groups = await service.authorizedGroups();
  assert.strictEqual(groups.length, 1, 'grupo continua marcado após restart');
  assert.strictEqual(groups[0].name, 'Grupo de Teste QualiArchive');
  assert.strictEqual(await restoreSessionSnapshot(state, authDir, sessionKey), true);
  assert.strictEqual(
    JSON.parse(fs.readFileSync(path.join(authDir, 'creds.json'), 'utf8')).me,
    'teste',
    'sessão restaurada (QR só se o WhatsApp revogar)'
  );
  assert.strictEqual(files.files.size, 2, 'arquivos continuam no destino definitivo');
  for (const [, stored] of files.files) {
    assert.strictEqual(stored.info.sizeBytes, stored.buffer.length);
    assert.strictEqual(stored.info.md5, md5Hex(stored.buffer));
  }

  // 5) Reenvio do mesmo arquivo não duplica; arquivo novo arquiva
  const again = await service.processMedia(
    { ...base, messageId: 'MSG-PDF-1', fileName: 'teste.pdf', mimeType: 'application/pdf' },
    async () => pdf
  );
  assert.strictEqual(again.deduplicated, true);
  assert.strictEqual(files.files.size, 2, 'reenvio não duplica');
  const second = await service.processMedia(
    { ...base, messageId: 'MSG-PDF-2', fileName: 'teste2.pdf', mimeType: 'application/pdf' },
    async () => Buffer.from('%PDF-1.4 segundo arquivo\n%%EOF\n')
  );
  assert.strictEqual(second.status, 'ARQUIVADO');
  assert.strictEqual(files.files.size, 3);

  // 6) Falha de upload: item PENDENTE visível, temporário preservado, retry resolve
  files.failNextUpload = true;
  const failed = await service.processMedia(
    { ...base, messageId: 'MSG-PDF-3', fileName: 'teste3.pdf', mimeType: 'application/pdf' },
    async () => Buffer.from('%PDF-1.4 terceiro arquivo\n%%EOF\n')
  );
  assert.strictEqual(failed.status, 'PENDENTE');
  assert.ok(fs.readdirSync(tempDir).length >= 1, 'única cópia não é apagada antes da confirmação');
  assert.strictEqual((await service.pendingItems()).length, 1);
  const retried = await service.processMedia(
    { ...base, messageId: 'MSG-PDF-3', fileName: 'teste3.pdf', mimeType: 'application/pdf' },
    async () => Buffer.from('%PDF-1.4 terceiro arquivo\n%%EOF\n')
  );
  assert.strictEqual(retried.status, 'ARQUIVADO');
  assert.strictEqual((await service.pendingItems()).length, 0);

  // 7) Chave de sessão errada não restaura nada
  await assert.rejects(
    restoreSessionSnapshot(state, path.join(root, 'auth-errada'), crypto.randomBytes(32).toString('base64'))
  );

  // 8) Adaptadores reais com fetch simulado (sem rede, sem conta)
  await testNeonAdapter();
  await testDriveAdapter();

  fs.rmSync(root, { recursive: true, force: true });
  console.log('PASS test-passage-flow: grupo, PDF, foto, restart, dedupe, falha+retry, sessão criptografada, Neon/Drive simulados');
}

async function testNeonAdapter() {
  const calls: Array<{ url: string; body: any; headers: any }> = [];
  const fakeFetch = async (url: any, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body, headers: init.headers });
    const rows = body.query.includes('INSERT INTO qualiarchive_queue')
      ? [{
          message_id: 'M1', group_jid: 'g@g.us', group_name: 'G', sender_id: '',
          sender_name: '', file_name: 'a.pdf', mime_type: 'application/pdf',
          received_at: '2026-12-19T17:10:00.000Z', status: 'RECEBIDO', attempts: 0,
          sha256: null, size_bytes: null, remote_path: null, remote_id: null,
          last_error: null, raw_message_data: null,
          created_at: '2026-12-19T17:10:00.000Z', updated_at: '2026-12-19T17:10:00.000Z',
        }]
      : [];
    return { ok: true, status: 200, json: async () => ({ rows }), text: async () => '' } as any;
  };
  const neon = new NeonStateStore(
    'postgresql://user:pass@ep-teste.aws.neon.tech/db?sslmode=require',
    fakeFetch as any
  );
  await neon.init();
  const item = await neon.registerReceived({
    messageId: 'M1', groupJid: 'g@g.us', groupName: 'G', senderId: '', senderName: '',
    fileName: 'a.pdf', mimeType: 'application/pdf',
    receivedAt: '2026-12-19T17:10:00.000Z', status: 'RECEBIDO', attempts: 0,
    createdAt: '', updatedAt: '',
  });
  assert.strictEqual(item.status, 'RECEBIDO');
  assert.ok(calls.every((c) => c.url === 'https://ep-teste.aws.neon.tech/sql'));
  assert.ok(calls.some((c) => c.body.query.includes('ON CONFLICT (message_id) DO NOTHING')));
  assert.ok(calls.every((c) => c.headers['Neon-Connection-String']));
}

async function testDriveAdapter() {
  const buffer = Buffer.from('%PDF-1.4 drive simulado\n%%EOF\n');
  let uploaded = false;
  const fakeFetch = async (url: any, init: any = {}) => {
    const u = String(url);
    const json = (obj: any) => ({ ok: true, status: 200, json: async () => obj, text: async () => '' } as any);
    if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'tok', expires_in: 3600 });
    if (u.includes('appProperties')) {
      return json({ files: uploaded
        ? [{ id: 'drive-1', name: 'a.pdf', size: String(buffer.length), md5Checksum: md5Hex(buffer) }]
        : [] });
    }
    if (u.includes('upload/drive/v3/files')) {
      uploaded = true;
      assert.ok(String(init.headers['Content-Type']).includes('multipart/related'));
      return json({ id: 'drive-1', name: 'a.pdf', size: String(buffer.length), md5Checksum: md5Hex(buffer) });
    }
    if (init.method === 'POST') return json({ id: `folder-${Math.random()}` });
    return json({ files: [] });
  };
  const drive = new DriveFileStore(
    { clientId: 'id', clientSecret: 'secret', refreshToken: 'refresh' },
    fakeFetch as any
  );
  const first = await drive.putIfAbsent({
    idempotencyKey: 'M1:abc', remotePath: 'Grupo/2026/12/19/a.pdf',
    buffer, mimeType: 'application/pdf',
  });
  assert.strictEqual(first.alreadyExisted, false);
  assert.strictEqual(first.md5, md5Hex(buffer));
  const second = await drive.putIfAbsent({
    idempotencyKey: 'M1:abc', remotePath: 'Grupo/2026/12/19/a.pdf',
    buffer, mimeType: 'application/pdf',
  });
  assert.strictEqual(second.alreadyExisted, true, 'Drive: mesma chave não sobe de novo');
}

main().catch((err) => {
  console.error('FAIL test-passage-flow:', err);
  process.exit(1);
});
