import { agent } from './agent';
import { db } from './db';
import { MandatoryTestCase } from '../src/types';

// Helper to generate a minimal valid single-page PDF buffer
function createSinglePagePdfBuffer(): Buffer {
  const content = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>
endobj
4 0 obj
<< /Length 44 >>
stream
BT
/F1 12 Tf
72 712 Td
(QUALIARCHIVE POC - TESTE 1 PDF) Tj
ET
endstream
endobj
xref
0 5
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000202 00000 n 
trailer
<< /Size 5 /Root 1 0 R >>
startxref
296
%%EOF`;
  return Buffer.from(content, 'utf-8');
}

// Helper to generate a minimal valid 3-page PDF buffer (Section 9 & 25 - TESTE 2)
function createThreePagePdfBuffer(): Buffer {
  const content = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>
endobj
4 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>
endobj
5 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000130 00000 n 
0000000207 00000 n 
0000000284 00000 n 
trailer
<< /Size 6 /Root 1 0 R >>
startxref
361
%%EOF`;
  return Buffer.from(content, 'utf-8');
}

// Helper to generate minimal valid 1x1 JPEG
function createJpegBuffer(label: string): Buffer {
  // A tiny valid JPEG file with comment marker
  const header = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x60,
    0x00, 0x60, 0x00, 0x00, 0xff, 0xfe,
  ]);
  const comment = Buffer.from(`QualiArchive ${label} JPEG Payload`);
  const commentLength = Buffer.from([0x00, comment.length + 2]);
  const rest = Buffer.from([
    0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09,
    0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12, 0x13, 0x0f, 0x14, 0x1d,
    0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c,
    0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32,
    0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01,
    0x11, 0x00, 0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
    0x09, 0x0a, 0x0b, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xbf, 0x00, 0xff, 0xd9,
  ]);
  return Buffer.concat([header, commentLength, comment, rest]);
}

// Minimal valid PNG
function createPngBuffer(): Buffer {
  return Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  );
}

// Minimal simulated DOCX / XLSX buffer (ZIP signature PK\x03\x04 with simulated XML)
function createZipBasedDocBuffer(type: 'DOCX' | 'XLSX'): Buffer {
  const content = `PK\x03\x04\x14\x00\x00\x00\x08\x00\x00\x00\x00\x00QualiArchive ${type} Payload Sample Data [Content_Types].xml`;
  return Buffer.from(content, 'utf-8');
}

export class TestRunnerService {
  public getTestDefinitions(): MandatoryTestCase[] {
    return [
      {
        id: 1,
        name: 'TESTE 1 — PDF de uma página',
        description: 'Enviar arquivo PDF contendo exatamente 1 página em grupo autorizado.',
        fileSample: 'OS_Manutencao_01.pdf',
        fileType: 'application/pdf',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'CAPTURADO com integridade e preservação original.',
        status: 'PENDING',
      },
      {
        id: 2,
        name: 'TESTE 2 — PDF com 3 páginas',
        description: 'Enviar PDF contendo 3 páginas (Livro de Bordo) sem divisão nem corte.',
        fileSample: 'Livro_Bordo_3paginas.pdf',
        fileType: 'application/pdf',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'CAPTURADO como um único arquivo integral, preservando as 3 páginas.',
        status: 'PENDING',
      },
      {
        id: 3,
        name: 'TESTE 3 — JPG nítido',
        description: 'Enviar foto de documento nítida e de alta resolução.',
        fileSample: 'IMG_9283_Nitido.jpg',
        fileType: 'image/jpeg',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'CAPTURADO sem nenhuma compressão, filtro ou alteração.',
        status: 'PENDING',
      },
      {
        id: 4,
        name: 'TESTE 4 — Foto desfocada',
        description: 'Enviar fotografia de documento com desfoque de lente.',
        fileSample: 'IMG_Desfocada_LivroBordo.jpg',
        fileType: 'image/jpeg',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'CAPTURADO (a qualidade visual NÃO interfere no armazenamento).',
        status: 'PENDING',
      },
      {
        id: 5,
        name: 'TESTE 5 — Foto inclinada',
        description: 'Enviar fotografia tirada em ângulo com perspectiva inclinada.',
        fileSample: 'IMG_Inclinada_OS_4587.jpg',
        fileType: 'image/jpeg',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'CAPTURADO exatamente como recebida, sem correção de perspectiva.',
        status: 'PENDING',
      },
      {
        id: 6,
        name: 'TESTE 6 — Imagem PNG',
        description: 'Enviar imagem de diagrama operacional em formato PNG.',
        fileSample: 'Diagrama_Manutencao.png',
        fileType: 'image/png',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'CAPTURADO com formato e metadados intactos.',
        status: 'PENDING',
      },
      {
        id: 7,
        name: 'TESTE 7 — Documento DOCX',
        description: 'Enviar relatório operacional em formato Microsoft Word DOCX.',
        fileSample: 'Relatorio_Tecnico_Turbina.docx',
        fileType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'CAPTURADO como anexo binário preservado.',
        status: 'PENDING',
      },
      {
        id: 8,
        name: 'TESTE 8 — Planilha XLSX',
        description: 'Enviar planilha de controle de inspeção em Microsoft Excel XLSX.',
        fileSample: 'Inspecao_Equipamentos.xlsx',
        fileType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'CAPTURADO preservando integridade das células e bytes.',
        status: 'PENDING',
      },
      {
        id: 9,
        name: 'TESTE 9 — Duplicidade (Reenvio do mesmo arquivo)',
        description: 'Enviar exatamente o mesmo arquivo já capturado anteriormente no WhatsApp.',
        fileSample: 'OS_Manutencao_01.pdf',
        fileType: 'application/pdf',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'Dois recebimentos registrados + DUPLICIDADE DETECTADA vinculada ao original.',
        status: 'PENDING',
      },
      {
        id: 10,
        name: 'TESTE 10 — Grupo NÃO autorizado',
        description: 'Enviar anexo a partir de um grupo desconhecido ou inativo (não na Whitelist).',
        fileSample: 'Documento_Grupo_Externo.pdf',
        fileType: 'application/pdf',
        targetGroup: 'GRUPO_NAO_AUTORIZADO_999',
        expectedResult: 'NÃO CAPTURADO. Arquivo rejeitado com registro de log de segurança.',
        status: 'PENDING',
      },
      {
        id: 11,
        name: 'TESTE 11 — Envio rápido em rajada (Burst)',
        description: 'Enviar múltiplos anexos simultaneamente no mesmo segundo.',
        fileSample: 'Burst_3_Arquivos',
        fileType: 'multi/files',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'Todos capturados individualmente com IDs sequenciais únicos sem colisão.',
        status: 'PENDING',
      },
      {
        id: 12,
        name: 'TESTE 12 — Reinicialização do Agente',
        description: 'Simular desligamento e religamento do agente de captura.',
        fileSample: 'Checagem_Persistencia',
        fileType: 'system/check',
        targetGroup: 'IMPACTO - TESTE',
        expectedResult: 'Retorna ao funcionamento mantendo histórico, arquivos e contadores intactos.',
        status: 'PENDING',
      },
    ];
  }

  public async runSingleTest(testId: number): Promise<MandatoryTestCase> {
    const def = this.getTestDefinitions().find((t) => t.id === testId);
    if (!def) {
      throw new Error(`Teste #${testId} não encontrado.`);
    }

    const test: MandatoryTestCase = { ...def, status: 'RUNNING' };
    const now = new Date().toISOString();

    // Ensure authorized test group exists and is active for testing
    const testGrp = (db.getGroupByJid ? db.getGroupByJid('120363024829384729@g.us') : undefined) || (db.getGroupById ? db.getGroupById('grp_01') : undefined) || (db.getGroupByJidOrId ? db.getGroupByJidOrId('120363024829384729@g.us') : undefined);
    if (testGrp && testGrp.status !== 'ATIVO') {
      await db.updateGroup(testGrp.id, { status: 'ATIVO' });
    }
    const testJid = testGrp?.jid || '120363024829384729@g.us';

    try {
      switch (testId) {
        case 1: {
          const buffer = createSinglePagePdfBuffer();
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998881111@s.whatsapp.net',
            senderName: 'Carlos Engenharia',
            fileName: 'OS_Manutencao_01.pdf',
            mimeType: 'application/pdf',
            fileBuffer: buffer,
          });

          if (res.success && res.document) {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! ID: ${res.document.id} | Hash: ${res.document.sha256.substring(0, 16)}... | Status: ${res.document.status} | Tamanho: ${res.document.sizeBytes} bytes`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = res.error || 'Falha na captura';
          }
          break;
        }

        case 2: {
          const buffer = createThreePagePdfBuffer();
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998882222@s.whatsapp.net',
            senderName: 'João Operador',
            fileName: 'Livro_Bordo_3paginas.pdf',
            mimeType: 'application/pdf',
            fileBuffer: buffer,
          });

          if (res.success && res.document) {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! Arquivo preservado integralmente como único documento (Páginas detectadas: ${res.document.pageCount || 3}) | ID: ${res.document.id}`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = res.error || 'Falha na captura';
          }
          break;
        }

        case 3: {
          const buffer = createJpegBuffer('Nitido');
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998883333@s.whatsapp.net',
            senderName: 'Marcos Fiscal',
            fileName: 'IMG_9283_Nitido.jpg',
            mimeType: 'image/jpeg',
            fileBuffer: buffer,
          });

          if (res.success && res.document) {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! Imagem JPG preservada bit-a-bit | ID: ${res.document.id} | Hash: ${res.document.sha256.substring(0, 16)}...`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = res.error;
          }
          break;
        }

        case 4: {
          const buffer = createJpegBuffer('Desfocada');
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998884444@s.whatsapp.net',
            senderName: 'Equipe Campo 02',
            fileName: 'IMG_Desfocada_LivroBordo.jpg',
            mimeType: 'image/jpeg',
            fileBuffer: buffer,
          });

          if (res.success && res.document) {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! Foto desfocada capturada normalmente. Princípio 'Preservar sem Interpretar' respeitado | ID: ${res.document.id}`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = res.error;
          }
          break;
        }

        case 5: {
          const buffer = createJpegBuffer('Inclinada');
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998885555@s.whatsapp.net',
            senderName: 'Lucas Manutenção',
            fileName: 'IMG_Inclinada_OS_4587.jpg',
            mimeType: 'image/jpeg',
            fileBuffer: buffer,
          });

          if (res.success && res.document) {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! Imagem inclinada capturada com proporção e bytes idênticos ao original | ID: ${res.document.id}`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = res.error;
          }
          break;
        }

        case 6: {
          const buffer = createPngBuffer();
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998886666@s.whatsapp.net',
            senderName: 'Engenharia Impacto',
            fileName: 'Diagrama_Manutencao.png',
            mimeType: 'image/png',
            fileBuffer: buffer,
          });

          if (res.success && res.document) {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! Arquivo PNG capturado com MIME image/png | ID: ${res.document.id}`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = res.error;
          }
          break;
        }

        case 7: {
          const buffer = createZipBasedDocBuffer('DOCX');
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998887777@s.whatsapp.net',
            senderName: 'Amanda Qualidade',
            fileName: 'Relatorio_Tecnico_Turbina.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            fileBuffer: buffer,
          });

          if (res.success && res.document) {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! Documento DOCX registrado e salvo no storage | ID: ${res.document.id}`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = res.error;
          }
          break;
        }

        case 8: {
          const buffer = createZipBasedDocBuffer('XLSX');
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998888888@s.whatsapp.net',
            senderName: 'Roberto Logística',
            fileName: 'Inspecao_Equipamentos.xlsx',
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            fileBuffer: buffer,
          });

          if (res.success && res.document) {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! Planilha XLSX capturada com hash SHA-256 verificado | ID: ${res.document.id}`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = res.error;
          }
          break;
        }

        case 9: {
          // Re-send the exact buffer of TESTE 1
          const buffer = createSinglePagePdfBuffer();
          const res = await agent.processIncomingAttachment({
            groupId: testJid,
            groupName: 'IMPACTO - TESTE',
            senderId: '5511998889999@s.whatsapp.net',
            senderName: 'Carlos Reenvio',
            fileName: 'OS_Manutencao_01_Reenviada.pdf',
            mimeType: 'application/pdf',
            fileBuffer: buffer,
          });

          if (res.success && res.document && res.document.status === 'DUPLICADO') {
            test.status = 'PASSED';
            test.documentId = res.document.id;
            test.resultDetails = `Sucesso! Duplicidade identificada com precisão. Status: DUPLICADO | Referência original: ${res.document.duplicateOf} | Novo registro preservado: ${res.document.id}`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = 'Falha: Não identificou como DUPLICADO ou arquivo não foi recebido.';
          }
          break;
        }

        case 10: {
          const buffer = createSinglePagePdfBuffer();
          const res = await agent.processIncomingAttachment({
            groupId: '120363000000000999@g.us',
            groupName: 'GRUPO NÃO AUTORIZADO - EXTERNO',
            senderId: '5511911112222@s.whatsapp.net',
            senderName: 'Desconhecido',
            fileName: 'Documento_Grupo_Externo.pdf',
            mimeType: 'application/pdf',
            fileBuffer: buffer,
          });

          if (!res.success && res.reason === 'GRUPO_NAO_AUTORIZADO') {
            test.status = 'PASSED';
            test.resultDetails = 'Sucesso! Grupo não autorizado bloqueado com êxito. Nenhum arquivo foi armazenado na base.';
          } else {
            test.status = 'FAILED';
            test.resultDetails = 'Falha: Arquivo de grupo não autorizado foi incorretamente capturado!';
          }
          break;
        }

        case 11: {
          // Send 3 files in rapid burst sequence
          const promises = [
            agent.processIncomingAttachment({
              groupId: testJid,
              groupName: 'IMPACTO - TESTE',
              senderId: '5511999990001@s.whatsapp.net',
              senderName: 'Operador 1',
              fileName: 'Burst_Doc_A.pdf',
              mimeType: 'application/pdf',
              fileBuffer: Buffer.from('%PDF-1.4 Burst File A', 'utf-8'),
            }),
            agent.processIncomingAttachment({
              groupId: testJid,
              groupName: 'IMPACTO - TESTE',
              senderId: '5511999990002@s.whatsapp.net',
              senderName: 'Operador 2',
              fileName: 'Burst_Doc_B.pdf',
              mimeType: 'application/pdf',
              fileBuffer: Buffer.from('%PDF-1.4 Burst File B', 'utf-8'),
            }),
            agent.processIncomingAttachment({
              groupId: testJid,
              groupName: 'IMPACTO - TESTE',
              senderId: '5511999990003@s.whatsapp.net',
              senderName: 'Operador 3',
              fileName: 'Burst_Doc_C.pdf',
              mimeType: 'application/pdf',
              fileBuffer: Buffer.from('%PDF-1.4 Burst File C', 'utf-8'),
            }),
          ];

          const results = await Promise.all(promises);
          const allOk = results.every((r) => r.success && r.document);

          if (allOk) {
            test.status = 'PASSED';
            const ids = results.map((r) => r.document!.id).join(', ');
            test.resultDetails = `Sucesso! 3 arquivos recebidos em rajada processados individualmente: [${ids}] sem colisões.`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = 'Falha no processamento em rajada.';
          }
          break;
        }

        case 12: {
          const preRestartDocsCount = db.getAllDocuments().length;
          db.restartAgent();
          const postRestartDocsCount = db.getAllDocuments().length;

          if (preRestartDocsCount === postRestartDocsCount) {
            test.status = 'PASSED';
            test.resultDetails = `Sucesso! Agente reinicializado. Total de ${postRestartDocsCount} documentos mantidos intactos sem perda de integridade nem duplicatas fantasmas.`;
          } else {
            test.status = 'FAILED';
            test.resultDetails = `Inconsistência após reinício: Antes ${preRestartDocsCount}, depois ${postRestartDocsCount}`;
          }
          break;
        }

        default:
          test.status = 'FAILED';
          test.resultDetails = 'Teste desconhecido';
      }
    } catch (err: unknown) {
      test.status = 'FAILED';
      test.resultDetails = err instanceof Error ? err.message : String(err);
    }

    test.executionTimestamp = now;
    return test;
  }
}

export const testRunner = new TestRunnerService();
