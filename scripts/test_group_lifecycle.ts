import fs from 'fs';
import path from 'path';

async function runTests() {
  console.log('================================================================');
  console.log(' QUALIARCHIVE — TESTES OBRIGATÓRIOS DO CICLO DE VIDA DE GRUPOS');
  console.log('================================================================\n');

  const BASE_URL = process.env.BASE_URL || `http://localhost:${process.env.PORT || '3001'}`;
  const testJid = '120363024829384799@g.us';
  const testSubject = 'OBRA LESTE - BLOCO B';

  // 1 & 2. Test group metadata & refresh-name route
  console.log('--- TESTE 1 & 2: Consultar rota GET /api/groups/:jid/metadata e POST refresh-name ---');
  const metaRes = await fetch(`${BASE_URL}/api/groups/${encodeURIComponent(testJid)}/metadata`);
  const metaData = await metaRes.json();
  console.log('Status GET metadata:', metaRes.status);
  console.log('Resposta metadata:', JSON.stringify(metaData));
  if (metaRes.status !== 200 || !metaData.jid) {
    throw new Error('Falha na rota GET /api/groups/:jid/metadata');
  }
  console.log('✅ GET /api/groups/:jid/metadata respondeu com sucesso.\n');

  const refreshRes = await fetch(`${BASE_URL}/api/groups/${encodeURIComponent(testJid)}/refresh-name`, {
    method: 'POST',
  });
  const refreshData = await refreshRes.json();
  console.log('Status POST refresh-name:', refreshRes.status);
  console.log('Resposta refresh-name:', JSON.stringify(refreshData));
  console.log('✅ POST /api/groups/:jid/refresh-name operacional.\n');

  // 3. Cadastrar/Autorizar Grupo usando JID
  console.log('--- TESTE 3: Autorizar grupo usando JID ---');
  const addRes = await fetch(`${BASE_URL}/api/groups`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: testSubject,
      jid: testJid,
      description: 'Grupo de homologação para teste de ciclo de vida',
    }),
  });
  const addedGroup = await addRes.json();
  console.log('Grupo criado na Whitelist:', addedGroup);
  if (!addedGroup.id || addedGroup.jid !== testJid) {
    throw new Error('Falha ao autorizar grupo');
  }
  console.log('✅ Grupo autorizado com sucesso na Whitelist.\n');

  // 4. Ingerir documento de teste nesse grupo para verificar custódia
  console.log('--- TESTE 4: Ingestão de documento no grupo autorizado ---');
  const samplePdf = Buffer.from('%PDF-1.4 Relatorio Tecnico de Teste de Obra QualiArchive Integracao');
  const formData = new FormData();
  formData.append('groupId', testJid);
  formData.append('groupName', testSubject);
  formData.append('senderName', 'Engenheiro Carlos');
  formData.append('file', new Blob([samplePdf], { type: 'application/pdf' }), 'relatorio_ciclo_vida.pdf');

  const simRes = await fetch(`${BASE_URL}/api/documents/capture`, {
    method: 'POST',
    body: formData,
  });
  const simData = await simRes.json();
  console.log('Documento capturado:', simData.document?.id, simData.document?.status, simData.document?.originalFileName);
  if (!simData.document?.id || (simData.document?.status !== 'CAPTURADO' && simData.document?.status !== 'DUPLICADO')) {
    throw new Error('Falha ao capturar documento de teste');
  }
  const capturedDocId = simData.document.id;
  console.log(`✅ Documento registrado com status [${simData.document.status}] com sucesso.\n`);

  // 5. Testar Edição do Grupo (Parte 3)
  console.log('--- TESTE 5: Editar nome amigável do grupo (PUT /api/groups/:id) ---');
  const editRes = await fetch(`${BASE_URL}/api/groups/${addedGroup.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'OBRA LESTE - BLOCO B (NOME EDITADO)',
      description: 'Descrição atualizada pelo operador',
    }),
  });
  const editData = await editRes.json();
  console.log('Resposta da Edição:', editData);
  if (!editData.success || editData.group?.name !== 'OBRA LESTE - BLOCO B (NOME EDITADO)') {
    throw new Error('Falha ao editar grupo');
  }
  console.log('✅ Edição de grupo validada com sucesso.\n');

  // 6. Testar Exclusão Real do Grupo (Parte 2: DELETE /api/groups/:id)
  console.log('--- TESTE 6: Excluir grupo da Whitelist (DELETE /api/groups/:id) ---');
  const deleteRes = await fetch(`${BASE_URL}/api/groups/${addedGroup.id}`, {
    method: 'DELETE',
  });
  const deleteData = await deleteRes.json();
  console.log('Status DELETE:', deleteRes.status);
  console.log('Resposta DELETE:', deleteData);
  if (deleteRes.status !== 200 || !deleteData.success) {
    throw new Error('Falha na exclusão do grupo');
  }
  console.log('✅ DELETE /api/groups/:id retornou HTTP 200 e confirmação.\n');

  // 7. Confirmar que o grupo desapareceu da whitelist
  console.log('--- TESTE 7: Confirmar ausência na Whitelist ---');
  const listRes = await fetch(`${BASE_URL}/api/groups`);
  const currentGroups = await listRes.json();
  const existsInWhitelist = currentGroups.some((g: any) => g.id === addedGroup.id || g.jid === testJid);
  console.log('Grupo ainda existe na whitelist?', existsInWhitelist);
  if (existsInWhitelist) {
    throw new Error('Grupo não foi removido da whitelist!');
  }
  console.log('✅ Confirmado: grupo foi completamente removido da lista autorizada.\n');

  // 8. Confirmar que documentos anteriores continuam intactos
  console.log('--- TESTE 8: Confirmar integridade dos documentos anteriores ---');
  const docRes = await fetch(`${BASE_URL}/api/documents/${capturedDocId}`);
  const docData = await docRes.json();
  console.log('Documento após exclusão do grupo:', docData.id, docData.status, docData.storagePath);
  if (docData.id !== capturedDocId || (docData.status !== 'CAPTURADO' && docData.status !== 'DUPLICADO')) {
    throw new Error('Documento foi indevidamente alterado ou apagado!');
  }
  // Verificar arquivo físico no storage
  const absolutePath = path.join(process.cwd(), 'storage', docData.storagePath, docData.storedFileName || 'original.pdf');
  console.log('Verificando arquivo físico em:', absolutePath);
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Arquivo físico não encontrado em: ${absolutePath}`);
  }
  console.log('✅ Confirmado: Arquivo físico no storage e registro no banco permanecem intactos.\n');

  // 9. Confirmar que novo arquivo desse grupo excluído é rejeitado
  console.log('--- TESTE 9: Confirmar rejeição de nova mensagem do grupo excluído ---');
  const rejectFormData = new FormData();
  rejectFormData.append('groupId', testJid);
  rejectFormData.append('groupName', testSubject);
  rejectFormData.append('senderName', 'Invasor / Grupo Excluído');
  rejectFormData.append('file', new Blob([samplePdf], { type: 'application/pdf' }), 'documento_bloqueado.pdf');

  const simRejectRes = await fetch(`${BASE_URL}/api/documents/capture`, {
    method: 'POST',
    body: rejectFormData,
  });
  console.log('Status da tentativa de envio:', simRejectRes.status);
  const rejectData = await simRejectRes.json();
  console.log('Mensagem de retorno:', rejectData);
  if (simRejectRes.status !== 403) {
    throw new Error('Novo arquivo deveria ter sido rejeitado com status 403, mas retornou ' + simRejectRes.status);
  }
  console.log('✅ Confirmado: Nova mensagem do grupo excluído foi bloqueada (403 / GRUPO_REJEITADO).\n');

  // 10. Confirmar persistência no banco em disco (./data/qualiarchive_db.json)
  console.log('--- TESTE 10: Confirmar persistência em ./data/qualiarchive_db.json ---');
  const dbPath = path.join(process.cwd(), 'data', 'qualiarchive_db.json');
  const rawDb = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  const isStillInDbGroups = rawDb.groups.some((g: any) => g.id === addedGroup.id || g.jid === testJid);
  const isDocInDb = rawDb.documents.some((d: any) => d.id === capturedDocId);

  console.log('Arquivo JSON lido com sucesso de:', dbPath);
  console.log('Grupo excluído persistido fora de groups?', !isStillInDbGroups);
  console.log('Documento capturado persistido intacto no JSON?', isDocInDb);

  if (isStillInDbGroups) {
    throw new Error('Grupo excluído ainda consta em groups do JSON!');
  }
  if (!isDocInDb) {
    throw new Error('Documento desapareceu do JSON!');
  }
  console.log('✅ Confirmado: Persistência no disco validada com sucesso.\n');

  console.log('================================================================');
  console.log(' TODOS OS 10 TESTES OBRIGATÓRIOS FORAM EXECUTADOS COM SUCESSO!');
  console.log('================================================================\n');
}

runTests().catch((err) => {
  console.error('\n❌ FALHA NO TESTE:', err);
  process.exit(1);
});
