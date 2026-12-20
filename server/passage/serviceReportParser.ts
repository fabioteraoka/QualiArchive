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
  /** Horários grudados no nome ("PETRELLA 10:00 /15:00"), quando lidos. */
  startTime?: string;
  endTime?: string;
  /** "HE 2:00" -> 120. */
  overtimeMinutes?: number;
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
  /** Prestadora após a barra ("AVION EXPRESS/IMPACTO AVIATION" -> IMPACTO AVIATION). */
  provider: string | null;
  /** Base operacional: rótulo BASE ou prefixo conhecido da OS (VCP9466 -> VCP). */
  base: string | null;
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
  /** Entrada/saída do turno: rótulo próprio ou menor/maior horário da equipe. */
  entryTime: string | null;
  exitTime: string | null;
  /** Soma dos "HE" da equipe, em minutos. */
  overtimeMinutes: number | null;
  checkType: string | null;
  /** Período do serviço: PERNOITE (aeronave pernoita) ou TRANSITO. */
  servicePeriod: 'PERNOITE' | 'TRANSITO' | null;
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


/** "PERNOITE"/"PNT" e "TRANSITO"/"TRANSIT" são o período do serviço, não valor ilegível. */
function periodOf(value: string): 'PERNOITE' | 'TRANSITO' | null {
  const n = ascii(value);
  if (/\b(PERNOITE|PNT)\b/.test(n)) return 'PERNOITE';
  if (/\b(TRANSITO|TRANSIT)\b/.test(n)) return 'TRANSITO';
  return null;
}

/** Bases conhecidas: só derivamos base de prefixo de OS/grupo se estiver aqui. */
export const KNOWN_BASES = new Set([
  'GRU','VCP','GIG','SDU','CGH','BSB','REC','FOR','SSA','POA','CWB','MAO','BEL','VIX','CNF','FLN','GYN','SLZ','NAT','MCZ','JPA','AJU','THE','CGB','CGR','PVH','RBR','MCP','BVB','PMW','UDI','RAO','SJP','LDB','MGF','JOI','NVT','XAP','CXJ','PFB','IGU','FEN','STM','IMP','MAB','AQA','BAU','PPB','VDC','IOS','BPS','CFB','MEA','ARU','JTC','DOU','BYO','CMG','OPS','ROO','SJL','TBT','TFF','ERN','RVD','JPR','JTC',
]);

const OPERATOR_ALIASES: Record<string, string> = {
  'AVION EXPRES': 'AVION EXPRESS',
  'AVION EXPRESS': 'AVION EXPRESS',
  'AVION': 'AVION EXPRESS',
  'KOREAN AIR CARGO': 'KOREAN AIR CARGO',
  'KOREAN CARGO': 'KOREAN AIR CARGO',
  'KOREAN': 'KOREAN AIR CARGO',
  // Variantes vistas nos grupos: "CMA HOJE", "CMA - CGM AIR CARGO",
  // "MA - CGM AIR CARGO" (C comido), "CMA CGM AIR CARGO".
  'CMA CGM': 'CMA CGM',
  'CMA CGM AIR CARGO': 'CMA CGM',
  'CMA AIR CARGO': 'CMA CGM',
  'CMA HOJE': 'CMA CGM',
  'CMA': 'CMA CGM',
  'MA CGM': 'CMA CGM',
  'MA CGM AIR CARGO': 'CMA CGM',
};

/**
 * Saudação de abertura ("BOA NOITE!", "UBOA NOITE" com letra grudada,
 * "BOM DIA PESSOAL") nunca é empresa.
 */
export function isGreetingLine(line: string): boolean {
  const n = ascii(line).replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
  return /^[A-Z]?\s?BOA\s?NOITE( [A-Z]+){0,3}$/.test(n)
    || /^[A-Z]?\s?BOA\s?TARDE( [A-Z]+){0,3}$/.test(n)
    || /^[A-Z]?\s?BOM\s?DIA( [A-Z]+){0,3}$/.test(n);
}

/** Linhas de abertura/cabeçalho que não são empresa ("SEGUE MASCARA...", "MANUT RECIFE"). */
function isHeaderFiller(line: string): boolean {
  if (isGreetingLine(line)) return true;
  const n = ascii(line);
  return /^SEGUE\b/.test(n)
    || /^PASSAGEM DE SERVICO\b/.test(n)
    || /\b(MANUT\w*|MASCARA|PLANTAO|TURNO)\b/.test(n);
}

function aliasOperator(clean: string): string {
  const key = clean.replace(/[-.]/g, ' ').replace(/\s+/g, ' ').trim();
  return OPERATOR_ALIASES[key] ?? clean;
}

/**
 * "AVION EXPRES/IMPACTO AVIATION" -> empresa cliente AVION EXPRESS,
 * prestadora IMPACTO AVIATION. Sem barra, empresa como veio (maiúsculas,
 * sem acento, alias conhecido corrigido). Nunca inventa empresa nova.
 */
export function normalizeOperator(raw: string): { operator: string | null; provider: string | null } {
  const clean = ascii(raw).replace(/\s+/g, ' ').trim();
  if (!clean || isNil(clean) || isGreetingLine(clean)) return { operator: null, provider: null };
  const parts = clean.split('/').map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 2 && /IMPACTO/.test(parts[parts.length - 1])) {
    const client = parts.slice(0, -1).join('/');
    if (isGreetingLine(client)) return { operator: null, provider: 'IMPACTO AVIATION' };
    return { operator: aliasOperator(client), provider: 'IMPACTO AVIATION' };
  }
  return { operator: aliasOperator(clean), provider: null };
}

/** Base a partir de texto livre (nome do grupo): só código conhecido isolado. */
export function baseFromText(text: string): string | null {
  for (const tok of ascii(text).split(/[^A-Z]+/)) {
    if (KNOWN_BASES.has(tok)) return tok;
  }
  return null;
}

function fmtTime(h: number, min: number): string | null {
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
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
  | 'landing' | 'takeoff' | 'entry' | 'exit' | 'base' | 'check' | 'report' | 'action' | 'tools'
  | 'technician' | 'oil' | 'openHils' | 'closedHils' | 'period';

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
  [/^(BASE|BASE OPERACIONAL|ESTACAO|STATION)$/, 'base'],
  [/^(ENTRADA(?: REAL)?|INICIO(?: TURNO| SERVICO)?|ENTRADA TURNO)$/, 'entry'],
  [/^(SAIDA(?: REAL)?|FIM(?: TURNO| SERVICO)?|SAIDA TURNO)$/, 'exit'],
  [/^(CHECK|CHK|TIPO CHECK|INSPECAO)$/, 'check'],
  [/^(REPORT|REPORTE|DISCREPANCIA|DEFEITO)$/, 'report'],
  [/^(ACTION|ACAO|CORRECAO)$/, 'action'],
  [/^(TOOLS|FERRAMENTAS|MATERIAL)$/, 'tools'],
  [/^(TEC(?:NICO)?\s*\d*|MEC(?:ANICO)?\s*\d*|EQUIPE|TEAM)$/, 'technician'],
  [/^(OLEO|OIL|ENG OIL|OLEO MOTOR(?:ES)?)$/, 'oil'],
  [/^HILS? ABERTAS?$/, 'openHils'],
  [/^HILS? (ENCERRADAS?|FECHADAS?|CLOSED)$/, 'closedHils'],
  [/^(PERIODO(?: SERVICO)?|TIPO SERVICO|PERNOITE|TRANSITO)$/, 'period'],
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
    operator: null, provider: null, base: null, serviceOrder: null, date: null, registration: null,
    aircraftType: null, flight: null, origin: null, destination: null,
    fuelKg: null, position: null, landingTime: null, takeoffTime: null, entryTime: null, exitTime: null, overtimeMinutes: null,
    checkType: null, servicePeriod: null, report: null, action: null, tools: null,
    technicians: [], oil: [], openHils: [], closedHils: [],
    issues, rawText,
  };

  const lines = (rawText || '').replace(/\r\n/g, '\n').split('\n')
    .flatMap((l) => l.split(/\s*;\s*/))
    // Formato em linha única com pipes e vários rótulos:
    // "BASE: VCP | EMPRESA: EuroAtlantic | DATA: 2026-12-15 | ..."
    .flatMap((l) => ((l.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ ]*:/g) || []).length >= 2 ? l.split(/\s*\|\s*/) : [l]))
    .map((l) => l.trim()).filter(Boolean);

  let lastTechnician: ServiceReportTechnician | null = null;
  let seenLabeledField = false;

  lines.forEach((line) => {
    const pair = splitLabelValue(line);
    if (!pair) {
      // Linha solta só com o período: "PERNOITE" / "TRANSITO."
      const soloPeriod = periodOf(line);
      if (soloPeriod && ascii(line).replace(/[^A-Z]/g, '').length <= 9) {
        r.servicePeriod = soloPeriod;
        return;
      }
      // Linha solta após TECn: papel do técnico ("Atendimento").
      if (lastTechnician && !lastTechnician.role && line.length <= 40) {
        lastTechnician.role = line;
        lastTechnician = null;
        return;
      }
      // Empresa no cabeçalho (antes do 1º campo rotulado), pulando saudação
      // e linhas de abertura: "BOA NOITE! / SEGUE MASCARA... /
      // EUROATLANTIC/IMPACTO AVIATION". Sem candidata clara, fica null
      // (incerteza marcada no fim), nunca saudação nem chute.
      // Empresa grudada na linha de abertura: "Segue máscara ... AEB/IMPACTO".
      if (!r.operator && !seenLabeledField && isHeaderFiller(line)) {
        const m = ascii(line).match(/\b([A-Z][A-Z& ]{1,30}?)\s*\/\s*IMPACTO\b/);
        const client = m?.[1].trim().split(/\s+/)
          .filter((w) => !['SEGUE', 'MASCARA', 'DE', 'RESUMO', 'DIARIO'].includes(w))
          .slice(-3).join(' ');
        if (client && !isGreetingLine(client)) {
          const op = normalizeOperator(`${client}/IMPACTO AVIATION`);
          r.operator = op.operator; if (op.provider) r.provider = op.provider;
        }
      }
      if (!r.operator && !seenLabeledField && !isHeaderFiller(line)
        && /[A-Z]{3,}/.test(ascii(line)) && !/\d/.test(line)
        // Conta só a parte cliente ("CMA - CGM AIR CARGO / IMPACTO AVIATION").
        && ascii(line).split('/')[0].trim().split(/\s+/).length <= 6) {
        const op = normalizeOperator(line);
        r.operator = op.operator; if (op.provider) r.provider = op.provider;
      }
      return;
    }
    seenLabeledField = true;
    const { field, value } = pair;
    if (field !== 'technician') lastTechnician = null;
    switch (field) {
      case 'operator': {
        const op = normalizeOperator(value);
        if (op.operator) r.operator = op.operator;
        if (op.provider) r.provider = op.provider;
        break;
      }
      case 'base': { const b = ascii(value).match(/\b([A-Z]{3})\b/)?.[1]; r.base = b && KNOWN_BASES.has(b) ? b : null; break; }
      case 'entry': r.entryTime = isNil(value) ? null : parseTime(value, 'entrada', issues); break;
      case 'exit': r.exitTime = isNil(value) ? null : parseTime(value, 'saída', issues); break;
      case 'serviceOrder': {
        const m = ascii(value).match(/([A-Z]{2,4}\s?\d{3,6}(?:\/\d{2,4})?|\d{3,6}\/\d{2,4})/);
        r.serviceOrder = m ? m[1].replace(/\s+/g, '') : (isNil(value) ? null : ascii(value));
        break;
      }
      case 'date': r.date = isNil(value) ? null : parseDate(value, issues); break;
      case 'registration': {
        const m = ascii(value).replace(/\s+/g, '').match(/\b([A-Z0-9]{1,2}-[A-Z0-9]{3,5}|[A-Z]{2}\d{3,4}[A-Z]?|N\d{1,5}[A-Z]{0,2}|[A-Z]{2}[A-Z]{3})\b/);
        r.registration = m ? m[1] : null;
        if (!m && !isNil(value)) issues.push(`matrícula ilegível: "${value}"`);
        break;
      }
      case 'aircraftType': r.aircraftType = isNil(value) ? null : ascii(value).replace(/\s+/g, ''); break;
      case 'flight': {
        const fv = ascii(value).replace(/^[:\-\s]+/, '');
        const fp = periodOf(fv);
        if (fp && !/\d/.test(fv)) { r.servicePeriod = fp; r.flight = null; break; }
        if (fv === 'SOLO') { r.flight = 'SOLO'; break; } // voo solo, sem número: preserva, não é erro
        const m = fv.match(/\b([A-Z]{2,3}\s?\d{1,4}[A-Z]?)\b/);
        r.flight = m ? m[1].replace(/\s+/g, '') : null;
        if (!m && !isNil(value)) issues.push(`voo ilegível: "${value}"`);
        break;
      }
      case 'route': {
        const rp = periodOf(value);
        if (rp && !/[A-Z]{3}\s*[\/\->]+\s*[A-Z]{3}/.test(ascii(value))) { r.servicePeriod = rp; break; }
        const m = ascii(value).match(/\b([A-Z]{3})\s*[\/\->]+\s*([A-Z]{3})\b/);
        if (m) { r.origin = m[1]; r.destination = m[2]; }
        else if (!isNil(value)) issues.push(`rota ilegível: "${value}"`);
        break;
      }
      case 'origin': { const op2 = periodOf(value); if (op2) { r.servicePeriod = op2; break; } const m = ascii(value).match(/\b([A-Z]{3})\b/); r.origin = m ? m[1] : null; break; }
      case 'destination': { const dp = periodOf(value); if (dp) { r.servicePeriod = dp; break; } const m = ascii(value).match(/\b([A-Z]{3})\b/); r.destination = m ? m[1] : null; break; }
      case 'fuel': { const fup = periodOf(value); if (fup && !/\d/.test(value)) { r.servicePeriod = fup; r.fuelKg = null; break; } r.fuelKg = isNil(value) ? null : parseFuel(value, issues); break; }
      case 'position': r.position = isNil(value) ? null : ascii(value).split(/\s+/)[0]; break;
      case 'landing': { const lp = periodOf(value); if (lp) r.servicePeriod = lp; r.landingTime = isNil(value) || ascii(value).replace(/^[:\-\s]+/, '') === 'SOLO' || (lp && !/\d{1,2}[:hH]\d{2}/.test(value)) ? null : parseTime(value, 'pouso', issues); break; }
      case 'takeoff': { const tp = periodOf(value); if (tp) r.servicePeriod = tp; r.takeoffTime = isNil(value) || ascii(value).replace(/^[:\-\s]+/, '') === 'SOLO' || (tp && !/\d{1,2}[:hH]\d{2}/.test(value)) ? null : parseTime(value, 'decolagem', issues); break; }
      case 'check': { const cp = periodOf(value); if (cp) r.servicePeriod = cp; r.checkType = isNil(value) ? null : ascii(value).split(/\s+/)[0]; break; }
      case 'period': { const pp = periodOf(value); if (pp) r.servicePeriod = pp; break; }
      case 'report': r.report = isNil(value) ? null : value; break;
      case 'action': r.action = isNil(value) ? null : value; break;
      case 'tools': r.tools = isNil(value) ? null : value; break;
      case 'technician': {
        if (isNil(value)) break;
        // Equipe numa linha só: "A 07:00, B 07:00-17:00 HE 2:00"
        const segments = value.split(/\s*,\s*/).filter(Boolean);
        for (const seg of segments) {
          let rest = ` ${seg} `;
          let overtimeMinutes: number | undefined;
          let roleFromSuffix: string | null = null;
          // "ATENDIMENTO" grudado é papel, não sobrenome.
          if (/\bATENDIMENTO\b/i.test(rest)) {
            roleFromSuffix = 'Atendimento';
            rest = rest.replace(/\+?\s*ATENDIMENTO\b/gi, ' ');
          }
          rest = rest.replace(/\bTAREFAS\b/gi, ' ')
            .replace(/\b(SAIDA|ENTRADA)\s+\d{1,2}\/\d{1,2}\b/gi, ' ')
            .replace(/\(\d{1,2}\/\d{1,2}\)/g, ' ');
          // "HE: 00:00 AS 06:00" é faixa de horário (início/fim), não HE solto.
          if (/\bHE\s*:\s*\d{1,2}[:hH]\d{2}\s+AS\s+\d/i.test(rest)) {
            rest = rest.replace(/\bHE\s*:/i, ' ');
          } else {
            // HE nas formas vistas: "HE 2:00", "HE 02", "HE2", "+2HE", "2 HE", "HE" sem valor.
            const he = rest.match(/\bHE\s*:?\s*(\d{1,2})(?:[:hH](\d{2}))?\b/i)
              || rest.match(/\+\s*(\d{1,2})\s*HE\b/i)
              || rest.match(/(?<![:\d])(\d{1,2})\s*HE\b/i);
            if (he) {
              overtimeMinutes = Number(he[1]) * 60 + Number(he[2] ?? 0);
              rest = rest.replace(he[0], ' ');
            } else {
              rest = rest.replace(/\+?\s*\bHE\b/gi, ' ');
            }
          }
          // Horários "07H", "07H30", "DAS 07 AS 17H" viram HH:MM antes de ler.
          rest = rest.replace(/\b(\d{1,2}):[hH](\d{2})\b/g, '$1:$2')
            .replace(/\b(\d{1,2})[hH](\d{2})\b/g, '$1:$2')
            .replace(/\b(\d{1,2})[hH]\b/g, '$1:00')
            .replace(/\bDAS\s+(\d{1,2})\s+(AS)\s+/gi, '$1:00 $2 ');
          const times = [...rest.matchAll(/\b(\d{1,2}):(\d{2})\b/g)]
            .map((t) => fmtTime(Number(t[1]), Number(t[2])))
            .filter((t): t is string => !!t);
          rest = rest.replace(/\b\d{1,2}:\d{2}\b/g, ' ');
          const [namePart, rolePart] = rest.split(/\s+[-–\/]\s*/);
          // "07:00 AS 17:00": AS/DAS são conectores, não sobrenome.
          const name = ascii(namePart).replace(/[^A-Z ]/g, ' ')
            .split(/\s+/).filter((w) => w && !['AS', 'DAS', 'HE', 'ATENDIMENTO'].includes(w)).join(' ');
          if (!name) continue;
          const tech: ServiceReportTechnician = {
            name,
            role: rolePart && ascii(rolePart).trim() ? rolePart.trim() : roleFromSuffix,
          };
          if (times[0]) tech.startTime = times[0];
          if (times[1]) tech.endTime = times[1];
          if (overtimeMinutes !== undefined) tech.overtimeMinutes = overtimeMinutes;
          r.technicians.push(tech);
          lastTechnician = tech.role ? null : tech;
        }
        break;
      }
      case 'oil': r.oil = parseOil(value); break;
      case 'openHils': r.openHils = parseHils(value); break;
      case 'closedHils': r.closedHils = parseHils(value); break;
    }
  });

  // Base pelo prefixo da OS (VCP9466/26, GRU7630/26), só se conhecida.
  if (!r.base && r.serviceOrder) {
    const prefix = r.serviceOrder.match(/^([A-Z]{3})\d/)?.[1];
    if (prefix && KNOWN_BASES.has(prefix)) r.base = prefix;
  }
  // Entrada/saída do turno pelos horários da equipe, quando sem rótulo próprio.
  const starts = r.technicians.map((t) => t.startTime).filter(Boolean).sort() as string[];
  const ends = r.technicians.map((t) => t.endTime).filter(Boolean).sort() as string[];
  if (!r.entryTime && starts.length) r.entryTime = starts[0];
  if (!r.exitTime && ends.length) r.exitTime = ends[ends.length - 1];
  const heTotal = r.technicians.reduce((acc, t) => acc + (t.overtimeMinutes ?? 0), 0);
  if (heTotal > 0) r.overtimeMinutes = heTotal;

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
    if (!r.operator) issues.push('empresa ausente');
    if (!r.date) issues.push('data ausente');
    if (!r.registration) issues.push('matrícula ausente');
    if (!r.flight && r.servicePeriod !== 'PERNOITE') issues.push('voo ausente');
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
