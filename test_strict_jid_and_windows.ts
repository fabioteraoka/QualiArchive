/**
 * SUÍTE DE TESTES E EVIDÊNCIAS DE INTEGRIDADE
 * QUALIARCHIVE — MIGRAÇÃO WINDOWS LOCAL + JID RÍGIDO + PERSISTÊNCIA FÍSICA
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { db } from './server/db';
import { agent } from './server/agent';
import { storage } from './server/storage';
import { exportService } from './server/exportService';
import { baileysConnector } from './server/baileysConnector';
import { CONFIG } from './server/config';
import { resolveConfigPath } from './server/pathUtils';

async function runAllTests() {
  console.log('='.repeat(80));
  console.log('QUALIARCHIVE — SUÍTE DE VALIDAÇÃO ARQUITETURAL E FORENSE');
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
  const testBufferB = Buffer.from('CONTEUDO_REJEITADO_GRUPO_B', 'utf-8');
  const captureB = await agent.processIncomingAttachment({
    groupId: jidB,
    groupName: commonName,
    senderId: '5511999990002@s.whatsapp.net',
    senderName: 'Operador B',
    fileName: 'relatorio_b.pdf',
    mimeType: 'application/pdf',
    fileBuffer: testBufferB,
  });

  assert(
    captureB.success === false && captureB.reason === 'GRUPO_NAO_AUTORIZADO',
    'Captura para Grupo B (JID não autorizado) foi REJEITADA com sucesso',
    `Resultado foi ${captureB.success}`
  );

  // Tentativa de envio para Grupo A (Autorizado)
  const testBufferA = Buffer.from('CONTEUDO_APROVADO_GRUPO_A', 'utf-8');
  const captureA = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: commonName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: 'relatorio_a.pdf',
    mimeType: 'application/pdf',
    fileBuffer: testBufferA,
  });

  assert(
    captureA.success === true && !!captureA.document,
    'Captura para Grupo A (JID autorizado) foi CUSTODIADA com sucesso',
    captureA.error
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
  // TESTE 3: PERSISTÊNCIA FÍSICA E INTEGRIDADE FORENSE SHA-256
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 3] INTEGRIDADE FORENSE SHA-256 E PERSISTÊNCIA FÍSICA EM DISCO');

  const doc = captureA.document!;
  const expectedSha = crypto.createHash('sha256').update(testBufferA).digest('hex');

  assert(
    doc.sha256 === expectedSha,
    'SHA-256 registrado no documento coincide com o buffer original recebido'
  );

  const physicalFile = await storage.getStoredFile(doc.storagePath, doc.storedFileName, doc.id);
  assert(
    physicalFile !== null && !!physicalFile.buffer,
    'Arquivo físico existe e foi lido com sucesso do disco'
  );

  const diskSha = crypto.createHash('sha256').update(physicalFile!.buffer).digest('hex');
  assert(
    diskSha === expectedSha,
    'SHA-256 do arquivo físico no disco é 100% idêntico ao original (zero adulteração)'
  );

  // --------------------------------------------------------------------------
  // TESTE 4: EXPORTAÇÃO COMPLETA E VALIDAÇÃO DE PACOTE ZIP
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 4] GERAÇÃO DE PACOTE ZIP E VALIDAÇÃO CRIPTOGRÁFICA DE INTEGRIDADE');

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const exportResult = await exportService.generateMonthlyExport({ year: currentYear, month: currentMonth });
  assert(
    exportResult.status === 'CONCLUIDO',
    'Pacote de exportação ZIP gerado com sucesso (status: CONCLUIDO)',
    `Status obtido: ${exportResult.status}`
  );

  const physicalZip = exportService.getPhysicalZipPath(exportResult.id, exportResult.zipFileName);
  assert(
    physicalZip !== null && fs.existsSync(physicalZip),
    'Arquivo ZIP físico existe no diretório oficial de exportações'
  );

  // Executar validação rigorosa do ZIP (conferência do checksums.sha256 interno)
  const validation = exportService.validateZipArchive(physicalZip!, db.getAllDocuments());
  assert(
    validation.valid === true,
    'Validação forense do pacote ZIP aprovada (checksums.sha256 confere 100% dos arquivos)',
    validation.error
  );
  assert(
    validation.hashesMatched >= 1,
    `Todos os hashes dos documentos contidos no ZIP foram conferidos com sucesso (total: ${validation.hashesMatched})`
  );

  // --------------------------------------------------------------------------
  // TESTE 5: SESSÃO BAILEYS
  // --------------------------------------------------------------------------
  console.log('\n[TESTE 5] PERSISTÊNCIA E CONFIGURAÇÃO DA SESSÃO BAILEYS');

  const authDir = baileysConnector.getAuthDir();
  assert(
    authDir === CONFIG.resolvedBaileysAuthPath,
    'BaileysConnector consome estritamente CONFIG.resolvedBaileysAuthPath'
  );
  assert(
    fs.existsSync(authDir),
    'Diretório de autenticação do Baileys existe fisicamente'
  );

  console.log('\n' + '='.repeat(80));
  console.log(`SUCESSO: ${passedTests} de ${totalTests} TESTES EXECUTADOS E APROVADOS COM ÊXITO.`);
  console.log('='.repeat(80));
}

runAllTests().catch((err) => {
  console.error('\n❌ ERRO NA SUÍTE DE TESTES:', err);
  process.exit(1);
});
