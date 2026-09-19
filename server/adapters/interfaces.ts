import { DocumentRecord, WhitelistGroup, CaptureLog, ExportPackageRecord, AgentStatusInfo, FirebaseConnectionStatus } from '../../src/types';

export interface StorageSaveResult {
  storagePath: string;
  absoluteFilePath: string;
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
  saveFile(
    fileBuffer: Buffer,
    originalFileName: string,
    groupId: string,
    documentMetadata: Partial<DocumentRecord>
  ): Promise<StorageSaveResult>;
  getStoredFile(
    storagePath: string,
    storedFileName: string,
    localDocId?: string
  ): Promise<{ buffer: Buffer; filePath?: string } | null>;
  deletePhysicalFile(
    storagePath: string
  ): Promise<{ success: boolean; cloudDeleted: boolean; localDeleted: boolean }>;
}

export interface DatabaseAdapter {
  readonly mode: 'local' | 'firebase';
  getDbFilePath(): string;
  getDocuments(limit?: number): DocumentRecord[];
  getDocumentById(id: string): DocumentRecord | undefined;
  getDocumentBySha256(sha256: string): DocumentRecord | undefined;
  saveDocument(doc: DocumentRecord): Promise<DocumentRecord>;
  deleteDocument(id: string): Promise<boolean>;
  getGroups(): WhitelistGroup[];
  getGroupByIdOrName(idOrName: string): WhitelistGroup | undefined;
  isGroupAuthorized(groupIdOrName: string): boolean;
  addGroup(name: string, description?: string, jid?: string): Promise<WhitelistGroup>;
  updateGroup(
    idOrJid: string,
    updates: { name?: string; description?: string; status?: 'ATIVO' | 'INATIVO' }
  ): Promise<WhitelistGroup | undefined>;
  toggleGroup(id: string): Promise<WhitelistGroup | undefined>;
  deleteGroup(id: string): Promise<boolean>;
  incrementGroupCapturedCount(groupId: string): void;
  getLogs(limit?: number): CaptureLog[];
  addLog(
    step: string,
    message: string,
    level?: 'INFO' | 'WARN' | 'ERROR',
    metadata?: Record<string, any>
  ): CaptureLog;
  getExports(): ExportPackageRecord[];
  getExportById(id: string): ExportPackageRecord | undefined;
  saveExport(record: ExportPackageRecord): Promise<ExportPackageRecord>;
  getAgentStatus(): AgentStatusInfo;
  setWhatsAppConnected(connected: boolean): void;
  getCounts(): { documents: number; groups: number; logs: number; exports: number };
  getStatus(): FirebaseConnectionStatus;
}
