import { StorageAdapter } from './adapters/interfaces';
import { LocalStorageAdapter } from './adapters/LocalStorageAdapter';
import { FirebaseStorageAdapter } from './adapters/FirebaseStorageAdapter';

const storageMode = (process.env.STORAGE_MODE || 'local').trim().toLowerCase();

let storageInstance: StorageAdapter;

if (storageMode === 'firebase') {
  storageInstance = new FirebaseStorageAdapter();
} else {
  storageInstance = new LocalStorageAdapter();
}

export const storage = storageInstance;
export type { StorageAdapter, StorageSaveResult } from './adapters/interfaces';
export { LocalStorageAdapter, FirebaseStorageAdapter };
