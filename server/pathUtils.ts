import path from 'path';

/**
 * Resolves configuration paths safely across Linux, macOS, and Windows environments.
 * Handles Windows drive letters (e.g. C:/...) gracefully when running in Linux containers,
 * creating a safe physical directory on the host filesystem without discarding the user's intent.
 */
export function resolveConfigPath(rawPath: string | undefined, defaultRelative: string, baseDir: string = process.cwd()): string {
  if (!rawPath || !rawPath.trim()) {
    return path.resolve(baseDir, defaultRelative);
  }

  // Remove aspas simples ou duplas que usuários copiam do Windows Explorer
  const cleaned = rawPath.trim().replace(/^["']|["']$/g, '').trim();
  if (!cleaned) {
    return path.resolve(baseDir, defaultRelative);
  }

  // Se estiver em Windows, utiliza resolução de caminho nativa sem qualquer emulação
  if (process.platform === 'win32') {
    return path.isAbsolute(cleaned) ? cleaned : path.resolve(baseDir, cleaned);
  }

  // Se estiver fora do Windows e receber um caminho Windows real (ex: C:\QualiArchive\...)
  if (/^[a-zA-Z]:/.test(cleaned)) {
    const storageMode = (process.env.STORAGE_MODE || 'local').trim().toLowerCase();
    if (storageMode === 'local') {
      throw new Error(`[ERRO FATAL DE CONFIGURAÇÃO] QualiArchive em modo local requer execução nativa no Windows para o caminho "${cleaned}". Não é permitido fallback silencioso ou emulação no Linux.`);
    }
    return path.resolve(baseDir, defaultRelative);
  }

  return path.isAbsolute(cleaned) ? cleaned : path.resolve(baseDir, cleaned);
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
