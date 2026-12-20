# Leitura dos textos de atendimento → Passagem de Serviço

Decisão do Fabio (19/12/2026): ler os textos no **QualiArchive**, normalizar,
empacotar e enviar para a Passagem de Serviço **sem integração direta neste
momento**. O leitor inteligente que já existe na Passagem pode mudar depois.

## O leitor existente na Passagem (investigado em 19/12/2026)

Repo `fabioteraoka/Passagem-de-servi-o`, arquivo
`src/utils/handoverTextParser.ts` (~1.520 linhas), função
`parseHandoverFromText(rawText, { bases, companies, mechanics })`.

- **Como recebe texto hoje:** manual — tela `ImportHandoverView.tsx`
  ("Importar Texto da Passagem"), a pessoa cola o texto e clica em analisar.
  Não há API, fila nem entrada automática.
- **Saída:** `ParsedHandoverResult` = `draftPatch` (campos do formulário
  `HandoverDraft`: base, empresa, matrícula, data, voo, tipo A/C, origem,
  destino, posição, combustível kg, decolagem, check, WO1–4, entrada/saída,
  release, hora extra, tasks, equipe...), `missingFields`,
  `mechanicMatches` (MATCHED/AMBIGUOUS/NOT_FOUND contra o catálogo de
  mecânicos) e `analysisItems` (OK/ATENCAO/PENDENTE).
- **Forças:** regras maduras e específicas do domínio (catálogos de
  bases/empresas/mecânicos, tasks de óleo/APU/IDG, viatura/km, horas
  extras, NIL/NILL), revisão humana antes de registrar, grava no Firestore
  (`handovers`, `publicHandoverSummaries`, `auditLogs`).
- **Limitações:** roda só no navegador (frontend), depende de colar manual,
  não conhece os documentos arquivados pelo QualiArchive, não tem
  idempotência por OS+data+matrícula na entrada (a conferência de
  duplicidade é posterior), sem testes automatizados do parser no repo.

## Três caminhos comparados

1. **Reusar como está, alimentando a partir do QualiArchive** — o
   QualiArchive só entregaria o texto bruto para alguém colar na tela de
   importação. Mantém o trabalho manual que queremos eliminar; não resolve.
2. **Adaptar a entrada dele (recomendado)** — QualiArchive captura,
   normaliza os campos-chave, deduplica, liga aos documentos da mesma OS e
   gera um **pacote exportável**; a Passagem ganha depois uma entrada que
   importa o pacote e roda o leitor existente com os catálogos dela, com a
   mesma revisão humana de hoje. Cada sistema faz o que já sabe: o
   QualiArchive está nos grupos e no Drive; a Passagem conhece catálogos,
   tasks e horas. Nenhuma regra madura é reescrita.
3. **Substituir pelo parser novo no QualiArchive** — duplicaria ~1.500
   linhas de regras e os catálogos fora do lugar, e o registro final
   continuaria precisando entrar na Passagem. Mais código, mais divergência.

**Recomendação: caminho 2**, em duas etapas. Etapa atual (feita): captura +
normalização + pacote no QualiArchive, sem tocar na Passagem. Etapa
seguinte (com aprovação): importador do pacote na Passagem reusando
`parseHandoverFromText`, ou integração direta se o Fabio preferir.

## O que foi construído no QualiArchive

- **Captura** (`server/baileysConnector.ts`): texto sem anexo em grupo
  autorizado, só com `PASSAGE_MODE=on`. Passage off = comportamento atual
  intacto. Conversa comum continua descartada sem gravar nada.
- **Parser** (`server/passage/serviceReportParser.ts`): determinístico, sem
  IA externa e sem dependência nova. Tolera ordem trocada, abreviações
  (TEC/MEC, FLT, REG), pontuação (`DATA.....`, `COMB KG....:-`), datas
  DEC/DEZ e numéricas, horários `21:16`/`0930`/`11h05`, combustível
  `75T`/`12.500 kg`/`75,5T`, óleo por motor, HILs abertas/encerradas
  (`234/26 - C187/26`, `C 187 26`), técnicos com papel na linha seguinte ou
  inline, NIL/NILL/NULL. Detecção por evidência (OS obrigatória + pontos de
  matrícula/voo/data/HIL/check/horários). Campo incerto/ausente vai para
  `issues` e o registro nasce `REVISAO`; nunca é chutado (ex.: combustível
  `75` sem unidade fica nulo e marcado).
- **Campos normalizados:** operadora, OS, data ISO, matrícula, tipo A/C,
  voo, origem/destino, combustível em kg, posição, pouso/decolagem HH:MM,
  check, report/action/tools (nulos quando NIL/NULL), técnicos
  (nome+papel), óleo por motor em QT, HILs abertas/encerradas.
- **Idempotência:** `os:<OS>|<data>|<matrícula>`; reenvio com formatação
  diferente não duplica. Sem os três campos, chave é o messageId e o
  registro vai para revisão.
- **Ligação com documentos:** na captura, procura na fila do mesmo grupo
  arquivos já `ARQUIVADO` cujo nome contém o número da OS ou das HILs
  (ex.: `OS 9466 TSW.pdf`, `HIL 234 26 TSW.pdf`) e grava as referências
  (nome + caminho no Drive). Documento que chegar depois do texto ainda
  não é ligado retroativamente — melhoria futura simples (relink na
  exportação).
- **Persistência:** tabela nova `qualiarchive_service_reports` no Neon
  (criada com `CREATE TABLE IF NOT EXISTS` no `init()` existente; não
  altera tabelas atuais). Status: `PENDENTE_ENVIO`, `REVISAO`, `ENVIADO`.
- **Pacote exportável** (`server/passage/serviceReportPackage.ts`):
  `PassageService.exportServiceReportPackage()` gera JSON
  `qualiarchive-passagem-v1` com registros pendentes/revisão: chave de
  idempotência, campos normalizados, `issues`, **texto bruto original**
  (para o leitor da Passagem reprocessar) e documentos ligados. Nome de
  arquivo sugerido: `qualiarchive-passagem-<timestamp>.json`.

## Fronteira e o que falta decidir

- **Não há integração direta** (decisão do Fabio): ninguém escreve no
  Firestore da Passagem a partir do QualiArchive. O pacote é o contrato.
- Falta decidir, com aprovação dele: (a) como o pacote chega à Passagem
  (download manual, pasta no Drive, e-mail, ou importador novo lá);
  (b) quem marca `ENVIADO` após importar e como evitar reimportar
  (a chave de idempotência já vai no pacote para isso);
  (c) se legendas de foto/PDF também devem ser lidas como texto
  (hoje só mensagem de texto pura);
  (d) relink retroativo de documentos que chegam depois do texto.
- Push/deploy: **não feitos**. Aguardando aprovação do Fabio; o deploy
  reinicia o serviço e a tabela nova é criada na subida.
