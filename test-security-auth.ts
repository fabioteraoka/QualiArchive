/**
 * Bateria de Testes Automatizados de Segurança & Superfície Administrativa:
 *
 * 1. GET /health funciona sem autenticação (Render healthcheck)
 * 2. Rotas administrativas sem autenticação retornam 401/403
 * 3. Usuário autenticado (via cookie de sessão) consegue acessar o dashboard
 * 4. Usuário autenticado consegue listar exports (GET /api/exports)
 * 5. Usuário autenticado consegue gerar export (POST /api/exports)
 * 6. Usuário autenticado consegue baixar export (GET /api/exports/:id/download)
 * 7. Usuário NÃO autenticado NÃO consegue gerar export (retorna 401)
 * 8. Usuário NÃO autenticado NÃO consegue controlar Baileys (connect/disconnect/logout retornam 401)
 * 9. /api/v1/* continua exigindo QUALIS_API_KEY (sem chave = 401, com chave = 200)
 * 10. QUALIS_API_KEY não aparece em nenhum arquivo gerado do bundle frontend (dist)
 */

import { spawn } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';

const TEST_PORT = String(3980 + Math.floor(Math.random() * 500));
const TEST_DATA_DIR = path.join(process.cwd(), 'data', 'test_sec_' + Date.now());
const TEST_STORAGE_DIR = path.join(TEST_DATA_DIR, 'storage');
const TEST_DB_PATH = path.join(TEST_DATA_DIR, 'db.json');
const TEST_EXPORTS_DIR = path.join(TEST_DATA_DIR, 'exports');

fs.mkdirSync(TEST_STORAGE_DIR, { recursive: true });
fs.mkdirSync(TEST_EXPORTS_DIR, { recursive: true });

const TEST_QUALIS_API_KEY = 'secret_qualis_api_key_render_prod_987654';
const TEST_ADMIN_PASSWORD = 'admin_super_password_render_2026';

const testEnv: Record<string, string | undefined> = {
  ...process.env,
  PORT: TEST_PORT,
  STORAGE_MODE: 'local',
  DATABASE_PATH: TEST_DB_PATH,
  STORAGE_PATH: TEST_STORAGE_DIR,
  EXPORTS_PATH: TEST_EXPORTS_DIR,
  QUALIS_API_KEY: TEST_QUALIS_API_KEY,
  ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
};

delete testEnv.FIREBASE_PROJECT_ID;
delete testEnv.FIREBASE_CLIENT_EMAIL;
delete testEnv.FIREBASE_PRIVATE_KEY;
delete testEnv.FIREBASE_STORAGE_BUCKET;

console.log('================================================================================');
console.log('BATERIA DE TESTES DE SEGURANÇA & SUPERFÍCIE ADMINISTRATIVA (QUALIARCHIVE)');
console.log(`Porta do Teste: ${TEST_PORT} | Modo: LOCAL | Admin Password: Configurada`);
console.log('================================================================================\n');

function httpRequest(options: {
  method: string;
  path: string;
  headers?: Record<string, string | number>;
  body?: Buffer | string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const combinedHeaders: Record<string, string | number> = { ...options.headers };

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

// Inicia servidor em processo isolado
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
      const res = await httpRequest({ method: 'GET', path: '/health' });
      if (res.statusCode === 200) {
        return;
      }
    } catch {
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw new Error(`Servidor não subiu dentro do tempo limite.\nLogs:\n${serverLogs}`);
}

async function runSecuritySuite() {
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testNum: number, desc: string) {
    if (condition) {
      console.log(`✓ [ITEM ${testNum}] ${desc}`);
      passed++;
    } else {
      console.error(`✗ [FALHA ITEM ${testNum}] ${desc}`);
      failed++;
    }
  }

  try {
    await waitForServer();
    console.log('✓ Servidor QualiArchive inicializado e pronto para testes de segurança.\n');

    // 1. GET /health funciona sem autenticação (Render Health Check)
    const healthRes = await httpRequest({ method: 'GET', path: '/health' });
    const apiHealthRes = await httpRequest({ method: 'GET', path: '/api/health' });
    const healthOk = healthRes.statusCode === 200 && apiHealthRes.statusCode === 200;
    assert(healthOk, 1, 'GET /health e /api/health funcionam sem autenticação (retornam 200 OK)');

    // 2. Rotas administrativas sem autenticação retornam 401
    const unauthDocs = await httpRequest({ method: 'GET', path: '/api/documents' });
    const unauthGroups = await httpRequest({ method: 'GET', path: '/api/groups' });
    const unauthLogs = await httpRequest({ method: 'GET', path: '/api/logs' });
    const unauthTests = await httpRequest({ method: 'GET', path: '/api/tests' });
    const unauthDiag = await httpRequest({ method: 'GET', path: '/api/diagnostic' });
    const unauthLegacyGroups = await httpRequest({ method: 'GET', path: '/groups' });

    const allAdmin401 =
      unauthDocs.statusCode === 401 &&
      unauthGroups.statusCode === 401 &&
      unauthLogs.statusCode === 401 &&
      unauthTests.statusCode === 401 &&
      unauthDiag.statusCode === 401 &&
      unauthLegacyGroups.statusCode === 401;

    assert(
      allAdmin401,
      2,
      `Rotas administrativas (/api/documents, /api/groups, /api/logs, /api/tests, /api/diagnostic, /groups) retornam 401 Unauthorized sem autenticação`
    );

    // 7. Usuário NÃO autenticado NÃO consegue gerar export
    const unauthExportPost = await httpRequest({
      method: 'POST',
      path: '/api/exports',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ year: 2026, month: 3 }),
    });
    assert(
      unauthExportPost.statusCode === 401,
      7,
      `Usuário não autenticado NÃO consegue gerar export em POST /api/exports (status: ${unauthExportPost.statusCode})`
    );

    // 8. Usuário NÃO autenticado NÃO consegue controlar Baileys
    const unauthBaileysConnect = await httpRequest({ method: 'POST', path: '/api/baileys/connect' });
    const unauthBaileysDisconnect = await httpRequest({ method: 'POST', path: '/api/baileys/disconnect' });
    const unauthBaileysLogout = await httpRequest({ method: 'POST', path: '/api/baileys/logout' });
    const unauthBaileysAuthGroup = await httpRequest({
      method: 'POST',
      path: '/api/baileys/authorize-group',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jid: 'test@g.us', name: 'Test' }),
    });
    const unauthBaileysStatus = await httpRequest({ method: 'GET', path: '/api/baileys/status' });

    const baileysProtected =
      unauthBaileysConnect.statusCode === 401 &&
      unauthBaileysDisconnect.statusCode === 401 &&
      unauthBaileysLogout.statusCode === 401 &&
      unauthBaileysAuthGroup.statusCode === 401 &&
      unauthBaileysStatus.statusCode === 401;

    assert(
      baileysProtected,
      8,
      `Usuário não autenticado NÃO consegue controlar Baileys nem consultar QR/Status (todos 401 Unauthorized)`
    );

    // 3. Usuário autenticado consegue acessar dashboard
    // 3.1 Testar falha de login com senha incorreta
    const wrongLoginRes = await httpRequest({
      method: 'POST',
      path: '/api/auth/login',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong_password_attempt' }),
    });
    const wrongLoginRejected = wrongLoginRes.statusCode === 401;

    // 3.2 Login com senha correta
    const validLoginRes = await httpRequest({
      method: 'POST',
      path: '/api/auth/login',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: TEST_ADMIN_PASSWORD }),
    });

    const setCookieHeader = validLoginRes.headers['set-cookie'];
    let sessionCookie = '';
    if (setCookieHeader && setCookieHeader.length > 0) {
      const match = setCookieHeader[0].match(/qualiarchive_session=[^;]+/);
      if (match) {
        sessionCookie = match[0];
      }
    }

    const loginSuccess = validLoginRes.statusCode === 200 && Boolean(sessionCookie);

    // 3.3 Acesso com cookie de sessão ao dashboard
    const authStatusRes = await httpRequest({
      method: 'GET',
      path: '/api/auth/status',
      headers: { Cookie: sessionCookie },
    });
    const authStatusData = JSON.parse(authStatusRes.body.toString('utf-8'));

    const authDocsRes = await httpRequest({
      method: 'GET',
      path: '/api/documents',
      headers: { Cookie: sessionCookie },
    });

    const authGroupsRes = await httpRequest({
      method: 'GET',
      path: '/api/groups',
      headers: { Cookie: sessionCookie },
    });

    const dashboardAccessOk =
      wrongLoginRejected &&
      loginSuccess &&
      authStatusData.authenticated === true &&
      authDocsRes.statusCode === 200 &&
      authGroupsRes.statusCode === 200;

    assert(
      dashboardAccessOk,
      3,
      `Usuário autenticado via POST /api/auth/login recebe cookie HttpOnly e acessa endpoints do dashboard com status 200`
    );

    // 4. Usuário autenticado consegue listar exports
    const authListExports = await httpRequest({
      method: 'GET',
      path: '/api/exports',
      headers: { Cookie: sessionCookie },
    });
    const exportsData = JSON.parse(authListExports.body.toString('utf-8'));
    assert(
      authListExports.statusCode === 200 && Array.isArray(exportsData.data),
      4,
      `Usuário autenticado lista exports com sucesso em GET /api/exports (status 200)`
    );

    // 5. Usuário autenticado consegue gerar export
    const now = new Date();
    const authGenerateExport = await httpRequest({
      method: 'POST',
      path: '/api/exports',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
      },
      body: JSON.stringify({ year: now.getFullYear(), month: now.getMonth() + 1 }),
    });

    const exportGenData = JSON.parse(authGenerateExport.body.toString('utf-8'));
    const generatedExportId = exportGenData.export?.id;

    assert(
      authGenerateExport.statusCode === 201 && Boolean(generatedExportId),
      5,
      `Usuário autenticado gera export com sucesso em POST /api/exports (status 201, id: ${generatedExportId})`
    );

    // 6. Usuário autenticado consegue baixar export
    let downloadOk = false;
    if (generatedExportId) {
      const downloadRes = await httpRequest({
        method: 'GET',
        path: `/api/exports/${generatedExportId}/download`,
        headers: { Cookie: sessionCookie },
      });

      const isZip =
        downloadRes.statusCode === 200 &&
        downloadRes.body.length > 4 &&
        downloadRes.body[0] === 0x50 &&
        downloadRes.body[1] === 0x4b;

      downloadOk = isZip;
    }

    assert(
      downloadOk,
      6,
      `Usuário autenticado baixa export ZIP com sucesso em GET /api/exports/:id/download (bytes recebidos com cabeçalho ZIP)`
    );

    const unauthDownload = await httpRequest({
      method: 'GET',
      path: `/api/exports/${generatedExportId}/download`,
    });
    assert(
      unauthDownload.statusCode === 401,
      6,
      `Download de export sem autenticação é bloqueado com 401 Unauthorized`
    );

    // 9. /api/v1 continua exigindo QUALIS_API_KEY
    const v1NoAuth = await httpRequest({ method: 'GET', path: '/api/v1/documents' });
    const v1WrongAuth = await httpRequest({
      method: 'GET',
      path: '/api/v1/documents',
      headers: { Authorization: 'Bearer chave_invalida_999' },
    });
    const v1ValidAuth = await httpRequest({
      method: 'GET',
      path: '/api/v1/documents',
      headers: { Authorization: `Bearer ${TEST_QUALIS_API_KEY}` },
    });
    const v1ValidXApiKey = await httpRequest({
      method: 'GET',
      path: '/api/v1/documents',
      headers: { 'x-api-key': TEST_QUALIS_API_KEY },
    });

    const v1SecurityOk =
      v1NoAuth.statusCode === 401 &&
      v1WrongAuth.statusCode === 401 &&
      v1ValidAuth.statusCode === 200 &&
      v1ValidXApiKey.statusCode === 200;

    assert(
      v1SecurityOk,
      9,
      `/api/v1/* continua estritamente protegido por QUALIS_API_KEY (sem chave = 401, com chave = 200)`
    );

    // 10. QUALIS_API_KEY não aparece no bundle frontend
    const distPath = path.join(process.cwd(), 'dist');
    let leakedInBundle = false;
    let checkedFiles = 0;

    if (fs.existsSync(distPath)) {
      function scanDir(dir: string) {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          const fullPath = path.join(dir, file);
          const stat = fs.statSync(fullPath);
          if (stat.isDirectory()) {
            scanDir(fullPath);
          } else if (file.endsWith('.js') || file.endsWith('.html') || file.endsWith('.css')) {
            checkedFiles++;
            const content = fs.readFileSync(fullPath, 'utf-8');
            if (
              content.includes(TEST_QUALIS_API_KEY) ||
              content.includes(TEST_ADMIN_PASSWORD) ||
              content.includes('VITE_QUALIS_API_KEY')
            ) {
              leakedInBundle = true;
              console.error(`[LEAK DETECTED] Segredo encontrado no arquivo: ${fullPath}`);
            }
          }
        }
      }
      scanDir(distPath);
    }

    assert(
      !leakedInBundle && checkedFiles > 0,
      10,
      `QUALIS_API_KEY e ADMIN_PASSWORD NÃO vazam no bundle frontend (${checkedFiles} arquivos inspecionados em dist)`
    );

    console.log('\n================================================================================');
    console.log(`RESULTADO DA BATERIA DE SEGURANÇA: ${passed} APROVADOS, ${failed} FALHAS`);
    console.log('================================================================================');

    try {
      child.kill('SIGTERM');
    } catch {}

    if (failed > 0) {
      process.exit(1);
    } else {
      process.exit(0);
    }
  } catch (err: any) {
    console.error('[ERRO NO TESTE DE SEGURANÇA]', err.message);
    console.error('[LOGS DO SERVIDOR]', serverLogs);
    try {
      child.kill('SIGTERM');
    } catch {}
    process.exit(1);
  }
}

runSecuritySuite();
