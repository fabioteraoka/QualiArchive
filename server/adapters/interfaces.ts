import { DocumentRecord } from '../../src/types';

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
  saveOriginalFile(
    docId: string,
    originalFileName: string,
    fileBuffer: Buffer,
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
