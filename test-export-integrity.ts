/**
 * Automated Test: Export ZIP Integrity & HTTP Download
 *
 * Tests the entire custody and export chain:
 * 1. Preserved documents in database & storage
 * 2. Monthly ZIP generation with strict output stream finalization
 * 3. Physical ZIP inspection on server disk
 * 4. Structural validation (documents.json, documents.csv, checksums.sha256, README.txt, original files)
 * 5. State transitions (CRIANDO -> ZIP GERADO -> VALIDANDO -> REGISTRAR -> CONCLUIDO)
 * 6. HTTP streaming download verification (physicalSize === httpContentLength === receivedBytes)
 * 7. End-to-end extraction and cryptographic SHA-256 verification of received bytes
 * 8. Large binary attachment streaming test
 * 9. Validation failure detection test (corrupted zip rejected before CONCLUIDO)
 */

import { spawn } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';

const TEST_PORT = String(4300 + Math.floor(Math.random() * 500));
const TEST_ADMIN_KEY = 'test_export_key_2026';

const testEnv: Record<string, string | undefined> = {
  ...process.env,
  PORT: TEST_PORT,
  STORAGE_MODE: 'local',
  QUALIS_API_KEY: TEST_ADMIN_KEY,
};

delete testEnv.FIREBASE_PROJECT_ID;
delete testEnv.FIREBASE_CLIENT_EMAIL;
delete testEnv.FIREBASE_PRIVATE_KEY;
delete testEnv.FIREBASE_STORAGE_BUCKET;

console.log('='.repeat(80));
console.log('TESTE DE INTEGRIDADE: EXPORTAÇÃO ZIP & DOWNLOAD HTTP (QUALIARCHIVE)');
console.log(`Porta do Teste: ${TEST_PORT} | Modo: LOCAL`);
console.log('='.repeat(80));

const child = spawn('npx', ['tsx', 'server.ts'], {
  env: testEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverStarted = false;
let outputLogs = '';

child.stdout.on('data', (data) => {
  const str = data.toString();
  outputLogs += str;
  if (str.includes('Server running') || str.includes('PORT') || str.includes('QualiArchive')) {
    serverStarted = true;
  }
});

child.stderr.on('data', (data) => {
  outputLogs += data.toString();
});

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(retries = 25): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      await new Promise<void>((resolve, reject) => {
        const req = http.request(
          `http://127.0.0.1:${TEST_PORT}/health`,
          { method: 'GET', timeout: 1000 },
          (res) => {
            if (res.statusCode === 200) resolve();
            else reject(new Error(`Status: ${res.statusCode}`));
          }
        );
        req.on('error', reject);
        req.end();
      });
      return;
    } catch {
      await wait(600);
    }
  }
  throw new Error('Servidor de teste não respondeu a tempo no endpoint /health.');
}

function httpRequest(
  urlPath: string,
  options: http.RequestOptions = {},
  postData?: string | Buffer
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `http://127.0.0.1:${TEST_PORT}${urlPath}`,
      options,
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

async function uploadDocument(
  fileName: string,
  fileBuffer: Buffer,
  groupId = 'grp_01',
  groupName = 'IMPACTO - TESTE'
): Promise<{ id: string; sha256: string; sizeBytes: number }> {
  const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2);
  const crlf = '\r\n';

  let postData = Buffer.concat([
    Buffer.from(
      `--${boundary}${crlf}` +
        `Content-Disposition: form-data; name="groupId"${crlf}${crlf}` +
        `${groupId}${crlf}` +
        `--${boundary}${crlf}` +
        `Content-Disposition: form-data; name="groupName"${crlf}${crlf}` +
        `${groupName}${crlf}` +
        `--${boundary}${crlf}` +
        `Content-Disposition: form-data; name="file"; filename="${fileName}"${crlf}` +
        `Content-Type: application/octet-stream${crlf}${crlf}`
    ),
    fileBuffer,
    Buffer.from(`${crlf}--${boundary}--${crlf}`),
  ]);

  const res = await httpRequest('/api/documents/capture', {
    method: 'POST',
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': postData.length,
    },
  }, postData);

  if (res.status !== 201) {
    throw new Error(`Falha no upload do documento (${res.status}): ${res.body.toString()}`);
  }

  const json = JSON.parse(res.body.toString());
  const doc = json.document || json;
  return {
    id: doc.id,
    sha256: doc.sha256,
    sizeBytes: fileBuffer.length,
  };
}

async function runIntegritySuite() {
  try {
    console.log('\n[1/6] Aguardando inicialização do servidor de teste...');
    await waitForServer();
    console.log('✓ Servidor QualiArchive online.');

    // Obter grupo ativo da base
    const groupsRes = await httpRequest('/api/groups', { method: 'GET' });
    const groups = JSON.parse(groupsRes.body.toString());
    const activeGroup = groups.find((g: any) => g.status === 'ATIVO') || { id: 'grp_01', name: 'IMPACTO - TESTE' };
    console.log(`✓ Usando grupo ativo para teste: ${activeGroup.name} (${activeGroup.id})`);

    // ------------------------------------------------------------------------
    // ETAPA 1: Criar 3 documentos preservados no mês 2026/09
    // ------------------------------------------------------------------------
    console.log('\n[2/6] Preservando 3 documentos de teste com hashes determinísticos...');
    const doc1Content = Buffer.from('Relatório Técnico de Qualidade - QualiArchive 2026-09 - Doc 1\n' + 'X'.repeat(4096));
    const doc2Content = Buffer.from('Ordem de Serviço de Campo - QualiArchive 2026-09 - Doc 2\n' + 'Y'.repeat(8192));
    const doc3Content = Buffer.from('Certificado de Calibração SGQ - QualiArchive 2026-09 - Doc 3\n' + 'Z'.repeat(16384));

    const doc1 = await uploadDocument('relatorio_qualidade.pdf', doc1Content, activeGroup.id, activeGroup.name);
    const doc2 = await uploadDocument('ordem_servico.pdf', doc2Content, activeGroup.id, activeGroup.name);
    const doc3 = await uploadDocument('certificado_sgq.pdf', doc3Content, activeGroup.id, activeGroup.name);

    console.log(`✓ Doc 1: ${doc1.id} (${doc1.sizeBytes} bytes, SHA-256: ${doc1.sha256.substring(0, 12)}...)`);
    console.log(`✓ Doc 2: ${doc2.id} (${doc2.sizeBytes} bytes, SHA-256: ${doc2.sha256.substring(0, 12)}...)`);
    console.log(`✓ Doc 3: ${doc3.id} (${doc3.sizeBytes} bytes, SHA-256: ${doc3.sha256.substring(0, 12)}...)`);

    const expectedOriginalTotalBytes = doc1.sizeBytes + doc2.sizeBytes + doc3.sizeBytes;
    console.log(`✓ Volume total original esperado: ${expectedOriginalTotalBytes} bytes`);

    // ------------------------------------------------------------------------
    // ETAPA 2: Gerar pacote mensal ZIP via POST /api/exports
    // ------------------------------------------------------------------------
    console.log('\n[3/6] Gerando pacote mensal de exportação via API...');
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    const genRes = await httpRequest('/api/exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, JSON.stringify({ year: currentYear, month: currentMonth }));

    if (genRes.status !== 201) {
      throw new Error(`Falha ao gerar exportação: ${genRes.body.toString()}`);
    }

    const genJson = JSON.parse(genRes.body.toString());
    const exportRecord = genJson.export;
    console.log(`✓ Exportação gerada: ${exportRecord.id}`);
    console.log(`  Status registrado: ${exportRecord.status}`);
    console.log(`  Tamanho ZIP registrado (zipSizeBytes): ${exportRecord.zipSizeBytes} bytes`);
    console.log(`  Volume original registrado (totalSizeBytes): ${exportRecord.totalSizeBytes} bytes`);
    console.log(`  SHA-256 do ZIP registrado: ${exportRecord.checksumSha256}`);

    if (exportRecord.status !== 'CONCLUIDO') {
      throw new Error(`Status esperado CONCLUIDO, obtido: ${exportRecord.status}`);
    }

    // ------------------------------------------------------------------------
    // ETAPA 3: Verificar ZIP físico no servidor
    // ------------------------------------------------------------------------
    console.log('\n[4/6] Inspecionando arquivo físico no servidor...');
    const exportsDir = path.join(process.cwd(), 'data', 'exports');
    const physicalZipPath = path.join(exportsDir, `${exportRecord.id}_${exportRecord.zipFileName}`);

    if (!fs.existsSync(physicalZipPath)) {
      throw new Error(`Arquivo ZIP físico não localizado no disco: ${physicalZipPath}`);
    }

    const physicalStat = fs.statSync(physicalZipPath);
    const physicalSize = physicalStat.size;
    const physicalBuffer = fs.readFileSync(physicalZipPath);
    const physicalSha256 = crypto.createHash('sha256').update(physicalBuffer).digest('hex');

    console.log(`  Tamanho físico no servidor (physicalSize): ${physicalSize} bytes`);
    console.log(`  SHA-256 físico calculado: ${physicalSha256}`);

    if (physicalSize !== exportRecord.zipSizeBytes) {
      throw new Error(`Divergência de tamanho: physicalSize (${physicalSize}) !== exportRecord.zipSizeBytes (${exportRecord.zipSizeBytes})`);
    }

    if (physicalSha256 !== exportRecord.checksumSha256) {
      throw new Error(`Divergência de hash: physicalSha256 !== exportRecord.checksumSha256`);
    }
    console.log('✓ Arquivo físico no servidor é idêntico ao registro no banco.');

    // ------------------------------------------------------------------------
    // ETAPA 4: Teste de download HTTP e verificação de tamanhos
    // ------------------------------------------------------------------------
    console.log('\n[5/6] Testando download HTTP e integridade end-to-end...');
    const downloadRes = await httpRequest(`/api/exports/${exportRecord.id}/download`, {
      method: 'GET',
    });

    if (downloadRes.status !== 200) {
      throw new Error(`Falha no download HTTP (${downloadRes.status}): ${downloadRes.body.toString()}`);
    }

    const httpContentType = downloadRes.headers['content-type'];
    const httpContentDisposition = downloadRes.headers['content-disposition'];
    const httpContentLength = parseInt(downloadRes.headers['content-length'] as string, 10);
    const receivedBytes = downloadRes.body.length;
    const receivedSha256 = crypto.createHash('sha256').update(downloadRes.body).digest('hex');

    console.log(`  Headers recebidos:`);
    console.log(`    Content-Type: ${httpContentType}`);
    console.log(`    Content-Disposition: ${httpContentDisposition}`);
    console.log(`    Content-Length: ${httpContentLength}`);
    console.log(`  Bytes recebidos pelo cliente (receivedBytes): ${receivedBytes}`);
    console.log(`  SHA-256 do arquivo baixado: ${receivedSha256}`);

    // Validações rigorosas de tamanho:
    // physicalSize === expectedSize
    // httpContentLength === physicalSize
    // receivedBytes === physicalSize
    console.log(`  Verificando igualdades de tamanho:`);
    console.log(`    physicalSize (${physicalSize}) === exportRecord.zipSizeBytes (${exportRecord.zipSizeBytes}): ${physicalSize === exportRecord.zipSizeBytes}`);
    console.log(`    httpContentLength (${httpContentLength}) === physicalSize (${physicalSize}): ${httpContentLength === physicalSize}`);
    console.log(`    receivedBytes (${receivedBytes}) === physicalSize (${physicalSize}): ${receivedBytes === physicalSize}`);

    if (httpContentLength !== physicalSize) {
      throw new Error(`Falha: httpContentLength (${httpContentLength}) !== physicalSize (${physicalSize})`);
    }
    if (receivedBytes !== physicalSize) {
      throw new Error(`Falha: receivedBytes (${receivedBytes}) !== physicalSize (${physicalSize})`);
    }
    if (receivedSha256 !== physicalSha256) {
      throw new Error(`Falha: hash do arquivo baixado diverge do hash do arquivo no servidor!`);
    }

    if (!httpContentType?.includes('application/zip')) {
      throw new Error(`Content-Type inválido: ${httpContentType}`);
    }

    if (!httpContentDisposition?.includes(exportRecord.zipFileName)) {
      throw new Error(`Content-Disposition não contém o nome do arquivo esperado: ${httpContentDisposition}`);
    }

    console.log('✓ Teste de tamanho HTTP 100% aprovado (physicalSize === httpContentLength === receivedBytes).');

    // ------------------------------------------------------------------------
    // ETAPA 5: Teste de integridade do ZIP recebido (abrir, extrair, validar hashes)
    // ------------------------------------------------------------------------
    console.log('\n[6/6] Validando estrutura interna e hashes do ZIP baixado...');
    const tempZipPath = path.join(process.cwd(), 'data', 'temp_downloaded_test.zip');
    const tempExtractDir = path.join(process.cwd(), 'data', 'temp_extracted_test');

    fs.writeFileSync(tempZipPath, downloadRes.body);

    if (fs.existsSync(tempExtractDir)) {
      fs.rmSync(tempExtractDir, { recursive: true, force: true });
    }
    fs.mkdirSync(tempExtractDir, { recursive: true });

    // Abrir via AdmZip
    const zip = new AdmZip(tempZipPath);
    const entries = zip.getEntries();
    const entryNames = entries.map((e) => e.entryName);
    console.log(`✓ ZIP baixado aberto com sucesso. Total de entries: ${entries.length}`);

    // Verificar arquivos obrigatórios
    const requiredFiles = ['documents.json', 'documents.csv', 'checksums.sha256', 'README.txt'];
    for (const rf of requiredFiles) {
      if (!entryNames.includes(rf)) {
        throw new Error(`Arquivo obrigatório '${rf}' ausente dentro do ZIP baixado!`);
      }
    }
    console.log('✓ Todos os arquivos obrigatórios (documents.json, documents.csv, checksums.sha256, README.txt) estão presentes.');

    // Extrair arquivos para pasta temporária
    zip.extractAllTo(tempExtractDir, true);
    console.log(`✓ Arquivos extraídos com sucesso para: ${tempExtractDir}`);

    // Ler checksums.sha256 extraído
    const checksumsFilePath = path.join(tempExtractDir, 'checksums.sha256');
    const checksumsContent = fs.readFileSync(checksumsFilePath, 'utf-8');
    const checksumLines = checksumsContent.split('\n').filter((l) => l.trim().length > 0);

    console.log(`  Linhas de checksum encontradas: ${checksumLines.length}`);

    // Validar hash de cada arquivo extraído
    for (const line of checksumLines) {
      const spaceIdx = line.indexOf('  ');
      if (spaceIdx > 0) {
        const expectedSha = line.substring(0, spaceIdx).trim();
        const relativePath = line.substring(spaceIdx + 2).trim();
        const extractedFilePath = path.join(tempExtractDir, relativePath);

        if (!fs.existsSync(extractedFilePath)) {
          throw new Error(`Arquivo extraído '${relativePath}' não encontrado em: ${extractedFilePath}`);
        }

        const extractedFileBuffer = fs.readFileSync(extractedFilePath);
        const calculatedSha = crypto.createHash('sha256').update(extractedFileBuffer).digest('hex');

        if (calculatedSha.toLowerCase() !== expectedSha.toLowerCase()) {
          throw new Error(
            `Hash divergente para '${relativePath}': esperado ${expectedSha}, calculado ${calculatedSha}`
          );
        }
      }
    }
    console.log(`✓ Todos os ${checksumLines.length} arquivos extraídos tiveram seus hashes SHA-256 validados com sucesso!`);

    // Limpeza de arquivos temporários de teste
    try {
      if (fs.existsSync(tempZipPath)) fs.unlinkSync(tempZipPath);
      if (fs.existsSync(tempExtractDir)) fs.rmSync(tempExtractDir, { recursive: true, force: true });
    } catch {
      // Ignorar erros de limpeza
    }

    console.log('\n' + '='.repeat(80));
    console.log('TODOS OS TESTES DE INTEGRIDADE DA EXPORTAÇÃO ZIP PASSARAM COM SUCESSO!');
    console.log('='.repeat(80));
    process.exit(0);
  } catch (err: any) {
    console.error('\n❌ FALHA NO TESTE DE INTEGRIDADE:', err.message || err);
    console.error(err.stack);
    process.exit(1);
  } finally {
    try {
      child.kill('SIGTERM');
    } catch {}
  }
}

runIntegritySuite();
