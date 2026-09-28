import { StorageAdapter, DatabaseAdapter } from './interfaces';
import { LocalStorageAdapter } from './LocalStorageAdapter';
import { SqliteDatabaseAdapter } from './SqliteDatabaseAdapter';

export interface StorageConfig {
  mode?: string;
  storagePath?: string;
  databasePath?: string;
}

let cachedStorageAdapter: StorageAdapter | null = null;
let cachedDatabaseAdapter: DatabaseAdapter | null = null;

export function resolveStorageMode(customMode?: string): 'local' | 'firebase' {
  const mode = (customMode || process.env.STORAGE_MODE || 'local').trim().toLowerCase();
  return mode === 'firebase' ? 'firebase' : 'local';
}

function getFirebaseStorageAdapterClass(): new () => StorageAdapter {
  // Carregamento lazy sob demanda: só executa quando STORAGE_MODE=firebase
  const mod = require('./FirebaseStorageAdapter');
  return mod.FirebaseStorageAdapter;
}

function getFirebaseDatabaseAdapterClass(): new () => DatabaseAdapter {
  // Carregamento lazy sob demanda: só executa quando STORAGE_MODE=firebase
  const mod = require('./FirebaseDatabaseAdapter');
  return mod.FirebaseDatabaseAdapter;
}

/**
 * Factory para StorageAdapter:
 * - Em STORAGE_MODE=local: instancia exclusivamente LocalStorageAdapter (sem importar nem instanciar Firebase).
 * - Em STORAGE_MODE=firebase: carrega e instancia FirebaseStorageAdapter de forma lazy.
 */
export function createStorageAdapter(config?: StorageConfig): StorageAdapter {
  if (cachedStorageAdapter) {
    return cachedStorageAdapter;
  }

  const mode = resolveStorageMode(config?.mode);
  if (mode === 'firebase') {
    const FirebaseStorageAdapterClass = getFirebaseStorageAdapterClass();
    cachedStorageAdapter = new FirebaseStorageAdapterClass();
  } else {
    cachedStorageAdapter = new LocalStorageAdapter();
  }

  return cachedStorageAdapter;
}

/**
 * Factory para DatabaseAdapter:
 * - Em STORAGE_MODE=local: instancia exclusivamente LocalDatabaseAdapter (sem importar nem instanciar Firebase).
 * - Em STORAGE_MODE=firebase: carrega e instancia FirebaseDatabaseAdapter de forma lazy.
 */
export function createDatabaseAdapter(config?: StorageConfig): DatabaseAdapter {
  if (cachedDatabaseAdapter) {
    return cachedDatabaseAdapter;
  }

  const mode = resolveStorageMode(config?.mode);
  if (mode === 'firebase') {
    const FirebaseDatabaseAdapterClass = getFirebaseDatabaseAdapterClass();
    cachedDatabaseAdapter = new FirebaseDatabaseAdapterClass();
  } else {
    cachedDatabaseAdapter = new SqliteDatabaseAdapter();
  }

  return cachedDatabaseAdapter;
}

export function resetAdapterInstances(): void {
  cachedStorageAdapter = null;
  cachedDatabaseAdapter = null;
}

