import fs from 'fs';
import path from 'path';
import { DocumentRecord } from '../../src/types';
import { StorageAdapter, StorageSaveResult } from './interfaces';
import { LocalStorageAdapter } from './LocalStorageAdapter';
import { firebaseService } from '../firebase';

export class FirebaseStorageAdapter implements StorageAdapter {
  public readonly mode = 'firebase' as const;
  private localDelegate: LocalStorageAdapter;

  constructor() {
    this.localDelegate = new LocalStorageAdapter();
  }

  public getBaseDir(): string {
    return this.localDelegate.getBaseDir();
  }

  public computeSha256(buffer: Buffer): string {
    return this.localDelegate.computeSha256(buffer);
  }

  public countPdfPages(buffer: Buffer): number | undefined {
    return this.localDelegate.countPdfPages(buffer);
  }

  public getStoragePath(
    date: Date,
    groupId: string,
    docId: string,
    extension: string
  ): string {
    return this.localDelegate.getStoragePath(date, groupId, docId, extension);
  }

  public async saveOriginalFile(
    docId: string,
    originalFileName: string,
    fileBuffer: Buffer,
    documentMetadata: Partial<DocumentRecord>
  ): Promise<StorageSaveResult> {
    return this.saveFile(fileBuffer, originalFileName, documentMetadata.groupId || 'default_group', {
      ...documentMetadata,
      id: docId,
    });
  }

  public async saveFile(
    fileBuffer: Buffer,
    originalFileName: string,
    groupId: string,
    documentMetadata: Partial<DocumentRecord>
  ): Promise<StorageSaveResult> {
    // 1. Salvar primeiro no espelho local
    const localResult = await this.localDelegate.saveFile(
      fileBuffer,
      originalFileName,
      groupId,
      documentMetadata
    );

    let uploadedToCloud = false;

    // 2. Upload para o Firebase Cloud Storage
    if (firebaseService.isAvailable()) {
      try {
        const uploadRes = await firebaseService.uploadToStorage(
          localResult.storagePath,
          fileBuffer,
          documentMetadata.mimeType || 'application/octet-stream',
          {
            docId: documentMetadata.id || '',
            sha256: localResult.sha256,
            originalFileName,
            groupId,
          }
        );

        if (uploadRes.success) {
          uploadedToCloud = true;
          const metaStoragePath = localResult.storagePath.replace(
            `original.${localResult.extension}`,
            'metadata.json'
          );
          const metaPath = path.join(
            path.dirname(localResult.absoluteFilePath),
            'metadata.json'
          );
          if (fs.existsSync(metaPath)) {
            const metaBuffer = fs.readFileSync(metaPath);
            await firebaseService.uploadToStorage(
              metaStoragePath,
              metaBuffer,
              'application/json'
            );
          }
        } else if (uploadRes.error) {
          firebaseService.setLastSyncError(`Upload Storage Falhou: ${uploadRes.error}`);
        }
      } catch (err: any) {
        firebaseService.setLastSyncError(`Erro Cloud Storage: ${err?.message || String(err)}`);
      }
    }

    return {
      ...localResult,
      uploadedToCloud,
    };
  }

  public async getStoredFile(
    storagePath: string,
    storedFileName: string,
    localDocId?: string
  ): Promise<{ buffer: Buffer; filePath?: string } | null> {
    // 1. Tentar localmente primeiro
    const local = await this.localDelegate.getStoredFile(storagePath, storedFileName, localDocId);
    if (local) return local;

    // 2. Fallback Cloud Storage
    try {
      const cloudRes = await firebaseService.downloadFromStorage(storagePath);
      if (cloudRes.success && cloudRes.buffer) {
        return { buffer: cloudRes.buffer };
      }
    } catch {
      // local fallback
    }

    return null;
  }

  public async deletePhysicalFile(
    storagePath: string
  ): Promise<{ success: boolean; cloudDeleted: boolean; localDeleted: boolean }> {
    const localRes = await this.localDelegate.deletePhysicalFile(storagePath);
    let cloudDeleted = false;

    try {
      const cloudRes = await firebaseService.deleteFromStorage(storagePath);
      cloudDeleted = cloudRes.success;
      const metaStoragePath = storagePath.replace(/original\.[^/]+$/, 'metadata.json');
      await firebaseService.deleteFromStorage(metaStoragePath);
    } catch {
      // ignore
    }

    return {
      success: localRes.localDeleted || cloudDeleted,
      cloudDeleted,
      localDeleted: localRes.localDeleted,
    };
  }

  public async saveExportFile(
    zipStoragePath: string,
    zipBuffer: Buffer,
    metadata?: Record<string, any>
  ): Promise<void> {
    if (firebaseService.isAvailable()) {
      try {
        await firebaseService.uploadToStorage(
          zipStoragePath,
          zipBuffer,
          'application/zip',
          metadata
        );
      } catch (err) {
        console.warn('[FirebaseStorageAdapter] Erro ao enviar export ZIP ao Cloud Storage:', err);
      }
    }
  }
}
