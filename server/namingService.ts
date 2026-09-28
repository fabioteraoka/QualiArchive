import path from 'path';
import fs from 'fs';

export interface FriendlyNameOptions {
  originalFileName: string;
  receivedAt?: string | Date;
  documentType?: string;
  documentNumber?: string | null;
  mimeType?: string;
  targetDir?: string;
}

/**
 * Sanitiza strings para uso seguro em nomes de arquivo cross-platform (Linux/Windows).
 */
export function sanitizeFilePart(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // remove acentos
    .replace(/[^a-zA-Z0-9_-]/g, '_') // apenas alfanuméricos, underscore e hífen
    .replace(/_+/g, '_') // colapsa múltiplos underscores
    .replace(/^_+|_+$/g, ''); // remove underscores nas bordas
}

/**
 * Extrai e normaliza a extensão do arquivo a partir do nome original ou mimeType.
 */
export function resolveFileExtension(fileName: string, mimeType?: string): string {
  const match = fileName.match(/\.([a-zA-Z0-9]+)$/);
  if (match) {
    return match[1].toLowerCase();
  }

  if (mimeType) {
    const mime = mimeType.toLowerCase();
    if (mime.includes('pdf')) return 'pdf';
    if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
    if (mime.includes('png')) return 'png';
    if (mime.includes('sheet') || mime.includes('excel') || mime.includes('xlsx')) return 'xlsx';
    if (mime.includes('msword') || mime.includes('document') || mime.includes('docx')) return 'docx';
    if (mime.includes('mp4')) return 'mp4';
    if (mime.includes('ogg') || mime.includes('audio')) return 'ogg';
    if (mime.includes('csv')) return 'csv';
    if (mime.includes('json')) return 'json';
  }

  return 'bin';
}

/**
 * Verifica se um nome de arquivo é genérico / sem valor semântico.
 */
export function isGenericFileName(name: string): boolean {
  const base = name.replace(/\.[a-zA-Z0-9]+$/, '').trim().toLowerCase();
  if (!base) return true;

  const genericPatterns = [
    /^original$/,
    /^documento$/,
    /^document$/,
    /^arquivo$/,
    /^file$/,
    /^doc$/,
    /^untitled$/,
    /^sem_titulo$/,
    /^sem titulo$/,
    /^image$/,
    /^foto$/,
    /^photo$/,
    /^picture$/,
    /^video$/,
    /^audio$/,
    /^media$/,
    /^attachment$/,
    /^anexo$/,
    /^img[_-]?\d+/,
    /^vid[_-]?\d+/,
    /^aud[_-]?\d+/,
    /^ptt[_-]?\d+/,
    /^wa\d+/,
    /^doc[_-]?\d+/,
  ];

  return genericPatterns.some((pattern) => pattern.test(base));
}

/**
 * Gera nome amigável para preservação local conforme Seção 3:
 * Formato padrão: YYYY-MM-DD_HHMM_<identificacao>.<ext>
 *
 * Exemplos:
 * 2026-09-28_1032_NF_123456_ABC.pdf
 * 2026-09-28_1045_OS_45872.pdf
 * 2026-09-28_1032_documento.pdf
 *
 * A identificação NUNCA bloqueia a preservação. Se falhar, usa fallback seguro.
 * Se dois arquivos resultarem no mesmo nome na mesma pasta, acrescenta sufixo seguro (_2, _3).
 */
export function generateFriendlyFileName(options: FriendlyNameOptions): string {
  try {
    const { originalFileName, mimeType, targetDir } = options;

    // 1. Resolver Data/Hora (YYYY-MM-DD_HHMM)
    const date = options.receivedAt ? new Date(options.receivedAt) : new Date();
    const validDate = isNaN(date.getTime()) ? new Date() : date;

    const yyyy = String(validDate.getFullYear());
    const mm = String(validDate.getMonth() + 1).padStart(2, '0');
    const dd = String(validDate.getDate()).padStart(2, '0');
    const hh = String(validDate.getHours()).padStart(2, '0');
    const min = String(validDate.getMinutes()).padStart(2, '0');

    const timestampPrefix = `${yyyy}-${mm}-${dd}_${hh}${min}`;
    const extension = resolveFileExtension(originalFileName, mimeType);

    // 2. Identificação do Conteúdo (regras leves sem OCR pesado)
    let identifier = '';

    // Regra A: Número de documento explícito (ex: OS-45872 ou NF-123456)
    if (options.documentNumber) {
      const sanitizedNum = sanitizeFilePart(options.documentNumber);
      if (options.documentType === 'ORDEM_SERVICO') {
        identifier = `OS_${sanitizedNum}`;
      } else if (options.documentType === 'NOTA_FISCAL') {
        identifier = `NF_${sanitizedNum}`;
      } else {
        identifier = `${sanitizeFilePart(options.documentType || 'DOC')}_${sanitizedNum}`;
      }
    }

    // Regra B: Detecção de padrão no próprio nome do arquivo original
    if (!identifier && originalFileName) {
      const baseName = originalFileName.replace(/\.[a-zA-Z0-9]+$/, '');

      // Nota Fiscal / DANFE
      const nfMatch = baseName.match(/(?:NF|DANFE|NOTA[_\s-]?FISCAL)[_\s-]*([0-9A-Za-z_-]+)/i);
      if (nfMatch && nfMatch[1]) {
        identifier = `NF_${sanitizeFilePart(nfMatch[1])}`;
      }

      // Ordem de Serviço
      if (!identifier) {
        const osMatch = baseName.match(/(?:OS|ORDEM[_\s-]?DE[_\s-]?SERVI[CÇ]O)[_\s-]*([0-9A-Za-z_-]+)/i);
        if (osMatch && osMatch[1]) {
          identifier = `OS_${sanitizeFilePart(osMatch[1])}`;
        }
      }

      // Relatório / Boletim / Medição
      if (!identifier) {
        const reportMatch = baseName.match(/(?:MEDICAO|PLANILHA|BOLETIM|RELATORIO|LAUDO|PCP)[_\s-]*([0-9A-Za-z_-]*)/i);
        if (reportMatch && reportMatch[0]) {
          identifier = sanitizeFilePart(reportMatch[0]);
        }
      }

      // Se o nome original for descritivo e NÃO for genérico, aproveita o nome original sanitizado
      if (!identifier && !isGenericFileName(originalFileName)) {
        const sanitizedBase = sanitizeFilePart(baseName);
        if (sanitizedBase.length > 2) {
          identifier = sanitizedBase.substring(0, 50); // limita tamanho para segurança
        }
      }
    }

    // Regra C: Fallback baseado no tipo de arquivo
    if (!identifier) {
      if (extension === 'pdf') {
        identifier = 'documento';
      } else if (['jpg', 'jpeg', 'png', 'webp'].includes(extension)) {
        identifier = 'foto';
      } else if (['mp4', 'mkv', 'avi'].includes(extension)) {
        identifier = 'video';
      } else if (['ogg', 'mp3', 'wav', 'm4a'].includes(extension)) {
        identifier = 'audio';
      } else if (['xlsx', 'xls', 'csv'].includes(extension)) {
        identifier = 'planilha';
      } else {
        identifier = 'documento';
      }
    }

    let candidateName = `${timestampPrefix}_${identifier}.${extension}`;

    // 3. Prevenção de Sobrescrita (gerar sufixo seguro _2, _3 se já existir no disco)
    if (targetDir && fs.existsSync(targetDir)) {
      let counter = 2;
      let targetPath = path.join(targetDir, candidateName);

      while (fs.existsSync(targetPath)) {
        candidateName = `${timestampPrefix}_${identifier}_${counter}.${extension}`;
        targetPath = path.join(targetDir, candidateName);
        counter++;
      }
    }

    return candidateName;
  } catch (err) {
    console.warn('[NamingService] Erro ao gerar nome amigável, aplicando fallback seguro:', err);
    const date = new Date();
    const fallbackPrefix = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}_${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}`;
    const ext = resolveFileExtension(options.originalFileName, options.mimeType);
    return `${fallbackPrefix}_documento.${ext}`;
  }
}
