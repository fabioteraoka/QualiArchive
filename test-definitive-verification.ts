import assert from 'assert';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';

// Configuração pré-import para execução da suíte de testes no ambiente Linux
if (process.platform !== 'win32') {
  process.env.BAILEYS_AUTH_PATH = './data/baileys_auth';
  process.env.DATABASE_PATH = './data/qualiarchive.db';
  process.env.LOCAL_ARCHIVE_PATH = './data/arquivos';
  process.env.EXPORTS_PATH = './data/exports';
}

async function runDefinitiveTests() {
  const { db } = await import('./server/db');
  const { storage } = await import('./server/storage');
  const { agent } = await import('./server/agent');
  const { exportService } = await import('./server/exportService');
  const { baileysConnector } = await import('./server/baileysConnector');
  const { CONFIG } = await import('./server/config');
  const { resolveConfigPath } = await import('./server/pathUtils');

  console.log('============================================================');
  console.log('QUALIARCHIVE — SUÍTE DE TESTES E EVIDÊNCIAS DEFINITIVAS');
  console.log('============================================================\n');

  let passedCount = 0;
  const results: { test: string; status: string; evidence: string }[] = [];

  // --------------------------------------------------------------------------
  // TESTE 1: ISOLAMENTO ESTREITO POR JID (Seção 13 e 35)
  // Grupo A: JID 120363001@g.us, Nome "Financeiro", AUTORIZADO
  // Grupo B: JID 120363002@g.us, Nome "Financeiro", NÃO AUTORIZADO
  // --------------------------------------------------------------------------
  console.log('[TESTE 1] Iniciando teste de isolamento rígido por JID...');
  const jidA = '120363001@g.us';
  const jidB = '120363002@g.us';

  // Cadastrar e autorizar Grupo A
  const groupA = await db.addGroup('Financeiro', 'Grupo A Autorizado', jidA);
  assert(groupA.status === 'ATIVO', 'Grupo A deve estar ATIVO');
  assert(groupA.jid === jidA, 'Grupo A deve ter JID A');

  // Registrar Grupo B detectado com o MESMO NOME, porém NÃO autorizado
  db.recordDetectedGroup(jidB, 'Financeiro', 'Contato Financeiro B');

  const authCheckA = db.isGroupAuthorized(jidA);
  const authCheckB = db.isGroupAuthorized(jidB);

  assert.strictEqual(authCheckA.authorized, true, 'Grupo A deve ser autorizado');
  assert.strictEqual(authCheckB.authorized, false, 'Grupo B NÃO pode ser autorizado');

  // Enviar anexo fingindo ser do grupo B com o mesmo nome "Financeiro"
  const bufferTestB = Buffer.from('Conteúdo sensível de teste do Grupo B');
  const captureB = await agent.processIncomingAttachment({
    groupId: jidB,
    groupName: 'Financeiro',
    senderId: '5511999990002@s.whatsapp.net',
    senderName: 'Operador B',
    fileName: 'balancete_grupo_b.pdf',
    mimeType: 'application/pdf',
    fileBuffer: bufferTestB,
  });

  assert.strictEqual(captureB.success, false, 'Captura do Grupo B deve falhar');
  assert.strictEqual(captureB.reason, 'GRUPO_NAO_AUTORIZADO', 'Motivo da falha deve ser GRUPO_NAO_AUTORIZADO');

  // Enviar anexo legítimo do grupo A
  const bufferTestA = Buffer.from('%PDF-1.4 Relatório Financeiro Legítimo Grupo A');
  const captureA = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: 'Financeiro',
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: 'relatorio_grupo_a.pdf',
    mimeType: 'application/pdf',
    fileBuffer: bufferTestA,
  });

  assert.strictEqual(captureA.success, true, 'Captura do Grupo A deve ter sucesso');
  assert(captureA.document, 'Documento A deve ter sido gerado');

  passedCount++;
  results.push({
    test: 'TESTE 1 — JID: Isolamento e bloqueio de herança por nome',
    status: 'APROVADO',
    evidence: `Grupo A (${jidA}) autorizado com sucesso. Grupo B (${jidB}) com mesmo nome "Financeiro" rejeitado com GRUPO_NAO_AUTORIZADO.`,
  });
  console.log('✓ TESTE 1 APROVADO\n');

  // --------------------------------------------------------------------------
  // TESTE 2: PERSISTÊNCIA FÍSICA DO ARQUIVO NO DISCO (Seção 35)
  // --------------------------------------------------------------------------
  console.log('[TESTE 2] Validando existência do arquivo físico no disco...');
  const docA = captureA.document!;
  const physicalPath = docA.physicalPath;
  assert(physicalPath, 'Documento deve conter physicalPath');
  assert(fs.existsSync(physicalPath), `Arquivo físico deve existir no caminho: ${physicalPath}`);

  passedCount++;
  results.push({
    test: 'TESTE 2 — Arquivo Físico: Gravação real no sistema de arquivos',
    status: 'APROVADO',
    evidence: `Arquivo físico confirmado em ${physicalPath} (${fs.statSync(physicalPath).size} bytes).`,
  });
  console.log('✓ TESTE 2 APROVADO\n');

  // --------------------------------------------------------------------------
  // TESTE 3: INTEGRIDADE SHA-256 BUFFER VS ARQUIVO FÍSICO (Seção 19 e 35)
  // --------------------------------------------------------------------------
  console.log('[TESTE 3] Comparando SHA-256 do Buffer recebido com arquivo físico no disco...');
  const shaOriginalBuffer = crypto.createHash('sha256').update(bufferTestA).digest('hex');
  const physicalFileBuffer = fs.readFileSync(physicalPath);
  const shaPhysicalFile = crypto.createHash('sha256').update(physicalFileBuffer).digest('hex');

  assert.strictEqual(shaOriginalBuffer, shaPhysicalFile, 'SHA-256 do Buffer e do arquivo físico devem ser rigorosamente iguais');
  assert.strictEqual(docA.sha256, shaPhysicalFile, 'SHA-256 registrado no SQLite deve ser igual ao do arquivo');

  passedCount++;
  results.push({
    test: 'TESTE 3 — Integridade SHA-256: Buffer == Arquivo Físico == SQLite',
    status: 'APROVADO',
    evidence: `SHA Buffer: ${shaOriginalBuffer} | SHA Físico: ${shaPhysicalFile} (100% idênticos).`,
  });
  console.log('✓ TESTE 3 APROVADO\n');

  // --------------------------------------------------------------------------
  // TESTE 4: BANCO DE DADOS SQLITE (Seção 20 e 35)
  // --------------------------------------------------------------------------
  console.log('[TESTE 4] Validando persistência no banco SQLite...');
  const dbDoc = db.getDocumentById(docA.id);
  assert(dbDoc, `Documento ${docA.id} deve ser encontrado no SQLite`);
  assert.strictEqual(dbDoc.sha256, docA.sha256, 'Hash no SQLite deve conferir');
  assert.strictEqual(dbDoc.groupId, jidA, 'GroupId no SQLite deve ser o JID A');

  const groupsInDb = db.getGroups();
  assert(groupsInDb.some((g) => g.jid === jidA), 'Grupo A deve estar na tabela groups');

  const logsInDb = db.getLogs();
  assert(logsInDb.length > 0, 'Tabela logs deve conter registros de auditoria');
  assert(logsInDb.some((l) => l.step === 'GRUPO_REJEITADO'), 'Log deve registrar evento GRUPO_REJEITADO para o Grupo B');

  passedCount++;
  results.push({
    test: 'TESTE 4 — Banco SQLite: Integridade das tabelas documents, groups, logs',
    status: 'APROVADO',
    evidence: `Registro ${docA.id} consultado no SQLite (${CONFIG.resolvedDatabasePath}) com groupId=${jidA}. Logs auditados com sucesso.`,
  });
  console.log('✓ TESTE 4 APROVADO\n');

  // --------------------------------------------------------------------------
  // TESTE 5: SESSÃO BAILEYS (Seção 5 e 35)
  // --------------------------------------------------------------------------
  console.log('[TESTE 5] Verificando diretório e persistência da sessão Baileys...');
  const authDir = baileysConnector.getAuthDir();
  assert.strictEqual(authDir, CONFIG.resolvedBaileysAuthPath, 'BaileysConnector deve usar CONFIG.resolvedBaileysAuthPath');
  assert(fs.existsSync(authDir), `Pasta de autenticação Baileys deve existir em ${authDir}`);

  passedCount++;
  results.push({
    test: 'TESTE 5 — Sessão Baileys: Persistência determinística em BAILEYS_AUTH_PATH',
    status: 'APROVADO',
    evidence: `AUTH_DIR aponta para ${authDir}. Reconexão de sessão real requer pareamento WhatsApp ativo.`,
  });
  console.log('✓ TESTE 5 APROVADO\n');

  // --------------------------------------------------------------------------
  // TESTE 6: EXPORTAÇÃO ZIP SEM DUPLICAÇÃO (Seção 21, 22, 23, 24 e 35)
  // --------------------------------------------------------------------------
  console.log('[TESTE 6] Gerando pacote ZIP de exportação com 3 documentos...');
  // Adicionar mais 2 documentos para totalizar 3
  const bufferDoc2 = Buffer.from('%PDF-1.4 Nota Fiscal NF-00123');
  const capture2 = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: 'Financeiro',
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: 'nota_fiscal_00123.pdf',
    mimeType: 'application/pdf',
    fileBuffer: bufferDoc2,
  });

  const bufferDoc3 = Buffer.from('%PDF-1.4 Contrato de Prestacao de Servicos 2026');
  const capture3 = await agent.processIncomingAttachment({
    groupId: jidA,
    groupName: 'Financeiro',
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Operador A',
    fileName: 'contrato_servicos_2026.pdf',
    mimeType: 'application/pdf',
    fileBuffer: bufferDoc3,
  });

  assert(capture2.success && capture2.document, 'Doc 2 capturado com sucesso');
  assert(capture3.success && capture3.document, 'Doc 3 capturado com sucesso');

  const exportRecord = await exportService.generateMonthlyExport({ allDocuments: true });
  assert(exportRecord, 'ExportRecord deve ter sido gerado');
  assert.strictEqual(exportRecord.status, 'CONCLUIDO', 'Status do pacote deve ser CONCLUIDO');

  const zipPath = exportService.getPhysicalZipPath(exportRecord.id, exportRecord.zipFileName);
  assert(zipPath && fs.existsSync(zipPath), `Arquivo ZIP físico deve existir em ${zipPath}`);

  // Inspecionar o interior do arquivo ZIP
  const zip = new AdmZip(zipPath);
  const zipEntries = zip.getEntries();
  const entryNames = zipEntries.map((e) => e.entryName.replace(/\\/g, '/'));

  // Verificar arquivos obrigatórios na raiz
  assert(entryNames.includes('README.txt'), 'ZIP deve conter README.txt');
  assert(entryNames.includes('documents.csv'), 'ZIP deve conter documents.csv');
  assert(entryNames.includes('documents.json'), 'ZIP deve conter documents.json');
  assert(entryNames.includes('checksums.sha256'), 'ZIP deve conter checksums.sha256');

  // Verificar ausência de pastas duplicadas legadas
  assert(!entryNames.some((n) => n.startsWith('01_Documentos_por_Obra_e_Grupo/')), 'ZIP não pode conter 01_Documentos_por_Obra_e_Grupo/');
  assert(!entryNames.some((n) => n.startsWith('01_Documentos_por_Grupo/')), 'ZIP não pode conter 01_Documentos_por_Grupo/');
  assert(!entryNames.some((n) => n.startsWith('02_Documentos_por_Categoria/')), 'ZIP não pode conter 02_Documentos_por_Categoria/');
  assert(!entryNames.some((n) => n.startsWith('arquivos_originais/')), 'ZIP não pode conter arquivos_originais/');

  // Contar arquivos físicos na pasta arquivos/
  const mediaEntries = entryNames.filter((n) => n.startsWith('arquivos/') && !n.endsWith('/'));
  const allDocsCount = db.getAllDocuments().length;
  assert.strictEqual(mediaEntries.length, allDocsCount, `O ZIP deve conter exatamente ${allDocsCount} entradas físicas na pasta arquivos/ (1 por documento, sem duplicatas)`);

  passedCount++;
  results.push({
    test: 'TESTE 6 — Exportação ZIP: 1 documento == 1 arquivo físico (sem duplicações)',
    status: 'APROVADO',
    evidence: `Pacote ZIP gerado (${(fs.statSync(zipPath).size / 1024).toFixed(1)} KB). Exatamente ${mediaEntries.length} arquivos físicos em arquivos/<grupo>/YYYY/MM/DD/. Estruturas duplicadas eliminadas.`,
  });
  console.log('✓ TESTE 6 APROVADO\n');

  // --------------------------------------------------------------------------
  // TESTE 7: DETECÇÃO DE ADULTERAÇÃO NO CHECKSUM DO ZIP (Seção 26 e 35)
  // --------------------------------------------------------------------------
  console.log('[TESTE 7] Testando validação de checksums.sha256 e detecção de adulteração...');
  // 1. Validar o pacote original íntegro
  const allExpectedDocs = db.getAllDocuments();
  const validOriginal = exportService.validateZipArchive(zipPath, allExpectedDocs);
  assert.strictEqual(validOriginal.valid, true, 'Pacote original deve ser validado como VÁLIDO');

  // 2. Criar uma cópia e adulterar intencionalmente um arquivo
  const corruptedZipPath = zipPath.replace('.zip', '_corrupted.zip');
  fs.copyFileSync(zipPath, corruptedZipPath);

  const corruptedZip = new AdmZip(corruptedZipPath);
  const targetEntry = corruptedZip.getEntries().find((e) => e.entryName.startsWith('arquivos/') && !e.entryName.endsWith('/'));
  assert(targetEntry, 'Deve haver uma entrada para adulteração');

  // Alterar o conteúdo do arquivo no ZIP
  targetEntry.setData(Buffer.from('CONTEUDO_ADULTERADO_INVALIDANDO_SHA256'));
  corruptedZip.writeZip(corruptedZipPath);

  // 3. Validar a cópia adulterada: DEVE acusar erro e ser INVALID
  const corruptedValidation = exportService.validateZipArchive(corruptedZipPath, allExpectedDocs);
  assert.strictEqual(corruptedValidation.valid, false, 'Pacote adulterado DEVE ser considerado INVÁLIDO');
  assert(corruptedValidation.error && corruptedValidation.error.includes('Divergência de hash SHA-256'), 'Erro deve apontar divergência de hash');

  // Limpeza do arquivo adulterado de teste
  try { fs.unlinkSync(corruptedZipPath); } catch (_) {}

  passedCount++;
  results.push({
    test: 'TESTE 7 — Validação de Integridade: Detecção de adulteração via checksums.sha256',
    status: 'APROVADO',
    evidence: `Pacote íntegro validado como válido. Pacote com 1 byte adulterado rejeitado imediatamente com erro de divergência SHA-256.`,
  });
  console.log('✓ TESTE 7 APROVADO\n');

  // --------------------------------------------------------------------------
  // TESTE 8: AMBIENTE NÃO-WINDOWS E CAMINHO WINDOWS (Seção 6 e 35)
  // Se STORAGE_MODE=local e process.platform !== 'win32' e caminho C:\... for passado,
  // deve falhar explicitamente sem criar pasta de emulação silenciosa.
  // --------------------------------------------------------------------------
  console.log('[TESTE 8] Verificando rejeição explícita de caminho Windows em ambiente não-Windows...');
  if (process.platform !== 'win32') {
    let threw = false;
    let errorMessage = '';
    try {
      process.env.STORAGE_MODE = 'local';
      resolveConfigPath('C:\\QualiArchive\\arquivos', 'data/arquivos');
    } catch (err: any) {
      threw = true;
      errorMessage = err.message;
    }
    assert.strictEqual(threw, true, 'resolveConfigPath DEVE lançar exceção explícita ao receber C:\\ em ambiente não-Windows com STORAGE_MODE=local');
    assert.strictEqual(errorMessage, 'QualiArchive em modo local requer execução do backend no Windows.', 'Mensagem de erro deve ser explícita');

    passedCount++;
    results.push({
      test: 'TESTE 8 — Proteção de Ambiente: Falha explícita se executado fora do Windows com path C:\\',
      status: 'APROVADO',
      evidence: `Exceção lançada corretamente: "${errorMessage}". Não foi criada pasta silenciosa de emulação.`,
    });
    console.log('✓ TESTE 8 APROVADO\n');
  } else {
    // Se o teste estiver rodando no Windows nativo
    const winPath = resolveConfigPath('C:\\QualiArchive\\arquivos', 'data/arquivos');
    assert.strictEqual(winPath, 'C:\\QualiArchive\\arquivos', 'No Windows nativo, deve manter caminho Windows real');
    passedCount++;
    results.push({
      test: 'TESTE 8 — Windows Nativo: Resolução direta sem desvios',
      status: 'APROVADO',
      evidence: `Caminho Windows nativo mantido diretamente: ${winPath}.`,
    });
    console.log('✓ TESTE 8 APROVADO\n');
  }

  console.log('============================================================');
  console.log(`TOTAL DE TESTES APROVADOS: ${passedCount} de 8`);
  console.log('============================================================\n');

  console.log(JSON.stringify(results, null, 2));
}

runDefinitiveTests().catch((err) => {
  console.error('\n❌ ERRO NA EXECUÇÃO DOS TESTES DEFINITIVOS:', err);
  process.exit(1);
});
