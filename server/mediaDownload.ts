/**
 * Download de mídia do WhatsApp com recuperação.
 *
 * "Media MAC mismatch" (Baileys, status 400): os bytes cifrados vindos do
 * servidor não conferem com a chave da mídia — download corrompido/truncado
 * ou link/chave velhos. O Baileys só pede reupload automático ao remetente
 * em 404/410; em MAC mismatch nunca pede. Sem recuperação, o item ficava
 * preso em retry infinito e o aviso ainda dizia "disco/permissão".
 *
 * Recuperação: baixar de novo algumas vezes (resolve corrupção passageira);
 * persistindo erro de mídia (MAC/CDN), pedir reupload ao remetente via
 * updateMediaMessage (link e chave novos) e baixar de novo. Esgotado isso,
 * o erro sobe classificado para a fila decidir — nunca descarte silencioso.
 */

/**
 * Normaliza campos de bytes da mídia (mediaKey, fileSha256, ...) vindos de
 * JSON. Formas possíveis: Buffer, Uint8Array, {type:'Buffer',data:[...]},
 * array de números, objeto numérico {"0":..,"31":..} (JSON.stringify de
 * Uint8Array) e base64 (proto toJSON). Sem isso, um objeto numérico passa
 * pelo HKDF do Baileys e deriva chaves ERRADAS sem erro: todo download
 * falha com Media MAC mismatch e o reupload volta NOT_FOUND, porque a
 * chave de retry também sai errada.
 */
export function normalizeByteField(value: any): any {
  if (value == null) return value;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === 'string') {
    // base64 de 32 bytes (mediaKey/sha256) — só converter se fechar 32.
    const buf = Buffer.from(value.replace('data:;base64,', ''), 'base64');
    return buf.length === 32 ? buf : value;
  }
  if (Array.isArray(value)) return Buffer.from(value);
  if (typeof value === 'object') {
    if (value.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
    const keys = Object.keys(value);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      const arr = keys.sort((a, b) => Number(a) - Number(b)).map((k) => value[k]);
      if (arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return Buffer.from(arr);
    }
  }
  return value;
}

const BYTE_FIELDS = ['mediaKey', 'fileSha256', 'fileEncSha256', 'jpegThumbnail', 'thumbnailSha256', 'thumbnailEncSha256'];

/** Devolve cópia da mensagem com os campos de bytes normalizados p/ Buffer. */
export function normalizeMediaMessageBytes<T>(msg: T): T {
  const clone: any = JSON.parse(JSON.stringify(msg ?? {}));
  const content = clone?.message ?? {};
  for (const kind of Object.keys(content)) {
    const media = content[kind];
    if (!media || typeof media !== 'object') continue;
    for (const field of BYTE_FIELDS) {
      if (field in media) media[field] = normalizeByteField(media[field]);
    }
    // JSON.stringify de Buffer vira {type,data}; após o clone acima os
    // Buffers normalizados voltam a objetos — converter de novo no fim.
    for (const field of BYTE_FIELDS) {
      if (field in media) media[field] = normalizeByteField(media[field]);
    }
  }
  return clone;
}

/** Diagnóstico seguro (sem segredo): forma/tamanho da mediaKey e rotas. */
export function describeMediaForLog(msg: any): Record<string, unknown> {
  const content = msg?.message ?? {};
  const kind = Object.keys(content).find((k) => content[k] && typeof content[k] === 'object');
  const media = kind ? content[kind] : {};
  const key = media.mediaKey;
  return {
    kind: kind ?? null,
    mediaKeyType: Buffer.isBuffer(key) ? 'Buffer' : Array.isArray(key) ? 'array' : typeof key,
    mediaKeyLength: key?.length ?? (key && typeof key === 'object' ? Object.keys(key).length : null),
    hasDirectPath: Boolean(media.directPath),
    hasUrl: Boolean(media.url),
    fileLength: media.fileLength?.low ?? media.fileLength ?? null,
    participant: msg?.key?.participant ?? null,
    participantAlt: msg?.key?.participantAlt ?? null,
  };
}

export function isMediaMacMismatchError(err: any): boolean {
  const msg = String(err?.message || err || '');
  return /media mac mismatch|mac mismatch/i.test(msg);
}

/** Erros em que link/chave novos (reupload do remetente) podem resolver. */
export function isRecoverableMediaError(err: any): boolean {
  const msg = String(err?.message || err || '');
  return (
    isMediaMacMismatchError(err) ||
    /failed to fetch stream|media re-upload failed|not found|\b404\b|\b410\b/i.test(msg)
  );
}

export type MediaDownloadEvent =
  | { type: 'retry'; attempt: number; error: string }
  | { type: 'reupload-requested'; error: string }
  | { type: 'reupload-failed'; error: string };

export class TimeoutError extends Error {
  code = 'ITEM_TIMEOUT';
  constructor(label: string, ms: number) {
    super(`Timeout de ${Math.round(ms/1000)}s em ${label}; item não descartado, volta para a fila.`);
    this.name = 'TimeoutError';
  }
}

/** Promise.race com timeout: libera quem espera mesmo se a operação travar. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  if (!ms || ms <= 0) return promise;
  let timer: any;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TimeoutError(label, ms)), ms); timer.unref?.(); }),
    ]);
  } finally { clearTimeout(timer); }
}

export interface MediaDownloadRecoveryOptions {
  /** Tentativas com a mensagem original (padrão 3). */
  attemptsBeforeReupload?: number;
  /** Tentativas depois do reupload (padrão 2). */
  attemptsAfterReupload?: number;
  /** Espera entre tentativas; injetável em teste. */
  delayMs?: (attempt: number) => number;
  onEvent?: (event: MediaDownloadEvent) => void;
  /** Timeout por tentativa de download (ms). 0 desliga. Padrão 60s. */
  attemptTimeoutMs?: number;
  /** Timeout do pedido de reupload ao remetente (ms). Padrão 60s. */
  reuploadTimeoutMs?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function downloadMediaWithRecovery<TMsg>(
  downloadOnce: (msg: TMsg) => Promise<Buffer>,
  initialMsg: TMsg,
  requestReupload?: ((msg: TMsg) => Promise<TMsg>) | null,
  options: MediaDownloadRecoveryOptions = {}
): Promise<Buffer> {
  const attemptsBefore = options.attemptsBeforeReupload ?? 3;
  const attemptsAfter = options.attemptsAfterReupload ?? 2;
  const delayMs = options.delayMs ?? ((attempt: number) => 1500 * attempt);
  const onEvent = options.onEvent ?? (() => {});

  let msg = initialMsg;
  let lastError: any = null;
  let reuploadDone = false;
  let totalAttempts = attemptsBefore;

  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    try {
      const buffer = await withTimeout(downloadOnce(msg), options.attemptTimeoutMs ?? 60_000, 'download de mídia do WhatsApp');
      if (!buffer || buffer.length === 0) {
        throw new Error('Buffer de mídia retornado está vazio.');
      }
      return buffer;
    } catch (err: any) {
      lastError = err;
      const errMsg = err?.message || String(err);

      const exhaustedOriginal = attempt >= attemptsBefore && !reuploadDone;
      if (exhaustedOriginal && requestReupload && isRecoverableMediaError(err)) {
        // Link/chave novos do remetente: é o que resolve MAC mismatch
        // persistente e CDN expirado. Falha aqui não descarta o item —
        // o erro original sobe para a fila registrar e pedir reenvio.
        try {
          onEvent({ type: 'reupload-requested', error: errMsg });
          msg = await withTimeout(requestReupload(msg), options.reuploadTimeoutMs ?? 60_000, 'reupload de mídia ao remetente');
          reuploadDone = true;
          totalAttempts = attempt + attemptsAfter;
          continue;
        } catch (reuploadErr: any) {
          onEvent({
            type: 'reupload-failed',
            error: reuploadErr?.message || String(reuploadErr),
          });
          break;
        }
      }

      if (attempt < totalAttempts) {
        onEvent({ type: 'retry', attempt, error: errMsg });
        const wait = delayMs(attempt);
        if (wait > 0) await sleep(wait);
      }
    }
  }

  throw lastError || new Error('Download de mídia falhou sem erro registrado.');
}
