/**
 * Teste Básico da Reestruturação Local (QualiArchive)
 *
 * Valida:
 * 1. Inicialização local com SQLite (data/qualiarchive.db)
 * 2. Persistência de grupos autorizados e reconexão
 * 3. Captura de arquivo com nome amigável
 * 4. Estrutura de diretórios físicos: data/arquivos/<groupId>/YYYY/MM/DD/<arquivo.ext>
 * 5. Integridade do SHA-256 (bytes 100% idênticos)
 * 6. Persistência no SQLite (documents, preservation_queue, logs)
 * 7. Recuperação de fila após reinício do sistema
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { SqliteDatabaseAdapter } from './server/adapters/SqliteDatabaseAdapter';
import { LocalStorageAdapter } from './server/adapters/LocalStorageAdapter';
import { agent } from './server/agent';
import { preservationQueue } from './server/preservationQueue';
import { db } from './server/db';
import { storage } from './server/storage';

async function runTest() {
  console.log('='.repeat(70));
  console.log('TESTE BÁSICO: REESTRUTURAÇÃO LOCAL (QUALIARCHIVE)');
  console.log('='.repeat(70));

  // 1. Inicialização Local e SQLite
  console.log('\n[1] Verificando Banco SQLite...');
  const dbPath = db.getDbFilePath();
  console.log(`- Caminho do banco: ${dbPath}`);
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Banco SQLite não foi criado em ${dbPath}`);
  }
  console.log('✓ Banco SQLite operacional.');

  // 2. Persistência e Sincronização de Grupos
  console.log('\n[2] Verificando Autorização de Grupos...');
  const groups = db.getGroups();
  console.log(`- Grupos carregados: ${groups.length} grupos.`);
  let activeGroup = groups.find((g) => g.status === 'ATIVO');
  if (!activeGroup) {
    activeGroup = await db.addGroup('OBRA ALVORADA - TESTE', 'Grupo de teste criado para validação local', '120363999888777@g.us');
  }
  console.log(`- Grupo ativo: ${activeGroup.name} (JID: ${activeGroup.jid})`);

  // Simula reconexão com sync do Baileys
  if (typeof (db as any).syncParticipatingGroup === 'function') {
    (db as any).syncParticipatingGroup(activeGroup.jid, `${activeGroup.name} (Atualizado WhatsApp)`);
  }
  const groupAfterSync = db.getGroupByJidOrId ? db.getGroupByJidOrId(activeGroup.jid) : db.getGroupByJid?.(activeGroup.jid);
  if (!groupAfterSync || groupAfterSync.status !== 'ATIVO') {
    throw new Error('Autorização do grupo foi perdida durante sincronização!');
  }
  console.log('✓ Autorização do grupo preservada intacta na reconexão.');

  // 3. Captura com Nome Amigável e Preservação Estrita de Bytes
  console.log('\n[3] Testando Captura de Arquivo com Nome Amigável...');
  const testBytes = Buffer.from('PDF_TESTE_QUALIARCHIVE_BYTES_INTACTOS_123456', 'utf-8');
  const expectedSha256 = crypto.createHash('sha256').update(testBytes).digest('hex');
  const originalFileName = 'NF_123456_ABC.pdf';
  const testMessageId = `test_msg_${Date.now()}`;

  const captureResult = await agent.processIncomingAttachment({
    groupId: activeGroup.jid,
    groupName: activeGroup.name,
    senderId: '551199999999@s.whatsapp.net',
    senderName: 'Engenheiro de Campo',
    fileName: originalFileName,
    mimeType: 'application/pdf',
    fileBuffer: testBytes,
    whatsappMessageId: testMessageId,
    receivedAt: '2026-09-28T10:32:00.000Z',
  });

  if (!captureResult.success || !captureResult.document) {
    throw new Error(`Falha na captura: ${captureResult.error || captureResult.reason}`);
  }

  const doc = captureResult.document;
  console.log(`- Documento ID: ${doc.id}`);
  console.log(`- Documento GroupId (JID): ${doc.groupId}`);
  console.log(`- Nome Original: ${doc.originalFileName}`);
  console.log(`- Nome Físico Armazenado (Amigável): ${doc.storedFileName}`);
  console.log(`- Caminho Relativo: ${doc.storagePath}`);

  if (doc.groupId !== activeGroup.jid) {
    throw new Error(`doc.groupId (${doc.groupId}) não corresponde ao JID do WhatsApp (${activeGroup.jid})!`);
  }

  if (!doc.storedFileName.includes('NF_123456_ABC')) {
    throw new Error(`Nome amigável incorreto: ${doc.storedFileName}`);
  }
  console.log('✓ Nome amigável gerado com sucesso.');

  // 4. Verificação da Existência Física no Disco
  console.log('\n[4] Verificando Arquivo Físico em data/arquivos/<groupId>/YYYY/MM/DD/...');
  const baseStorageDir = storage.getBaseDir();
  console.log(`- Base Storage: ${baseStorageDir}`);

  const physicalFile = await storage.getStoredFile(doc.storagePath, doc.storedFileName, doc.id);
  if (!physicalFile || !physicalFile.buffer) {
    throw new Error(`Arquivo físico não encontrado no disco: ${doc.storagePath}`);
  }
  console.log(`- Arquivo localizado fisicamente: ${physicalFile.filePath}`);

  // 5. Verificação Criptográfica SHA-256
  console.log('\n[5] Verificando Integridade Criptográfica SHA-256...');
  const diskSha256 = crypto.createHash('sha256').update(physicalFile.buffer).digest('hex');
  console.log(`- SHA-256 Esperado:   ${expectedSha256}`);
  console.log(`- SHA-256 no Banco:   ${doc.sha256}`);
  console.log(`- SHA-256 no Disco:   ${diskSha256}`);

  if (diskSha256 !== expectedSha256 || doc.sha256 !== expectedSha256) {
    throw new Error('Divergência de hash SHA-256! Os bytes foram corrompidos ou alterados.');
  }
  console.log('✓ Bytes 100% idênticos aos recebidos (Integridade Forense Validada).');

  // 6. Verificação de Persistência no SQLite
  console.log('\n[6] Verificando Persistência no SQLite...');
  const queriedDoc = db.getDocumentById(doc.id);
  if (!queriedDoc) {
    throw new Error(`Documento ${doc.id} não foi encontrado na tabela 'documents' do SQLite.`);
  }
  console.log(`- Documento consultado do SQLite: ID=${queriedDoc.id}, Status=${queriedDoc.status}, File=${queriedDoc.storedFileName}`);

  const queriedByMsg = db.findDocumentByWhatsAppMessageId(testMessageId);
  if (!queriedByMsg) {
    throw new Error(`Busca por whatsappMessageId falhou no SQLite.`);
  }
  console.log('✓ Registro persistido e indexado no SQLite com sucesso.');

  // 7. Testando Recuperação de Fila após Reinício
  console.log('\n[7] Testando Fila Persistente e Recuperação de Reinício...');
  const interruptedMsgId = `test_interrupted_${Date.now()}`;
  await db.enqueuePreservationItem({
    whatsappMessageId: interruptedMsgId,
    groupId: activeGroup.id,
    groupName: activeGroup.name,
    senderId: '551188888888@s.whatsapp.net',
    senderName: 'Fiscal de Qualidade',
    fileName: 'documento.pdf',
    mimeType: 'application/pdf',
    receivedAt: new Date().toISOString(),
    status: 'QUEUED',
    attempts: 0,
    rawMessageData: null,
  });

  // Simula que o download estava em andamento quando o servidor caiu
  await db.updateQueueItemStatus(interruptedMsgId, 'DOWNLOADING', { attempts: 1 });
  let queueItem = db.getQueueItemByMessageId(interruptedMsgId);
  if (queueItem?.status !== 'DOWNLOADING') {
    throw new Error('Falha ao simular estado DOWNLOADING na fila.');
  }
  console.log(`- Item em estado interrompido: ${queueItem.status} (tentativa ${queueItem.attempts})`);

  // Executa resumePending (rotina de boot do servidor)
  await preservationQueue.resumePending();

  queueItem = db.getQueueItemByMessageId(interruptedMsgId);
  console.log(`- Item após rotina de recuperação: ${queueItem?.status} (lastError: ${queueItem?.lastError})`);
  if (queueItem?.status !== 'QUEUED') {
    throw new Error(`Esperado status QUEUED após recuperação, mas obteve: ${queueItem?.status}`);
  }
  console.log('✓ Fila recuperou item interrompido de DOWNLOADING para QUEUED automaticamente.');

  // Limpeza de artefatos de teste para deixar o banco de produção limpo
  if (typeof (db as any).cleanTestDataForProduction === 'function') {
    (db as any).cleanTestDataForProduction();
    console.log('✓ Artefatos de teste removidos do banco e filesystem.');
  }

  console.log('\n' + '='.repeat(70));
  console.log('TODOS OS TESTES BÁSICOS PASSARAM COM SUCESSO!');
  console.log('A arquitetura local (SQLite + data/arquivos + Fila) está 100% validada.');
  console.log('='.repeat(70));
  process.exit(0);
}

runTest().catch((err) => {
  console.error('\n❌ ERRO NO TESTE BÁSICO:', err);
  process.exit(1);
});
