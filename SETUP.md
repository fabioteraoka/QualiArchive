# GUIA DE IMPLANTAÇÃO EM PRODUÇÃO E INTEGRAÇÃO REAL COM EVOLUTION API — QUALIARCHIVE POC

Este guia fornece o roteiro detalhado para publicar o backend do **QualiArchive POC** em uma URL pública segura (HTTPS) e conectá-lo a um grupo real do WhatsApp usando a **Evolution API (Baileys)**.

---

## 1. ARQUITETURA DE PUBLICAÇÃO DO BACKEND EM HTTPS

O QualiArchive é uma aplicação **Full-Stack unificada** (Express + Vite/React). O backend Node.js expõe:
- As rotas de API (`/api/documents`, `/api/groups`, `/api/logs`, `/api/health`);
- O endpoint de webhook do WhatsApp (`POST /api/webhook/whatsapp`);
- O roteamento do frontend SPA em React.

Para que a Evolution API consiga enviar mensagens recebidas, o **backend deve estar exposto publicamente sob uma URL HTTPS válida**.

### Opções de Publicação Recomendadas

#### Opção A: Google Cloud Run (ou AWS App Runner / DigitalOcean App Platform)
1. Crie o container da aplicação utilizando o build de produção (`npm run build`).
2. O servidor iniciará com `node dist/server.cjs` na porta `3000` (`0.0.0.0:3000`).
3. O Cloud Run fornece automaticamente um certificado SSL e uma URL HTTPS pública, como:
   `https://qualiarchive-backend-xyz.a.run.app`

#### Opção B: Servidor VPS Próprio (Ubuntu + Docker + Nginx Reverse Proxy / Certbot)
1. Instale o Nginx com certificado SSL Let's Encrypt para seu domínio (ex.: `https://qualiarchive.impacto.com.br`).
2. Configure o reverse proxy para direcionar o tráfego externo para a porta `3000`:
   ```nginx
   server {
       server_name qualiarchive.impacto.com.br;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection 'upgrade';
           proxy_set_header Host $host;
           proxy_cache_bypass $http_upgrade;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```

#### Opção C: Túnel Seguro para Testes e Homologação (Cloudflare Tunnel ou ngrok)
Para validar o webhook antes de contratar um domínio definitivo:
```bash
# Exemplo com Cloudflare Tunnel (gratuito e estável)
cloudflared tunnel --url http://localhost:3000

# Exemplo com ngrok
ngrok http 3000
```
O comando gerará uma URL HTTPS temporária, por exemplo:
`https://minha-poc-impacto.trycloudflare.com`

---

## 2. VERIFICAÇÃO DE SAÚDE E ACESSIBILIDADE PÚBLICA

Antes de configurar o webhook, verifique se o servidor está respondendo publicamente:

1. **Teste da Rota Health (GET)**:
   Abra no navegador ou terminal:
   ```bash
   curl -i https://MINHA_URL_PUBLICA/health
   # ou
   curl -i https://MINHA_URL_PUBLICA/api/health
   ```
   **Resposta esperada (HTTP 200)**:
   ```json
   {
     "status": "ok",
     "service": "QualiArchive WhatsApp Capture Agent POC",
     "timestamp": "2026-09-18T12:00:00.000Z",
     "groupsCount": 3,
     "documentsCount": 12,
     "storage": "ONLINE"
   }
   ```

2. **Teste da Rota do Webhook (POST)**:
   Envie uma chamada de teste sem payload para verificar se o endpoint está escutando:
   ```bash
   curl -X POST https://MINHA_URL_PUBLICA/api/webhook/whatsapp \
     -H "Content-Type: application/json" \
     -H "apikey: MEU_SEGREDO_WEBHOOK" \
     -d '{"event":"connection.update"}'
   ```
   **Resposta esperada**:
   `{"received":true}`

---

## 3. VARIÁVEIS DE AMBIENTE OBRIGATÓRIAS

Conforme as diretrizes de segurança, **NENHUM TOKEN DEVE SER GRAVADO NO CÓDIGO OU LOGS**. Configure-as exclusivamente no painel de ambiente do servidor (Environment Variables) ou no arquivo `.env` local:

| Variável | Finalidade | Exemplo de Produção | Onde Configurar |
| :--- | :--- | :--- | :--- |
| `EVOLUTION_API_URL` | URL base do servidor onde a Evolution API está hospedada | `https://evolution.impacto.com.br` | Variáveis de ambiente do servidor / `.env` |
| `EVOLUTION_API_KEY` | Chave de autenticação global da Evolution API | `9B8A7C6D5E4F3A2B1C0D` | Variáveis de ambiente do servidor / `.env` (Secret) |
| `EVOLUTION_INSTANCE_NAME` | Nome da instância criada para o QualiArchive | `impacto-qualiarchive` | Variáveis de ambiente do servidor / `.env` |
| `WHATSAPP_WEBHOOK_SECRET` | Token secreto que a Evolution API deve enviar no header `apikey` para o QualiArchive validar | `qualiarchive_sec_89df23a` | Variáveis de ambiente do servidor / `.env` (Secret) |
| `APP_URL` | URL pública do backend do QualiArchive | `https://qualiarchive.impacto.com.br` | Variáveis de ambiente do servidor / `.env` |

> [!CAUTION]
> **Política de Sigilo Estrito**:
> O QualiArchive foi programado para rejeitar requisições que não apresentem o `WHATSAPP_WEBHOOK_SECRET` e **nunca** imprime esses valores no console ou nas respostas de erro, garantindo auditoria limpa e sem vazamentos.

---

## 4. PROCEDIMENTO DE PAREAMENTO POR QR CODE (NÚMERO DEDICADO)

Para garantir segurança operacional e evitar riscos à comunicação da IMPACTO:

> [!IMPORTANT]
> **REGRA DE OURO**: Utilize um **chip/número telefônico dedicado** para o agente (ex.: chip pré-pago exclusivo de testes ou linha corporativa secundária). **NUNCA** use o WhatsApp pessoal de gestores ou a linha comercial principal.

### Passo a Passo de Pareamento:
1. **Ligue um smartphone reserva** com o chip dedicado inserido e conectado à internet Wi-Fi.
2. Abra o WhatsApp no aparelho (ou instale uma nova cópia).
3. Na Evolution API, crie a instância (via painel web ou via API):
   ```bash
   curl -X POST https://EVOLUTION_API_URL/instance/create \
     -H "Content-Type: application/json" \
     -H "apikey: EVOLUTION_API_KEY" \
     -d '{
       "instanceName": "impacto-qualiarchive",
       "token": "qualiarchive_sec_89df23a",
       "qrcode": true,
       "integration": "WHATSAPP-BAILEYS"
     }'
   ```
4. Obtenha o QR Code na rota:
   `GET https://EVOLUTION_API_URL/instance/connect/impacto-qualiarchive`
5. No WhatsApp do smartphone dedicado:
   - Toque em **Aparelhos Conectados** > **Conectar um aparelho**.
   - Aponte a câmera para o QR Code exibido.
6. A sessão será estabelecida (`status: open`). O número agora está pronto para atuar como agente ouvinte.

---

## 5. CONFIGURAÇÃO DO WEBHOOK NA EVOLUTION API

Na Evolution API, configure o webhook apontando para a rota do QualiArchive:

### Configuração via cURL / API:
```bash
curl -X POST https://EVOLUTION_API_URL/webhook/set/impacto-qualiarchive \
  -H "Content-Type: application/json" \
  -H "apikey: EVOLUTION_API_KEY" \
  -d '{
    "webhook": {
      "enabled": true,
      "url": "https://MINHA_URL_PUBLICA/api/webhook/whatsapp",
      "byEvents": false,
      "base64": true,
      "headers": {
        "apikey": "WHATSAPP_WEBHOOK_SECRET"
      },
      "events": [
        "MESSAGES_UPSERT"
      ]
    }
  }'
```

### Detalhes Críticos da Configuração do Webhook:
- **URL**: `https://MINHA_URL_PUBLICA/api/webhook/whatsapp`
- **Evento Habilitado**: `MESSAGES_UPSERT` (ou `messages.upsert`) — acionado imediatamente a cada nova mensagem recebida nos grupos do WhatsApp.
- **Header de Autenticação**: `"apikey": "SEU_WHATSAPP_WEBHOOK_SECRET"`.
- **base64**: Defina como `true`. Isso faz com que a Evolution API já transmita o buffer binário dos arquivos recebidos diretamente no payload do webhook, tornando o download instantâneo. Caso `base64` seja `false`, o QualiArchive utiliza as variáveis `EVOLUTION_API_URL` e `EVOLUTION_API_KEY` para buscar o binário na API do gateway de forma autônoma.

---

## 6. CADASTRO DO GRUPO NA LISTA BRANCA (WHITELIST)

O agente possui proteção nativa contra grupos não autorizados:

1. Obtenha o JID do grupo de teste no WhatsApp (ex.: `120363024829384729@g.us`).
   - *Dica*: Se você não sabe o JID, envie uma mensagem qualquer no grupo. O QualiArchive registrará no log o passo `GRUPO_IDENTIFICADO` exibindo o JID exato!
2. No painel do QualiArchive:
   - Acesse a aba **"Grupos Autorizados"**;
   - Clique em **"Adicionar Grupo"**;
   - Preencha o nome do grupo e o **JID**;
   - Clique em **"Autorizar Grupo"**.
3. A partir deste momento:
   - Qualquer **PDF, foto ou documento** postado nesse grupo será baixado, terá seu hash SHA-256 gerado e será arquivado em disco;
   - Mensagens de texto comuns no grupo serão ignoradas silenciosamente;
   - Arquivos enviados em grupos **fora** da lista branca serão sumariamente rejeitados no passo `GRUPO_REJEITADO` sem download de mídia.

---

## 7. ROTEIRO DE TESTES COM WHATSAPP REAL

### Teste 1: Testar Mensagem de Texto (Descarte Elegante sem Gerar Documento)
1. No grupo de WhatsApp autorizado, envie uma mensagem de texto comum, como:
   `"Bom dia equipe, iniciando os testes da bomba B-02"`.
2. Acesse a aba **"Log de Captura"** ou **"Diagnóstico"** no QualiArchive.
3. Observe os eventos registrados:
   - `WEBHOOK_RECEBIDO`
   - `GRUPO_IDENTIFICADO` (ex.: `120363024829384729@g.us`)
   - `GRUPO_AUTORIZADO`
   - `MENSAGEM_TEXTO` ("Mensagem de texto simples recebida... Descartada sem gerar documento.")
4. Acesse a aba **"Arquivos Capturados"** e confirme que **nenhum documento foi criado**.

### Teste 2: Testar Envio de PDF Real (Preservação e Registro)
1. No grupo de WhatsApp autorizado, anexe um arquivo PDF (ex.: `Relatorio_Manutencao_01.pdf`).
2. Observe o pipeline em tempo real no painel:
   - `WEBHOOK_RECEBIDO`
   - `GRUPO_IDENTIFICADO`
   - `GRUPO_AUTORIZADO`
   - `ANEXO_IDENTIFICADO` (`Relatorio_Manutencao_01.pdf`, application/pdf)
   - `DOWNLOAD_INICIADO`
   - `DOWNLOAD_CONCLUIDO`
   - `HASH_CALCULADO` (SHA-256 hexadecimal de 64 caracteres)
   - `ARQUIVO_ARMAZENADO` (salvo em `./storage/YYYY/MM/DD/DOC-XXXXXX/original.pdf`)
   - `METADADOS_REGISTRADOS` (Status: `CAPTURADO`)
3. Na aba **"Arquivos Capturados"**, clique no documento recém-chegado:
   - Verifique se o nome original, tamanho, remetente, grupo e SHA-256 estão registrados;
   - Visualize o PDF diretamente no modal ou faça o download privado para conferir os bytes intactos.

### Teste 3: Testar Grupo Não Autorizado (Rejeição Prévia de Mídia)
1. Crie um grupo novo no WhatsApp ou use um grupo que **NÃO** esteja cadastrado na aba "Grupos Autorizados" (ou marque o grupo como `INATIVO`);
2. Envie um arquivo PDF ou imagem nesse grupo;
3. Verifique o registro de auditoria:
   - `WEBHOOK_RECEBIDO`
   - `GRUPO_IDENTIFICADO` (JID não autorizado)
   - `GRUPO_REJEITADO` ("Grupo não consta na lista branca autorizada... Download cancelado e anexo descartado.")
4. Confirme que:
   - O arquivo **NÃO foi baixado**;
   - O arquivo **NÃO foi salvo** na pasta de storage;
   - Nenhum documento foi criado na tabela principal.

---

## 8. COMO EXECUTAR LOCALMENTE FORA DO PLAYGROUND

Se desejar rodar em uma máquina de desenvolvimento ou servidor local:

```bash
# 1. Instalar dependências
npm install

# 2. Copiar arquivo de ambiente
cp .env.example .env
# Edite o .env com suas configurações

# 3. Iniciar em modo de desenvolvimento
npm run dev
# O servidor iniciará em http://localhost:3000

# 4. Compilar e iniciar em modo de produção
npm run build
npm start
# O servidor executará a partir de dist/server.cjs na porta 3000
```
