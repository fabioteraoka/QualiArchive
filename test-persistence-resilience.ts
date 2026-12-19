import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualiarchive-home-'));
const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'qualiarchive-elsewhere-'));
process.env.QUALIARCHIVE_HOME = root;
delete process.env.LOCAL_ARCHIVE_PATH;
delete process.env.DATABASE_PATH;
delete process.env.BAILEYS_AUTH_PATH;
delete process.env.EXPORTS_PATH;
delete process.env.BACKUPS_PATH;
// Iniciar de outra pasta não pode mudar banco, sessão nem arquivos.
process.chdir(elsewhere);

const { CONFIG, validateWritableDataPaths } = await import('./server/config');
assert.strictEqual(CONFIG.resolvedDataRoot, root);
for (const p of [CONFIG.resolvedArchivePath, CONFIG.resolvedDatabasePath, CONFIG.resolvedBaileysAuthPath, CONFIG.resolvedExportsPath, CONFIG.resolvedBackupsPath]) {
  assert.ok(path.isAbsolute(p) && p.startsWith(root), `caminho fora da raiz: ${p}`);
}
validateWritableDataPaths();

const { SqliteDatabaseAdapter } = await import('./server/adapters/SqliteDatabaseAdapter');
const db1 = new SqliteDatabaseAdapter();
const group = db1.addGroup('Grupo TESTE persistencia', 'não pode sumir na reconexão', '120363123456789@g.us');
assert.ok(group.authorized);

const backup = db1.createBackupAndWhitelistExport('test');
assert.ok(fs.existsSync(backup.databaseBackupPath) && backup.sizeBytes > 0);
assert.ok(fs.existsSync(backup.whitelistExportPath));
assert.ok(fs.existsSync(path.join(CONFIG.resolvedBackupsPath, 'whitelist-latest.json')));
const whitelist = JSON.parse(fs.readFileSync(backup.whitelistExportPath, 'utf8'));
assert.strictEqual(whitelist.authorizedGroups, 1);

// "Reinício" de outra pasta: nova instância sobre a mesma raiz mantém o grupo.
process.chdir(os.tmpdir());
const db2 = new SqliteDatabaseAdapter();
assert.ok(db2.getGroupByJid('120363123456789@g.us')?.authorized, 'grupo autorizado sumiu após reinício');

const { LocalStorageAdapter } = await import('./server/adapters/LocalStorageAdapter');
const storage = new LocalStorageAdapter();
const buffer = Buffer.from('%PDF-1.4 qualiarchive persistence test');
const saved = await storage.saveFile(buffer, 'log.pdf', group.jid!, {
  groupName: group.name,
  senderId: '5511999999999@s.whatsapp.net',
  senderName: 'Mecânico Teste',
  mimeType: 'application/pdf',
  receivedAt: new Date().toISOString(),
});
assert.strictEqual(saved.sizeBytes, buffer.length);
assert.strictEqual(saved.sha256, crypto.createHash('sha256').update(buffer).digest('hex'));
assert.deepStrictEqual(fs.readFileSync(saved.absoluteFilePath), buffer);
const leftovers = fs.readdirSync(path.dirname(saved.absoluteFilePath)).filter((f) => f.startsWith('.tmp-'));
assert.deepStrictEqual(leftovers, [], 'temporário de escrita atômica ficou para trás');

const { isDiskOrPermissionError, diskRetryDelayMs } = await import('./server/preservationQueue');
assert.ok(isDiskOrPermissionError(Object.assign(new Error('denied'), { code: 'EACCES' })));
assert.ok(isDiskOrPermissionError(new Error('ENOSPC: no space left on device')));
assert.ok(!isDiskOrPermissionError(new Error('media 404 not found')));
assert.ok(diskRetryDelayMs(99) >= diskRetryDelayMs(1));

const { computeReconnectDelayMs, pickLatestWaVersion, shouldResetAuthOn405 } = await import('./server/baileysConnector');
assert.ok(computeReconnectDelayMs(1, () => 0.5) >= 2000);
assert.ok(computeReconnectDelayMs(20, () => 0.5) <= 375000);

// Versão do WhatsApp Web: só aceita isLatest; falha/stale cai para a próxima fonte ou null.
assert.deepStrictEqual(
  await pickLatestWaVersion([
    async () => ({ version: [2, 3000, 1], isLatest: false }),
    async () => ({ version: [2, 3000, 2], isLatest: true }),
  ]),
  [2, 3000, 2],
);
assert.strictEqual(
  await pickLatestWaVersion([
    async () => { throw new Error('rede'); },
    async () => ({ version: [2, 3000, 1], isLatest: false }),
  ]),
  null,
);
// 405 limpa auth uma vez por ciclo; repetido sem QR/open não limpa em loop.
assert.ok(shouldResetAuthOn405(405, false));
assert.ok(!shouldResetAuthOn405(405, true));
assert.ok(!shouldResetAuthOn405(503, false));
assert.ok(!shouldResetAuthOn405(undefined, false));

console.log('✓ persistência: raiz absoluta, grupo após reinício, backup/whitelist, escrita atômica, fila de disco e backoff');
