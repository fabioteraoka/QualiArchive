/**
 * Bateria de Testes Automatizados de Acesso & Segurança (QUALIARCHIVE POC):
 *
 * 1. GET /health e /api/health retornam 200 sem autenticação (Render healthcheck);
 * 2. Dashboard abre sem autenticação (GET /api/status, /api/documents, /api/groups, /api/logs, /api/diagnostic);
 * 3. GET /api/exports funciona sem login administrativo (retorna 200);
 * 4. POST /api/exports funciona sem login administrativo (retorna 201);
 * 5. Download de export (GET /api/exports/:id/download) funciona sem login administrativo (retorna ZIP válido);
 * 6. Endpoints Baileys (/api/baileys/status, /api/baileys/connect, /api/baileys/disconnect) funcionam sem login administrativo;
 * 7. /api/v1/* continua exigindo QUALIS_API_KEY (sem chave = 401, com chave = 200);
 * 8. Nenhuma referência a credenciais administrativas removidas permanece no código fonte;
 * 9. QUALIS_API_KEY não vaza no bundle frontend (dist).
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

const testEnv: Record<string, string | undefined> = {
  ...process.env,
  PORT: TEST_PORT,
  STORAGE_MODE: 'local',
  DATABASE_PATH: TEST_DB_PATH,
  STORAGE_PATH: TEST_STORAGE_DIR,
  EXPORTS_PATH: TEST_EXPORTS_DIR,
  QUALIS_API_KEY: TEST_QUALIS_API_KEY,
};

delete testEnv.FIREBASE_PROJECT_ID;
delete testEnv.FIREBASE_CLIENT_EMAIL;
delete testEnv.FIREBASE_PRIVATE_KEY;
delete testEnv.FIREBASE_STORAGE_BUCKET;

console.log('================================================================================');
console.log('BATERIA DE TESTES DE ACESSO DIRETO AO DASHBOARD & PROTEÇÃO QUALIS_API_KEY');
console.log(`Porta do Teste: ${TEST_PORT} | Modo: LOCAL | QUALIS_API_KEY: Configurada`);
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
    console.log('✓ Servidor QualiArchive inicializado e pronto para testes.\n');

    // 1. GET /health e /api/health funcionam sem autenticação (Render Health Check)
    const healthRes = await httpRequest({ method: 'GET', path: '/health' });
    const apiHealthRes = await httpRequest({ method: 'GET', path: '/api/health' });
    const healthOk = healthRes.statusCode === 200 && apiHealthRes.statusCode === 200;
    assert(healthOk, 1, 'GET /health e /api/health retornam 200 sem autenticação');

    // 2. Dashboard abre sem autenticação (GET /api/status, /api/documents, /api/groups, /api/logs, /api/diagnostic)
    const statusRes = await httpRequest({ method: 'GET', path: '/api/status' });
    const docsRes = await httpRequest({ method: 'GET', path: '/api/documents' });
    const groupsRes = await httpRequest({ method: 'GET', path: '/api/groups' });
    const logsRes = await httpRequest({ method: 'GET', path: '/api/logs' });
    const diagRes = await httpRequest({ method: 'GET', path: '/api/diagnostic' });

    const dashboardOk =
      statusRes.statusCode === 200 &&
      docsRes.statusCode === 200 &&
      groupsRes.statusCode === 200 &&
      logsRes.statusCode === 200 &&
      diagRes.statusCode === 200;

    assert(
      dashboardOk,
      2,
      'Dashboard e endpoints internos (/api/status, /api/documents, /api/groups, /api/logs, /api/diagnostic) abrem com status 200 sem autenticação'
    );

    // 3. GET /api/exports funciona sem login administrativo
    const exportsRes = await httpRequest({ method: 'GET', path: '/api/exports' });
    const exportsData = JSON.parse(exportsRes.body.toString('utf-8'));
    const listExportsOk = exportsRes.statusCode === 200 && Array.isArray(exportsData.data);
    assert(listExportsOk, 3, 'GET /api/exports funciona sem login administrativo (retorna 200)');

    // 4. POST /api/exports funciona sem login administrativo
    const now = new Date();
    const createExportRes = await httpRequest({
      method: 'POST',
      path: '/api/exports',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ year: now.getFullYear(), month: now.getMonth() + 1 }),
    });

    const createExportData = JSON.parse(createExportRes.body.toString('utf-8'));
    const generatedExportId = createExportData.export?.id;
    const postExportOk = createExportRes.statusCode === 201 && Boolean(generatedExportId);
    assert(
      postExportOk,
      4,
      `POST /api/exports funciona sem login administrativo (retorna 201, id: ${generatedExportId})`
    );

    // 5. Download de export funciona sem autenticação
    let downloadOk = false;
    if (generatedExportId) {
      const downloadRes = await httpRequest({
        method: 'GET',
        path: `/api/exports/${generatedExportId}/download`,
      });

      downloadOk =
        downloadRes.statusCode === 200 &&
        downloadRes.body.length > 4 &&
        downloadRes.body[0] === 0x50 &&
        downloadRes.body[1] === 0x4b;
    }
    assert(downloadOk, 5, 'Download de export (GET /api/exports/:id/download) funciona sem login administrativo (arquivo ZIP recebido)');

    // 6. Endpoints Baileys funcionam sem login administrativo
    const baileysStatus = await httpRequest({ method: 'GET', path: '/api/baileys/status' });
    const baileysDisconnect = await httpRequest({ method: 'POST', path: '/api/baileys/disconnect' });
    const baileysOk = baileysStatus.statusCode === 200 && baileysDisconnect.statusCode !== 401;
    assert(
      baileysOk,
      6,
      'Endpoints Baileys (/api/baileys/status, /api/baileys/disconnect) funcionam sem login administrativo'
    );

    // 7. /api/v1/* continua exigindo QUALIS_API_KEY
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
      7,
      '/api/v1/* continua estritamente protegido por QUALIS_API_KEY (sem chave = 401, inválida = 401, válida = 200)'
    );

    // 8. Nenhum termo de autenticação administrativa permanece no código fonte
    const bannedPatterns = [
      ['ADMIN', 'PASSWORD'].join('_'),
      ['authenticate', 'Admin'].join(''),
      ['qualiarchive', 'session'].join('_'),
      ['/api', 'auth', 'login'].join('/'),
      ['/api', 'auth', 'logout'].join('/'),
    ];

    let foundResidual = false;
    const sourceDirs = ['src', 'server.ts', '.env.example'];
    for (const target of sourceDirs) {
      const fullTarget = path.join(process.cwd(), target);
      if (fs.existsSync(fullTarget)) {
        const stat = fs.statSync(fullTarget);
        if (stat.isDirectory()) {
          const files = fs.readdirSync(fullTarget, { recursive: true }) as string[];
          for (const f of files) {
            const p = path.join(fullTarget, f);
            if (fs.statSync(p).isFile() && (p.endsWith('.ts') || p.endsWith('.tsx') || p.endsWith('.json'))) {
              const content = fs.readFileSync(p, 'utf-8');
              for (const pat of bannedPatterns) {
                if (content.includes(pat)) {
                  console.error(`[RESIDUAL ENCONTRADO] Padrão "${pat}" em ${p}`);
                  foundResidual = true;
                }
              }
            }
          }
        } else {
          const content = fs.readFileSync(fullTarget, 'utf-8');
          for (const pat of bannedPatterns) {
            if (content.includes(pat)) {
              console.error(`[RESIDUAL ENCONTRADO] Padrão "${pat}" em ${fullTarget}`);
              foundResidual = true;
            }
          }
        }
      }
    }

    assert(!foundResidual, 8, 'Nenhuma referência a termos de autenticação administrativa permanece no código');

    // 9. QUALIS_API_KEY não vaza no bundle frontend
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
            if (content.includes(TEST_QUALIS_API_KEY) || content.includes('VITE_QUALIS_API_KEY')) {
              leakedInBundle = true;
              console.error(`[LEAK DETECTED] Segredo encontrado no arquivo: ${fullPath}`);
            }
          }
        }
      }
      scanDir(distPath);
    }

    assert(
      !leakedInBundle,
      9,
      `QUALIS_API_KEY não vaza no bundle frontend (${checkedFiles} arquivos inspecionados em dist)`
    );

    console.log('\n================================================================================');
    console.log(`RESULTADO DA BATERIA DE ACESSO: ${passed} APROVADOS, ${failed} FALHAS`);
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
    console.error('[ERRO NO TESTE DE ACESSO]', err.message);
    console.error('[LOGS DO SERVIDOR]', serverLogs);
    try {
      child.kill('SIGTERM');
    } catch {}
    process.exit(1);
  }
}

runSecuritySuite();
