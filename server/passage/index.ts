import path from 'path';
import { CONFIG } from '../config';
import { DriveFileStore } from './driveFileStore';
import { NeonStateStore } from './neonStateStore';
import { PassageService } from './passageService';
import { passageMissingEnv } from './runtime';

export * from './types';
export * from './passageService';
export * from './serviceReportParser';
export * from './serviceReportPackage';
export { NeonStateStore } from './neonStateStore';
export { DriveFileStore } from './driveFileStore';
export * from './runtime';

/**
 * Fluxo de passagem só liga com PASSAGE_MODE=on e as credenciais presentes.
 * Sem isso, devolve null e o comportamento atual (local) não muda.
 *
 * Variáveis (só no Render, nunca no Git):
 * - PASSAGE_MODE=on
 * - DATABASE_URL=postgresql://... (Neon gratuito)
 * - GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET / GOOGLE_DRIVE_REFRESH_TOKEN
 * - GOOGLE_DRIVE_ROOT_FOLDER=QualiArchive (opcional)
 * - QUALIARCHIVE_SESSION_KEY=<base64 de 32 bytes>
 */
export function createPassageServiceFromEnv(): PassageService | null {
  if ((process.env.PASSAGE_MODE || '').trim().toLowerCase() !== 'on') {
    return null;
  }
  const missing = passageMissingEnv();
  if (missing.length > 0) {
    throw new Error(`PASSAGE_MODE=on mas faltam variáveis: ${missing.join(', ')}.`);
  }
  const state = NeonStateStore.fromEnv();
  const files = DriveFileStore.fromEnv();
  const tempDir = path.join(CONFIG.resolvedDataRoot, 'passage-temp');
  return new PassageService(state, files, tempDir);
}

export function passageSessionKeyFromEnv(): string | undefined {
  return process.env.QUALIARCHIVE_SESSION_KEY;
}
