import { LocalDatabaseAdapter } from './adapters/LocalDatabaseAdapter';
import { FirebaseDatabaseAdapter } from './adapters/FirebaseDatabaseAdapter';

const storageMode = (process.env.STORAGE_MODE || 'local').trim().toLowerCase();

let dbInstance: LocalDatabaseAdapter;

if (storageMode === 'firebase') {
  dbInstance = new FirebaseDatabaseAdapter();
} else {
  dbInstance = new LocalDatabaseAdapter();
}

export const db = dbInstance;
export type { DatabaseSchema } from './adapters/LocalDatabaseAdapter';
export { LocalDatabaseAdapter, FirebaseDatabaseAdapter };
