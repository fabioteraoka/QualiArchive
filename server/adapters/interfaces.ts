import {
  DocumentRecord,
  WhitelistGroup,
  CaptureLogEntry,
  AgentStatusInfo,
  DetectedGroup,
  ExportPackageRecord,
  PreservationQueueItem,
  QueueItemStatus,
  AnalysisQueueItem,
  AviationAnalysisStatus,
} from '../../src/types';

export interface StorageSaveResult {
  storagePath: string;
  absoluteFilePath: string;
  physicalPath?: string;
  storedFileName: string;
  sha256: string;
  sizeBytes: number;
  extension: string;
  uploadedToCloud: boolean;
}

export interface StorageAdapter {
  readonly mode: 'local' | 'firebase';
  getBaseDir(): string;
  computeSha256(buffer: Buffer): string;
  countPdfPages(buffer: Buffer): number | undefined;
  getStoragePath(date: Date, groupId: string, docId: string, extension: string): string;
  saveFile(
    fileBuffer: Buffer,
    originalFileName: string,
    groupId: string,
    documentMetadata: Partial<DocumentRecord>
  ): Promise<StorageSaveResult>;
  saveOriginalFile(
    docId: string,
    originalFileName: string,
    fileBuffer: Buffer,
    documentMetadata: Partial<DocumentRecord>
  ): Promise<StorageSaveResult>;
  saveExportFile?(
    zipStoragePath: string,
    zipBuffer: Buffer,
    metadata?: Record<string, any>
  ): Promise<void>;
  getStoredFile(
    storagePath: string,
    storedFileName: string,
    localDocId?: string,
    physicalPath?: string
  ): Promise<{ buffer: Buffer; filePath?: string } | null>;
  deletePhysicalFile(
    storagePath: string
  ): Promise<{ success: boolean; cloudDeleted: boolean; localDeleted: boolean }>;
}

export interface DatabaseAdapter {
  readonly mode: 'local' | 'firebase';
  getNextDocumentId(): string;
  getAllDocuments(): DocumentRecord[];
  getDocumentById(id: string): DocumentRecord | undefined;
  findDocumentByHash(hash: string): DocumentRecord | undefined;
  queryDocuments(filters: {
    groupId?: string;
    month?: string;
    date?: string;
    sha256?: string;
    documentType?: string;
    documentNumber?: string;
    status?: string;
  }): DocumentRecord[];
  insertDocument(doc: DocumentRecord): Promise<void>;
  findDocumentByWhatsAppMessageId(messageId: string): DocumentRecord | undefined;
  getQueueItems(status?: QueueItemStatus): PreservationQueueItem[];
  getQueueItemByMessageId(messageId: string): PreservationQueueItem | undefined;
  enqueuePreservationItem(
    item: Omit<PreservationQueueItem, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<PreservationQueueItem | null>;
  resetRecoverableQueueItems?(): number;
  updateQueueItemStatus(
    messageId: string,
    status: QueueItemStatus,
    extra?: Partial<PreservationQueueItem>
  ): Promise<void>;
  isMessageProcessedOrQueued(messageId: string): boolean;

  // Fila de Análise Aeronáutica (Fase 1)
  enqueueAnalysisItem?(item: {
    documentId: string;
    originalFileName: string;
    status?: AviationAnalysisStatus;
  }): Promise<AnalysisQueueItem | null>;
  getAnalysisQueueItems?(status?: AviationAnalysisStatus): AnalysisQueueItem[];
  getAnalysisQueueItem?(documentId: string): AnalysisQueueItem | undefined;
  updateAnalysisQueueItem?(
    documentId: string,
    updates: Partial<AnalysisQueueItem>
  ): Promise<void>;
  resetRecoverableAnalysisItems?(): number;

  updateDocument(id: string, updates: Partial<DocumentRecord>): Promise<DocumentRecord | undefined>;
  deleteDocument(id: string): Promise<boolean>;
  deleteDocumentMetadata(id: string): Promise<{ deleted: boolean; document?: DocumentRecord }>;
  getGroups(): WhitelistGroup[];
  getGroupByJid?(jid: string): WhitelistGroup | undefined;
  getGroupById?(id: string): WhitelistGroup | undefined;
  getGroupByJidOrId(jidOrId: string): WhitelistGroup | undefined;
  getGroupByIdOrName?(idOrName: string): WhitelistGroup | undefined;
  isGroupAuthorized(groupIdOrName: string): { authorized: boolean; group?: WhitelistGroup; reason?: string };
  addGroup(name: string, description?: string, jid?: string): Promise<WhitelistGroup> | WhitelistGroup;
  toggleGroup(idOrJid: string): Promise<WhitelistGroup | undefined>;
  toggleGroupStatus(idOrJid: string): WhitelistGroup | undefined;
  deleteGroup(idOrJid: string): Promise<{ deleted: boolean; group?: WhitelistGroup }>;
  updateGroup(
    idOrJid: string,
    updates: { name?: string; description?: string; status?: 'ATIVO' | 'INATIVO' }
  ): Promise<WhitelistGroup | undefined>;
  updateGroupNameByJid(jid: string, name: string): void;
  syncParticipatingGroup?(jid: string, name: string): void;
  recordDetectedGroup(jid: string, name: string, senderName?: string): void;
  getDetectedGroups(): DetectedGroup[];
  authorizeDetectedGroup(jid: string, customName?: string): Promise<WhitelistGroup>;
  deauthorizeDetectedGroup?(jid: string): Promise<WhitelistGroup | undefined>;
  authorizeAllDetectedGroups?(): Promise<{ authorizedCount: number; groups: WhitelistGroup[] }>;
  isAutoAuthorizeEnabled?(): boolean;
  setAutoAuthorizeEnabled?(enabled: boolean): void;
  getExports(): ExportPackageRecord[];
  getExportById(id: string): ExportPackageRecord | undefined;
  insertExport(exp: ExportPackageRecord): Promise<void>;
  getLogs(limit?: number): CaptureLogEntry[];
  addLog(entry: Omit<CaptureLogEntry, 'id' | 'timestamp' | 'timeFormatted'>): CaptureLogEntry;
  getAgentStatus(): AgentStatusInfo;
  restartAgent(): { previousStartedAt: string; newStartedAt: string };
  getDbFilePath(): string;
  createBackupAndWhitelistExport?(reason?: string): {
    databaseBackupPath: string; whitelistExportPath: string; authorizedGroups: number; totalGroups: number; sizeBytes: number; sha256: string;
  };
  exportWhitelist?(): { whitelistExportPath: string; authorizedGroups: number; totalGroups: number };
  getMeta?(key: string): string | undefined;
  setMeta?(key: string, value: string): void;
  clearTestArtifacts?(): void;
  cleanTestDataForProduction?(): {
    deletedGroupsCount: number;
    deletedDocsCount: number;
    deletedExportsCount: number;
  };
  resetDatabaseForProduction?(): {
    documentsCleared: number;
    groupsCleared: number;
    exportsCleared: number;
  };
  savePendingGroupMessage?(msg: {
    whatsappMessageId: string;
    groupId: string;
    groupName: string;
    senderId: string;
    senderName: string;
    timestamp: string;
    hasMedia: boolean;
    fileName?: string;
    mimeType?: string;
    rawMessageData: any;
  }): void;
  getPendingGroupMessages?(groupId?: string): any[];
  deletePendingGroupMessage?(whatsappMessageId: string): void;
  processAllPendingMessagesForAuthorizedGroups?(): Promise<number>;
}
