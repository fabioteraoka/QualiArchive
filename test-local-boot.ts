/**
 * Automated test script to verify Requirement 9:
 * - STORAGE_MODE=local;
 * - Todas as FIREBASE_* ausentes;
 * - Iniciar o servidor e confirmar que sobe sem erro;
 * - Confirmar que /api/diagnostic retorna Firebase=DESATIVADO.
 */

import { spawn } from 'child_process';
import http from 'http';

// 1. Garantir ambiente estritamente local e sem nenhuma variável FIREBASE_*
const testEnv: Record<string, string | undefined> = {
  ...process.env,
  PORT: '3999',
  STORAGE_MODE: 'local',
};

delete testEnv.FIREBASE_PROJECT_ID;
delete testEnv.FIREBASE_CLIENT_EMAIL;
delete testEnv.FIREBASE_PRIVATE_KEY;
delete testEnv.FIREBASE_STORAGE_BUCKET;

console.log('[TEST] Iniciando servidor no modo estritamente LOCAL na porta 3999...');
console.log('[TEST] Verificando ausência de credenciais Firebase no ambiente de teste:');
console.log('  FIREBASE_PROJECT_ID:', testEnv.FIREBASE_PROJECT_ID || '(AUSENTE)');
console.log('  FIREBASE_CLIENT_EMAIL:', testEnv.FIREBASE_CLIENT_EMAIL || '(AUSENTE)');
console.log('  FIREBASE_PRIVATE_KEY:', testEnv.FIREBASE_PRIVATE_KEY || '(AUSENTE)');
console.log('  FIREBASE_STORAGE_BUCKET:', testEnv.FIREBASE_STORAGE_BUCKET || '(AUSENTE)');

const child = spawn('npx', ['tsx', 'server.ts'], {
  env: testEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverStarted = false;
let outputLogs = '';

child.stdout.on('data', (data) => {
  const str = data.toString();
  outputLogs += str;
  if (str.includes('Servidor QualiArchive ativo') || str.includes('PORT')) {
    serverStarted = true;
  }
});

child.stderr.on('data', (data) => {
  outputLogs += data.toString();
});

function pollDiagnostic(retries = 15): Promise<any> {
  return new Promise((resolve, reject) => {
    const attempt = (remaining: number) => {
      const req = http.get('http://127.0.0.1:3999/api/diagnostic', (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve(parsed);
          } catch (e) {
            reject(new Error(`Failed to parse json: ${body}`));
          }
        });
      });

      req.on('error', (err) => {
        if (remaining > 0) {
          setTimeout(() => attempt(remaining - 1), 1000);
        } else {
          reject(err);
        }
      });
    };

    attempt(retries);
  });
}

async function runTest() {
  try {
    const diagnostic = await pollDiagnostic();
    console.log('[TEST] Resposta de /api/diagnostic recebida com sucesso:');
    console.log('  storageMode:', diagnostic.storageMode);
    console.log('  firebaseStatus:', diagnostic.firebaseStatus);
    console.log('  storageLocalStatus:', diagnostic.storageLocalStatus);

    let failed = false;

    if (diagnostic.storageMode !== 'LOCAL') {
      console.error(`[FAIL] storageMode esperado 'LOCAL', recebido: ${diagnostic.storageMode}`);
      failed = true;
    }

    if (diagnostic.firebaseStatus !== 'DESATIVADO') {
      console.error(`[FAIL] firebaseStatus esperado 'DESATIVADO', recebido: ${diagnostic.firebaseStatus}`);
      failed = true;
    }

    if (diagnostic.storageLocalStatus !== 'ATIVO') {
      console.error(`[FAIL] storageLocalStatus esperado 'ATIVO', recebido: ${diagnostic.storageLocalStatus}`);
      failed = true;
    }

    if (failed) {
      process.exit(1);
    } else {
      console.log('[PASS] Teste automatizado 100% aprovado! Servidor subiu sem credenciais Firebase e /api/diagnostic retornou Firebase=DESATIVADO.');
      process.exit(0);
    }
  } catch (err: any) {
    console.error('[TEST ERROR]', err.message);
    console.error('[SERVER LOGS]', outputLogs);
    process.exit(1);
  } finally {
    child.kill('SIGTERM');
  }
}

runTest();
