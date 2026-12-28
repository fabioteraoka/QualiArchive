import * as BaileysPkg from '@whiskeysockets/baileys';
import {
  makeWASocket as rawMakeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  Browsers,
  downloadMediaMessage,
  WASocket,
  proto,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';
import path from 'path';
import fs from 'fs';
import { db } from './db';
import { agent } from './agent';
import { preservationQueue } from './preservationQueue';
import { BaileysStatusInfo, DetectedGroup, MinimalMediaMessageData } from '../src/types';
import { resolveConfigPath } from './pathUtils';
import { CONFIG } from './config';
import { getPassageState, isPassageModeOn } from './passage/runtime';
import {
  CaptureLock,
  CaptureWindowOutcome,
  NeonCaptureLock,
  CAPTURE_LOCK_RENEW_MS,
  resolveCaptureOwner,
  resolveRecentCaptureHours,
  runCaptureWindow,
} from './captureLock';
import {
  HistoryAnchor,
  anchorFromMessage,
  anchorsFromChat,
  historyRequestTimestampMs,
  initialSweepAnchor,
  nextSweepCursor,
} from './passage/historyAnchor';
import { boundedEnvInt, setBounded } from './memoryLimits';
import { planHistorySweep, applyHistoryRequestResult } from './historySweep';

// Resolução de compatibilidade de makeWASocket para CJS (esbuild bundle em produção) e ESM (tsx em dev)
function resolveMakeWASocket(): typeof rawMakeWASocket {
  if (typeof rawMakeWASocket === 'function') {
    return rawMakeWASocket;
  }
  const pkg = BaileysPkg as any;
  if (typeof pkg.makeWASocket === 'function') {
    return pkg.makeWASocket;
  }
  if (typeof pkg.default === 'function') {
    return pkg.default;
  }
  if (typeof pkg.default?.makeWASocket === 'function') {
    return pkg.default.makeWASocket;
  }
  if (typeof pkg.default?.default === 'function') {
    return pkg.default.default;
  }
  return rawMakeWASocket;
}

const makeWASocket = resolveMakeWASocket();

// Fonte única da verdade para diretório de credenciais da sessão Baileys.
// Lido a cada uso para respeitar QUALIARCHIVE_HOME/.env já carregado.
function authDir(): string {
  return CONFIG.resolvedBaileysAuthPath;
}

/** Backoff exponencial com jitter: 3s, 6s, 12s... teto de 5 min, sem desistir. */
export function computeReconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(300_000, 3_000 * 2 ** Math.max(0, attempt - 1));
  const jitter = 0.75 + random() * 0.5;
  return Math.round(base * jitter);
}

export type WaWebVersion = [number, number, number];
type WaVersionFetcher = () => Promise<{ version: WaWebVersion; isLatest: boolean }>;

/**
 * Busca a versão atual do WhatsApp Web a cada conexão.
 * Os helpers do Baileys não lançam erro: em falha retornam a versão
 * embutida na biblioteca com isLatest=false, que pode estar velha e
 * fazer o WhatsApp fechar a conexão (405/428) antes do QR.
 * Só aceitamos versão marcada como latest; sem ela, retorna null e
 * quem chama usa a última versão boa conhecida ou o padrão da lib.
 */
export async function pickLatestWaVersion(
  fetchers: WaVersionFetcher[] = [fetchLatestWaWebVersion, fetchLatestBaileysVersion],
): Promise<WaWebVersion | null> {
  for (const fetchVersion of fetchers) {
    try {
      const result = await fetchVersion();
      const v = result?.version;
      if (result?.isLatest && Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n) && n > 0)) {
        return [v[0], v[1], v[2]];
      }
    } catch {
      // tenta a próxima fonte
    }
  }
  return null;
}

/**
 * 405 = WhatsApp recusou a conexão antes do pareamento (sessão/estado
 * de autenticação inválido ou versão recusada). Reconectar com o mesmo
 * estado repete o 405 para sempre; o caminho é limpar só o auth e
 * gerar QR novo. Uma vez por ciclo: se o 405 voltar logo após a
 * limpeza, sem QR nem conexão aberta no meio, não limpar de novo em
 * loop — cair para o backoff normal com aviso.
 */
export function shouldResetAuthOn405(statusCode: number | undefined, alreadyResetSinceQrOrOpen: boolean): boolean {
  return statusCode === 405 && !alreadyResetSinceQrOrOpen;
}

class BaileysConnector {
  private sock: WASocket | null = null;
  private status: 'DESCONECTADO' | 'GERANDO_QR' | 'AGUARDANDO_SCAN' | 'CONECTADO' | 'ERRO' = 'DESCONECTADO';
  private qrCodeDataUrl: string | null = null;
  private qrCodeRaw: string | null = null;
  private phoneNumber: string | null = null;
  private connectedAt: string | null = null;
  private lastDisconnectReason: string | null = null;
  private isInitializing = false;
  private reconnectAttempts = 0;
  private desiredConnection = false;
  private watchdog: NodeJS.Timeout | null = null;
  private lastConnectionEventAt = Date.now();
  private isManualDisconnect = false;
  private lastGoodWaVersion: WaWebVersion | null = null;
  private authResetSinceQrOrOpen = false;
  private isResettingAuth = false;
  private connectionNotice: string | null = null;
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private groupMetadataCache = new Map<string, { subject: string; cachedAt: number }>();
  private groupMetadataLastQuery = new Map<string, number>();

  constructor() {
    fs.mkdirSync(authDir(), { recursive: true });
    this.startWatchdog();
  }

  private startWatchdog(): void {
    if (this.watchdog) return;
    this.watchdog = setInterval(() => {
      try {
        if (!this.desiredConnection || this.isManualDisconnect || this.isInitializing) return;
        const readyState = (this.sock as any)?.ws?.readyState;
        const socketDead = this.status === 'CONECTADO' && (readyState === 2 || readyState === 3);
        const stranded = this.status === 'DESCONECTADO' && !this.reconnectTimeout;
        if (socketDead || stranded) {
          console.warn('[Baileys] Watchdog detectou conexão morta/parada; agendando reconexão.');
          db.addLog({ step: 'WATCHDOG_RECONEXAO', message: 'Watchdog detectou conexão WhatsApp morta ou parada; reconexão agendada. Grupos autorizados preservados.', level: 'WARN' });
          this.status = 'DESCONECTADO';
          preservationQueue.setSocket(null);
          this.scheduleReconnect('watchdog');
        }
      } catch (err) {
        console.warn('[Baileys] Watchdog:', err);
      }
    }, 30_000);
    this.watchdog.unref?.();
  }

  private scheduleReconnect(reason: string, immediate = false): void {
    if (!this.desiredConnection || this.isManualDisconnect || this.reconnectTimeout) return;
    this.reconnectAttempts += 1;
    const delayMs = immediate ? 1_000 : computeReconnectDelayMs(this.reconnectAttempts);
    const seconds = Math.max(1, Math.round(delayMs / 1000));
    this.lastDisconnectReason = `${reason}; nova tentativa ${this.reconnectAttempts} em ${seconds}s`;
    console.warn(`⚠️ [Baileys] Conexão caiu (${reason}). Reconectando em ${seconds}s (tentativa ${this.reconnectAttempts}, sem limite). Grupos autorizados preservados.`);
    db.addLog({
      step: 'RECONEXAO_AGENDADA',
      message: `Conexão WhatsApp caiu (${reason}). Nova tentativa ${this.reconnectAttempts} em ${seconds}s. Grupos autorizados e fila preservados.`,
      level: 'WARN',
    });
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect().catch((err) => {
        console.error('[Baileys] Erro na reconexão:', err);
        this.scheduleReconnect(err?.message || 'erro na reconexão');
      });
    }, delayMs);
    this.reconnectTimeout.unref?.();
  }

  public getAuthDir(): string {
    return authDir();
  }

  public isManualDisconnectIntent(): boolean {
    return this.isManualDisconnect;
  }

  public getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  public hasActiveReconnectTimeout(): boolean {
    return this.reconnectTimeout !== null;
  }

  public hasExistingAuth(): boolean {
    try {
      const credsPath = path.join(authDir(), 'creds.json');
      if (!fs.existsSync(credsPath)) return false;
      const content = fs.readFileSync(credsPath, 'utf8');
      const data = JSON.parse(content);
      return Boolean(data?.registered || data?.me?.id || data?.account);
    } catch {
      return false;
    }
  }

  public getStatus(): BaileysStatusInfo {
    const queueItems = db.getQueueItems();
    return {
      status: this.status,
      qrCodeDataUrl: this.qrCodeDataUrl,
      phoneNumber: this.phoneNumber,
      connectedAt: this.connectedAt,
      lastDisconnectReason: this.lastDisconnectReason,
      connectionNotice: this.connectionNotice,
      detectedGroups: db.getDetectedGroups(),
      hasSavedSession: this.hasExistingAuth(),
      passageMode: getPassageState(db).mode,
      queueStats: (() => {
        const byGroupMap = new Map<string, any>();
        for (const q of queueItems) {
          const key = q.groupId || q.groupName || 'sem-grupo';
          if (!byGroupMap.has(key)) byGroupMap.set(key, { groupId: q.groupId, groupName: q.groupName, total: 0, preserved: 0, downloading: 0, queued: 0, failed: 0, pendingRetry: 0 });
          const g = byGroupMap.get(key); g.total++;
          if (q.status === 'PRESERVED') g.preserved++;
          else if (q.status === 'DOWNLOADING') g.downloading++;
          else if (q.status === 'FAILED') g.failed++;
          else if (q.status === 'QUEUED') { g.queued++; if (q.lastError) g.pendingRetry++; }
        }
        return {
          total: queueItems.length,
          preserved: queueItems.filter((q) => q.status === 'PRESERVED').length,
          downloading: queueItems.filter((q) => q.status === 'DOWNLOADING').length,
          queued: queueItems.filter((q) => q.status === 'QUEUED').length,
          failed: queueItems.filter((q) => q.status === 'FAILED').length,
          pendingRetry: queueItems.filter((q) => q.status === 'QUEUED' && q.lastError).length,
          byGroup: [...byGroupMap.values()].sort((a, b) => b.total - a.total),
        };
      })(),
    };
  }

  private passageErrorWarned = false;
  // Varredura de histórico: páginas restantes por grupo (paginação para trás).
  private historySweepPagesLeft = new Map<string, number>();
  // Cursor da varredura em andamento por grupo: começa na âncora mais
  // recente e anda para trás lote a lote (a âncora 'oldest' persistida é
  // o recorde histórico e não serve de cursor de uma nova varredura).
  private historySweepCursor = new Map<string, HistoryAnchor>();
  private autoSweepDone = false;
  static readonly HISTORY_PAGE_SIZE = 50;
  static readonly HISTORY_MAX_PAGES = boundedEnvInt('QUALIARCHIVE_HISTORY_MAX_PAGES', 20, 1, 20); // teto ~1000/grupo; parada por duplicatas abaixo
  private historyFullSweep = new Set<string>();
  private messageBatchChain: Promise<void> = Promise.resolve();
  private captureWindowStartedAt: string | null = null;
  private lastCaptureWindowAt: string | null = null;
  // Trava única Render/Railway: só o dono conecta. A trava acompanha a
  // conexão viva (renovada a cada 10 min) e sai no disconnect.
  private captureLockStore: CaptureLock | null | undefined = undefined;
  private captureLockHeld = false;
  private captureLockRenewTimer: NodeJS.Timeout | null = null;
  private lastCaptureWindowOutcome: CaptureWindowOutcome | null = null;
  private captureWindowInFlight: Promise<CaptureWindowOutcome> | null = null;
  private anchorRetryTimer: NodeJS.Timeout | null = null;

  /**
   * Processa lotes um por vez: 16 grupos respondendo histórico juntos
   * não disparam 16 frentes de JSON/Neon/fila ao mesmo tempo. Nada é
   * descartado por limite — o lote espera na cadeia do processo.
   */
  private enqueueMessageBatch(
    messages: proto.IWebMessageInfo[],
    label: string
  ): Promise<{ captured: number; duplicates: number; ignored: number }> {
    const run = async () => {
      const stats = { captured: 0, duplicates: 0, ignored: 0 };
      for (const msg of messages || []) {
        try {
          const outcome = await this.handleIncomingMessage(msg);
          if (outcome === 'captured') stats.captured++;
          else if (outcome === 'duplicate') stats.duplicates++;
          else stats.ignored++;
        } catch (err: any) {
          stats.ignored++;
          console.error(`[Baileys] Erro ao processar mensagem (${label}):`, err);
          db.addLog({ step: 'ERRO_INGESTAO_MENSAGEM', message: `Exceção ao processar mensagem do WhatsApp: ${err?.message || err}`, level: 'ERROR' });
        }
      }
      return stats;
    };
    const result = this.messageBatchChain.then(run, run);
    this.messageBatchChain = result.then(() => undefined, () => undefined);
    return result;
  }

  public getCaptureWindowStatus() {
    return {
      startedAt: this.captureWindowStartedAt,
      lastStartedAt: this.lastCaptureWindowAt,
      historyGroupsInFlight: this.historySweepPagesLeft.size,
      historyPagesLeft: [...this.historySweepPagesLeft.values()].reduce((a, b) => a + b, 0),
      owner: resolveCaptureOwner(),
      lockHeld: this.captureLockHeld,
      lastOutcome: this.lastCaptureWindowOutcome,
    };
  }

  /**
   * Trava no Neon só no modo passagem com DATABASE_URL. Fora disso
   * (local/sem Neon), retorna null e o fluxo segue como antes.
   */
  private captureLock(): CaptureLock | null {
    if (this.captureLockStore !== undefined) return this.captureLockStore;
    try {
      this.captureLockStore =
        isPassageModeOn() && (process.env.DATABASE_URL || '').trim()
          ? NeonCaptureLock.fromEnv()
          : null;
    } catch (err: any) {
      console.warn('[CaptureLock] Trava indisponível na configuração:', err?.message || err);
      this.captureLockStore = null;
    }
    return this.captureLockStore;
  }

  /**
   * Garante a trava antes de conectar. false = outro motor detém (ou Neon
   * inacessível): NÃO conectar, dois sockets na mesma sessão se derrubam.
   */
  private async ensureCaptureLock(): Promise<boolean> {
    const lock = this.captureLock();
    if (!lock) return true;
    const owner = resolveCaptureOwner();
    try {
      const acquired = this.captureLockHeld
        ? await lock.renew(owner)
        : await lock.acquire(owner);
      if (!acquired) {
        this.captureLockHeld = false;
        this.connectionNotice =
          'Outro motor (Render/Railway) detém a trava de captura; este não conectou no WhatsApp.';
        console.warn(`[CaptureLock] Trava detida por outro motor; ${owner} não conectou.`);
        db.addLog({
          step: 'CAPTURA_TRAVA_OUTRO_MOTOR',
          message: `Trava de captura detida por outro motor; ${owner} não conectou no WhatsApp (sessão única preservada).`,
          level: 'WARN',
        });
        return false;
      }
      this.captureLockHeld = true;
      this.startCaptureLockRenewal();
      return true;
    } catch (err: any) {
      // Falha fechada: sem confirmar a trava, não arriscar sessão dupla.
      console.warn('[CaptureLock] Neon inacessível; não conectando:', err?.message || err);
      this.connectionNotice = 'Neon inacessível para confirmar a trava de captura; conexão adiada.';
      return false;
    }
  }

  private startCaptureLockRenewal(): void {
    if (this.captureLockRenewTimer) return;
    this.captureLockRenewTimer = setInterval(() => {
      const lock = this.captureLock();
      if (!lock || !this.captureLockHeld) return;
      if (!this.desiredConnection || this.isManualDisconnect) {
        // Sem conexão desejada, não segurar a trava do outro motor.
        this.releaseCaptureLock().catch(() => {});
        return;
      }
      lock
        .renew(resolveCaptureOwner())
        .then((ok) => {
          if (!ok) {
            // Trava perdida (expirou e outro pegou): sair para não
            // manter dois sockets na mesma sessão.
            console.warn('[CaptureLock] Trava perdida para outro motor; desconectando este.');
            this.captureLockHeld = false;
            this.disconnect().catch(() => {});
          }
        })
        .catch((err: any) =>
          console.warn('[CaptureLock] Renovação falhou (nova tentativa no próximo ciclo):', err?.message || err)
        );
    }, CAPTURE_LOCK_RENEW_MS);
    this.captureLockRenewTimer.unref?.();
  }

  private async releaseCaptureLock(): Promise<void> {
    if (this.captureLockRenewTimer) {
      clearInterval(this.captureLockRenewTimer);
      this.captureLockRenewTimer = null;
    }
    if (!this.captureLockHeld) return;
    this.captureLockHeld = false;
    const lock = this.captureLock();
    if (lock) await lock.release(resolveCaptureOwner()).catch(() => {});
  }

  /**
   * Janela sob demanda (Render e Railway chamam a mesma função pelo
   * /api/capture/wake): trava única, captura recente de outro dono
   * dispensa nova conexão, registro capture_window por grupo no Neon.
   */
  public async requestCaptureWindow(fullHistory = false): Promise<CaptureWindowOutcome> {
    // Boot sweep e wake simultâneos compartilham a mesma janela:
    // sem isso, duas varreduras disputariam páginas/fila no mesmo processo.
    if (this.captureWindowInFlight) return this.captureWindowInFlight;
    const run = this.runCaptureWindowOnce(fullHistory);
    this.captureWindowInFlight = run;
    try {
      return await run;
    } finally {
      if (this.captureWindowInFlight === run) this.captureWindowInFlight = null;
    }
  }

  private async runCaptureWindowOnce(fullHistory = false): Promise<CaptureWindowOutcome> {
    const owner = resolveCaptureOwner();
    const outcome = await runCaptureWindow(owner, {
      lock: this.captureLock(),
      fullHistory,
      alreadyConnected: this.status === 'CONECTADO',
      recentHours: resolveRecentCaptureHours(),
      // A trava acompanha a conexão viva; sai no disconnect.
      releaseLockAfter: false,
      keepLockOnError: () => this.status === 'CONECTADO' || this.isInitializing,
      capture: async () => {
        this.captureWindowStartedAt = new Date().toISOString();
        this.lastCaptureWindowAt = this.captureWindowStartedAt;
        if (this.status !== 'CONECTADO') {
          await this.connect().catch((err) =>
            console.warn('[Baileys] Janela de captura: conexão falhou:', err?.message || err)
          );
        }
        if (this.status !== 'CONECTADO') {
          return { connected: false, groups: {} };
        }
        const sync = await this.syncAllAuthorizedGroups(fullHistory);
        preservationQueue.resumePending(this.sock).catch(() => {});
        const groups: Record<string, unknown> = {};
        for (const g of sync.perGroup) {
          groups[g.jid] = { name: g.name, historyRequested: g.historyRequested, historyInFlight: !!g.historyInFlight };
        }
        return {
          connected: true,
          groups,
          groupsCount: sync.groupsCount,
          historyRequestsSent: sync.historyRequestsSent,
          historyInFlight: sync.historyInFlight,
          groupsWithoutAnchor: sync.groupsWithoutAnchor,
          enqueuedFromBuffer: sync.enqueuedFromBuffer,
          requeuedFailed: sync.requeuedFailed,
        };
      },
    });
    this.lastCaptureWindowOutcome = outcome;
    if (outcome.skipped) {
      console.log(`[CaptureLock] Janela pulada (${outcome.skipped}) por ${owner}; sem nova conexão.`);
    }
    return outcome;
  }

  /**
   * Passagem ligada: restaura whitelist/sessão do estado externo antes de
   * abrir o socket. Falha aqui não apaga nada nem entra em loop: avisa uma
   * vez e a conexão segue no fluxo local (QR se preciso).
   */
  private async ensurePassageRestored(): Promise<void> {
    const passage = getPassageState(db);
    if (passage.mode === 'off') return;
    if (passage.mode === 'error') {
      if (!this.passageErrorWarned) {
        this.passageErrorWarned = true;
        console.error(`[Passagem] ${passage.message}`);
        db.addLog({ step: 'PASSAGEM_CONFIG_ERRO', message: passage.message, level: 'ERROR' });
        this.connectionNotice = passage.message;
      }
      return;
    }
    try {
      await passage.runtime.init(authDir());
    } catch (err: any) {
      if (!this.passageErrorWarned) {
        this.passageErrorWarned = true;
        const message = `Falha ao restaurar estado externo da passagem (${err?.message || err}). Whitelist/arquivos locais preservados; seguindo no fluxo local, QR pode ser pedido.`;
        console.error(`[Passagem] ${message}`);
        db.addLog({ step: 'PASSAGEM_RESTAURACAO_ERRO', message, level: 'ERROR' });
        this.connectionNotice = message;
      }
    }
  }

  public async connect(): Promise<void> {
    if (this.isInitializing || this.status === 'CONECTADO') {
      return;
    }

    // Trava única Render/Railway: sem ela, não conecta (boot, manual ou
    // reconexão). Quem já desejava conexão tenta de novo com backoff;
    // boot/manual apenas registram e a próxima janela tenta.
    const wasDesired = this.desiredConnection && !this.isManualDisconnect;
    if (!(await this.ensureCaptureLock())) {
      this.desiredConnection = wasDesired;
      if (wasDesired) this.scheduleReconnect('trava de captura com outro motor');
      return;
    }

    this.desiredConnection = true;
    this.isManualDisconnect = false;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    this.isInitializing = true;
    this.status = 'GERANDO_QR';
    this.lastDisconnectReason = null;

    try {
      const pickedVersion = await pickLatestWaVersion();
      if (pickedVersion) this.lastGoodWaVersion = pickedVersion;
      const waVersion = pickedVersion ?? this.lastGoodWaVersion;
      console.log(
        waVersion
          ? `[Baileys] Versão WhatsApp Web anunciada: ${waVersion.join('.')}${pickedVersion ? ' (atual)' : ' (última boa conhecida)'}`
          : '[Baileys] Não foi possível buscar a versão atual do WhatsApp Web; usando o padrão da biblioteca.',
      );

      await this.ensurePassageRestored();

      const { state, saveCreds } = await useMultiFileAuthState(authDir());

      this.sock = makeWASocket({
        auth: state,
        ...(waVersion ? { version: waVersion } : {}),
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'),
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        syncFullHistory: false,
      });

      // Captura erros do WebSocket interno para evitar "Unhandled error event: TypeError: terminated"
      if (this.sock?.ws && typeof (this.sock.ws as any).on === 'function') {
        (this.sock.ws as any).on('error', (wsErr: any) => {
          console.warn('[Baileys] Aviso no WebSocket interno (capturado):', wsErr?.message || wsErr);
        });
      }

      // Save credentials on update (+ snapshot criptografado fora do Render)
      this.sock.ev.on('creds.update', () => {
        saveCreds();
        const passage = getPassageState(db);
        if (passage.mode === 'on') passage.runtime.scheduleSessionSnapshot(authDir());
      });

      // Connection update handler
      this.sock.ev.on('connection.update', (update) => {
        this.handleConnectionUpdate(update).catch((err) => {
          console.error('[Baileys] Erro no handler connection.update:', err);
        });
      });

      // Handle incoming messages (notify and append for resilience)
      this.sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify' && type !== 'append') return;

        if (type === 'append') {
          console.log(`[Baileys] append received messages=${messages.length}`);
          db.addLog({
            step: 'APPEND_RECEBIDO',
            message: `[Baileys] append received messages=${messages.length}`,
            level: 'INFO',
          });
        }

        await this.enqueueMessageBatch(messages, type);
      });

      // Semeia âncora (Neon) da última mensagem conhecida de cada chat:
      // grupos sem mensagem nova após restart deixavam de ser varridos.
      const seedAnchors = (chats: any[]) => {
        for (const chat of chats || []) {
          for (const anchor of anchorsFromChat(chat)) {
            this.recordHistoryAnchorValue(chat.id, anchor, 'newest');
            this.recordHistoryAnchorValue(chat.id, anchor, 'oldest');
          }
        }
      };
      this.sock.ev.on('chats.upsert', (chats: any) => seedAnchors(chats));
      this.sock.ev.on('chats.update', (chats: any) => seedAnchors(chats));

      // Handle history sync messages
      this.sock.ev.on('messaging-history.set', async ({ messages, chats }: any) => {
        // Chats do history sync trazem lastMessage/messages: semeia âncora
        // de grupo que nunca capturou nada (era descartado).
        seedAnchors(chats || []);
        const count = messages?.length || 0;
        console.log(`[Baileys] history sync received messages=${count}`);
        db.addLog({
          step: 'HISTORICO_SYNC_RECEBIDO',
          message: `[Baileys] history sync received messages=${count}`,
          level: 'INFO',
        });

        if (messages && messages.length > 0) {
          const byGroup = new Map<string, proto.IWebMessageInfo[]>();
          for (const msg of messages) {
            const jid = msg.key?.remoteJid;
            if (jid?.endsWith('@g.us')) {
              if (!byGroup.has(jid)) byGroup.set(jid, []);
              byGroup.get(jid)!.push(msg);
            }
          }
          const batchStats = await this.enqueueMessageBatch(messages, 'history');
          // Paginação para trás: âncora = mensagem mais antiga do lote;
          // próxima página só enquanto a varredura estiver ativa.
          for (const [jid, msgs] of byGroup) {
            const oldest = msgs.filter((x) => x.key?.id && x.messageTimestamp)
              .sort((a, b) => Number(a.messageTimestamp) - Number(b.messageTimestamp))[0];
            if (!oldest) continue;
            this.recordHistoryAnchor(oldest, 'oldest');
            const cursor = nextSweepCursor(
              this.historySweepCursor.get(jid),
              anchorFromMessage(oldest, jid)
            );
            if (cursor) this.historySweepCursor.set(jid, cursor);
            const left = this.historySweepPagesLeft.get(jid) || 0;
            // Janela periódica: ao alcançar território já capturado
            // (duplicatas dominam), parar em vez de reler 1000/grupo.
            // Varredura completa manual ignora esta parada.
            const reachedKnownTerritory =
              !this.historyFullSweep.has(jid) &&
              batchStats.duplicates >= 10 &&
              batchStats.captured <= Math.max(2, Math.floor(batchStats.duplicates / 4));
            if (left > 1 && msgs.length >= 10 && cursor && !reachedKnownTerritory) {
              this.historySweepPagesLeft.set(jid, left - 1);
              const groupName = db.getGroupByJid?.(jid)?.name || jid;
              setTimeout(() => {
                this.requestHistoryPage(jid, groupName).catch((e: any) =>
                  console.warn('[Baileys] Próxima página de histórico falhou:', e?.message || e));
              }, 3000);
            } else if (left > 0) {
              this.historySweepPagesLeft.delete(jid);
              this.historySweepCursor.delete(jid);
              this.historyFullSweep.delete(jid);
              db.addLog({
                step: 'HISTORICO_VARREDURA_FIM',
                message: `Varredura de histórico encerrada para o grupo (lote final com ${msgs.length} mensagem(ns) ou teto de páginas).`,
                level: 'INFO', groupId: jid,
              });
            }
          }
        }
      });

      // Handle groups upsert and update (Parte 1 - Item 8)
      this.sock.ev.on('groups.upsert', (groups) => {
        for (const g of groups) {
          if (g.id && g.subject) {
            setBounded(this.groupMetadataCache, g.id, { subject: g.subject, cachedAt: Date.now() }, 256);
            if (typeof (db as any).syncParticipatingGroup === 'function') {
              (db as any).syncParticipatingGroup(g.id, g.subject);
            } else {
              db.updateGroupNameByJid(g.id, g.subject);
              db.recordDetectedGroup(g.id, g.subject);
            }
          }
        }
      });

      this.sock.ev.on('groups.update', (groups) => {
        for (const g of groups) {
          if (g.id && g.subject) {
            setBounded(this.groupMetadataCache, g.id, { subject: g.subject, cachedAt: Date.now() }, 256);
            if (typeof (db as any).syncParticipatingGroup === 'function') {
              (db as any).syncParticipatingGroup(g.id, g.subject);
            } else {
              db.updateGroupNameByJid(g.id, g.subject);
              db.recordDetectedGroup(g.id, g.subject);
            }
          }
        }
      });
    } catch (err: any) {
      console.error('Erro ao inicializar socket Baileys:', err);
      this.status = 'DESCONECTADO';
      this.lastDisconnectReason = err?.message || 'Falha na inicialização do Baileys';
      this.scheduleReconnect(this.lastDisconnectReason || 'falha na inicialização');
    } finally {
      this.isInitializing = false;
    }
  }

  public async handleIncomingMessage(m: proto.IWebMessageInfo): Promise<'captured' | 'duplicate' | 'ignored'> {
    if (!m.key) return 'ignored';
    if (m.key.fromMe) {
      // Mensagem do próprio Fabio num grupo autorizado semeia a âncora de
      // histórico (antes era descartada e o grupo seguia sem âncora).
      // Só a âncora: conteúdo próprio não é capturado.
      const jid = m.key.remoteJid;
      if (jid?.endsWith('@g.us') && db.isGroupAuthorized(jid).authorized) {
        this.recordHistoryAnchor(m, 'newest');
      }
      return 'ignored';
    }

    const remoteJid = m.key.remoteJid;
    if (!remoteJid) return 'ignored';

    // We focus on group messages, but can also register direct messages
    const isGroup = remoteJid.endsWith('@g.us');
    const senderId = m.key.participant || remoteJid;
    const senderName = m.pushName || 'Remetente WhatsApp';

    // 1. Automatic Group Discovery (Parte 1 - Itens 1 a 7)
    if (isGroup) {
      let groupSubject: string | undefined = undefined;

      // Primeiro verifica cache em memória (5 minutos)
      const cached = this.groupMetadataCache.get(remoteJid);
      if (cached && Date.now() - cached.cachedAt < 300000) {
        groupSubject = cached.subject;
      }

      // Se não estiver em cache, verifica se já existe nome cadastrado no banco SQLite pelo JID real
      if (!groupSubject) {
        const existingGroup = db.getGroupByJid ? db.getGroupByJid(remoteJid) : (db as any).getGroupByJidOrId?.(remoteJid);
        if (existingGroup?.name && existingGroup.name !== 'Nome indisponível') {
          groupSubject = existingGroup.name;
          setBounded(this.groupMetadataCache, remoteJid, { subject: groupSubject as string, cachedAt: Date.now() }, 256);
        }
      }

      // Apenas consulta groupMetadata se nome for totalmente desconhecido e sem consulta recente (anti-rate-limit)
      if (!groupSubject && this.sock && this.status === 'CONECTADO') {
        const lastQuery = this.groupMetadataLastQuery.get(remoteJid) || 0;
        if (Date.now() - lastQuery > 60000) {
          setBounded(this.groupMetadataLastQuery, remoteJid, Date.now(), 256);
          try {
            const meta = await this.sock.groupMetadata(remoteJid);
            if (meta?.subject) {
              groupSubject = meta.subject;
              setBounded(this.groupMetadataCache, remoteJid, { subject: groupSubject, cachedAt: Date.now() }, 256);
            }
          } catch (metaErr: any) {
            console.warn(`[Baileys] groupMetadata falhou para ${remoteJid}:`, metaErr?.message || metaErr);
          }
        }
      }

      if (typeof (db as any).syncParticipatingGroup === 'function') {
        (db as any).syncParticipatingGroup(remoteJid, groupSubject || 'Nome indisponível');
      } else {
        db.recordDetectedGroup(remoteJid, groupSubject || 'Nome indisponível', senderName);
        if (groupSubject) {
          db.updateGroupNameByJid(remoteJid, groupSubject);
        }
      }
    }

    // 2. Whitelist Check BEFORE any media download (Item 7 & 8)
    const authCheck = db.isGroupAuthorized(remoteJid);
    if (isGroup && authCheck.authorized) this.recordHistoryAnchor(m, 'newest');

    // Unpack inner message if wrapped in ephemeral or viewOnce
    const messageContent =
      m.message?.ephemeralMessage?.message ||
      m.message?.viewOnceMessage?.message ||
      m.message?.viewOnceMessageV2?.message ||
      m.message;

    if (!messageContent) return 'ignored';

    // Check for media
    const docMsg = messageContent.documentMessage;
    const imageMsg = messageContent.imageMessage;
    const videoMsg = messageContent.videoMessage;
    const audioMsg = messageContent.audioMessage;

    const hasMedia = !!(docMsg || imageMsg || videoMsg || audioMsg);

    // Texto sem anexo: no fluxo de passagem, relatório de atendimento dos
    // mecânicos vira registro normalizado para a Passagem de Serviço;
    // conversa comum segue descartada. Passage off: comportamento intacto.
    if (!hasMedia) {
      let captured = false;
      if (authCheck.authorized) {
        const text =
          messageContent.conversation ||
          messageContent.extendedTextMessage?.text ||
          '';
        const passage = getPassageState(db);
        if (passage.mode === 'on' && text && m.key.id) {
          try {
            const result = await passage.runtime.captureTextMessage({
              messageId: m.key.id,
              groupJid: remoteJid,
              groupName: authCheck.group?.name || remoteJid,
              senderId,
              senderName,
              receivedAt: m.messageTimestamp
                ? new Date(Number(m.messageTimestamp) * 1000).toISOString()
                : new Date().toISOString(),
              text,
            });
            if (result) {
              captured = true;
              if (result.deduplicated) return 'duplicate';
              if (!result.deduplicated) passage.runtime.schedulePackageSaveToDrive();
              db.addLog({
                step: 'PASSAGEM_TEXTO',
                message: `Relatório de atendimento ${result.record.serviceOrder || '(sem OS)'} ${result.deduplicated ? 'já registrado (duplicata ignorada)' : 'registrado'} para a Passagem de Serviço (${result.record.status}${result.record.issues.length ? `, ${result.record.issues.length} ponto(s) para revisão` : ''}, ${result.record.linkedDocuments.length} documento(s) ligado(s)).`,
                level: 'SUCCESS',
                groupId: remoteJid,
                groupName: authCheck.group?.name || remoteJid,
              });
            }
          } catch (err: any) {
            db.addLog({
              step: 'PASSAGEM_TEXTO_ERRO',
              message: `Falha ao registrar texto de atendimento: ${err?.message || err}`,
              level: 'ERROR',
              groupId: remoteJid,
              groupName: authCheck.group?.name || remoteJid,
            });
          }
        }
        if (!captured) {
          db.addLog({
            step: 'MENSAGEM_TEXTO',
            message: `Mensagem de texto simples recebida no grupo '${authCheck.group?.name || remoteJid}'. Sem anexos. Descartada sem gerar documento.`,
            level: 'INFO',
            groupId: remoteJid,
            groupName: authCheck.group?.name || remoteJid,
            details: { textSnippet: text.slice(0, 40) },
          });
        }
      }
      return captured ? 'captured' : 'ignored';
    }

    // Media detected - prepare queue item
    let fileName = 'anexo.bin';
    let mimeType = 'application/octet-stream';

    if (docMsg) {
      fileName = docMsg.fileName || `documento_${Date.now()}.pdf`;
      mimeType = docMsg.mimetype || 'application/pdf';
    } else if (imageMsg) {
      const ext = imageMsg.mimetype?.includes('png') ? 'png' : 'jpg';
      fileName = `IMG_${Date.now()}.${ext}`;
      mimeType = imageMsg.mimetype || 'image/jpeg';
    } else if (videoMsg) {
      fileName = `VID_${Date.now()}.mp4`;
      mimeType = videoMsg.mimetype || 'video/mp4';
    } else if (audioMsg) {
      fileName = `AUDIO_${Date.now()}.ogg`;
      mimeType = audioMsg.mimetype || 'audio/ogg';
    }

    const whatsappMessageId = m.key.id;
    if (!whatsappMessageId) return 'ignored';

    const mediaMessageContent: Record<string, any> = {};
    if (docMsg) mediaMessageContent.documentMessage = { ...docMsg };
    else if (imageMsg) mediaMessageContent.imageMessage = { ...imageMsg };
    else if (videoMsg) mediaMessageContent.videoMessage = { ...videoMsg };
    else if (audioMsg) mediaMessageContent.audioMessage = { ...audioMsg };

    const rawMessageData: MinimalMediaMessageData = {
      key: {
        remoteJid: m.key.remoteJid,
        id: m.key.id,
        fromMe: m.key.fromMe,
        participant: m.key.participant,
        participantAlt: (m.key as any).participantAlt,
        remoteJidAlt: (m.key as any).remoteJidAlt,
        addressingMode: (m.key as any).addressingMode,
      },
      messageTimestamp: m.messageTimestamp ? Number(m.messageTimestamp) : Date.now(),
      message: mediaMessageContent,
    };

    // Se o grupo NÃO estiver autorizado, armazena no buffer de pendentes para não perder
    if (!authCheck.authorized) {
      if (typeof (db as any).savePendingGroupMessage === 'function') {
        (db as any).savePendingGroupMessage({
          whatsappMessageId,
          groupId: remoteJid,
          groupName: authCheck.group?.name || remoteJid,
          senderId,
          senderName,
          timestamp: new Date().toISOString(),
          hasMedia: true,
          fileName,
          mimeType,
          rawMessageData,
        });
      }

      db.addLog({
        step: 'GRUPO_REJEITADO',
        message: `Mensagem com anexo '${fileName}' retida no buffer. O grupo '${remoteJid}' não consta na lista branca autorizada. Download cancelado até autorização do grupo.`,
        level: 'WARN',
        groupId: remoteJid,
      });
      return 'ignored';
    }

    // Idempotência pré-download: verificar se mensagem já foi capturada ou está na fila ativa
    if (preservationQueue.isAlreadyProcessedOrQueued(whatsappMessageId)) {
      console.log(`[Queue] duplicate messageId=${whatsappMessageId} ignored`);
      return 'duplicate';
    }

    const receivedAt = m.messageTimestamp
      ? new Date(Number(m.messageTimestamp) * 1000).toISOString()
      : new Date().toISOString();

    await preservationQueue.enqueue({
      whatsappMessageId,
      groupId: remoteJid, // JID real derivado de message.key.remoteJid (Seção 10)
      groupName: authCheck.group?.name || remoteJid,
      senderId,
      senderName,
      fileName,
      mimeType,
      receivedAt,
      rawMessageData,
    });
    return 'captured';
  }


  /**
   * Pede uma página de histórico ANTES da âncora conhecida do grupo.
   * Sem âncora (id+timestamp de uma mensagem real) o WhatsApp devolve
   * lote vazio — era o defeito: pedido sem oldestMsg voltava messages=0.
   */
  private async requestHistoryPage(groupJid: string, groupName: string, initial = false): Promise<boolean> {
    if (!this.sock || this.status !== 'CONECTADO') return false;
    const passage = getPassageState(db);
    let anchor: HistoryAnchor | undefined;
    if (initial) this.historySweepCursor.delete(groupJid);
    if (!initial) anchor = this.historySweepCursor.get(groupJid);
    if (!anchor && passage.mode === 'on') {
      const newest = await passage.runtime.getHistoryAnchor(groupJid, 'newest').catch(() => undefined);
      const oldest = await passage.runtime.getHistoryAnchor(groupJid, 'oldest').catch(() => undefined);
      anchor = initialSweepAnchor(newest, oldest);
      if (anchor) this.historySweepCursor.set(groupJid, anchor);
    }
    if (!anchor) {
      db.addLog({
        step: 'HISTORICO_SEM_ANCORA',
        message: `Histórico de '${groupName}' não pedido: ainda não há mensagem conhecida do grupo para ancorar. Assim que chegar uma mensagem, a âncora é gravada e a varredura alcança o passado.`,
        level: 'WARN', groupId: groupJid, groupName,
      });
      return false;
    }
    await this.sock.fetchMessageHistory(
      BaileysConnector.HISTORY_PAGE_SIZE,
      { remoteJid: groupJid, id: anchor.id, fromMe: anchor.fromMe, participant: anchor.participant },
      // Protocolo espera oldestMsgTimestampMs; âncora guarda segundos.
      historyRequestTimestampMs(anchor)
    );
    return true;
  }

  private recordHistoryAnchor(m: proto.IWebMessageInfo, kind: 'newest' | 'oldest'): void {
    const jid = m.key?.remoteJid;
    const anchor = anchorFromMessage(m);
    if (!jid || !anchor) return;
    this.recordHistoryAnchorValue(jid, anchor, kind);
  }

  private recordHistoryAnchorValue(jid: string, anchor: HistoryAnchor, kind: 'newest' | 'oldest'): void {
    const passage = getPassageState(db);
    if (passage.mode !== 'on') return;
    passage.runtime.setHistoryAnchor(jid, kind, anchor).catch(() => {});
  }

  /**
   * Varre e sincroniza todos os grupos autorizados:
   * 1. Atualiza lista de grupos participantes e metadados
   * 2. Despeja mensagens pendentes retidas no buffer para a fila de preservação
   * 3. Dispara requisições de histórico sob demanda para os grupos autorizados no WhatsApp
   * 4. Reenfileira downloads pendentes/falhos
   */
  public async syncAllAuthorizedGroups(fullHistory = false): Promise<{
    groupsCount: number;
    enqueuedFromBuffer: number;
    requeuedFailed: number;
    historyRequestsSent: number;
    historyInFlight: number;
    groupsWithoutAnchor: number;
    perGroup: { jid: string; name: string; historyRequested: boolean; historyInFlight?: boolean }[];
    message: string;
  }> {
    const authorizedGroups = db.getGroups().filter((g) => g.status === 'ATIVO' && g.authorized);
    console.log(`[Baileys] syncAllAuthorizedGroups iniciado para ${authorizedGroups.length} grupo(s) autorizado(s)`);

    db.addLog({
      step: 'SYNC_GRUPOS_AUTORIZADOS_INICIO',
      message: `Iniciada varredura e sincronização em todos os ${authorizedGroups.length} grupo(s) autorizados.`,
      level: 'INFO',
    });

    // 1. Sincroniza grupos participantes
    await this.syncActiveGroups();

    // 2. Processa mensagens retidas no buffer para todos os grupos autorizados
    let enqueuedFromBuffer = 0;
    if (typeof (db as any).processAllPendingMessagesForAuthorizedGroups === 'function') {
      enqueuedFromBuffer = await (db as any).processAllPendingMessagesForAuthorizedGroups();
    }

    // 3. Para cada grupo autorizado, dispara solicitação de histórico on-demand
    let historyRequestsSent = 0;
    const perGroup = authorizedGroups
      .filter((g) => g.jid && g.jid.endsWith('@g.us'))
      .map((g) => ({ jid: g.jid as string, name: g.name, historyRequested: false, historyInFlight: false }));
    const perGroupByJid = new Map(perGroup.map((g) => [g.jid, g]));
    const groupsWithoutAnchor: { jid: string; name: string }[] = [];
    // Grupo já paginando não é reiniciado (progresso preservado);
    // só fullHistory explícito reinicia a varredura de todos.
    const plan = planHistorySweep(
      perGroup.map((g) => ({ jid: g.jid, name: g.name })),
      this.historySweepPagesLeft,
      { fullHistory }
    );
    for (const group of plan.inFlight) {
      const entry = perGroupByJid.get(group.jid);
      if (entry) { entry.historyRequested = true; entry.historyInFlight = true; }
    }
    if (this.sock && this.status === 'CONECTADO') {
      for (const group of plan.toRequest) {
        try {
          // Atualiza metadados do grupo
          try {
            const meta = await this.sock.groupMetadata(group.jid);
            if (meta?.subject) {
              db.updateGroupNameByJid(group.jid, meta.subject);
              setBounded(this.groupMetadataCache, group.jid, { subject: meta.subject, cachedAt: Date.now() }, 256);
            }
          } catch (mErr: any) {
            console.warn(`[Baileys] Aviso ao buscar metadata de ${group.jid}:`, mErr?.message || mErr);
          }

          if (fullHistory) this.historyFullSweep.add(group.jid); else this.historyFullSweep.delete(group.jid);
          const requested = await this.requestHistoryPage(group.jid, group.name, true);
          // Sem âncora não entra como "em andamento": não infla páginas
          // nem bloqueia o retry mirado abaixo.
          applyHistoryRequestResult(this.historySweepPagesLeft, group.jid, requested, BaileysConnector.HISTORY_MAX_PAGES);
          if (requested) {
            historyRequestsSent++;
            const entry = perGroupByJid.get(group.jid);
            if (entry) entry.historyRequested = true;
          } else {
            groupsWithoutAnchor.push(group);
          }
        } catch (pdoErr: any) {
          console.warn(`[Baileys] Aviso ao solicitar histórico on-demand de ${group.jid}:`, pdoErr?.message || pdoErr);
        }
      }
    }

    const covered = historyRequestsSent + plan.inFlight.length;
    db.addLog({ step: 'HISTORICO_COBERTURA', message: `Cobertura: ${covered}/${authorizedGroups.length} grupos com histórico pedido ou em andamento (${plan.inFlight.length} já paginando, progresso preservado); ${groupsWithoutAnchor.length} sem âncora aguardando semeadura ou mensagem nova.`, level: groupsWithoutAnchor.length?'WARN':'INFO' });
    // Retry de 10 min mira SÓ os sem âncora — nunca a varredura completa
    // (era o loop que reiniciava pagesLeft de todos e queimava banda).
    if (groupsWithoutAnchor.length && this.status === 'CONECTADO') {
      this.scheduleAnchorRetry(groupsWithoutAnchor);
    }
    // 4. Reenfileira itens que falharam para nova tentativa
    const requeuedFailed = await preservationQueue.retryFailed();

    // 5. Aciona processamento da fila
    preservationQueue.processQueue().catch(() => {});

    db.addLog({
      step: 'SYNC_GRUPOS_AUTORIZADOS_FIM',
      message: `Sincronização concluída: ${authorizedGroups.length} grupo(s) verificados, ${enqueuedFromBuffer} mídia(s) do buffer enfileiradas, ${historyRequestsSent} pedido(s) de histórico enviados, ${requeuedFailed} download(s) reenfileirados.`,
      level: 'INFO',
    });

    return {
      groupsCount: authorizedGroups.length,
      enqueuedFromBuffer,
      requeuedFailed,
      historyRequestsSent,
      historyInFlight: plan.inFlight.length,
      groupsWithoutAnchor: groupsWithoutAnchor.length,
      perGroup,
      message: `Varredura concluída em ${authorizedGroups.length} grupo(s) autorizados! ${enqueuedFromBuffer} arquivo(s) enfileirados, ${historyRequestsSent} requisições de histórico disparadas e ${requeuedFailed} downloads reenfileirados.`,
    };
  }

  /**
   * Retry mirado dos grupos sem âncora: tenta só pedir a página deles
   * (âncora pode ter sido semeada por chats.upsert/mensagem nova).
   * Não varre os demais, não reinicia pagesLeft de quem pagina.
   */
  private scheduleAnchorRetry(groups: { jid: string; name: string }[]): void {
    if (this.anchorRetryTimer) return; // um retry pendente basta
    this.anchorRetryTimer = setTimeout(() => {
      this.anchorRetryTimer = null;
      if (this.status !== 'CONECTADO' || !this.sock) return;
      void (async () => {
        const stillWithout: { jid: string; name: string }[] = [];
        const plan = planHistorySweep(groups, this.historySweepPagesLeft);
        for (const group of plan.toRequest) {
          const requested = await this.requestHistoryPage(group.jid, group.name, true).catch(() => false);
          applyHistoryRequestResult(this.historySweepPagesLeft, group.jid, requested, BaileysConnector.HISTORY_MAX_PAGES);
          if (!requested) stillWithout.push(group);
        }
        if (stillWithout.length && this.status === 'CONECTADO') {
          this.scheduleAnchorRetry(stillWithout);
        }
      })().catch((e: any) => console.warn('[Baileys] Retry de grupos sem âncora falhou:', e?.message || e));
    }, 10 * 60 * 1000);
    this.anchorRetryTimer.unref?.();
  }

  /**
   * Varre e sincroniza especificamente os grupos selecionados pelo usuário para o empacotador por IA
   */
  public async syncSelectedGroups(groupIds: string[]): Promise<{
    groupsCount: number;
    enqueuedFromBuffer: number;
    requeuedFailed: number;
    historyRequestsSent: number;
    message: string;
  }> {
    const allGroups = db.getGroups();
    const targetGroups = allGroups.filter((g) => {
      const match =
        groupIds.includes(g.id) ||
        (g.jid && groupIds.includes(g.jid)) ||
        (g.name && groupIds.includes(g.name));
      return match;
    });

    console.log(`[Baileys] syncSelectedGroups iniciado para ${targetGroups.length} grupo(s) selecionado(s)`);

    db.addLog({
      step: 'SYNC_GRUPOS_SELECIONADOS_INICIO',
      message: `Iniciada varredura de arquivos em ${targetGroups.length} grupo(s) selecionados para o empacotamento.`,
      level: 'INFO',
    });

    let historyRequestsSent = 0;
    if (this.sock && this.status === 'CONECTADO') {
      for (const group of targetGroups) {
        if (!group.jid || !group.jid.endsWith('@g.us')) continue;
        try {
          try {
            const meta = await this.sock.groupMetadata(group.jid);
            if (meta?.subject) {
              db.updateGroupNameByJid(group.jid, meta.subject);
              setBounded(this.groupMetadataCache, group.jid, { subject: meta.subject, cachedAt: Date.now() }, 256);
            }
          } catch (_) {}

          // Seleção manual é varredura completa, mas grupo já paginando
          // não perde o progresso por um segundo clique.
          if ((this.historySweepPagesLeft.get(group.jid) || 0) > 0) { historyRequestsSent++; continue; }
          this.historyFullSweep.add(group.jid);
          const requested = await this.requestHistoryPage(group.jid, group.name, true);
          applyHistoryRequestResult(this.historySweepPagesLeft, group.jid, requested, BaileysConnector.HISTORY_MAX_PAGES);
          if (requested) historyRequestsSent++;
        } catch (pdoErr: any) {
          console.warn(`[Baileys] Aviso ao solicitar histórico on-demand de ${group.jid}:`, pdoErr?.message || pdoErr);
        }
      }
    }

    let enqueuedFromBuffer = 0;
    if (typeof (db as any).processAllPendingMessagesForAuthorizedGroups === 'function') {
      enqueuedFromBuffer = await (db as any).processAllPendingMessagesForAuthorizedGroups();
    }

    const requeuedFailed = await preservationQueue.retryFailed();
    preservationQueue.processQueue().catch(() => {});

    db.addLog({
      step: 'SYNC_GRUPOS_SELECIONADOS_FIM',
      message: `Varredura concluída em ${targetGroups.length} grupo(s): ${enqueuedFromBuffer} mídias enfileiradas do buffer, ${requeuedFailed} downloads reprocessados.`,
      level: 'INFO',
    });

    return {
      groupsCount: targetGroups.length,
      enqueuedFromBuffer,
      requeuedFailed,
      historyRequestsSent,
      message: `Varredura concluída em ${targetGroups.length} grupo(s) selecionados!`,
    };
  }

  public async syncActiveGroups(): Promise<void> {
    if (!this.sock) return;
    try {
      console.log('[Baileys] group sync started');
      db.addLog({
        step: 'GRUPO_SYNC_INICIADO',
        message: '[Baileys] group sync started',
        level: 'INFO',
      });

      const participating = await this.sock.groupFetchAllParticipating();
      const groupsList = Object.values(participating || {});

      for (const group of groupsList) {
        if (group && group.id && group.subject) {
          setBounded(this.groupMetadataCache, group.id, { subject: group.subject, cachedAt: Date.now() }, 256);
          if (typeof (db as any).syncParticipatingGroup === 'function') {
            (db as any).syncParticipatingGroup(group.id, group.subject);
          } else {
            db.recordDetectedGroup(group.id, group.subject);
            db.updateGroupNameByJid(group.id, group.subject);
          }
        }
      }

      console.log(`[Baileys] group sync completed groups=${groupsList.length}`);
      db.addLog({
        step: 'GRUPO_SYNC_CONCLUIDO',
        message: `[Baileys] group sync completed groups=${groupsList.length}`,
        level: 'INFO',
      });
    } catch (err: any) {
      console.error('[Baileys] Falha ao sincronizar grupos ativos:', err);
    }
  }

  // Query real group metadata from WhatsApp (Parte 1 - Itens 3, 4, 9, 10)
  public async fetchGroupMetadata(
    jid: string
  ): Promise<{
    subject: string;
    description?: string;
    participantsCount?: number;
    owner?: string;
  } | null> {
    if (!this.sock || this.status !== 'CONECTADO') {
      console.warn(`[Baileys] Socket não está conectado para consultar metadata de ${jid}.`);
      return null;
    }

    try {
      const meta = await this.sock.groupMetadata(jid);
      if (meta && meta.subject) {
        db.updateGroupNameByJid(jid, meta.subject);
        return {
          subject: meta.subject,
          description: meta.desc?.toString(),
          participantsCount: meta.participants?.length,
          owner: meta.owner,
        };
      }
      return null;
    } catch (err: any) {
      console.warn(`[Baileys] Erro em groupMetadata(${jid}):`, err?.message || err);
      db.addLog({
        step: 'ERRO_METADADOS_GRUPO',
        message: `groupMetadata falhou para ${jid}: ${err?.message || err}`,
        level: 'WARN',
        groupId: jid,
      });
      return null;
    }
  }

  public async handleConnectionUpdate(update: any): Promise<void> {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      this.authResetSinceQrOrOpen = false;
      this.status = 'AGUARDANDO_SCAN';
      this.qrCodeRaw = qr;
      try {
        this.qrCodeDataUrl = await QRCode.toDataURL(qr, {
          margin: 2,
          width: 300,
          color: { dark: '#0f172a', light: '#ffffff' },
        });

        // Also print QR Code directly in the terminal console
        const terminalQR = await QRCode.toString(qr, { type: 'terminal', small: true });
        console.log('\n============================================================');
        console.log(' [QUALIARCHIVE] ESCANEIE O QR CODE COM SEU WHATSAPP:');
        console.log('============================================================\n');
        console.log(terminalQR);
        console.log('\nAbra o WhatsApp > Aparelhos Conectados > Conectar Aparelho.\n');
      } catch (qrErr) {
        console.error('Falha ao renderizar QR Code:', qrErr);
      }
    }

    if (connection === 'open') {
      this.authResetSinceQrOrOpen = false;
      this.connectionNotice = null;
      this.status = 'CONECTADO';
      this.connectedAt = new Date().toISOString();
      this.qrCodeDataUrl = null;
      this.qrCodeRaw = null;
      this.desiredConnection = true;
      this.isManualDisconnect = false;
      if (this.reconnectTimeout) {
        clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;
      }

      const userJid = this.sock?.user?.id || '';
      this.phoneNumber = userJid.split(':')[0] || userJid;

      const returnedAfterDrop = this.reconnectAttempts > 0;
      this.reconnectAttempts = 0;
      this.lastConnectionEventAt = Date.now();
      console.log(`\n✅ [QUALIARCHIVE] WhatsApp ${returnedAfterDrop ? 'RECONECTADO' : 'Conectado'} com Sucesso! Telefone: ${this.phoneNumber}`);
      db.addLog({
        step: returnedAfterDrop ? 'CONEXAO_WHATSAPP_REESTABELECIDA' : 'CONEXAO_WHATSAPP_ESTABELECIDA',
        message: returnedAfterDrop
          ? `Conexão WhatsApp voltou. Número: ${this.phoneNumber}. Grupos autorizados e fila retomados.`
          : `WhatsApp conectado com sucesso via Baileys local. Número: ${this.phoneNumber}`,
        level: 'SUCCESS',
      });
      // Nunca limpar grupos/arquivos automaticamente na (re)conexão.

      // Sessão válida: snapshot fora do Render + whitelist sincronizada
      const passageOnOpen = getPassageState(db);
      if (passageOnOpen.mode === 'on') {
        passageOnOpen.runtime.saveSessionNow(authDir()).catch(() => {});
        passageOnOpen.runtime.syncLocalWhitelist().catch((err: any) =>
          console.warn('[Passagem] Falha ao sincronizar whitelist:', err?.message || err)
        );
      }

      // Passa socket ativo para a fila de preservação
      preservationQueue.setSocket(this.sock);

      // Sincronização ativa de grupos ao abrir conexão
      this.syncActiveGroups().catch((syncErr) => {
        console.error('[Baileys] Erro ao sincronizar grupos:', syncErr);
      });

      // Varredura de histórico automática 1x por processo (restart/hibernação
      // do Render não pode deixar o passado para trás sem ninguém apertar botão).
      if (!this.autoSweepDone) {
        this.autoSweepDone = true;
        // Boot passa pela janela registrada: outcome com fim observável
        // na health e no capture_window, igual ao wake. Direto no
        // syncAll, a janela nunca registrava conclusão (lastOutcome null).
        setTimeout(() => {
          this.requestCaptureWindow(false).catch((e: any) =>
            console.warn('[Baileys] Janela automática de boot falhou:', e?.message || e));
        }, 20000);
      }

      // Retomada resiliente de itens pendentes/interrompidos
      preservationQueue.resumePending(this.sock).catch((resumeErr) => {
        console.error('[Baileys] Erro ao retomar fila de preservação:', resumeErr);
      });
    }

    if (connection === 'close') {
      this.status = 'DESCONECTADO';
      this.qrCodeDataUrl = null;
      this.isInitializing = false;
      preservationQueue.setSocket(null);

      const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
      const isLoggedOut = statusCode === DisconnectReason.loggedOut;

      this.lastDisconnectReason = `Código: ${statusCode || 'desconhecido'}`;

      console.log(`⚠️ [QUALIARCHIVE] Conexão WhatsApp fechada. Motivo: ${this.lastDisconnectReason}`);

      db.addLog({
        step: 'DESCONEXAO_WHATSAPP',
        message: `Sessão WhatsApp desconectada (${this.lastDisconnectReason}).`,
        level: 'WARN',
      });

      // 1. Desconexão manual solicitada pelo usuário: não tentar reconectar
      if (this.isManualDisconnect) {
        console.log('[Baileys] Desconexão manual confirmada. Reconexão automática suspensa.');
        return;
      }

      // 2. Sessão deslogada/revogada no aparelho celular (401 loggedOut): limpar credenciais e NÃO reconectar
      if (isLoggedOut) {
        console.log('[Baileys] Sessão desconectada no aparelho (loggedOut). Limpando credenciais.');
        await this.logout();
        return;
      }

      // 3. 405: WhatsApp recusou antes do pareamento. Limpar só o
      // estado de autenticação e gerar QR novo, preservando whitelist
      // (SQLite) e arquivos. Sem isso, reconectar repete o 405.
      if (shouldResetAuthOn405(statusCode, this.authResetSinceQrOrOpen)) {
        await this.resetAuthAndReconnect();
        return;
      }
      if (statusCode === 405) {
        this.connectionNotice =
          'O WhatsApp recusou a conexão (405) mesmo após limpar a sessão. Nova tentativa automática em instantes; grupos autorizados e arquivos preservados.';
        console.warn(`⚠️ [Baileys] ${this.connectionNotice}`);
        db.addLog({ step: 'SESSAO_405_PERSISTENTE', message: this.connectionNotice, level: 'WARN' });
      }

      // 4. Queda inesperada: backoff com jitter, sem limite prático.
      // restartRequired (515) volta quase imediato, como o WhatsApp espera.
      const restartRequired = statusCode === (DisconnectReason as any).restartRequired || statusCode === 515;
      this.scheduleReconnect(this.lastDisconnectReason || 'queda inesperada', restartRequired);
    }
  }

  /** Limpa somente o estado de autenticação do Baileys. Nunca toca no
   * banco SQLite (whitelist/grupos) nem nos arquivos arquivados. */
  private clearAuthState(): void {
    try {
      if (fs.existsSync(authDir())) {
        for (const file of fs.readdirSync(authDir())) {
          if (!file.endsWith('.db') && !file.endsWith('.db-wal') && !file.endsWith('.db-shm')) {
            try {
              fs.rmSync(path.join(authDir(), file), { recursive: true, force: true });
            } catch (_) {}
          }
        }
      }
      fs.mkdirSync(authDir(), { recursive: true });
    } catch (err) {
      console.error('Erro ao limpar diretório de autenticação do Baileys:', err);
    }
  }

  private async resetAuthAndReconnect(): Promise<void> {
    if (this.isResettingAuth) return;
    this.isResettingAuth = true;
    this.authResetSinceQrOrOpen = true;
    this.desiredConnection = true;
    this.isManualDisconnect = false;
    this.reconnectAttempts = 0;
    this.connectionNotice =
      'O WhatsApp recusou a sessão anterior (405). Estado de autenticação limpo; gerando um novo QR Code para escanear. Grupos autorizados e arquivos preservados.';
    this.lastDisconnectReason = 'Código: 405 (sessão recusada; auth limpo para novo QR)';
    this.status = 'GERANDO_QR';
    console.warn(`⚠️ [Baileys] ${this.connectionNotice}`);
    db.addLog({ step: 'SESSAO_405_REINICIADA', message: this.connectionNotice, level: 'WARN' });
    try {
      try { this.sock?.end(new Error('Sessão recusada (405); reiniciando autenticação')); } catch (_) {}
      this.sock = null;
      preservationQueue.setSocket(null);
      this.clearAuthState();
    } finally {
      this.isResettingAuth = false;
    }
    if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect().catch((err) => {
        console.error('[Baileys] Erro ao reconectar após limpeza do auth (405):', err);
        this.scheduleReconnect(err?.message || 'erro após limpeza do auth (405)');
      });
    }, 2_000);
    this.reconnectTimeout.unref?.();
  }

  public async disconnect(): Promise<void> {
    this.desiredConnection = false;
    this.isManualDisconnect = true;
    this.reconnectAttempts = 0;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    try {
      if (this.sock) {
        this.sock.end(new Error('Desconexão solicitada pelo usuário'));
        this.sock = null;
      }
    } catch (err) {
      console.error('Erro ao desconectar Baileys:', err);
    }
    this.isInitializing = false;
    this.status = 'DESCONECTADO';
    this.qrCodeDataUrl = null;
    this.phoneNumber = null;
    this.connectedAt = null;
    // Libera a trava para o outro motor poder capturar.
    await this.releaseCaptureLock();
  }

  public async logout(): Promise<void> {
    this.desiredConnection = false;
    this.isManualDisconnect = true;
    this.reconnectAttempts = 0;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    await this.disconnect();
    this.clearAuthState();
    const passageOnLogout = getPassageState(db);
    if (passageOnLogout.mode === 'on') await passageOnLogout.runtime.clearSessionSnapshot();
    db.addLog({
      step: 'LOGOUT_WHATSAPP',
      message: 'Sessão WhatsApp desconectada e credenciais locais limpas. Pronto para novo QR Code. Grupos autorizados e JIDs permanecem preservados no SQLite.',
      level: 'INFO',
    });
  }
}

export const baileysConnector = new BaileysConnector();
