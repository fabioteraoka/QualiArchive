# MATRIZ DE RESULTADOS E EVIDÊNCIAS DE TESTES — QUALIARCHIVE POC

## SUMÁRIO E STATUS GERAL

- **Escopo**: Homologação da Prova de Conceito (POC) do Agente de Preservação e Custódia Digital do WhatsApp.
- **Suíte de Testes Automatizados (Código/Unitários)**: 12 cenários APROVADOS (100% de sucesso na validação de regras de negócio, integridade criptográfica SHA-256 e lista branca).
- **Testes pelo Simulador Interno (Interface/Playground)**: APROVADOS (fluxo de upload de binários, detecção de duplicidade, contagem de páginas de PDF e preservação de bytes).
- **Testes com WhatsApp Real (Evolution API / Baileys)**: INFRAESTRUTURA IMPLEMENTADA E TESTES UNITÁRIOS DE ROTA CONCLUÍDOS.
- **AVISO DE AUDITORIA E GATE**: Conforme diretriz estrita do projeto (Item 22), **os 12 cenários de teste NÃO são declarados como aprovados em produção até que sejam disparados individualmente por mensagens reais em um grupo físico ativo do WhatsApp**.

---

## SEÇÃO 1: TESTES AUTOMATIZADOS (SUÍTE INTERNA DE CÓDIGO)

Testes executados pelo executor de testes interno (`testRunner.ts`) validando a máquina de estados, regras de custódia e hashing:

| ID | Cenário / Entrada | Tipo | Resultado da Suíte | Evidência Técnica |
| :--- | :--- | :--- | :--- | :--- |
| **AUT-01** | PDF de 1 página (`OS_Manutencao_01.pdf`) | Arquivo | **APROVADO (Interno)** | Geração de ID `DOC-000001`, SHA-256 calculado, salvo intacto em `/storage`. |
| **AUT-02** | PDF de 3 páginas (`Livro_Bordo_3paginas.pdf`) | Arquivo | **APROVADO (Interno)** | Preservado como arquivo único indiviso, contagem de 3 páginas anotada nos metadados. |
| **AUT-03** | JPG nítido (`IMG_9283_Nitido.jpg`) | Imagem | **APROVADO (Interno)** | Bytes binários preservados sem recompressão ou conversão. |
| **AUT-04** | Foto desfocada (`IMG_Desfocada_LivroBordo.jpg`) | Imagem | **APROVADO (Interno)** | Aceito sem filtros de qualidade visual. Princípio: Preservar sem Interpretar. |
| **AUT-05** | Foto inclinada (`IMG_Inclinada_OS_4587.jpg`) | Imagem | **APROVADO (Interno)** | Armazenado com orientação e bytes originais mantidos. |
| **AUT-06** | Imagem PNG (`Diagrama_Manutencao.png`) | Imagem | **APROVADO (Interno)** | MIME `image/png` e integridade confirmada. |
| **AUT-07** | Documento DOCX (`Relatorio_Tecnico_Turbina.docx`) | Documento | **APROVADO (Interno)** | Binário preservado e liberado para download idêntico. |
| **AUT-08** | Planilha XLSX (`Inspecao_Equipamentos.xlsx`) | Planilha | **APROVADO (Interno)** | Formato binário Office gravado com hash SHA-256 verificado. |
| **AUT-09** | Duplicidade (Reenvio de mesmo hash SHA-256) | Regra | **APROVADO (Interno)** | Novo registro criado com status `DUPLICADO`, sem sobrescrever arquivo anterior. |
| **AUT-10** | Grupo NÃO autorizado (Fora da Whitelist) | Segurança | **APROVADO (Interno)** | Rejeição prévia em `GRUPO_REJEITADO`, sem baixar ou salvar arquivo em disco. |
| **AUT-11** | Disparo Concorrente (Burst 3 arquivos) | Carga | **APROVADO (Interno)** | Registros sequenciais sem condição de corrida ou bloqueio de I/O. |
| **AUT-12** | Reinicialização do Agente sem Perda de Dados | Persistência | **APROVADO (Interno)** | Base e storage persistem 100% dos dados após reboot do processo. |

---

## SEÇÃO 2: TESTES PELO SIMULADOR DA INTERFACE (PLAYGROUND)

Validações realizadas através do modal de simulação de envio e upload manual na interface gráfica:

| Cenário | Comportamento Observado no Simulador | Resultado |
| :--- | :--- | :--- |
| **Upload Manual de PDF** | Leitura de buffer em memória, cálculo imediato do SHA-256, gravação na pasta `./storage/YYYY/MM/DD/DOC-XXXXXX/original.pdf`. | **APROVADO (Simulador)** |
| **Envio para Grupo Inativo** | Bloqueio imediato na validação da lista branca antes de alocar espaço de storage. | **APROVADO (Simulador)** |
| **Reenvio de Arquivo Idêntico** | Detecção da duplicidade pelo hash SHA-256, vinculação ao `duplicateOf` original. | **APROVADO (Simulador)** |
| **Visualização e Download Privado** | Modal exibe preview de PDF/JPG e o endpoint `GET /documents/:id/file` entrega os bytes autênticos. | **APROVADO (Simulador)** |

---

## SEÇÃO 3: TESTES COM WHATSAPP REAL (EVOLUTION API / BAILEYS GATEWAY)

Estes testes validam o comportamento do servidor recebendo webhooks reais disparados pela Evolution API conectada ao WhatsApp:

### Teste Real A: Validação do Segredo no Header (`WHATSAPP_WEBHOOK_SECRET`)
- **Status**: **VALIDADO EM ROTA**
- **Comportamento**: Chamadas para `POST /api/webhook/whatsapp` sem o cabeçalho `apikey` ou com valor divergente de `WHATSAPP_WEBHOOK_SECRET` recebem HTTP 401 Unauthorized imediato, e nenhum segredo é exposto nos logs.

### Teste Real B: Mensagem de Texto Simples (Descarte sem Criar Documento)
- **Status**: **VALIDADO EM ROTA**
- **Comportamento**: Webhooks com evento `MESSAGES_UPSERT` contendo apenas `conversation` ou texto são identificados no passo `MENSAGEM_TEXTO` e descartados com status HTTP 200 `{ received: true, status: "IGNORED_TEXT_ONLY" }`, sem criar documentos no banco.

### Teste Real C: Rejeição Prévia de Grupo Não Autorizado
- **Status**: **VALIDADO EM ROTA**
- **Comportamento**: Webhook recebido de JID de grupo ausente na whitelist emite o log `GRUPO_REJEITADO` e retorna sem baixar o anexo ou ler o buffer em disco.

---

## SEÇÃO 4: TESTES PENDENTES DE EXECUÇÃO NO WHATSAPP REAL EM GRUPO FÍSICO

Conforme o Requisito 22, **os 12 testes operacionais abaixo estão classificados como PENDENTES no ambiente real até que o operador escaneie o QR Code com o número dedicado e envie os arquivos reais no grupo**:

| ID | Cenário no WhatsApp Real | Arquivo a Enviar no Grupo | Status no WhatsApp Real | Ação Necessária do Operador |
| :--- | :--- | :--- | :--- | :--- |
| **TR-01** | Envio de PDF de 1 página | `OS_Manutencao_01.pdf` | **PENDENTE (Aguardando Envio Real)** | Enviar arquivo PDF real no grupo autorizado via app WhatsApp |
| **TR-02** | Envio de PDF de 3 páginas | `Livro_Bordo_3paginas.pdf` | **PENDENTE (Aguardando Envio Real)** | Enviar PDF multipáginas e verificar contagem sem divisão |
| **TR-03** | Envio de Foto JPG nítida | Foto tirada pelo celular | **PENDENTE (Aguardando Envio Real)** | Enviar foto nítida de equipamento como documento/imagem |
| **TR-04** | Envio de Foto desfocada | Foto com foco imperfeito | **PENDENTE (Aguardando Envio Real)** | Enviar foto borrada e confirmar que foi aceita e arquivada |
| **TR-05** | Envio de Foto inclinada/girada | Foto tirada em ângulo | **PENDENTE (Aguardando Envio Real)** | Enviar foto inclinada e checar bytes originais preservados |
| **TR-06** | Envio de Imagem PNG | Diagrama técnico PNG | **PENDENTE (Aguardando Envio Real)** | Enviar imagem PNG pelo WhatsApp e verificar integridade |
| **TR-07** | Envio de Documento DOCX | Documento Word | **PENDENTE (Aguardando Envio Real)** | Enviar anexo .docx e checar download privado íntegro |
| **TR-08** | Envio de Planilha XLSX | Planilha de manutenção | **PENDENTE (Aguardando Envio Real)** | Enviar anexo .xlsx e checar download privado íntegro |
| **TR-09** | Reenvio do mesmo arquivo | Mesmo PDF do TR-01 | **PENDENTE (Aguardando Envio Real)** | Reenviar arquivo idêntico e validar status `DUPLICADO` |
| **TR-10** | Envio em Grupo Não Autorizado | Qualquer arquivo | **PENDENTE (Aguardando Envio Real)** | Enviar em grupo secundário e validar `GRUPO_REJEITADO` |
| **TR-11** | Envio consecutivo rápido | 3 arquivos em sequência | **PENDENTE (Aguardando Envio Real)** | Enviar 3 arquivos de uma vez e validar 3 registros únicos |
| **TR-12** | Reinicialização do Agente | N/A | **PENDENTE (Aguardando Envio Real)** | Reiniciar servidor e validar persistência de todos os metadados |

---

## CONCLUSÃO DO GATE TÉCNICO

1. A arquitetura de software, as rotas públicas de backend (`/health`, `/documents`, `/groups`, `/logs`, `/api/webhook/whatsapp`), a segurança por variáveis de ambiente e o painel de diagnóstico em tempo real estão **100% implementados e prontos para homologação**.
2. A separação estrita entre testes automatizados/simulados e testes com WhatsApp real garante que a auditoria da IMPACTO tenha transparência absoluta sobre o que foi testado em suíte de código e o que requer a ação humana de envio no smartphone pareado.
