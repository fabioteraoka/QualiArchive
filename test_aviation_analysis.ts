import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { db } from './server/db';
import { storage } from './server/storage';
import { agent } from './server/agent';
import { aviationAnalysisQueue } from './server/aviationAnalysisQueue';
import { extractAviationText } from './server/aviationTextExtractor';
import { classifyAviationDocument, sanitizeWindowsFileName } from './server/aviationClassifier';
import { DocumentRecord } from './src/types';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ [FAIL] ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ [PASS] ${message}`);
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runAviationAnalysisTests() {
  console.log('================================================================================');
  console.log('[TESTE DE ANÁLISE E NOMENCLATURA AERONÁUTICA - FASE 1]');
  console.log('Princípio: First preserve; understanding comes later.');
  console.log('================================================================================');

  const testGroupJid = '120363999999999999@g.us';
  const testGroupName = 'GRUPO TESTE AERONAUTICA';

  // 0. Limpeza prévia e preparação de grupo de teste
  if (db.cleanTestDataForProduction) {
    db.cleanTestDataForProduction();
  }
  const group = await db.addGroup(testGroupName, 'Grupo de testes da análise aeronáutica', testGroupJid);
  assert(Boolean(group), 'Grupo de teste autorizado na Whitelist com sucesso');

  // --------------------------------------------------------------------------------
  // TESTE 1: SANITIZAÇÃO RIGOROSA PARA WINDOWS
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 1] SANITIZAÇÃO DE NOMES PARA WINDOWS ---');
  const illegalName = 'PR-GUO:OS*45<872>|VALVE?.pdf';
  const sanitizedIllegal = sanitizeWindowsFileName(illegalName);
  assert(!/[\\/:*?"<>|]/.test(sanitizedIllegal), `Nome sem caracteres ilegais do Windows: '${sanitizedIllegal}'`);

  const reservedName = 'CON.pdf';
  const sanitizedReserved = sanitizeWindowsFileName(reservedName);
  assert(!/^CON\.pdf$/i.test(sanitizedReserved), `Nome reservado 'CON' contornado com segurança: '${sanitizedReserved}'`);

  const veryLongName = 'A'.repeat(200) + '.pdf';
  const sanitizedLong = sanitizeWindowsFileName(veryLongName, 120);
  assert(sanitizedLong.length <= 120, `Comprimento limitado a 120 chars (real: ${sanitizedLong.length})`);
  assert(sanitizedLong.endsWith('.pdf'), 'Extensão original .pdf preservada no corte de tamanho');

  // --------------------------------------------------------------------------------
  // TESTE 2: EXTRAÇÃO DETERMINÍSTICA E CLASSIFICAÇÃO DE DOCUMENTO AERONÁUTICO
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 2] EXTRAÇÃO E CLASSIFICAÇÃO DETERMINÍSTICA (TEXTO) ---');
  const aviationSampleText = `
    ORDEM DE SERVIÇO Nº OS-2026-9182
    Data: 2026-09-15
    Operador: TÁXI AÉREO IMPACTO
    Aeronave: Embraer Phenom 300
    Matrícula: PR-GUO
    MSN: 50500124
    Sistema: Sistema Hidráulico
    P/N: 458-9201-01
    Component S/N: HYD-998231
    Discrepância: Vazamento no atuador do freio direito detectado durante inspeção pré-voo.
    Ação corretiva: Substituição do anel de vedação (O-ring) e sangria do sistema hidráulico.
  `;

  const sampleBuffer = Buffer.from(aviationSampleText, 'utf-8');
  const textExtract = extractAviationText(sampleBuffer, 'relatorio_campo.txt', 'text/plain');
  assert(textExtract.hasExtractableText, 'Texto legível extraído com sucesso');
  assert(textExtract.text.includes('PR-GUO'), 'Matrícula PR-GUO encontrada no texto extraído');

  const classification = classifyAviationDocument(
    textExtract.text,
    'relatorio_campo.txt',
    'text/plain',
    '2026-09-15T10:00:00.000Z'
  );

  assert(classification.status === 'COMPLETED', `Classificação conclusiva: status=${classification.status}`);
  assert(classification.confidence === 'HIGH', `Nível de confiança alto: ${classification.confidence}`);
  assert(classification.aviationData?.aircraftRegistration === 'PR-GUO', 'Matrícula PR-GUO extraída com precisão');
  assert(classification.aviationData?.aircraftManufacturer === 'Embraer', 'Fabricante Embraer identificado');
  assert(classification.aviationData?.aircraftModel === 'Phenom 300', 'Modelo Phenom 300 identificado');
  assert(classification.aviationData?.aircraftSerialNumber === '50500124', 'MSN da aeronave distinguido de P/N');
  assert(classification.aviationData?.partNumber === '458-9201-01', 'P/N do componente extraído');
  assert(classification.aviationData?.recordId === '2026-9182', 'Registro de OS extraído');
  assert(classification.aviationData?.systemOrComponent?.includes('Hidráulico') === true, 'Sistema Hidráulico detectado');
  assert(Boolean(classification.suggestedFileName), `Nome sugerido gerado: '${classification.suggestedFileName}'`);
  assert(classification.suggestedFileName.includes('PR-GUO'), 'Nome sugerido contém a matrícula');
  assert(classification.evidence.length >= 3, `Evidências textuais registradas: ${classification.evidence.length} evidências`);

  // --------------------------------------------------------------------------------
  // TESTE 3: PRESERVAÇÃO ESTRITA, SHA-256 E CAPTURA NÃO-BLOQUEANTE
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 3] CAPTURA NÃO-BLOQUEANTE E PRESERVAÇÃO DE BYTES ---');
  const initialHash = storage.computeSha256(sampleBuffer);

  const captureStart = Date.now();
  const captureResult = await agent.processIncomingAttachment({
    groupId: testGroupJid,
    groupName: testGroupName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Mecânico Chefe',
    fileName: 'os_hidraulica_original.txt',
    mimeType: 'text/plain',
    fileBuffer: sampleBuffer,
    whatsappMessageId: `wamid_test_aero_${Date.now()}`,
  });
  const captureDuration = Date.now() - captureStart;

  assert(captureResult.success, 'Captura via WhatsApp concluída com sucesso');
  assert(captureDuration < 500, `Captura instantânea e não bloqueada pela análise (${captureDuration}ms)`);

  const doc = captureResult.document!;
  assert(doc.sha256 === initialHash, 'SHA-256 no banco é idêntico ao buffer recebido');

  // Aguarda processamento da fila de análise assíncrona
  console.log('  Aguardando ciclo da fila de análise aeronáutica assíncrona...');
  let analyzedDoc: DocumentRecord | undefined;
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    analyzedDoc = db.getDocumentById(doc.id);
    if (analyzedDoc?.analysisStatus === 'COMPLETED' || analyzedDoc?.analysisStatus === 'INCONCLUSIVE') {
      break;
    }
  }

  assert(analyzedDoc?.analysisStatus === 'COMPLETED', `Análise assíncrona completada em segundo plano: ${analyzedDoc?.analysisStatus}`);
  assert(Boolean(analyzedDoc?.suggestedFileName), `suggestedFileName persistido no banco: ${analyzedDoc?.suggestedFileName}`);
  assert(analyzedDoc?.suggestedFileName !== analyzedDoc?.originalFileName, 'suggestedFileName é mais descritivo que o original');

  // VALIDAÇÃO CRÍTICA DE INTEGRIDADE: O arquivo físico em disco não foi modificado em nenhum byte!
  const physicalPath = analyzedDoc!.physicalPath!;
  assert(fs.existsSync(physicalPath), `Arquivo físico existe no caminho oficial: ${physicalPath}`);
  const diskBuffer = fs.readFileSync(physicalPath);
  const diskHash = storage.computeSha256(diskBuffer);

  assert(diskHash === initialHash, 'INTEGRIDADE CONFIRMADA: SHA-256 do arquivo em disco permanece 100% idêntico');
  assert(diskBuffer.equals(sampleBuffer), 'INTEGRIDADE CONFIRMADA: Todos os bytes do arquivo físico estão inalterados');
  assert(analyzedDoc!.originalFileName === 'os_hidraulica_original.txt', 'Nome original preservado intacto nos metadados');

  // --------------------------------------------------------------------------------
  // TESTE 4: ARQUIVOS ILEGÍVEIS, RUÍDO E BINÁRIOS (STATUS INCONCLUSIVE)
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 4] ARQUIVOS ILEGÍVEIS / RUÍDO / SEM DADOS (INCONCLUSIVE) ---');
  const noiseBuffer = Buffer.from([0x00, 0xff, 0x12, 0x34, 0xaa, 0xbb, 0xcc, 0xdd, 0xee]);
  const noiseDocResult = await agent.processIncomingAttachment({
    groupId: testGroupJid,
    groupName: testGroupName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Mecânico',
    fileName: 'dados_binarios_desconhecidos.bin',
    mimeType: 'application/octet-stream',
    fileBuffer: noiseBuffer,
    whatsappMessageId: `wamid_test_noise_${Date.now()}`,
  });

  assert(noiseDocResult.success, 'Documento com ruído preservado com sucesso');
  const noiseDoc = noiseDocResult.document!;

  for (let i = 0; i < 20; i++) {
    await sleep(200);
    const checked = db.getDocumentById(noiseDoc.id);
    if (checked?.analysisStatus === 'INCONCLUSIVE' || checked?.analysisStatus === 'COMPLETED') {
      break;
    }
  }

  const finalNoiseDoc = db.getDocumentById(noiseDoc.id)!;
  assert(finalNoiseDoc.analysisStatus === 'INCONCLUSIVE', `Documento binário marcado como INCONCLUSIVE: ${finalNoiseDoc.analysisStatus}`);
  assert(
    finalNoiseDoc.suggestedFileName === finalNoiseDoc.originalFileName,
    'Nome sugerido mantém o nome original sem inventar dados artificiais'
  );

  // --------------------------------------------------------------------------------
  // TESTE 5: PREVENÇÃO DE DUPLICIDADES NA FILA
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 5] PREVENÇÃO DE DUPLICIDADES NA FILA DE ANÁLISE ---');
  const firstEnqueue = await aviationAnalysisQueue.enqueue(doc.id, doc.originalFileName);
  const secondEnqueue = await aviationAnalysisQueue.enqueue(doc.id, doc.originalFileName);

  assert(firstEnqueue?.documentId === doc.id, 'Primeiro enfileiramento registrado');
  assert(secondEnqueue?.documentId === doc.id, 'Segundo enfileiramento retorna o mesmo item sem duplicar no SQLite');

  const queueItems = db.getAnalysisQueueItems ? db.getAnalysisQueueItems() : [];
  const countForDoc = queueItems.filter((q) => q.documentId === doc.id).length;
  assert(countForDoc === 1, `Apenas 1 registro na fila para o documento ${doc.id} (total: ${countForDoc})`);

  // --------------------------------------------------------------------------------
  // TESTE 6: RECUPERAÇÃO DA FILA APÓS REINICIALIZAÇÃO (CRASH RECOVERY)
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 6] RECUPERAÇÃO DA FILA APÓS REINICIALIZAÇÃO ---');
  // Simula uma tarefa que estava em PROCESSING quando o servidor parou abruptamente
  if (db.updateAnalysisQueueItem) {
    await db.updateAnalysisQueueItem(doc.id, {
      status: 'PROCESSING',
      attempts: 1,
    });
  }

  const recoveryResult = await aviationAnalysisQueue.recoverAndProcessQueue();
  assert(recoveryResult.recoveredCount >= 1, `Tarefas em PROCESSING recuperadas para PENDING: ${recoveryResult.recoveredCount}`);

  await sleep(600);
  const recoveredDoc = db.getDocumentById(doc.id);
  assert(recoveredDoc?.analysisStatus === 'COMPLETED', 'Documento processado com êxito após recuperação da fila');

  // --------------------------------------------------------------------------------
  // TESTE 7: COMPATIBILIDADE COM REGISTROS ANTIGOS
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 7] COMPATIBILIDADE COM REGISTROS ANTIGOS ---');
  // Insere um registro simulando versão antiga sem campos de análise
  const legacyDocId = 'DOC-LEGACY-001';
  await db.insertDocument({
    id: legacyDocId,
    source: 'WHATSAPP',
    groupId: testGroupJid,
    groupName: testGroupName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Antigo',
    originalFileName: 'relatorio_antigo_sem_analise.pdf',
    storedFileName: 'relatorio_antigo_sem_analise.pdf',
    mimeType: 'application/pdf',
    extension: 'pdf',
    sizeBytes: 1024,
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    storagePath: 'temp/legado.pdf',
    status: 'CAPTURADO',
    documentType: 'DOCUMENTO_GERAL',
    documentNumber: null,
    identificationStatus: 'PENDENTE',
    identificationMethod: 'NAO_APLICADO',
    identificationConfidence: 0.0,
    receivedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    capturedAt: new Date().toISOString(),
  });

  const readLegacy = db.getDocumentById(legacyDocId);
  assert(Boolean(readLegacy), 'Registro legado lido com sucesso sem exceções de schema');
  assert(readLegacy?.analysisStatus === undefined || readLegacy?.analysisStatus === null, 'Campos ausentes não quebram leitura');

  // --------------------------------------------------------------------------------
  // TESTE 8: LIMPEZA DE ARTEFATOS DE TESTE
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 8] LIMPEZA AUTOMÁTICA DE DADOS DE TESTE ---');
  if (db.cleanTestDataForProduction) {
    const cleanResult = db.cleanTestDataForProduction();
    assert(cleanResult.deletedGroupsCount >= 1, `Grupos de teste limpos: ${cleanResult.deletedGroupsCount}`);
  }
  await db.deleteDocument(legacyDocId);

  console.log('================================================================================');
  console.log('SUCESSO TOTAL: TODOS OS 8 BLOCOS DE TESTES AERONÁUTICOS APROVADOS COM ÊXITO!');
  console.log('================================================================================');
}

runAviationAnalysisTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('Falha nos testes aeronáuticos:', err);
    process.exit(1);
  });
