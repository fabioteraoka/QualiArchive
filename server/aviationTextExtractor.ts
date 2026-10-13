import zlib from 'node:zlib';
import AdmZip from 'adm-zip';

export interface TextExtractionResult {
  text: string;
  sourceType: 'PDF' | 'PLAIN_TEXT' | 'OFFICE' | 'IMAGE' | 'BINARY_OTHER';
  hasExtractableText: boolean;
  charCount: number;
  snippet: string;
}

const MAX_BYTES_TO_ANALYZE = 5 * 1024 * 1024; // 5 MB de limite estrito

/**
 * Decodifica sequências de escape em strings literais de PDF (ex: \(, \), \\, \n, \r, octal \123)
 */
function decodePdfLiteralString(str: string): string {
  return str
    .replace(/\\([0-7]{1,3})/g, (_, oct) => {
      try {
        return String.fromCharCode(parseInt(oct, 8));
      } catch {
        return '';
      }
    })
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\b/g, '\b')
    .replace(/\\f/g, '\f')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

/**
 * Extrai texto a partir do conteúdo de um stream PDF (descomprimido ou puro)
 */
function extractTextFromPdfStream(streamContent: string): string {
  const textPieces: string[] = [];

  // 1. Procurar operadores de texto Tj: (texto) Tj ou (texto) ' ou (texto) "
  const tjRegex = /\(([^)]*)\)\s*(?:Tj|'|")/g;
  let match: RegExpExecArray | null;
  while ((match = tjRegex.exec(streamContent)) !== null) {
    const decoded = decodePdfLiteralString(match[1]);
    if (decoded.trim()) {
      textPieces.push(decoded);
    }
  }

  // 2. Procurar operadores de array de texto TJ: [(t) 10 (e) 20 (xt)] TJ
  const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((match = tjArrayRegex.exec(streamContent)) !== null) {
    const arrayBody = match[1];
    const subStrRegex = /\(([^)]*)\)/g;
    let subMatch: RegExpExecArray | null;
    const wordParts: string[] = [];
    while ((subMatch = subStrRegex.exec(arrayBody)) !== null) {
      wordParts.push(decodePdfLiteralString(subMatch[1]));
    }
    const combined = wordParts.join('');
    if (combined.trim()) {
      textPieces.push(combined);
    }
  }

  // 3. Fallback: procurar strings literais dentro de blocos BT ... ET
  const btEtRegex = /BT\s*([\s\S]*?)\s*ET/g;
  while ((match = btEtRegex.exec(streamContent)) !== null) {
    const block = match[1];
    const strInBt = /\(([^)]*)\)/g;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = strInBt.exec(block)) !== null) {
      const d = decodePdfLiteralString(sMatch[1]);
      if (d.trim() && !textPieces.includes(d)) {
        textPieces.push(d);
      }
    }
  }

  return textPieces.join(' ');
}

/**
 * Extrai texto de buffer de PDF com descompressão FlateDecode segura
 */
function extractFromPdfBuffer(buffer: Buffer): string {
  const collectedText: string[] = [];

  // Procura por metadados no trailer/info
  const rawString = buffer.toString('latin1', 0, Math.min(buffer.length, 100000));
  const infoMatches = rawString.match(/\/(?:Title|Subject|Author|Keywords)\s*\(([^)]+)\)/g);
  if (infoMatches) {
    for (const m of infoMatches) {
      const clean = m.replace(/^\/[A-Za-z]+\s*\(/, '').replace(/\)$/, '');
      collectedText.push(decodePdfLiteralString(clean));
    }
  }

  // Procura todos os streams no PDF
  // stream\r?\n ... \r?\nendstream
  const streamMarker = Buffer.from('stream');
  const endStreamMarker = Buffer.from('endstream');

  let pos = 0;
  while (pos < buffer.length) {
    const streamStart = buffer.indexOf(streamMarker, pos);
    if (streamStart === -1) break;

    // Procura o início dos bytes após 'stream\r\n' ou 'stream\n'
    let dataStart = streamStart + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (buffer[dataStart] === 0x0a) {
      dataStart += 1;
    }

    const streamEnd = buffer.indexOf(endStreamMarker, dataStart);
    if (streamEnd === -1) break;

    const streamSlice = buffer.subarray(dataStart, streamEnd);

    // Verificar se o cabeçalho antes do stream possui /FlateDecode
    const headerStart = Math.max(0, streamStart - 600);
    const headerString = buffer.toString('latin1', headerStart, streamStart);
    const isFlate = /\/Filter\s*(?:\[?\s*\/FlateDecode\s*\]?)/i.test(headerString);

    if (isFlate) {
      try {
        const decompressed = zlib.inflateSync(streamSlice);
        const text = extractTextFromPdfStream(decompressed.toString('latin1'));
        if (text.trim()) {
          collectedText.push(text.trim());
        }
      } catch {
        // Tentar uncompressed fallback ou deflate com raw header
        try {
          const rawDecompressed = zlib.inflateRawSync(streamSlice);
          const text = extractTextFromPdfStream(rawDecompressed.toString('latin1'));
          if (text.trim()) {
            collectedText.push(text.trim());
          }
        } catch {
          // Stream corrompido ou imagem compactada - ignorar silenciosamente
        }
      }
    } else {
      // Stream não compactado
      const text = extractTextFromPdfStream(streamSlice.toString('latin1'));
      if (text.trim()) {
        collectedText.push(text.trim());
      }
    }

    pos = streamEnd + 8;
  }

  // Se nenhum stream gerou texto estruturado, tenta extrair sequências legíveis literais
  if (collectedText.length === 0) {
    const asciiRuns: string[] = [];
    const asciiRegex = /[A-Za-z0-9\s.,;:/\-_()#%]{4,}/g;
    let asciiMatch: RegExpExecArray | null;
    const textSample = buffer.toString('utf-8', 0, Math.min(buffer.length, 500000));
    while ((asciiMatch = asciiRegex.exec(textSample)) !== null) {
      const piece = asciiMatch[0].trim();
      if (piece.length > 5 && /[A-Za-z]/.test(piece)) {
        asciiRuns.push(piece);
      }
    }
    return asciiRuns.slice(0, 100).join(' ');
  }

  return collectedText.join('\n');
}

/**
 * Extrai texto de pacotes zip / Office (.docx, .xlsx) usando AdmZip existente
 */
function extractFromOfficeBuffer(buffer: Buffer): string {
  try {
    const zip = new AdmZip(buffer);
    const zipEntries = zip.getEntries();
    const texts: string[] = [];

    for (const entry of zipEntries) {
      // Word (.docx): word/document.xml
      // Excel (.xlsx): xl/sharedStrings.xml
      if (
        entry.entryName === 'word/document.xml' ||
        entry.entryName === 'xl/sharedStrings.xml'
      ) {
        const xmlContent = entry.getData().toString('utf-8');
        // Remove tags XML: <[^>]+>
        const cleanText = xmlContent.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (cleanText) texts.push(cleanText);
      }
    }

    return texts.join('\n');
  } catch {
    return '';
  }
}

/**
 * Extrator universal determinístico de texto para documentos aeronáuticos
 * Garantias:
 * - Não altera os dados originais
 * - Não usa modelos pesados ou externos
 * - Limite de memória estrito (máx 5MB)
 * - Retorna vazio de forma segura em arquivos corrompidos ou ilegíveis
 */
export function extractAviationText(
  buffer: Buffer,
  fileName: string,
  mimeType?: string
): TextExtractionResult {
  const boundedBuffer = buffer.length > MAX_BYTES_TO_ANALYZE
    ? buffer.subarray(0, MAX_BYTES_TO_ANALYZE)
    : buffer;

  const lowerName = (fileName || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();

  // 1. Identificar se é imagem
  if (
    ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tiff', 'gif'].some((ext) => lowerName.endsWith('.' + ext)) ||
    lowerMime.startsWith('image/')
  ) {
    return {
      text: '',
      sourceType: 'IMAGE',
      hasExtractableText: false,
      charCount: 0,
      snippet: '[Arquivo de imagem - OCR desativado na Fase 1]',
    };
  }

  // 2. Identificar se é PDF
  if (lowerName.endsWith('.pdf') || lowerMime.includes('pdf')) {
    try {
      const extracted = extractFromPdfBuffer(boundedBuffer);
      const clean = extracted.replace(/\s+/g, ' ').trim();
      return {
        text: clean,
        sourceType: 'PDF',
        hasExtractableText: clean.length > 10,
        charCount: clean.length,
        snippet: clean.substring(0, 300),
      };
    } catch {
      return {
        text: '',
        sourceType: 'PDF',
        hasExtractableText: false,
        charCount: 0,
        snippet: '[Erro na leitura do fluxo PDF]',
      };
    }
  }

  // 3. Arquivos Office (.docx, .xlsx)
  if (
    lowerName.endsWith('.docx') ||
    lowerName.endsWith('.xlsx') ||
    lowerMime.includes('officedocument')
  ) {
    try {
      const extracted = extractFromOfficeBuffer(boundedBuffer);
      const clean = extracted.replace(/\s+/g, ' ').trim();
      return {
        text: clean,
        sourceType: 'OFFICE',
        hasExtractableText: clean.length > 10,
        charCount: clean.length,
        snippet: clean.substring(0, 300),
      };
    } catch {
      return {
        text: '',
        sourceType: 'OFFICE',
        hasExtractableText: false,
        charCount: 0,
        snippet: '[Erro ao abrir pacote Office]',
      };
    }
  }

  // 4. Arquivos de texto simples (.txt, .log, .csv, .json, .xml, .html)
  if (
    ['txt', 'log', 'csv', 'json', 'xml', 'html', 'htm', 'md', 'env', 'ini'].some((ext) => lowerName.endsWith('.' + ext)) ||
    lowerMime.startsWith('text/') ||
    lowerMime.includes('json') ||
    lowerMime.includes('xml')
  ) {
    try {
      const text = boundedBuffer.toString('utf-8');
      const clean = text.replace(/\s+/g, ' ').trim();
      return {
        text: clean,
        sourceType: 'PLAIN_TEXT',
        hasExtractableText: clean.length > 5,
        charCount: clean.length,
        snippet: clean.substring(0, 300),
      };
    } catch {
      return {
        text: '',
        sourceType: 'PLAIN_TEXT',
        hasExtractableText: false,
        charCount: 0,
        snippet: '[Erro na decodificação de texto]',
      };
    }
  }

  // 5. Fallback para outros arquivos binários
  return {
    text: '',
    sourceType: 'BINARY_OTHER',
    hasExtractableText: false,
    charCount: 0,
    snippet: '[Arquivo binário não textual]',
  };
}
