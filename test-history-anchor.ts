import assert from 'node:assert';
import {
  anchorFromMessage,
  anchorsFromChat,
  historyRequestTimestampMs,
  initialSweepAnchor,
  nextSweepCursor,
} from './server/passage/historyAnchor';

const a = (id: string, ts: number) => ({ id, fromMe: false, timestampSec: ts });

// 1. Protocolo espera ms; âncora guarda segundos (bug do lote vazio)
assert.strictEqual(historyRequestTimestampMs(a('x', 1766000000)), 1766000000000);

// 2. Varredura começa na mais recente; sem ela, na mais antiga; sem nenhuma, undefined
assert.strictEqual(initialSweepAnchor(a('n', 200), a('o', 100))?.id, 'n');
assert.strictEqual(initialSweepAnchor(undefined, a('o', 100))?.id, 'o');
assert.strictEqual(initialSweepAnchor(undefined, undefined), undefined);

// 3. Cursor anda para trás só com progresso (sem loop no mesmo pedido)
assert.strictEqual(nextSweepCursor(a('c', 200), a('b', 150))?.id, 'b');
assert.strictEqual(nextSweepCursor(a('c', 200), a('b', 200)), undefined);
assert.strictEqual(nextSweepCursor(a('c', 200), a('b', 250)), undefined);
assert.strictEqual(nextSweepCursor(undefined, a('b', 150))?.id, 'b');
assert.strictEqual(nextSweepCursor(a('c', 200), undefined), undefined);

// 4. Mensagem própria (fromMe) vira âncora; DM e sem id/timestamp não
assert.deepStrictEqual(
  anchorFromMessage({ key: { remoteJid: '1@g.us', id: 'm1', fromMe: true }, messageTimestamp: 123 }),
  { id: 'm1', fromMe: true, participant: undefined, timestampSec: 123 }
);
assert.strictEqual(anchorFromMessage({ key: { remoteJid: '1@s.whatsapp.net', id: 'm1' }, messageTimestamp: 1 }), undefined);
assert.strictEqual(anchorFromMessage({ key: { remoteJid: '1@g.us' }, messageTimestamp: 1 }), undefined);

// 5. Chat do history sync semeia por lastMessage e messages[]
const anchors = anchorsFromChat({
  id: '9@g.us',
  lastMessage: { key: { id: 'last', participant: 'p1' }, messageTimestamp: 300 },
  messages: [
    { message: { key: { id: 'old', participant: 'p2' }, messageTimestamp: 100 } },
    { key: { id: 'mid' }, messageTimestamp: 200 },
  ],
});
assert.deepStrictEqual(anchors.map((x) => x.id), ['last', 'old', 'mid']);
assert.strictEqual(anchors[0].participant, 'p1');
assert.deepStrictEqual(anchorsFromChat({ id: '9@g.us' }), []);
assert.deepStrictEqual(anchorsFromChat(undefined), []);

console.log('test-history-anchor OK');
