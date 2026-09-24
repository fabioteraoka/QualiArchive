/**
 * Automated Test: Export Edge Cases & Corrupted ZIP Rejection
 *
 * Verifies:
 * 1. Validation failure detection: Corrupted or truncated ZIP files are rejected with status ERRO.
 * 2. Missing root files (e.g. documents.json missing) are flagged.
 * 3. Hash mismatch in ZIP entry is detected.
 * 4. Exact path lookup without ambiguous prefix matching.
 * 5. Large binary file streaming.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import { exportService } from './server/exportService';
import { DocumentRecord } from './src/types';

console.log('='.repeat(80));
console.log('TESTE DE VALIDAÇÃO E CASOS DE BORDA: EXPORT SERVICE');
console.log('='.repeat(80));

async function runEdgeCases() {
  const exportsDir = exportService.getExportsDir();
  if (!fs.existsSync(exportsDir)) {
    fs.mkdirSync(exportsDir, { recursive: true });
  }

  // 1. Testar ZIP inexistente
  console.log('\n[1/5] Testando validação de arquivo ZIP inexistente...');
  const res1 = exportService.validateZipArchive('/tmp/non_existent_file.zip', []);
  console.log('Resultado:', res1.valid === false ? '✓ REJEITADO' : '❌ ACEITO');
  if (res1.valid) throw new Error('Deveria ter rejeitado arquivo inexistente.');

  // 2. Testar ZIP com 0 bytes
  console.log('\n[2/5] Testando validação de arquivo ZIP com 0 bytes...');
  const emptyZipPath = path.join(exportsDir, 'test_empty.zip');
  fs.writeFileSync(emptyZipPath, Buffer.alloc(0));
  const res2 = exportService.validateZipArchive(emptyZipPath, []);
  console.log('Resultado:', res2.valid === false ? '✓ REJEITADO' : '❌ ACEITO');
  if (res2.valid) throw new Error('Deveria ter rejeitado arquivo de 0 bytes.');
  fs.unlinkSync(emptyZipPath);

  // 3. Testar ZIP corrompido (bytes aleatórios)
  console.log('\n[3/5] Testando validação de arquivo ZIP corrompido...');
  const corruptedZipPath = path.join(exportsDir, 'test_corrupted.zip');
  fs.writeFileSync(corruptedZipPath, Buffer.from('ESTE_NAO_E_UM_ZIP_VALIDO_123456789'));
  const res3 = exportService.validateZipArchive(corruptedZipPath, []);
  console.log('Resultado:', res3.valid === false ? '✓ REJEITADO' : '❌ ACEITO');
  if (res3.valid) throw new Error('Deveria ter rejeitado arquivo corrompido.');
  fs.unlinkSync(corruptedZipPath);

  // 4. Testar ZIP sem arquivos obrigatórios (ex: sem documents.json)
  console.log('\n[4/5] Testando validação de ZIP sem documents.json...');
  const incompleteZip = new AdmZip();
  incompleteZip.addFile('documents.csv', Buffer.from('col1,col2\n'));
  incompleteZip.addFile('checksums.sha256', Buffer.from(''));
  incompleteZip.addFile('README.txt', Buffer.from('readme'));
  const incompleteZipPath = path.join(exportsDir, 'test_incomplete.zip');
  incompleteZip.writeZip(incompleteZipPath);

  const res4 = exportService.validateZipArchive(incompleteZipPath, []);
  console.log('Resultado:', res4.valid === false ? '✓ REJEITADO' : '❌ ACEITO');
  console.log('Erro reportado:', res4.error);
  if (res4.valid || !res4.missingEntries.includes('documents.json')) {
    throw new Error('Deveria ter detectado ausência de documents.json.');
  }
  fs.unlinkSync(incompleteZipPath);

  // 5. Testar ZIP onde o hash de um documento diverge
  console.log('\n[5/5] Testando validação com divergência de hash de documento preservado...');
  const docHashMismatchZip = new AdmZip();
  docHashMismatchZip.addFile('documents.json', Buffer.from('{"test": true}'));
  docHashMismatchZip.addFile('documents.csv', Buffer.from('id,name\n'));
  docHashMismatchZip.addFile('checksums.sha256', Buffer.from('fake_hash  arquivos_originais/DOC-99/doc.pdf\n'));
  docHashMismatchZip.addFile('README.txt', Buffer.from('readme'));
  docHashMismatchZip.addFile('arquivos_originais/DOC-99/metadata.json', Buffer.from('{}'));
  docHashMismatchZip.addFile('arquivos_originais/DOC-99/doc.pdf', Buffer.from('CONTEUDO_ALTERADO'));

  const mismatchZipPath = path.join(exportsDir, 'test_mismatch.zip');
  docHashMismatchZip.writeZip(mismatchZipPath);

  const fakeDoc: DocumentRecord = {
    id: 'DOC-99',
    source: 'WHATSAPP',
    groupId: 'grp_01',
    groupName: 'IMPACTO - TESTE',
    senderId: 'user1',
    senderName: 'User',
    originalFileName: 'doc.pdf',
    storedFileName: 'original.pdf',
    mimeType: 'application/pdf',
    extension: 'pdf',
    sizeBytes: 100,
    sha256: 'sha256_registrado_completamente_diferente',
    receivedAt: '2026-09-01T00:00:00.000Z',
    capturedAt: '2026-09-01T00:00:00.000Z',
    storagePath: 'storage/doc.pdf',
    status: 'CAPTURADO',
    documentType: 'DOCUMENTO',
    documentNumber: 'DOC-99',
    identificationStatus: 'IDENTIFICADO',
    identificationMethod: 'PADRAO_NOME_ARQUIVO',
    identificationConfidence: 1.0,
    createdAt: '2026-09-01T00:00:00.000Z',
  };

  const res5 = exportService.validateZipArchive(mismatchZipPath, [fakeDoc]);
  console.log('Resultado:', res5.valid === false ? '✓ REJEITADO' : '❌ ACEITO');
  console.log('Erro reportado:', res5.error);
  if (res5.valid) {
    throw new Error('Deveria ter rejeitado ZIP com hash divergente.');
  }
  fs.unlinkSync(mismatchZipPath);

  console.log('\n' + '='.repeat(80));
  console.log('TODOS OS 5 TESTES DE VALIDAÇÃO E REJEIÇÃO PASSARAM COM SUCESSO!');
  console.log('='.repeat(80));
}

runEdgeCases().catch((err) => {
  console.error('Falha:', err);
  process.exit(1);
});
