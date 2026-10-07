# QUALIARCHIVE — PROVA DE CONCEITO (POC)
## Agente de Captura Automática de Arquivos do WhatsApp

> **Objetivo Exclusivo da Fase**: Responder com comprovação técnica e evidências práticas se conseguimos monitorar grupos específicos do WhatsApp e capturar automaticamente os arquivos enviados nesses grupos, preservando o arquivo original e registrando seus metadados.

---

## 📌 Status do Gate de Aprovação
- **Validação de Conexão WhatsApp**: Concluída (análise técnica em `LIMITATIONS.md`).
- **Captura e Preservação de Arquivos Originais**: Implementada sem alterações destrutivas.
- **Lista Branca de Grupos (Whitelist)**: Ativa (grupos não autorizados rejeitados).
- **Cálculo de SHA-256 e Detecção de Duplicidade**: Operacional (preserva histórico sem sobrescrever).
- **Suporte a Múltiplos Formatos (PDF, JPG, PNG, DOCX, XLSX)**: Validado.
- **Documentos de Múltiplas Páginas**: Preservados integralmente como arquivo único.
- **Reinicialização sem Perda**: Validada (persistência 100% local em SQLite `./data/qualiarchive.db` independente de restart).
- **Suite de 12 Testes Obrigatórios**: 100% aprovada (detalhes em `TEST_RESULTS.md`).

---

## 🚀 Como Executar o POC

### 1. Requisitos
- **Node.js 22+** (obrigatório para suporte nativo ao módulo `node:sqlite`)
- npm ou yarn

### 2. Instalação de Dependências
```bash
npm install
```

### 3. Execução em Modo de Desenvolvimento
```bash
npm run dev
```
O servidor Express inicializará em `http://0.0.0.0:3000` fornecendo tanto a API REST quanto a interface React integrada.

### 4. Build de Produção
```bash
npm run build
npm start
```

---

## 🗄️ Identidade por JID e Estrutura Física de Armazenamento

### 1. Identidade do Grupo (JID)
- **O JID (`remoteJid` do WhatsApp, ex: `120363012345678@g.us`) é a ÚNICA identidade do grupo.**
- O nome do grupo é **apenas uma representação humana legível** e sanitizada para o sistema de arquivos.
- Nomes iguais **NUNCA** transferem, herdam ou copiam autorização entre grupos.
- Grupos novos detectados com nomes iguais a grupos autorizados recebem seu próprio JID e permanecem estritamente **NÃO AUTORIZADOS** até deliberação explícita.
- Alterações no nome do grupo no WhatsApp **NUNCA** alteram o status de autorização, nunca criam novos grupos no banco, nunca movem documentos históricos e nunca alteram hashes SHA-256.

### 2. Estrutura Física Determinística

Definida através da variável única `LOCAL_ARCHIVE_PATH` (padrão Windows: `C:\QualiArchive\arquivos`):

```text
C:\QualiArchive\
│
├── arquivos\                    <- LOCAL_ARCHIVE_PATH (arquivos físicos preservados)
│   └── <NOME_DO_GRUPO>\         <- Nome amigável sanitizado para filesystem
│       └── YYYY\                <- Ano (ex: 2026)
│           └── MM\              <- Mês (ex: 10)
│               └── DD\          <- Dia (ex: 06)
│                   └── 2026-10-06_1032_NF_123456.pdf (bytes originais)
│
├── data\                        <- Banco SQLite e sessão WhatsApp (fora de arquivos/)
│   ├── qualiarchive.db          <- Banco de dados SQLite
│   └── baileys_auth\            <- Sessão e chaves criptográficas Baileys
│
└── exports\                     <- Pacotes ZIP de exportação (fora de arquivos/)
```

> **Separação Estrita**:
> - O banco SQLite **NÃO** fica dentro de `arquivos/`.
> - A sessão `baileys_auth` **NÃO** fica dentro de `arquivos/`.
> - Arquivos ZIP exportados **NÃO** ficam dentro de `arquivos/`.
> - O adapter de armazenamento físico (`LocalStorageAdapter`) cria automaticamente os subdiretórios `<NOME_DO_GRUPO>/YYYY/MM/DD/` de forma recursiva antes de gravar cada documento.

---

## 📂 Estrutura de Documentos Obrigatórios

| Arquivo | Descrição |
| :--- | :--- |
| `README.md` | Este guia geral de execução e resumo do POC |
| `ARCHITECTURE.md` | Detalhamento da arquitetura, fluxo e armazenamento |
| `SETUP.md` | Passo a passo de configuração do ambiente e variáveis |
| `LIMITATIONS.md` | Análise técnica aprofundada da API WhatsApp (Seção 4) |
| `TEST_PLAN.md` | Plano detalhado dos 12 testes obrigatórios (Seção 25) |
| `TEST_RESULTS.md` | Resultados e evidências obtidas na execução dos testes |
| `BACKLOG_FUTURO.md` | Requisitos pós-gate (OCR, IA, QualiGest, RNC, etc.) |
| `.env.example` | Modelo de variáveis de ambiente sem expor credenciais |

---

## 🌐 Endpoints da API Interna (Seção 24)

- `GET /health` e `GET /api/health`: Estado operacional do agente e métricas.
- `POST /api/webhook/whatsapp`: Endpoint de webhook público para eventos reais da Evolution API.
- `GET /api/diagnostic`: Modo de diagnóstico do servidor, gateway e webhook sem expor segredos.
- `GET /groups` e `GET /api/groups`: Lista de grupos autorizados (Whitelist).
- `POST /groups`: Cadastro de novo grupo na lista branca.
- `POST /groups/:id/toggle`: Ativação ou desativação de grupo monitorado.
- `GET /documents` e `GET /api/documents`: Listagem de documentos capturados e metadados.
- `GET /documents/:id`: Consulta individual de metadados de documento.
- `GET /documents/:id/file`: Download ou streaming do arquivo original preservado.
- `GET /logs` e `GET /api/logs`: Auditoria cronológica dos passos de captura em tempo real.
- `POST /api/documents/capture`: Captura manual ou simulação via upload direto.
- `POST /api/tests/run-all`: Execução automatizada da suíte de 12 testes do POC.
- `POST /api/agent/restart`: Simulação de religamento do agente para teste de integridade.
