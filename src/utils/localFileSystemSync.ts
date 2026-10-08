/**
 * Utility for Direct Physical Disk Storage via HTML5 File System Access API
 * Allows browser to create folders and save WhatsApp files directly into the user's hard drive (e.g. C:\QualiArchive\Arquivos).
 */

export interface SyncProgressUpdate {
  current: number;
  total: number;
  currentFileName: string;
  status: 'running' | 'completed' | 'error';
  errorMessage?: string;
}

export function isInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

let activeDirectoryHandle: any = null;

export function getActiveDirectoryHandle(): any {
  return activeDirectoryHandle;
}

export function setActiveDirectoryHandle(handle: any): void {
  activeDirectoryHandle = handle;
}

export async function promptUserForDirectory(): Promise<any> {
  if (isInIframe()) {
    throw new Error('CROSS_ORIGIN_IFRAME');
  }

  if (!isFileSystemAccessSupported()) {
    throw new Error('NOT_SUPPORTED');
  }

  try {
    // @ts-ignore
    const handle = await window.showDirectoryPicker({
      mode: 'readwrite',
      startIn: 'documents',
    });

    activeDirectoryHandle = handle;
    return handle;
  } catch (err: any) {
    if (err?.name === 'SecurityError' || String(err?.message || '').toLowerCase().includes('cross origin')) {
      throw new Error('CROSS_ORIGIN_IFRAME');
    }
    throw err;
  }
}

export async function writeBlobToDirectory(
  rootDirHandle: any,
  relativePath: string,
  blob: Blob
): Promise<void> {
  if (!rootDirHandle) {
    throw new Error('Nenhuma pasta selecionada no HD.');
  }

  // Normaliza o caminho relativo (ex: "Mecânicos - CNF IMPACTO/2026/09/20/foto.jpg")
  const sanitizedPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = sanitizedPath.split('/');
  const fileName = segments.pop();

  if (!fileName) return;

  let currentHandle = rootDirHandle;

  // Cria recursivamente as subpastas no HD físico
  for (const folderName of segments) {
    if (!folderName.trim()) continue;
    currentHandle = await currentHandle.getDirectoryHandle(folderName.trim(), { create: true });
  }

  // Cria o arquivo físico na subpasta e grava os bytes originais
  const fileHandle = await currentHandle.getFileHandle(fileName.trim(), { create: true });
  const writableStream = await fileHandle.createWritable();
  await writableStream.write(blob);
  await writableStream.close();
}

export async function syncAllStoredFilesToDisk(
  dirHandle: any,
  onProgress?: (update: SyncProgressUpdate) => void
): Promise<{ success: boolean; totalWritten: number; errorsCount: number }> {
  try {
    const res = await fetch('/api/storage/explore');
    if (!res.ok) {
      throw new Error('Falha ao listar arquivos do armazenamento.');
    }

    const data = await res.json();
    const files: Array<{ relativePath: string; name: string }> = data.files || [];

    if (files.length === 0) {
      if (onProgress) {
        onProgress({
          current: 0,
          total: 0,
          currentFileName: '',
          status: 'completed',
        });
      }
      return { success: true, totalWritten: 0, errorsCount: 0 };
    }

    let written = 0;
    let errors = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (onProgress) {
        onProgress({
          current: i + 1,
          total: files.length,
          currentFileName: file.name,
          status: 'running',
        });
      }

      try {
        const fileRes = await fetch(`/api/storage/file?path=${encodeURIComponent(file.relativePath)}`);
        if (!fileRes.ok) {
          errors++;
          continue;
        }

        const blob = await fileRes.blob();
        await writeBlobToDirectory(dirHandle, file.relativePath, blob);
        written++;
      } catch (fileErr) {
        console.warn(`[SyncDisk] Erro ao gravar arquivo '${file.relativePath}' no HD:`, fileErr);
        errors++;
      }
    }

    if (onProgress) {
      onProgress({
        current: files.length,
        total: files.length,
        currentFileName: 'Concluído',
        status: 'completed',
      });
    }

    return { success: true, totalWritten: written, errorsCount: errors };
  } catch (err: any) {
    if (onProgress) {
      onProgress({
        current: 0,
        total: 0,
        currentFileName: '',
        status: 'error',
        errorMessage: err?.message || 'Falha na gravação no HD',
      });
    }
    throw err;
  }
}
