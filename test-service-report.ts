/**
 * Testes da leitura de textos de atendimento (parser + captura + pacote).
 * Nomes fictícios. Rodar: npx tsx test-service-report.ts
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  parseServiceReport,
  serviceReportIdempotencyKey,
  serviceReportDocumentTerms,
} from './server/passage/serviceReportParser';
import { PassageService } from './server/passage/passageService';
import {
  PassageGroup,
  PassageQueueItem,
  PassageStateStore,
  ServiceReportRecord,
  ServiceReportStore,
} from './server/passage/types';

// Exemplo no formato real, com nomes fictícios.
const EXEMPLO = `OPERADORA EXEMPLO/IMPACTO AVIATION
OS:   VCP9466/26
DATA..... 18/DEC/2026
MATRÍCULA CS-TSW
A/C...............: B777
VOO............:- AD8752
ORIG/DEST...  VCP/LIS
COMB KG....:- 75T
POSIÇÃO......:- A02
POUSO.. 21:16
DECOLOU...: 00:17
CHECK........: T1
REPORT: NULL
ACTION: NULL
TOOLS....: NULL

TEC1: SILVA
Atendimento
TEC2: SOUZA
Atendimento

OLEO: ENG1: 3QT   ENG2: 4QT

HILs ABERTAS: 234/26 - C187/26
HILs ENCERRADAS: NILL`;

const p = parseServiceReport(EXEMPLO);
assert.equal(p.isServiceReport, true);
assert.equal(p.serviceOrder, 'VCP9466/26');
assert.equal(p.date, '2026-12-18');
assert.equal(p.registration, 'CS-TSW');
assert.equal(p.aircraftType, 'B777');
assert.equal(p.flight, 'AD8752');
assert.equal(p.origin, 'VCP');
assert.equal(p.destination, 'LIS');
assert.equal(p.fuelKg, 75000);
assert.equal(p.position, 'A02');
assert.equal(p.landingTime, '21:16');
assert.equal(p.takeoffTime, '00:17');
assert.equal(p.checkType, 'T1');
assert.equal(p.report, null);
assert.equal(p.action, null);
assert.equal(p.tools, null);
assert.deepEqual(p.technicians, [
  { name: 'SILVA', role: 'Atendimento' },
  { name: 'SOUZA', role: 'Atendimento' },
]);
assert.deepEqual(p.oil, [
  { engine: 1, quarts: 3 },
  { engine: 2, quarts: 4 },
]);
assert.deepEqual(p.openHils, ['234/26', 'C187/26']);
assert.deepEqual(p.closedHils, []);
assert.deepEqual(p.issues, []);
assert.equal(
  serviceReportIdempotencyKey(p, 'msg1'),
  'os:VCP9466/26|2026-12-18|CS-TSW'
);
assert.deepEqual(serviceReportDocumentTerms(p).sort(), ['187', '234', '9466']);

// Variante: ordem trocada, abreviações, DEZ, kg com milhar, NIL, técnico com papel inline.
const VARIANTE = `matricula: pr-xyz; voo: la1234; data: 02/dez/26
os vcp1234/26
combustivel: 12.500 kg
pouso 0930
decolagem: 11h05
check: daily
report: luz de taxi inoperante
action: lampada substituida
tools: nil
tec1: COSTA - Atendimento
oleo eng2 5qt eng1 4qt
hils abertas: nil
hils fechadas: 100/26, C 101 26`;
const v = parseServiceReport(VARIANTE);
assert.equal(v.isServiceReport, true);
assert.equal(v.registration, 'PR-XYZ');
assert.equal(v.flight, 'LA1234');
assert.equal(v.date, '2026-12-02');
assert.equal(v.serviceOrder, 'VCP1234/26');
assert.equal(v.fuelKg, 12500);
assert.equal(v.landingTime, '09:30');
assert.equal(v.takeoffTime, '11:05');
assert.equal(v.checkType, 'DAILY');
assert.equal(v.report, 'luz de taxi inoperante');
assert.equal(v.tools, null);
assert.deepEqual(v.technicians, [{ name: 'COSTA', role: 'Atendimento' }]);
assert.deepEqual(v.oil, [
  { engine: 1, quarts: 4 },
  { engine: 2, quarts: 5 },
]);
assert.deepEqual(v.openHils, []);
assert.deepEqual(v.closedHils, ['100/26', 'C101/26']);

// Combustível sem unidade e pequeno: incerto, marcado, nunca chutado.
const incerto = parseServiceReport(EXEMPLO.replace('75T', '75'));
assert.equal(incerto.fuelKg, null);
assert.ok(incerto.issues.some((i) => i.includes('sem unidade')));

// Conversa comum não é relatório.
const conversa = parseServiceReport('bom dia pessoal, alguem viu a OS de ontem?\nvaleu!');
assert.equal(conversa.isServiceReport, false);


// Exemplos reais de incerteza relatados em 20/12/2026 (nomes como vieram).
const INTUITIVO = `AVION EXPRES/IMPACTO AVIATION
OS: VCP9467/26
DATA: 20/DEC/2026
MATRICULA: PR-ABC
VOO: SOLO
POUSO: : SOLO
CHECK: TRANSIT
TEC1: Petrella 10:00 /15:00
TEC2: Jorge 10:00 / 15:00`;
const it1 = parseServiceReport(INTUITIVO);
assert.equal(it1.operator, 'AVION EXPRESS');
assert.equal(it1.provider, 'IMPACTO AVIATION');
assert.equal(it1.base, 'VCP');
assert.equal(it1.flight, 'SOLO');
assert.equal(it1.landingTime, null);
assert.deepEqual(it1.technicians.map((t) => t.name), ['PETRELLA', 'JORGE']);
assert.equal(it1.entryTime, '10:00');
assert.equal(it1.exitTime, '15:00');
assert.deepEqual(it1.issues, []);

const INTUITIVO2 = `KOREAN AIR CARGO/IMPACTO AVIATION
OS: GRU8001/26
DATA: 20/DEC/2026
MATRICULA: HL8005
VOO: KAL 274
CHECK: TRANSIT
EQUIPE: FÁBIO 07:00, KESLEY 07:00, GARCEZ 07:00- 17:00 HE 2:00`;
const it2 = parseServiceReport(INTUITIVO2);
assert.equal(it2.operator, 'KOREAN AIR CARGO');
assert.equal(it2.base, 'GRU');
assert.equal(it2.registration, 'HL8005');
assert.equal(it2.flight, 'KAL274');
assert.deepEqual(it2.technicians.map((t) => t.name), ['FABIO', 'KESLEY', 'GARCEZ']);
assert.equal(it2.entryTime, '07:00');
assert.equal(it2.exitTime, '17:00');
assert.equal(it2.overtimeMinutes, 120);
assert.deepEqual(it2.issues, []);

// Saudação/intro de REC não vira empresa; empresa real vem depois.
const REC = parseServiceReport(`Boa noite!

Segue máscara de resumo diário.
EUROATLANTIC/IMPACTO
OS: REC1234/26
DATA: 20/DEC/2026
MATRICULA: CS-TSW
VOO: SOLO`);
assert.equal(REC.operator, 'EUROATLANTIC');
const REC2 = parseServiceReport(`UBoa noite!
Segue máscara de resumo diário AEB/IMPACTO
MANUT RECIFE
OS: REC1235/26
DATA: 20/DEC/2026
MATRICULA: PR-ABC
VOO: SOLO`);
assert.equal(REC2.operator, 'AEB');
// Variantes CMA CGM unificam.
for (const v of ['CMA hoje', 'MA - CGM AIR CARGO', 'CMA - CGM AIR CARGO', 'CMA CGM AIR CARGO']) {
  const cma = parseServiceReport(`${v}\nIMPACTO AVIATION\nOS: VCP5261/26\nDATA: 30/08/2026\nMATRICULA: F-HMRB\nVOO: SOLO`);
  assert.equal(cma.operator, 'CMA CGM', v);
}
// Linha única com pipes e vários rótulos.
const PIPE = parseServiceReport(`PASSAGEM DE SERVIÇO – IMPACTO MNT
BASE: VCP | EMPRESA: EuroAtlantic | DATA: 2026-12-15 | ACFT: CS-TSW | VOO: SOLO`);
assert.equal(PIPE.operator, 'EUROATLANTIC');
assert.equal(PIPE.base, 'VCP');

// Saudação + intro não são empresa: a empresa vem nas linhas seguintes.
const SAUDACAO = `BOA NOITE!
SEGUE MASCARA DE RESPOSTA
EUROATLANTIC/IMPACTO AVIATION
MANUT RECIFE
OS: REC1234/26
DATA: 20/DEC/2026
MATRICULA: CS-TXX
VOO: TP123
CHECK: TRANSIT`;
const s1 = parseServiceReport(SAUDACAO);
assert.equal(s1.operator, 'EUROATLANTIC');
assert.equal(s1.provider, 'IMPACTO AVIATION');
assert.deepEqual(s1.issues, []);

// Typo com letra grudada e saudação da manhã/tarde também não viram empresa.
for (const greet of ['UBOA NOITE!', 'BOM DIA PESSOAL', 'Boa tarde!']) {
  const g = parseServiceReport(SAUDACAO.replace('BOA NOITE!', greet));
  assert.equal(g.operator, 'EUROATLANTIC', greet);
}

// Sem empresa identificável após a saudação: null + incerteza, sem chutar
// ("MANUT RECIFE" não é empresa).
const SEM_EMPRESA = SAUDACAO.replace('EUROATLANTIC/IMPACTO AVIATION\n', '');
const s2 = parseServiceReport(SEM_EMPRESA);
assert.equal(s2.operator, null);
assert.ok(s2.issues.includes('empresa ausente'));

// Empresa rotulada continua valendo mesmo com saudação antes.
const ROTULADA = parseServiceReport(`BOA NOITE!\nEMPRESA: CMA - CGM AIR CARGO\nOS: GRU1234/26\nDATA: 20/DEC/2026\nMATRICULA: F-XXXX\nVOO: 5Y123`);
assert.equal(ROTULADA.operator, 'CMA CGM');

// Aliases CMA CGM observados normalizam para "CMA CGM".
for (const alias of ['CMA HOJE', 'CMA - CGM AIR CARGO', 'MA - CGM AIR CARGO', 'CMA CGM AIR CARGO', 'CMA CGM']) {
  const a = parseServiceReport(`${alias}\nOS: GRU1234/26\nDATA: 20/DEC/2026\nMATRICULA: F-XXXX\nVOO: 5Y123`);
  assert.equal(a.operator, 'CMA CGM', alias);
}


// Nome do mecânico sem sufixo grudado; PERNOITE/PNT é período do serviço.
const PERNOITE = parseServiceReport(`EUROATLANTIC/IMPACTO AVIATION
OS: REC2001/26
DATA: 20/DEC/2026
MATRICULA: CS-TSW
VOO: PNT
POUSO: PERNOITE
DECOLOU: PNT
COMB KG: PNT
TEC1: KESLEY HE
TEC2: FABIO 07:00 AS 17:00 HE 02
TEC3: LUCAS ATENDIMENTO
TEC4: GARCEZ DAS 07 AS 17H +2HE`);
assert.equal(PERNOITE.servicePeriod, 'PERNOITE');
assert.equal(PERNOITE.flight, null);
assert.deepEqual(PERNOITE.technicians.map((t) => t.name), ['KESLEY', 'FABIO', 'LUCAS', 'GARCEZ']);
assert.equal(PERNOITE.technicians[2].role, 'Atendimento');
assert.equal(PERNOITE.technicians[1].startTime, '07:00');
assert.equal(PERNOITE.technicians[1].endTime, '17:00');
assert.equal(PERNOITE.technicians[3].startTime, '07:00');
assert.equal(PERNOITE.technicians[3].endTime, '17:00');
assert.ok(!PERNOITE.issues.some((i) => /ilegível|voo ausente/.test(i)), PERNOITE.issues.join(';'));

// TRANSITO também é período; faixa "HE: 00:00 AS 06:00" é início/fim.
const TRANSITO = parseServiceReport(`AVION EXPRESS/IMPACTO AVIATION
OS: VCP2002/26
DATA: 20/DEC/2026
MATRICULA: PR-ABC
VOO: SOLO
CHECK: TRANSIT
TEC1: VERLAN HE: 00:00 AS 06:00`);
assert.equal(TRANSITO.servicePeriod, 'TRANSITO');
assert.deepEqual(TRANSITO.technicians.map((t) => t.name), ['VERLAN']);
assert.equal(TRANSITO.technicians[0].startTime, '00:00');
assert.equal(TRANSITO.technicians[0].endTime, '06:00');

// Captura + idempotência + pacote, com store simulado.
class FakeStore implements PassageStateStore, ServiceReportStore {
  reports = new Map<string, ServiceReportRecord>();
  async init() {}
  async upsertGroup(_g: PassageGroup) {}
  async listGroups() { return []; }
  async registerReceived(item: PassageQueueItem) { return item; }
  async getQueueItem() { return undefined; }
  async updateQueueItem() {}
  async listQueueItems() { return []; }
  async getMeta() { return undefined; }
  async setMeta() {}
  async upsertServiceReport(record: ServiceReportRecord) {
    const existing = this.reports.get(record.idempotencyKey);
    if (existing) return { record: existing, deduplicated: true };
    this.reports.set(record.idempotencyKey, record);
    return { record, deduplicated: false };
  }
  async listServiceReports(status?: ServiceReportRecord['status']) {
    return [...this.reports.values()].filter((r) => !status || r.status === status);
  }
  async findArchivedDocuments(_groupJid: string, terms: string[]) {
    assert.ok(terms.includes('9466'));
    return [{ messageId: 'doc1', fileName: 'OS 9466 TSW.pdf', remotePath: 'grupo/2026/12/19/OS 9466 TSW.pdf' }];
  }
}

async function main() {
  const store = new FakeStore();
  const driveFiles = new Map<string, any>();
  const fakeDrive = {
    async putIfAbsent(args: any) {
      const existing = driveFiles.get(args.idempotencyKey);
      if (existing) return { ...existing, alreadyExisted: true };
      const info = { remoteId: `drive-${driveFiles.size + 1}`, remotePath: args.remotePath, sizeBytes: args.buffer.length, alreadyExisted: false };
      driveFiles.set(args.idempotencyKey, info);
      return info;
    },
    async stat() { return undefined; },
  };
  const service = new PassageService(
    store,
    fakeDrive,
    fs.mkdtempSync(path.join(os.tmpdir(), 'qualiarchive-sr-'))
  );
  const input = {
    messageId: 'msg-1', groupJid: '123@g.us', groupName: 'Grupo Teste',
    senderId: '5511', senderName: 'Mecânico Teste',
    receivedAt: '2026-12-19T01:00:00.000Z', text: EXEMPLO,
  };
  const first = await service.captureTextMessage(input);
  assert.ok(first && !first.deduplicated);
  assert.equal(first.record.status, 'PENDENTE_ENVIO');
  assert.equal(first.record.linkedDocuments.length, 1);

  // Reenvio com outra mensagem e formatação: mesma chave, não duplica.
  const again = await service.captureTextMessage({ ...input, messageId: 'msg-2' });
  assert.ok(again && again.deduplicated);
  assert.equal(store.reports.size, 1);

  // Conversa comum: nada gravado.
  const chat = await service.captureTextMessage({ ...input, messageId: 'msg-3', text: 'valeu pessoal' });
  assert.equal(chat, null);
  assert.equal(store.reports.size, 1);

  const pkg = await service.exportServiceReportPackage();
  assert.equal(pkg.format, 'qualiarchive-passagem-v1');
  assert.equal(pkg.count, 1);
  assert.equal(pkg.records[0].idempotencyKey, 'os:VCP9466/26|2026-12-18|CS-TSW');
  assert.equal((pkg.records[0].normalized as any).fuelKg, 75000);
  assert.ok(pkg.records[0].rawText.includes('VCP9466/26'));
  assert.equal(pkg.records[0].linkedDocuments[0].fileName, 'OS 9466 TSW.pdf');
  // Contrato da tela de importação da Passagem: schema + items + originalText.
  assert.equal(pkg.schema, 'qualiarchive-passagem-v1');
  assert.ok(Array.isArray(pkg.items) && pkg.items.length === 1);
  assert.equal(pkg.items[0].originalText, pkg.items[0].rawText);
  assert.equal(pkg.items[0].matricula, 'CS-TSW');
  assert.equal(pkg.items[0].data, '2026-12-18');
  assert.equal(typeof pkg.items[0].uncertain, 'boolean');
  assert.equal(pkg.items[0].base, 'VCP');
  assert.equal(pkg.items[0].empresa, 'OPERADORA EXEMPLO');

  // Pacote salvo no Drive: conferido, idempotente, sem marcar ENVIADO.
  const saved = await service.saveServiceReportPackageToDrive();
  assert.equal(saved.count, 1);
  assert.equal(saved.alreadyExisted, false);
  assert.ok(saved.remotePath.startsWith('Passagem de Servico/pacotes/qualiarchive-passagem-'));
  const savedAgain = await service.saveServiceReportPackageToDrive();
  assert.equal(savedAgain.alreadyExisted, true);
  assert.equal(driveFiles.size, 1);
  assert.equal([...store.reports.values()][0].status, 'PENDENTE_ENVIO');
  const counts = await service.serviceReportCounts();
  assert.deepEqual(counts, { pendenteEnvio: 1, revisao: 0, total: 1 });
  assert.ok(pkg.packageId && pkg.counts.pendenteEnvio === 1);

  console.log('PASS test-service-report: parser, variantes, incerteza marcada, captura idempotente, pacote exportável');
}

main().catch((err) => { console.error(err); process.exit(1); });
