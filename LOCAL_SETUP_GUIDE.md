# Guia de Execução Local — QualiArchive com Baileys Direto (Sem Custos)

Este guia orienta como executar o **QualiArchive POC** diretamente no seu computador (Windows, Mac ou Linux) com **Node.js** e o conector direto **Baileys**, sem necessidade de Evolution API hospedada, sem Render, sem VPS, sem Cloud Run e sem nenhum custo de infraestrutura.

---

## 1. Pré-Requisitos

1. **Node.js** versão 22 ou superior instalado (o SQLite embutido exige Node 22+):
   - Baixe em: [https://nodejs.org](https://nodejs.org) (recomendada versão LTS).
   - No terminal ou Prompt de Comando (CMD / PowerShell no Windows), verifique com:
     ```bash
     node -v
     npm -v
     ```
2. **Git** (opcional, para clonar ou exportar o código).
3. **WhatsApp** instalado em um smartphone com câmera funcional para escanear o QR Code.
   - ⚠️ **Recomendação de Segurança:** Use um chip / número de teste dedicado para o POC, nunca a conta pessoal principal de gestores.

---

## 2. Passo a Passo de Execução no Windows (ou Mac/Linux)

### Passo 1: Baixar os Arquivos do Projeto
- No Google AI Studio, clique no menu superior de configurações e exporte o projeto como **ZIP** (ou clone via GitHub).
- Descompacte o arquivo ZIP em uma pasta do seu computador, por exemplo:
  `C:\projetos\qualiarchive`

### Passo 2: Abrir o Terminal na Pasta do Projeto
- No Windows: abra a pasta no Explorador de Arquivos, digite `cmd` ou `powershell` na barra de endereços e aperte Enter.
- Ou abra o VS Code e abra o terminal integrado (`Ctrl + '`).

### Passo 3: Instalar as Dependências
Execute o comando:
```bash
npm install
```
*O npm baixará o React, Express, Baileys, Tailwind e demais bibliotecas necessárias.*

### Passo 4: Iniciar o Servidor Local
Para executar em modo de desenvolvimento:
```bash
npm run dev
```

Ou para compilar e rodar em modo de produção:
```bash
npm run build
npm start
```

O terminal exibirá:
```
Server running on http://localhost:3001
```

---

## 3. Como Conectar o WhatsApp e Parear

1. Abra o navegador em: **`http://localhost:3001`**
2. Acesse a aba **"WhatsApp Real (Baileys Local)"**.
3. Clique no botão verde **"Conectar WhatsApp / Gerar QR"**.
4. O QR Code aparecerá:
   - **Na tela do navegador** (com visualização nítida);
   - **E também desenhado em ASCII no próprio terminal** onde o Node.js está rodando.
5. No seu celular:
   - Abra o WhatsApp.
   - Toque nos três pontinhos (Android) ou em Configurações (iOS).
   - Selecione **Aparelhos Conectados** > **Conectar um aparelho**.
   - Aponte a câmera para o QR Code.
6. Em poucos segundos, o status mudará para **CONECTADO** (com o número do telefone exibido).
7. As credenciais serão salvas em `QUALIARCHIVE_HOME/data/baileys_auth` (Windows: `C:\QualiArchive\data\baileys_auth`). Na próxima vez que iniciar o servidor, ele reconectará automaticamente sem precisar ler o QR Code de novo!

---

## 4. Detecção Automática e Autorização do Grupo

1. Envie qualquer mensagem dentro de um grupo do WhatsApp em que o número pareado esteja presente.
2. O QualiArchive escuta o evento via Baileys e detecta automaticamente o **JID do Grupo** (ex: `120363024829384729@g.us`).
3. O grupo aparecerá imediatamente na tabela **"Grupos Detectados Automaticamente"**.
4. Clique no botão **"Autorizar Grupo"** ao lado do grupo desejado.
5. **Pronto!** O grupo agora faz parte da Whitelist ativa. Qualquer PDF, imagem, planilha ou documento postado nesse grupo será baixado e custodiado automaticamente.

---

## 5. Regras de Custódia e Arquitetura de Dados

- **Preservação de Bytes:** O buffer binário recebido pelo Baileys é gravado exatamente como enviado pelo remetente, sem compressão, sem conversão e sem OCR destrutivo.
- **Hash SHA-256:** Calculado imediatamente via `crypto.createHash('sha256')`.
- **Estrutura de Diretórios:**
  ```
  ./storage/
    └── 2026/
        └── 09/
            └── 18/
                └── DOC-000014/
                    ├── original.pdf
                    └── metadata.json
  ```
- **Banco de Dados Local:** Salvo em `./data/qualiarchive_db.json`.
- **Prevenção de Duplicidades:** Se o mesmo arquivo for reenviado, ele é detectado pelo hash SHA-256 e registrado com status `DUPLICADO` com vínculo ao original, **sem apagar nenhum arquivo**.

---

## 6. Limitações Importantes (Seção 25)

| Limitação | Impacto Operacional |
| :--- | :--- |
| **Computador Ligado** | O computador/notebook local onde o Node.js roda precisa permanecer ligado e fora do modo de suspensão/hibernação. |
| **Processo Ativo** | O processo do terminal (`npm run dev` ou `npm start`) precisa permanecer em execução contínua. |
| **Dependência do WhatsApp Web** | O protocolo Baileys emula uma sessão web; se a internet do smartphone cair por longos períodos, a sessão pode ser invalidada pela Meta. |
| **Risco de Bloqueio/Banimento** | A Meta monitora clientes não oficiais. Use **sempre** um chip de teste descartável/dedicado, nunca a linha pessoal de colaboradores ou diretores. |
| **Escopo de POC / Validação** | Esta arquitetura é concebida para validação técnica sem custos. Para operação de missão crítica corporativa em larga escala, deve-se avaliar a API Oficial (WhatsApp Cloud API) ou hospedar o gateway em contêiner dedicado com monitoramento 24/7. |


---

## 7. Raiz única de dados e prova de aceitação

`QUALIARCHIVE_HOME` é a raiz única e absoluta de banco, sessão, arquivos,
exports e backups. Windows padrão: `C:\QualiArchive`. POSIX padrão:
`~/.qualiarchive`. No Render/servidor, aponte para o disco persistente
montado; sem disco persistente, deploy/reinício apaga tudo. Caminhos
relativos nas variáveis individuais são resolvidos a partir dessa raiz,
nunca da pasta de onde o processo foi iniciado. Se a raiz não for
gravável, o sistema não inicia e diz o motivo.

Na inicialização são criados backup do banco e exportação da whitelist em
`QUALIARCHIVE_HOME/backups/` (incluindo `whitelist-latest.json`); alterar
grupo autorizado atualiza a exportação. Backup manual:
`POST /api/maintenance/backup`.

Prova:
1. Autorize um grupo, envie um arquivo e confira grupo, remetente, tamanho
   e SHA-256 no registro e o arquivo em `arquivos/<grupo>/AAAA/MM/DD/`.
2. Pare o processo e reinicie a partir de outra pasta: os grupos continuam
   marcados, sem pedir QR de novo, e o arquivo continua íntegro.
3. Derrube a rede/conexão: o log avisa a queda e a próxima tentativa
   (backoff sem desistir); ao voltar, avisa a reconexão e retoma a fila.
