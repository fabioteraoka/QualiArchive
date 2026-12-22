import type { DocumentRecord } from '../../src/types';
import type { PassageQueueItem } from './types';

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
  archived: PassageQueueItem[]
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
  return merged.sort(
    (a, b) => +new Date(b.receivedAt) - +new Date(a.receivedAt)
  );
}

/** ID da tela (DRIVE-<messageId>) -> messageId do Neon; null se não for arquivado. */
export function archivedMessageIdFromDocumentId(id: string): string | null {
  return id.startsWith(ARCHIVED_DOCUMENT_ID_PREFIX)
    ? id.slice(ARCHIVED_DOCUMENT_ID_PREFIX.length)
    : null;
}
