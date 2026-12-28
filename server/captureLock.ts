/**
 * Trava única de captura + registro de janela (plano B Render/Railway).
 *
 * Dois motores (Render e Railway) compartilham a mesma sessão Baileys
 * restaurada do Neon; dois sockets conectados ao mesmo tempo derrubam um
 * ao outro e podem forçar novo pareamento. A trava mora no Neon (mesmo
 * SQL-over-HTTP do NeonStateStore, sem dependência nova) e só quem a detém
 * conecta no WhatsApp. Expiração de 45 min cobre queda do dono sem travar
 * o sistema para sempre; quem está conectado renova a cada 10 min.
 *
 * Sem DATABASE_URL / PASSAGE_MODE desligado, nada disto é usado e o fluxo
 * local segue como antes (ver baileysConnector.ensureCaptureLock).
 */

export const CAPTURE_LOCK_TTL_MINUTES = 45;
export const CAPTURE_LOCK_RENEW_MS = 10 * 60_000;
export const DEFAULT_RECENT_CAPTURE_HOURS = 2;

type FetchFn = typeof fetch;
export type CaptureQueryFn = <T = any>(sql: string, params?: unknown[]) => Promise<T[]>;

/** Dono deste motor: 'render' | 'railway' | 'actions' (env por host). */
export function resolveCaptureOwner(env: NodeJS.ProcessEnv = process.env): string {
  const owner = (env.QUALIARCHIVE_CAPTURE_OWNER || '').trim().toLowerCase();
  return owner || 'render';
}

/** Janela em que captura recente de OUTRO dono dispensa nova conexão. */
export function resolveRecentCaptureHours(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.QUALIARCHIVE_CAPTURE_RECENT_HOURS);
  if (!Number.isFinite(raw)) return DEFAULT_RECENT_CAPTURE_HOURS;
  return Math.min(24, Math.max(0, raw));
}

export interface CaptureWindowRecord {
  id: number;
  owner: string;
  startedAt: string;
}

export interface LastCaptureWindow {
  owner: string;
  finishedAt: string;
  result: string;
}

/** Superfície da trava injetável em teste (fake sem Neon). */
export interface CaptureLock {
  init(): Promise<void>;
  acquire(owner: string): Promise<boolean>;
  renew(owner: string): Promise<boolean>;
  release(owner: string): Promise<void>;
  startWindow(owner: string): Promise<CaptureWindowRecord>;
  finishWindow(id: number, result: string, groups: Record<string, unknown>): Promise<void>;
  lastFinishedWindow(): Promise<LastCaptureWindow | null>;
}

export class NeonCaptureLock implements CaptureLock {
  private queryFn: CaptureQueryFn;
  private initPromise: Promise<void> | null = null;

  constructor(connectionString: string, fetchFn: FetchFn = fetch, queryFn?: CaptureQueryFn) {
    if (queryFn) {
      this.queryFn = queryFn;
      return;
    }
    if (!connectionString) {
      throw new Error('DATABASE_URL (Neon) ausente: trava de captura não tem onde morar.');
    }
    const endpoint = `https://${new URL(connectionString).host}/sql`;
    this.queryFn = async <T = any>(sql: string, params: unknown[] = []): Promise<T[]> => {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Neon-Connection-String': connectionString,
        },
        body: JSON.stringify({ query: sql, params }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Neon SQL falhou (${res.status}): ${text.slice(0, 300)}`);
      }
      const body: any = await res.json();
      return (body.rows || []) as T[];
    };
  }

  static fromEnv(fetchFn?: FetchFn): NeonCaptureLock {
    return new NeonCaptureLock(process.env.DATABASE_URL || '', fetchFn);
  }

  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.doInit().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    await this.queryFn(`
      CREATE TABLE IF NOT EXISTS capture_lock (
        id INT PRIMARY KEY DEFAULT 1,
        owner TEXT,
        acquired_at TIMESTAMPTZ,
        expires_at TIMESTAMPTZ,
        CONSTRAINT capture_lock_single_row CHECK (id = 1)
      )`);
    await this.queryFn(`
      CREATE TABLE IF NOT EXISTS capture_window (
        id BIGSERIAL PRIMARY KEY,
        owner TEXT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        finished_at TIMESTAMPTZ,
        result TEXT,
        groups JSONB NOT NULL DEFAULT '{}'::jsonb
      )`);
    await this.queryFn(
      'INSERT INTO capture_lock (id) VALUES (1) ON CONFLICT (id) DO NOTHING'
    );
  }

  /**
   * Aquisição atômica: um UPDATE só, sem corrida. Sem linha retornada,
   * outro motor detém a trava (e está capturando/conectado).
   */
  async acquire(owner: string): Promise<boolean> {
    await this.init();
    const rows = await this.queryFn(
      `UPDATE capture_lock
          SET owner = $1, acquired_at = now(),
              expires_at = now() + ($2 || ' minutes')::interval
        WHERE id = 1 AND (owner IS NULL OR expires_at < now() OR owner = $1)
        RETURNING owner`,
      [owner, String(CAPTURE_LOCK_TTL_MINUTES)]
    );
    return rows.length > 0;
  }

  /** Renovação só pelo dono atual; false = trava perdida para outro. */
  async renew(owner: string): Promise<boolean> {
    await this.init();
    const rows = await this.queryFn(
      `UPDATE capture_lock
          SET expires_at = now() + ($2 || ' minutes')::interval
        WHERE id = 1 AND owner = $1
        RETURNING owner`,
      [owner, String(CAPTURE_LOCK_TTL_MINUTES)]
    );
    return rows.length > 0;
  }

  async release(owner: string): Promise<void> {
    await this.init();
    await this.queryFn(
      `UPDATE capture_lock
          SET owner = NULL, acquired_at = NULL, expires_at = NULL
        WHERE id = 1 AND owner = $1`,
      [owner]
    );
  }

  async startWindow(owner: string): Promise<CaptureWindowRecord> {
    await this.init();
    const rows = await this.queryFn<any>(
      'INSERT INTO capture_window (owner) VALUES ($1) RETURNING id, owner, started_at',
      [owner]
    );
    const row = rows[0];
    return {
      id: Number(row.id),
      owner: row.owner,
      startedAt: new Date(row.started_at).toISOString(),
    };
  }

  async finishWindow(id: number, result: string, groups: Record<string, unknown>): Promise<void> {
    await this.init();
    await this.queryFn(
      `UPDATE capture_window
          SET finished_at = now(), result = $2, groups = $3::jsonb
        WHERE id = $1`,
      [id, result, JSON.stringify(groups || {})]
    );
  }

  /** Última janela que de fato capturou (skips não contam como captura). */
  async lastFinishedWindow(): Promise<LastCaptureWindow | null> {
    await this.init();
    const rows = await this.queryFn<any>(
      `SELECT owner, finished_at, result FROM capture_window
        WHERE finished_at IS NOT NULL AND result IN ('completed', 'started')
        ORDER BY finished_at DESC LIMIT 1`
    );
    if (!rows.length) return null;
    return {
      owner: rows[0].owner,
      finishedAt: new Date(rows[0].finished_at).toISOString(),
      result: rows[0].result,
    };
  }
}

export interface CaptureWindowOutcome {
  started: boolean;
  connected: boolean;
  skipped?: 'lock-held' | 'recent-other-owner' | 'lock-unavailable';
  owner: string;
  windowId?: number;
  groupsCount?: number;
  historyRequestsSent?: number;
  historyInFlight?: number;
  groupsWithoutAnchor?: number;
  enqueuedFromBuffer?: number;
  requeuedFailed?: number;
  /** Fim observável da janela (health/prova), ISO. */
  finishedAt?: string;
}

export interface RunCaptureWindowDeps {
  /** null = fluxo local sem Neon: captura direto, como antes. */
  lock: CaptureLock | null;
  /** Conecta (se preciso) e varre os grupos; devolve contagens por grupo. */
  capture: () => Promise<{
    connected: boolean;
    groups?: Record<string, unknown>;
    groupsCount?: number;
    historyRequestsSent?: number;
    historyInFlight?: number;
    groupsWithoutAnchor?: number;
    enqueuedFromBuffer?: number;
    requeuedFailed?: number;
  }>;
  /** Já conectado neste processo (trava já é nossa): não é nova conexão. */
  alreadyConnected?: boolean;
  /** fullHistory explícito ignora o atalho de captura recente. */
  fullHistory?: boolean;
  recentHours?: number;
  now?: () => number;
  /**
   * true (padrão): libera a trava ao fim da janela. O conector passa false:
   * a trava acompanha a conexão viva (renovada) e só sai no disconnect,
   * senão o outro motor conectaria com este ainda recebendo mensagens.
   */
  releaseLockAfter?: boolean;
  /** Em erro, manter a trava se a conexão segue viva/inicializando. */
  keepLockOnError?: () => boolean;
}

/**
 * Janela única de captura, reutilizável por Render e Railway (endpoint
 * /api/capture/wake dos dois). Ordem: trava -> captura recente de outro
 * dono dispensa -> conecta/varre -> registra capture_window por grupo.
 * Sem trava, NÃO conecta no WhatsApp.
 */
export async function runCaptureWindow(
  owner: string,
  deps: RunCaptureWindowDeps
): Promise<CaptureWindowOutcome> {
  const now = deps.now || Date.now;
  const recentHours = deps.recentHours ?? DEFAULT_RECENT_CAPTURE_HOURS;

  if (!deps.lock) {
    const result = await deps.capture();
    return { started: true, connected: result.connected, owner, finishedAt: new Date(now()).toISOString(), ...counts(result) };
  }

  let window: CaptureWindowRecord | null = null;
  const recordSkip = async (skipped: NonNullable<CaptureWindowOutcome['skipped']>) => {
    try {
      const w = await deps.lock!.startWindow(owner);
      await deps.lock!.finishWindow(w.id, `skipped-${skipped}`, {});
      return w.id;
    } catch {
      return undefined; // registro do skip nunca derruba a janela
    }
  };

  let acquired = false;
  try {
    acquired = await deps.lock.acquire(owner);
  } catch (err: any) {
    // Sem confirmar a trava no Neon, conectar arrisca dois sockets na
    // mesma sessão. Falha fechada: próxima janela tenta de novo.
    console.warn('[CaptureLock] Neon inacessível ao pegar a trava; janela pulada:', err?.message || err);
    return { started: false, connected: false, skipped: 'lock-unavailable', owner, finishedAt: new Date(now()).toISOString() };
  }
  if (!acquired) {
    const windowId = await recordSkip('lock-held');
    return { started: false, connected: false, skipped: 'lock-held', owner, windowId, finishedAt: new Date(now()).toISOString() };
  }

  try {
    if (!deps.fullHistory && !deps.alreadyConnected && recentHours > 0) {
      const last = await deps.lock.lastFinishedWindow().catch(() => null);
      if (
        last &&
        last.owner !== owner &&
        now() - new Date(last.finishedAt).getTime() < recentHours * 3_600_000
      ) {
        const windowId = await recordSkip('recent-other-owner');
        // Não vai conectar: libera sempre, senão a trava adquirida aqui
        // bloquearia o outro motor até expirar.
        await deps.lock.release(owner).catch(() => {});
        return { started: false, connected: false, skipped: 'recent-other-owner', owner, windowId, finishedAt: new Date(now()).toISOString() };
      }
    }

    window = await deps.lock.startWindow(owner);
    const result = await deps.capture();
    await deps.lock
      .finishWindow(window.id, result.connected ? 'started' : 'not-connected', result.groups || {})
      .catch((err: any) => console.warn('[CaptureLock] Falha ao fechar capture_window:', err?.message || err));
    if (deps.releaseLockAfter !== false) await deps.lock.release(owner).catch(() => {});
    return {
      started: true,
      connected: result.connected,
      owner,
      windowId: window.id,
      finishedAt: new Date(now()).toISOString(),
      ...counts(result),
    };
  } catch (err: any) {
    if (window) {
      await deps.lock
        .finishWindow(window.id, 'error', { error: String(err?.message || err).slice(0, 300) })
        .catch(() => {});
    }
    if (!deps.keepLockOnError?.()) {
      await deps.lock.release(owner).catch(() => {});
    }
    throw err;
  }
}

function counts(result: {
  groupsCount?: number;
  historyRequestsSent?: number;
  historyInFlight?: number;
  groupsWithoutAnchor?: number;
  enqueuedFromBuffer?: number;
  requeuedFailed?: number;
}) {
  return {
    groupsCount: result.groupsCount,
    historyRequestsSent: result.historyRequestsSent,
    historyInFlight: result.historyInFlight,
    groupsWithoutAnchor: result.groupsWithoutAnchor,
    enqueuedFromBuffer: result.enqueuedFromBuffer,
    requeuedFailed: result.requeuedFailed,
  };
}
