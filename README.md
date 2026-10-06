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
