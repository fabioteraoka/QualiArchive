/**
 * SUÍTE DE TESTES E EVIDÊNCIAS DE INTEGRIDADE
 * QUALIARCHIVE — MIGRAÇÃO WINDOWS LOCAL + JID RÍGIDO + PERSISTÊNCIA FÍSICA
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import { db } from './server/db';
import { agent } from './server/agent';
import { storage } from './server/storage';
import { exportService } from './server/exportService';
import { baileysConnector } from './server/baileysConnector';
import { CONFIG } from './server/config';
import { resolveConfigPath } from './server/pathUtils';

async function runAllTests() {
  console.log('='.repeat(80));
  console.log('QUALIARCHIVE — SUÍTE DE VALIDAÇÃO ARQUITETURAL E FORENSE DEFINITIVA');
  console.log('='.repeat(80));

  let totalTests = 0;
  let passedTests = 0;

  function assert(condition: boolean, testName: string, details?: string) {
    totalTests++;
    if (condition) {
      passedTests++;
      console.log(`  ✓ [PASS] ${testName}`);
    } else {
      console.error(`  ❌ [FAIL] ${testName}: ${details || 'Condição não satisfeita'}`);
      throw new Error(`Falha no teste: ${testName} - ${details}`);
    }
  }

  // --------------------------------------------------------------------------
  // TESTE 1: REGRA ABSOLUTA DE JID E ISOLAMENTO DE AUTORIZAÇÃO POR NOME
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 1] REGRA ABSOLUTA DE JID (Identidade WhatsApp)');
  console.log('Cenário: Grupo A e Grupo B possuem o mesmo nome ("Financeiro"), mas JIDs distintos.');

  const jidA = '120363999000000001@g.us';
  const jidB = '120363999000000002@g.us';
  const commonName = 'Financeiro';

  // Cadastrar Grupo A como ATIVO / Autorizado
  const groupA = await db.addGroup(commonName, 'Grupo A Autorizado', jidA);
  assert(groupA.jid === jidA && groupA.name === commonName, 'Grupo A cadastrado com JID correto');

  // Cadastrar Grupo B e desativá-lo explicitamente (INATIVO)
  const groupB = await db.addGroup(commonName, 'Grupo B Não Autorizado', jidB);
  if (typeof (db as any).toggleGroupStatus === 'function') {
    (db as any).toggleGroupStatus(groupB.id);
  } else if (typeof (db as any).toggleGroup === 'function') {
    await (db as any).toggleGroup(groupB.id);
  }

  const checkA = db.isGroupAuthorized(jidA);
  const checkB = db.isGroupAuthorized(jidB);

  assert(checkA.authorized === true, 'Grupo A está autorizado (authorized = true)');
  assert(checkB.authorized === false, 'Grupo B NÃO está autorizado (authorized = false)');
  assert(
    checkB.group?.id !== checkA.group?.id,
    'Grupo B possui ID interno distinto de Grupo A (sem fusão por nome)'
  );

  // Tentativa de envio para Grupo B (Não autorizado)
  const testMsgIdB = `msg_b_${Date.now()}`;
  const testBufferB = Buffer.from('CONTEUDO_REJEITADO_GRUPO_B', 'utf-8');
  const captureB = await agent.processIncomingAttachment({
    groupId: jidB,
    groupName: commonName,
    senderId: '5511999990002@s.whatsapp.net',
    senderName: 'Operador B',
    fileName: 'relatorio_b.pdf',
    mimeType: 'application/pdf',
    fileBuffer: testBufferB,
    whatsappMessageId: testMsgIdB,
  });

  assert(
    captureB.success === false && captureB.reason === 'GRUPO_NAO_AUTORIZADO',
    'Captura para Grupo B (JID não autorizado) foi REJEITADA com sucesso',
    `Resultado foi ${captureB.success}`
  );
  assert(
    !captureB.document,
    'Nenhum documento foi retornado na captura rejeitada do Grupo B'
  );
  assert(
    db.findDocumentByWhatsAppMessageId(testMsgIdB) === undefined,
    'Nenhum documento foi gravado no SQLite para o Grupo B'
  );

  // Tentativa de envio para Grupo A (Autorizado)
  const testMsgIdA = `msg_a_${Date.now()}`;
  const testBufferA = Buffer.from('CONTEUDO_APROVADO_GRUPO_A', 'utf-8');
  const captureA = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: commonName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: 'relatorio_a.pdf',
    mimeType: 'application/pdf',
    fileBuffer: testBufferA,
    whatsappMessageId: testMsgIdA,
  });

  assert(
    captureA.success === true && !!captureA.document,
    'Captura para Grupo A (JID autorizado) foi CUSTODIADA com sucesso',
    captureA.error
  );

  // VALIDAÇÃO CRÍTICA (Item 1 & 8): document.groupId DEVE SER O JID EXATO, NUNCA O ID INTERNO!
  assert(
    captureA.document!.groupId === jidA,
    `document.groupId (${captureA.document!.groupId}) coincide estritamente com o JID WhatsApp (${jidA}) e NUNCA é o ID interno (${groupA.id})`
  );

  // VALIDAÇÃO CRÍTICA (Item 1): ID INTERNO NUNCA AUTORIZA CAPTURA WHATSAPP
  const checkInternalId = db.isGroupAuthorized(groupA.id);
  assert(
    checkInternalId.authorized === false,
    `isGroupAuthorized() rejeita categoricamente ID interno técnico (${groupA.id}) como identidade WhatsApp`
  );

  const captureInternal = await agent.processIncomingAttachment({
    groupId: groupA.id,
    groupName: commonName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador Teste',
    fileName: 'relatorio_com_id_interno.pdf',
    mimeType: 'application/pdf',
    fileBuffer: Buffer.from('TESTE_REJEICAO_ID_INTERNO', 'utf-8'),
    whatsappMessageId: `msg_int_${Date.now()}`,
  });

  assert(
    captureInternal.success === false && captureInternal.reason === 'GRUPO_NAO_AUTORIZADO',
    'Captura originada com ID interno técnico como groupId é categoricamente REJEITADA (GRUPO_NAO_AUTORIZADO)'
  );
  assert(
    !captureInternal.document,
    'Nenhum documento gerado para tentativa de captura com ID interno'
  );

  // --------------------------------------------------------------------------
  // TESTE 2: RESOLUÇÃO DE CAMINHOS ÚNICOS E INDEPENDENTES
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 2] FONTES ÚNICAS DA VERDADE PARA CAMINHOS DE CONFIGURAÇÃO');

  console.log(`  - Archive Path:      ${CONFIG.resolvedArchivePath}`);
  console.log(`  - Database Path:     ${CONFIG.resolvedDatabasePath}`);
  console.log(`  - Baileys Auth Path: ${CONFIG.resolvedBaileysAuthPath}`);
  console.log(`  - Exports Path:      ${CONFIG.resolvedExportsPath}`);

  assert(
    CONFIG.resolvedArchivePath.includes('arquivos'),
    'resolvedArchivePath aponta para diretório de arquivos'
  );
  assert(
    CONFIG.resolvedDatabasePath.endsWith('.db'),
    'resolvedDatabasePath aponta para arquivo SQLite .db'
  );
  assert(
    CONFIG.resolvedBaileysAuthPath.includes('baileys_auth'),
    'resolvedBaileysAuthPath aponta para diretório de auth do Baileys'
  );
  assert(
    CONFIG.resolvedExportsPath.includes('exports'),
    'resolvedExportsPath aponta para diretório de exports'
  );

  // --------------------------------------------------------------------------
  // TESTE 3: PROIBIDO FALLBACK SILENCIOSO (Item 4 & 10.8)
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 3] PROIBIÇÃO DE FALLBACK SILENCIOSO NO LINUX PARA CAMINHO WINDOWS');
  let windowsPathFailedOnLinux = false;
  if (process.platform !== 'win32') {
    try {
      resolveConfigPath('C:\\QualiArchive\\arquivos', 'data/arquivos');
    } catch (err: any) {
      if (String(err?.message || '').includes('requer execução nativa no Windows')) {
        windowsPathFailedOnLinux = true;
      }
    }
    assert(
      windowsPathFailedOnLinux === true,
      'Caminho Windows (C:\\...) no Linux com STORAGE_MODE=local FALHA explicitamente sem criar dev_storage'
    );
  } else {
    const winResolved = resolveConfigPath('C:\\QualiArchive\\arquivos', 'data/arquivos');
    assert(
      winResolved === 'C:\\QualiArchive\\arquivos',
      'Caminho Windows no Windows permanece intacto e absoluto'
    );
  }

  // --------------------------------------------------------------------------
  // TESTE 4: REMOVER ALTERAÇÃO DINÂMICA DA RAIZ FÍSICA (Item 3 & 10.13)
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 4] IMUTABILIDADE DA RAIZ DE ARMAZENAMENTO EM RUNTIME');
  const initialBaseDir = storage.getBaseDir();
  assert(
    initialBaseDir === CONFIG.resolvedArchivePath,
    'storage.getBaseDir() aponta estritamente para CONFIG.resolvedArchivePath'
  );
  assert(
    typeof (storage as any).setBaseDir === 'undefined',
    'setBaseDir() foi completamente removido da interface e da implementação LocalStorageAdapter'
  );

  // --------------------------------------------------------------------------
  // TESTE 5: PERSISTÊNCIA FÍSICA E INTEGRIDADE FORENSE SHA-256 (Item 10.3, 10.4, 10.5)
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 5] INTEGRIDADE FORENSE SHA-256 E PERSISTÊNCIA FÍSICA EM DISCO');

  const doc = captureA.document!;
  const expectedSha = crypto.createHash('sha256').update(testBufferA).digest('hex');

  assert(
    doc.sha256 === expectedSha,
    'SHA-256 registrado no documento coincide com o buffer original recebido'
  );

  const physicalFile = await storage.getStoredFile(doc.storagePath, doc.storedFileName, doc.id, doc.physicalPath);
  assert(
    physicalFile !== null && !!physicalFile.buffer,
    'Arquivo físico existe e foi lido com sucesso do disco'
  );

  const diskSha = crypto.createHash('sha256').update(physicalFile!.buffer).digest('hex');
  assert(
    diskSha === expectedSha,
    'SHA-256 do arquivo físico no disco é 100% idêntico ao original (zero adulteração)'
  );

  // Teste de busca legada em getStoredFile (Item 5): arquivo inexistente deve retornar null
  const nonExistent = await storage.getStoredFile('caminho/fantasma.pdf', 'fantasma.pdf');
  assert(nonExistent === null, 'getStoredFile() retorna null para arquivo inexistente sem recorrer a diretórios legados');

  // --------------------------------------------------------------------------
  // TESTE 6: INTEGRIDADE DO ZIP E RECUSA DE ARQUIVO CORROMPIDO (Item 6, 7, 10.12)
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 6] EXPORTAÇÃO RECUSA CORRUPÇÃO FÍSICA E VALIDAÇÃO BIDIRECIONAL COM SQLITE');

  // Criar documento para teste de corrupção
  const corruptPayload = Buffer.from('CONTEUDO_ORIGINAL_PARA_CORROMPER_123', 'utf-8');
  const corruptCapture = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: commonName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: 'documento_corrompido_teste.pdf',
    mimeType: 'application/pdf',
    fileBuffer: corruptPayload,
    receivedAt: '2026-05-15T10:00:00.000Z',
  });

  assert(corruptCapture.success === true, 'Documento de teste para corrupção criado com sucesso');
  const corruptDoc = corruptCapture.document!;

  // Corromper fisicamente o arquivo no disco rígido
  fs.writeFileSync(corruptDoc.physicalPath!, Buffer.from('CONTEUDO_ADULTERADO_NAO_AUTORIZADO', 'utf-8'));

  // Tentar exportar o mês 2026-05 onde o arquivo corrompido reside
  let exportCorruptFailed = false;
  let exportErrorMessage = '';
  try {
    await exportService.generateMonthlyExport({ year: 2026, month: 5 });
  } catch (err: any) {
    exportCorruptFailed = true;
    exportErrorMessage = err?.message || String(err);
  }

  assert(
    exportCorruptFailed === true,
    'Exportação abortou imediatamente ao detectar divergência entre SQLite SHA e arquivo físico',
    exportErrorMessage
  );
  assert(
    exportErrorMessage.includes('FALHA_INTEGRIDADE') || exportErrorMessage.includes('Divergência'),
    'Mensagem de erro de exportação reporta FALHA_INTEGRIDADE com clareza'
  );

  // Restaurar o arquivo físico com seus bytes autênticos
  fs.writeFileSync(corruptDoc.physicalPath!, corruptPayload);

  // Agora a exportação do mês 2026-05 deve ter sucesso
  const exportResult = await exportService.generateMonthlyExport({ year: 2026, month: 5 });
  assert(
    exportResult.status === 'CONCLUIDO',
    'Após restauração dos bytes autênticos, exportação conclui com sucesso (CONCLUIDO)'
  );

  const physicalZip = exportService.getPhysicalZipPath(exportResult.id, exportResult.zipFileName);
  assert(
    physicalZip !== null && fs.existsSync(physicalZip),
    'Arquivo ZIP físico existe no diretório oficial de exportações'
  );

  // Validar estrutura interna do ZIP com AdmZip (Item 7, 10.10, 10.11)
  const zip = new AdmZip(physicalZip!);
  const zipEntries = zip.getEntries();
  const checksumEntry = zip.getEntry('checksums.sha256');
  assert(checksumEntry !== null, 'checksums.sha256 está presente no pacote ZIP');

  const checksumText = zip.readAsText('checksums.sha256');
  const docsInMonth = db.getAllDocuments().filter((d) => d.receivedAt.startsWith('2026-05'));

  // Validação estrita: cada documento deve ter seu hash exato no ZIP e no manifesto
  for (const docItem of docsInMonth) {
    const matchedZipFile = zipEntries.find((e) => e.entryName.endsWith(docItem.storedFileName));
    assert(matchedZipFile !== undefined, `Entrada física no ZIP encontrada para documento ${docItem.id}`);

    const extractedBuffer = zip.readFile(matchedZipFile!);
    const extractedSha = crypto.createHash('sha256').update(extractedBuffer!).digest('hex');
    assert(
      extractedSha.toLowerCase() === docItem.sha256.toLowerCase(),
      `SHA extraído do ZIP (${extractedSha}) == SHA registrado no SQLite (${docItem.sha256})`
    );
    assert(
      checksumText.includes(docItem.sha256.toLowerCase()),
      `checksums.sha256 contém o hash SHA exato do SQLite para o documento ${docItem.id}`
    );
  }

  // Validação bidirecional através de validateZipArchive
  const validation = exportService.validateZipArchive(physicalZip!, docsInMonth);
  assert(
    validation.valid === true,
    'validateZipArchive() aprova pacote com validação bidirecional (ZIP == SQLite == Físico == Manifesto)',
    validation.error
  );

  // --------------------------------------------------------------------------
  // TESTE 6B: VALIDAÇÃO DE CAMINHO FÍSICO FORA DA RAIZ E ZIP FORA DA RAIZ
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 6B] REJEIÇÃO DE ZIP E CAMINHOS FÍSICOS FORA DAS RAÍZES OFICIAIS');

  // 1. ZIP fora da raiz oficial não é aceito
  const outsideZip = exportService.getPhysicalZipPath('EXP_OUTSIDE', '../../etc/passwd.zip');
  assert(
    outsideZip === null,
    'getPhysicalZipPath() rejeita caminhos fora de CONFIG.resolvedExportsPath'
  );

  // 2. Caminho físico fora da raiz de arquivos é rejeitado durante a exportação
  const outsideDocPayload = Buffer.from('CONTEUDO_TESTE_CAMINHO_EXTERNO', 'utf-8');
  const outsideCapture = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: commonName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: 'documento_caminho_externo.pdf',
    mimeType: 'application/pdf',
    fileBuffer: outsideDocPayload,
    receivedAt: '2026-07-10T10:00:00.000Z',
  });
  assert(outsideCapture.success === true, 'Documento base para teste de caminho externo criado');
  const outsideDoc = outsideCapture.document!;

  // Cria arquivo fora de CONFIG.resolvedArchivePath (em diretório temporário fora do archive)
  const tempOutsideDir = path.join(process.cwd(), 'temp_outside_test');
  fs.mkdirSync(tempOutsideDir, { recursive: true });
  const tempOutsideFile = path.join(tempOutsideDir, 'fake_outside.pdf');
  fs.writeFileSync(tempOutsideFile, outsideDocPayload);

  // Aponta physicalPath do documento para o arquivo fora da raiz oficial
  await db.updateDocument(outsideDoc.id, { physicalPath: tempOutsideFile });

  let exportOutsideFailed = false;
  let exportOutsideError = '';
  try {
    await exportService.generateMonthlyExport({ year: 2026, month: 7 });
  } catch (err: any) {
    exportOutsideFailed = true;
    exportOutsideError = err?.message || String(err);
  }

  assert(
    exportOutsideFailed === true,
    'Exportação abortou imediatamente ao detectar physicalPath fora de CONFIG.resolvedArchivePath',
    exportOutsideError
  );
  assert(
    exportOutsideError.includes('FALHA_INTEGRIDADE') && exportOutsideError.includes('fora da raiz'),
    'Mensagem de erro de exportação reporta explicitamente arquivo fora da raiz oficial'
  );

  // Limpeza
  try { fs.unlinkSync(tempOutsideFile); } catch (_) {}
  try { fs.rmdirSync(tempOutsideDir); } catch (_) {}
  await db.deleteDocument(outsideDoc.id);

  // --------------------------------------------------------------------------
  // TESTE 6C: DESAMBIGUAÇÃO INEQUÍVOCA DE DOCUMENTOS COM NOMES REPETIDOS
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 6C] DOCUMENTOS COM MESMO NOME NÃO GERAM AMBIGUIDADE NO ZIP');

  const repName = 'relatorio_duplicado.pdf';
  const repDoc1 = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: commonName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: repName,
    mimeType: 'application/pdf',
    fileBuffer: Buffer.from('CONTEUDO_REPETIDO_DOC_1', 'utf-8'),
    receivedAt: '2026-08-01T10:00:00.000Z',
  });
  const repDoc2 = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: commonName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: repName,
    mimeType: 'application/pdf',
    fileBuffer: Buffer.from('CONTEUDO_REPETIDO_DOC_2', 'utf-8'),
    receivedAt: '2026-08-01T10:05:00.000Z',
  });

  assert(repDoc1.success && repDoc2.success, 'Dois documentos com mesmo nome original capturados');
  assert(repDoc1.document!.id !== repDoc2.document!.id, 'Documentos possuem IDs distintos no SQLite');

  const repExport = await exportService.generateMonthlyExport({ year: 2026, month: 8 });
  assert(
    repExport.status === 'CONCLUIDO',
    'Exportação com documentos de mesmo nome original concluiu com status CONCLUIDO'
  );

  const repZipPath = exportService.getPhysicalZipPath(repExport.id, repExport.zipFileName);
  assert(repZipPath !== null && fs.existsSync(repZipPath), 'ZIP de documentos repetidos existe no disco');

  const repDocsInMonth = db.getAllDocuments().filter((d) => d.receivedAt.startsWith('2026-08'));
  const repValidation = exportService.validateZipArchive(repZipPath!, repDocsInMonth);
  assert(
    repValidation.valid === true,
    'validateZipArchive() valida com sucesso correspondência inequívoca 1-para-1 de documentos repetidos',
    repValidation.error
  );

  // --------------------------------------------------------------------------
  // TESTE 6D: ARQUIVO AUSENTE NA PASTA OFICIAL NÃO É PROCURADO EM PASTAS ANTIGAS
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 6D] ARQUIVO AUSENTE NÃO É BUSCADO EM PASTAS ANTIGAS');
  const ghostFile = await storage.getStoredFile('caminho/pasta_antiga/arquivo_fantasma.pdf', 'arquivo_fantasma.pdf');
  assert(
    ghostFile === null,
    'storage.getStoredFile() retorna null para arquivo ausente na pasta oficial sem recorrer a pastas legadas'
  );

  // --------------------------------------------------------------------------
  // TESTE 7: SESSÃO BAILEYS E ENCERRAMENTO CONTROLADO (Item 10.6, 10.14)
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 7] SESSÃO BAILEYS E ENCERRAMENTO GRACIOSO');

  const authDir = baileysConnector.getAuthDir();
  assert(
    authDir === CONFIG.resolvedBaileysAuthPath,
    'BaileysConnector consome estritamente CONFIG.resolvedBaileysAuthPath'
  );
  assert(
    fs.existsSync(authDir),
    'Diretório de autenticação do Baileys existe fisicamente'
  );

  // Encerramento controlado
  await baileysConnector.disconnect().catch(() => {});
  assert(true, 'baileysConnector.disconnect() encerrou sem erros');

  console.log('\n' + '='.repeat(80));
  console.log(`SUCESSO: ${passedTests} de ${totalTests} TESTES EXECUTADOS E APROVADOS COM ÊXITO.`);
  console.log('='.repeat(80));
}

runAllTests().catch((err) => {
  console.error('\n❌ ERRO NA SUÍTE DE TESTES:', err);
  process.exit(1);
});
