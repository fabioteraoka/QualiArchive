import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DocumentRecord } from '../src/types';
import { firebaseService } from './firebase';
import { resolveConfigPath } from './pathUtils';

const BASE_STORAGE_PATH = resolveConfigPath(process.env.STORAGE_PATH, 'storage');

export class StorageService {
  private baseDir: string;

  constructor(baseDir = BASE_STORAGE_PATH) {
    this.baseDir = baseDir;
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  public getBaseDir(): string {
    return this.baseDir;
  }

  /**
   * Calculates SHA-256 hash of a buffer
   */
  public computeSha256(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  /**
   * Helper to count PDF pages from raw buffer without modifying or converting it
   */
  public countPdfPages(buffer: Buffer): number | undefined {
    try {
      const text = buffer.toString('binary');
      const matches = text.match(/\/Type\s*\/Page\b/g);
      if (matches && matches.length > 0) {
        return matches.length;
      }
    } catch {
      // Non-critical
    }
    return undefined;
  }

  /**
   * Build standard Cloud Storage path:
   * documents/YYYY/MM/<groupId>/DOC-XXXXXX/original.ext
   */
  public getCloudStoragePath(
    date: Date,
    groupId: string,
    docId: string,
    extension: string
  ): string {
    const year = String(date.getFullYear());
    const month = String(date.getMonth() + 1).padStart(2, '0');
    // Sanitize groupId for storage path safely
    const safeGroupId = encodeURIComponent(groupId).replace(/%/g, '_');
    return `documents/${year}/${month}/${safeGroupId}/${docId}/original.${extension}`;
  }

  /**
   * Stores a file strictly preserving original bytes according to user requirement:
   * 1. Capturar o arquivo;
   * 2. Calcular SHA-256;
   * 3. Salvar primeiro localmente em ./storage;
   * 4. Registrar metadados;
   * 5. Somente depois tentar sincronizar com Firebase se STORAGE_MODE=firebase.
   * Nunca perder o arquivo se o Firebase estiver indisponível.
   */
  public async saveOriginalFile(
    docId: string,
    originalFileName: string,
    fileBuffer: Buffer,
    documentMetadata: Partial<DocumentRecord>
  ): Promise<{
    storagePath: string;
    absoluteFilePath: string;
    storedFileName: string;
    sha256: string;
    sizeBytes: number;
    extension: string;
    uploadedToCloud: boolean;
  }> {
    const now = new Date();
    const year = String(now.getFullYear());
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');

    const extMatch = originalFileName.match(/\.([0-9a-z]+)$/i);
    const extension = extMatch ? extMatch[1].toLowerCase() : 'bin';

    const groupId = documentMetadata.groupId || 'default_group';

    // Standard storage path pattern
    const storagePath = this.getCloudStoragePath(now, groupId, docId, extension);

    // 1. Salvar PRIMEIRO localmente em ./storage (year/month/day/docId)
    const relativeFolder = path.join(year, month, day, docId);
    const absoluteFolder = path.join(this.baseDir, relativeFolder);

    if (!fs.existsSync(absoluteFolder)) {
      fs.mkdirSync(absoluteFolder, { recursive: true });
    }

    const storedFileName = `original.${extension}`;
    const absoluteFilePath = path.join(absoluteFolder, storedFileName);

    // Gravação dos bytes brutos originais (sem compressão, corte ou OCR)
    fs.writeFileSync(absoluteFilePath, fileBuffer);

    // Cálculo do hash SHA-256 no buffer bruto
    const sha256 = this.computeSha256(fileBuffer);
    const sizeBytes = fileBuffer.length;

    // Gravação dos metadados locais metadata.json
    const metaPath = path.join(absoluteFolder, 'metadata.json');
    const fullMeta = {
      ...documentMetadata,
      id: docId,
      originalFileName,
      storedFileName,
      extension,
      sizeBytes,
      sha256,
      storagePath,
      localFolder: relativeFolder,
      persistedAt: now.toISOString(),
    };
    const metaJsonStr = JSON.stringify(fullMeta, null, 2);
    fs.writeFileSync(metaPath, metaJsonStr, 'utf-8');

    // 2. Somente tentar sincronizar com Firebase se STORAGE_MODE=firebase
    let uploadedToCloud = false;
    const isFirebaseMode = firebaseService.getStorageMode() === 'firebase';

    if (isFirebaseMode && firebaseService.isAvailable()) {
      try {
        const uploadRes = await firebaseService.uploadToStorage(
          storagePath,
          fileBuffer,
          documentMetadata.mimeType || 'application/octet-stream',
          {
            docId,
            sha256,
            originalFileName,
            groupId,
          }
        );
        if (uploadRes.success) {
          uploadedToCloud = true;
          const metaStoragePath = storagePath.replace(
            `original.${extension}`,
            'metadata.json'
          );
          await firebaseService.uploadToStorage(
            metaStoragePath,
            Buffer.from(metaJsonStr, 'utf-8'),
            'application/json'
          );
        } else if (uploadRes.error) {
          firebaseService.setLastSyncError(`Upload Storage Falhou: ${uploadRes.error}`);
        }
      } catch (cloudErr: any) {
        firebaseService.setLastSyncError(`Erro Cloud Storage: ${cloudErr?.message || String(cloudErr)}`);
      }
    }

    // O arquivo local NUNCA é perdido, mesmo que Firebase falhe ou esteja indisponível
    return {
      storagePath,
      absoluteFilePath,
      storedFileName,
      sha256,
      sizeBytes,
      extension,
      uploadedToCloud,
    };
  }

  /**
   * Retrieves the stored file buffer and path (from local storage, with cloud fallback if requested)
   */
  public async getStoredFile(
    storagePath: string,
    storedFileName: string,
    localDocId?: string
  ): Promise<{ buffer: Buffer; filePath?: string } | null> {
    // 1. Verificar primeiro no armazenamento local ./storage (modo padrão)
    const localCandidate1 = path.join(this.baseDir, storagePath);
    if (fs.existsSync(localCandidate1)) {
      return { buffer: fs.readFileSync(localCandidate1), filePath: localCandidate1 };
    }

    // 2. Busca pelo docId no diretório local
    if (localDocId) {
      const findFileRecursive = (dir: string): string | null => {
        if (!fs.existsSync(dir)) return null;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name === localDocId) {
              const fileInDir = path.join(full, storedFileName);
              if (fs.existsSync(fileInDir)) return fileInDir;
              const files = fs.readdirSync(full);
              const orig = files.find(f => f.startsWith('original.'));
              if (orig) return path.join(full, orig);
            }
            const found = findFileRecursive(full);
            if (found) return found;
          }
        }
        return null;
      };

      const foundPath = findFileRecursive(this.baseDir);
      if (foundPath) {
        return { buffer: fs.readFileSync(foundPath), filePath: foundPath };
      }
    }

    // 3. Fallback Cloud Storage somente se STORAGE_MODE=firebase
    if (firebaseService.getStorageMode() === 'firebase') {
      try {
        const cloudRes = await firebaseService.downloadFromStorage(storagePath);
        if (cloudRes.success && cloudRes.buffer) {
          return { buffer: cloudRes.buffer };
        }
      } catch {
        // local fallback
      }
    }

    return null;
  }

  /**
   * Explicitly delete physical files from Storage (separate from metadata deletion)
   */
  public async deletePhysicalFile(storagePath: string): Promise<{ success: boolean; cloudDeleted: boolean; localDeleted: boolean }> {
    let cloudDeleted = false;
    let localDeleted = false;

    // Delete from local mirror
    try {
      const localCandidate = path.join(this.baseDir, storagePath);
      if (fs.existsSync(localCandidate)) {
        fs.unlinkSync(localCandidate);
        localDeleted = true;
      }
    } catch {
      // ignore
    }

    // Delete from Cloud Storage only if mode is firebase
    if (firebaseService.getStorageMode() === 'firebase') {
      try {
        const cloudRes = await firebaseService.deleteFromStorage(storagePath);
        cloudDeleted = cloudRes.success;
        const metaStoragePath = storagePath.replace(/original\.[^/]+$/, 'metadata.json');
        await firebaseService.deleteFromStorage(metaStoragePath);
      } catch {
        // ignore
      }
    }

    return { success: localDeleted || cloudDeleted, cloudDeleted, localDeleted };
  }
}

export const storage = new StorageService();
