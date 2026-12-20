import crypto from 'crypto';
import { ServiceReportRecord } from './types';
import { parseServiceReport, baseFromText } from './serviceReportParser';

/**
 * Pacote exportável QualiArchive -> Passagem de Serviço (sem integração
 * direta, decisão do Fabio em 19/12/2026). Formato simples e versionado:
 * um JSON com os registros normalizados, o texto bruto original (para o
 * leitor inteligente da Passagem reprocessar se quiser) e as referências
 * aos documentos já arquivados no Drive. Importável/colável depois.
 *
 * Contrato com a tela "Importar pacote QualiArchive" da Passagem
 * (validado no teste do Fabio em 20/12/2026): o envelope precisa de
 * `schema: 'qualiarchive-passagem-v1'` e `items: [...]`; cada item precisa
 * de `idempotencyKey` e `originalText`. `format`/`records`/`rawText` são
 * mantidos como aliases para não quebrar consumidores antigos.
 */
export const SERVICE_REPORT_PACKAGE_FORMAT = 'qualiarchive-passagem-v1';

export interface ServiceReportPackageItem {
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
  /** Alias exigido pela Passagem (mesmo conteúdo de rawText). */
  originalText: string;
  /** true quando há pontos a conferir (status REVISAO ou issues). */
  uncertain: boolean;
  /** Motivos da incerteza (mesmo conteúdo de issues). */
  warnings: string[];
  motivosIncerteza: string[];
  /** Campos achatados nos nomes que a Passagem usa; null = não lido. */
  os: string | null;
  base: string | null;
  empresa: string | null;
  matricula: string | null;
  data: string | null;
  voo: string | null;
  tipoAc: string | null;
  origem: string | null;
  destino: string | null;
  posicao: string | null;
  combustivelKg: number | null;
  tipoCheck: string | null;
  /** PERNOITE ou TRANSITO, quando lido. */
  periodoServico: string | null;
  entradaReal: string | null;
  saidaReal: string | null;
  pouso: string | null;
  decolagem: string | null;
  teamNames: string[];
  teamOvertimeMinutes: number | null;
  /** Documentos da mesma OS/HILs já arquivados (caminho no Drive). */
  linkedDocuments: ServiceReportRecord['linkedDocuments'];
}

export interface ServiceReportPackage {
  /** Nome exigido pela Passagem. */
  schema: typeof SERVICE_REPORT_PACKAGE_FORMAT;
  /** Alias histórico de schema. */
  format: typeof SERVICE_REPORT_PACKAGE_FORMAT;
  /** Determinístico: mesmo conjunto de registros = mesmo id (dedupe no Drive e na Passagem). */
  packageId: string;
  generatedAt: string;
  source: 'QualiArchive';
  count: number;
  counts: { pendenteEnvio: number; revisao: number };
  /** Nome exigido pela Passagem. */
  items: ServiceReportPackageItem[];
  /** Alias histórico de items (mesma lista). */
  records: ServiceReportPackageItem[];
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

function toItem(r: ServiceReportRecord): ServiceReportPackageItem {
  // Reprocessa o texto bruto com o parser atual: registros capturados com
  // parser antigo saem corrigidos no pacote, sem recapturar do grupo.
  const reparsed = parseServiceReport(r.rawText);
  const { rawText: _raw, issues: _iss, ...fresh } = reparsed;
  const n = {
    ...((r.payload ?? {}) as Record<string, unknown>),
    ...(reparsed.isServiceReport ? fresh : {}),
  } as Record<string, unknown>;
  const issues = reparsed.isServiceReport ? reparsed.issues : r.issues;
  const technicians = Array.isArray(n.technicians) ? n.technicians : [];
  return {
    idempotencyKey: r.idempotencyKey,
    status: r.status,
    receivedAt: r.receivedAt,
    groupName: r.groupName,
    senderName: r.senderName,
    normalized: n,
    issues,
    rawText: r.rawText,
    originalText: r.rawText,
    uncertain: issues.length > 0,
    warnings: issues,
    motivosIncerteza: issues,
    os: str(n.serviceOrder) ?? r.serviceOrder,
    base: str(n.base) ?? baseFromText(r.groupName),
    empresa: str(n.operator),
    matricula: str(n.registration) ?? r.registration,
    data: str(n.date) ?? r.reportDate,
    voo: str(n.flight),
    tipoAc: str(n.aircraftType),
    origem: str(n.origin),
    destino: str(n.destination),
    posicao: str(n.position),
    combustivelKg: typeof n.fuelKg === 'number' ? n.fuelKg : null,
    tipoCheck: str(n.checkType),
    periodoServico: str(n.servicePeriod),
    entradaReal: str(n.entryTime),
    saidaReal: str(n.exitTime),
    pouso: str(n.landingTime),
    decolagem: str(n.takeoffTime),
    teamNames: technicians
      .map((t) => str((t as Record<string, unknown>)?.name))
      .filter((name): name is string => !!name),
    teamOvertimeMinutes: typeof n.overtimeMinutes === 'number' ? n.overtimeMinutes : null,
    linkedDocuments: r.linkedDocuments,
  };
}

export function buildServiceReportPackage(
  records: ServiceReportRecord[],
  generatedAt = new Date().toISOString()
): ServiceReportPackage {
  const packageId = crypto
    .createHash('sha256')
    .update('parser-v5\n' + records.map((rec) => `${rec.idempotencyKey}:${rec.status}`).sort().join('\n'))
    .digest('hex')
    .slice(0, 16);
  const items = records.map(toItem);
  return {
    schema: SERVICE_REPORT_PACKAGE_FORMAT,
    format: SERVICE_REPORT_PACKAGE_FORMAT,
    packageId,
    generatedAt,
    source: 'QualiArchive',
    count: records.length,
    counts: {
      pendenteEnvio: records.filter((rec) => rec.status === 'PENDENTE_ENVIO').length,
      revisao: records.filter((rec) => rec.status === 'REVISAO').length,
    },
    items,
    records: items,
  };
}

export function serviceReportPackageFileName(generatedAt = new Date()): string {
  const stamp = generatedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `qualiarchive-passagem-${stamp}.json`;
}
