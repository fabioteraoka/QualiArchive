/**
 * Automated test script to verify Requirement 9:
 * - STORAGE_MODE=local;
 * - Todas as FIREBASE_* ausentes;
 * - Iniciar o servidor e confirmar que sobe sem erro;
 * - Confirmar que /api/diagnostic retorna Firebase=DESATIVADO;
 * - Confirmar preservação de arquivo original e hash SHA-256 intacto.
 */

import { spawn } from 'child_process';
import http from 'http';
import crypto from 'crypto';

const TEST_PORT = String(3900 + Math.floor(Math.random() * 500));
const TEST_ADMIN_KEY = 'test_boot_key_2026';

// 1. Garantir ambiente estritamente local e sem nenhuma variável FIREBASE_*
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

console.log(`[TEST] Iniciando servidor no modo estritamente LOCAL na porta ${TEST_PORT}...`);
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

function pollDiagnostic(retries = 20): Promise<any> {
  return new Promise((resolve, reject) => {
    const attempt = (remaining: number) => {
      const req = http.request(
        `http://127.0.0.1:${TEST_PORT}/api/diagnostic`,
        {
          method: 'GET',
          agent: false,
          headers: {
            Connection: 'close',
            Authorization: `Bearer ${TEST_ADMIN_KEY}`,
          },
        },
        (res) => {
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
        }
      );

      req.on('error', (err) => {
        if (remaining > 0) {
          setTimeout(() => attempt(remaining - 1), 600);
        } else {
          reject(err);
        }
      });
      req.end();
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
    }

    // 2. Testar captura e integridade física de arquivo via API (preservação de bytes e SHA-256)
    console.log('[TEST] Testando endpoint /api/documents/capture para validar integridade de bytes e hash SHA-256...');
    const groupsRes = await new Promise<{ id: string; status: string }[]>((resolve) => {
      const gReq = http.request(
        `http://127.0.0.1:${TEST_PORT}/api/groups`,
        { method: 'GET', agent: false },
        (res) => {
          let b = '';
          res.on('data', (c) => (b += c));
          res.on('end', () => {
            try {
              resolve(JSON.parse(b));
            } catch {
              resolve([]);
            }
          });
        }
      );
      gReq.on('error', () => resolve([]));
      gReq.end();
    });
    const activeGroupId = groupsRes.find((g) => g.status === 'ATIVO')?.id || 'grp_01';

    const testBoundary = '---------------------------' + Date.now().toString(16);
    const testContent = Buffer.from('TESTE_QUALIDADE_INTEGRIDADE_ARQUIVO_ORIGINAL_ISO_SGQ_' + Date.now());
    const expectedSha256 = crypto.createHash('sha256').update(testContent).digest('hex');

    const postPayload = Buffer.concat([
      Buffer.from(`--${testBoundary}\r\nContent-Disposition: form-data; name="groupId"\r\n\r\n${activeGroupId}\r\n`),
      Buffer.from(`--${testBoundary}\r\nContent-Disposition: form-data; name="file"; filename="documento_integridade.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
      testContent,
      Buffer.from(`\r\n--${testBoundary}--\r\n`),
    ]);

    await new Promise<void>((resolve, reject) => {
      const postReq = http.request(
        `http://127.0.0.1:${TEST_PORT}/api/documents/capture`,
        {
          method: 'POST',
          agent: false,
          headers: {
            'Content-Type': `multipart/form-data; boundary=${testBoundary}`,
            'Content-Length': postPayload.length,
            Connection: 'close',
            Authorization: `Bearer ${TEST_ADMIN_KEY}`,
          },
        },
        (postRes) => {
          let uploadBody = '';
          postRes.on('data', (c) => (uploadBody += c));
          postRes.on('end', () => {
            try {
              const upResult = JSON.parse(uploadBody);
              console.log('[TEST] Resposta do upload recebida:', {
                success: upResult.success,
                sha256: upResult.document?.sha256,
                storagePath: upResult.document?.storagePath,
              });

              if (upResult.document?.sha256 !== expectedSha256) {
                return reject(new Error(`SHA-256 diverge! Esperado: ${expectedSha256}, Obtido: ${upResult.document?.sha256}`));
              }

              console.log('[PASS] SHA-256 original validado com precisão.');
              console.log('[PASS] Teste automatizado 100% aprovado! Servidor subiu sem credenciais Firebase, /api/diagnostic retornou Firebase=DESATIVADO, e preservação de arquivos operou perfeitamente.');
              resolve();
            } catch (e: any) {
              reject(new Error(`Erro ao processar resposta do upload: ${e.message}`));
            }
          });
        }
      );

      postReq.on('error', (err) => reject(new Error(`Erro na requisição de upload: ${err.message}`)));
      postReq.write(postPayload);
      postReq.end();
    });

    try {
      child.kill('SIGTERM');
    } catch {}
    process.exit(0);
  } catch (err: any) {
    console.error('[TEST ERROR]', err.message);
    console.error('[SERVER LOGS]', outputLogs);
    try {
      child.kill('SIGTERM');
    } catch {}
    process.exit(1);
  }
}

runTest();
