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

console.log('test-archived-documents: OK (5 cenários)');
