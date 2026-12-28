import type { DocumentRecord, WhitelistGroup } from '../../src/types';
import type { ArchivedDocumentSort, PassageQueueItem } from './types';

/**
 * Exibição dos arquivos arquivados pelo fluxo de passagem.
 *
 * No modo passagem o arquivo definitivo mora no Drive e o registro mora
 * no Neon (qualiarchive_queue, status ARQUIVADO); o banco local do
 * Render fica vazio de propósito. Sem esta mescla, a aba "Arquivos
 * Capturados" (que lia só o banco local) mostrava zero mesmo com
 * centenas de arquivos arquivados.
 */

export const ARCHIVED_DOCUMENT_ID_PREFIX = 'DRIVE-';

function extensionOf(fileName: string, mimeType: string): string {
  const fromName = fileName.includes('.')
    ? fileName.split('.').pop()!.trim().toLowerCase()
    : '';
  if (fromName) return fromName;
  const fromMime = (mimeType || '').split('/').pop()?.trim().toLowerCase();
  return fromMime || 'bin';
}

/** Item ARQUIVADO do Neon -> formato que a tela de capturados já entende. */
export function passageItemToDocumentRecord(item: PassageQueueItem): DocumentRecord {
  const fileName = item.fileName || 'arquivo';
  return {
    id: `${ARCHIVED_DOCUMENT_ID_PREFIX}${item.messageId}`,
    source: 'WHATSAPP',
    groupId: item.groupJid,
    groupName: item.groupName || '',
    senderId: item.senderId || '',
    senderName: item.senderName || '',
    whatsappMessageId: item.messageId,
    originalFileName: fileName,
    storedFileName: item.remotePath?.split('/').pop() || fileName,
    mimeType: item.mimeType || 'application/octet-stream',
    extension: extensionOf(fileName, item.mimeType),
    sizeBytes: item.sizeBytes ?? 0,
    sha256: item.sha256 || '',
    receivedAt: item.receivedAt,
    capturedAt: item.updatedAt || item.receivedAt,
    // Caminho definitivo no Drive (grupo/AAAA/MM/DD/arquivo), não disco local.
    storagePath: item.remotePath || '',
    status: 'CAPTURADO',
    documentType: 'NAO_CLASSIFICADO',
    documentNumber: null,
    identificationStatus: 'PENDENTE',
    identificationMethod: 'NAO_APLICADO',
    identificationConfidence: 0,
    createdAt: item.createdAt || item.receivedAt,
    lastError: null,
    sameContentOtherGroup: item.sameContentOtherGroup === true,
    archivedInDrive: true,
    remotePath: item.remotePath ?? null,
    remoteId: item.remoteId ?? null,
    driveUrl: item.remoteId
      ? `https://drive.google.com/file/d/${item.remoteId}/view`
      : null,
  };
}

/**
 * Local + arquivados no Drive, sem duplicar: se o banco local já tem o
 * documento da mesma mensagem, ele vence (tem classificação/análise).
 * Ordena do mais recente para o mais antigo, como a tela espera.
 */
export function mergeCapturedDocuments(
  local: DocumentRecord[],
  archived: PassageQueueItem[],
  sort: ArchivedDocumentSort = 'message'
): DocumentRecord[] {
  const localMessageIds = new Set(
    local.map((d) => d.whatsappMessageId).filter(Boolean) as string[]
  );
  const seenArchived = new Set<string>();
  const merged = [...local];
  for (const item of archived) {
    if (item.status !== 'ARQUIVADO') continue;
    if (localMessageIds.has(item.messageId) || seenArchived.has(item.messageId)) continue;
    seenArchived.add(item.messageId);
    merged.push(passageItemToDocumentRecord(item));
  }
  // Selo de mesmo conteúdo em outro grupo dentro do conjunto mesclado
  // (arquivados do Neon já trazem a flag calculada sobre a base toda).
  const groupsBySha = new Map<string, Set<string>>();
  for (const doc of merged) {
    if (!doc.sha256) continue;
    const groups = groupsBySha.get(doc.sha256) || new Set<string>();
    groups.add(doc.groupId);
    groupsBySha.set(doc.sha256, groups);
  }
  for (const doc of merged) {
    if (doc.sha256 && (groupsBySha.get(doc.sha256)?.size || 0) > 1) {
      doc.sameContentOtherGroup = true;
    }
  }
  const key = (d: DocumentRecord) =>
    sort === 'capture' ? d.capturedAt || d.receivedAt : d.receivedAt;
  return merged.sort((a, b) => +new Date(key(b)) - +new Date(key(a)));
}

/**
 * Contador "arquivos capturados" por grupo (aba Grupos Autorizados).
 * O capturedCount local só sobe quando o documento entra no banco local;
 * no modo passagem ele fica zerado mesmo com centenas de arquivados no
 * Drive. Recalcula por grupo: documentos locais + arquivados no Neon
 * (ARQUIVADO) que ainda não estão no local, sem duplicar a mesma
 * mensagem. Nunca reduz o contador já registrado (histórico local pode
 * ter sido limpo sem apagar o total capturado).
 */
export function withArchivedCapturedCounts(
  groups: WhitelistGroup[],
  local: DocumentRecord[],
  archived: PassageQueueItem[]
): WhitelistGroup[] {
  const countByKey = new Map<string, number>();
  const bump = (key: string | null | undefined) => {
    if (!key) return;
    countByKey.set(key, (countByKey.get(key) || 0) + 1);
  };
  const localMessageIds = new Set<string>();
  for (const doc of local) {
    if (doc.whatsappMessageId) localMessageIds.add(doc.whatsappMessageId);
    bump(doc.groupId);
  }
  const seenArchived = new Set<string>();
  for (const item of archived) {
    if (item.status !== 'ARQUIVADO') continue;
    if (localMessageIds.has(item.messageId) || seenArchived.has(item.messageId)) continue;
    seenArchived.add(item.messageId);
    bump(item.groupJid);
  }
  return groups.map((group) => {
    const keys = new Set([group.id, group.jid, ...(group.knownJids || [])].filter(Boolean));
    let computed = 0;
    for (const key of keys) computed += countByKey.get(key) || 0;
    return { ...group, capturedCount: Math.max(group.capturedCount || 0, computed) };
  });
}

/** ID da tela (DRIVE-<messageId>) -> messageId do Neon; null se não for arquivado. */
export function archivedMessageIdFromDocumentId(id: string): string | null {
  return id.startsWith(ARCHIVED_DOCUMENT_ID_PREFIX)
    ? id.slice(ARCHIVED_DOCUMENT_ID_PREFIX.length)
    : null;
}

/**
 * Mesma contagem por grupo, mas recebendo só os totais SQL do Neon.
 * `archivedByGroup` já deve excluir messageIds presentes no banco local
 * para não duplicar a mesma mensagem.
 */
export function withArchivedGroupCounts(
  groups: WhitelistGroup[],
  local: DocumentRecord[],
  archivedByGroup: Record<string, number>
): WhitelistGroup[] {
  const localByKey = new Map<string, number>();
  for (const doc of local) {
    if (!doc.groupId) continue;
    localByKey.set(doc.groupId, (localByKey.get(doc.groupId) || 0) + 1);
  }
  return groups.map((group) => {
    const keys = new Set([group.id, group.jid, ...(group.knownJids || [])].filter(Boolean));
    let computed = 0;
    for (const key of keys) {
      computed += (localByKey.get(key) || 0) + (archivedByGroup[key] || 0);
    }
    return { ...group, capturedCount: Math.max(group.capturedCount || 0, computed) };
  });
}
