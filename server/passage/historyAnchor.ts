export interface HistoryAnchor {
  id: string;
  fromMe: boolean;
  participant?: string;
  timestampSec: number;
}

/**
 * fetchMessageHistory do Baileys grava o 3º argumento direto em
 * oldestMsgTimestampMs do protocolo. messageTimestamp do WhatsApp é em
 * SEGUNDOS: passar sem converter pede histórico antes de jan/1970 e o
 * telefone devolve lote vazio/1 mensagem.
 */
export function historyRequestTimestampMs(anchor: HistoryAnchor): number {
  return anchor.timestampSec * 1000;
}

/** Âncora inicial da varredura: a mais recente conhecida; sem ela, a mais antiga. */
export function initialSweepAnchor(
  newest?: HistoryAnchor,
  oldest?: HistoryAnchor
): HistoryAnchor | undefined {
  return newest || oldest;
}

/**
 * Próximo cursor da paginação: mensagem mais antiga do lote recebido,
 * só se for estritamente mais antiga que o cursor atual. Sem progresso,
 * undefined = encerrar (não repetir o mesmo pedido em loop).
 */
export function nextSweepCursor(
  current: HistoryAnchor | undefined,
  batchOldest: HistoryAnchor | undefined
): HistoryAnchor | undefined {
  if (!batchOldest) return undefined;
  if (current && batchOldest.timestampSec >= current.timestampSec) return undefined;
  return batchOldest;
}

/** Extrai âncora de uma mensagem (ou lastMessage de chat) do Baileys. */
export function anchorFromMessage(m: any, fallbackJid?: string): HistoryAnchor | undefined {
  const jid = m?.key?.remoteJid || fallbackJid;
  if (!jid?.endsWith('@g.us') || !m?.key?.id || !m?.messageTimestamp) return undefined;
  return {
    id: m.key.id,
    fromMe: !!m.key.fromMe,
    participant: m.key.participant || undefined,
    timestampSec: Number(m.messageTimestamp),
  };
}

/** Âncoras semeáveis de um chat do history sync: lastMessage + messages[]. */
export function anchorsFromChat(chat: any): HistoryAnchor[] {
  const out: HistoryAnchor[] = [];
  const last = anchorFromMessage(chat?.lastMessage, chat?.id);
  if (last) out.push(last);
  for (const m of chat?.messages || []) {
    const a = anchorFromMessage(m?.message || m, chat?.id);
    if (a) out.push(a);
  }
  return out;
}
