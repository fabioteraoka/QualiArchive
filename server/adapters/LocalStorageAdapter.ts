import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DocumentRecord } from '../../src/types';
import { StorageAdapter, StorageSaveResult } from './interfaces';
import { resolveConfigPath, sanitizeFolderName } from '../pathUtils';
import { generateFriendlyFileName, resolveFileExtension } from '../namingService';

import { CONFIG, DEFAULT_WINDOWS_ARCHIVE_PATH } from '../config';

function resolveLocalStoragePath(): string {
  return CONFIG.resolvedArchivePath;
}

// Estrutura padrão determinística: C:\QualiArchive\arquivos (definida por LOCAL_ARCHIVE_PATH / CONFIG)
const BASE_STORAGE_PATH = resolveLocalStoragePath();

export class LocalStorageAdapter implements StorageAdapter {
  public readonly mode = 'local' as const;
  private baseDir: string;
  private configuredPath: string = CONFIG.resolvedArchivePath;

  constructor(baseDir?: string) {
    this.baseDir = baseDir || CONFIG.resolvedArchivePath;
    if (!fs.existsSync(this.baseDir)) {
      try {
        fs.mkdirSync(this.baseDir, { recursive: true });
      } catch (err) {
        console.warn('[LocalStorage] Falha ao criar diretório base:', err);
      }
    }
  }

  public getBaseDir(): string {
    return this.baseDir;
  }

  public getConfiguredPath(): string {
    return this.configuredPath || CONFIG.resolvedArchivePath;
  }

  public setBaseDir(newBaseDir: string): string {
    const clean = (newBaseDir || '').trim().replace(/^["']|["']$/g, '').trim();
    this.configuredPath = clean || CONFIG.resolvedArchivePath;
    try {
      const resolved = resolveConfigPath(this.configuredPath, 'data/arquivos');
      if (!fs.existsSync(resolved)) {
        fs.mkdirSync(resolved, { recursive: true });
      }
      this.baseDir = resolved;
    } catch (mkdirErr) {
      console.warn('[LocalStorage] Aviso ao criar pasta física:', mkdirErr);
      const safeFallback = path.join(process.cwd(), 'data', 'arquivos');
      if (!fs.existsSync(safeFallback)) {
        fs.mkdirSync(safeFallback, { recursive: true });
      }
      this.baseDir = safeFallback;
    }
    return this.configuredPath;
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
      // Não crítico
    }
    return undefined;
  }

  /**
   * Constrói caminho relativo conforme Seção 2:
   * <groupId>/YYYY/MM/DD/<friendlyFileName>
   */
  public getStoragePath(
    date: Date,
    groupId: string,
    _docId: string,
    _extension: string,
    friendlyFileName?: string,
    groupName?: string
  ): string {
    const year = String(date.getFullYear());
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const groupFolderName = sanitizeFolderName(groupName || groupId);
    const fileName = friendlyFileName || `documento.${_extension}`;
    return path.join(groupFolderName, year, month, day, fileName).replace(/\\/g, '/');
  }

  public async saveOriginalFile(
    docId: string,
    originalFileName: string,
    fileBuffer: Buffer,
    documentMetadata: Partial<DocumentRecord> = {}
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
    documentMetadata: Partial<DocumentRecord> = {}
  ): Promise<StorageSaveResult> {
    const now = documentMetadata.receivedAt ? new Date(documentMetadata.receivedAt) : new Date();
    const validDate = isNaN(now.getTime()) ? new Date() : now;
    const docId = documentMetadata.id || `DOC-${Date.now()}`;

    // 1. Calcular SHA-256 criptográfico imediatamente
    const sha256 = this.computeSha256(fileBuffer);
    const sizeBytes = fileBuffer.length;
    const extension = resolveFileExtension(originalFileName, documentMetadata.mimeType);

    // 2. Resolver diretório físico de destino: <baseDir>/<NomeAmigavelGrupo>/YYYY/MM/DD/
    const year = String(validDate.getFullYear());
    const month = String(validDate.getMonth() + 1).padStart(2, '0');
    const day = String(validDate.getDate()).padStart(2, '0');
    const groupFolderName = sanitizeFolderName(documentMetadata.groupName || groupId);

    const targetDir = path.join(this.baseDir, groupFolderName, year, month, day);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    // 3. Gerar Nome Amigável (Seção 3)
    const storedFileName = generateFriendlyFileName({
      originalFileName,
      receivedAt: validDate,
      documentType: documentMetadata.documentType,
      documentNumber: documentMetadata.documentNumber,
      mimeType: documentMetadata.mimeType,
      targetDir,
    });

    const absoluteFilePath = path.join(targetDir, storedFileName);
    const storagePath = path.join(groupFolderName, year, month, day, storedFileName).replace(/\\/g, '/');

    // 4. Salvar binário original com preservação estrita (bytes 100% originais)
    fs.writeFileSync(absoluteFilePath, fileBuffer);

    // 5. Salvar metadados locais (.meta.json) de forma não-bloqueante
    try {
      const metaPath = `${absoluteFilePath}.meta.json`;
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
        physicalPath: absoluteFilePath,
        persistedAt: new Date().toISOString(),
      };
      fs.writeFileSync(metaPath, JSON.stringify(fullMeta, null, 2), 'utf-8');
    } catch (metaErr) {
      console.warn('[LocalStorage] Aviso ao gravar arquivo auxiliar de metadados:', metaErr);
    }

    return {
      storagePath,
      absoluteFilePath,
      physicalPath: absoluteFilePath,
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
    localDocId?: string,
    physicalPath?: string
  ): Promise<{ buffer: Buffer; filePath?: string } | null> {
    // 0. Se physicalPath direto for fornecido e existir no disco
    if (physicalPath && fs.existsSync(physicalPath)) {
      try {
        const stat = fs.statSync(physicalPath);
        if (stat.isFile()) {
          return { buffer: fs.readFileSync(physicalPath), filePath: physicalPath };
        }
      } catch (_) {}
    }

    // 1. Verificar caminho direto em baseDir (data/arquivos)
    const candidates = [
      path.isAbsolute(storagePath) ? storagePath : path.join(this.baseDir, storagePath),
      path.join(this.baseDir, storedFileName),
      path.join(process.cwd(), 'data', 'arquivos', storagePath),
      path.join(process.cwd(), 'data', 'arquivos', storedFileName),
      // Legado em storage/
      path.join(process.cwd(), 'storage', storagePath),
      path.join(process.cwd(), storagePath),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate);
        if (stat.isFile()) {
          return { buffer: fs.readFileSync(candidate), filePath: candidate };
        }
        if (stat.isDirectory()) {
          const directFile = path.join(candidate, storedFileName);
          if (fs.existsSync(directFile) && fs.statSync(directFile).isFile()) {
            return { buffer: fs.readFileSync(directFile), filePath: directFile };
          }
          const files = fs.readdirSync(candidate);
          const anyMatch = files.find((f) => !f.endsWith('.meta.json') && !f.endsWith('.json'));
          if (anyMatch) {
            const anyPath = path.join(candidate, anyMatch);
            if (fs.statSync(anyPath).isFile()) {
              return { buffer: fs.readFileSync(anyPath), filePath: anyPath };
            }
          }
        }
      }
    }

    // 2. Busca recursiva por docId ou storedFileName
    const searchDirs = [
      this.baseDir,
      path.join(process.cwd(), 'data'),
      path.join(process.cwd(), 'storage'),
    ];
    for (const sDir of searchDirs) {
      if (!fs.existsSync(sDir)) continue;

      const findRecursive = (dir: string): string | null => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (localDocId && entry.name === localDocId) {
              const fileInDir = path.join(full, storedFileName);
              if (fs.existsSync(fileInDir) && fs.statSync(fileInDir).isFile()) return fileInDir;
            }
            const found = findRecursive(full);
            if (found) return found;
          } else if (entry.isFile() && entry.name === storedFileName) {
            return full;
          }
        }
        return null;
      };

      const foundPath = findRecursive(sDir);
      if (foundPath) {
        return { buffer: fs.readFileSync(foundPath), filePath: foundPath };
      }
    }

    return null;
  }

  public async deletePhysicalFile(
    storagePath: string
  ): Promise<{ success: boolean; cloudDeleted: boolean; localDeleted: boolean }> {
    const filePath = path.isAbsolute(storagePath) ? storagePath : path.join(this.baseDir, storagePath);
    let localDeleted = false;

    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        localDeleted = true;
        const metaPath = `${filePath}.meta.json`;
        if (fs.existsSync(metaPath)) {
          fs.unlinkSync(metaPath);
        }
      } catch (err) {
        console.error('[LocalStorage] Erro ao deletar arquivo físico:', err);
      }
    }

    return {
      success: localDeleted,
      cloudDeleted: false,
      localDeleted,
    };
  }
}
