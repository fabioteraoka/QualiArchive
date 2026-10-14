import path from 'path';
import fs from 'fs';
import { resolveConfigPath } from './pathUtils';

/**
 * ==============================================================================
 * QUALIARCHIVE — CONFIGURAÇÃO CENTRALIZADA DE DIRETÓRIOS E ARMAZENAMENTO FÍSICO
 * ==============================================================================
 *
 * Estrutura determinística do sistema:
 * C:\QualiArchive\ (ou raiz física configurada)
 * │
 * ├── arquivos\            <- LOCAL_ARCHIVE_PATH (Arquivos físicos preservados)
 * │   └── <NOME_DO_GRUPO>\
 * │       └── YYYY\
 * │           └── MM\
 * │               └── DD\
 * │                   └── arquivo.ext
 * │
 * ├── data\                <- Banco de dados SQLite e sessão do Baileys
 * │   ├── qualiarchive.db
 * │   └── baileys_auth\
 * │
 * └── exports\             <- Pacotes ZIP gerados
 */

// Padrões determinísticos no Windows conforme especificação oficial
export const DEFAULT_WINDOWS_ARCHIVE_PATH = 'C:\\QualiArchive\\arquivos';
export const DEFAULT_WINDOWS_DATABASE_PATH = 'C:\\QualiArchive\\data\\qualiarchive.db';
export const DEFAULT_WINDOWS_BAILEYS_AUTH_PATH = 'C:\\QualiArchive\\data\\baileys_auth';
export const DEFAULT_WINDOWS_EXPORTS_PATH = 'C:\\QualiArchive\\exports';

// Se estiver rodando em Linux/POSIX e variáveis de ambiente contiverem caminhos Windows absolutos (ex: C:/...),
// remove-as para permitir a inicialização correta dos diretórios locais no ambiente Linux.
if (process.platform !== 'win32') {
  for (const envKey of ['BAILEYS_AUTH_PATH', 'LOCAL_ARCHIVE_PATH', 'DATABASE_PATH', 'EXPORTS_PATH', 'STORAGE_PATH']) {
    const val = process.env[envKey];
    if (val && /^[a-zA-Z]:/.test(val.trim().replace(/^["']|["']$/g, ''))) {
      delete process.env[envKey];
    }
  }
}

export const CONFIG = {
  // Modo de armazenamento (oficial: local)
  get storageMode(): string {
    return (process.env.STORAGE_MODE || 'local').trim().toLowerCase();
  },

  // Caminho configurado da raiz dos arquivos preservados (LOCAL_ARCHIVE_PATH)
  configuredArchiveRoot: process.env.LOCAL_ARCHIVE_PATH || DEFAULT_WINDOWS_ARCHIVE_PATH,

  // 1. Caminho físico dos arquivos preservados
  get resolvedArchivePath(): string {
    const raw = process.env.LOCAL_ARCHIVE_PATH || (process.platform === 'win32' ? DEFAULT_WINDOWS_ARCHIVE_PATH : undefined);
    return resolveConfigPath(raw, 'data/arquivos');
  },
  get resolvedArchiveRoot(): string {
    return this.resolvedArchivePath;
  },

  // 2. Caminho físico do Banco de Dados SQLite (Fonte ÚNICA: DATABASE_PATH)
  get resolvedDatabasePath(): string {
    let raw = process.env.DATABASE_PATH || (process.platform === 'win32' ? DEFAULT_WINDOWS_DATABASE_PATH : undefined);
    if (raw && (raw.endsWith('.json') || raw.includes('qualiarchive_db.json'))) {
      raw = raw.replace(/qualiarchive_db\.json$/i, 'qualiarchive.db').replace(/\.json$/i, '.db');
    }
    return resolveConfigPath(raw, 'data/qualiarchive.db');
  },
  get resolvedSqliteDbPath(): string {
    return this.resolvedDatabasePath;
  },

  // 3. Caminho da Autenticação Baileys (Fonte ÚNICA: BAILEYS_AUTH_PATH)
  get resolvedBaileysAuthPath(): string {
    const raw = process.env.BAILEYS_AUTH_PATH || (process.platform === 'win32' ? DEFAULT_WINDOWS_BAILEYS_AUTH_PATH : undefined);
    return resolveConfigPath(raw, 'data/baileys_auth');
  },

  // 4. Caminho de Exportações ZIP (Fonte ÚNICA: EXPORTS_PATH)
  get resolvedExportsPath(): string {
    const raw = process.env.EXPORTS_PATH || (process.platform === 'win32' ? DEFAULT_WINDOWS_EXPORTS_PATH : undefined);
    return resolveConfigPath(raw, 'exports');
  },

  // Representações para log limpo de inicialização
  get displayStoragePath(): string {
    if (process.platform === 'win32') return process.env.LOCAL_ARCHIVE_PATH || DEFAULT_WINDOWS_ARCHIVE_PATH;
    return this.resolvedArchivePath;
  },

  get displayDatabasePath(): string {
    if (process.platform === 'win32') return process.env.DATABASE_PATH || DEFAULT_WINDOWS_DATABASE_PATH;
    return this.resolvedDatabasePath;
  },

  get displayBaileysAuthPath(): string {
    if (process.platform === 'win32') return process.env.BAILEYS_AUTH_PATH || DEFAULT_WINDOWS_BAILEYS_AUTH_PATH;
    return this.resolvedBaileysAuthPath;
  },

  get displayExportsPath(): string {
    if (process.platform === 'win32') return process.env.EXPORTS_PATH || DEFAULT_WINDOWS_EXPORTS_PATH;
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
export function printStartupPaths(): void {
  console.log('------------------------------------------------------------');
  console.log('QualiArchive iniciado');
  console.log(`Platform: ${process.platform}`);
  console.log(`Node: ${process.version}`);
  console.log(`Archive: ${CONFIG.displayStoragePath}`);
  console.log(`Database: ${CONFIG.displayDatabasePath}`);
  console.log(`Baileys Auth: ${CONFIG.displayBaileysAuthPath}`);
  console.log(`Exports: ${CONFIG.displayExportsPath}`);
  console.log(`Storage Mode: ${CONFIG.storageMode}`);
  console.log('------------------------------------------------------------');
}
