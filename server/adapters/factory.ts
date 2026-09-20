import { StorageAdapter, DatabaseAdapter } from './interfaces';
import { LocalStorageAdapter } from './LocalStorageAdapter';
import { FirebaseStorageAdapter } from './FirebaseStorageAdapter';
import { LocalDatabaseAdapter } from './LocalDatabaseAdapter';
import { FirebaseDatabaseAdapter } from './FirebaseDatabaseAdapter';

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

/**
 * Factory para StorageAdapter:
 * - Em STORAGE_MODE=local: retorna instância única de LocalStorageAdapter (zero chamadas ou dependência de Firebase).
 * - Em STORAGE_MODE=firebase: retorna instância única de FirebaseStorageAdapter.
 */
export function createStorageAdapter(config?: StorageConfig): StorageAdapter {
  if (cachedStorageAdapter) {
    return cachedStorageAdapter;
  }

  const mode = resolveStorageMode(config?.mode);
  if (mode === 'firebase') {
    cachedStorageAdapter = new FirebaseStorageAdapter();
  } else {
    cachedStorageAdapter = new LocalStorageAdapter();
  }

  return cachedStorageAdapter;
}

/**
 * Factory para DatabaseAdapter:
 * - Em STORAGE_MODE=local: retorna instância única de LocalDatabaseAdapter (zero chamadas ou dependência de Firebase).
 * - Em STORAGE_MODE=firebase: retorna instância única de FirebaseDatabaseAdapter.
 */
export function createDatabaseAdapter(config?: StorageConfig): DatabaseAdapter {
  if (cachedDatabaseAdapter) {
    return cachedDatabaseAdapter;
  }

  const mode = resolveStorageMode(config?.mode);
  if (mode === 'firebase') {
    cachedDatabaseAdapter = new FirebaseDatabaseAdapter();
  } else {
    cachedDatabaseAdapter = new LocalDatabaseAdapter();
  }

  return cachedDatabaseAdapter;
}

export function resetAdapterInstances(): void {
  cachedStorageAdapter = null;
  cachedDatabaseAdapter = null;
}
