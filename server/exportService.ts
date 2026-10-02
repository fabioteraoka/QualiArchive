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

const DEFAULT_EXPORTS_DIR = resolveConfigPath(process.env.EXPORTS_PATH, 'data/exports');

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

    const exportId = isAll
      ? `EXP-TODOS-${Math.random().toString(36).substring(2, 6).toUpperCase()}`
      : `EXP-${year}-${monthPadded}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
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
    if (!fs.existsSync(exportsDir)) {
      fs.mkdirSync(exportsDir, { recursive: true });
    }

    const zipFileName = isAll
      ? `QualiArchive_Export_Acervo_Completo.zip`
      : `QualiArchive_Export_${year}_${monthPadded}.zip`;
    const zipLocalPath = path.join(exportsDir, `${exportId}_${zipFileName}`);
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

    // Explicit directory entries for Windows File Explorer compatibility
    safeAppend(Buffer.alloc(0), '01_Documentos_por_Obra_e_Grupo/');
    safeAppend(Buffer.alloc(0), '01_Documentos_por_Grupo/');
    safeAppend(Buffer.alloc(0), '02_Documentos_por_Categoria/');
    safeAppend(Buffer.alloc(0), 'arquivos_originais/');

    // 2. Add original files and calculate checksums
    for (const doc of documents) {
      totalSizeBytes += doc.sizeBytes || 0;
      typesCount[doc.documentType] = (typesCount[doc.documentType] || 0) + 1;
      groupsCount[doc.groupName] = (groupsCount[doc.groupName] || 0) + 1;

      // Add subdirectory entry for this document (compatibilidade técnica forense)
      safeAppend(Buffer.alloc(0), `arquivos_originais/${doc.id}/`);

      // Retrieve original file buffer
      const fileData = await storage.getStoredFile(doc.storagePath, doc.storedFileName, doc.id, doc.physicalPath);
      if (fileData?.buffer) {
        const calculatedSha = storage.computeSha256(fileData.buffer);
        if (calculatedSha.toLowerCase() === doc.sha256.toLowerCase()) {
          hashesMatched += 1;
        }

        // 1. Caminho forense para compatibilidade com testes e auditoria técnica
        const relativeZipPath = `arquivos_originais/${doc.id}/${doc.originalFileName}`;
        safeAppend(fileData.buffer, relativeZipPath);
        checksumLines.push(`${calculatedSha}  ${relativeZipPath}`);

        // Include individual metadata.json alongside original file in export
        const docMetadataJson = JSON.stringify(doc, null, 2);
        safeAppend(docMetadataJson, `arquivos_originais/${doc.id}/metadata.json`);

        // 2. Estrutura Amigável Identificada por Obra/Grupo (Solicitada pelo usuário para fácil localização)
        const groupFolder = sanitizeFolderName(doc.groupName || doc.groupId, 'GERAL');
        const docDate = (doc.receivedAt || doc.createdAt || '').slice(0, 10).replace(/[^0-9-]/g, '') || 'sem_data';
        const docYearMonth = docDate.slice(0, 7) || 'geral';
        const docType = sanitizeFolderName(doc.documentType || 'DOCUMENTO_GERAL');

        // Pasta organizada por Obra e Ano/Mês
        const obraZipPath = `01_Documentos_por_Obra_e_Grupo/${groupFolder}/${docYearMonth}/${docDate}_${doc.id}_${doc.originalFileName}`;
        safeAppend(fileData.buffer, obraZipPath);
        safeAppend(docMetadataJson, `01_Documentos_por_Obra_e_Grupo/${groupFolder}/${docYearMonth}/${docDate}_${doc.id}_${doc.originalFileName}.metadados.json`);

        // Compatibilidade de caminho amigável
        const friendlyZipPath = `01_Documentos_por_Grupo/${groupFolder}/${docType}/${docDate}_${doc.id}_${doc.originalFileName}`;
        safeAppend(fileData.buffer, friendlyZipPath);

        // Pasta organizada por Categoria / Tipo de Documento
        const categoryZipPath = `02_Documentos_por_Categoria/${docType}/${groupFolder}_${docDate}_${doc.id}_${doc.originalFileName}`;
        safeAppend(fileData.buffer, categoryZipPath);
      } else {
        checksumLines.push(`${doc.sha256}  arquivos_originais/${doc.id}/${doc.originalFileName} (ARQUIVO_FISICO_NAO_ENCONTRADO)`);
      }
    }

    // Gerar Catálogo Visual e Interativo em HTML na raiz do pacote ZIP
    const htmlRows = documents.map((d: DocumentRecord) => {
      const gFolder = sanitizeFolderName(d.groupName || d.groupId, 'GERAL');
      const dDate = (d.receivedAt || d.createdAt || '').slice(0, 10) || '-';
      const dYearMonth = dDate.slice(0, 7) || 'geral';
      const relLink = `01_Documentos_por_Obra_e_Grupo/${gFolder}/${dYearMonth}/${dDate}_${d.id}_${d.originalFileName}`;
      const sizeFormatted = (d.sizeBytes / 1024).toFixed(1) + ' KB';
      return `<tr>
        <td style="padding:10px; border-bottom:1px solid #e2e8f0; font-weight:bold; color:#0f172a;">${gFolder}</td>
        <td style="padding:10px; border-bottom:1px solid #e2e8f0;">
          <a href="${relLink}" style="color:#059669; font-weight:bold; text-decoration:none;" target="_blank">📄 ${d.originalFileName}</a>
        </td>
        <td style="padding:10px; border-bottom:1px solid #e2e8f0; color:#475569;">${d.documentType || 'Geral'}</td>
        <td style="padding:10px; border-bottom:1px solid #e2e8f0; color:#64748b; font-family:monospace;">${dDate}</td>
        <td style="padding:10px; border-bottom:1px solid #e2e8f0; color:#64748b;">${sizeFormatted}</td>
        <td style="padding:10px; border-bottom:1px solid #e2e8f0; font-family:monospace; font-size:11px; color:#64748b;" title="${d.sha256}">${d.sha256.substring(0, 16)}...</td>
      </tr>`;
    }).join('\n');

    const htmlCatalog = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Catálogo de Documentos - QualiArchive (${exportId})</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background:#f8fafc; color:#1e293b; margin:0; padding:30px; }
    .card { max-width:1100px; margin:0 auto; background:#ffffff; border-radius:12px; box-shadow:0 4px 6px -1px rgba(0,0,0,0.1); overflow:hidden; border:1px solid #e2e8f0; }
    .header { background:#0f172a; color:#ffffff; padding:24px; }
    .header h1 { margin:0 0 6px 0; font-size:20px; }
    .header p { margin:0; font-size:13px; color:#94a3b8; }
    .stats { display:flex; gap:20px; padding:16px 24px; background:#f1f5f9; border-bottom:1px solid #e2e8f0; font-size:13px; font-weight:600; }
    .table-container { padding:24px; overflow-x:auto; }
    table { width:100%; border-collapse:collapse; font-size:13px; text-align:left; }
    th { padding:10px; background:#f8fafc; color:#475569; font-size:11px; text-transform:uppercase; border-bottom:2px solid #cbd5e1; }
    .badge { display:inline-block; padding:2px 8px; border-radius:4px; font-size:11px; font-weight:bold; background:#dcfce7; color:#166534; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>QualiArchive — Catálogo Geral de Documentos Custodiados</h1>
      <p>Pacote de Preservação Digital: <strong>${exportId}</strong> | Competência: <strong>${periodFormatted}</strong> | Gerado em: ${new Date().toLocaleString('pt-BR')}</p>
    </div>
    <div class="stats">
      <span>Total de Documentos: <span class="badge">${documents.length}</span></span>
      <span>Integridade SHA-256: <span class="badge">${hashesMatched} / ${documents.length}</span></span>
      <span>Volume Total: <strong>${(totalSizeBytes / 1024 / 1024).toFixed(2)} MB</strong></span>
    </div>
    <div class="table-container">
      <table>
        <thead>
          <tr>
            <th>Obra / Grupo</th>
            <th>Nome do Arquivo (Clique para Abrir)</th>
            <th>Categoria / Tipo</th>
            <th>Data de Captura</th>
            <th>Tamanho</th>
            <th>Hash SHA-256</th>
          </tr>
        </thead>
        <tbody>
          ${htmlRows || '<tr><td colspan="6" style="padding:20px; text-align:center; color:#94a3b8;">Nenhum documento registrado neste período.</td></tr>'}
        </tbody>
      </table>
    </div>
  </div>
</body>
</html>`;
    safeAppend(htmlCatalog, '00_CATALOGO_VISUAL_DO_PACOTE.html');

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

    // 5. checksums.sha256
    safeAppend(checksumLines.join('\n') + '\n', 'checksums.sha256');

    // 6. README.txt
    const readmeContent = `================================================================================
QUALIARCHIVE — PACOTE DE EXPORTAÇÃO MENSAL E PRESERVAÇÃO DIGITAL
================================================================================
Identificador do Pacote: ${exportId}
Competência / Período:    ${periodFormatted}
Data de Emissão:         ${new Date().toLocaleString('pt-BR')}
Total de Documentos:     ${documents.length}
Volume Total (Bytes):    ${totalSizeBytes} (${(totalSizeBytes / 1024 / 1024).toFixed(2)} MB)
Integridade SHA-256:     ${hashesMatched} de ${documents.length} conferidos com exatidão

CONTEÚDO DO PACOTE:
--------------------------------------------------------------------------------
1. documents.csv
   Planilha analítica completa com todos os metadados arquivísticos dos documentos
   recebidos dos grupos autorizados no WhatsApp.

2. documents.json
   Arquivo de metadados em formato JSON estruturado para importação automatizada
   em sistemas legados de GED, auditoria ou banco de dados.

3. checksums.sha256
   Lista de hashes criptográficos SHA-256 de cada arquivo original para conferência
   forense e verificação de não-repúdio (utilize: sha256sum -c checksums.sha256).

4. 01_Documentos_por_Grupo/
   PASTAS ORGANIZADAS E IDENTIFICADAS POR NOME DO GRUPO (ex: IMPACTO - QUALIDADE)
   e TIPO DE DOCUMENTO (ex: NOTA_FISCAL, RELATORIO_CAMPO), contendo a data e
   o nome amigável do arquivo para localização rápida e intuitiva no computador.

5. arquivos_originais/
   Pasta técnica de custódia forense contendo os arquivos brutos recebidos via WhatsApp,
   indexados por ID interno (DOC-XXXX) e metadados JSON individuais.

REGRAS DE CONFORMIDADE E EXCLUSÃO:
--------------------------------------------------------------------------------
Antes de qualquer exclusão de documento da base operacional, este pacote deve ser
validado integralmente, conferindo quantidade de registros e hashes criptográficos.
As operações de exclusão de metadados (Firestore) e exclusão física (Storage) são
estritamente independentes.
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

    const stat = fs.statSync(zipPhysicalPath);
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
      zip = new AdmZip(zipPhysicalPath);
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
    if (checksumsText === null || checksumsText === undefined) {
      missingEntries.push('checksums.sha256 (não legível)');
    }

    // Validar README.txt
    const readmeText = zip.readAsText('README.txt');
    if (!readmeText || !readmeText.trim()) {
      missingEntries.push('README.txt (vazio)');
    }

    // Validar cada documento esperado
    let hashesMatched = 0;
    for (const doc of expectedDocuments) {
      const originalPath = `arquivos_originais/${doc.id}/${doc.originalFileName}`;
      const metaPath = `arquivos_originais/${doc.id}/metadata.json`;

      if (!entryNames.has(originalPath)) {
        missingEntries.push(originalPath);
      } else {
        const fileBuffer = zip.readFile(originalPath);
        if (fileBuffer) {
          const sha = crypto.createHash('sha256').update(fileBuffer).digest('hex');
          if (sha.toLowerCase() === doc.sha256.toLowerCase()) {
            hashesMatched++;
          } else {
            return {
              valid: false,
              entriesCount: entries.length,
              entries: Array.from(entryNames),
              missingEntries,
              hashesMatched,
              error: `Hash do arquivo '${originalPath}' dentro do ZIP (${sha.substring(0, 8)}...) diverge do documento registrado (${doc.sha256.substring(0, 8)}...).`,
            };
          }
        }
      }

      if (!entryNames.has(metaPath)) {
        missingEntries.push(metaPath);
      }
    }

    if (missingEntries.length > 0) {
      return {
        valid: false,
        entriesCount: entries.length,
        entries: Array.from(entryNames),
        missingEntries,
        hashesMatched,
        error: `Arquivos esperados ausentes no ZIP: ${missingEntries.join(', ')}`,
      };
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
   * Resolves the exact physical file path on disk with resilient fallbacks.
   */
  public getPhysicalZipPath(exportId: string, zipFileName?: string): string | null {
    try {
      const cleanId = (exportId || '').trim();
      const searchDirs = [
        this.getExportsDir(),
        path.join(process.cwd(), 'data/exports'),
        path.join(process.cwd(), 'exports'),
      ];

      for (const dir of searchDirs) {
        if (!fs.existsSync(dir)) continue;

        // 1. Caminho exato com ${cleanId}_${zipFileName}
        if (zipFileName) {
          const exactCandidate = path.join(dir, `${cleanId}_${zipFileName}`);
          if (fs.existsSync(exactCandidate) && fs.statSync(exactCandidate).isFile()) {
            return exactCandidate;
          }
          const directCandidate = path.join(dir, zipFileName);
          if (fs.existsSync(directCandidate) && fs.statSync(directCandidate).isFile()) {
            return directCandidate;
          }
        }

        // 2. Busca por arquivos no diretório
        const files = fs.readdirSync(dir);

        // 2a. Busca estrita por prefixo delimitado `${cleanId}_`
        const prefixMatch = files.find((f) => f.startsWith(`${cleanId}_`) && f.endsWith('.zip'));
        if (prefixMatch) {
          const matchPath = path.join(dir, prefixMatch);
          if (fs.existsSync(matchPath) && fs.statSync(matchPath).isFile()) {
            return matchPath;
          }
        }

        // 2b. Busca case-insensitive contendo o cleanId
        const broadMatch = files.find((f) => f.toLowerCase().includes(cleanId.toLowerCase()) && f.endsWith('.zip'));
        if (broadMatch) {
          const matchPath = path.join(dir, broadMatch);
          if (fs.existsSync(matchPath) && fs.statSync(matchPath).isFile()) {
            return matchPath;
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

    let exp = db.getExportById(rawId);
    if (!exp) {
      // Busca resiliente: case-insensitive ou por substring nos pacotes registrados
      const allExports = db.getExports();
      exp = allExports.find(
        (e) =>
          e.id.toLowerCase() === rawId.toLowerCase() ||
          e.id.includes(rawId) ||
          rawId.includes(e.id)
      );
    }

    const downloadFileName = exp?.zipFileName || `QualiArchive_Export_${rawId}.zip`;
    let physicalPath = exportService.getPhysicalZipPath(rawId, exp?.zipFileName);

    // Fallback: se não encontrou pelo ID do banco, inspeciona o diretório de exports
    if (!physicalPath || !fs.existsSync(physicalPath)) {
      const exportsDir = exportService.getExportsDir();
      if (fs.existsSync(exportsDir)) {
        const files = fs.readdirSync(exportsDir);
        const matched = files.find(
          (f) => f.toLowerCase().includes(rawId.toLowerCase()) && f.endsWith('.zip')
        );
        if (matched) {
          physicalPath = path.join(exportsDir, matched);
        }
      }
    }

    if (!physicalPath || !fs.existsSync(physicalPath)) {
      console.error(`[Export] physical file not found id=${rawId}`);
      res.status(404).json({
        error: 'Arquivo ZIP não encontrado no disco local. Gere novamente o pacote de exportação.',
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
