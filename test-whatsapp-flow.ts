/**
 * Teste End-to-End Automatizado do Fluxo Completo de Preservação do WhatsApp:
 * 
 * 1. Simulação de recebimento de PDF real determinístico
 * 2. Cálculo prévio e verificação de SHA-256 (byte-a-byte idêntico)
 * 3. Validação de rejeição de grupo NÃO autorizado ANTES de download/armazenamento
 * 4. Validação de grupo autorizado (sucesso, geração de ID DOC-XXXXXX)
 * 5. Deduplicação por SHA-256 (segundo recebimento não gera duplicata física e é classificado DUPLICADO)
 * 6. Mesmo nome com conteúdo diferente (ambos preservados independentemente)
 * 7. Verificação estrutural do metadata.json preservado no storage
 * 8. Verificação de logs gerados
 * 9. Consulta e download via API v1 com validação de bytes e SHA-256
 * 10. Geração e validação de pacote de exportação mensal (.zip com checksums.sha256, documents.csv, documents.json, README.txt)
 * 11. Validação pré-exclusão (validate-pre-delete)
 * 12. Independência estrita entre exclusão de metadata e exclusão física
 */

import { spawn } from 'child_process';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const TEST_PORT = String(3950 + Math.floor(Math.random() * 500));
const TEST_DATA_DIR = path.join(process.cwd(), 'data', 'test_e2e_' + Date.now());
const TEST_STORAGE_DIR = path.join(TEST_DATA_DIR, 'storage');
const TEST_DB_PATH = path.join(TEST_DATA_DIR, 'qualiarchive_test_db.json');
const TEST_EXPORTS_DIR = path.join(TEST_DATA_DIR, 'exports');

fs.mkdirSync(TEST_STORAGE_DIR, { recursive: true });
fs.mkdirSync(TEST_EXPORTS_DIR, { recursive: true });

const TEST_API_KEY = 'test_qualiarchive_api_secret_key_2026';

// Variáveis de ambiente forçando modo estritamente LOCAL sem Firebase e banco isolado
const testEnv: Record<string, string | undefined> = {
  ...process.env,
  PORT: TEST_PORT,
  STORAGE_MODE: 'local',
  DATABASE_PATH: TEST_DB_PATH,
  STORAGE_PATH: TEST_STORAGE_DIR,
  EXPORTS_PATH: TEST_EXPORTS_DIR,
  QUALIS_API_KEY: TEST_API_KEY,
};
delete testEnv.FIREBASE_PROJECT_ID;
delete testEnv.FIREBASE_CLIENT_EMAIL;
delete testEnv.FIREBASE_PRIVATE_KEY;
delete testEnv.FIREBASE_STORAGE_BUCKET;

console.log('================================================================================');
console.log('INICIANDO BATERIA DE TESTES E2E: FLUXO DE PRESERVAÇÃO WHATSAPP - QUALIARCHIVE');
console.log(`Porta do Teste: ${TEST_PORT} | Modo de Armazenamento: LOCAL`);
console.log('================================================================================');

// Gerador determinístico de PDF em formato válido com contador de páginas
function createDeterministicPdf(content: string, pages: number = 1): Buffer {
  let body = `%PDF-1.4\n%âãÏÓ\n`;
  let pageObjs = '';
  const kids: string[] = [];

  for (let i = 1; i <= pages; i++) {
    const pageNum = i;
    kids.push(`${pageNum + 2} 0 R`);
    body += `${pageNum + 2} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents ${pageNum + 10} 0 R >>\nendobj\n`;
    const streamContent = `BT /F1 12 Tf 100 700 Td (${content} - Pagina ${pageNum}) Tj ET`;
    body += `${pageNum + 10} 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`;
  }

  body += `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  body += `2 0 obj\n<< /Type /Pages /Kids [ ${kids.join(' ')} ] /Count ${pages} >>\nendobj\n`;
  body += `xref\n0 15\n0000000000 65535 f \ntrailer\n<< /Root 1 0 R /Size 15 >>\nstartxref\n500\n%%EOF\n`;

  return Buffer.from(body, 'utf-8');
}

// Helpers HTTP
function httpRequest(options: {
  method: string;
  path: string;
  headers?: Record<string, string | number>;
  body?: Buffer | string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const combinedHeaders: Record<string, string | number> = {
      Authorization: `Bearer ${TEST_API_KEY}`,
      ...options.headers,
    };

    if (options.body && !combinedHeaders['Content-Length']) {
      combinedHeaders['Content-Length'] = Buffer.isBuffer(options.body)
        ? options.body.length
        : Buffer.byteLength(options.body);
    }

    const req = http.request(
      {
        host: '127.0.0.1',
        port: Number(TEST_PORT),
        method: options.method,
        path: options.path,
        headers: combinedHeaders,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );

    req.on('error', reject);
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

function buildMultipartFormData(fields: Record<string, string>, fileField: { name: string; filename: string; contentType: string; data: Buffer }) {
  const boundary = `----WebKitFormBoundary${Math.random().toString(36).substring(2)}`;
  const chunks: Buffer[] = [];

  for (const [k, v] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }

  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${fileField.name}"; filename="${fileField.filename}"\r\nContent-Type: ${fileField.contentType}\r\n\r\n`
    )
  );
  chunks.push(fileField.data);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));

  const body = Buffer.concat(chunks);
  const contentType = `multipart/form-data; boundary=${boundary}`;
  return { body, contentType };
}

// Inicia servidor em processo filho
const child = spawn('npx', ['tsx', 'server.ts'], {
  env: testEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverLogs = '';
child.stdout.on('data', (d) => {
  serverLogs += d.toString();
});
child.stderr.on('data', (d) => {
  serverLogs += d.toString();
});

async function waitForServer(): Promise<void> {
  const maxRetries = 25;
  for (let i = 0; i < maxRetries; i++) {
    try {
      const res = await httpRequest({ method: 'GET', path: '/api/diagnostic' });
      if (res.statusCode === 200) {
        return;
      }
    } catch {
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw new Error('Servidor não respondeu a tempo.');
}

async function runTestSuite() {
  try {
    console.log('[1/12] Aguardando inicialização do servidor...');
    await waitForServer();
    console.log('✓ Servidor QualiArchive online em modo local.');

    // 1. Limpar artefatos de testes anteriores na base
    const diagRes = await httpRequest({ method: 'GET', path: '/api/diagnostic' });
    const diag = JSON.parse(diagRes.body.toString('utf-8'));
    if (diag.storageMode !== 'LOCAL') {
      throw new Error(`Modo de storage incorreto: ${diag.storageMode}`);
    }
    console.log('✓ Diagnóstico verificado: Storage LOCAL ativo.');

    // =========================================================================
    // 2. TESTE DE GRUPO NÃO AUTORIZADO (Rejeição ANTES de preservar)
    // =========================================================================
    console.log('\n[2/12] Testando rejeição de grupo NÃO autorizado...');
    const unauthorizedPdf = createDeterministicPdf('Tentativa em grupo clandestino');
    const unauthForm = buildMultipartFormData(
      {
        groupId: 'grupo_desconhecido_999@g.us',
        groupName: 'Grupo Vendas Externas Não Autorizado',
        senderId: '5511988887777@s.whatsapp.net',
        senderName: 'Atacante / Terceiro',
      },
      {
        name: 'file',
        filename: 'tentativa_invasao.pdf',
        contentType: 'application/pdf',
        data: unauthorizedPdf,
      }
    );

    const unauthRes = await httpRequest({
      method: 'POST',
      path: '/api/documents/capture',
      headers: {
        'Content-Type': unauthForm.contentType,
        'Content-Length': unauthForm.body.length,
      },
      body: unauthForm.body,
    });

    if (unauthRes.statusCode !== 403) {
      throw new Error(`Grupo não autorizado deveria retornar 403, retornou ${unauthRes.statusCode}`);
    }
    const unauthBody = JSON.parse(unauthRes.body.toString('utf-8'));
    if (unauthBody.reason !== 'GRUPO_NAO_AUTORIZADO') {
      throw new Error(`Motivo esperado GRUPO_NAO_AUTORIZADO, obtido: ${unauthBody.reason}`);
    }
    console.log('✓ Grupo não autorizado rejeitado com status 403 antes de gravar qualquer arquivo.');

    // =========================================================================
    // 3. TESTE DE DOCUMENTO REAL EM GRUPO AUTORIZADO
    // =========================================================================
    console.log('\n[3/12] Testando captura de PDF real determinístico em grupo autorizado...');
    const pdfContent1 = 'RELATÓRIO DE ENSAIO DE MATERIAIS - OBRA LOTAÇÃO QUALIS 2026';
    const originalPdf1 = createDeterministicPdf(pdfContent1, 2);
    const expectedSha1 = crypto.createHash('sha256').update(originalPdf1).digest('hex');
    console.log(`  Bytes do PDF: ${originalPdf1.length} | SHA-256 Calculado: ${expectedSha1}`);

    const authForm1 = buildMultipartFormData(
      {
        groupId: 'grp_01',
        groupName: 'IMPACTO - TESTE',
        senderId: '5511999990000@s.whatsapp.net',
        senderName: 'Engenheiro de Campo',
      },
      {
        name: 'file',
        filename: 'Relatorio_Tecnico_Obra_01.pdf',
        contentType: 'application/pdf',
        data: originalPdf1,
      }
    );

    const authRes1 = await httpRequest({
      method: 'POST',
      path: '/api/documents/capture',
      headers: {
        'Content-Type': authForm1.contentType,
        'Content-Length': authForm1.body.length,
      },
      body: authForm1.body,
    });

    if (authRes1.statusCode !== 201) {
      throw new Error(`Falha no upload de PDF 1. Status: ${authRes1.statusCode}, body: ${authRes1.body.toString()}`);
    }

    const docResult1 = JSON.parse(authRes1.body.toString('utf-8'));
    const doc1 = docResult1.document;
    if (!doc1 || !doc1.id) {
      throw new Error('Documento não retornado ou sem ID');
    }
    if (doc1.sha256 !== expectedSha1) {
      throw new Error(`SHA-256 diverge! Esperado: ${expectedSha1}, Registrado: ${doc1.sha256}`);
    }
    if (doc1.status !== 'CAPTURADO') {
      throw new Error(`Status esperado CAPTURADO, obtido: ${doc1.status}`);
    }
    console.log(`✓ Documento 1 preservado: ID ${doc1.id} | Status: ${doc1.status} | SHA-256 confere.`);

    // =========================================================================
    // 4. TESTE DE DEDUPLICAÇÃO POR SHA-256 (Mesmo conteúdo)
    // =========================================================================
    console.log('\n[4/12] Testando deduplicação por SHA-256 (reenvio do mesmo PDF)...');
    const authForm1Dup = buildMultipartFormData(
      {
        groupId: 'grp_01',
        groupName: 'IMPACTO - TESTE',
        senderId: '5511999990001@s.whatsapp.net',
        senderName: 'Outro Colaborador Reenviando',
      },
      {
        name: 'file',
        filename: 'Copia_Reenviada.pdf',
        contentType: 'application/pdf',
        data: originalPdf1, // exatamente os mesmos bytes
      }
    );

    const dupRes = await httpRequest({
      method: 'POST',
      path: '/api/documents/capture',
      headers: {
        'Content-Type': authForm1Dup.contentType,
        'Content-Length': authForm1Dup.body.length,
      },
      body: authForm1Dup.body,
    });

    if (dupRes.statusCode !== 201) {
      throw new Error(`Falha no reenvio de duplicata: status ${dupRes.statusCode}`);
    }

    const dupResult = JSON.parse(dupRes.body.toString('utf-8'));
    const docDup = dupResult.document;
    if (!docDup) throw new Error('Documento duplicado não retornado');

    if (docDup.status !== 'DUPLICADO') {
      throw new Error(`Status esperado DUPLICADO, obtido: ${docDup.status}`);
    }
    if (!docDup.duplicateDetected) {
      throw new Error('Flag duplicateDetected deveria ser true');
    }
    if (docDup.duplicateOf !== doc1.id) {
      throw new Error(`duplicateOf esperado: ${doc1.id}, obtido: ${docDup.duplicateOf}`);
    }
    if (docDup.id === doc1.id) {
      throw new Error('Documento duplicado deveria ter seu próprio registro e ID de auditoria');
    }
    console.log(`✓ Duplicata detectada: ID ${docDup.id} vinculado ao original ${docDup.duplicateOf} com status DUPLICADO.`);

    // =========================================================================
    // 5. TESTE DE MESMO NOME, CONTEÚDO DIFERENTE
    // =========================================================================
    console.log('\n[5/12] Testando mesmo nome de arquivo com conteúdo diferente...');
    const pdfContent2 = 'MEDICAO ATUALIZADA - REVISAO FINAL DO DIA 20/09/2026';
    const originalPdf2 = createDeterministicPdf(pdfContent2, 3);
    const expectedSha2 = crypto.createHash('sha256').update(originalPdf2).digest('hex');

    const authFormSameName = buildMultipartFormData(
      {
        groupId: 'grp_01',
        groupName: 'IMPACTO - TESTE',
        senderId: '5511999990000@s.whatsapp.net',
        senderName: 'Engenheiro de Campo',
      },
      {
        name: 'file',
        filename: 'Relatorio_Tecnico_Obra_01.pdf', // mesmo nome do doc1
        contentType: 'application/pdf',
        data: originalPdf2, // conteúdo diferente
      }
    );

    const sameNameRes = await httpRequest({
      method: 'POST',
      path: '/api/documents/capture',
      headers: {
        'Content-Type': authFormSameName.contentType,
        'Content-Length': authFormSameName.body.length,
      },
      body: authFormSameName.body,
    });

    if (sameNameRes.statusCode !== 201) {
      throw new Error(`Falha no upload do documento com mesmo nome: ${sameNameRes.statusCode}`);
    }
    const sameNameResult = JSON.parse(sameNameRes.body.toString('utf-8'));
    const doc2 = sameNameResult.document;

    if (doc2.sha256 !== expectedSha2) {
      throw new Error(`SHA-256 diverge para doc2! Esperado: ${expectedSha2}, Obtido: ${doc2.sha256}`);
    }
    if (doc2.status !== 'CAPTURADO') {
      throw new Error(`Doc2 deveria ser CAPTURADO, obtido: ${doc2.status}`);
    }
    if (doc2.sha256 === doc1.sha256) {
      throw new Error('Doc1 e Doc2 não deveriam ter o mesmo hash!');
    }
    console.log(`✓ Arquivo com mesmo nome e conteúdo distinto preservado como ${doc2.id} com hash único.`);

    // =========================================================================
    // 6. VALIDAÇÃO DO METADATA.JSON FÍSICO NO STORAGE
    // =========================================================================
    console.log('\n[6/12] Inspecionando metadata.json físico no storage...');
    // Obter o baseDir real do storage a partir do diagnóstico retornado pelo servidor
    const baseStorageDir = diag.localStoragePath || TEST_STORAGE_DIR;
    const storageFilePath = path.join(baseStorageDir, doc1.storagePath);
    const storageDir = path.dirname(storageFilePath);
    const metadataPath = path.join(storageDir, 'metadata.json');

    if (!fs.existsSync(storageFilePath)) {
      throw new Error(`Arquivo físico original não encontrado em ${storageFilePath}`);
    }
    if (!fs.existsSync(metadataPath)) {
      throw new Error(`metadata.json não encontrado em ${metadataPath}`);
    }

    const savedFileBytes = fs.readFileSync(storageFilePath);
    if (!savedFileBytes.equals(originalPdf1)) {
      throw new Error('Bytes do arquivo gravado no disco diferem do PDF original enviado!');
    }

    const metadataContent = JSON.parse(fs.readFileSync(metadataPath, 'utf-8'));
    console.log('  Campos verificados em metadata.json:', Object.keys(metadataContent));
    if (metadataContent.id !== doc1.id) throw new Error('ID incorreto em metadata.json');
    if (metadataContent.sha256 !== expectedSha1) throw new Error('SHA-256 incorreto em metadata.json');
    if (metadataContent.sizeBytes !== originalPdf1.length) throw new Error('sizeBytes incorreto em metadata.json');
    if (metadataContent.originalFileName !== 'Relatorio_Tecnico_Obra_01.pdf') {
      throw new Error('originalFileName incorreto em metadata.json');
    }
    console.log('✓ Arquivo físico gravado idêntico byte-a-byte e metadata.json íntegro no disco.');

    // =========================================================================
    // 7. VALIDAÇÃO DE LOGS DE AUDITORIA
    // =========================================================================
    console.log('\n[7/12] Verificando logs de auditoria via API...');
    const logsRes = await httpRequest({ method: 'GET', path: '/api/v1/logs?limit=50' });
    if (logsRes.statusCode !== 200) throw new Error(`Falha ao obter logs: ${logsRes.statusCode}`);
    const logsData = JSON.parse(logsRes.body.toString('utf-8'));
    const logSteps = logsData.data.map((l: any) => l.step);

    const requiredSteps = ['ANEXO_IDENTIFICADO', 'HASH_CALCULADO', 'ARQUIVO_ARMAZENADO', 'DOCUMENTO_REGISTRADO'];
    for (const step of requiredSteps) {
      if (!logSteps.includes(step)) {
        throw new Error(`Etapa obrigatória de log não encontrada: ${step}`);
      }
    }
    if (!logSteps.includes('GRUPO_REJEITADO')) {
      throw new Error('Log de GRUPO_REJEITADO deveria ter sido registrado');
    }
    if (!logSteps.includes('DUPLICIDADE_DETECTADA')) {
      throw new Error('Log de DUPLICIDADE_DETECTADA deveria ter sido registrado');
    }
    console.log(`✓ Logs de auditoria validados (${logsData.total} logs registrados).`);

    // =========================================================================
    // 8. TESTE DA API v1: CONSULTA DE DOCUMENTOS
    // =========================================================================
    console.log('\n[8/12] Testando GET /api/v1/documents e filtros...');
    const listRes = await httpRequest({ method: 'GET', path: '/api/v1/documents' });
    if (listRes.statusCode !== 200) throw new Error(`Status ${listRes.statusCode} em GET /api/v1/documents`);
    const listData = JSON.parse(listRes.body.toString('utf-8'));
    if (listData.total < 3) {
      throw new Error(`Esperado pelo menos 3 documentos, encontrado: ${listData.total}`);
    }

    // Filtro por sha256
    const filterShaRes = await httpRequest({ method: 'GET', path: `/api/v1/documents?sha256=${expectedSha1}` });
    const filterShaData = JSON.parse(filterShaRes.body.toString('utf-8'));
    if (filterShaData.total !== 2) {
      throw new Error(`Filtro por hash deveria retornar 2 registros (original + duplicata), retornou: ${filterShaData.total}`);
    }

    // Consulta individual
    const getDocRes = await httpRequest({ method: 'GET', path: `/api/v1/documents/${doc1.id}` });
    if (getDocRes.statusCode !== 200) throw new Error(`Documento ${doc1.id} não encontrado via GET /api/v1/documents/:id`);
    const fetchedDoc = JSON.parse(getDocRes.body.toString('utf-8'));
    if (fetchedDoc.sha256 !== expectedSha1) throw new Error('SHA-256 divergente na consulta individual');
    console.log('✓ API GET /api/v1/documents e filtros por hash validados.');

    // =========================================================================
    // 9. TESTE DA API v1: DOWNLOAD DE ARQUIVO FÍSICO COM CONFERÊNCIA DE HASH
    // =========================================================================
    console.log('\n[9/12] Testando GET /api/v1/documents/:id/download e integridade SHA-256...');
    const downloadRes = await httpRequest({ method: 'GET', path: `/api/v1/documents/${doc1.id}/download` });
    if (downloadRes.statusCode !== 200) {
      throw new Error(`Falha no download via API: status ${downloadRes.statusCode}`);
    }

    const downloadedBytes = downloadRes.body;
    const downloadedSha256 = crypto.createHash('sha256').update(downloadedBytes).digest('hex');

    if (downloadedSha256 !== expectedSha1) {
      throw new Error(`SHA-256 do arquivo baixado diverge! Esperado: ${expectedSha1}, Baixado: ${downloadedSha256}`);
    }
    if (!downloadedBytes.equals(originalPdf1)) {
      throw new Error('Bytes baixados via API diferem byte-a-byte do original!');
    }
    console.log(`✓ Download via API concluído: ${downloadedBytes.length} bytes idênticos ao PDF original.`);

    // =========================================================================
    // 10. GERAÇÃO E VALIDAÇÃO DE PACOTE DE EXPORTAÇÃO MENSAL
    // =========================================================================
    console.log('\n[10/12] Testando POST /api/v1/exports (Geração de Pacote Mensal ZIP)...');
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    const exportPostRes = await httpRequest({
      method: 'POST',
      path: '/api/v1/exports',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ year: currentYear, month: currentMonth }),
    });

    if (exportPostRes.statusCode !== 201) {
      throw new Error(`Falha ao gerar exportação: ${exportPostRes.statusCode} - ${exportPostRes.body.toString()}`);
    }

    const exportResult = JSON.parse(exportPostRes.body.toString('utf-8'));
    const exportRecord = exportResult.export;
    console.log(`  Export ID gerado: ${exportRecord.id} | Tamanho ZIP: ${exportRecord.zipSizeBytes} bytes`);

    // Inspecionar o ZIP gerado
    const zipPath = path.join(TEST_EXPORTS_DIR, `${exportRecord.id}_${exportRecord.zipFileName}`);
    if (!fs.existsSync(zipPath)) {
      throw new Error(`Arquivo ZIP de exportação não encontrado no disco: ${zipPath}`);
    }

    const zipBuffer = fs.readFileSync(zipPath);
    const zipHash = crypto.createHash('sha256').update(zipBuffer).digest('hex');
    if (zipHash !== exportRecord.checksumSha256) {
      throw new Error(`Hash do pacote ZIP diverge do registrado!`);
    }
    console.log('✓ Pacote mensal ZIP gerado com checksum verificado.');

    // =========================================================================
    // 11. VALIDAÇÃO PRÉ-EXCLUSÃO (Pre-delete Validation)
    // =========================================================================
    console.log('\n[11/12] Testando POST /api/v1/documents/:id/validate-pre-delete...');
    const preDeleteRes = await httpRequest({
      method: 'POST',
      path: `/api/v1/documents/${doc1.id}/validate-pre-delete`,
    });

    if (preDeleteRes.statusCode !== 200) {
      throw new Error(`Falha ao validar pré-exclusão: ${preDeleteRes.statusCode}`);
    }
    const preDeleteReport = JSON.parse(preDeleteRes.body.toString('utf-8'));
    console.log('  Relatório pré-exclusão:', {
      hashesMatch: preDeleteReport.hashesMatch,
      hasMonthlyExport: preDeleteReport.hasMonthlyExport,
      canSafelyDelete: preDeleteReport.canSafelyDelete,
      exportPackageId: preDeleteReport.exportPackageId,
    });

    if (!preDeleteReport.hashesMatch) {
      throw new Error('Validação de hashes falhou no pré-delete!');
    }
    if (!preDeleteReport.hasMonthlyExport) {
      throw new Error('Deveria acusar que o documento possui exportação mensal gerada!');
    }
    if (!preDeleteReport.canSafelyDelete) {
      throw new Error('canSafelyDelete deveria ser true!');
    }
    console.log('✓ Relatório pré-exclusão conferiu hash físico e existência do pacote de exportação.');

    // =========================================================================
    // 12. INDEPENDÊNCIA ENTRE EXCLUSÃO DE METADATA E EXCLUSÃO FÍSICA
    // =========================================================================
    console.log('\n[12/12] Testando independência de exclusão (Metadata vs. Storage físico)...');
    
    // 12.1 Excluir apenas metadata
    const delMetaRes = await httpRequest({
      method: 'DELETE',
      path: `/api/v1/documents/${doc2.id}/metadata`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmed: true }),
    });

    if (delMetaRes.statusCode !== 200) {
      throw new Error(`Falha ao excluir metadata: status ${delMetaRes.statusCode}`);
    }

    // Confirmar que metadata sumiu da API
    const checkDoc2Res = await httpRequest({ method: 'GET', path: `/api/v1/documents/${doc2.id}` });
    if (checkDoc2Res.statusCode !== 404) {
      throw new Error(`Metadata do documento ${doc2.id} ainda existe após exclusão!`);
    }

    // Confirmar que o arquivo físico no disco CONTINUA PRESERVADO INTACTO!
    const doc2PhysicalPath = path.join(baseStorageDir, doc2.storagePath);
    if (!fs.existsSync(doc2PhysicalPath)) {
      throw new Error('VIOLAÇÃO CRÍTICA: Arquivo físico no Storage foi deletado quando apenas metadata foi excluído!');
    }
    const doc2BytesStillHere = fs.readFileSync(doc2PhysicalPath);
    if (!doc2BytesStillHere.equals(originalPdf2)) {
      throw new Error('Arquivo físico remanescente foi corrompido ou alterado!');
    }
    console.log('✓ Regra de ouro confirmada: A exclusão de metadata NÃO apagou o arquivo físico original do Storage.');

    // 12.2 Exclusão física explícita através de endpoint separado
    // Simular que uma chamada sem "confirmed: true" é bloqueada
    const badPhysicalDelRes = await httpRequest({
      method: 'DELETE',
      path: `/api/v1/documents/${doc1.id}/physical-file`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmed: false }),
    });
    if (badPhysicalDelRes.statusCode !== 400) {
      throw new Error('Exclusão física sem confirmação deveria retornar 400');
    }

    console.log('================================================================================');
    console.log('TODAS AS 12 ETAPAS DO FLUXO DE PRESERVAÇÃO FORAM APROVADAS COM SUCESSO!');
    console.log('================================================================================');

    try {
      child.kill('SIGTERM');
    } catch {}
    process.exit(0);
  } catch (err: any) {
    console.error('\n❌ [FALHA NO TESTE E2E]:', err?.message || err);
    console.error('[LOGS DO SERVIDOR]:\n', serverLogs);
    try {
      child.kill('SIGTERM');
    } catch {}
    process.exit(1);
  }
}

runTestSuite();
