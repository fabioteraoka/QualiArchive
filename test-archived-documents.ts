/**
 * Aba "Arquivos Capturados" no modo passagem: arquivados no Drive
 * (registro no Neon) precisam aparecer mesmo com o banco local vazio,
 * sem duplicar quem já está local e sem inventar campo.
 *
 * Rodar: npx tsx test-archived-documents.ts
 */
import assert from 'assert';
import {
  archivedMessageIdFromDocumentId,
  mergeCapturedDocuments,
  passageItemToDocumentRecord,
  withArchivedCapturedCounts,
} from './server/passage/archivedDocuments';
import type { PassageQueueItem } from './server/passage/types';
import type { DocumentRecord } from './src/types';

function archivedItem(over: Partial<PassageQueueItem> = {}): PassageQueueItem {
  return {
    messageId: 'MSG1',
    groupJid: '120363@g.us',
    groupName: 'Base REC - Impacto & EAA',
    senderId: '5511999999999',
    senderName: 'Mecânico Teste',
    fileName: 'OS 9467 TSW.pdf',
    mimeType: 'application/pdf',
    receivedAt: '2026-12-20T12:00:00.000Z',
    status: 'ARQUIVADO',
    attempts: 1,
    sha256: 'a'.repeat(64),
    sizeBytes: 12345,
    remotePath: 'Base REC - Impacto & EAA/2026/12/20/OS 9467 TSW.pdf',
    remoteId: 'drive-file-id-1',
    lastError: null,
    createdAt: '2026-12-20T12:00:01.000Z',
    updatedAt: '2026-12-20T12:00:05.000Z',
    ...over,
  };
}

function localDoc(over: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: 'DOC-000001',
    source: 'WHATSAPP',
    groupId: '120363@g.us',
    groupName: 'Base REC - Impacto & EAA',
    senderId: '5511999999999',
    senderName: 'Mecânico Teste',
    whatsappMessageId: 'MSG-LOCAL',
    originalFileName: 'local.pdf',
    storedFileName: 'local.pdf',
    mimeType: 'application/pdf',
    extension: 'pdf',
    sizeBytes: 10,
    sha256: 'b'.repeat(64),
    receivedAt: '2026-12-21T12:00:00.000Z',
    capturedAt: '2026-12-21T12:00:05.000Z',
    storagePath: 'documents/2026/12/local.pdf',
    status: 'CAPTURADO',
    documentType: 'NAO_CLASSIFICADO',
    documentNumber: null,
    identificationStatus: 'PENDENTE',
    identificationMethod: 'NAO_APLICADO',
    identificationConfidence: 0,
    createdAt: '2026-12-21T12:00:01.000Z',
    ...over,
  };
}

// 1. Local vazio (modo passagem) + arquivado no Neon = aparece na tela.
const onlyArchived = mergeCapturedDocuments([], [archivedItem()]);
assert.strictEqual(onlyArchived.length, 1);
assert.strictEqual(onlyArchived[0].status, 'CAPTURADO');
assert.strictEqual(onlyArchived[0].originalFileName, 'OS 9467 TSW.pdf');
assert.strictEqual(onlyArchived[0].extension, 'pdf');
assert.strictEqual(onlyArchived[0].sizeBytes, 12345);
assert.strictEqual(onlyArchived[0].archivedInDrive, true);
assert.strictEqual(
  onlyArchived[0].driveUrl,
  'https://drive.google.com/file/d/drive-file-id-1/view'
);
assert.strictEqual(archivedMessageIdFromDocumentId(onlyArchived[0].id), 'MSG1');

// 2. Mesma mensagem local + arquivada: local vence, sem duplicar.
const deduped = mergeCapturedDocuments(
  [localDoc({ whatsappMessageId: 'MSG1' })],
  [archivedItem()]
);
assert.strictEqual(deduped.length, 1);
assert.strictEqual(deduped[0].id, 'DOC-000001');

// 3. Pendente/erro do Neon não vira "capturado"; duplicado no Neon entra 1x.
const filtered = mergeCapturedDocuments([], [
  archivedItem(),
  archivedItem(),
  archivedItem({ messageId: 'MSG2', status: 'PENDENTE' }),
  archivedItem({ messageId: 'MSG3', status: 'ERRO' }),
]);
assert.strictEqual(filtered.length, 1);

// 4. Ordenação: mais recente primeiro, local e Drive misturados.
const sorted = mergeCapturedDocuments(
  [localDoc()],
  [archivedItem(), archivedItem({ messageId: 'MSG9', receivedAt: '2026-12-22T12:00:00.000Z' })]
);
assert.deepStrictEqual(
  sorted.map((d) => d.whatsappMessageId),
  ['MSG9', 'MSG-LOCAL', 'MSG1']
);

// 5. Sem remoteId: sem link inventado; extensão cai para o mime.
const noLink = passageItemToDocumentRecord(
  archivedItem({ remoteId: null, fileName: 'foto-sem-extensao', mimeType: 'image/jpeg' })
);
assert.strictEqual(noLink.driveUrl, null);
assert.strictEqual(noLink.extension, 'jpeg');
assert.strictEqual(archivedMessageIdFromDocumentId('DOC-000001'), null);

// 6. Contador por grupo: local zerado (modo passagem) + arquivados no
// Neon = total por grupo, sem duplicar mensagem local, sem contar
// pendente/erro, casando por jid/id/knownJids e nunca reduzindo o
// contador já registrado.
const group = (over: Record<string, unknown> = {}) => ({
  id: 'GRP-1',
  jid: '120363@g.us',
  name: 'Base REC - Impacto & EAA',
  status: 'ATIVO' as const,
  authorized: true,
  capturedCount: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});
const counted = withArchivedCapturedCounts(
  [
    group(),
    group({ id: 'GRP-2', jid: '999@g.us', name: 'Outro', knownJids: ['888@g.us'] }),
    group({ id: 'GRP-3', jid: '777@g.us', name: 'Histórico', capturedCount: 50 }),
  ],
  [localDoc({ whatsappMessageId: 'MSG1' })],
  [
    archivedItem(), // MSG1 já local: não duplica
    archivedItem({ messageId: 'MSG2' }),
    archivedItem({ messageId: 'MSG2' }), // duplicado no Neon: 1x
    archivedItem({ messageId: 'MSG3', status: 'PENDENTE' }),
    archivedItem({ messageId: 'MSG4', groupJid: '888@g.us' }), // knownJids
    archivedItem({ messageId: 'MSG5', groupJid: 'sem-grupo@g.us' }), // fora da whitelist
  ]
);
assert.strictEqual(counted[0].capturedCount, 2); // 1 local + 1 arquivado novo
assert.strictEqual(counted[1].capturedCount, 1);
assert.strictEqual(counted[2].capturedCount, 50); // nunca reduz

// 7. Ordenação por captura usa updatedAt/capturedAt, não a data da
// mensagem (captura em lote de histórico antigo não parece recente).
const byCapture = mergeCapturedDocuments(
  [localDoc()],
  [
    archivedItem({
      messageId: 'MSG-OLD-MSG-NEW-CAPTURE',
      receivedAt: '2026-11-23T12:00:00.000Z',
      updatedAt: '2026-12-23T12:00:00.000Z',
    }),
  ],
  'capture'
);
assert.strictEqual(byCapture[0].whatsappMessageId, 'MSG-OLD-MSG-NEW-CAPTURE');
const byMessage = mergeCapturedDocuments(
  [localDoc()],
  [
    archivedItem({
      messageId: 'MSG-OLD-MSG-NEW-CAPTURE',
      receivedAt: '2026-11-23T12:00:00.000Z',
      updatedAt: '2026-12-23T12:00:00.000Z',
    }),
  ],
  'message'
);
assert.strictEqual(byMessage[0].whatsappMessageId, 'MSG-LOCAL');

// 8. Mesmo conteúdo em outro grupo ganha selo; mesmo grupo, não.
const sameContent = mergeCapturedDocuments([], [
  archivedItem(),
  archivedItem({ messageId: 'MSG-OTHER-GROUP', groupJid: '999@g.us', groupName: 'Outro' }),
  archivedItem({ messageId: 'MSG-UNIQUE', sha256: 'c'.repeat(64) }),
]);
assert.strictEqual(
  sameContent.find((d) => d.whatsappMessageId === 'MSG1')?.sameContentOtherGroup,
  true
);
assert.strictEqual(
  sameContent.find((d) => d.whatsappMessageId === 'MSG-UNIQUE')?.sameContentOtherGroup,
  false
);

console.log('test-archived-documents: OK (8 cenários)');
