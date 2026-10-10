import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream';
import { ZipArchive } from 'archiver';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import { db } from './db';
import { storage } from './storage';
import { DocumentRecord, ExportPackageRecord } from '../src/types';
import { resolveConfigPath, sanitizeFolderName } from './pathUtils';
import { CONFIG } from './config';

const DEFAULT_EXPORTS_DIR = CONFIG.resolvedExportsPath;

function createZipArchive(options?: any) {
  if (typeof ZipArchive === 'function') {
    return new ZipArchive(options);
  }
  throw new Error('Não foi possível inicializar o gerador de arquivos ZIP (archiver).');
}

export interface GenerateExportOptions {
  year?: number;
  month?: number;
  allDocuments?: boolean;
  fallbackToAllIfEmpty?: boolean;
  exportId?: string;
}

export interface ValidationPreDeleteReport {
  documentId: string;
  originalFileName: string;
  sha256Registered: string;
  sha256PhysicalFile: string;
  hashesMatch: boolean;
  fileSizeBytes: number;
  hasMonthlyExport: boolean;
  exportPackageId?: string;
  canSafelyDelete: boolean;
  warning?: string;
}

export interface ZipValidationResult {
  valid: boolean;
  entriesCount: number;
  entries: string[];
  missingEntries: string[];
  hashesMatched: number;
  error?: string;
}

/**
 * Computes SHA-256 of a physical file via streaming without loading whole file into RAM.
 */
export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export class ExportService {
  constructor() {
    const exportsDir = this.getExportsDir();
    if (!fs.existsSync(exportsDir)) {
      fs.mkdirSync(exportsDir, { recursive: true });
    }
  }

  /**
   * Generates standard monthly export package:
   * documents.csv, documents.json, checksums.sha256, README.txt, and original untouched files.
   * Compresses to ZIP, calculates SHA-256 of the physical ZIP package, and performs strict validation.
   */
  public async generateMonthlyExport(options: GenerateExportOptions): Promise<ExportPackageRecord> {
    const isAll = options.allDocuments === true;
    const now = new Date();
    const year = options.year || now.getFullYear();
    const month = options.month || now.getMonth() + 1;
    const monthPadded = String(month).padStart(2, '0');
    const periodFormatted = isAll ? 'TODOS_OS_PERIODOS' : `${year}/${monthPadded}`;
    const periodQuery = `${year}-${monthPadded}`;

    const exportId = options.exportId || (isAll
      ? `EXP-TODOS-${Math.random().toString(36).substring(2, 6).toUpperCase()}`
      : `EXP-${year}-${monthPadded}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`);
    console.log(`[Export] generation started id=${exportId}`);

    // 1. Fetch matching documents for that month or all documents
    let documents = isAll ? db.getAllDocuments() : db.queryDocuments({ month: periodQuery });

    // Se a busca mensal retornou vazia mas existem documentos no acervo e não foi proibido fallback
    if (documents.length === 0 && !isAll && options.fallbackToAllIfEmpty !== false) {
      const allDocs = db.getAllDocuments();
      if (allDocs.length > 0) {
        documents = allDocs;
        console.log(`[Export] 0 documentos encontrados para período ${periodFormatted}. Incluindo acervo completo (${documents.length} docs) para evitar pacote vazio.`);
      }
    }

    if (documents.length === 0) {
      console.log(`[Export] 0 documentos encontrados para período ${periodFormatted}.`);
    }

    db.addLog({
      step: 'EXPORTACAO_INICIADA',
      message: `Iniciando geração de pacote mensal de exportação ${periodFormatted} (${documents.length} documentos encontrados).`,
      level: 'INFO',
    });

    const exportsDir = this.getExportsDir();
    const resolvedExportsDir = path.resolve(exportsDir);
    if (!fs.existsSync(resolvedExportsDir)) {
      fs.mkdirSync(resolvedExportsDir, { recursive: true });
    }
    const realExportsDir = fs.existsSync(resolvedExportsDir)
      ? fs.realpathSync(resolvedExportsDir)
      : resolvedExportsDir;

    const zipFileName = isAll
      ? `QualiArchive_Export_Acervo_Completo.zip`
      : `QualiArchive_Export_${year}_${monthPadded}.zip`;
    const zipLocalPath = path.join(exportsDir, `${exportId}_${zipFileName}`);
    const resolvedZipLocalPath = path.resolve(zipLocalPath);

    // Validação estrita de fronteira sintática
    const relSynZip = path.relative(resolvedExportsDir, resolvedZipLocalPath);
    if (relSynZip.startsWith('..') || path.isAbsolute(relSynZip)) {
      const err = new Error(
        `[FALHA_INTEGRIDADE] Caminho do arquivo ZIP '${resolvedZipLocalPath}' está fora do diretório oficial de exportações.`
      );
      console.error(`[Export] ${err.message}`);
      throw err;
    }

    // Impedir que um arquivo de destino preexistente seja um link simbólico para fora da raiz oficial antes de abrir o stream de escrita
    try {
      const lstatZip = fs.lstatSync(resolvedZipLocalPath);
      if (lstatZip.isSymbolicLink()) {
        let realZipTarget: string;
        try {
          realZipTarget = fs.realpathSync(resolvedZipLocalPath);
        } catch (e: any) {
          const raw = fs.readlinkSync(resolvedZipLocalPath);
          realZipTarget = path.isAbsolute(raw)
            ? path.resolve(raw)
            : path.resolve(path.dirname(resolvedZipLocalPath), raw);
        }
        const relRealZip = path.relative(realExportsDir, realZipTarget);
        if (relRealZip.startsWith('..') || path.isAbsolute(relRealZip)) {
          const errorMsg = `[FALHA_INTEGRIDADE] Destino preexistente do ZIP '${resolvedZipLocalPath}' é um link simbólico que aponta para fora da raiz oficial de exportações (${realExportsDir}): ${realZipTarget}`;
          console.error(`[Export] ${errorMsg}`);
          throw new Error(errorMsg);
        }
      }
    } catch (err: any) {
      if (err?.code !== 'ENOENT') {
        throw err;
      }
    }

    const outputStream = fs.createWriteStream(zipLocalPath);
    const archive = createZipArchive({ zlib: { level: 9 } });

    // Collect checksums and validation stats
    const checksumLines: string[] = [];
    let hashesMatched = 0;
    let totalSizeBytes = 0;
    const typesCount: Record<string, number> = {};
    const groupsCount: Record<string, number> = {};

    // Prepare archive streaming promise with robust event handling
    const archivePromise = new Promise<void>((resolve, reject) => {
      outputStream.on('close', () => resolve());
      outputStream.on('error', (err) => {
        reject(new Error(`Erro ao gravar stream do arquivo ZIP em disco: ${err.message}`));
      });
      archive.on('error', (err: any) => {
        reject(new Error(`Erro na criação do arquivo ZIP: ${err?.message || err}`));
      });
      archive.on('warning', (err: any) => {
        if (err.code !== 'ENOENT') {
          console.warn('[Export] Archiver warning:', err);
        }
      });
    });

    archive.pipe(outputStream);

    const addedEntries = new Set<string>();
    const safeAppend = (data: Buffer | string, entryPath: string) => {
      const normalizedPath = entryPath.replace(/\\/g, '/');
      if (!addedEntries.has(normalizedPath)) {
        addedEntries.add(normalizedPath);
        archive.append(data, { name: normalizedPath });
      }
    };

    // 2. Add original files via streaming - 1 Documento = 1 Entrada Física no ZIP (Seção 22, 23, 24 e 25)
    for (const doc of documents) {
      totalSizeBytes += doc.sizeBytes || 0;
      typesCount[doc.documentType] = (typesCount[doc.documentType] || 0) + 1;
      groupsCount[doc.groupName] = (groupsCount[doc.groupName] || 0) + 1;

      // Resolver data e caminho determinístico do documento
      const groupFolder = sanitizeFolderName(doc.groupName || doc.groupId, 'GERAL');
      const validDate = doc.receivedAt ? new Date(doc.receivedAt) : (doc.createdAt ? new Date(doc.createdAt) : new Date());
      const dateObj = isNaN(validDate.getTime()) ? new Date() : validDate;
      const yearStr = String(dateObj.getFullYear());
      const monthStr = String(dateObj.getMonth() + 1).padStart(2, '0');
      const dayStr = String(dateObj.getDate()).padStart(2, '0');
      const fileName = doc.storedFileName || doc.originalFileName || `doc_${doc.id}.bin`;

      // Estrutura física oficial no ZIP: arquivos/<NOME_DO_GRUPO>/YYYY/MM/DD/<arquivo.ext>
      let relativeZipPath = doc.storagePath
        ? `arquivos/${doc.storagePath.replace(/\\/g, '/')}`
        : `arquivos/${groupFolder}/${yearStr}/${monthStr}/${dayStr}/${fileName}`.replace(/\\/g, '/');

      // Localizar o arquivo físico real no disco
      let physicalPath: string | null = doc.physicalPath || null;
      if (!physicalPath || !fs.existsSync(physicalPath)) {
        const candidate1 = path.join(CONFIG.resolvedArchivePath, doc.storagePath || '');
        if (fs.existsSync(candidate1) && fs.statSync(candidate1).isFile()) {
          physicalPath = candidate1;
        } else {
          const candidate2 = path.join(CONFIG.resolvedArchivePath, groupFolder, yearStr, monthStr, dayStr, fileName);
          if (fs.existsSync(candidate2) && fs.statSync(candidate2).isFile()) {
            physicalPath = candidate2;
          }
        }
      }

      if (!physicalPath || !fs.existsSync(physicalPath)) {
        const errorMsg = `[FALHA_INTEGRIDADE] Arquivo físico não encontrado para o documento ${doc.id} (${doc.originalFileName}, caminho: ${physicalPath || doc.storagePath}). Exportação abortada.`;
        console.error(`[Export] ${errorMsg}`);
        db.addLog({
          step: 'FALHA_INTEGRIDADE',
          message: errorMsg,
          level: 'ERROR',
          documentId: doc.id,
          groupId: doc.groupId,
        });
        outputStream.destroy();
        if (fs.existsSync(zipLocalPath)) {
          try { fs.unlinkSync(zipLocalPath); } catch (_) {}
        }
        throw new Error(errorMsg);
      }

      // Validação estrita de fronteira física: arquivo DEVE residir dentro de CONFIG.resolvedArchivePath
      // e seu destino físico real (resolvendo links simbólicos) DEVE permanecer dentro da raiz real
      const resolvedArchiveRoot = path.resolve(CONFIG.resolvedArchivePath);
      const realArchiveRoot = fs.existsSync(resolvedArchiveRoot)
        ? fs.realpathSync(resolvedArchiveRoot)
        : resolvedArchiveRoot;

      let realPhysicalPath: string;
      try {
        realPhysicalPath = fs.realpathSync(physicalPath);
      } catch (err: any) {
        const errorMsg = `[FALHA_INTEGRIDADE] Não foi possível resolver caminho físico real do documento ${doc.id} (${physicalPath}): ${err?.message || err}. Exportação abortada.`;
        console.error(`[Export] ${errorMsg}`);
        db.addLog({
          step: 'FALHA_INTEGRIDADE',
          message: errorMsg,
          level: 'ERROR',
          documentId: doc.id,
          groupId: doc.groupId,
        });
        outputStream.destroy();
        if (fs.existsSync(zipLocalPath)) {
          try { fs.unlinkSync(zipLocalPath); } catch (_) {}
        }
        throw new Error(errorMsg);
      }

      const relToArchiveRoot = path.relative(realArchiveRoot, realPhysicalPath);
      if (relToArchiveRoot.startsWith('..') || path.isAbsolute(relToArchiveRoot)) {
        const errorMsg = `[FALHA_INTEGRIDADE] Destino físico real do documento ${doc.id} (${realPhysicalPath}) está fora da raiz oficial de armazenamento (${CONFIG.resolvedArchivePath}). Exportação abortada.`;
        console.error(`[Export] ${errorMsg}`);
        db.addLog({
          step: 'FALHA_INTEGRIDADE',
          message: errorMsg,
          level: 'ERROR',
          documentId: doc.id,
          groupId: doc.groupId,
          details: { physicalPath, realPhysicalPath, archiveRoot: CONFIG.resolvedArchivePath, realArchiveRoot },
        });
        outputStream.destroy();
        if (fs.existsSync(zipLocalPath)) {
          try { fs.unlinkSync(zipLocalPath); } catch (_) {}
        }
        throw new Error(errorMsg);
      }

      // Calcular SHA-256 via stream sem carregar todo o arquivo na RAM (Seção 24 e 25)
      const calculatedSha = await computeFileSha256(realPhysicalPath);
      if (calculatedSha.toLowerCase() !== doc.sha256.toLowerCase()) {
        const errorMsg = `[FALHA_INTEGRIDADE] Divergência de hash SHA-256 no documento ${doc.id} (${doc.originalFileName}): SQLite=${doc.sha256}, Físico=${calculatedSha}. Exportação abortada imediatamente.`;
        console.error(`[Export] ${errorMsg}`);
        db.addLog({
          step: 'FALHA_INTEGRIDADE',
          message: errorMsg,
          level: 'ERROR',
          documentId: doc.id,
          groupId: doc.groupId,
          details: { expectedSha: doc.sha256, physicalSha: calculatedSha },
        });
        outputStream.destroy();
        if (fs.existsSync(zipLocalPath)) {
          try { fs.unlinkSync(zipLocalPath); } catch (_) {}
        }
        throw new Error(errorMsg);
      }

      hashesMatched += 1;

      // Desambiguação inequívoca caso múltiplos documentos possuam o mesmo caminho relativo
      if (addedEntries.has(relativeZipPath)) {
        const parsed = path.parse(relativeZipPath);
        relativeZipPath = `${parsed.dir}/${parsed.name}_${doc.id}${parsed.ext}`.replace(/\\/g, '/');
      }

      addedEntries.add(relativeZipPath);
      archive.append(fs.createReadStream(realPhysicalPath), { name: relativeZipPath });

      // Formato oficial do checksum: <sha256>  arquivos/<grupo>/YYYY/MM/DD/arquivo.ext (Seção 25)
      // SQLite SHA == Físico SHA == ZIP SHA == checksums.sha256
      checksumLines.push(`${doc.sha256.toLowerCase()}  ${relativeZipPath}`);
    }

    // 3. documents.json
    const documentsJsonStr = JSON.stringify(
      {
        exportId,
        year,
        month,
        periodFormatted,
        generatedAt: new Date().toISOString(),
        totalDocuments: documents.length,
        totalSizeBytes,
        documents,
      },
      null,
      2
    );
    safeAppend(documentsJsonStr, 'documents.json');

    // 4. documents.csv
    const csvHeaders = [
      'id',
      'source',
      'groupId',
      'groupName',
      'senderId',
      'senderName',
      'whatsappMessageId',
      'originalFileName',
      'storedFileName',
      'mimeType',
      'extension',
      'sizeBytes',
      'sha256',
      'receivedAt',
      'capturedAt',
      'storagePath',
      'status',
      'duplicateOf',
      'documentType',
      'documentNumber',
      'identificationStatus',
      'identificationMethod',
      'identificationConfidence',
      'createdAt',
    ];

    const escapeCsvField = (value: any) => {
      if (value === null || value === undefined) return '';
      const str = String(value);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvRows = [csvHeaders.join(',')];
    for (const d of documents) {
      const row = [
        escapeCsvField(d.id),
        escapeCsvField(d.source),
        escapeCsvField(d.groupId),
        escapeCsvField(d.groupName),
        escapeCsvField(d.senderId),
        escapeCsvField(d.senderName),
        escapeCsvField(d.whatsappMessageId),
        escapeCsvField(d.originalFileName),
        escapeCsvField(d.storedFileName),
        escapeCsvField(d.mimeType),
        escapeCsvField(d.extension),
        escapeCsvField(d.sizeBytes),
        escapeCsvField(d.sha256),
        escapeCsvField(d.receivedAt),
        escapeCsvField(d.capturedAt),
        escapeCsvField(d.storagePath),
        escapeCsvField(d.status),
        escapeCsvField(d.duplicateOf),
        escapeCsvField(d.documentType),
        escapeCsvField(d.documentNumber),
        escapeCsvField(d.identificationStatus),
        escapeCsvField(d.identificationMethod),
        escapeCsvField(d.identificationConfidence),
        escapeCsvField(d.createdAt),
      ];
      csvRows.push(row.join(','));
    }
    safeAppend(csvRows.join('\n'), 'documents.csv');

    // 5. checksums.sha256 (Seção 25)
    safeAppend(checksumLines.join('\n') + '\n', 'checksums.sha256');

    // 6. README.txt (Seção 22)
    const readmeContent = `================================================================================
QUALIARCHIVE — PACOTE DE EXPORTAÇÃO E PRESERVAÇÃO DIGITAL
================================================================================
Identificador do Pacote: ${exportId}
Competência / Período:    ${periodFormatted}
Data de Emissão:         ${new Date().toLocaleString('pt-BR')}
Total de Documentos:     ${documents.length}
Volume Total (Bytes):    ${totalSizeBytes} (${(totalSizeBytes / 1024 / 1024).toFixed(2)} MB)
Integridade SHA-256:     ${hashesMatched} de ${documents.length} conferidos com exatidão

ESTRUTURA FÍSICA DO PACOTE (1 DOCUMENTO = 1 ARQUIVO FÍSICO):
--------------------------------------------------------------------------------
1. README.txt
   Informações arquivísticas e instruções do pacote.

2. documents.csv
   Planilha analítica com metadados de todos os documentos preservados.

3. documents.json
   Metadados arquivísticos em formato JSON estruturado.

4. checksums.sha256
   Lista de hashes criptográficos SHA-256 de cada arquivo físico.
   Para validar integridade: sha256sum -c checksums.sha256

5. arquivos/<NOME_DO_GRUPO>/YYYY/MM/DD/<arquivo.ext>
   Estrutura física única dos arquivos preservados na íntegra, sem duplicações.
================================================================================
`;
    safeAppend(readmeContent, 'README.txt');

    // Finalize ZIP creation and await outputStream closure
    await archive.finalize();
    await archivePromise;

    console.log(`[Export] zip finalized id=${exportId}`);

    // Verify physical file existence
    if (!fs.existsSync(zipLocalPath)) {
      const err = new Error(`Arquivo ZIP não encontrado no disco após finalização: ${zipLocalPath}`);
      console.error(`[Export] validation failed id=${exportId}: ${err.message}`);
      throw err;
    }

    const stat = fs.statSync(zipLocalPath);
    const zipSizeBytes = stat.size;
    if (zipSizeBytes === 0) {
      const err = new Error(`Arquivo ZIP gerado possui 0 bytes: ${zipLocalPath}`);
      console.error(`[Export] validation failed id=${exportId}: ${err.message}`);
      throw err;
    }
    console.log(`[Export] physical file size=${zipSizeBytes}`);

    // Compute SHA-256 of physical ZIP file via streaming
    const zipSha256 = await computeFileSha256(zipLocalPath);
    console.log(`[Export] sha256=${zipSha256}`);

    // 7. Validate the physical ZIP structurally before marking CONCLUIDO
    console.log(`[Export] zip validation started id=${exportId}`);
    const validationResult = this.validateZipArchive(zipLocalPath, documents);

    const zipStoragePath = `exports/${year}/${monthPadded}/${zipFileName}`;

    if (!validationResult.valid) {
      console.error(`[Export] validation failed id=${exportId}: ${validationResult.error}`);

      const failedRecord: ExportPackageRecord = {
        id: exportId,
        year,
        month,
        periodFormatted,
        totalDocuments: documents.length,
        totalSizeBytes,
        zipStoragePath,
        zipFileName,
        zipSizeBytes,
        checksumSha256: zipSha256,
        generatedAt: new Date().toISOString(),
        status: 'ERRO',
        validation: {
          documentsValidated: documents.length,
          hashesMatched: validationResult.hashesMatched,
          allMatch: false,
          validatedAt: new Date().toISOString(),
        },
        summary: {
          typesCount,
          groupsCount,
        },
      };

      await db.insertExport(failedRecord);

      db.addLog({
        step: 'ERRO',
        message: `Falha na validação do pacote mensal de exportação ${exportId}: ${validationResult.error}`,
        level: 'ERROR',
        details: { exportId, validationError: validationResult.error },
      });

      throw new Error(`Falha na validação do pacote de exportação: ${validationResult.error}`);
    }

    console.log(`[Export] zip validation passed entries=${validationResult.entriesCount}`);

    // Optional Upload to cloud adapter se configurado
    try {
      if (storage.saveExportFile) {
        // Read file only if adapter requires it
        const zipBuffer = fs.readFileSync(zipLocalPath);
        await storage.saveExportFile(zipStoragePath, zipBuffer, {
          exportId,
          year: String(year),
          month: monthPadded,
          sha256: zipSha256,
        });
      }
    } catch (err) {
      console.warn('[ExportService] Warning uploading export ZIP via storage adapter:', err);
    }

    const exportRecord: ExportPackageRecord = {
      id: exportId,
      year,
      month,
      periodFormatted,
      totalDocuments: documents.length,
      totalSizeBytes,
      zipStoragePath,
      zipFileName,
      zipSizeBytes,
      checksumSha256: zipSha256,
      generatedAt: new Date().toISOString(),
      status: 'CONCLUIDO',
      validation: {
        documentsValidated: documents.length,
        hashesMatched,
        allMatch: documents.length === 0 || hashesMatched === documents.length,
        validatedAt: new Date().toISOString(),
      },
      summary: {
        typesCount,
        groupsCount,
      },
    };

    await db.insertExport(exportRecord);

    console.log(`[Export] completed id=${exportId}`);

    db.addLog({
      step: 'EXPORTACAO_CONCLUIDA',
      message: `Pacote mensal de exportação ${exportId} gerado e validado com sucesso (${(zipSizeBytes / 1024).toFixed(1)} KB, SHA-256: ${zipSha256.substring(0, 12)}...).`,
      level: 'SUCCESS',
      details: { exportId, totalDocuments: documents.length, zipStoragePath, zipSizeBytes, zipSha256 },
    });

    return exportRecord;
  }

  /**
   * Structurally inspects and validates a physical ZIP file on disk.
   */
  public validateZipArchive(
    zipPhysicalPath: string,
    expectedDocuments: DocumentRecord[]
  ): ZipValidationResult {
    if (!fs.existsSync(zipPhysicalPath)) {
      return {
        valid: false,
        entriesCount: 0,
        entries: [],
        missingEntries: ['ARQUIVO_ZIP_NAO_EXISTE'],
        hashesMatched: 0,
        error: `Arquivo ZIP físico não existe no caminho: ${zipPhysicalPath}`,
      };
    }

    const exportsDir = this.getExportsDir();
    const resolvedExportsDir = path.resolve(exportsDir);
    const realExportsDir = fs.existsSync(resolvedExportsDir)
      ? fs.realpathSync(resolvedExportsDir)
      : resolvedExportsDir;

    let realZipPath: string;
    try {
      realZipPath = fs.realpathSync(zipPhysicalPath);
    } catch (err: any) {
      return {
        valid: false,
        entriesCount: 0,
        entries: [],
        missingEntries: ['FALHA_RESOLUCAO_CAMINHO'],
        hashesMatched: 0,
        error: `[FALHA_INTEGRIDADE] Não foi possível resolver caminho físico real do ZIP: ${err?.message || err}`,
      };
    }

    const relToExports = path.relative(realExportsDir, realZipPath);
    if (relToExports.startsWith('..') || path.isAbsolute(relToExports)) {
      return {
        valid: false,
        entriesCount: 0,
        entries: [],
        missingEntries: ['CAMINHO_EXTERNO_RAIZ_EXPORTS'],
        hashesMatched: 0,
        error: `[FALHA_INTEGRIDADE] Destino físico real do arquivo ZIP (${realZipPath}) está fora da raiz oficial de exportações (${exportsDir}).`,
      };
    }

    const stat = fs.statSync(realZipPath);
    if (stat.size === 0) {
      return {
        valid: false,
        entriesCount: 0,
        entries: [],
        missingEntries: ['ARQUIVO_ZIP_VAZIO'],
        hashesMatched: 0,
        error: 'Arquivo ZIP físico possui tamanho 0 bytes.',
      };
    }

    let zip: AdmZip;
    try {
      zip = new AdmZip(realZipPath);
    } catch (err: any) {
      return {
        valid: false,
        entriesCount: 0,
        entries: [],
        missingEntries: [],
        hashesMatched: 0,
        error: `Estrutura de arquivo ZIP inválida ou corrompida: ${err?.message || err}`,
      };
    }

    const entries = zip.getEntries();
    const entryNames = new Set(entries.map((e) => e.entryName));
    const missingEntries: string[] = [];

    // Validar arquivos obrigatórios na raiz
    const requiredRootFiles = ['documents.json', 'documents.csv', 'checksums.sha256', 'README.txt'];
    for (const reqFile of requiredRootFiles) {
      if (!entryNames.has(reqFile)) {
        missingEntries.push(reqFile);
      }
    }

    // Validar documents.json
    try {
      const docJsonText = zip.readAsText('documents.json');
      if (!docJsonText || !docJsonText.trim()) {
        missingEntries.push('documents.json (vazio)');
      } else {
        JSON.parse(docJsonText);
      }
    } catch (err: any) {
      return {
        valid: false,
        entriesCount: entries.length,
        entries: Array.from(entryNames),
        missingEntries,
        hashesMatched: 0,
        error: `documents.json dentro do ZIP não é um JSON válido: ${err?.message || err}`,
      };
    }

    // Validar documents.csv
    const csvText = zip.readAsText('documents.csv');
    if (!csvText || !csvText.trim()) {
      missingEntries.push('documents.csv (vazio)');
    }

    // Validar checksums.sha256
    const checksumsText = zip.readAsText('checksums.sha256');
    if (!checksumsText || !checksumsText.trim()) {
      return {
        valid: false,
        entriesCount: entries.length,
        entries: Array.from(entryNames),
        missingEntries: ['checksums.sha256 (vazio ou ilegível)'],
        hashesMatched: 0,
        error: 'checksums.sha256 ausente ou ilegível no pacote ZIP',
      };
    }

    // Validar README.txt
    const readmeText = zip.readAsText('README.txt');
    if (!readmeText || !readmeText.trim()) {
      missingEntries.push('README.txt (vazio)');
    }

    // Seção 26: Ler todas as linhas de checksums.sha256, interpretar hash + caminho e validar
    const checksumLines = checksumsText.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    if (expectedDocuments.length > 0 && checksumLines.length === 0) {
      return {
        valid: false,
        entriesCount: entries.length,
        entries: Array.from(entryNames),
        missingEntries: ['checksums.sha256 sem entradas de documentos'],
        hashesMatched: 0,
        error: 'checksums.sha256 não possui entradas para os documentos esperados.',
      };
    }

    let hashesMatched = 0;
    const manifestPaths = new Set<string>();

    for (const line of checksumLines) {
      // Formato: <sha256>  <caminho>
      const match = line.match(/^([a-fA-F0-9]{64})\s+(.+)$/);
      if (!match) {
        return {
          valid: false,
          entriesCount: entries.length,
          entries: Array.from(entryNames),
          missingEntries: [line],
          hashesMatched,
          error: `Linha inválida ou erro registrado no checksums.sha256: "${line}"`,
        };
      }

      const expectedSha = match[1].toLowerCase();
      const relativePath = match[2].trim().replace(/\\/g, '/');
      manifestPaths.add(relativePath);

      if (!entryNames.has(relativePath)) {
        return {
          valid: false,
          entriesCount: entries.length,
          entries: Array.from(entryNames),
          missingEntries: [relativePath],
          hashesMatched,
          error: `Arquivo apontado no checksums.sha256 não existe no ZIP: ${relativePath}`,
        };
      }

      const fileBuffer = zip.readFile(relativePath);
      if (!fileBuffer) {
        return {
          valid: false,
          entriesCount: entries.length,
          entries: Array.from(entryNames),
          missingEntries: [relativePath],
          hashesMatched,
          error: `Não foi possível ler o buffer do arquivo no ZIP: ${relativePath}`,
        };
      }

      const actualSha = crypto.createHash('sha256').update(fileBuffer).digest('hex').toLowerCase();
      if (actualSha !== expectedSha) {
        return {
          valid: false,
          entriesCount: entries.length,
          entries: Array.from(entryNames),
          missingEntries: [],
          hashesMatched,
          error: `Divergência de hash SHA-256 no arquivo '${relativePath}': manifesto indica ${expectedSha}, mas arquivo no ZIP contém ${actualSha}`,
        };
      }

      hashesMatched += 1;
    }

    // Seção 27: Se houver documentos esperados e hashesMatched for menor -> INVALID
    if (expectedDocuments.length > 0 && hashesMatched < expectedDocuments.length) {
      return {
        valid: false,
        entriesCount: entries.length,
        entries: Array.from(entryNames),
        missingEntries,
        hashesMatched,
        error: `Incompletude: ${hashesMatched} de ${expectedDocuments.length} documentos esperados foram validados.`,
      };
    }

    if (missingEntries.length > 0) {
      return {
        valid: false,
        entriesCount: entries.length,
        entries: Array.from(entryNames),
        missingEntries,
        hashesMatched,
        error: `Arquivos obrigatórios ausentes no ZIP: ${missingEntries.join(', ')}`,
      };
    }

    // Seção 28: Validação bidirecional estrita com SQLite (ZIP == SQLite == Físico == Manifesto)
    const physicalArchiveEntries = entries.filter(
      (e) => !e.isDirectory && e.entryName.startsWith('arquivos/')
    );

    // 1. Quantidade de entradas físicas de documentos no ZIP deve ser exatamente igual ao SQLite
    if (physicalArchiveEntries.length !== expectedDocuments.length) {
      return {
        valid: false,
        entriesCount: entries.length,
        entries: Array.from(entryNames),
        missingEntries: [],
        hashesMatched,
        error: `Inconsistência de quantidade: ZIP contém ${physicalArchiveEntries.length} arquivo(s) em arquivos/, mas SQLite esperava ${expectedDocuments.length} documento(s).`,
      };
    }

    // 2. Nenhuma entrada física duplicada
    const uniqueArchiveNames = new Set(physicalArchiveEntries.map((e) => e.entryName));
    if (uniqueArchiveNames.size !== physicalArchiveEntries.length) {
      return {
        valid: false,
        entriesCount: entries.length,
        entries: Array.from(entryNames),
        missingEntries: [],
        hashesMatched,
        error: 'Entradas duplicadas detectadas dentro do diretório arquivos/ no pacote ZIP.',
      };
    }

    // 3. Todo documento do SQLite deve ter seu arquivo correspondente no ZIP com SHA coincidente
    const manifestHashMap = new Map<string, string>();
    for (const line of checksumLines) {
      const match = line.match(/^([a-fA-F0-9]{64})\s+(.+)$/);
      if (match) {
        manifestHashMap.set(match[2].trim().replace(/\\/g, '/'), match[1].toLowerCase());
      }
    }

    const matchedEntriesSet = new Set<string>();

    for (const doc of expectedDocuments) {
      // 1. Caminho canônico exato registrado em doc.storagePath
      const canonicalZipPath = doc.storagePath
        ? `arquivos/${doc.storagePath.replace(/\\/g, '/')}`
        : null;

      let matchedEntry = canonicalZipPath
        ? physicalArchiveEntries.find((e) => e.entryName === canonicalZipPath && !matchedEntriesSet.has(e.entryName))
        : undefined;

      // 2. Se desambiguado pelo ID do documento (_docId)
      if (!matchedEntry && canonicalZipPath) {
        const parsed = path.parse(canonicalZipPath);
        const disambiguatedPath = `${parsed.dir}/${parsed.name}_${doc.id}${parsed.ext}`.replace(/\\/g, '/');
        matchedEntry = physicalArchiveEntries.find((e) => e.entryName === disambiguatedPath && !matchedEntriesSet.has(e.entryName));
      }

      // 3. Busca estruturada pelo grupo e storedFileName (sem ambiguidade com arquivo de outro grupo)
      if (!matchedEntry) {
        const groupFolder = sanitizeFolderName(doc.groupName || doc.groupId, 'GERAL');
        const expectedGroupPrefix = `arquivos/${groupFolder}/`;
        const storedName = doc.storedFileName;

        if (storedName) {
          matchedEntry = physicalArchiveEntries.find((e) =>
            !matchedEntriesSet.has(e.entryName) &&
            e.entryName.startsWith(expectedGroupPrefix) &&
            (e.entryName.endsWith(`/${storedName}`) || e.entryName.includes(`_${doc.id}`))
          );
        }
      }

      // 4. Fallback inequívoco caso o documento tenha nome original preservado
      if (!matchedEntry) {
        const fileName = doc.storedFileName || doc.originalFileName;
        matchedEntry = physicalArchiveEntries.find((e) =>
          !matchedEntriesSet.has(e.entryName) && e.entryName.endsWith(`/${fileName}`)
        );
      }

      if (!matchedEntry) {
        return {
          valid: false,
          entriesCount: entries.length,
          entries: Array.from(entryNames),
          missingEntries: [doc.storedFileName || doc.id],
          hashesMatched,
          error: `Documento ${doc.id} (${doc.originalFileName}) esperado pelo SQLite não possui arquivo físico correspondente inequívoco no ZIP.`,
        };
      }

      // Garante correspondência 1-para-1 estrita: uma entrada do ZIP não pode ser reaproveitada por outro documento
      matchedEntriesSet.add(matchedEntry.entryName);

      // Validar SHA do arquivo no ZIP com o doc.sha256 do SQLite
      const fileBuffer = zip.readFile(matchedEntry.entryName);
      if (!fileBuffer) {
        return {
          valid: false,
          entriesCount: entries.length,
          entries: Array.from(entryNames),
          missingEntries: [matchedEntry.entryName],
          hashesMatched,
          error: `Não foi possível ler o arquivo '${matchedEntry.entryName}' do ZIP para validação com o SQLite.`,
        };
      }
      const zipSha = crypto.createHash('sha256').update(fileBuffer).digest('hex').toLowerCase();
      if (zipSha !== doc.sha256.toLowerCase()) {
        return {
          valid: false,
          entriesCount: entries.length,
          entries: Array.from(entryNames),
          missingEntries: [],
          hashesMatched,
          error: `Divergência de hash entre ZIP (${zipSha}) e SQLite (${doc.sha256}) para o documento ${doc.id}.`,
        };
      }

      // Validar que o hash no checksums.sha256 é igual ao doc.sha256 do SQLite
      const manifestSha = manifestHashMap.get(matchedEntry.entryName);
      if (!manifestSha || manifestSha !== doc.sha256.toLowerCase()) {
        return {
          valid: false,
          entriesCount: entries.length,
          entries: Array.from(entryNames),
          missingEntries: [],
          hashesMatched,
          error: `Divergência entre o manifesto checksums.sha256 (${manifestSha}) e o SQLite (${doc.sha256}) para o documento ${doc.id}.`,
        };
      }
    }

    return {
      valid: true,
      entriesCount: entries.length,
      entries: Array.from(entryNames),
      missingEntries: [],
      hashesMatched,
    };
  }

  /**
   * Resolve o caminho físico determinístico do arquivo ZIP exclusivamente dentro de CONFIG.resolvedExportsPath.
   * Não pesquisa em diretórios legados/alternativos e não utiliza correspondência parcial ou imprecisa.
   */
  public getPhysicalZipPath(exportId: string, zipFileName?: string): string | null {
    try {
      const cleanId = (exportId || '').trim();
      if (!cleanId) return null;

      const exportsDir = this.getExportsDir();
      const resolvedExportsDir = path.resolve(exportsDir);

      const candidates: string[] = [];
      if (zipFileName) {
        const cleanName = path.basename(zipFileName.trim());
        candidates.push(path.join(exportsDir, `${cleanId}_${cleanName}`));
        candidates.push(path.join(exportsDir, cleanName));
      }

      const exp = db.getExportById(cleanId);
      if (exp?.zipFileName) {
        const cleanName = path.basename(exp.zipFileName.trim());
        const c1 = path.join(exportsDir, `${cleanId}_${cleanName}`);
        const c2 = path.join(exportsDir, cleanName);
        if (!candidates.includes(c1)) candidates.push(c1);
        if (!candidates.includes(c2)) candidates.push(c2);
      }

      const realExportsDir = fs.existsSync(resolvedExportsDir)
        ? fs.realpathSync(resolvedExportsDir)
        : resolvedExportsDir;

      for (const candidate of candidates) {
        const resolvedPath = path.resolve(candidate);
        // Validar que o caminho sintático está contido dentro de CONFIG.resolvedExportsPath
        const rel = path.relative(resolvedExportsDir, resolvedPath);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          console.error(`[Export] [FALHA_INTEGRIDADE] Caminho candidato ${candidate} está fora da raiz oficial de exports (${exportsDir}). Rejeitado.`);
          continue;
        }

        if (fs.existsSync(resolvedPath)) {
          try {
            const stat = fs.statSync(resolvedPath);
            if (!stat.isFile()) continue;

            // Validar que o destino físico real (resolvendo links simbólicos) permanece dentro da raiz de exports
            const realCandidatePath = fs.realpathSync(resolvedPath);
            const realRel = path.relative(realExportsDir, realCandidatePath);
            if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
              console.error(`[Export] [FALHA_INTEGRIDADE] Destino físico real do arquivo ZIP (${realCandidatePath}) aponta para fora da raiz oficial de exportações (${realExportsDir}). Rejeitado.`);
              continue;
            }

            return realCandidatePath;
          } catch (statErr) {
            console.error(`[Export] [FALHA_INTEGRIDADE] Erro ao validar integridade do caminho ZIP ${candidate}:`, statErr);
            continue;
          }
        }
      }

      return null;
    } catch (err) {
      console.error(`[Export] getPhysicalZipPath error for exportId=${exportId}:`, err);
      return null;
    }
  }

  /**
   * Pre-deletion Validation:
   * Validates export existence, checks count, verifies physical file hash against registered hash.
   */
  public async validatePreDelete(docId: string): Promise<ValidationPreDeleteReport> {
    const doc = db.getDocumentById(docId);
    if (!doc) {
      throw new Error(`Documento '${docId}' não encontrado.`);
    }

    const docMonth = doc.receivedAt ? doc.receivedAt.substring(0, 7) : '';
    const exports = db.getExports();
    const matchingExport = exports.find(
      (e) => `${e.year}/${String(e.month).padStart(2, '0')}` === docMonth.replace('-', '/')
    );

    let sha256Physical = 'ARQUIVO_NAO_ENCONTRADO';
    let fileSizeBytes = 0;
    let hashesMatch = false;

    const fileData = await storage.getStoredFile(doc.storagePath, doc.storedFileName, doc.id);
    if (fileData?.buffer) {
      sha256Physical = storage.computeSha256(fileData.buffer);
      fileSizeBytes = fileData.buffer.length;
      hashesMatch = sha256Physical.toLowerCase() === doc.sha256.toLowerCase();
    }

    const hasMonthlyExport = !!matchingExport;
    const canSafelyDelete = hasMonthlyExport && hashesMatch;

    let warning: string | undefined = undefined;
    if (!hasMonthlyExport) {
      warning = `Nenhum pacote mensal de exportação foi gerado para o mês ${docMonth}. Recomenda-se gerar a exportação mensal antes da exclusão.`;
    } else if (!hashesMatch) {
      warning = `O hash do arquivo físico (${sha256Physical.substring(0, 12)}...) diverge do hash registrado (${doc.sha256.substring(0, 12)}...).`;
    }

    return {
      documentId: doc.id,
      originalFileName: doc.originalFileName,
      sha256Registered: doc.sha256,
      sha256PhysicalFile: sha256Physical,
      hashesMatch,
      fileSizeBytes,
      hasMonthlyExport,
      exportPackageId: matchingExport?.id,
      canSafelyDelete,
      warning,
    };
  }

  public getExportsDir(): string {
    return DEFAULT_EXPORTS_DIR;
  }
}

export const exportService = new ExportService();

/**
 * Robust HTTP handler for downloading export ZIP files using native Express download.
 * Automatically supports Range requests (206), HEAD requests, Content-Length, Content-Disposition,
 * zero-copy streaming, and resilient error recovery without unhandled HTTP 500 crashes.
 */
export function handleExportDownload(req: any, res: any): void {
  try {
    const rawId = String(req.params.id || '').trim();
    console.log(`[Export] download requested id=${rawId} (method=${req.method})`);

    if (!rawId) {
      res.status(400).json({ error: 'Identificador do pacote de exportação é obrigatório.' });
      return;
    }

    // Aceite exclusivamente correspondência exata de exportId. Se não existir, retorne 404.
    const exp = db.getExportById(rawId);
    if (!exp) {
      console.warn(`[Export] Pacote de exportação com ID exato '${rawId}' não encontrado.`);
      res.status(404).json({ error: `Pacote de exportação com ID '${rawId}' não encontrado.` });
      return;
    }

    const downloadFileName = exp.zipFileName || `QualiArchive_Export_${rawId}.zip`;
    const physicalPath = exportService.getPhysicalZipPath(exp.id, exp.zipFileName);

    if (!physicalPath || !fs.existsSync(physicalPath)) {
      console.error(`[Export] physical file not found id=${rawId}`);
      res.status(404).json({
        error: `Arquivo ZIP não encontrado no diretório oficial de exportações (${exportService.getExportsDir()}). Gere novamente o pacote de exportação.`,
      });
      return;
    }

    const stat = fs.statSync(physicalPath);
    console.log(`[Export] serving file=${physicalPath} size=${stat.size} bytes`);

    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, Accept-Ranges');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    // res.download do Express cuida nativamente de:
    // - Content-Disposition attachment com nome limpo
    // - Content-Type: application/zip
    // - Accept-Ranges: bytes e requisições HTTP Range (206 Partial Content)
    // - HEAD requests (retorna headers sem body)
    // - Streaming via descritor de arquivo sem consumir memória heap Node.js
    res.download(physicalPath, downloadFileName, (err: any) => {
      if (err) {
        const isClientAbort =
          err.code === 'ECONNRESET' ||
          err.code === 'EPIPE' ||
          err.code === 'ERR_STREAM_PREMATURE_CLOSE' ||
          err.code === 'ECANCELED' ||
          String(err.message || '').includes('aborted');

        if (isClientAbort) {
          console.log(`[Export] download client closed connection or completed early id=${rawId}`);
          return;
        }

        console.error(`[Export] download transmission error id=${rawId}:`, err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Erro durante a transmissão do arquivo ZIP: ' + (err?.message || 'Falha de stream') });
        }
      } else {
        console.log(`[Export] download completed successfully id=${rawId}`);
      }
    });
  } catch (err: any) {
    console.error(`[Export] Unexpected error in handleExportDownload:`, err);
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Erro inesperado no servidor ao processar download do pacote.' });
    }
  }
}
