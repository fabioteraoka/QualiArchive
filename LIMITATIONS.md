# QUALIARCHIVE POC — LIMITAÇÕES TÉCNICAS E ANÁLISE DE RISCO

## 1. NATUREZA DA INTEGRAÇÃO (EVOLUTION API / BAILEYS)

A integração selecionada para este POC utiliza a **Evolution API** sobre a biblioteca de protocolo **Baileys**.

> [!WARNING]
> **AVISO IMPORTANTE DE CONFORMIDADE E RISCO:**
> O Baileys e a Evolution API constituem uma **integração NÃO oficial** com a plataforma WhatsApp, operando por meio de engenharia reversa do protocolo de sincronização Multi-Device do WhatsApp Web.
>
> Embora seja a única solução técnica viável para participar de grupos operacionais pré-existentes (`@g.us`) sem o custo proibitivo e as restrições corporativas da Meta Cloud API, ela envolve riscos intrínsecos que devem ser conhecidos e mitigados.

---

## 2. MATRIZ DE RISCOS TÉCNICOS E OPERACIONAIS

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
- **Mitigação**: Manter a imagem Docker da Evolution API atualizada para a versão estável mais recente.

---

## 3. COMPARATIVO: META CLOUD API OFICIAL vs. EVOLUTION API / BAILEYS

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

## 4. DIRETRIZES DE USO SEGURO PARA A IMPACTO

1. **Número Dedicado Exclusivo**:
   - Adquira uma linha telefônica móvel dedicada unicamente ao agente QualiArchive.
2. **Ambiente Isolado de Produção**:
   - Execute o backend do QualiArchive e a Evolution API sob HTTPS com certificado SSL válido (ex.: Let's Encrypt ou Cloudflare).
3. **Segredo de Webhook (`WHATSAPP_WEBHOOK_SECRET`)**:
   - Configure sempre um token de validação compartilhado entre a Evolution API e o QualiArchive para impedir requisições espúrias.
4. **Reserva de Armazenamento**:
   - Como os arquivos são preservados em sua forma binária original, planeje o volume de disco de acordo com o tráfego estimado da equipe de campo (ex.: 10 GB/mês).
5. **Auditoria de Logs**:
   - Monitore a aba de logs do QualiArchive periodicamente para verificar se os webhooks estão sendo entregues com status `HTTP 200`.
