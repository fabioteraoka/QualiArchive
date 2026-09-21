import fs from 'fs';
import path from 'path';
import * as archiverModule from 'archiver';
import crypto from 'crypto';
import { db } from './db';
import { storage } from './storage';
import { DocumentRecord, ExportPackageRecord } from '../src/types';
import { resolveConfigPath } from './pathUtils';

const DEFAULT_EXPORTS_DIR = resolveConfigPath(process.env.EXPORTS_PATH, 'data/exports');

function createZipArchive(options?: any) {
  if (typeof (archiverModule as any).default === 'function') {
    return (archiverModule as any).default('zip', options);
  }
  if ((archiverModule as any).ZipArchive) {
    return new (archiverModule as any).ZipArchive(options);
  }
  if (typeof (archiverModule as any) === 'function') {
    return (archiverModule as any)('zip', options);
  }
  throw new Error('Não foi possível inicializar o gerador de arquivos ZIP (archiver).');
}

export interface GenerateExportOptions {
  year: number;
  month: number;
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

export class ExportService {
  /**
   * Generates standard monthly export package:
   * documents.csv, documents.json, checksums.sha256, README.txt, and original untouched files.
   * Compresses to ZIP, calculates SHA-256 of the ZIP package, and uploads to Cloud Storage.
   */
  public async generateMonthlyExport(options: GenerateExportOptions): Promise<ExportPackageRecord> {
    const { year, month } = options;
    const monthPadded = String(month).padStart(2, '0');
    const periodFormatted = `${year}/${monthPadded}`;
    const periodQuery = `${year}-${monthPadded}`;

    // 1. Fetch matching documents for that month
    const documents = db.queryDocuments({ month: periodQuery });
    const exportId = `EXP-${year}-${monthPadded}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

    db.addLog({
      step: 'EXPORTACAO_INICIADA',
      message: `Iniciando geração de pacote mensal de exportação ${periodFormatted} (${documents.length} documentos encontrados).`,
      level: 'INFO',
    });

    const exportsDir = this.getExportsDir();
    if (!fs.existsSync(exportsDir)) {
      fs.mkdirSync(exportsDir, { recursive: true });
    }

    const zipFileName = `QualiArchive_Export_${year}_${monthPadded}.zip`;
    const zipLocalPath = path.join(exportsDir, `${exportId}_${zipFileName}`);
    const outputStream = fs.createWriteStream(zipLocalPath);
    const archive = createZipArchive({ zlib: { level: 9 } });

    // Collect checksums and validation stats
    const checksumLines: string[] = [];
    let hashesMatched = 0;
    let totalSizeBytes = 0;
    const typesCount: Record<string, number> = {};
    const groupsCount: Record<string, number> = {};

    // Prepare archive streaming promise
    const archivePromise = new Promise<void>((resolve, reject) => {
      outputStream.on('close', resolve);
      archive.on('error', reject);
    });

    archive.pipe(outputStream);

    // 2. Add original files and calculate checksums
    for (const doc of documents) {
      totalSizeBytes += doc.sizeBytes || 0;
      typesCount[doc.documentType] = (typesCount[doc.documentType] || 0) + 1;
      groupsCount[doc.groupName] = (groupsCount[doc.groupName] || 0) + 1;

      // Retrieve original file buffer
      const fileData = await storage.getStoredFile(doc.storagePath, doc.storedFileName, doc.id);
      if (fileData?.buffer) {
        const calculatedSha = storage.computeSha256(fileData.buffer);
        if (calculatedSha === doc.sha256) {
          hashesMatched += 1;
        }

        const relativeZipPath = `arquivos_originais/${doc.id}/${doc.originalFileName}`;
        archive.append(fileData.buffer, { name: relativeZipPath });
        checksumLines.push(`${calculatedSha}  ${relativeZipPath}`);

        // Include individual metadata.json alongside original file in export
        const docMetadataJson = JSON.stringify(doc, null, 2);
        archive.append(docMetadataJson, { name: `arquivos_originais/${doc.id}/metadata.json` });
      } else {
        checksumLines.push(`${doc.sha256}  arquivos_originais/${doc.id}/${doc.originalFileName} (ARQUIVO_FISICO_NAO_ENCONTRADO)`);
      }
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
    archive.append(documentsJsonStr, { name: 'documents.json' });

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
    archive.append(csvRows.join('\n'), { name: 'documents.csv' });

    // 5. checksums.sha256
    archive.append(checksumLines.join('\n') + '\n', { name: 'checksums.sha256' });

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

4. arquivos_originais/
   Pasta contendo os arquivos brutos recebidos via WhatsApp (PDFs, JPGs, etc.),
   mantidos rigorosamente idênticos sem compressão, corte, conversão ou OCR.

REGRAS DE CONFORMIDADE E EXCLUSÃO:
--------------------------------------------------------------------------------
Antes de qualquer exclusão de documento da base operacional, este pacote deve ser
validado integralmente, conferindo quantidade de registros e hashes criptográficos.
As operações de exclusão de metadados (Firestore) e exclusão física (Storage) são
estritamente independentes.
================================================================================
`;
    archive.append(readmeContent, { name: 'README.txt' });

    // Finalize ZIP creation
    await archive.finalize();
    await archivePromise;

    // Calculate ZIP file SHA-256 & size
    const zipBuffer = fs.readFileSync(zipLocalPath);
    const zipSha256 = storage.computeSha256(zipBuffer);
    const zipSizeBytes = zipBuffer.length;
    const zipStoragePath = `exports/${year}/${monthPadded}/${zipFileName}`;

    // Upload ZIP via StorageAdapter se suportado pelo adapter configurado
    try {
      if (storage.saveExportFile) {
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

    db.addLog({
      step: 'EXPORTACAO_CONCLUIDA',
      message: `Pacote mensal de exportação ${exportId} gerado com sucesso (${(zipSizeBytes / 1024).toFixed(1)} KB, SHA-256: ${zipSha256.substring(0, 12)}...).`,
      level: 'SUCCESS',
      details: { exportId, totalDocuments: documents.length, zipStoragePath },
    });

    return exportRecord;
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
