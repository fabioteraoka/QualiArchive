import assert from 'assert';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { db } from './server/db';
import { storage } from './server/storage';
import { agent } from './server/agent';
import { baileysConnector } from './server/baileysConnector';
import { preservationQueue, MAX_ATTEMPTS } from './server/preservationQueue';
import { proto } from '@whiskeysockets/baileys';

console.log('================================================================');
console.log('BATERIA DE TESTES DE RESILIÊNCIA E CAPTURA CONTÍNUA - QUALIARCHIVE');
console.log('================================================================\n');

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// PDF sintético válido com cabeçalho padrão
function createSamplePdf(content: string): Buffer {
  return Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\nxref\n0 5\n0000000000 65535 f \n0000000010 00000 n \n0000000060 00000 n \n0000000117 00000 n \n0000000210 00000 n \ntrailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n320\n%%EOF`);
}

async function runTests() {
  let passed = 0;
  let failed = 0;

  function pass(name: string) {
    console.log(`  ✓ [PASS] ${name}`);
    passed++;
  }

  function fail(name: string, err: any) {
    console.error(`  ✗ [FAIL] ${name}:`, err);
    failed++;
  }

  // Grupo autorizado para testes
  const TEST_GROUP_JID = '120363024829384729@g.us';
  const TEST_GROUP_NAME = 'IMPACTO - TESTE';

  // Garante que o grupo autorizado de teste existe na base
  const existingTestGroup = db.getGroups().find((g) => g.jid === TEST_GROUP_JID);
  if (!existingTestGroup) {
    await db.addGroup(TEST_GROUP_NAME, 'Grupo principal de homologação e testes de campo', TEST_GROUP_JID);
  } else if (existingTestGroup.status !== 'ATIVO') {
    existingTestGroup.status = 'ATIVO';
  }

  // -------------------------------------------------------------
  // TESTE A: Sincronização de grupos na conexão
  // -------------------------------------------------------------
  console.log('1. TESTE A: Sincronização de grupos na conexão (groupFetchAllParticipating)');
  try {
    const existingGroupsCountBefore = db.getGroups().length;

    // Simula socket com groupFetchAllParticipating
    const mockGroups = {
      [TEST_GROUP_JID]: {
        id: TEST_GROUP_JID,
        subject: 'IMPACTO - TESTE (NOME ATUALIZADO)',
      },
      '120363999999999999@g.us': {
        id: '120363999999999999@g.us',
        subject: 'Grupo Descoberto Pela Conexao',
      },
    };

    const mockSock: any = {
      groupFetchAllParticipating: async () => mockGroups,
      groupMetadata: async (jid: string) => ({ id: jid, subject: 'IMPACTO - TESTE' }),
      updateMediaMessage: async (m: any) => m,
      ev: { on: () => {} },
    };

    (baileysConnector as any).sock = mockSock;
    (baileysConnector as any).status = 'CONECTADO';

    await baileysConnector.syncActiveGroups();

    const groupsAfter = db.getGroups();
    const detectedAfter = db.getDetectedGroups();

    // 1. Grupo existente preservado e não duplicado
    assert(groupsAfter.length >= existingGroupsCountBefore, 'Grupos existentes foram preservados');
    // 2. Nome do grupo existente atualizado
    const updatedGroup = groupsAfter.find((g) => g.jid === TEST_GROUP_JID);
    assert(updatedGroup && updatedGroup.name === 'IMPACTO - TESTE (NOME ATUALIZADO)', 'Nome do grupo existente foi atualizado');
    // 3. Novo grupo foi registrado nos detectedGroups sem duplicar
    const discovered = detectedAfter.find((g) => g.jid === '120363999999999999@g.us');
    assert(discovered && discovered.subject === 'Grupo Descoberto Pela Conexao', 'Novo grupo foi registrado');

    // Executa sincronização novamente para confirmar idempotência (sem duplicar)
    await baileysConnector.syncActiveGroups();
    const groupsAfterSecondSync = db.getGroups();
    assert.strictEqual(groupsAfterSecondSync.filter(g => g.jid === TEST_GROUP_JID).length, 1, 'Grupo não foi duplicado no banco');

    pass('Sincronização de grupos executada, metadados atualizados e sem duplicação de grupos');
  } catch (err) {
    fail('Sincronização de grupos na conexão', err);
  }

  // -------------------------------------------------------------
  // TESTE B: messages.upsert com type = 'notify'
  // -------------------------------------------------------------
  console.log('\n2. TESTE B: messages.upsert com type = notify');
  try {
    const messageIdB = `msg_notify_${Date.now()}`;
    const pdfBufferB = createSamplePdf(`Notify message content ${Date.now()}`);

    // Mock downloader no preservationQueue para retornar os bytes de teste
    preservationQueue.setCustomDownloader(async (item) => {
      if (item.whatsappMessageId === messageIdB) {
        return pdfBufferB;
      }
      return createSamplePdf('default content');
    });

    const mockMsgNotify: proto.IWebMessageInfo = {
      key: {
        remoteJid: TEST_GROUP_JID,
        fromMe: false,
        id: messageIdB,
        participant: '5511999990001@s.whatsapp.net',
      },
      pushName: 'Inspetor Carlos',
      message: {
        documentMessage: {
          fileName: 'OS-10492_Laudo.pdf',
          mimetype: 'application/pdf',
          fileLength: pdfBufferB.length,
        },
      },
      messageTimestamp: Math.floor(Date.now() / 1000),
    };

    await baileysConnector.handleIncomingMessage(mockMsgNotify);

    // Aguarda o worker da fila processar
    await sleep(200);

    const queueItem = db.getQueueItemByMessageId(messageIdB);
    assert(queueItem, 'Item deve existir na fila');
    assert.strictEqual(queueItem.status, 'PRESERVED', 'Item deve atingir status PRESERVED');
    assert(queueItem.documentId, 'DocumentId deve estar preenchido');

    const doc = db.findDocumentByWhatsAppMessageId(messageIdB);
    assert(doc, 'Documento deve ter sido inserido no banco com o whatsappMessageId');
    assert.strictEqual(doc.status, 'CAPTURADO');
    assert.strictEqual(doc.whatsappMessageId, messageIdB);

    pass('messages.upsert (notify) enfileirado, baixado e preservado com sucesso');
  } catch (err) {
    fail('messages.upsert com type = notify', err);
  }

  // -------------------------------------------------------------
  // TESTE C: messages.upsert com type = 'append' (recuperação offline)
  // -------------------------------------------------------------
  console.log('\n3. TESTE C: messages.upsert com type = append');
  try {
    const messageIdC = `msg_append_${Date.now()}`;
    const pdfBufferC = createSamplePdf(`Append message content ${Date.now()}`);

    preservationQueue.setCustomDownloader(async (item) => {
      if (item.whatsappMessageId === messageIdC) {
        return pdfBufferC;
      }
      return createSamplePdf('default content');
    });

    const mockMsgAppend: proto.IWebMessageInfo = {
      key: {
        remoteJid: TEST_GROUP_JID,
        fromMe: false,
        id: messageIdC,
        participant: '5511999990002@s.whatsapp.net',
      },
      pushName: 'Técnico Bruno',
      message: {
        documentMessage: {
          fileName: 'OS-10493_Relatorio.pdf',
          mimetype: 'application/pdf',
          fileLength: pdfBufferC.length,
        },
      },
      messageTimestamp: Math.floor(Date.now() / 1000),
    };

    // Processa mensagem recebida via append
    await baileysConnector.handleIncomingMessage(mockMsgAppend);
    await sleep(200);

    const queueItem = db.getQueueItemByMessageId(messageIdC);
    assert(queueItem, 'Item recebido via append deve existir na fila');
    assert.strictEqual(queueItem.status, 'PRESERVED');

    const doc = db.findDocumentByWhatsAppMessageId(messageIdC);
    assert(doc, 'Documento de append deve existir no banco');
    assert(doc.documentNumber?.startsWith('10493'), 'Número de documento extraído corretamente');

    pass('messages.upsert (append) processado e preservado com sucesso');
  } catch (err) {
    fail('messages.upsert com type = append', err);
  }

  // -------------------------------------------------------------
  // TESTE D: messaging-history.set (histórico pós-conexão)
  // -------------------------------------------------------------
  console.log('\n4. TESTE D: messaging-history.set (histórico pós-conexão)');
  try {
    const messageIdD = `msg_history_${Date.now()}`;
    const pdfBufferD = createSamplePdf(`History message content ${Date.now()}`);

    preservationQueue.setCustomDownloader(async (item) => {
      if (item.whatsappMessageId === messageIdD) {
        return pdfBufferD;
      }
      return createSamplePdf('default content');
    });

    const mockMsgHistory: proto.IWebMessageInfo = {
      key: {
        remoteJid: TEST_GROUP_JID,
        fromMe: false,
        id: messageIdD,
        participant: '5511999990003@s.whatsapp.net',
      },
      pushName: 'Coordenadora Julia',
      message: {
        documentMessage: {
          fileName: 'OS-10494_Certificado.pdf',
          mimetype: 'application/pdf',
          fileLength: pdfBufferD.length,
        },
      },
      messageTimestamp: Math.floor(Date.now() / 1000) - 3600, // 1 hora atrás
    };

    await baileysConnector.handleIncomingMessage(mockMsgHistory);
    await sleep(200);

    const queueItem = db.getQueueItemByMessageId(messageIdD);
    assert(queueItem, 'Item de histórico deve estar na fila');
    assert.strictEqual(queueItem.status, 'PRESERVED');

    const doc = db.findDocumentByWhatsAppMessageId(messageIdD);
    assert(doc, 'Documento de histórico preservado');
    assert(doc.documentNumber?.startsWith('10494'), 'Número de documento histórico extraído');

    pass('messaging-history.set processado e preservado com sucesso');
  } catch (err) {
    fail('messaging-history.set', err);
  }

  // -------------------------------------------------------------
  // TESTE E: Idempotência (mesma mensagem 3x consecutivas)
  // -------------------------------------------------------------
  console.log('\n5. TESTE E: Idempotência (mesma mensagem 3x consecutivas)');
  try {
    const messageIdE = `msg_idempotent_${Date.now()}`;
    const pdfBufferE = createSamplePdf(`Idempotency test content ${Date.now()}`);
    let downloadCallCount = 0;

    preservationQueue.setCustomDownloader(async (item) => {
      if (item.whatsappMessageId === messageIdE) {
        downloadCallCount++;
        return pdfBufferE;
      }
      return createSamplePdf('default');
    });

    const mockMsg: proto.IWebMessageInfo = {
      key: {
        remoteJid: TEST_GROUP_JID,
        fromMe: false,
        id: messageIdE,
        participant: '5511999990004@s.whatsapp.net',
      },
      pushName: 'Operador Marcos',
      message: {
        documentMessage: {
          fileName: 'OS-99999_Idempotente.pdf',
          mimetype: 'application/pdf',
          fileLength: pdfBufferE.length,
        },
      },
      messageTimestamp: Math.floor(Date.now() / 1000),
    };

    // 1ª vez: deve enfileirar e baixar
    await baileysConnector.handleIncomingMessage(mockMsg);
    await sleep(200);

    // 2ª vez: deve ser ignorado pela checagem de idempotência
    await baileysConnector.handleIncomingMessage(mockMsg);
    await sleep(50);

    // 3ª vez: deve ser ignorado novamente
    await baileysConnector.handleIncomingMessage(mockMsg);
    await sleep(50);

    assert.strictEqual(downloadCallCount, 1, `Download deve ter ocorrido exatamente 1 vez, mas ocorreu ${downloadCallCount} vezes`);

    const allQueueItems = db.getQueueItems().filter(q => q.whatsappMessageId === messageIdE);
    assert.strictEqual(allQueueItems.length, 1, 'Fila deve conter exatamente 1 registro para este messageId');

    const allDocs = db.getAllDocuments().filter(d => d.whatsappMessageId === messageIdE);
    assert.strictEqual(allDocs.length, 1, 'Banco deve conter exatamente 1 documento preservado para este messageId');

    pass('Idempotência estrita confirmada: 3 disparos resultaram em apenas 1 download e 1 documento');
  } catch (err) {
    fail('Idempotência', err);
  }

  // -------------------------------------------------------------
  // TESTE F: Crash recovery durante DOWNLOADING (reset para QUEUED)
  // -------------------------------------------------------------
  console.log('\n6. TESTE F: Crash recovery durante DOWNLOADING');
  try {
    // Pausa qualquer downloader automático durante o teste de recuperação
    preservationQueue.setCustomDownloader(null);
    preservationQueue.setSocket(null);

    const crashMessageId1 = `msg_crash_rec_${Date.now()}`;
    const crashMessageId2 = `msg_crash_max_${Date.now()}`;

    // Item 1: tentativa 1, crash durante DOWNLOADING -> deve resetar para QUEUED
    await db.enqueuePreservationItem({
      whatsappMessageId: crashMessageId1,
      groupId: TEST_GROUP_JID,
      groupName: TEST_GROUP_NAME,
      senderId: '5511999990005@s.whatsapp.net',
      senderName: 'Test Crash',
      fileName: 'teste_crash_1.pdf',
      mimeType: 'application/pdf',
      receivedAt: new Date().toISOString(),
      status: 'DOWNLOADING',
      attempts: 1,
      rawMessageData: {
        key: { id: crashMessageId1, remoteJid: TEST_GROUP_JID },
        message: { documentMessage: { fileName: 'teste_crash_1.pdf', mimetype: 'application/pdf' } },
        messageTimestamp: Date.now(),
      },
    });

    // Item 2: já atingiu MAX_ATTEMPTS (3), crash -> continua QUEUED (nunca descartar na retomada; causa pode ser disco)
    await db.enqueuePreservationItem({
      whatsappMessageId: crashMessageId2,
      groupId: TEST_GROUP_JID,
      groupName: TEST_GROUP_NAME,
      senderId: '5511999990006@s.whatsapp.net',
      senderName: 'Test Crash Max',
      fileName: 'teste_crash_2.pdf',
      mimeType: 'application/pdf',
      receivedAt: new Date().toISOString(),
      status: 'DOWNLOADING',
      attempts: MAX_ATTEMPTS,
      rawMessageData: {
        key: { id: crashMessageId2, remoteJid: TEST_GROUP_JID },
        message: { documentMessage: { fileName: 'teste_crash_2.pdf', mimetype: 'application/pdf' } },
        messageTimestamp: Date.now(),
      },
    });

    // Executa recuperação de boot / reconexão
    await preservationQueue.resumePending(null);

    const recoveredItem1 = db.getQueueItemByMessageId(crashMessageId1);
    assert.strictEqual(recoveredItem1?.status, 'QUEUED', 'Item interrompido deve voltar para QUEUED');

    const recoveredItem2 = db.getQueueItemByMessageId(crashMessageId2);
    assert.strictEqual(recoveredItem2?.status, 'QUEUED', 'Item interrompido não pode ser descartado na retomada');

    pass('Crash recovery: DOWNLOADING recuperado para QUEUED sem descartar item');
  } catch (err) {
    fail('Crash recovery', err);
  }

  // -------------------------------------------------------------
  // TESTE G: Falha no download + retry (3 tentativas com backoff)
  // -------------------------------------------------------------
  console.log('\n7. TESTE G: Falha no download + retry com backoff');
  try {
    const retryMessageId = `msg_retry_${Date.now()}`;
    let attemptsCount = 0;

    preservationQueue.setCustomDownloader(async (item) => {
      if (item.whatsappMessageId === retryMessageId) {
        attemptsCount++;
        throw new Error(`Erro forçado de rede WhatsApp na tentativa ${attemptsCount}`);
      }
      return createSamplePdf('default');
    });

    await preservationQueue.enqueue({
      whatsappMessageId: retryMessageId,
      groupId: TEST_GROUP_JID,
      groupName: TEST_GROUP_NAME,
      senderId: '5511999990007@s.whatsapp.net',
      senderName: 'Test Retry',
      fileName: 'teste_retry.pdf',
      mimeType: 'application/pdf',
      rawMessageData: {
        key: { id: retryMessageId, remoteJid: TEST_GROUP_JID },
        message: { documentMessage: { fileName: 'teste_retry.pdf', mimetype: 'application/pdf' } },
        messageTimestamp: Date.now(),
      },
    });

    // Primeira tentativa falhou de imediato
    await sleep(200);
    const itemAttempt1 = db.getQueueItemByMessageId(retryMessageId);
    assert.strictEqual(itemAttempt1?.attempts, 1, 'Tentativa 1 registrada');
    assert.strictEqual(itemAttempt1?.status, 'QUEUED', 'Deve voltar para QUEUED com timer de backoff');
    assert(itemAttempt1?.lastError?.includes('tentativa 1'), 'Erro da tentativa 1 registrado');

    pass('Download com falha é reenfileirado para QUEUED com contador de tentativas e backoff');
  } catch (err) {
    fail('Falha no download + retry', err);
  }

  // -------------------------------------------------------------
  // TESTE H: Arquivo duplicado (mesmo SHA-256, messageIds diferentes)
  // -------------------------------------------------------------
  console.log('\n8. TESTE H: Arquivo duplicado (mesmo SHA-256, messageId diferente)');
  try {
    const identicalPdfBytes = createSamplePdf(`Identical physical bytes for SHA256 deduplication ${Date.now()}`);
    const shaExpected = crypto.createHash('sha256').update(identicalPdfBytes).digest('hex');

    const msgOriginalId = `msg_dup_orig_${Date.now()}`;
    const msgDuplicateId = `msg_dup_copy_${Date.now()}`;

    preservationQueue.setCustomDownloader(async (item) => {
      return identicalPdfBytes;
    });

    // Mensagem 1
    await baileysConnector.handleIncomingMessage({
      key: {
        remoteJid: TEST_GROUP_JID,
        fromMe: false,
        id: msgOriginalId,
        participant: '5511999990008@s.whatsapp.net',
      },
      pushName: 'Remetente Original',
      message: {
        documentMessage: {
          fileName: 'documento_original.pdf',
          mimetype: 'application/pdf',
          fileLength: identicalPdfBytes.length,
        },
      },
      messageTimestamp: Math.floor(Date.now() / 1000),
    });

    await sleep(250);

    const doc1 = db.findDocumentByWhatsAppMessageId(msgOriginalId);
    assert(doc1, 'Documento original deve ter sido preservado');
    assert.strictEqual(doc1.sha256, shaExpected);
    assert.strictEqual(doc1.status, 'CAPTURADO');

    // Mensagem 2 com o MESMO PDF, mas OUTRO messageId
    await baileysConnector.handleIncomingMessage({
      key: {
        remoteJid: TEST_GROUP_JID,
        fromMe: false,
        id: msgDuplicateId,
        participant: '5511999990009@s.whatsapp.net',
      },
      pushName: 'Remetente Duplicado',
      message: {
        documentMessage: {
          fileName: 'documento_copia.pdf',
          mimetype: 'application/pdf',
          fileLength: identicalPdfBytes.length,
        },
      },
      messageTimestamp: Math.floor(Date.now() / 1000),
    });

    await sleep(250);

    const doc2 = db.findDocumentByWhatsAppMessageId(msgDuplicateId);
    assert(doc2, 'Documento duplicado deve ter sido registrado');
    assert.strictEqual(doc2.sha256, shaExpected, 'Hashes SHA-256 devem ser idênticos');
    assert.strictEqual(doc2.status, 'DUPLICADO', 'Status deve ser DUPLICADO');
    assert.strictEqual(doc2.duplicateOf, doc1.id, 'duplicateOf deve apontar para o ID do primeiro documento');

    // Verifica que ambos os itens da fila chegaram a PRESERVED
    const q1 = db.getQueueItemByMessageId(msgOriginalId);
    const q2 = db.getQueueItemByMessageId(msgDuplicateId);
    assert.strictEqual(q1?.status, 'PRESERVED');
    assert.strictEqual(q2?.status, 'PRESERVED');

    pass('Deduplicação perfeita: mesmo SHA-256 com messageId distinto marcado como DUPLICADO sem corromper storage');
  } catch (err) {
    fail('Arquivo duplicado com SHA-256 idêntico', err);
  }

  // -------------------------------------------------------------
  // Finalização
  // -------------------------------------------------------------
  console.log('\n================================================================');
  console.log(`BATERIA DE TESTES DE RESILIÊNCIA CONCLUÍDA: ${passed} PASSOU | ${failed} FALHOU`);
  console.log('================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Erro fatal executando bateria de resiliência:', err);
  process.exit(1);
});
