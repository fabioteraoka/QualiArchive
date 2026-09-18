import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DocumentRecord } from '../src/types';

const BASE_STORAGE_PATH = process.env.STORAGE_PATH || path.join(process.cwd(), 'storage');

export class StorageService {
  private baseDir: string;

  constructor(baseDir = BASE_STORAGE_PATH) {
    this.baseDir = baseDir;
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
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
      // Count instances of /Type /Page (and exclude /Pages)
      const matches = text.match(/\/Type\s*\/Page\b/g);
      if (matches && matches.length > 0) {
        return matches.length;
      }
    } catch {
      // Non-critical; page count is secondary as requested in Section 9
    }
    return undefined;
  }

  /**
   * Stores a file strictly preserving original bytes according to Section 13:
   * /storage/YYYY/MM/DD/DOC-XXXXXX/original.ext
   * and saves metadata.json in the same folder
   */
  public saveOriginalFile(
    docId: string,
    originalFileName: string,
    fileBuffer: Buffer,
    documentMetadata: Partial<DocumentRecord>
  ): {
    storagePath: string;
    absoluteFilePath: string;
    storedFileName: string;
    sha256: string;
    sizeBytes: number;
    extension: string;
  } {
    const now = new Date();
    const year = String(now.getFullYear());
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');

    const extMatch = originalFileName.match(/\.([0-9a-z]+)$/i);
    const extension = extMatch ? extMatch[1].toLowerCase() : 'bin';

    const relativeFolder = path.join(year, month, day, docId);
    const absoluteFolder = path.join(this.baseDir, relativeFolder);

    if (!fs.existsSync(absoluteFolder)) {
      fs.mkdirSync(absoluteFolder, { recursive: true });
    }

    // Name stored: original.<ext> or keeping original name
    const storedFileName = `original.${extension}`;
    const absoluteFilePath = path.join(absoluteFolder, storedFileName);

    // Write original file without ANY compression, alteration or transcoding
    fs.writeFileSync(absoluteFilePath, fileBuffer);

    // Compute SHA-256
    const sha256 = this.computeSha256(fileBuffer);
    const sizeBytes = fileBuffer.length;

    // Also write metadata.json inside the folder for absolute isolation and recovery
    const metaPath = path.join(absoluteFolder, 'metadata.json');
    const fullMeta = {
      ...documentMetadata,
      id: docId,
      originalFileName,
      storedFileName,
      extension,
      sizeBytes,
      sha256,
      storagePath: relativeFolder,
      persistedAt: now.toISOString(),
    };
    fs.writeFileSync(metaPath, JSON.stringify(fullMeta, null, 2), 'utf-8');

    return {
      storagePath: relativeFolder,
      absoluteFilePath,
      storedFileName,
      sha256,
      sizeBytes,
      extension,
    };
  }

  /**
   * Retrieves the stored file buffer and path
   */
  public getStoredFile(storagePath: string, storedFileName: string): { buffer: Buffer; filePath: string } | null {
    const filePath = path.join(this.baseDir, storagePath, storedFileName);
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const buffer = fs.readFileSync(filePath);
    return { buffer, filePath };
  }
}

export const storage = new StorageService();
