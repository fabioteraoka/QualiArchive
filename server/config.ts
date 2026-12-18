import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { resolveConfigPath } from './pathUtils';

/**
 * QUALIARCHIVE — RAIZ ÚNICA E ABSOLUTA DE DADOS
 *
 * QUALIARCHIVE_HOME define uma única raiz. Caminhos relativos nas variáveis
 * individuais são resolvidos a partir dela, nunca do diretório de trabalho:
 * iniciar de outra pasta não abre banco/sessão vazios.
 * Windows: C:\QualiArchive. POSIX: ~/.qualiarchive (no Render/servidor,
 * apontar QUALIARCHIVE_HOME para o disco persistente montado).
 */
export const DEFAULT_WINDOWS_HOME = 'C:\\QualiArchive';
export const DEFAULT_WINDOWS_ARCHIVE_PATH = 'C:\\QualiArchive\\arquivos';
export const DEFAULT_WINDOWS_DATABASE_PATH = 'C:\\QualiArchive\\data\\qualiarchive.db';
export const DEFAULT_WINDOWS_BAILEYS_AUTH_PATH = 'C:\\QualiArchive\\data\\baileys_auth';
export const DEFAULT_WINDOWS_EXPORTS_PATH = 'C:\\QualiArchive\\exports';

function defaultDataRoot(): string {
  return process.platform === 'win32' ? DEFAULT_WINDOWS_HOME : path.join(os.homedir(), '.qualiarchive');
}

export const CONFIG = {
  get storageMode(): string {
    return (process.env.STORAGE_MODE || 'local').trim().toLowerCase();
  },

  get resolvedDataRoot(): string {
    const raw = process.env.QUALIARCHIVE_HOME;
    // Relativo é resolvido a partir da home do usuário, não do cwd.
    return resolveConfigPath(raw, defaultDataRoot(), os.homedir());
  },
  get dataRoot(): string {
    return this.resolvedDataRoot;
  },

  get configuredArchiveRoot(): string {
    return this.resolvedArchivePath;
  },

  get resolvedArchivePath(): string {
    return resolveConfigPath(process.env.LOCAL_ARCHIVE_PATH, 'arquivos', this.resolvedDataRoot);
  },
  get resolvedArchiveRoot(): string {
    return this.resolvedArchivePath;
  },

  get resolvedDatabasePath(): string {
    let raw = process.env.DATABASE_PATH;
    if (raw && (raw.endsWith('.json') || raw.includes('qualiarchive_db.json'))) {
      raw = raw.replace(/qualiarchive_db\.json$/i, 'qualiarchive.db').replace(/\.json$/i, '.db');
    }
    return resolveConfigPath(raw, path.join('data', 'qualiarchive.db'), this.resolvedDataRoot);
  },
  get resolvedSqliteDbPath(): string {
    return this.resolvedDatabasePath;
  },

  get resolvedBaileysAuthPath(): string {
    return resolveConfigPath(process.env.BAILEYS_AUTH_PATH, path.join('data', 'baileys_auth'), this.resolvedDataRoot);
  },

  get resolvedExportsPath(): string {
    return resolveConfigPath(process.env.EXPORTS_PATH, 'exports', this.resolvedDataRoot);
  },

  get resolvedBackupsPath(): string {
    return resolveConfigPath(process.env.BACKUPS_PATH, 'backups', this.resolvedDataRoot);
  },

  get displayStoragePath(): string {
    return this.resolvedArchivePath;
  },
  get displayDatabasePath(): string {
    return this.resolvedDatabasePath;
  },
  get displayBaileysAuthPath(): string {
    return this.resolvedBaileysAuthPath;
  },
  get displayExportsPath(): string {
    return this.resolvedExportsPath;
  },

  // 5. Configuração da Fase 2: Análise Visual Aeronáutica (@google/genai)
  get enableVisualAnalysis(): boolean {
    return process.env.ENABLE_VISUAL_ANALYSIS === 'true';
  },

  get visualAnalysisModel(): string {
    return (process.env.GEMINI_VISION_MODEL || 'gemini-2.5-flash').trim();
  },

  get visualMaxSizeBytes(): number {
    const raw = process.env.VISUAL_MAX_SIZE_BYTES;
    if (raw && !isNaN(Number(raw))) {
      return Number(raw);
    }
    return 6 * 1024 * 1024; // 6 MB padrão defensivo
  },

  get visualTimeoutMs(): number {
    const raw = process.env.VISUAL_TIMEOUT_MS;
    if (raw && !isNaN(Number(raw))) {
      return Number(raw);
    }
    return 8000; // 8 segundos de timeout estrito
  },

  get hasGeminiApiKey(): boolean {
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  },
};

/**
 * Log claro e padronizado na inicialização (Seção 34)
 */
export function validateWritableDataPaths(): string[] {
  const dirs = [
    CONFIG.resolvedDataRoot,
    CONFIG.resolvedArchivePath,
    path.dirname(CONFIG.resolvedDatabasePath),
    CONFIG.resolvedBaileysAuthPath,
    CONFIG.resolvedExportsPath,
    CONFIG.resolvedBackupsPath,
  ];
  const unique = [...new Set(dirs)];
  for (const dir of unique) {
    const probe = path.join(dir, `.qualiarchive-write-probe-${process.pid}-${crypto.randomUUID()}`);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const fd = fs.openSync(probe, 'wx');
      try {
        fs.writeSync(fd, 'ok');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.unlinkSync(probe);
    } catch (err: any) {
      try { fs.unlinkSync(probe); } catch (_) {}
      throw new Error(
        `[ERRO FATAL DE CONFIGURAÇÃO] Caminho de dados não gravável: ${dir} (${err?.code || err?.message || err}). ` +
        `Defina QUALIARCHIVE_HOME para uma raiz absoluta e gravável (no Render, o disco persistente montado) e reinicie.`
      );
    }
  }
  return unique;
}

export function printStartupPaths(): void {
  validateWritableDataPaths();
  console.log('------------------------------------------------------------');
  console.log('QualiArchive iniciado');
  console.log(`Platform: ${process.platform}`);
  console.log(`Node: ${process.version}`);
  console.log(`Data root (QUALIARCHIVE_HOME): ${CONFIG.resolvedDataRoot}`);
  console.log(`Archive: ${CONFIG.displayStoragePath}`);
  console.log(`Database: ${CONFIG.displayDatabasePath}`);
  console.log(`Baileys Auth: ${CONFIG.displayBaileysAuthPath}`);
  console.log(`Exports: ${CONFIG.displayExportsPath}`);
  console.log(`Backups: ${CONFIG.resolvedBackupsPath}`);
  console.log(`Storage Mode: ${CONFIG.storageMode}`);
  console.log('------------------------------------------------------------');
}
