import path from 'path';
import { AviationData, AviationAnalysisStatus } from '../src/types';

export interface ClassificationOutput {
  status: AviationAnalysisStatus;
  suggestedFileName: string;
  aviationData: AviationData | null;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  evidence: string[];
}

/**
 * Sanitiza rigorosamente strings para nomes de arquivos válidos no Windows e Linux.
 * - Remove caracteres ilegais no Windows: \ / : * ? " < > |
 * - Remove caracteres de controle e acentos.
 * - Evita nomes reservados do Windows (CON, PRN, AUX, NUL, COM1-9, LPT1-9).
 * - Limita comprimento para evitar limite de 260 chars do Win32.
 */
export function sanitizeWindowsFileName(input: string, maxLen = 120): string {
  // Separar extensão se presente
  const extMatch = input.match(/\.([a-zA-Z0-9]{1,10})$/);
  const ext = extMatch ? '.' + extMatch[1].toLowerCase() : '';
  const base = extMatch ? input.slice(0, -ext.length) : input;

  let sanitizedBase = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // remove acentos
    .replace(/[\\/:*?"<>|]/g, '_') // caracteres ilegais no Windows
    .replace(/[\x00-\x1f\x7f]/g, '') // caracteres de controle
    .replace(/\s+/g, '_') // espaços para underscore
    .replace(/_+/g, '_') // colapsa underscores
    .replace(/^_+|_+$/g, '') // apara bordas
    .trim();

  // Nomes reservados no Windows
  const reservedRegex = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
  if (reservedRegex.test(sanitizedBase) || !sanitizedBase) {
    sanitizedBase = sanitizedBase ? `DOC_${sanitizedBase}` : 'DOCUMENTO';
  }

  // Limitar comprimento total mantendo a extensão
  const allowedBaseLen = Math.max(10, maxLen - ext.length);
  if (sanitizedBase.length > allowedBaseLen) {
    sanitizedBase = sanitizedBase.substring(0, allowedBaseLen).replace(/_+$/, '');
  }

  return `${sanitizedBase}${ext}`;
}

/**
 * Normaliza extensão a partir do nome original ou mimeType
 */
export function extractExtension(fileName: string, mimeType?: string): string {
  const match = fileName.match(/\.([a-zA-Z0-9]+)$/);
  if (match) return match[1].toLowerCase();
  if (mimeType?.includes('pdf')) return 'pdf';
  if (mimeType?.includes('jpeg') || mimeType?.includes('jpg')) return 'jpg';
  if (mimeType?.includes('png')) return 'png';
  if (mimeType?.includes('officedocument') || mimeType?.includes('docx')) return 'docx';
  if (mimeType?.includes('sheet') || mimeType?.includes('xlsx')) return 'xlsx';
  return 'bin';
}

// Fabricantes e seus modelos correspondentes
const MANUFACTURERS: Record<string, { aliases: RegExp; models: Record<string, RegExp> }> = {
  Embraer: {
    aliases: /\b(EMBRAER)\b/i,
    models: {
      'Phenom 300': /\b(PHENOM\s*300|EMB-?505)\b/i,
      'Phenom 100': /\b(PHENOM\s*100|EMB-?500)\b/i,
      'Praetor 600': /\b(PRAETOR\s*600|EMB-?550)\b/i,
      'Praetor 500': /\b(PRAETOR\s*500|EMB-?545)\b/i,
      'E195': /\b(E195(?:-E2)?|EMB-?195)\b/i,
      'E190': /\b(E190(?:-E2)?|EMB-?190)\b/i,
      'E175': /\b(E175|EMB-?175)\b/i,
      'ERJ-145': /\b(ERJ-?145|EMB-?145)\b/i,
      'EMB-120': /\b(EMB-?120|BRASILIA)\b/i,
      'EMB-110': /\b(EMB-?110|BANDEIRANTE)\b/i,
      'Ipanema': /\b(IPANEMA|EMB-?202)\b/i,
    },
  },
  Boeing: {
    aliases: /\b(BOEING)\b/i,
    models: {
      'B737': /\b(B?737(?:-?[0-9]{3}|-?MAX)?)\b/i,
      'B747': /\b(B?747(?:-[0-9]{3})?)\b/i,
      'B767': /\b(B?767(?:-[0-9]{3})?)\b/i,
      'B777': /\b(B?777(?:-[0-9]{3})?)\b/i,
      'B787': /\b(B?787(?:-[0-9]{1,2})?|DREAMLINER)\b/i,
    },
  },
  Airbus: {
    aliases: /\b(AIRBUS)\b/i,
    models: {
      'A320': /\b(A320(?:NEO)?)\b/i,
      'A321': /\b(A321(?:NEO)?)\b/i,
      'A319': /\b(A319(?:NEO)?)\b/i,
      'A330': /\b(A330(?:-[0-9]{3})?)\b/i,
      'A350': /\b(A350(?:-[0-9]{3})?)\b/i,
    },
  },
  Cessna: {
    aliases: /\b(CESSNA)\b/i,
    models: {
      'Caravan': /\b(CARAVAN|C?208(?:B)?|GRAND\s*CARAVAN)\b/i,
      'Citation': /\b(CITATION|CJ[1-4]|MUSTANG|LATITUDE|SOVEREIGN)\b/i,
      'C172': /\b(C-?172|SKYHAWK)\b/i,
      'C182': /\b(C-?182|SKYLANE)\b/i,
      'C206': /\b(C-?206|STATIONAIR)\b/i,
      'C210': /\b(C-?210|CENTURION)\b/i,
    },
  },
  Beechcraft: {
    aliases: /\b(BEECHCRAFT|BEECH)\b/i,
    models: {
      'King Air': /\b(KING\s*AIR|C-?90|B-?200|B-?300|B-?350)\b/i,
      'Baron': /\b(BARON|G-?58|B-?55)\b/i,
      'Bonanza': /\b(BONANZA|A-?36|G-?36)\b/i,
    },
  },
  Piper: {
    aliases: /\b(PIPER)\b/i,
    models: {
      'Seneca': /\b(SENECA(?:\s*[I|V|1-5])?|PA-?34)\b/i,
      'Navajo': /\b(NAVAJO|PA-?31)\b/i,
      'Cheyenne': /\b(CHEYENNE|PA-?42)\b/i,
      'Cherokee': /\b(CHEROKEE|ARCHER|PA-?28)\b/i,
      'Malibu': /\b(MALIBU|MERIDIAN|MATRIX|PA-?46)\b/i,
    },
  },
  Bombardier: {
    aliases: /\b(BOMBARDIER|LEARJET)\b/i,
    models: {
      'Learjet 35': /\b(LEARJET\s*35|LJ-?35)\b/i,
      'Learjet 45': /\b(LEARJET\s*45|LJ-?45)\b/i,
      'Learjet 75': /\b(LEARJET\s*75|LJ-?75)\b/i,
      'Challenger 300': /\b(CHALLENGER\s*300|CL-?300)\b/i,
      'Challenger 350': /\b(CHALLENGER\s*350|CL-?350)\b/i,
      'Challenger 605': /\b(CHALLENGER\s*605|CL-?605)\b/i,
      'Global 6000': /\b(GLOBAL\s*6000|BD-?700)\b/i,
    },
  },
  Pilatus: {
    aliases: /\b(PILATUS)\b/i,
    models: {
      'PC-12': /\b(PC-?12)\b/i,
      'PC-24': /\b(PC-?24)\b/i,
    },
  },
  Cirrus: {
    aliases: /\b(CIRRUS)\b/i,
    models: {
      'SR22': /\b(SR-?22(?:T)?)\b/i,
      'SR20': /\b(SR-?20)\b/i,
      'Vision Jet': /\b(VISION\s*JET|SF-?50)\b/i,
    },
  },
  Helicopteros: {
    aliases: /\b(HELIBRAS|EUROCOPTER|AIRBUS\s*HELICOPTERS|BELL\s*HELICOPTER)\b/i,
    models: {
      'Esquilo': /\b(ESQUILO|AS-?350|HB-?350|H125)\b/i,
      'EC130': /\b(EC-?130|H130)\b/i,
      'EC135': /\b(EC-?135|H135)\b/i,
      'Bell 206': /\b(BELL\s*206|JETRANGER)\b/i,
      'Bell 407': /\b(BELL\s*407)\b/i,
      'Bell 429': /\b(BELL\s*429)\b/i,
    },
  },
  ATR: {
    aliases: /\b(ATR)\b/i,
    models: {
      'ATR-72': /\b(ATR-?72(?:-?[0-9]{3})?)\b/i,
      'ATR-42': /\b(ATR-?42(?:-?[0-9]{3})?)\b/i,
    },
  },
};

// Mapeamento de Sistemas e Componentes Aeronáuticos
const SYSTEMS_RULES: Array<{
  id: string;
  name: string;
  abbrev: string;
  pattern: RegExp;
}> = [
  {
    id: 'MOTOR_POWERPLANT',
    name: 'Motor / Turbina / Powerplant',
    abbrev: 'MOTOR',
    pattern: /\b(MOTOR(?:ES)?|ENGINE|TURBINA|POWERPLANT|CFM-?56|PT6A?|LYCOMING|CONTINENTAL|COMPRESSOR|HELICE|PROPELLER|GOVERNOR|MAGNETO|INJETOR|VELAS|OIL\s*FILTER)\b/i,
  },
  {
    id: 'SISTEMA_HIDRAULICO',
    name: 'Sistema Hidráulico',
    abbrev: 'HIDRAULICO',
    pattern: /\b(HIDRAULIC[OA]|HYDRAULIC|SKYDROIL|SKYDROL|PRESSAO\s*HIDRAULICA|BOMBA\s*HIDRAULICA|ACTUATOR|ATUADOR\s*HIDRAULICO|MANGUEIRA\s*HIDRAULICA)\b/i,
  },
  {
    id: 'TREM_POUSO',
    name: 'Trem de Pouso / Freios',
    abbrev: 'TREM_POUSO',
    pattern: /\b(TREM\s*DE\s*POUSO|LANDING\s*GEAR|FREIO[S]?|BRAKE[S]?|PNEU[S]?|TIRE[S]?|AMORTECEDOR|STRUT|SHIMMY|RETRACTION|EXTENSAO\s*TREM)\b/i,
  },
  {
    id: 'SISTEMA_ELETRICO',
    name: 'Sistema Elétrico',
    abbrev: 'ELETRICO',
    pattern: /\b(ELETRIC[OA]|ELECTRICAL|ALTERNADOR|GERADOR|GENERATOR|BATERIA|BATTERY|INVERSOR|BARRAMENTO|BUS\s*BAR|RELAY|RELE|DISJUNTOR|CIRCUIT\s*BREAKER)\b/i,
  },
  {
    id: 'AVIONICOS',
    name: 'Aviônicos / Instrumentos',
    abbrev: 'AVIONICOS',
    pattern: /\b(AVIONIC[OA]S?|RADAR|TRANSPONDER|ALTIMETRO|ALTIMETER|TCAS|FMS|GPS|VHF|PILOTO\s*AUTOMATICO|AUTOPILOT|EFIS|PITOT|ESTATICA|HSI|PFD|MFD)\b/i,
  },
  {
    id: 'APU',
    name: 'APU (Unidade Auxiliar de Potência)',
    abbrev: 'APU',
    pattern: /\b(APU|AUXILIARY\s*POWER\s*UNIT)\b/i,
  },
  {
    id: 'SISTEMA_COMBUSTIVEL',
    name: 'Sistema de Combustível',
    abbrev: 'COMBUSTIVEL',
    pattern: /\b(COMBUSTIVEL|FUEL|BOOSTER\s*PUMP|TANQUE\s*DE\s*COMBUSTIVEL|VALVULA\s*CROSSFEED|FLUXOMETRO)\b/i,
  },
  {
    id: 'PRESSURIZACAO_AR',
    name: 'Ar Condicionado / Pressurização',
    abbrev: 'PRESSURIZACAO',
    pattern: /\b(PRESSURIZAC[AÃ]O|PRESSURIZATION|AR\s*CONDICIONADO|AIR\s*CONDITIONING|ECS|OUTFLOW\s*VALVE|PACK[S]?|SANGROU\s*AR|BLEED\s*AIR)\b/i,
  },
  {
    id: 'ESTRUTURA_FUSELAGEM',
    name: 'Estrutura / Comandos de Voo',
    abbrev: 'ESTRUTURA',
    pattern: /\b(FUSELAGEM|FUSELAGE|ASA|WING|FLAP[S]?|AILERON[S]?|LEME|RUDDER|PROFUNDOR|ELEVATOR|TRINCA|CRACK|CORROSAO|CORROSION|REBITE|RIVET)\b/i,
  },
  {
    id: 'CABINE_INTERIOR',
    name: 'Cabine / Interior',
    abbrev: 'CABINE',
    pattern: /\b(CABINE|CABIN|ASSENTO|SEAT|PORTA|DOOR|JANELA|WINDOW|GALLEY|LAVATORIO|ILUMINACAO\s*CABINE)\b/i,
  },
];

// Tipos de Documentos Aeronáuticos e suas abreviações
const DOCUMENT_TYPES_RULES: Array<{
  type: string;
  label: string;
  abbrev: string;
  pattern: RegExp;
}> = [
  {
    type: 'ORDEM_SERVICO',
    label: 'Ordem de Serviço (OS / WO)',
    abbrev: 'OS',
    pattern: /\b(ORDEM\s*DE\s*SERVI[CÇ]O|WORK\s*ORDER|O\.?\s*S\.?\s*(?:N[º°o]?|#|:)|W\.?\s*O\.?\s*(?:N[º°o]?|#|:)|ORDEM\s*DE\s*TRABALHO)\b/i,
  },
  {
    type: 'LOGBOOK',
    label: 'Livro de Bordo / Diário Técnico',
    abbrev: 'LOGBOOK',
    pattern: /\b(LIVRO\s*DE\s*BORDO|DI[AÁ]RIO\s*DE\s*BORDO|TECHNICAL\s*LOG|TECH\s*LOG|FLIGHT\s*LOG|CADERNETA\s*(?:DE\s*CELULA|DE\s*MOTOR)?)\b/i,
  },
  {
    type: 'RELATORIO_MANUTENCAO',
    label: 'Relatório de Manutenção',
    abbrev: 'REL_MANUT',
    pattern: /\b(RELAT[OÓ]RIO\s*DE\s*MANUTEN[CÇ][AÃ]O|MAINTENANCE\s*REPORT|FICHA\s*DE\s*MANUTEN[CÇ][AÃ]O|RELAT[OÓ]RIO\s*T[EÉ]CNICO)\b/i,
  },
  {
    type: 'RELATORIO_DISCREPANCIA',
    label: 'Relatório de Discrepância / Falha',
    abbrev: 'DISCREPANCIA',
    pattern: /\b(RELAT[OÓ]RIO\s*DE\s*DISCREP[AÂ]NCIA|DISCREPANCY\s*REPORT|REGISTRO\s*DE\s*(?:PANE|FALHA|DEFEITO)|DEFECT\s*REPORT|PIREP|MAREP)\b/i,
  },
  {
    type: 'TROUBLESHOOTING',
    label: 'Troubleshooting / Pesquisa de Pane',
    abbrev: 'TROUBLESHOOTING',
    pattern: /\b(TROUBLESHOOTING|PESQUISA\s*DE\s*PANE|INVESTIGA[CÇ][AÃ]O\s*DE\s*DEFEITO|FAULT\s*ISOLATION|FIM\s*MANUAL)\b/i,
  },
  {
    type: 'INSPECTION_REPORT',
    label: 'Relatório de Inspeção',
    abbrev: 'INSPECAO',
    pattern: /\b(RELAT[OÓ]RIO\s*DE\s*INSPE[CÇ][AÃ]O|INSPECTION\s*REPORT|INSPE[CÇ][AÃ]O\s*(?:100H|500H|ANUAL|PRE-?FLIGHT|BOROSCOPICA)|C-?CHECK)\b/i,
  },
  {
    type: 'MAINTENANCE_RELEASE',
    label: 'Liberação de Retorno ao Serviço',
    abbrev: 'LIBERACAO',
    pattern: /\b(RETORNO\s*AO\s*SERVI[CÇ]O|RETURN\s*TO\s*SERVICE|MAINTENANCE\s*RELEASE|LIBERA[CÇ][AÃ]O\s*DE\s*AERONAVE|APROVADO\s*PARA\s*RETORNO)\b/i,
  },
  {
    type: 'CERTIFICADO',
    label: 'Certificado / Form Homologado',
    abbrev: 'CERTIFICADO',
    pattern: /\b(CERTIFICADO\s*DE\s*AERONAVEGABILIDADE|FORM\s*8130(?:-3)?|EASA\s*FORM\s*1|CVA|FICHA\s*DE\s*PESAGEM)\b/i,
  },
  {
    type: 'LISTA_PECAS',
    label: 'Lista de Peças / Requisição',
    abbrev: 'PECAS',
    pattern: /\b(LISTA\s*DE\s*PE[CÇ]AS|PARTS\s*LIST|REQUISI[CÇ][AÃ]O\s*DE\s*PE[CÇ]AS|IPC|SOLICITA[CÇ][AÃ]O\s*DE\s*MATERIAL)\b/i,
  },
  {
    type: 'ORCAMENTO',
    label: 'Orçamento / Proposta Comercial',
    abbrev: 'ORCAMENTO',
    pattern: /\b(OR[CÇ]AMENTO|PROPOSTA\s*COMERCIAL|QUOTATION|ESTIMATE|COTA[CÇ][AÃ]O\s*DE\s*SERVI[CÇ]O)\b/i,
  },
];

/**
 * Motor de classificação e extração determinística aeronáutica
 */
export function classifyAviationDocument(
  extractedText: string,
  originalFileName: string,
  mimeType?: string,
  receivedAt?: string
): ClassificationOutput {
  const combinedContext = `${originalFileName}\n${extractedText}`;
  const normalizedContext = combinedContext.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const evidence: string[] = [];

  // Se não houver texto extraível nem nome semântico
  const hasSubstantialText = extractedText && extractedText.trim().length >= 10;
  const isImage = mimeType?.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(originalFileName);

  // 1. Extração de Matrícula (Registration)
  let aircraftRegistration: string | null = null;

  // 1.1 Matrículas Brasileiras ANAC (PP-XXX, PR-XXX, PT-XXX, PS-XXX, PU-XXX)
  const brMatch = combinedContext.match(/\b(P[PRSTU])[\s-]?([A-Z0-9]{3})\b/i);
  if (brMatch) {
    const prefix = brMatch[1].toUpperCase();
    const suffix = brMatch[2].toUpperCase();
    // Excluir falsos positivos como P/N, Part Numbers ou siglas comuns
    if (!/^(PART|NUM|PAG|DOC|POS|POR)$/i.test(suffix)) {
      aircraftRegistration = `${prefix}-${suffix}`;
      evidence.push(`Matrícula brasileira detectada: ${aircraftRegistration}`);
    }
  }

  // 1.2 Matrículas Americanas FAA (N-Number) com validação de contexto para evitar N1/N2
  if (!aircraftRegistration) {
    const nMatch = combinedContext.match(/\b(?:AIRCRAFT|REGISTRATION|MATRICULA|TAIL|REG|PREFIXO|A\/C)[:\s#]*([N][1-9][0-9]{0,4}[A-Z]{0,2})\b/i);
    if (nMatch) {
      aircraftRegistration = nMatch[1].toUpperCase();
      evidence.push(`Matrícula FAA detectada: ${aircraftRegistration}`);
    }
  }

  // 1.3 Outras matrículas internacionais (LV-, CC-, CX-, CP-)
  if (!aircraftRegistration) {
    const intlMatch = combinedContext.match(/\b(LV|CC|CX|CP)[\s-]?([A-Z]{3})\b/i);
    if (intlMatch) {
      aircraftRegistration = `${intlMatch[1].toUpperCase()}-${intlMatch[2].toUpperCase()}`;
      evidence.push(`Matrícula internacional detectada: ${aircraftRegistration}`);
    }
  }

  // 2. Extração de Fabricante e Modelo
  let aircraftManufacturer: string | null = null;
  let aircraftModel: string | null = null;

  for (const [manufName, data] of Object.entries(MANUFACTURERS)) {
    if (data.aliases.test(combinedContext)) {
      aircraftManufacturer = manufName;
      evidence.push(`Fabricante detectado: ${manufName}`);
      for (const [modName, modRegex] of Object.entries(data.models)) {
        if (modRegex.test(combinedContext)) {
          aircraftModel = modName;
          evidence.push(`Modelo detectado: ${modName}`);
          break;
        }
      }
      break;
    }
  }

  // Se não achou fabricante mas achou modelo direto (ex: Phenom 300 ou King Air sem a palavra Embraer explícita)
  if (!aircraftManufacturer) {
    for (const [manufName, data] of Object.entries(MANUFACTURERS)) {
      for (const [modName, modRegex] of Object.entries(data.models)) {
        if (modRegex.test(combinedContext)) {
          aircraftManufacturer = manufName;
          aircraftModel = modName;
          evidence.push(`Modelo com fabricante inferido: ${manufName} ${modName}`);
          break;
        }
      }
      if (aircraftManufacturer) break;
    }
  }

  // 3. Número de Série da Aeronave (MSN / SN) - distinguir explicitamente de P/N
  let aircraftSerialNumber: string | null = null;
  const msnMatch = combinedContext.match(/\b(?:MSN|AIRCRAFT\s+S\/N|A\/C\s+S\/N|SERIAL\s+NUMBER|N[UÚ]MERO\s+DE\s+S[EÉ]RIE\s+(?:DA\s+AERONAVE)?)[^\w\n:]*[:\s#]*([A-Z0-9-]{3,15})\b/i);
  if (msnMatch) {
    const candidate = msnMatch[1].trim();
    if (!candidate.toUpperCase().startsWith('PN') && !candidate.toUpperCase().startsWith('PART')) {
      aircraftSerialNumber = candidate;
      evidence.push(`Número de série da aeronave (MSN): ${aircraftSerialNumber}`);
    }
  }

  // 4. Tipo de Documento Aeronáutico
  let documentType = 'DOCUMENTO_GERAL';
  let documentTypeLabel = 'Documento Geral';
  let documentTypeAbbrev = 'DOC';

  for (const rule of DOCUMENT_TYPES_RULES) {
    if (rule.pattern.test(combinedContext)) {
      documentType = rule.type;
      documentTypeLabel = rule.label;
      documentTypeAbbrev = rule.abbrev;
      evidence.push(`Tipo documental identificado: ${rule.label}`);
      break;
    }
  }

  // Se for imagem e não tiver texto identificando outro tipo documental
  if (isImage && documentType === 'DOCUMENTO_GERAL') {
    documentType = 'FOTO_TECNICA';
    documentTypeLabel = 'Fotografia Técnica';
    documentTypeAbbrev = 'FOTO';
    evidence.push('Arquivo identificado como fotografia técnica de campo');
  }

  // 5. Identificação do Registro (OS/WO ou Logbook)
  let recordId: string | null = null;
  // Busca OS / WO
  const osMatch = combinedContext.match(/\b(?:OS|O\.S\.|WO|W\.O\.|WORK\s*ORDER|ORDEM\s*DE\s*SERVI[CÇ]O)[^\w\n:]*[:\s#º°-]*([A-Z0-9_-]{2,15})\b/i);
  if (osMatch) {
    recordId = osMatch[1].replace(/^[_-]+|[_-]+$/g, '');
    evidence.push(`Registro de OS/WO identificado: ${recordId}`);
  }

  // Busca Logbook se não tiver OS
  if (!recordId) {
    const logMatch = combinedContext.match(/\b(?:LOGBOOK|DI[AÁ]RIO|LIVRO|CADERNETA)[^\w\n:]*[:\s#º°-]*([A-Z0-9_-]{1,12})\b/i);
    if (logMatch) {
      recordId = logMatch[1].replace(/^[_-]+|[_-]+$/g, '');
      evidence.push(`Registro de Logbook identificado: ${recordId}`);
    }
  }

  // 6. Sistema ou Componente
  let systemOrComponent: string | null = null;
  let systemAbbrev: string | null = null;

  // Primeiro verificar se há etiqueta explícita "Sistema: ..."
  const labeledSystemMatch = combinedContext.match(/\b(?:SISTEMA|SYSTEM|SUBSISTEMA|COMPONENTE)[:\s-]+([A-Za-zÀ-ÿ0-9\s/_-]{3,50})/i);
  if (labeledSystemMatch) {
    const rawLabeled = labeledSystemMatch[1].trim();
    const normalizedLabeled = rawLabeled.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    for (const sys of SYSTEMS_RULES) {
      if (sys.pattern.test(rawLabeled) || sys.pattern.test(normalizedLabeled)) {
        systemOrComponent = sys.name;
        systemAbbrev = sys.abbrev;
        evidence.push(`Sistema identificado via campo explícito: ${sys.name}`);
        break;
      }
    }
  }

  // Se não identificou por etiqueta explícita, varre o texto completo
  if (!systemOrComponent) {
    for (const sys of SYSTEMS_RULES) {
      if (sys.pattern.test(combinedContext) || sys.pattern.test(normalizedContext)) {
        systemOrComponent = sys.name;
        systemAbbrev = sys.abbrev;
        evidence.push(`Sistema identificado: ${sys.name}`);
        break;
      }
    }
  }

  // 7. Problema / Discrepância / Sintoma Relatado
  let issueDescription: string | null = null;
  const issueMatch = combinedContext.match(/\b(?:DISCREP[AÂ]NCIA|FALHA|DEFEITO|PROBLEMA|RECLAMA[CÇ][AÃ]O|SINTOMA|PANE|SERVI[CÇ]O\s*SOLICITADO|SERVI[CÇ]O\s*EXECUTADO)[:\s-]+([^\n\r;]{5,100})/i);
  if (issueMatch) {
    issueDescription = issueMatch[1].trim().replace(/\s+/g, ' ');
    evidence.push(`Descrição da ocorrência extraída: ${issueDescription}`);
  }

  // 8. Data do Documento ou Ocorrência
  let documentDate: string | null = null;
  // Data rotulada (Data: YYYY-MM-DD ou DD/MM/YYYY)
  const labeledDateMatch = combinedContext.match(/\b(?:DATA|DATE|EMISS[AÃ]O|REALIZADO\s*EM)[:\s]*([0-9]{2,4}[-/][0-9]{2}[-/][0-9]{2,4})\b/i);
  if (labeledDateMatch) {
    const rawDate = labeledDateMatch[1].replace(/\//g, '-');
    const parts = rawDate.split('-');
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        // YYYY-MM-DD
        documentDate = `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
      } else if (parts[2].length === 4) {
        // DD-MM-YYYY -> YYYY-MM-DD
        documentDate = `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
      }
    }
  }

  // Fallback para receivedAt se nenhuma data estiver no texto
  if (!documentDate && receivedAt) {
    const d = new Date(receivedAt);
    if (!isNaN(d.getTime())) {
      documentDate = d.toISOString().split('T')[0];
    }
  }

  // 9. P/N e S/N de Componente
  let partNumber: string | null = null;
  const pnMatch = combinedContext.match(/\b(?:P\/N|PN|PART\s*NUMBER|N[UÚ]MERO\s*DE\s*PE[CÇ]A)[^\w\n:]*[:\s#]*([A-Z0-9-]{3,20})\b/i);
  if (pnMatch) {
    partNumber = pnMatch[1].trim();
    evidence.push(`Part Number (P/N) identificado: ${partNumber}`);
  }

  let componentSerialNumber: string | null = null;
  const compSnMatch = combinedContext.match(/\b(?:COMPONENT\s*S\/N|S\/N\s*DO\s*COMPONENTE|COMP\s*S\/N)[^\w\n:]*[:\s#]*([A-Z0-9-]{3,20})\b/i);
  if (compSnMatch) {
    componentSerialNumber = compSnMatch[1].trim();
    evidence.push(`Serial do componente identificado: ${componentSerialNumber}`);
  }

  // 10. Operador, Base ou Hangar
  let operatorOrBase: string | null = null;
  const opMatch = combinedContext.match(/\b(?:OPERADOR|CLIENTE|BASE|HANGAR)[:\s]*([A-Za-z0-9\s-]{3,35})\b/i);
  if (opMatch) {
    operatorOrBase = opMatch[1].trim();
  }

  // 11. Avaliação de Confiança e Status Conclusivo vs Inconclusivo
  let confidence: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';
  let status: AviationAnalysisStatus = 'INCONCLUSIVE';

  const ext = extractExtension(originalFileName, mimeType);

  // Regra de Alta Confiança: Matrícula + Tipo de Documento ou Registro
  if (aircraftRegistration && (documentType !== 'DOCUMENTO_GERAL' || recordId)) {
    confidence = 'HIGH';
    status = 'COMPLETED';
  } else if (aircraftRegistration) {
    // Matrícula identificada com certeza
    confidence = 'HIGH';
    status = 'COMPLETED';
  } else if (documentType !== 'DOCUMENTO_GERAL' && recordId) {
    // Tipo de documento + Registro claro (OS, WO, etc.)
    confidence = 'MEDIUM';
    status = 'COMPLETED';
  } else if (documentType !== 'DOCUMENTO_GERAL' && systemOrComponent) {
    // Tipo de documento + Sistema claro
    confidence = 'MEDIUM';
    status = 'COMPLETED';
  } else if (hasSubstantialText && (documentType !== 'DOCUMENTO_GERAL' || aircraftManufacturer)) {
    confidence = 'LOW';
    status = 'COMPLETED';
  } else {
    // Insuficiente, ilegível ou ambíguo
    confidence = 'LOW';
    status = 'INCONCLUSIVE';
    evidence.push('Conteúdo textual insuficiente para classificação aeronáutica confiável. Nome original mantido.');
  }

  // 12. Construção do Nome Sugerido (suggestedFileName)
  let suggestedFileName = originalFileName;

  if (status === 'COMPLETED') {
    const parts: string[] = [];

    // Parte 1: Matrícula (ex: PR-GUO)
    if (aircraftRegistration) {
      parts.push(aircraftRegistration);
    }

    // Parte 2: Tipo de Documento abreviado (ex: OS, LOGBOOK, REL_MANUT)
    if (documentTypeAbbrev) {
      parts.push(documentTypeAbbrev);
    }

    // Parte 3: Sistema abreviado se houver (ex: MOTOR, HIDRAULICO)
    if (systemAbbrev && !parts.includes(systemAbbrev)) {
      parts.push(systemAbbrev);
    }

    // Parte 4: Número de Registro (ex: 1042, FL40)
    if (recordId) {
      // Remover prefixos redundantes do recordId (ex: se recordId já tem "OS-", não duplica)
      const cleanRecord = recordId.replace(/^(OS|WO|O_S|W_O)[_-]?/i, '');
      if (cleanRecord) {
        parts.push(cleanRecord);
      }
    }

    // Parte 5: Data se disponível (ex: 2026-09-15)
    if (documentDate) {
      parts.push(documentDate);
    }

    const candidate = parts.join('_');
    if (candidate) {
      suggestedFileName = sanitizeWindowsFileName(`${candidate}.${ext}`);
    } else {
      suggestedFileName = sanitizeWindowsFileName(originalFileName);
    }
  } else {
    // Quando inconclusivo: preserva o nome original sanitizado para Windows
    suggestedFileName = sanitizeWindowsFileName(originalFileName);
  }

  const aviationData: AviationData = {
    aircraftRegistration,
    aircraftManufacturer,
    aircraftModel,
    aircraftSerialNumber,
    documentType,
    documentTypeLabel,
    recordId,
    documentDate,
    systemOrComponent,
    issueDescription,
    operatorOrBase,
    partNumber,
    componentSerialNumber,
    confidence,
    evidence,
    rawExtractedSnippet: extractedText ? extractedText.substring(0, 300) : undefined,
  };

  return {
    status,
    suggestedFileName,
    aviationData,
    confidence,
    evidence,
  };
}
