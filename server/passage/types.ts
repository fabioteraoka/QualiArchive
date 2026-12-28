/**
 * QUALIARCHIVE — FLUXO DE PASSAGEM (Render Free)
 *
 * Desenho: workspace/projetos/qualiarchive/fluxo-gratuito-opcoes.md (Opção 1).
 * O Render é só passagem: nenhum estado importante mora só nele.
 * - Whitelist, fila e metadados: banco externo gratuito (Neon Postgres).
 * - Arquivo definitivo: Google Drive (pasta privada do Fabio).
 * - Sessão do WhatsApp: snapshot criptografado (AES-256-GCM) no banco externo.
 *
 * Ligação ao servidor/conector em runtime.ts (só com PASSAGE_MODE=on e
 * credenciais presentes; desligado, o comportamento atual não muda).
 */

export type PassageStatus = 'RECEBIDO' | 'BAIXANDO' | 'ARQUIVADO' | 'PENDENTE' | 'ERRO';

/** Ordenação da tela de capturados: data da mensagem ou data de captura/arquivamento. */
export type ArchivedDocumentSort = 'message' | 'capture';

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
  /** Mesmo SHA-256 arquivado também em outro grupo. */
  sameContentOtherGroup?: boolean;
  /** Dados mínimos para rebaixar a mídia se o processo cair no meio. */
  rawMessageData?: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface HistoryAnchorRecord {
  id: string;
  fromMe: boolean;
  participant?: string;
  timestampSec: number;
}

export interface ArchivedDocumentCounts {
  total: number;
  byGroup: Record<string, number>;
}

/** Fila da passagem agregada (health/prova), sem ids nem nomes. */
export interface PassageQueueCounts {
  total: number;
  queued: number;
  downloading: number;
  preserved: number;
  failed: number;
  pendingRetry: number;
  lastArchivedAt: string | null;
}

export interface ServiceReportCounts {
  pendenteEnvio: number;
  revisao: number;
  total: number;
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
  listQueueItems(
    status?: PassageStatus,
    options?: { limit?: number; offset?: number }
  ): Promise<PassageQueueItem[]>;
  /** Consultas leves opcionais (Neon): evitam baixar listas/campos pesados. */
  listArchivedDocuments?(limit: number, offset: number, sort?: ArchivedDocumentSort): Promise<PassageQueueItem[]>;
  countArchivedDocuments?(excludeMessageIds?: string[]): Promise<ArchivedDocumentCounts>;
  getArchivedDocument?(messageId: string): Promise<PassageQueueItem | undefined>;
  isArchived?(messageId: string): Promise<boolean>;
  listPendingQueueItems?(limit: number): Promise<PassageQueueItem[]>;
  queueCounts?(): Promise<PassageQueueCounts>;
  findHistoryAnchor?(
    groupJid: string,
    kind: 'newest' | 'oldest'
  ): Promise<HistoryAnchorRecord | undefined>;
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
  /** Upload a partir de arquivo temporário, sem carregar o arquivo inteiro na RAM. */
  putFileIfAbsent?(args: {
    idempotencyKey: string;
    remotePath: string;
    filePath: string;
    sizeBytes: number;
    mimeType: string;
  }): Promise<StoredFileInfo>;
  /** Confere existência/tamanho sem baixar o conteúdo. */
  stat(idempotencyKey: string): Promise<StoredFileInfo | undefined>;
}

/**
 * Registro normalizado de texto de atendimento (mecânicos nos grupos),
 * aguardando envio/importação na Passagem de Serviço. O texto bruto vai
 * junto: a interpretação completa é do leitor existente da Passagem.
 */
export interface ServiceReportRecord {
  /** OS+data+matrícula (ou msg:<messageId> sem os três campos). */
  idempotencyKey: string;
  messageId: string;
  groupJid: string;
  groupName: string;
  senderId: string;
  senderName: string;
  receivedAt: string;
  serviceOrder: string | null;
  reportDate: string | null;
  registration: string | null;
  /** PENDENTE_ENVIO: pronto para a Passagem importar. REVISAO: issues a conferir. */
  status: 'PENDENTE_ENVIO' | 'REVISAO' | 'ENVIADO';
  /** Campos normalizados (ParsedServiceReport sem rawText). */
  payload: Record<string, unknown>;
  rawText: string;
  issues: string[];
  /** Documentos arquivados da mesma OS/HILs encontrados na fila. */
  linkedDocuments: { messageId: string; fileName: string; remotePath?: string | null }[];
  createdAt: string;
  updatedAt: string;
}

/** Persistência dos registros de texto; implementada pelo Neon. */
export interface ServiceReportStore {
  /** Insere se a chave não existir; devolve o existente sem duplicar. */
  upsertServiceReport(
    record: ServiceReportRecord
  ): Promise<{ record: ServiceReportRecord; deduplicated: boolean }>;
  listServiceReports(status?: ServiceReportRecord['status']): Promise<ServiceReportRecord[]>;
  /** Pacote completo em uma consulta; payload/rawText só neste caminho. */
  listServiceReportsForPackage?(): Promise<ServiceReportRecord[]>;
  /** Contagem SQL, sem montar pacote nem baixar payload/rawText. */
  countServiceReports?(): Promise<ServiceReportCounts>;
  /** Arquivos arquivados cujo nome contém algum termo (OS/HIL), mesmo grupo. */
  findArchivedDocuments(
    groupJid: string,
    terms: string[]
  ): Promise<{ messageId: string; fileName: string; remotePath?: string | null }[]>;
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
  /**
   * DOWNLOAD: falhou ao baixar do WhatsApp (ex.: Media MAC mismatch) —
   * retry limitado e falha visível pedindo reenvio, sem loop infinito.
   * UPLOAD: arquivo já baixado, falhou ao arquivar no destino — item
   * pendente com temporário preservado, retoma sozinho até arquivar.
   */
  errorKind?: 'DOWNLOAD' | 'UPLOAD';
}
