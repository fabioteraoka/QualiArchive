# QUALIARCHIVE POC — LIMITAÇÕES TÉCNICAS, AMBIENTE E ANÁLISE DE RISCO

## 1. MODO DE ARMAZENAMENTO E LIMITAÇÕES DO FIREBASE NO AMBIENTE AI STUDIO

### A. Diagnóstico do Ambiente Google AI Studio
Em testes reais de integração executados no runtime do **Google AI Studio**, constatou-se que:
- **Firestore write**: Falha com erro `PERMISSION_DENIED` ou `Missing or insufficient permissions` via Firebase Admin SDK.
- **Storage write**: Falha porque o bucket do Cloud Storage não existe ou não está acessível no namespace provisionado.
- **Application Default Credentials (ADC)**: O contêiner de desenvolvimento do AI Studio **não disponibiliza Application Default Credentials (ADC)** nem contas de serviço do Google Cloud com permissões IAM no backend Node.js.

### B. Arquitetura Adotada: Local-First Seguro (`STORAGE_MODE=local`)
Para assegurar operação contínua, estável e livre de erros, o sistema adota `STORAGE_MODE=local` como padrão absoluto:
1. **Arquivos Brutos**: Armazenados em `./storage/` com estrutura temporal particionada `YYYY/MM/DD/<docId>/original.<ext>` e metadados atômicos `metadata.json`.
2. **Metadados Operacionais**: Persistidos em `./data/qualiarchive_db.json` com gravação transacional e sincronização atômica.
3. **Sessão WhatsApp Baileys**: Preservada em `./data/baileys_auth/`, mantendo tokens criptográficos de sessão salvos localmente.
4. **Isolamento Total**: Quando `STORAGE_MODE=local`, o backend **não inicializa o Firebase Admin SDK**, não realiza chamadas espúrias à rede e **não gera erros no fluxo de captura**.
5. **Garantia de Não Perda de Dados**: A captura local e o cálculo de integridade SHA-256 ocorrem **sempre antes** de qualquer tentativa remota. Um eventual erro de sincronização com Firebase jamais descarta ou corrompe o arquivo local.

### C. Requisitos para Ativação do Modo Firebase (`STORAGE_MODE=firebase`)
Para migrar o QualiArchive de `STORAGE_MODE=local` para `STORAGE_MODE=firebase`, o backend deve ser hospedado em um ambiente com identidade gerenciada do Google Cloud ou com credenciais explícitas:
- **Opção Recomendada (Cloud Run)**: Implantar o serviço no **Google Cloud Run** vinculado a uma **Service Account** com as roles `roles/datastore.user` (para Firestore) e `roles/storage.objectAdmin` (para Cloud Storage). Desta forma, o Firebase Admin SDK utiliza ADC automaticamente sem qualquer chave estática.
- **Opção com Credenciais Manuais**: Configurar as variáveis de ambiente `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` e `FIREBASE_STORAGE_BUCKET`. O sistema realiza teste de pré-voo (read/write/delete de teste) antes de ativar as rotas de nuvem; se o teste falhar, o fallback local é mantido automaticamente.

---

## 2. NATUREZA DA INTEGRAÇÃO WHATSAPP (EVOLUTION API / BAILEYS)

A integração selecionada para este POC utiliza o conector **Baileys** (local ou via **Evolution API**).

> [!WARNING]
> **AVISO IMPORTANTE DE CONFORMIDADE E RISCO:**
> O Baileys e a Evolution API constituem uma **integração NÃO oficial** com a plataforma WhatsApp, operando por meio de engenharia reversa do protocolo de sincronização Multi-Device do WhatsApp Web.
>
> Embora seja a única solução técnica viável para participar de grupos operacionais pré-existentes (`@g.us`) sem o custo proibitivo e as restrições corporativas da Meta Cloud API, ela envolve riscos intrínsecos que devem ser conhecidos e mitigados.

---

## 3. MATRIZ DE RISCOS TÉCNICOS E OPERACIONAIS WHATSAPP

### A. Risco de Desconexão da Sessão (Session Logout)
- **Causa**: O protocolo Multi-Device da Meta exige que o aparelho telefônico principal conecte-se à internet pelo menos uma vez a cada **14 dias**. Se o aparelho principal permanecer desligado ou sem conectividade por mais de 14 dias, a sessão web é revogada compulsoriamente pela Meta.
- **Impacto**: O gateway deixa de receber eventos do webhook até que um novo QR Code seja escaneado.
- **Mitigação**: Manter o smartphone dedicado conectado ao Wi-Fi corporativo e carregado de forma contínua.

### B. Risco de Bloqueio ou Banimento do Número (WhatsApp Ban)
- **Causa**: A Meta monitora padrões de atividade através de sistemas automatizados anti-abuso. Contas que realizam disparos massivos, envios em massa não solicitados ou comportamentos atípicos de robô sofrem bloqueio temporário ou banimento definitivo.
- **Mitigação adotada no QualiArchive**:
  1. **Modo Ouvinte Passivo (Passive Listener)**: O agente QualiArchive opera em modo estritamente receptivo. Ele **NÃO envia mensagens**, não responde com saudações automáticas e não dispara notificações aos membros do grupo. Sua atividade no grupo equivale exatamente à de um membro humano silencioso.
  2. **Uso Obrigatório de Número Dedicado de Testes**: **NUNCA** utilize o número pessoal de gestores, engenheiros ou a linha comercial principal da IMPACTO para o pareamento. Utilize sempre um chip pré-pago ou corporativo dedicado exclusivamente a esta finalidade.

### C. Atualizações de Protocolo por parte da Meta
- **Causa**: Periodicamente, a Meta altera assinaturas criptográficas, cabeçalhos de sincronização ou schemas de mensagens do WhatsApp Web.
- **Impacto**: O Baileys pode exigir uma atualização pontual de versão para manter a compatibilidade.
- **Mitigação**: Manter a biblioteca Baileys ou o container da Evolution API atualizados para a versão estável mais recente.

---

## 4. COMPARATIVO: META CLOUD API OFICIAL vs. EVOLUTION API / BAILEYS

| Critério | WhatsApp Cloud API Oficial (Meta) | Evolution API / Baileys (Adotada no POC) |
| :--- | :--- | :--- |
| **Status da Solução** | Oficial (Suportada pela Meta) | **Não Oficial (Engenharia de protocolo)** |
| **Grupos Convencionais (`@g.us`)** | ❌ **Não suporta** grupos comuns de usuários | ✅ **Suporte total a grupos operacionais existentes** |
| **Participação Transparente** | ❌ Exige número WABA empresarial isolado | ✅ **Entra em grupos existentes por convite padrão** |
| **Custo por Mensagem** | Cobrança por conversa em USD | **Gratuito / Auto-hospedado (Open Source)** |
| **Risco de Desconexão** | Quase nulo | **Existente** (requer monitoramento de sessão) |
| **Risco de Bloqueio** | Nulo (dentro das políticas comerciais) | **Baixo em modo ouvinte passivo**; Alto se houver spam |
| **Aparelho Físico** | Não utiliza aparelho | **Exige chip dedicado e pareamento QR Code** |

---

## 5. DIRETRIZES DE USO SEGURO PARA A IMPACTO

1. **Número Dedicado Exclusivo**:
   - Adquira uma linha telefônica móvel dedicada unicamente ao agente QualiArchive.
2. **Ambiente Isolado de Produção (Migração para Cloud Run)**:
   - Execute o backend do QualiArchive sob HTTPS em um serviço gerenciado (Cloud Run) com permissões IAM para habilitar nuvem segura sem credenciais estáticas.
3. **Segredo de Webhook (`WHATSAPP_WEBHOOK_SECRET`)**:
   - Configure sempre um token de validação compartilhado entre o gateway e o QualiArchive para impedir requisições espúrias.
4. **Reserva de Armazenamento**:
   - Como os arquivos são preservados em sua forma binária original sem qualquer compressão, planeje o volume de disco de acordo com o tráfego estimado da equipe de campo (ex.: 10 GB/mês).
5. **Auditoria de Logs**:
   - Monitore a aba de logs do QualiArchive periodicamente para verificar se os eventos estão sendo entregues com status `HTTP 200`.
