import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { boundedEnvInt, memorySnapshot, setBounded } from './server/memoryLimits';
import { DriveFileStore } from './server/passage/driveFileStore';
import { PassageService, hashFile } from './server/passage/passageService';
import { MAX_CONCURRENT_DOWNLOADS } from './server/preservationQueue';

async function main() {
  assert.equal(boundedEnvInt('X', 1, 1, 2, {}), 1);
  assert.equal(boundedEnvInt('X', 1, 1, 2, { X: '99' }), 2);
  assert.equal(MAX_CONCURRENT_DOWNLOADS, 1);

  const map = new Map<string, number>();
  for (let i = 0; i < 10; i++) setBounded(map, `k${i}`, i, 4);
  assert.equal(map.size, 4);
  assert.deepEqual([...map.keys()], ['k6', 'k7', 'k8', 'k9']);

  const snap = memorySnapshot({
    rss: 512 * 1024 * 1024,
    heapUsed: 100 * 1024 * 1024,
    heapTotal: 150 * 1024 * 1024,
    external: 10 * 1024 * 1024,
    arrayBuffers: 5 * 1024 * 1024,
  } as NodeJS.MemoryUsage);
  assert.equal(snap.rssMb, 512);
  assert.equal(snap.heapUsedMb, 100);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qualiarchive-memory-'));
  const filePath = path.join(dir, 'media.bin');
  const payload = Buffer.alloc(1024 * 1024, 7);
  fs.writeFileSync(filePath, payload);
  const hashed = await hashFile(filePath);
  assert.equal(hashed.sizeBytes, payload.length);
  assert.equal(hashed.sha256.length, 64);
  assert.equal(hashed.md5.length, 32);

  // Drive resumível: corpo do PUT é stream de arquivo, não Buffer inteiro.
  const calls: any[] = [];
  const fetchMock = async (url: string, init: any = {}) => {
    calls.push({ url, init });
    if (url.includes('oauth2.googleapis.com')) {
      return { ok: true, json: async () => ({ access_token: 'x', expires_in: 3600 }) };
    }
    if (url.includes('appProperties')) {
      return { ok: true, json: async () => ({ files: [] }) };
    }
    if (url.includes('drive/v3/files?q=')) {
      return { ok: true, json: async () => ({ files: [{ id: 'folder1' }] }) };
    }
    if (url.includes('uploadType=resumable')) {
      return {
        ok: true,
        headers: { get: (name: string) => name.toLowerCase() === 'location' ? 'https://upload.example/session' : null },
        json: async () => ({}),
      };
    }
    if (url === 'https://upload.example/session') {
      assert.equal(Buffer.isBuffer(init.body), false, 'upload não deve ser Buffer');
      assert.equal(init.duplex, 'half');
      let received = 0;
      for await (const chunk of init.body) received += chunk.length;
      assert.equal(received, payload.length);
      return {
        ok: true,
        json: async () => ({ id: 'file1', name: 'media.bin', size: String(payload.length), md5Checksum: hashed.md5 }),
      };
    }
    throw new Error(`fetch inesperado ${url}`);
  };
  const drive = new DriveFileStore(
    { clientId: 'id', clientSecret: 'secret', refreshToken: 'refresh', rootFolderName: 'QualiArchive' },
    fetchMock as any
  );
  const stored = await drive.putFileIfAbsent({
    idempotencyKey: 'msg:sha',
    remotePath: 'grupo/2026/12/23/media.bin',
    filePath,
    sizeBytes: payload.length,
    mimeType: 'application/octet-stream',
  });
  assert.equal(stored.remoteId, 'file1');
  assert.ok(calls.some((c) => String(c.url).includes('uploadType=resumable')));

  // PassageService em stream: download escreve arquivo; store recebe filePath.
  let putFileArgs: any = null;
  const state: any = {
    async init() {},
    async registerReceived(item: any) { return item; },
    async updateQueueItem() {},
    async listGroups() { return []; },
    async getMeta() { return undefined; },
    async setMeta() {},
  };
  const files: any = {
    async stat() { return undefined; },
    async putIfAbsent() { throw new Error('não deveria usar Buffer'); },
    async putFileIfAbsent(args: any) {
      putFileArgs = args;
      const h = await hashFile(args.filePath);
      return { remoteId: 'remote1', remotePath: args.remotePath, sizeBytes: h.sizeBytes, md5: h.md5, alreadyExisted: false };
    },
  };
  const service = new PassageService(state, files, path.join(dir, 'temp'));
  const result = await service.processMediaToFile(
    {
      messageId: 'MSG1', groupJid: '1@g.us', groupName: 'Grupo', senderId: 's',
      senderName: 'Sender', fileName: 'media.bin', mimeType: 'application/octet-stream',
      receivedAt: '2026-12-23T12:00:00.000Z',
    },
    async (tempPath) => { fs.writeFileSync(tempPath, payload); }
  );
  assert.equal(result.status, 'ARQUIVADO');
  assert.equal(putFileArgs.sizeBytes, payload.length);
  assert.equal(fs.existsSync(putFileArgs.filePath), false, 'temporário apagado só após confirmação');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('test-memory-limits: OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
