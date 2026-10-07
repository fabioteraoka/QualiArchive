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

// Padrão determinístico no Windows conforme especificação (PARTE 2)
export const DEFAULT_WINDOWS_ARCHIVE_PATH = 'C:\\QualiArchive\\arquivos';

export const CONFIG = {
  // Caminho configurado da raiz dos arquivos preservados (LOCAL_ARCHIVE_PATH)
  configuredArchiveRoot: process.env.LOCAL_ARCHIVE_PATH || DEFAULT_WINDOWS_ARCHIVE_PATH,

  // Caminho físico resolvido no sistema operacional atual
  get resolvedArchiveRoot(): string {
    const raw = process.env.LOCAL_ARCHIVE_PATH || DEFAULT_WINDOWS_ARCHIVE_PATH;
    return resolveConfigPath(raw, 'data/arquivos');
  },

  // Caminho do Banco SQLite
  get resolvedSqliteDbPath(): string {
    const raw = process.env.SQLITE_DATABASE_PATH || process.env.DATABASE_PATH;
    if (raw && !raw.endsWith('.json')) {
      return resolveConfigPath(raw, 'data/qualiarchive.db');
    }
    if (process.platform === 'win32') {
      return 'C:\\QualiArchive\\data\\qualiarchive.db';
    }
    return resolveConfigPath(undefined, 'data/qualiarchive.db');
  },

  // Caminho da Autenticação Baileys
  get resolvedBaileysAuthPath(): string {
    const raw = process.env.BAILEYS_AUTH_PATH;
    if (raw) {
      return resolveConfigPath(raw, 'data/baileys_auth');
    }
    if (process.platform === 'win32') {
      return 'C:\\QualiArchive\\data\\baileys_auth';
    }
    return resolveConfigPath(undefined, 'data/baileys_auth');
  },

  // Caminho de Exportações ZIP
  get resolvedExportsPath(): string {
    const raw = process.env.EXPORTS_PATH;
    if (raw) {
      return resolveConfigPath(raw, 'exports');
    }
    if (process.platform === 'win32') {
      return 'C:\\QualiArchive\\exports';
    }
    return resolveConfigPath(undefined, 'exports');
  },

  // Representações para log limpo de inicialização (PARTE 6)
  get displayStoragePath(): string {
    return process.env.LOCAL_ARCHIVE_PATH || DEFAULT_WINDOWS_ARCHIVE_PATH;
  },

  get displayDatabasePath(): string {
    if (process.env.SQLITE_DATABASE_PATH) return process.env.SQLITE_DATABASE_PATH;
    if (process.platform === 'win32') return 'C:\\QualiArchive\\data\\qualiarchive.db';
    return this.resolvedSqliteDbPath;
  },

  get displayBaileysAuthPath(): string {
    if (process.env.BAILEYS_AUTH_PATH) return process.env.BAILEYS_AUTH_PATH;
    if (process.platform === 'win32') return 'C:\\QualiArchive\\data\\baileys_auth';
    return this.resolvedBaileysAuthPath;
  },

  get displayExportsPath(): string {
    if (process.env.EXPORTS_PATH) return process.env.EXPORTS_PATH;
    if (process.platform === 'win32') return 'C:\\QualiArchive\\exports';
    return this.resolvedExportsPath;
  },
};

/**
 * Log claro e padronizado na inicialização (PARTE 6)
 */
export function printStartupPaths(): void {
  console.log(`[STORAGE] Arquivos físicos: ${CONFIG.displayStoragePath}`);
  console.log(`[DATABASE] SQLite: ${CONFIG.displayDatabasePath}`);
  console.log(`[BAILEYS] Auth: ${CONFIG.displayBaileysAuthPath}`);
  console.log(`[EXPORT] Exports: ${CONFIG.displayExportsPath}`);
}
