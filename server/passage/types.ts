/**
 * QUALIARCHIVE — FLUXO DE PASSAGEM (Render Free)
 *
 * Desenho: workspace/projetos/qualiarchive/fluxo-gratuito-opcoes.md (Opção 1).
 * O Render é só passagem: nenhum estado importante mora só nele.
 * - Whitelist, fila e metadados: banco externo gratuito (Neon Postgres).
 * - Arquivo definitivo: Google Drive (pasta privada do Fabio).
 * - Sessão do WhatsApp: snapshot criptografado (AES-256-GCM) no banco externo.
 *
 * Este módulo é o núcleo testável. Ele NÃO está ligado ao server.ts ainda:
 * a ligação depende das credenciais (Neon + OAuth do Drive) e da aprovação
 * do Fabio para subir ao repositório.
 */

export type PassageStatus = 'RECEBIDO' | 'BAIXANDO' | 'ARQUIVADO' | 'PENDENTE' | 'ERRO';

export interface PassageGroup {
  jid: string;
  name: string;
  status: 'ATIVO' | 'INATIVO';
  updatedAt: string;
}

export interface PassageQueueItem {
  messageId: string;
  groupJid: string;
  groupName: string;
  senderId: string;
  senderName: string;
  fileName: string;
  mimeType: string;
  receivedAt: string;
  status: PassageStatus;
  attempts: number;
  sha256?: string | null;
  sizeBytes?: number | null;
  /** Caminho definitivo, ex.: "grupo/2026/12/19/arquivo.pdf" */
  remotePath?: string | null;
  /** ID do arquivo no armazenamento definitivo (ex.: fileId do Drive). */
  remoteId?: string | null;
  lastError?: string | null;
  /** Dados mínimos para rebaixar a mídia se o processo cair no meio. */
  rawMessageData?: unknown;
  createdAt: string;
  updatedAt: string;
}

/** Estado que sobrevive ao restart/hibernação do Render. */
export interface PassageStateStore {
  init(): Promise<void>;
  upsertGroup(group: PassageGroup): Promise<void>;
  listGroups(): Promise<PassageGroup[]>;
  /** Insere se não existir; devolve o item existente sem duplicar. */
  registerReceived(item: PassageQueueItem): Promise<PassageQueueItem>;
  getQueueItem(messageId: string): Promise<PassageQueueItem | undefined>;
  updateQueueItem(messageId: string, updates: Partial<PassageQueueItem>): Promise<void>;
  listQueueItems(status?: PassageStatus): Promise<PassageQueueItem[]>;
  getMeta(key: string): Promise<string | undefined>;
  setMeta(key: string, value: string): Promise<void>;
}

export interface StoredFileInfo {
  remoteId: string;
  remotePath: string;
  sizeBytes: number;
  /** MD5 reportado pelo armazenamento (Drive não expõe SHA-256). */
  md5?: string;
  /** true quando a chave idempotente já existia e nada foi reenviado. */
  alreadyExisted: boolean;
}

/** Arquivo definitivo fora do Render. */
export interface PassageFileStore {
  /**
   * Sobe o arquivo somente se a chave idempotente ainda não existir.
   * Retry/reenvio com a mesma chave não duplica.
   */
  putIfAbsent(args: {
    idempotencyKey: string;
    remotePath: string;
    buffer: Buffer;
    mimeType: string;
  }): Promise<StoredFileInfo>;
  /** Confere existência/tamanho sem baixar o conteúdo. */
  stat(idempotencyKey: string): Promise<StoredFileInfo | undefined>;
}

export interface PassageResult {
  messageId: string;
  status: PassageStatus;
  sha256?: string;
  sizeBytes?: number;
  remotePath?: string;
  remoteId?: string;
  /** true quando já estava arquivado e nada foi refeito. */
  deduplicated: boolean;
  error?: string;
}
