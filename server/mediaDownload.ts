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

export interface MediaDownloadRecoveryOptions {
  /** Tentativas com a mensagem original (padrão 3). */
  attemptsBeforeReupload?: number;
  /** Tentativas depois do reupload (padrão 2). */
  attemptsAfterReupload?: number;
  /** Espera entre tentativas; injetável em teste. */
  delayMs?: (attempt: number) => number;
  onEvent?: (event: MediaDownloadEvent) => void;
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
      const buffer = await downloadOnce(msg);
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
          msg = await requestReupload(msg);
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
