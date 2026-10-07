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

  // If running in Windows, use native path resolution
  if (process.platform === 'win32') {
    return path.isAbsolute(cleaned) ? cleaned : path.resolve(process.cwd(), cleaned);
  }

  // If running in a non-Windows environment and a Windows drive path is provided (e.g. C:\Arquivos ou C:/Arquivos ou C:Arquivos)
  if (/^[a-zA-Z]:/.test(cleaned)) {
    const driveLetter = cleaned[0].toUpperCase();
    const subPath = cleaned.substring(2).replace(/\\/g, '/').replace(/^\/+/, '');
    // Map to a valid physical directory under data/storage_windows/<drive>/...
    return path.join(process.cwd(), 'data', 'storage_windows', driveLetter, subPath);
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
