import { createStorageAdapter } from './adapters/factory';
import type { StorageAdapter, StorageSaveResult } from './adapters/interfaces';

export const storage: StorageAdapter = createStorageAdapter();
export type { StorageAdapter, StorageSaveResult };
