import assert from 'assert';
import {
  downloadMediaWithRecovery,
  isMediaMacMismatchError,
  isRecoverableMediaError,
  normalizeByteField,
  normalizeMediaMessageBytes,
  withTimeout,
} from './server/mediaDownload';

const noDelay = () => 0;
const macError = () => Object.assign(new Error('Media MAC mismatch'), { statusCode: 400 });

async function main() {
  assert.equal(isMediaMacMismatchError(macError()), true);
  assert.equal(isRecoverableMediaError(macError()), true);
  assert.equal(isRecoverableMediaError(new Error('boom')), false);

  // 1. MAC passageiro: re-download resolve sem reupload.
  let calls = 0;
  let reuploads = 0;
  const buf1 = await downloadMediaWithRecovery(
    async () => {
      calls++;
      if (calls < 3) throw macError();
      return Buffer.from('pdf');
    },
    { id: 'orig' },
    async (msg) => { reuploads++; return msg; },
    { delayMs: noDelay }
  );
  assert.equal(buf1.toString(), 'pdf');
  assert.equal(calls, 3);
  assert.equal(reuploads, 0);

  // 2. MAC persistente: pede reupload e baixa com a mensagem nova.
  calls = 0; reuploads = 0;
  const events: string[] = [];
  const buf2 = await downloadMediaWithRecovery(
    async (msg: any) => {
      calls++;
      if (msg.id !== 'nova') throw macError();
      return Buffer.from('pdf-novo');
    },
    { id: 'orig' },
    async () => { reuploads++; return { id: 'nova' }; },
    { delayMs: noDelay, onEvent: (e) => events.push(e.type) }
  );
  assert.equal(buf2.toString(), 'pdf-novo');
  assert.equal(reuploads, 1);
  assert.equal(calls, 4); // 3 originais + 1 com link/chave novos
  assert.ok(events.includes('reupload-requested'));

  // 3. MAC persistente e reupload não atendido: erro sobe, sem loop infinito.
  calls = 0;
  await assert.rejects(
    downloadMediaWithRecovery(
      async () => { calls++; throw macError(); },
      { id: 'orig' },
      async () => { throw new Error('reupload timeout'); },
      { delayMs: noDelay }
    ),
    /Media MAC mismatch/
  );
  assert.equal(calls, 3);

  // 4. Erro não recuperável: retry limitado, sem pedir reupload.
  calls = 0; reuploads = 0;
  await assert.rejects(
    downloadMediaWithRecovery(
      async () => { calls++; throw new Error('boom'); },
      { id: 'orig' },
      async (msg) => { reuploads++; return msg; },
      { delayMs: noDelay }
    ),
    /boom/
  );
  assert.equal(calls, 3);
  assert.equal(reuploads, 0);

  // 5. mediaKey em todas as formas de JSON vira o mesmo Buffer de 32 bytes.
  const key = Buffer.alloc(32, 7);
  const numericObj = JSON.parse(JSON.stringify(new Uint8Array(key)));
  for (const form of [key, new Uint8Array(key), { type: 'Buffer', data: [...key] }, [...key], numericObj, key.toString('base64')]) {
    assert.deepEqual(normalizeByteField(form), key);
  }
  const normalized: any = normalizeMediaMessageBytes({
    key: { id: '1', remoteJid: '1@g.us', participant: '2@lid', participantAlt: '3@s.whatsapp.net' },
    message: { documentMessage: { mediaKey: numericObj, directPath: '/v/x', url: 'https://mmg.whatsapp.net/v/x' } },
  });
  assert.deepEqual(normalized.message.documentMessage.mediaKey, key);
  assert.equal(normalized.key.participantAlt, '3@s.whatsapp.net');

  // 6. Download travado estoura timeout e libera quem espera.
  await assert.rejects(withTimeout(new Promise(() => {}), 20, 'download travado'), /Timeout/);
  // 7. Recovery com tentativa travada: timeout vira erro, sem loop infinito.
  await assert.rejects(
    downloadMediaWithRecovery(() => new Promise(() => {}), { id: 'x' }, null, { delayMs: noDelay, attemptTimeoutMs: 20, attemptsBeforeReupload: 2 }),
    /Timeout/
  );
  console.log('test-media-download-recovery: OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});