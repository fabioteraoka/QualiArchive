import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DocumentRecord } from '../../src/types';
import { StorageAdapter, StorageSaveResult } from './interfaces';
import { resolveConfigPath } from '../pathUtils';

const BASE_STORAGE_PATH = resolveConfigPath(process.env.STORAGE_PATH, 'storage');

export class LocalStorageAdapter implements StorageAdapter {
  public readonly mode = 'local' as const;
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

  public computeSha256(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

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

  public getStoragePath(
    date: Date,
    groupId: string,
    docId: string,
    extension: string
  ): string {
    const year = String(date.getFullYear());
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const safeGroupId = encodeURIComponent(groupId).replace(/%/g, '_');
    return `documents/${year}/${month}/${safeGroupId}/${docId}/original.${extension}`;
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
    const now = new Date();
    const docId = documentMetadata.id || `DOC-${Date.now()}`;

    // Compute cryptographic SHA-256
    const sha256 = this.computeSha256(fileBuffer);
    const sizeBytes = fileBuffer.length;

    // Detect extension
    const extMatch = originalFileName.match(/\.([a-zA-Z0-9]+)$/);
    const extension = extMatch ? extMatch[1].toLowerCase() : 'bin';
    const storedFileName = `original.${extension}`;

    const storagePath = this.getStoragePath(now, groupId, docId, extension);
    const absoluteFilePath = path.join(this.baseDir, storagePath);
    const targetDir = path.dirname(absoluteFilePath);

    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    // 1. Gravar binário original com preservação estrita
    fs.writeFileSync(absoluteFilePath, fileBuffer);

    // Gravar metadata.json localmente
    const metaPath = path.join(targetDir, 'metadata.json');
    const fullMeta = {
      ...documentMetadata,
      id: docId,
      originalFileName,
      storedFileName,
      sha256,
      sizeBytes,
      extension,
      groupId,
      storagePath,
      persistedAt: now.toISOString(),
    };
    const metaJsonStr = JSON.stringify(fullMeta, null, 2);
    fs.writeFileSync(metaPath, metaJsonStr, 'utf-8');

    return {
      storagePath,
      absoluteFilePath,
      storedFileName,
      sha256,
      sizeBytes,
      extension,
      uploadedToCloud: false,
    };
  }

  public async getStoredFile(
    storagePath: string,
    storedFileName: string,
    localDocId?: string
  ): Promise<{ buffer: Buffer; filePath?: string } | null> {
    // 1. Verificar no caminho direto
    const localCandidate = path.join(this.baseDir, storagePath);
    if (fs.existsSync(localCandidate)) {
      const stat = fs.statSync(localCandidate);
      if (stat.isFile()) {
        return { buffer: fs.readFileSync(localCandidate), filePath: localCandidate };
      }
      if (stat.isDirectory()) {
        const fileInDir = path.join(localCandidate, storedFileName);
        if (fs.existsSync(fileInDir) && fs.statSync(fileInDir).isFile()) {
          return { buffer: fs.readFileSync(fileInDir), filePath: fileInDir };
        }
        const files = fs.readdirSync(localCandidate);
        const orig = files.find(f => f.startsWith('original.'));
        if (orig) {
          const origPath = path.join(localCandidate, orig);
          if (fs.statSync(origPath).isFile()) {
            return { buffer: fs.readFileSync(origPath), filePath: origPath };
          }
        }
      }
    }

    // 2. Busca recursiva por docId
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

    return null;
  }

  public async deletePhysicalFile(storagePath: string): Promise<{ success: boolean; cloudDeleted: boolean; localDeleted: boolean }> {
    let localDeleted = false;
    try {
      const localCandidate = path.join(this.baseDir, storagePath);
      if (fs.existsSync(localCandidate)) {
        fs.unlinkSync(localCandidate);
        localDeleted = true;
      }
    } catch {
      // ignore
    }

    return { success: localDeleted, cloudDeleted: false, localDeleted };
  }

  public async saveExportFile(
    _zipStoragePath: string,
    _zipBuffer: Buffer,
    _metadata?: Record<string, any>
  ): Promise<void> {
    // No modo local, o ZIP gerado já se encontra no diretório local de exports.
  }
}
