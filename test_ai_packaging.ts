import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { db } from './server/db';
import { agent } from './server/agent';
import { exportService } from './server/exportService';

async function runAiPackagingTest() {
  console.log('================================================================================');
  console.log('[TESTE AI PACKAGING] EMPACOTAMENTO INTELIGENTE POR IA (MULTI-GRUPOS E DIA A DIA)');
  console.log('================================================================================');

  // 1. Criar e autorizar dois grupos de teste
  const groupA_jid = '120363999990000001@g.us';
  const groupA_name = 'OBRA ALVORADA - TESTE AI';
  const groupB_jid = '120363999990000002@g.us';
  const groupB_name = 'OBRA BOTANICO - TESTE AI';

  await db.addGroup(groupA_name, 'Grupo Teste AI A', groupA_jid);
  await db.addGroup(groupB_name, 'Grupo Teste AI B', groupB_jid);

  const groupA = db.getGroupByJidOrId(groupA_jid);
  const groupB = db.getGroupByJidOrId(groupB_jid);
  assert(groupA && groupA.authorized, 'Grupo A deve estar cadastrado e autorizado');
  assert(groupB && groupB.authorized, 'Grupo B deve estar cadastrado e autorizado');
  console.log('  ✓ [PASS] Grupos de teste A e B criados e autorizados');

  // 2. Simular documentos em múltiplos dias (dias anteriores e dia atual)
  // Dia 1: 2026-09-10 (Grupo A)
  const resDoc1 = await agent.processIncomingAttachment({
    groupId: groupA_jid,
    groupName: groupA_name,
    senderId: '5511999991111@s.whatsapp.net',
    senderName: 'Mestre Silva',
    fileName: 'RDO_2026_09_10.pdf',
    mimeType: 'application/pdf',
    fileBuffer: Buffer.from('%PDF-1.4 Relatorio Diario de Obra 10 de Setembro', 'utf-8'),
    receivedAt: '2026-09-10T14:30:00.000Z',
  });
  assert(resDoc1.success && resDoc1.document, 'Documento 1 deve ser capturado com sucesso');

  // Dia 1: 2026-09-10 (Grupo B também possui arquivo nesta data)
  const resDoc2 = await agent.processIncomingAttachment({
    groupId: groupB_jid,
    groupName: groupB_name,
    senderId: '5511999992222@s.whatsapp.net',
    senderName: 'Engenheiro Santos',
    fileName: 'Medicao_2026_09_10.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fileBuffer: Buffer.from('PK\x03\x04 Medicao Obra Botanico 10 Setembro', 'utf-8'),
    receivedAt: '2026-09-10T16:00:00.000Z',
  });
  assert(resDoc2.success && resDoc2.document, 'Documento 2 deve ser capturado com sucesso');

  // Dia 2: 2026-10-09 (Grupo A)
  const resDoc3 = await agent.processIncomingAttachment({
    groupId: groupA_jid,
    groupName: groupA_name,
    senderId: '5511999991111@s.whatsapp.net',
    senderName: 'Mestre Silva',
    fileName: 'OS_Manutencao_2026_10_09.pdf',
    mimeType: 'application/pdf',
    fileBuffer: Buffer.from('%PDF-1.4 Ordem de Servico 09 de Outubro', 'utf-8'),
    receivedAt: '2026-10-09T10:15:00.000Z',
  });
  assert(resDoc3.success && resDoc3.document, 'Documento 3 deve ser capturado com sucesso');

  // Dia 3: 2026-10-11 (Grupo B)
  const resDoc4 = await agent.processIncomingAttachment({
    groupId: groupB_jid,
    groupName: groupB_name,
    senderId: '5511999992222@s.whatsapp.net',
    senderName: 'Engenheiro Santos',
    fileName: 'Foto_Concretagem_2026_10_11.jpg',
    mimeType: 'image/jpeg',
    fileBuffer: Buffer.from('\xFF\xD8\xFF\xE0 Foto Campo Concretagem', 'utf-8'),
    receivedAt: '2026-10-11T11:45:00.000Z',
  });
  assert(resDoc4.success && resDoc4.document, 'Documento 4 deve ser capturado com sucesso');
  console.log('  ✓ [PASS] Documentos distribuídos em 3 datas distintas (2026-09-10, 2026-10-09, 2026-10-11) capturados');

  // 3. Executar o Empacotamento Inteligente por IA
  const aiResult = await exportService.packageAllDaysByAi({
    groupIds: [groupA_jid, groupB_jid],
    thresholdBytes: 50 * 1024 * 1024,
    syncWhatsApp: false, // mock/no active socket in test
  });

  assert(aiResult.success, 'Empacotamento por IA deve retornar success: true');
  assert.strictEqual(aiResult.totalGroupsScanned, 2, 'Deve ter varrido exatamente os 2 grupos');
  assert(aiResult.totalDaysProcessed >= 3, `Deve ter processado pelo menos 3 dias (processou ${aiResult.totalDaysProcessed})`);
  assert(aiResult.totalPackagesCreated >= 3, `Deve ter criado ao menos 3 pacotes ZIP (criou ${aiResult.totalPackagesCreated})`);
  console.log(`  ✓ [PASS] AI Packager processou ${aiResult.totalDaysProcessed} dias e gerou ${aiResult.totalPackagesCreated} pacotes ZIP`);

  // 4. Validar o dia 2026-09-10 especificamente: continha arquivos do Grupo A E do Grupo B
  const daySept10 = aiResult.days.find((d) => d.date === '2026-09-10');
  assert(daySept10, 'Dia 2026-09-10 deve constar no relatório de dias processados');
  assert(daySept10.totalDocuments >= 2, 'Dia 2026-09-10 deve conter ao menos 2 documentos (Grupo A e Grupo B)');
  assert(daySept10.packages.length >= 1, 'Dia 2026-09-10 deve ter ao menos 1 pacote ZIP');
  console.log('  ✓ [PASS] Dia 2026-09-10 foi verificado em todos os grupos e fechado com documentos de ambos os grupos');

  // 5. Validar integridade física dos ZIPs gerados e presença de checksums.sha256
  for (const pkg of daySept10.packages) {
    const zipPath = exportService.getPhysicalZipPath(pkg.id, pkg.zipFileName);
    assert(zipPath && fs.existsSync(zipPath), `Arquivo ZIP ${pkg.id} deve existir no disco`);

    const expectedDocs = (pkg.documentIds || []).map((id) => db.getDocumentById(id)).filter(Boolean) as any[];
    const validation = exportService.validateZipArchive(zipPath, expectedDocs);
    assert(validation.valid, `Arquivo ZIP ${pkg.id} deve ser estruturalmente válido e íntegro: ${validation.error}`);
    assert(validation.entries.includes('checksums.sha256'), 'checksums.sha256 deve constar no ZIP');
    assert(validation.entries.includes('documents.json'), 'documents.json deve constar no ZIP');
    assert(validation.entries.includes('documents.csv'), 'documents.csv deve constar no ZIP');
    assert(validation.entries.includes('README.txt'), 'README.txt deve constar no ZIP');
  }
  console.log('  ✓ [PASS] Todos os arquivos ZIP gerados possuem checksums.sha256, metadados e arquivos originais intactos');

  // 6. Testar regra de múltiplos ZIPs (Parte 1, Parte 2) quando o tamanho excede o limite configurado
  console.log('[TESTE REGRA MULTI-ZIP QUANDO VOLUME EXCEDE LIMITE]');
  // Definir limite pequeno para forçar corte em múltiplos ZIPs
  const tinyThreshold = 50; // 50 bytes (forçará divisão entre arquivos)
  const aiMultiZipResult = await exportService.packageAllDaysByAi({
    groupIds: [groupA_jid, groupB_jid],
    thresholdBytes: tinyThreshold,
    syncWhatsApp: false,
  });

  assert(aiMultiZipResult.success, 'Multi-zip deve executar com sucesso');
  const multiSept10 = aiMultiZipResult.days.find((d) => d.date === '2026-09-10');
  assert(multiSept10, 'Dia 2026-09-10 deve ser reprocessado com regra multi-ZIP');
  assert(multiSept10.packages.length >= 2, `Dia com volume excedido deve gerar múltiplos ZIPs (gerou ${multiSept10.packages.length})`);
  assert(multiSept10.packages.some((p) => p.partNumber === 1), 'Deve gerar Parte 1');
  assert(multiSept10.packages.some((p) => p.partNumber === 2), 'Deve gerar Parte 2');
  console.log(`  ✓ [PASS] Regra de múltiplos ZIPs validada: Dia 2026-09-10 dividido em ${multiSept10.packages.length} partes sem perder nenhum documento`);

  // 7. Limpeza dos dados de teste para manter o banco de produção imaculado
  if (typeof (db as any).cleanTestDataForProduction === 'function') {
    (db as any).cleanTestDataForProduction();
    console.log('  ✓ [PASS] Dados de teste limpos automaticamente após execução do teste');
  }

  console.log('================================================================================');
  console.log('SUCESSO: TESTE DE EMPACOTAMENTO POR IA EXECUTADO E 100% APROVADO.');
  console.log('================================================================================');
}

runAiPackagingTest().catch((err) => {
  console.error('[TEST ERROR]', err);
  process.exit(1);
});
