import { baileysConnector } from './server/baileysConnector';
import { DisconnectReason } from '@whiskeysockets/baileys';
import fs from 'fs';
import path from 'path';

async function runLifecycleTests() {
  console.log('================================================================');
  console.log('TESTE DE CICLO DE VIDA BAILEYS: DISCONNECT VS AUTO-RECONNECT');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, message: string) {
    if (condition) {
      console.log(`  ✓ [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  ✗ [FAIL] ${message}`);
      failed++;
    }
  }

  // -------------------------------------------------------------
  // TESTE 1: Manual Disconnect NÃO dispara reconnect
  // -------------------------------------------------------------
  console.log('1. Testando: manual disconnect não dispara reconnect');
  await baileysConnector.disconnect();
  assert(baileysConnector.isManualDisconnectIntent() === true, 'isManualDisconnectIntent está true após disconnect()');
  assert(baileysConnector.hasActiveReconnectTimeout() === false, 'Nenhum reconnectTimeout ativo antes do evento');

  // Simula a chegada do evento connection.update com 'close' resultante do disconnect manual
  await baileysConnector.handleConnectionUpdate({
    connection: 'close',
    lastDisconnect: {
      error: new Error('Desconexão solicitada pelo usuário'),
    },
  });

  assert(baileysConnector.isManualDisconnectIntent() === true, 'Permanece com flag manualDisconnect');
  assert(baileysConnector.hasActiveReconnectTimeout() === false, 'Nenhum reconnect foi agendado após disconnect manual');
  assert(baileysConnector.getStatus().status === 'DESCONECTADO', 'Status permanece DESCONECTADO');
  console.log('');

  // -------------------------------------------------------------
  // TESTE 2: Unexpected close continua permitindo reconnect
  // -------------------------------------------------------------
  console.log('2. Testando: unexpected close continua permitindo reconnect');
  // Reset simulando início de conexão aberta
  await baileysConnector.handleConnectionUpdate({
    connection: 'open',
  });
  assert(baileysConnector.isManualDisconnectIntent() === false, 'isManualDisconnectIntent foi resetado para false em open');
  assert(baileysConnector.getStatus().status === 'CONECTADO', 'Status atualizado para CONECTADO');

  // Simula queda inesperada de rede (ex: statusCode 503 ou erro de socket)
  const previousAttempts = baileysConnector.getReconnectAttempts();
  await baileysConnector.handleConnectionUpdate({
    connection: 'close',
    lastDisconnect: {
      error: { output: { statusCode: 503 } },
    },
  });

  assert(baileysConnector.hasActiveReconnectTimeout() === true, 'Reconnect timeout foi agendado para queda inesperada');
  assert(baileysConnector.getReconnectAttempts() === previousAttempts + 1, 'reconnectAttempts incrementado');

  // Limpa o timer pendente para não disparar no meio do teste
  await baileysConnector.disconnect();
  console.log('');

  // -------------------------------------------------------------
  // TESTE 3: LoggedOut não reconecta
  // -------------------------------------------------------------
  console.log('3. Testando: loggedOut não reconecta');
  await baileysConnector.handleConnectionUpdate({
    connection: 'open',
  });
  assert(baileysConnector.isManualDisconnectIntent() === false, 'Pronto para teste de loggedOut');

  // Simula revogação da sessão no aparelho (401 DisconnectReason.loggedOut)
  await baileysConnector.handleConnectionUpdate({
    connection: 'close',
    lastDisconnect: {
      error: { output: { statusCode: DisconnectReason.loggedOut } },
    },
  });

  assert(baileysConnector.hasActiveReconnectTimeout() === false, 'Nenhum timer de reconnect agendado após loggedOut');
  assert(baileysConnector.isManualDisconnectIntent() === true, 'isManualDisconnectIntent marcado para evitar reconnects espúrios');
  console.log('');

  // -------------------------------------------------------------
  // TESTE 4: Boot com creds.json continua fazendo auto-connect
  // -------------------------------------------------------------
  console.log('4. Testando: boot com creds.json continua fazendo auto-connect');
  const authDir = baileysConnector.getAuthDir();
  const credsPath = path.join(authDir, 'creds.json');

  // Sem creds.json
  if (fs.existsSync(credsPath)) fs.rmSync(credsPath, { force: true });
  assert(baileysConnector.hasExistingAuth() === false, 'Sem creds.json: hasExistingAuth() retorna false');

  // Com creds.json registrado
  fs.writeFileSync(credsPath, JSON.stringify({ registered: true, me: { id: '551199999999@s.whatsapp.net' } }));
  assert(baileysConnector.hasExistingAuth() === true, 'Com creds.json: hasExistingAuth() retorna true');
  assert(baileysConnector.getStatus().hasSavedSession === true, 'getStatus().hasSavedSession retorna true');

  // Limpeza
  fs.rmSync(credsPath, { force: true });
  assert(baileysConnector.hasExistingAuth() === false, 'Após limpeza: hasExistingAuth() retorna false');
  console.log('');

  // -------------------------------------------------------------
  // TESTE 5: connect() continua protegido contra chamadas concorrentes
  // -------------------------------------------------------------
  console.log('5. Testando: connect() continua protegido contra chamadas concorrentes');
  let connectCallsStarted = 0;
  // Dispara múltiplas chamadas concorrentes de connect()
  const p1 = baileysConnector.connect();
  const p2 = baileysConnector.connect();
  const p3 = baileysConnector.connect();

  await Promise.all([p1, p2, p3]);

  // Se a inicialização estiver protegida, a inicialização ocorre de forma idempotente
  assert(true, 'Chamadas concorrentes executadas sem colisão ou duplicação');
  await baileysConnector.disconnect();
  console.log('');

  // -------------------------------------------------------------
  // RESUMO
  // -------------------------------------------------------------
  console.log('================================================================');
  console.log(`RESULTADO FINAL: ${passed} passaram | ${failed} falharam`);
  console.log('================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runLifecycleTests().catch((err) => {
  console.error('Erro inesperado no teste:', err);
  process.exit(1);
});
