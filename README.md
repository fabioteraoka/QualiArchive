# 📦 QUALIARCHIVE — SISTEMA DE CUSTÓDIA E ARQUIVAMENTO DO WHATSAPP

> **Solução Enterprise de Monitoramento de Grupos, Captura Forense de Arquivos e Empacotamento Inteligente Diário por IA**

![Arquitetura do QualiArchive](public/images/architecture_diagram.jpg)

---

## 📑 Sumário

1. [Visão Geral da Solução](#-visão-geral-da-solução)
2. [Arquitetura e Fluxo de Dados](#-arquitetura-e-fluxo-de-dados)
3. [Novo: Empacotamento Inteligente por IA (Fechamento Dia a Dia)](#-novo-empacotamento-inteligente-por-ia-fechamento-dia-a-dia)
4. [Conector WhatsApp Baileys Local (100% Gratuito)](#-conector-whatsapp-baileys-local-100-gratuito)
5. [Prontidão para Produção & Limpeza de Testes](#-prontidão-para-produção--limpeza-de-testes)
6. [Regra Absoluta de Identidade por JID](#-regra-absoluta-de-identidade-por-jid)
7. [Estrutura Física Determinística de Armazenamento](#-estrutura-física-determinística-de-armazenamento)
8. [Instruções de Instalação e Execução](#-instruções-de-instalação-e-execução)
9. [Referência dos Endpoints da API REST](#-referência-dos-endpoints-da-api-rest)
10. [Perguntas Frequentes (FAQ) & Solução de Problemas](#-perguntas-frequentes-faq--solução-de-problemas)

---

## 🌟 Visão Geral da Solução

O **QualiArchive** é um sistema completo e autônomo projetado para empresas da construção civil, engenharias, escritórios técnicos e indústrias que recebem relatórios diários de obra (RDOs), medições, ordens de serviço, notas fiscais, fotos e documentos através de grupos do **WhatsApp**.

### Principais Benefícios:
- **Custódia Forense Estrita**: Cada arquivo é gravado com seus bytes 100% inalterados e auditado com hash criptográfico SHA-256.
- **Conector Local Gratuito**: Conexão direta via biblioteca Baileys integrada ao Node.js. Não depende de gateways pagos (como Evolution API ou Z-API) nem de servidores de webhook externos.
- **Empacotamento Inteligente por IA**: Varre grupos autorizados, localiza arquivos históricos de qualquer data e gera automaticamente um pacote ZIP para cada dia civil verificado, com divisão automática em partes quando necessário.
- **Pronto para Produção**: Limpeza instantânea de dados de teste ao logar no WhatsApp ou sob demanda via interface.
- **Persistência Total Local**: Banco de dados relacional embarcado SQLite de alta velocidade (`node:sqlite`) sem necessidade de instalar servidores SQL externos.

---

## 🏗 Arquitetura e Fluxo de Dados

O fluxo operacional do sistema é estruturado em etapas modulares, garantindo rastreabilidade desde a recepção da mensagem até o empacotamento compactado:

```text
[WhatsApp Real / Celular]
           │
           ▼
[Conector Baileys Local (Node.js)] ───► Conexão via WebSocket / QR Code
           │
           ▼
[Filtro Rígido de Whitelist (JID)] ───► Apenas grupos com JID autorizado são processados
           │
           ▼
[Cálculo de Hash Forense SHA-256] ───► Validação de integridade e duplicidade
           │
           ├──────────────────────────────┐
           ▼                              ▼
[Gravação Física em Disco]     [Persistência no SQLite]
C:\QualiArchive\arquivos\       data\qualiarchive.db
 └── <NOME_GRUPO>\YYYY\MM\DD\   (Metadados, Fila, Logs)
           │                              │
           └──────────────┬───────────────┘
                          │
                          ▼
         [Empacotador Inteligente por IA]
            • Varredura Multi-Grupos
            • Fechamento Dia a Dia
            • Regra de Múltiplos ZIPs
            • Manifesto e Checksum SHA-256
```

---

## 🤖 Novo: Empacotamento Inteligente por IA (Fechamento Dia a Dia)

![Fluxo do Empacotamento Inteligente por IA](public/images/daily_ai_workflow.jpg)

### Como funciona o Fechamento Diário:
A funcionalidade **Empacotar por IA** foi projetada para atender ao requisito crítico de fechamento cronológico automatizado de múltiplos grupos:

1. **Aguardar a Escolha dos Grupos**: O usuário abre o modal de Empacotamento Inteligente por IA e seleciona os grupos desejados (podendo selecionar todos ou marcar os grupos de projetos específicos).
2. **Varredura Completa Multi-Grupos**: A IA inicia a varredura profunda em todos os grupos selecionados, recuperando documentos tanto do dia corrente quanto de dias anteriores retroativamente.
3. **Verificação de Completude por Dia**: A IA agrupa os arquivos por data calendário (`YYYY-MM-DD`). Ela só fecha o lote de um dia após verificar e garantir que **todos os grupos selecionados** foram plenamente checados para aquela data.
4. **Geração Automática de ZIP por Dia**: Quando o dia é concluído, o sistema gera automaticamente o arquivo ZIP daquele dia específico (ex: `QualiArchive_Export_2026_09_10.zip`).
5. **Regra de Múltiplos ZIPs (Se Necessário)**: Se o volume total de arquivos daquele dia exceder o limite de tamanho configurado (ex: 50 MB, 100 MB), a IA aplica a divisão inteligente em partes (`Parte 1`, `Parte 2`...), **garantindo que todos os arquivos daquele dia sejam arquivados sem truncamento e sem exceder limites de envio por e-mail ou nuvem**.
6. **Manifesto Forense Incluso**: Cada pacote ZIP gerado inclui automaticamente:
   - `checksums.sha256`: Hash SHA-256 de cada arquivo individual contido no ZIP.
   - `documents.json`: Metadados completos (remetente, grupo, data/hora, tipo de documento).
   - `documents.csv`: Planilha de inventário pronta para auditoria.
   - `README.txt`: Informações do lote e parâmetros de custódia.

---

## 📱 Conector WhatsApp Baileys Local (100% Gratuito)

O QualiArchive elimina totalmente mensalidades de APIs externas ao incorporar o motor **Baileys**:

- **Sem Gateway Pago**: Executa diretamente dentro do processo Node.js do servidor.
- **Pareamento por QR Code**: Basta abrir a aba **"Conector WhatsApp"** na aplicação, clicar em **Conectar** e escanear o QR Code gerado no celular (como se fosse o WhatsApp Web).
- **Detecção Automática de Grupos**: Todos os grupos dos quais o número conectado participa são listados automaticamente.
- **Autorização com 1 Clique**: Você pode autorizar grupos individualmente ou clicar em **"Autorizar Todos Detectados"** para colocá-los na Whitelist imediatamente.
- **Sessão Persistente**: As credenciais criptográficas são mantidas localmente em `data/baileys_auth/`, permitindo reiniciar o servidor sem perder a conexão com o WhatsApp.

---

## 🛡️ Prontidão para Produção & Limpeza de Testes

Para garantir que o ambiente seja implantado em produção sem resíduos de dados simulados ou testes de desenvolvimento:

1. **Limpeza Automática ao Conectar o WhatsApp**:
   - Assim que o usuário lê o QR Code e o status da conexão passa para `CONECTADO`, o sistema executa automaticamente a rotina de limpeza de produção.
   - Grupos contendo `TESTE` no nome ou JIDs simulados (como `120363999...`) são removidos do banco de dados e somem imediatamente da tela.
   - Documentos e arquivos de teste temporários são expurgados do disco físico.
2. **Botão de Limpeza Manual Sob Demanda**:
   - Disponível no topo do **Conector WhatsApp** e no **Gerenciador de Whitelist**: botão vermelho **"Limpar Testes (Produção)"**.
   - Clicar nesse botão aciona o endpoint `/api/maintenance/clean-test-data`, limpando o banco e deixando o painel limpo com 0 grupos e 0 documentos de teste.
3. **Reset Total do Banco (Opcional)**:
   - O endpoint `/api/maintenance/reset-for-production` permite resetar completamente todas as tabelas e diretórios caso deseje reiniciar a operação do zero absoluto.

---

## 🔑 Regra Absoluta de Identidade por JID

No WhatsApp, nomes de grupos podem ser idênticos ou mudar a qualquer momento. Para garantir **segurança jurídica e isolamento total**:

- **O JID (`remoteJid`, ex: `120363012345678@g.us`) é a ÚNICA identidade do grupo.**
- Dois grupos com o mesmo nome (ex: dois grupos chamados *"OBRA RESIDENCIAL"*) têm JIDs diferentes e **NÃO compartilham autorização**.
- Se um novo grupo for criado com o mesmo nome de um grupo autorizado, ele permanecerá **NÃO AUTORIZADO** até aprovação deliberada do administrador.
- Se alguém renomear o grupo no WhatsApp, a autorização permanece intacta, o JID não muda e os arquivos históricos nunca são perdidos.

---

## 📂 Estrutura Física Determinística de Armazenamento

Por padrão, os arquivos físicos originais são armazenados no diretório configurado em `LOCAL_ARCHIVE_PATH` (padrão Windows: `C:\QualiArchive\arquivos`, ou `./data/arquivos` em Linux/Docker):

```text
C:\QualiArchive\
│
├── arquivos\                    <- LOCAL_ARCHIVE_PATH (Arquivos físicos originais)
│   └── <NOME_DO_GRUPO>\         <- Pasta sanitizada do grupo
│       └── YYYY\                <- Ano (ex: 2026)
│           └── MM\              <- Mês (ex: 10)
│               └── DD\          <- Dia (ex: 12)
│                   └── 2026-10-12_1430_RDO_Obra_Alvorada.pdf
│
├── data\                        <- Banco SQLite e Credenciais (FORA de arquivos/)
│   ├── qualiarchive.db          <- Banco de dados relacional SQLite WAL
│   └── baileys_auth\            <- Chaves de sessão criptografada do WhatsApp
│
└── exports\                     <- Pacotes ZIP gerados pela IA (FORA de arquivos/)
    ├── QualiArchive_Export_2026_10_11.zip
    └── QualiArchive_Export_2026_10_12_Parte1.zip
```

> **Separação Obrigatória**: O banco SQLite, as chaves do WhatsApp e os arquivos ZIP de exportação ficam fora da pasta de arquivos brutos, evitando corrupções ou misturas de dados.

---

## 🚀 Instruções de Instalação e Execução

### 1. Pré-Requisitos
- **Node.js 22 ou superior** (necessário para suporte nativo ao módulo `node:sqlite`).
- **npm** ou **yarn**.
- Sistema Operacional: Windows 10/11, Windows Server, Linux (Ubuntu/Debian) ou macOS.

### 2. Clonar e Instalar Dependências
```bash
# Instalar todos os pacotes
npm install
```

### 3. Configurar Variáveis de Ambiente
Copie o arquivo de exemplo e configure seus caminhos locais:
```bash
cp .env.example .env
```

Exemplo de configuração para **Windows**:
```ini
PORT=3000
NODE_ENV=production
LOCAL_ARCHIVE_PATH=C:\QualiArchive\arquivos
DATABASE_PATH=C:\QualiArchive\data\qualiarchive.db
BAILEYS_AUTH_PATH=C:\QualiArchive\data\baileys_auth
EXPORTS_PATH=C:\QualiArchive\exports
```

Exemplo de configuração para **Linux/Docker**:
```ini
PORT=3000
NODE_ENV=production
LOCAL_ARCHIVE_PATH=./data/arquivos
DATABASE_PATH=./data/qualiarchive.db
BAILEYS_AUTH_PATH=./data/baileys_auth
EXPORTS_PATH=./exports
```

### 4. Executar em Desenvolvimento
```bash
npm run dev
```
O servidor inicializará na porta `3000`. Acesse `http://localhost:3000` no seu navegador.

### 5. Compilar e Executar em Produção
```bash
# Compilar frontend Vite e backend Node.js
npm run build

# Iniciar servidor de produção
npm start
```

### 6. Executar Testes Automatizados de Integridade
O sistema conta com suíte forense com mais de 60 testes de validação:
```bash
npm test
```
Os testes validam isolamento de JID, regras multi-ZIP, integridade de SHA-256 e recuperação após reinício de servidor.

---

## 📡 Referência dos Endpoints da API REST

### Conexão WhatsApp (Baileys)
| Método | Endpoint | Descrição |
| :--- | :--- | :--- |
| `GET` | `/api/baileys/status` | Obtém o status da conexão, telefone conectado ou QR Code |
| `POST` | `/api/baileys/connect` | Inicia o conector e gera o QR Code para pareamento |
| `POST` | `/api/baileys/disconnect` | Desconecta o WhatsApp temporariamente |
| `POST` | `/api/baileys/logout` | Encerra a sessão e apaga as credenciais locais |
| `GET` | `/api/baileys/detected-groups` | Lista todos os grupos detectados na conta WhatsApp |
| `POST` | `/api/baileys/authorize-group` | Autoriza um grupo específico pelo JID |
| `POST` | `/api/baileys/authorize-all-groups` | Autoriza todos os grupos detectados de uma só vez |
| `POST` | `/api/baileys/sync-all-authorized-groups` | Força a busca de anexos em todos os grupos autorizados |

### Empacotamento Inteligente por IA
| Método | Endpoint | Descrição |
| :--- | :--- | :--- |
| `POST` | `/api/exports/ai-package` | Executa o empacotamento multi-grupos com fechamento dia a dia |
| `GET` | `/api/exports` | Lista todos os pacotes ZIP gerados |
| `GET` | `/exports/:id/download` | Realiza o download seguro do arquivo ZIP gerado |
| `GET` | `/api/exports/auto-status` | Consulta o limite de tamanho e parâmetros de empacotamento |

### Prontidão para Produção e Manutenção
| Método | Endpoint | Descrição |
| :--- | :--- | :--- |
| `POST` | `/api/maintenance/clean-test-data` | Remove todos os grupos, arquivos e ZIPs de teste |
| `POST` | `/api/maintenance/reset-for-production` | Reseta completamente o banco para implantação limpa |

### Documentos e Grupos
| Método | Endpoint | Descrição |
| :--- | :--- | :--- |
| `GET` | `/api/documents` | Lista documentos capturados com filtros e paginação |
| `GET` | `/api/documents/:id/file` | Download do arquivo original preservado |
| `GET` | `/api/groups` | Lista grupos na Whitelist |
| `POST` | `/api/groups/:id/toggle` | Alterna status do grupo entre Ativo e Inativo |
| `DELETE` | `/api/groups/:id` | Remove grupo da Whitelist |

---

## ❓ Perguntas Frequentes (FAQ) & Solução de Problemas

#### 1. Preciso pagar alguma mensalidade para usar a captura do WhatsApp?
**Não.** O QualiArchive usa a biblioteca Baileys integrada diretamente no servidor Node.js. Não há cobrança por mensagem, por número ou por tráfego.

#### 2. E se o celular perder a conexão com a internet?
O sistema possui **Fila de Preservação Resiliente**. Quando o WhatsApp reconecta, o QualiArchive retoma downloads pendentes e varre o histórico recente dos grupos autorizados para garantir que nenhuma mídia seja perdida.

#### 3. O que acontece se o nome do grupo for alterado no WhatsApp?
O QualiArchive rastreia o grupo pelo **JID fixo** (`@g.us`). A alteração de nome não interrompe as capturas nem afeta o histórico de documentos já arquivados.

#### 4. Como funciona a regra de múltiplos ZIPs para um mesmo dia?
Se os arquivos daquele dia somarem mais do que o limite configurado (ex: 50 MB), o sistema divide os documentos de forma determinística em arquivos como `QualiArchive_Export_2026_10_12_Parte1.zip` e `QualiArchive_Export_2026_10_12_Parte2.zip`. Cada ZIP possui seu próprio manifesto e hashes, sem que nenhum arquivo do dia seja omitido.

#### 5. Como coloco o sistema em produção pela primeira vez?
Basta clicar em **"Limpar Testes (Produção)"** na interface (ou escanear o QR Code real de produção). Em seguida, selecione os grupos de obras ou setores reais da sua empresa e ative o monitoramento.

---

**QualiArchive** — *Preservação Digital Segura, Autônoma e Confiável para Documentos Técnicos.*
