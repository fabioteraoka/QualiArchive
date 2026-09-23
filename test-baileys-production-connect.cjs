/**
 * Teste Automatizado de Conexão Baileys em Produção (CommonJS):
 *
 * 1. Confirma que a referência a makeWASocket é uma função em ambiente Node/CJS.
 * 2. Inicializa o build real de produção (node dist/server.cjs) em porta isolada.
 * 3. Envia POST /api/baileys/connect.
 * 4. Valida que o endpoint retorna HTTP 200 com status "GERANDO_QR" sem erros 500.
 * 5. Valida que nenhum "TypeError: ... is not a function" é registrado nos logs.
 */

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const TEST_PORT = String(4950 + Math.floor(Math.random() * 400));
const TEST_DIR = path.join(process.cwd(), 'data', 'test_baileys_prod_' + Date.now());
const TEST_DB = path.join(TEST_DIR, 'db.json');
const TEST_STORAGE = path.join(TEST_DIR, 'storage');
const TEST_AUTH = path.join(TEST_DIR, 'baileys_auth');

fs.mkdirSync(TEST_STORAGE, { recursive: true });
fs.mkdirSync(TEST_AUTH, { recursive: true });

console.log('================================================================================');
console.log('TESTE DE COMPATIBILIDADE BAILEYS EM PRODUÇÃO (NODE/COMMONJS)');
console.log(`Porta: ${TEST_PORT} | Auth Dir: ${TEST_AUTH}`);
console.log('================================================================================\n');

// 1. Verificação direta de makeWASocket via require em Node CJS
const baileysMod = require('@whiskeysockets/baileys');
const rawMakeWASocket = baileysMod.makeWASocket;
const defaultMakeWASocket = baileysMod.default;
const resolvedFn = typeof rawMakeWASocket === 'function' ? rawMakeWASocket : defaultMakeWASocket;

if (typeof resolvedFn !== 'function') {
  console.error('✗ [FALHA] makeWASocket não pôde ser resolvido como função!');
  process.exit(1);
}
console.log('✓ [ITEM 1] makeWASocket validado como função em runtime CommonJS (typeof =', typeof resolvedFn, ')');

// 2. Inicializar dist/server.cjs em processo isolado
const serverProcess = spawn('node', ['dist/server.cjs'], {
  env: {
    ...process.env,
    PORT: TEST_PORT,
    NODE_ENV: 'production',
    STORAGE_MODE: 'local',
    DATABASE_PATH: TEST_DB,
    STORAGE_PATH: TEST_STORAGE,
    BAILEYS_AUTH_PATH: TEST_AUTH,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverLogs = '';
serverProcess.stdout.on('data', (d) => {
  serverLogs += d.toString();
});
serverProcess.stderr.on('data', (d) => {
  serverLogs += d.toString();
});

function httpRequest(options) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: Number(TEST_PORT),
        method: options.method,
        path: options.path,
        headers: options.headers || {},
        agent: false,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          resolve({ statusCode: res.statusCode || 0, body });
        });
      }
    );
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function waitForServer() {
  for (let i = 0; i < 20; i++) {
    try {
      const res = await httpRequest({ method: 'GET', path: '/health' });
      if (res.statusCode === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw new Error('Servidor não inicializou no tempo limite.\nLogs:\n' + serverLogs);
}

async function runTest() {
  try {
    await waitForServer();
    console.log('✓ [ITEM 2] Servidor de produção (dist/server.cjs) iniciado com sucesso.\n');

    // 3. Chamar POST /api/baileys/connect
    console.log('[API] Enviando POST /api/baileys/connect...');
    const connectRes = await httpRequest({ method: 'POST', path: '/api/baileys/connect' });
    console.log(`[API] Resposta recebida: HTTP ${connectRes.statusCode}`);
    console.log(`[API] Payload: ${connectRes.body}`);

    if (connectRes.statusCode !== 200) {
      console.error(`✗ [FALHA] Esperava HTTP 200, recebeu ${connectRes.statusCode}`);
      serverProcess.kill();
      process.exit(1);
    }
    console.log('✓ [ITEM 3] POST /api/baileys/connect retornou HTTP 200 sem falha imediata.');

    // 4. Verificar se o socket foi inicializado e o status passou para GERANDO_QR ou similar
    const payload = JSON.parse(connectRes.body);
    if (!payload.status || (payload.status.status !== 'GERANDO_QR' && payload.status.status !== 'AGUARDANDO_SCAN')) {
      console.error('✗ [FALHA] Status inesperado do conector:', payload.status);
      serverProcess.kill();
      process.exit(1);
    }
    console.log('✓ [ITEM 4] Status do conector Baileys atualizado com sucesso para:', payload.status.status);

    // 5. Aguardar 2 segundos e verificar que nenhum erro de função ocorreu nos logs
    await new Promise((r) => setTimeout(r, 2000));

    if (serverLogs.includes('TypeError: (0 , import_baileys.default) is not a function') || serverLogs.includes('is not a function')) {
      console.error('✗ [FALHA] Erro de tipo encontrado nos logs do servidor:\n', serverLogs);
      serverProcess.kill();
      process.exit(1);
    }
    console.log('✓ [ITEM 5] Nenhum erro "is not a function" ocorreu nos logs do servidor.');

    // 6. Verificar GET /api/baileys/status
    const statusRes = await httpRequest({ method: 'GET', path: '/api/baileys/status' });
    const statusData = JSON.parse(statusRes.body);
    console.log('✓ [ITEM 6] GET /api/baileys/status retornou status:', statusData.status);

    console.log('\n================================================================================');
    console.log('TESTE DE PRODUÇÃO CONCLUÍDO COM 100% DE SUCESSO!');
    console.log('================================================================================');

    serverProcess.kill('SIGTERM');
    process.exit(0);
  } catch (err) {
    console.error('✗ [ERRO INESPERADO]:', err.message);
    console.error('Logs do servidor:\n', serverLogs);
    serverProcess.kill('SIGTERM');
    process.exit(1);
  }
}

runTest();
