import crypto from 'crypto';
import { ServiceReportRecord } from './types';

/**
 * Pacote exportável QualiArchive -> Passagem de Serviço (sem integração
 * direta, decisão do Fabio em 19/12/2026). Formato simples e versionado:
 * um JSON com os registros normalizados, o texto bruto original (para o
 * leitor inteligente da Passagem reprocessar se quiser) e as referências
 * aos documentos já arquivados no Drive. Importável/colável depois.
 */
export const SERVICE_REPORT_PACKAGE_FORMAT = 'qualiarchive-passagem-v1';

export interface ServiceReportPackage {
  format: typeof SERVICE_REPORT_PACKAGE_FORMAT;
  /** Determinístico: mesmo conjunto de registros = mesmo id (dedupe no Drive e na Passagem). */
  packageId: string;
  generatedAt: string;
  source: 'QualiArchive';
  count: number;
  counts: { pendenteEnvio: number; revisao: number };
  records: {
    idempotencyKey: string;
    status: ServiceReportRecord['status'];
    receivedAt: string;
    groupName: string;
    senderName: string;
    /** Campos normalizados pelo parser do QualiArchive. */
    normalized: Record<string, unknown>;
    issues: string[];
    /** Texto original como veio do grupo. */
    rawText: string;
    /** Documentos da mesma OS/HILs já arquivados (caminho no Drive). */
    linkedDocuments: ServiceReportRecord['linkedDocuments'];
  }[];
}

export function buildServiceReportPackage(
  records: ServiceReportRecord[],
  generatedAt = new Date().toISOString()
): ServiceReportPackage {
  const packageId = crypto
    .createHash('sha256')
    .update(records.map((rec) => `${rec.idempotencyKey}:${rec.status}`).sort().join('\n'))
    .digest('hex')
    .slice(0, 16);
  return {
    format: SERVICE_REPORT_PACKAGE_FORMAT,
    packageId,
    generatedAt,
    source: 'QualiArchive',
    count: records.length,
    counts: {
      pendenteEnvio: records.filter((rec) => rec.status === 'PENDENTE_ENVIO').length,
      revisao: records.filter((rec) => rec.status === 'REVISAO').length,
    },
    records: records.map((r) => ({
      idempotencyKey: r.idempotencyKey,
      status: r.status,
      receivedAt: r.receivedAt,
      groupName: r.groupName,
      senderName: r.senderName,
      normalized: r.payload,
      issues: r.issues,
      rawText: r.rawText,
      linkedDocuments: r.linkedDocuments,
    })),
  };
}

export function serviceReportPackageFileName(generatedAt = new Date()): string {
  const stamp = generatedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `qualiarchive-passagem-${stamp}.json`;
}
