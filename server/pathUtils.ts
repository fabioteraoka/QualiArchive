import path from 'path';

/**
 * Resolves configuration paths safely across Linux, macOS, and Windows environments.
 * Handles Windows drive letters (e.g. C:/...) gracefully when running in Linux containers.
 */
export function resolveConfigPath(rawPath: string | undefined, defaultRelative: string): string {
  if (!rawPath || !rawPath.trim()) {
    return path.join(process.cwd(), defaultRelative);
  }

  const cleaned = rawPath.trim();

  // If running in a non-Windows environment and a Windows drive path is provided
  if (process.platform !== 'win32' && /^[a-zA-Z]:[\\/]/.test(cleaned)) {
    const match = cleaned.match(/[\\/](data|storage|exports|baileys_auth)[\\/].*$/i);
    if (match) {
      return path.join(process.cwd(), match[0].replace(/^[\\/]/, ''));
    }
    return path.join(process.cwd(), defaultRelative);
  }

  return path.isAbsolute(cleaned) ? cleaned : path.join(process.cwd(), cleaned);
}
