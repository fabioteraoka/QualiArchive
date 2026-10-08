import path from 'path';

/**
 * Resolves configuration paths safely across Linux, macOS, and Windows environments.
 * Handles Windows drive letters (e.g. C:/...) gracefully when running in Linux containers,
 * creating a safe physical directory on the host filesystem without discarding the user's intent.
 */
export function resolveConfigPath(rawPath: string | undefined, defaultRelative: string): string {
  if (!rawPath || !rawPath.trim()) {
    return path.join(process.cwd(), defaultRelative);
  }

  // Remove aspas simples ou duplas que usuários copiam do Windows Explorer
  const cleaned = rawPath.trim().replace(/^["']|["']$/g, '').trim();
  if (!cleaned) {
    return path.join(process.cwd(), defaultRelative);
  }

  // Se estiver em Windows, utiliza resolução de caminho nativa sem qualquer emulação
  if (process.platform === 'win32') {
    return path.isAbsolute(cleaned) ? cleaned : path.resolve(process.cwd(), cleaned);
  }

  // Se estiver fora do Windows e receber um caminho Windows real (ex: C:\QualiArchive\...)
  if (/^[a-zA-Z]:/.test(cleaned)) {
    const storageMode = (process.env.STORAGE_MODE || 'local').trim().toLowerCase();
    if (storageMode === 'local' && process.env.NODE_ENV === 'production') {
      throw new Error('QualiArchive em modo local requer execução do backend no Windows.');
    }
    console.warn('[AVISO] QualiArchive em modo local requer execução do backend no Windows. Utilizando isolamento em modo dev/fallback.');
    const driveLetter = cleaned[0].toUpperCase();
    const subPath = cleaned.substring(2).replace(/\\/g, '/').replace(/^\/+/, '');
    return path.join(process.cwd(), 'data', 'dev_storage', driveLetter, subPath);
  }

  return path.isAbsolute(cleaned) ? cleaned : path.resolve(process.cwd(), cleaned);
}

/**
 * Sanitizes names for safe directory and file creation on all operating systems (Windows, Linux, macOS).
 * Removes invalid filesystem characters: \ / : * ? " < > |
 */
export function sanitizeFolderName(name: string, fallback = 'GERAL'): string {
  if (!name || !name.trim()) return fallback;
  const sanitized = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s*_\s*/g, '_')
    .replace(/_+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return sanitized || fallback;
}
