# ARQUITETURA DO QUALIARCHIVE POC

## 1. PRINCÍPIO FUNDAMENTAL: PRESERVAR PRIMEIRO

O QualiArchive POC foi desenhado estritamente sob o princípio:
> *"A primeira etapa do sistema é PRESERVAR. Não é necessário compreender o documento para capturá-lo."*

Fluxo arquitetural obrigatório implementado:
```
WHATSAPP (Grupos da IMPACTO)
     ↓
GRUPO AUTORIZADO (Whitelist Check)
     ↓
ARQUIVO RECEBIDO (Buffer original)
     ↓
CAPTURA E VALIDAÇÃO
     ↓
PRESERVAÇÃO DO ORIGINAL (Armazenamento Físico Isolado)
     ↓
CÁLCULO SHA-256 E METADADOS
     ↓
STATUS "CAPTURADO" (ou "DUPLICADO")
```

---

## 2. CAMADAS DO SISTEMA

### 2.1 Backend (Node.js + Express + TypeScript)
- **`server.ts`**: Entry point Express que expõe a API REST mínima exigida (Seção 24), serve os arquivos estáticos e integra o Vite Middleware para execução full-stack unificada na porta 3000.
- **`server/agent.ts`**: Agente de captura orquestrador. Recebe os anexos, valida contra a Whitelist, gera os logs passo a passo (Seção 18), calcula o hash criptográfico, verifica duplicidade e comita os metadados.
- **`server/storage.ts`**: Camada de persistência em disco isolada. Grava o binário exatamente como recebido (sem compressão, corte, conversão ou redimensionamento) e cria o arquivo complementar `metadata.json`.
- **`server/db.ts`**: Camada de banco de dados mínima com escrita atômica em `./data/qualiarchive_db.json`. Mantém contadores, documentos, grupos e logs íntegros mesmo se o processo do agente for finalizado e reiniciado.
- **`server/testRunner.ts`**: Módulo executor dos 12 testes do plano de testes obrigatório (Seção 25).

### 2.2 Frontend (React 19 + TypeScript + Vite + Tailwind CSS)
- **Painel de Captura (Dashboard)**: Exibe em tempo real o status de conexão do WhatsApp, status do agente, grupos monitorados, total de arquivos capturados, último arquivo recebido e taxa de erro.
- **Tabela de Arquivos Capturados**: Listagem completa com data/hora, grupo, remetente, arquivo, tipo MIME, tamanho e status badge.
- **Visualizador de Documento**: Modal com metadados estruturados copiáveis e preview seguro (imagens, PDF, texto ou download direto).
- **Gestão de Whitelist**: Ativação e inativação de grupos monitorados (`[ATIVO] IMPACTO - TESTE`, `[INATIVO] IMPACTO - MANUTENÇÃO`, etc.).
- **Log de Auditoria em Tempo Real**: Linha do tempo dos passos exatos executados pelo agente para cada recebimento.
- **Laboratório de Testes (Test Runner)**: Interface interativa para executar os 12 testes obrigatórios e verificar a conformidade dos critérios de aprovação.

---

## 3. ESTRUTURA FÍSICA DE ARMAZENAMENTO (Seção 13)

Os arquivos são gravados organizados hierarquicamente por ano, mês, dia e ID do documento:
```
/storage
  └── 2026/
      └── 09/
          └── 18/
              └── DOC-000001/
                  ├── original.pdf (ou original.jpg, etc.)
                  └── metadata.json
```

### Por que esta estrutura foi adotada?
1. **Isolamento Total**: Cada documento possui sua própria pasta física, impedindo conflitos de nomes de arquivos (`IMG_1234.jpg`).
2. **Preservação Íntegra**: O arquivo físico nunca é sobrescrito ou alterado.
3. **Auditabilidade Descentralizada**: O arquivo `metadata.json` na mesma pasta garante que mesmo se o banco de dados principal sofrer corrupção catastrófica, o disco contém todos os metadados necessários para reconstrução completa.
4. **Prontidão para Nuvem**: A estrutura mapeia 1:1 para buckets de objeto como Google Cloud Storage ou AWS S3 na Fase 2.

---

## 4. ESQUEMA DE DADOS DO DOCUMENTO (Seção 14)

```typescript
interface DocumentRecord {
  id: string;                                          // DOC-000001, DOC-000002...
  source: 'WHATSAPP_EVOLUTION_API' | 'WHATSAPP';       // Origem do conector
  whatsappMessageId?: string | null;                   // ID original da mensagem no WhatsApp
  mediaId?: string | null;                             // ID da mídia no gateway Baileys
  groupId: string;                                     // JID ou identificador do grupo
  groupName: string;                                   // Nome do grupo (ex: IMPACTO - TESTE)
  senderId: string;                                    // JID / telefone do remetente
  senderName: string;                                  // PushName do remetente
  originalFileName: string;                            // Nome original (ex: Livro_Bordo.pdf)
  internalFileName: string;                            // original.pdf ou original.jpg
  mimeType: string;                                    // application/pdf, image/jpeg, etc.
  extension: string;                                   // pdf, jpg, png, docx, xlsx
  sizeBytes: number;                                   // Tamanho exato em bytes
  sha256: string;                                      // Hash SHA-256 dos bytes originais
  receivedAt: string;                                  // Data/hora de recebimento (ISO)
  capturedAt: string | null;                           // Data/hora da captura (ISO)
  status: 'RECEBIDO' | 'DOWNLOAD_INICIADO' | 'CAPTURADO' | 'ERRO' | 'PENDENTE' | 'DUPLICADO';
  storagePath: string;                                 // Caminho no storage privado
  retryCount: number;                                  // Contador de tentativas
  lastError?: string | null;                           // Detalhe de erro da última tentativa
  duplicateDetected: boolean;                          // Flag de duplicidade
  duplicateOf?: string | null;                         // ID do primeiro documento com mesmo hash
  createdAt: string;                                   // Data de criação
  pageCount?: number;                                  // Contagem sem conversão para PDFs
}
```

---

## 5. DETECÇÃO DE DUPLICIDADE (Seção 12)

Ao receber um arquivo:
1. O agente calcula o hash SHA-256 do buffer completo.
2. Consulta o índice de hashes existentes.
3. Se o hash coincidir com um arquivo previamente capturado:
   - O arquivo **NÃO é descartado** e o anterior **NÃO é sobrescrito**.
   - É gerado um novo ID (ex: `DOC-000009`), armazenado em sua pasta própria.
   - O status é registrado como **`DUPLICADO`**.
   - O campo `duplicateOf` é preenchido com o ID do documento pioneiro.
   - Um alerta é registrado no log de auditoria: *"DUPLICIDADE DETECTADA"*.
