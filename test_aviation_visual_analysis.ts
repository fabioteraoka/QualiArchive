import fs from 'fs';
import path from 'path';
import { db } from './server/db';
import { storage } from './server/storage';
import { agent } from './server/agent';
import { CONFIG } from './server/config';
import { aviationAnalysisQueue } from './server/aviationAnalysisQueue';
import {
  isSupportedAviationImage,
  buildVisualSuggestedFileName,
  analyzeAviationImage,
  setVisualAnalysisMock,
} from './server/aviationVisualAnalyzer';
import { sanitizeWindowsFileName } from './server/aviationClassifier';
import { DocumentRecord } from './src/types';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ [FAIL] ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`  ✓ [PASS] ${message}`);
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Criação de um buffer de imagem JPEG válido e mínimo para testes
function createMinimalJpegBuffer(): Buffer {
  // Cabeçalho JPEG SOI (FF D8) + APP0 (FF E0 00 10 ...) + EOI (FF D9)
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
    0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09,
    0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
    0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20,
    0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29,
    0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32,
    0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
    0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00,
    0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
    0x09, 0x0a, 0x0b, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f,
    0x00, 0xbf, 0x00, 0xff, 0xd9,
  ]);
}

async function runAviationVisualAnalysisTests() {
  console.log('================================================================================');
  console.log('[TESTE DE ANÁLISE VISUAL AERONÁUTICA - FASE 2]');
  console.log('Princípio: First preserve; understanding comes later.');
  console.log('================================================================================');

  // Limpeza prévia de dados de teste anteriores
  if (db.cleanTestDataForProduction) {
    db.cleanTestDataForProduction();
  }

  const testGroupJid = '120363999999999998@g.us';
  const testGroupName = 'GRUPO TESTE FOTO AERONAUTICA';
  await db.addGroup(testGroupName, 'Grupo de teste para análise visual de imagens', testGroupJid);

  // --------------------------------------------------------------------------------
  // TESTE 1: SANITIZAÇÃO E NOMENCLATURA VISUAL PARA WINDOWS
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 1] CONSTRUÇÃO E SANITIZAÇÃO DE NOMES VISUAIS PARA WINDOWS ---');
  
  // Cenário 1: Matrícula + Discrepância + Sistema
  const nameDiscWithReg = buildVisualSuggestedFileName('foto_whatsapp_102938.jpg', {
    aircraftRegistration: 'PR-ABC',
    systemOrComponent: 'Hidráulico',
    apparentDiscrepancy: 'Vazamento de fluido',
    confidence: 'HIGH',
  });
  assert(
    nameDiscWithReg === 'PR-ABC_DISCREPANCIA_HIDRAULICO_VAZAMENTO-DE-FLUIDO.jpg',
    `Nome com matrícula e discrepância sanitizado: '${nameDiscWithReg}'`
  );
  assert(!/[\\/:*?"<>|]/.test(nameDiscWithReg), 'Sem caracteres ilegais do Windows');

  // Cenário 2: Matrícula + Placa de Componente com P/N
  const namePlateWithReg = buildVisualSuggestedFileName('img_peca_crua.png', {
    aircraftRegistration: 'PT-XYZ',
    imageCategory: 'PLACA_COMPONENTE',
    systemOrComponent: 'Freio',
    partNumber: '458-9201',
    confidence: 'HIGH',
  });
  assert(
    namePlateWithReg.startsWith('PT-XYZ_') && namePlateWithReg.includes('PN-458-9201') && namePlateWithReg.endsWith('.png'),
    `Nome com placa e P/N gerado corretamente: '${namePlateWithReg}'`
  );

  // Cenário 3: Discrepância sem Matrícula (NÃO inventar matrícula)
  const nameDiscNoReg = buildVisualSuggestedFileName('camera_001.jpg', {
    apparentDiscrepancy: 'Trinca superficial',
    systemOrComponent: 'Trem de Pouso',
    confidence: 'MEDIUM',
  });
  assert(
    !nameDiscNoReg.includes('PR-') && !nameDiscNoReg.includes('PT-'),
    'Não inventa matrícula quando não há evidência visível na foto'
  );
  assert(
    nameDiscNoReg === 'DISCREPANCIA_TREM-DE-POUSO_TRINCA-SUPERFICIAL.jpg',
    `Nome sem matrícula focado na discrepância: '${nameDiscNoReg}'`
  );

  // Cenário 4: Imagem sem elementos úteis (manter nome original)
  const nameLowConfidence = buildVisualSuggestedFileName('foto_aleatoria.jpg', {
    confidence: 'LOW',
  });
  assert(
    nameLowConfidence === 'foto_aleatoria.jpg',
    `Baixa confiança mantém o nome original: '${nameLowConfidence}'`
  );

  // --------------------------------------------------------------------------------
  // TESTE 2: RECONHECIMENTO DE FORMATOS DE IMAGEM SUPORTADOS
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 2] FORMATOS SUPORTADOS E REJEIÇÃO DEFENSIVA ---');
  assert(isSupportedAviationImage('foto.jpg', 'image/jpeg'), 'JPEG suportado');
  assert(isSupportedAviationImage('foto.jpeg'), 'JPG por extensão suportado');
  assert(isSupportedAviationImage('placa.png', 'image/png'), 'PNG suportado');
  assert(isSupportedAviationImage('peca.webp', 'image/webp'), 'WEBP suportado');
  assert(!isSupportedAviationImage('manual.pdf', 'application/pdf'), 'PDF não é tratado como imagem visual');
  assert(!isSupportedAviationImage('dados.xlsx'), 'Planilha não é tratada como imagem visual');
  assert(!isSupportedAviationImage('script.exe'), 'Executável rejeitado defensivamente');

  // --------------------------------------------------------------------------------
  // TESTE 3: ANÁLISE DESATIVADA POR PADRÃO (ENABLE_VISUAL_ANALYSIS=false)
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 3] COMPORTAMENTO COM ANÁLISE VISUAL DESATIVADA ---');
  // Força mock nulo e funcionalidade desativada
  setVisualAnalysisMock(null);
  const sampleJpeg = createMinimalJpegBuffer();

  const disabledResult = await analyzeAviationImage(sampleJpeg, 'inspecao_motor.jpg', 'image/jpeg');
  assert(disabledResult.status === 'INCONCLUSIVE', `Status inconclusivo quando desativado: ${disabledResult.status}`);
  assert(disabledResult.confidence === 'LOW', 'Confiança LOW quando desativado');
  assert(disabledResult.suggestedFileName === 'inspecao_motor.jpg', 'Nome original mantido');
  assert(
    Boolean(
      disabledResult.lastError?.includes('ENABLE_VISUAL_ANALYSIS') ||
      disabledResult.lastError?.includes('desativada') ||
      disabledResult.lastError?.includes('GEMINI_API_KEY')
    ),
    `Causa operacional registrada no lastError: ${disabledResult.lastError}`
  );

  // --------------------------------------------------------------------------------
  // TESTE 4: LIMITE MÁXIMO DE TAMANHO (PROTEÇÃO CONTRA CONSUMO DE MEMÓRIA)
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 4] PROTEÇÃO CONTRA IMAGENS EXCESSIVAS (> 6MB) ---');
  // Simula buffer de 7MB
  const oversizedBuffer = Buffer.alloc(7 * 1024 * 1024, 0xaa);
  const oversizedResult = await analyzeAviationImage(oversizedBuffer, 'foto_pesada_8k.jpg', 'image/jpeg');
  assert(oversizedResult.status === 'INCONCLUSIVE', 'Imagem grande não processada para evitar exaustão de memória');
  assert(Boolean(oversizedResult.lastError?.includes('limite de tamanho')), `lastError relata limite excedido: ${oversizedResult.lastError}`);
  assert(oversizedResult.suggestedFileName === 'foto_pesada_8k.jpg', 'Nome original mantido intacto');

  // --------------------------------------------------------------------------------
  // TESTE 5: ARQUIVO VAZIO OU CORROMPIDO
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 5] ARQUIVO DE IMAGEM VAZIO / CORROMPIDO ---');
  const emptyResult = await analyzeAviationImage(Buffer.alloc(0), 'corrompido.jpg', 'image/jpeg');
  assert(emptyResult.status === 'INCONCLUSIVE', 'Arquivo vazio classificado como INCONCLUSIVE');
  assert(emptyResult.confidence === 'LOW', 'Confiança baixa para arquivo vazio');

  // --------------------------------------------------------------------------------
  // TESTE 6: IDENTIFICAÇÃO DE PLACA COM P/N E S/N (MOCK CONTROLADO)
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 6] IDENTIFICAÇÃO DE PLACA COM P/N E S/N (MOCK CONTROLADO) ---');
  // Configura resposta simulada para teste de placa de componente
  setVisualAnalysisMock(async (buf, name) => {
    return {
      status: 'COMPLETED',
      suggestedFileName: buildVisualSuggestedFileName(name, {
        imageCategory: 'PLACA_COMPONENTE',
        systemOrComponent: 'Valvula Hidraulica',
        partNumber: '458-9201-01',
        componentSerialNumber: 'HYD-998231',
        confidence: 'HIGH',
      }),
      aviationData: {
        documentType: 'PLACA_COMPONENTE',
        documentTypeLabel: 'Placa de Componente',
        systemOrComponent: 'Válvula Hidráulica',
        partNumber: '458-9201-01',
        componentSerialNumber: 'HYD-998231',
        confidence: 'HIGH',
        evidence: [
          'Placa de identificação metálica visível na carcaça da válvula',
          'P/N 458-9201-01 legível em alto-relevo',
          'S/N HYD-998231 estampado na etiqueta',
        ],
        analysisMode: 'VISUAL_MULTIMODAL',
        imageCategory: 'PLACA_COMPONENTE',
        visualObservation: 'Placa de identificação fixada em atuador hidráulico',
        visiblePlatesOrLabels: ['P/N: 458-9201-01', 'S/N: HYD-998231', 'MFG: PARKER'],
        isPreliminaryVisualObservation: true,
      },
      confidence: 'HIGH',
      evidence: ['Placa de identificação metálica visível na carcaça da válvula'],
      lastError: null,
    };
  });

  const plateResult = await analyzeAviationImage(sampleJpeg, 'foto_placa_valvula.jpg', 'image/jpeg');
  assert(plateResult.status === 'COMPLETED', `Status da placa concluído: ${plateResult.status}`);
  assert(plateResult.aviationData.partNumber === '458-9201-01', 'P/N extraído com fidelidade');
  assert(plateResult.aviationData.componentSerialNumber === 'HYD-998231', 'S/N extraído com fidelidade');
  assert(plateResult.suggestedFileName.includes('PN-458-9201-01'), `Nome sugerido contém o P/N: ${plateResult.suggestedFileName}`);
  assert(plateResult.aviationData.aircraftRegistration === undefined || plateResult.aviationData.aircraftRegistration === null, 'NÃO inventa matrícula de aeronave para peça avulsa');
  assert(plateResult.aviationData.isPreliminaryVisualObservation === true, 'Sinaliza observação preliminar sem emitir laudo técnico');

  // --------------------------------------------------------------------------------
  // TESTE 7: DISCREPÂNCIA VISUAL OBSERVADA (DIFERENCIAÇÃO OBSERVAÇÃO VS LAUDO)
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 7] DISCREPÂNCIA VISUAL EM TREM DE POUSO (SEM LAUDO DE VOO) ---');
  setVisualAnalysisMock(async (buf, name) => {
    return {
      status: 'COMPLETED',
      suggestedFileName: buildVisualSuggestedFileName(name, {
        imageCategory: 'DISCREPANCIA_VISUAL',
        systemOrComponent: 'Trem de Pouso',
        apparentDiscrepancy: 'Vazamento de fluido',
        confidence: 'MEDIUM',
      }),
      aviationData: {
        documentType: 'DISCREPANCIA_VISUAL',
        documentTypeLabel: 'Discrepância Visual',
        systemOrComponent: 'Trem de Pouso Principal',
        apparentDiscrepancy: 'Vazamento de fluido avermelhado',
        visualObservation: 'Mancha úmida com fluido avermelhado visível na junta do amortecedor',
        confidence: 'MEDIUM',
        evidence: [
          'Vestígio visual de fluido avermelhado próximo à vedação do pistão',
          'Componente compatível com perna do trem de pouso principal',
        ],
        analysisMode: 'VISUAL_MULTIMODAL',
        imageCategory: 'DISCREPANCIA_VISUAL',
        isPreliminaryVisualObservation: true,
      },
      confidence: 'MEDIUM',
      evidence: ['Vestígio visual de fluido avermelhado próximo à vedação do pistão'],
      lastError: null,
    };
  });

  const discResult = await analyzeAviationImage(sampleJpeg, 'inspecao_perna_trem.jpg', 'image/jpeg');
  assert(discResult.status === 'COMPLETED', 'Discrepância visual concluída');
  assert(discResult.aviationData.apparentDiscrepancy?.includes('fluido') === true, 'Discrepância descrita como observação de fluido');
  assert(!discResult.suggestedFileName.includes('PR-'), 'Nome não alucina matrícula sem evidência');
  assert(discResult.suggestedFileName.includes('DISCREPANCIA'), 'Nome sugerido classifica a anomalia visual');

  // --------------------------------------------------------------------------------
  // TESTE 8: IMAGEM NÃO-AERONÁUTICA / RUÍDO / SEM DADOS IDENTIFICÁVEIS
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 8] FOTOGRAFIA NÃO-AERONÁUTICA / RUÍDO ---');
  setVisualAnalysisMock(async (buf, name) => {
    return {
      status: 'INCONCLUSIVE',
      suggestedFileName: sanitizeWindowsFileName(name),
      aviationData: {
        documentType: 'FOTO_TECNICA',
        documentTypeLabel: 'Fotografia Técnica',
        confidence: 'LOW',
        evidence: ['Nenhum elemento técnico aeronáutico reconhecível na fotografia.'],
        analysisMode: 'VISUAL_MULTIMODAL',
        imageCategory: 'OUTROS',
        isPreliminaryVisualObservation: true,
      },
      confidence: 'LOW',
      evidence: ['Nenhum elemento técnico aeronáutico reconhecível na fotografia.'],
      lastError: null,
    };
  });

  const noiseResult = await analyzeAviationImage(sampleJpeg, 'foto_equipe.jpg', 'image/jpeg');
  assert(noiseResult.status === 'INCONCLUSIVE', 'Classificação INCONCLUSIVE para foto sem elementos aeronáuticos');
  assert(noiseResult.confidence === 'LOW', 'Confiança LOW para foto sem dados');
  assert(noiseResult.suggestedFileName === 'foto_equipe.jpg', 'Preserva nome original sem inventar dados');

  // --------------------------------------------------------------------------------
  // TESTE 9: PRESERVAÇÃO INTEGRAL DE BYTES E SHA-256 NA FILA DE CAPTURA DO AGENTE
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 9] PRESERVAÇÃO ABSOLUTA DE BYTES NO PIPELINE COMPLETO ---');
  // Reativa mock para simular detecção visual completa no fluxo integrado
  setVisualAnalysisMock(async (buf, name) => {
    return {
      status: 'COMPLETED',
      suggestedFileName: 'PR-GUO_DISCREPANCIA_MOTOR_CORROSAO.jpg',
      aviationData: {
        aircraftRegistration: 'PR-GUO',
        aircraftManufacturer: 'Embraer',
        aircraftModel: 'Phenom 300',
        systemOrComponent: 'Carenagem do Motor',
        apparentDiscrepancy: 'Ponto de corrosão superficial',
        visualObservation: 'Marca de oxidação superficial visível no bordo da carenagem com matrícula PR-GUO legível',
        confidence: 'HIGH',
        evidence: [
          'Matrícula PR-GUO visível na fuselagem/carenagem',
          'Ponto de corrosão superficial localizado no rebite 4',
        ],
        analysisMode: 'VISUAL_MULTIMODAL',
        imageCategory: 'DISCREPANCIA_VISUAL',
        isPreliminaryVisualObservation: true,
      },
      confidence: 'HIGH',
      evidence: ['Matrícula PR-GUO visível na fuselagem/carenagem'],
      lastError: null,
    };
  });

  const testImageBuffer = createMinimalJpegBuffer();
  const initialSha256 = storage.computeSha256(testImageBuffer);

  const captureStart = Date.now();
  const captureResult = await agent.processIncomingAttachment({
    groupId: testGroupJid,
    groupName: testGroupName,
    senderId: '5511999990001@s.whatsapp.net',
    senderName: 'Inspetor Visual',
    fileName: 'carenagem_motor_original.jpg',
    mimeType: 'image/jpeg',
    fileBuffer: testImageBuffer,
    whatsappMessageId: `wamid_visual_test_${Date.now()}`,
  });
  const captureDuration = Date.now() - captureStart;

  assert(captureResult.success, 'Captura da imagem concluída com sucesso');
  assert(captureDuration < 500, `Captura instantânea e não-bloqueante (${captureDuration}ms)`);

  const doc = captureResult.document!;
  assert(doc.sha256 === initialSha256, 'SHA-256 pré-preservação idêntico ao buffer recebido');

  // Aguarda ciclo assíncrono da fila de análise em segundo plano
  let analyzedDoc: DocumentRecord | undefined;
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    analyzedDoc = db.getDocumentById(doc.id);
    if (analyzedDoc?.analysisStatus === 'COMPLETED' || analyzedDoc?.analysisStatus === 'INCONCLUSIVE') {
      break;
    }
  }

  assert(analyzedDoc?.analysisStatus === 'COMPLETED', `Análise visual assíncrona concluída: ${analyzedDoc?.analysisStatus}`);
  assert(analyzedDoc?.suggestedFileName === 'PR-GUO_DISCREPANCIA_MOTOR_CORROSAO.jpg', `Nome sugerido persistido no banco: ${analyzedDoc?.suggestedFileName}`);
  assert(analyzedDoc?.aviationData?.analysisMode === 'VISUAL_MULTIMODAL', 'Modo registrado como VISUAL_MULTIMODAL');
  assert(analyzedDoc?.aviationData?.isPreliminaryVisualObservation === true, 'Sinalizador de observação preliminar ativo');

  // VALIDAÇÃO INEGOCIÁVEL DE INTEGRIDADE: Bytes em disco continuam 100% idênticos
  const physicalPath = analyzedDoc!.physicalPath!;
  assert(fs.existsSync(physicalPath), `Arquivo de imagem existe fisicamente em: ${physicalPath}`);
  const diskBuffer = fs.readFileSync(physicalPath);
  const diskHash = storage.computeSha256(diskBuffer);

  assert(diskHash === initialSha256, 'INTEGRIDADE CONFIRMADA: SHA-256 em disco permaneceu rigorosamente inalterado');
  assert(diskBuffer.equals(testImageBuffer), 'INTEGRIDADE CONFIRMADA: Nenhum byte foi recomprimido ou alterado');
  assert(analyzedDoc!.originalFileName === 'carenagem_motor_original.jpg', 'Nome original de custódia mantido');

  // --------------------------------------------------------------------------------
  // TESTE 10: IDEMPOTÊNCIA E RECUPERAÇÃO APÓS REINICIALIZAÇÃO
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 10] IDEMPOTÊNCIA E RECUPERAÇÃO NA FILA ---');
  // Enfileiramento redundante do mesmo documento
  const reEnqueue = await aviationAnalysisQueue.enqueue(doc.id, 'carenagem_motor_original.jpg');
  assert(Boolean(reEnqueue), 'Re-enfileiramento processado com segurança');

  // Recuperação de itens interrompidos
  const recovery = await aviationAnalysisQueue.recoverAndProcessQueue();
  assert(typeof recovery.recoveredCount === 'number', 'Recuperação de fila de análise funcional');

  // --------------------------------------------------------------------------------
  // TESTE 11: VALIDAÇÃO DE CONTEÚDO REAL (MAGIC BYTES) E REJEIÇÃO DE EXTENSÕES FORJADAS
  // --------------------------------------------------------------------------------
  console.log('\n--- [TESTE 11] MAGIC BYTES E DEFESA CONTRA EXTENSÕES FORJADAS ---');
  setVisualAnalysisMock(null); // Sem mock, testa o validador real

  // Buffer de arquivo executável / texto simulando fake .jpg
  const fakeImageBuffer = Buffer.from('MZ\x90\x00\x03\x00\x00\x00Este não é um arquivo JPEG real!');
  const forgedResult = await analyzeAviationImage(fakeImageBuffer, 'payload_malicioso.jpg', 'image/jpeg');
  assert(forgedResult.status === 'INCONCLUSIVE', 'Arquivo com magic bytes inválidos marcado como INCONCLUSIVE');
  assert(forgedResult.confidence === 'LOW', 'Confiança LOW para arquivo com assinatura binária forjada');
  assert(forgedResult.suggestedFileName === 'payload_malicioso.jpg', 'Nome original preservado');
  assert(Boolean(forgedResult.lastError?.includes('magic bytes') || forgedResult.lastError?.includes('assinatura binária')), `lastError relata assinatura binária inválida: ${forgedResult.lastError}`);

  // Limpeza de teste
  setVisualAnalysisMock(null);
  if (db.cleanTestDataForProduction) {
    db.cleanTestDataForProduction();
  }

  console.log('================================================================================');
  console.log('SUCESSO TOTAL: TODOS OS 11 TESTES DE ANÁLISE VISUAL AERONÁUTICA APROVADOS COM ÊXITO!');
  console.log('================================================================================');
}

runAviationVisualAnalysisTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('Falha nos testes de análise visual:', err);
    process.exit(1);
  });
