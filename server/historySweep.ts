/**
 * Planejamento da varredura de histórico (puro, testável).
 *
 * Defeito corrigido em 2026-12-28: o reagendamento de 10 min chamava a
 * varredura completa e reiniciava pagesLeft=MAX de TODOS os grupos,
 * apagando o progresso de quem já estava paginando (historyPagesLeft
 * oscilava sem descer) e queimando banda/CPU do plano gratuito.
 * Regra: grupo com varredura em andamento não é reiniciado nem
 * re-pedido; só fullHistory explícito (manual) reinicia. O retry
 * periódico mira apenas os grupos sem âncora (onlyJids).
 */

export interface SweepGroup {
  jid: string;
  name: string;
}

export interface HistorySweepPlan {
  /** Grupos para pedir a primeira página agora. */
  toRequest: SweepGroup[];
  /** Grupos já paginando: progresso preservado, sem novo pedido. */
  inFlight: SweepGroup[];
}

export function planHistorySweep(
  groups: SweepGroup[],
  pagesLeft: ReadonlyMap<string, number>,
  opts: { onlyJids?: Iterable<string>; fullHistory?: boolean } = {}
): HistorySweepPlan {
  const only = opts.onlyJids ? new Set(opts.onlyJids) : null;
  const toRequest: SweepGroup[] = [];
  const inFlight: SweepGroup[] = [];
  for (const group of groups) {
    if (!group.jid?.endsWith('@g.us')) continue;
    if (only && !only.has(group.jid)) continue;
    const left = pagesLeft.get(group.jid) || 0;
    if (left > 0 && !opts.fullHistory) {
      inFlight.push(group);
    } else {
      toRequest.push(group);
    }
  }
  return { toRequest, inFlight };
}

/**
 * Registra o resultado do pedido inicial: só entra em "em andamento"
 * quem teve página pedida de fato. Grupo sem âncora (pedido recusado)
 * não pode inflar historyPagesLeft nem travar como se estivesse
 * paginando — ele volta no retry de sem-âncora.
 */
export function applyHistoryRequestResult(
  pagesLeft: Map<string, number>,
  jid: string,
  requested: boolean,
  maxPages: number
): void {
  if (requested) {
    pagesLeft.set(jid, maxPages);
  } else {
    pagesLeft.delete(jid);
  }
}
