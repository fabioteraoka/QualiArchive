import assert from 'assert';
import {
  downloadMediaWithRecovery,
  isMediaMacMismatchError,
  isRecoverableMediaError,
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

  console.log('test-media-download-recovery: OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
