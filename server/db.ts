import { createDatabaseAdapter } from './adapters/factory';
import type { DatabaseAdapter } from './adapters/interfaces';

export const db: DatabaseAdapter = createDatabaseAdapter();
export type { DatabaseAdapter };
export type { DatabaseSchema } from './adapters/LocalDatabaseAdapter';
