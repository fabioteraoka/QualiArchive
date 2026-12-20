/**
 * Leitura dos textos estruturados que os mecânicos mandam nos grupos
 * (ex.: "OS: VCP9466/26 / MATRÍCULA CS-TSW / HILs ABERTAS ...").
 *
 * Escopo deliberado: captura, detecção, normalização dos campos-chave,
 * idempotência e ligação com os documentos arquivados da mesma OS.
 * A interpretação completa (catálogos de bases/empresas/mecânicos, tasks,
 * horas extras, revisão) já existe na Passagem de Serviço
 * (src/utils/handoverTextParser.ts, parseHandoverFromText) — este módulo
 * NÃO duplica aquelas regras; ele entrega o texto bruto + campos-chave
 * normalizados na fila de envio, para a Passagem importar e revisar.
 * Ver docs/leitura-textos-passagem-servico.md.
 *
 * Sem IA externa, sem dependência nova. Campo incerto/ausente é marcado
 * em `issues`, nunca chutado.
 */

export interface ServiceReportTechnician {
  name: string;
  role: string | null;
}

export interface ServiceReportOil {
  engine: number;
  quarts: number;
}

export interface ParsedServiceReport {
  /** true quando o texto tem cara de relatório de atendimento (não conversa). */
  isServiceReport: boolean;
  /** Pontos de evidência da detecção (OS, matrícula, voo, HIL...). */
  detectionScore: number;
  operator: string | null;
  serviceOrder: string | null;
  /** AAAA-MM-DD */
  date: string | null;
  registration: string | null;
  aircraftType: string | null;
  flight: string | null;
  origin: string | null;
  destination: string | null;
  fuelKg: number | null;
  position: string | null;
  /** HH:MM */
  landingTime: string | null;
  /** HH:MM */
  takeoffTime: string | null;
  checkType: string | null;
  report: string | null;
  action: string | null;
  tools: string | null;
  technicians: ServiceReportTechnician[];
  oil: ServiceReportOil[];
  openHils: string[];
  closedHils: string[];
  /** Campos ausentes/incertos para revisão humana. */
  issues: string[];
  rawText: string;
}

const MONTHS: Record<string, number> = {
  JAN: 1, FEV: 2, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAI: 5, MAY: 5,
  JUN: 6, JUL: 7, AGO: 8, AUG: 8, SET: 9, SEP: 9, OUT: 10, OCT: 10,
  NOV: 11, DEZ: 12, DEC: 12,
};

function ascii(s: string): string {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
}

function isNil(v: string): boolean {
  const n = ascii(v).replace(/[.\-_:;]/g, '').trim();
  return !n || ['NIL', 'NILL', 'NULL', 'NONE', 'NA', 'N/A', 'NADA', 'NENHUM', 'NENHUMA', '-'].includes(n);
}

/** "75T" -> 75000; "75.000 KG"/"75000KG" -> 75000; "75,5T" -> 75500. Sem unidade e <=200: incerto. */
function parseFuel(raw: string, issues: string[]): number | null {
  const m = ascii(raw).match(/([\d.,]+)\s*(T|TON|TONS|KG|KGS)?/);
  if (!m) { issues.push(`combustível ilegível: "${raw.trim()}"`); return null; }
  let num = m[1];
  // 75.000 = milhar; 75,5 / 75.5 = decimal
  if (/^\d{1,3}(\.\d{3})+$/.test(num)) num = num.replace(/\./g, '');
  else num = num.replace(',', '.');
  const value = Number(num);
  if (!Number.isFinite(value) || value <= 0) { issues.push(`combustível inválido: "${raw.trim()}"`); return null; }
  const unit = m[2];
  if (unit === 'T' || unit === 'TON' || unit === 'TONS') return Math.round(value * 1000);
  if (unit === 'KG' || unit === 'KGS') return Math.round(value);
  if (value > 1000) return Math.round(value); // só faz sentido em kg
  issues.push(`combustível sem unidade (T ou kg?): "${raw.trim()}"`);
  return null;
}

function parseDate(raw: string, issues: string[]): string | null {
  const n = ascii(raw);
  let m = n.match(/(\d{1,2})[\/\-. ]([A-Z]{3,})[\/\-. ](\d{2,4})/);
  if (m && MONTHS[m[2].slice(0, 3)]) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return isoDate(year, MONTHS[m[2].slice(0, 3)], Number(m[1]), raw, issues);
  }
  m = n.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return isoDate(year, Number(m[2]), Number(m[1]), raw, issues);
  }
  issues.push(`data ilegível: "${raw.trim()}"`);
  return null;
}

function isoDate(y: number, mo: number, d: number, raw: string, issues: string[]): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    issues.push(`data inválida: "${raw.trim()}"`);
    return null;
  }
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseTime(raw: string, label: string, issues: string[]): string | null {
  const m = raw.match(/(\d{1,2})[:hH.](\d{2})/) || raw.match(/\b(\d{2})(\d{2})\s*Z?\b/);
  if (!m) { issues.push(`${label} ilegível: "${raw.trim()}"`); return null; }
  const h = Number(m[1]); const min = Number(m[2]);
  if (h > 23 || min > 59) { issues.push(`${label} inválido: "${raw.trim()}"`); return null; }
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "234/26 - C187/26" -> ["234/26","C187/26"]; "C 187 26" -> "C187/26". NIL -> []. */
function parseHils(raw: string): string[] {
  if (isNil(raw)) return [];
  const out: string[] = [];
  const re = /([A-Z]?\s?\d{2,6})\s*\/\s*(\d{2})|\b([A-Z])\s+(\d{2,6})\s+(\d{2})\b/g;
  let m: RegExpExecArray | null;
  const text = ascii(raw);
  while ((m = re.exec(text))) {
    if (m[1]) out.push(`${m[1].replace(/\s+/g, '')}/${m[2]}`);
    else out.push(`${m[3]}${m[4]}/${m[5]}`);
  }
  return out;
}

function parseOil(raw: string): ServiceReportOil[] {
  const out: ServiceReportOil[] = [];
  const re = /ENG(?:INE)?\s*(\d)\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*(?:QT|QTS|QUARTS?)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    out.push({ engine: Number(m[1]), quarts: Number(m[2].replace(',', '.')) });
  }
  if (out.length === 0) {
    // "1: 3QT 2: 4QT"
    const re2 = /\b(\d)\s*:\s*(\d+(?:[.,]\d+)?)\s*QT/gi;
    while ((m = re2.exec(raw))) out.push({ engine: Number(m[1]), quarts: Number(m[2].replace(',', '.')) });
  }
  return out.sort((a, b) => a.engine - b.engine);
}

type Field =
  | 'operator' | 'serviceOrder' | 'date' | 'registration' | 'aircraftType'
  | 'flight' | 'route' | 'origin' | 'destination' | 'fuel' | 'position'
  | 'landing' | 'takeoff' | 'check' | 'report' | 'action' | 'tools'
  | 'technician' | 'oil' | 'openHils' | 'closedHils';

const LABELS: [RegExp, Field][] = [
  [/^(EMPRESA|CIA|AIRLINE|OPERADOR|OPERATOR)$/, 'operator'],
  [/^(OS|O\.S\.?|ORDEM(?: DE SERVICO)?|WO|WORK ?ORDER)$/, 'serviceOrder'],
  [/^(DATA|DATE|DIA)$/, 'date'],
  [/^(MATRICULA|PREFIXO|REG(?:ISTRATION)?|ACFT|TAIL)$/, 'registration'],
  [/^(A\/C|AC|TIPO(?: A\/C| AC| AERONAVE)?|AIRCRAFT|EQUIPAMENTO)$/, 'aircraftType'],
  [/^(VOO|FLT|FLIGHT)$/, 'flight'],
  [/^(ORIG\/DEST|ORIGEM\/DESTINO|ROTA|ROUTE)$/, 'route'],
  [/^(ORIGEM|ORIG|FROM|DEP(?:ARTURE)?)$/, 'origin'],
  [/^(DESTINO|DEST|TO|ARR(?:IVAL)?)$/, 'destination'],
  [/^(COMB(?:USTIVEL)?(?: KG)?|FUEL(?: KG)?|COMB KG)$/, 'fuel'],
  [/^(POSICAO|POS|GATE|STAND|BOX|POSITION)$/, 'position'],
  [/^(POUSO|LANDING|ATA|ON BLOCK|CHEGADA)$/, 'landing'],
  [/^(DECOLOU|DECOLAGEM|TAKE ?OFF|ATD|ETD|SAIDA VOO)$/, 'takeoff'],
  [/^(CHECK|CHK|TIPO CHECK|INSPECAO)$/, 'check'],
  [/^(REPORT|REPORTE|DISCREPANCIA|DEFEITO)$/, 'report'],
  [/^(ACTION|ACAO|CORRECAO)$/, 'action'],
  [/^(TOOLS|FERRAMENTAS|MATERIAL)$/, 'tools'],
  [/^(TEC(?:NICO)?\s*\d*|MEC(?:ANICO)?\s*\d*|EQUIPE|TEAM)$/, 'technician'],
  [/^(OLEO|OIL|ENG OIL|OLEO MOTOR(?:ES)?)$/, 'oil'],
  [/^HILS? ABERTAS?$/, 'openHils'],
  [/^HILS? (ENCERRADAS?|FECHADAS?|CLOSED)$/, 'closedHils'],
];

function labelField(label: string): Field | null {
  const n = ascii(label).replace(/\s+/g, ' ');
  for (const [re, field] of LABELS) if (re.test(n)) return field;
  return null;
}

/** Separa "ROTULO....:- valor", "ROTULO: valor", "ROTULO - valor", "ROTULO valor". */
function splitLabelValue(line: string): { field: Field; value: string } | null {
  const m = line.match(/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9\/ ]{0,24}?)\s*(?:[.\-_:;]*[:\-]|\.{2,})\s*(.+)$/);
  if (m) {
    const field = labelField(m[1]);
    if (field) return { field, value: m[2].trim() };
  }
  // Sem separador: "DATA 18/DEC/2026", "POUSO 21:16"
  const m2 = line.match(/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\/ ]{0,20}?)\s{1,3}(\S.*)$/);
  if (m2) {
    const field = labelField(m2[1]);
    if (field) return { field, value: m2[2].trim() };
  }
  return null;
}

export function parseServiceReport(rawText: string): ParsedServiceReport {
  const issues: string[] = [];
  const r: ParsedServiceReport = {
    isServiceReport: false, detectionScore: 0,
    operator: null, serviceOrder: null, date: null, registration: null,
    aircraftType: null, flight: null, origin: null, destination: null,
    fuelKg: null, position: null, landingTime: null, takeoffTime: null,
    checkType: null, report: null, action: null, tools: null,
    technicians: [], oil: [], openHils: [], closedHils: [],
    issues, rawText,
  };

  const lines = (rawText || '').replace(/\r\n/g, '\n').split('\n')
    .flatMap((l) => l.split(/\s*;\s*/)).map((l) => l.trim()).filter(Boolean);

  let lastTechnician: ServiceReportTechnician | null = null;

  lines.forEach((line, idx) => {
    const pair = splitLabelValue(line);
    if (!pair) {
      // Linha solta após TECn: papel do técnico ("Atendimento").
      if (lastTechnician && !lastTechnician.role && line.length <= 40) {
        lastTechnician.role = line;
        lastTechnician = null;
        return;
      }
      // Primeira linha sem rótulo com cara de operadora ("EUROATLANTIC/IMPACTO AVIATION").
      if (idx === 0 && !r.operator && /[A-Z]{3,}/.test(ascii(line)) && !/\d{2}:\d{2}/.test(line)) {
        r.operator = line;
      }
      return;
    }
    const { field, value } = pair;
    if (field !== 'technician') lastTechnician = null;
    switch (field) {
      case 'operator': r.operator = isNil(value) ? null : value; break;
      case 'serviceOrder': {
        const m = ascii(value).match(/([A-Z]{2,4}\s?\d{3,6}(?:\/\d{2,4})?|\d{3,6}\/\d{2,4})/);
        r.serviceOrder = m ? m[1].replace(/\s+/g, '') : (isNil(value) ? null : ascii(value));
        break;
      }
      case 'date': r.date = isNil(value) ? null : parseDate(value, issues); break;
      case 'registration': {
        const m = ascii(value).match(/\b([A-Z]{1,2}-[A-Z]{3,5}|[A-Z]{2}[A-Z]{3})\b/);
        r.registration = m ? m[1] : null;
        if (!m && !isNil(value)) issues.push(`matrícula ilegível: "${value}"`);
        break;
      }
      case 'aircraftType': r.aircraftType = isNil(value) ? null : ascii(value).replace(/\s+/g, ''); break;
      case 'flight': {
        const m = ascii(value).match(/\b([A-Z]{2}\s?\d{3,4}[A-Z]?)\b/);
        r.flight = m ? m[1].replace(/\s+/g, '') : null;
        if (!m && !isNil(value)) issues.push(`voo ilegível: "${value}"`);
        break;
      }
      case 'route': {
        const m = ascii(value).match(/\b([A-Z]{3})\s*[\/\->]+\s*([A-Z]{3})\b/);
        if (m) { r.origin = m[1]; r.destination = m[2]; }
        else if (!isNil(value)) issues.push(`rota ilegível: "${value}"`);
        break;
      }
      case 'origin': { const m = ascii(value).match(/\b([A-Z]{3})\b/); r.origin = m ? m[1] : null; break; }
      case 'destination': { const m = ascii(value).match(/\b([A-Z]{3})\b/); r.destination = m ? m[1] : null; break; }
      case 'fuel': r.fuelKg = isNil(value) ? null : parseFuel(value, issues); break;
      case 'position': r.position = isNil(value) ? null : ascii(value).split(/\s+/)[0]; break;
      case 'landing': r.landingTime = isNil(value) ? null : parseTime(value, 'pouso', issues); break;
      case 'takeoff': r.takeoffTime = isNil(value) ? null : parseTime(value, 'decolagem', issues); break;
      case 'check': r.checkType = isNil(value) ? null : ascii(value).split(/\s+/)[0]; break;
      case 'report': r.report = isNil(value) ? null : value; break;
      case 'action': r.action = isNil(value) ? null : value; break;
      case 'tools': r.tools = isNil(value) ? null : value; break;
      case 'technician': {
        if (isNil(value)) break;
        const [namePart, rolePart] = value.split(/\s+[-–]\s+/);
        const tech: ServiceReportTechnician = {
          name: namePart.trim(),
          role: rolePart ? rolePart.trim() : null,
        };
        r.technicians.push(tech);
        lastTechnician = tech.role ? null : tech;
        break;
      }
      case 'oil': r.oil = parseOil(value); break;
      case 'openHils': r.openHils = parseHils(value); break;
      case 'closedHils': r.closedHils = parseHils(value); break;
    }
  });

  // Detecção: conversa comum não acumula OS + matrícula/voo/HIL/check.
  let score = 0;
  if (r.serviceOrder) score += 3;
  if (r.registration) score += 2;
  if (r.flight) score += 1;
  if (r.date) score += 1;
  if (r.openHils.length || r.closedHils.length) score += 1;
  if (r.checkType) score += 1;
  if (r.landingTime || r.takeoffTime) score += 1;
  r.detectionScore = score;
  r.isServiceReport = score >= 5 && !!r.serviceOrder;

  if (r.isServiceReport) {
    if (!r.date) issues.push('data ausente');
    if (!r.registration) issues.push('matrícula ausente');
    if (!r.flight) issues.push('voo ausente');
  }
  return r;
}

/**
 * Chave de idempotência: mesma OS + data + matrícula = mesmo atendimento,
 * mesmo se o texto for reenviado com formatação diferente.
 * Sem os três campos, cai para o messageId (não deduplica por conteúdo).
 */
export function serviceReportIdempotencyKey(
  parsed: ParsedServiceReport,
  messageId: string
): string {
  if (parsed.serviceOrder && parsed.date && parsed.registration) {
    return `os:${parsed.serviceOrder}|${parsed.date}|${parsed.registration}`;
  }
  return `msg:${messageId}`;
}

/** Termos para ligar documentos arquivados: número da OS e códigos HIL. */
export function serviceReportDocumentTerms(parsed: ParsedServiceReport): string[] {
  const terms = new Set<string>();
  const osDigits = parsed.serviceOrder?.match(/(\d{3,6})/)?.[1];
  if (osDigits) terms.add(osDigits);
  for (const hil of [...parsed.openHils, ...parsed.closedHils]) {
    const digits = hil.match(/(\d{2,6})/)?.[1];
    if (digits) terms.add(digits);
  }
  return [...terms];
}
