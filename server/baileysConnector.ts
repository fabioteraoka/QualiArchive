import * as BaileysPkg from '@whiskeysockets/baileys';
import {
  makeWASocket as rawMakeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  WASocket,
  proto,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';
import path from 'path';
import fs from 'fs';
import { db } from './db';
import { agent } from './agent';
import { BaileysStatusInfo, DetectedGroup } from '../src/types';
import { resolveConfigPath } from './pathUtils';

// Resolução de compatibilidade de makeWASocket para CJS (esbuild bundle em produção) e ESM (tsx em dev)
function resolveMakeWASocket(): typeof rawMakeWASocket {
  if (typeof rawMakeWASocket === 'function') {
    return rawMakeWASocket;
  }
  const pkg = BaileysPkg as any;
  if (typeof pkg.makeWASocket === 'function') {
    return pkg.makeWASocket;
  }
  if (typeof pkg.default === 'function') {
    return pkg.default;
  }
  if (typeof pkg.default?.makeWASocket === 'function') {
    return pkg.default.makeWASocket;
  }
  if (typeof pkg.default?.default === 'function') {
    return pkg.default.default;
  }
  return rawMakeWASocket;
}

const makeWASocket = resolveMakeWASocket();

const AUTH_DIR = resolveConfigPath(process.env.BAILEYS_AUTH_PATH, 'data/baileys_auth');

class BaileysConnector {
  private sock: WASocket | null = null;
  private status: 'DESCONECTADO' | 'GERANDO_QR' | 'AGUARDANDO_SCAN' | 'CONECTADO' | 'ERRO' = 'DESCONECTADO';
  private qrCodeDataUrl: string | null = null;
  private qrCodeRaw: string | null = null;
  private phoneNumber: string | null = null;
  private connectedAt: string | null = null;
  private lastDisconnectReason: string | null = null;
  private isInitializing = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private isManualDisconnect = false;
  private reconnectTimeout: NodeJS.Timeout | null = null;

  constructor() {
    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }
  }

  public getAuthDir(): string {
    return AUTH_DIR;
  }

  public isManualDisconnectIntent(): boolean {
    return this.isManualDisconnect;
  }

  public getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  public hasActiveReconnectTimeout(): boolean {
    return this.reconnectTimeout !== null;
  }

  public hasExistingAuth(): boolean {
    try {
      const credsPath = path.join(AUTH_DIR, 'creds.json');
      if (!fs.existsSync(credsPath)) return false;
      const content = fs.readFileSync(credsPath, 'utf8');
      const data = JSON.parse(content);
      return Boolean(data?.registered || data?.me?.id || data?.account);
    } catch {
      return false;
    }
  }

  public getStatus(): BaileysStatusInfo {
    return {
      status: this.status,
      qrCodeDataUrl: this.qrCodeDataUrl,
      phoneNumber: this.phoneNumber,
      connectedAt: this.connectedAt,
      lastDisconnectReason: this.lastDisconnectReason,
      detectedGroups: db.getDetectedGroups(),
      hasSavedSession: this.hasExistingAuth(),
    };
  }

  public async connect(): Promise<void> {
    if (this.isInitializing || this.status === 'CONECTADO') {
      return;
    }

    // Reset da intenção de desconexão manual ao iniciar uma nova tentativa explícita
    this.isManualDisconnect = false;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    this.isInitializing = true;
    this.status = 'GERANDO_QR';
    this.lastDisconnectReason = null;

    try {
      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

      this.sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['QualiArchive POC', 'Desktop', '1.0.0'],
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
      });

      // Save credentials on update
      this.sock.ev.on('creds.update', saveCreds);

      // Connection update handler
      this.sock.ev.on('connection.update', (update) => {
        this.handleConnectionUpdate(update).catch((err) => {
          console.error('[Baileys] Erro no handler connection.update:', err);
        });
      });

      // Handle incoming messages
      this.sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;

        for (const msg of messages) {
          try {
            await this.handleIncomingMessage(msg);
          } catch (err: any) {
            console.error('Erro ao processar mensagem recebida no Baileys:', err);
            db.addLog({
              step: 'ERRO_INGESTAO_MENSAGEM',
              message: `Exceção ao processar mensagem do WhatsApp: ${err?.message || err}`,
              level: 'ERROR',
            });
          }
        }
      });

      // Handle groups upsert and update (Parte 1 - Item 8)
      this.sock.ev.on('groups.upsert', (groups) => {
        for (const g of groups) {
          if (g.id && g.subject) {
            db.updateGroupNameByJid(g.id, g.subject);
            db.recordDetectedGroup(g.id, g.subject);
          }
        }
      });

      this.sock.ev.on('groups.update', (groups) => {
        for (const g of groups) {
          if (g.id && g.subject) {
            db.updateGroupNameByJid(g.id, g.subject);
            db.recordDetectedGroup(g.id, g.subject);
          }
        }
      });
    } catch (err: any) {
      console.error('Erro ao inicializar socket Baileys:', err);
      this.status = 'ERRO';
      this.lastDisconnectReason = err?.message || 'Falha na inicialização do Baileys';
    } finally {
      this.isInitializing = false;
    }
  }

  private async handleIncomingMessage(m: proto.IWebMessageInfo): Promise<void> {
    if (!m.key || m.key.fromMe) {
      return; // Ignore sent by agent itself
    }

    const remoteJid = m.key.remoteJid;
    if (!remoteJid) return;

    // We focus on group messages, but can also register direct messages
    const isGroup = remoteJid.endsWith('@g.us');
    const senderId = m.key.participant || remoteJid;
    const senderName = m.pushName || 'Remetente WhatsApp';

    // 1. Automatic Group Discovery (Parte 1 - Itens 1 a 7)
    if (isGroup) {
      let groupSubject: string | undefined = undefined;
      try {
        if (this.sock && this.status === 'CONECTADO') {
          const meta = await this.sock.groupMetadata(remoteJid);
          if (meta?.subject) {
            groupSubject = meta.subject;
          }
        }
      } catch (metaErr: any) {
        console.warn(`[Baileys] groupMetadata falhou para ${remoteJid}:`, metaErr?.message || metaErr);
        db.addLog({
          step: 'ERRO_METADADOS_GRUPO',
          message: `Falha ao consultar groupMetadata para ${remoteJid}: ${metaErr?.message || metaErr}. Exibindo 'Nome indisponível'.`,
          level: 'WARN',
          groupId: remoteJid,
        });
      }

      db.recordDetectedGroup(remoteJid, groupSubject || 'Nome indisponível', senderName);
      if (groupSubject) {
        db.updateGroupNameByJid(remoteJid, groupSubject);
      }
    }

    // 2. Whitelist Check BEFORE any media download (Item 7 & 8)
    const authCheck = db.isGroupAuthorized(remoteJid);

    if (!authCheck.authorized) {
      // Reject unauthorized group prior to downloading attachments
      db.addLog({
        step: 'GRUPO_REJEITADO',
        message: `Mensagem de grupo '${remoteJid}' REJEITADA. Grupo não consta na lista branca autorizada. Download cancelado.`,
        level: 'WARN',
        groupId: remoteJid,
      });
      return;
    }

    // Unpack inner message if wrapped in ephemeral or viewOnce
    const messageContent =
      m.message?.ephemeralMessage?.message ||
      m.message?.viewOnceMessage?.message ||
      m.message?.viewOnceMessageV2?.message ||
      m.message;

    if (!messageContent) return;

    // Check for media
    const docMsg = messageContent.documentMessage;
    const imageMsg = messageContent.imageMessage;
    const videoMsg = messageContent.videoMessage;
    const audioMsg = messageContent.audioMessage;

    const hasMedia = !!(docMsg || imageMsg || videoMsg || audioMsg);

    // If text only, gracefully ignore (Item 4)
    if (!hasMedia) {
      const text =
        messageContent.conversation ||
        messageContent.extendedTextMessage?.text ||
        '';
      db.addLog({
        step: 'MENSAGEM_TEXTO',
        message: `Mensagem de texto simples recebida no grupo '${authCheck.group?.name || remoteJid}'. Sem anexos. Descartada sem gerar documento.`,
        level: 'INFO',
        groupId: remoteJid,
        groupName: authCheck.group?.name || remoteJid,
        details: { textSnippet: text.slice(0, 40) },
      });
      return;
    }

    // Media detected - prepare download
    let fileName = 'anexo.bin';
    let mimeType = 'application/octet-stream';

    if (docMsg) {
      fileName = docMsg.fileName || `documento_${Date.now()}.pdf`;
      mimeType = docMsg.mimetype || 'application/pdf';
    } else if (imageMsg) {
      const ext = imageMsg.mimetype?.includes('png') ? 'png' : 'jpg';
      fileName = `IMG_${Date.now()}.${ext}`;
      mimeType = imageMsg.mimetype || 'image/jpeg';
    } else if (videoMsg) {
      fileName = `VID_${Date.now()}.mp4`;
      mimeType = videoMsg.mimetype || 'video/mp4';
    } else if (audioMsg) {
      fileName = `AUDIO_${Date.now()}.ogg`;
      mimeType = audioMsg.mimetype || 'audio/ogg';
    }

    db.addLog({
      step: 'ANEXO_IDENTIFICADO',
      message: `Anexo detectado no grupo autorizado: '${fileName}' (${mimeType}). Iniciando download seguro...`,
      level: 'INFO',
      groupId: remoteJid,
      groupName: authCheck.group?.name,
    });

    // 3. Download media with simple retry (Item 17)
    let buffer: Buffer | null = null;
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        db.addLog({
          step: 'DOWNLOAD_INICIADO',
          message: `Tentativa ${attempt}/${maxRetries} de download do anexo '${fileName}'.`,
          level: 'INFO',
          groupId: remoteJid,
        });

        buffer = (await downloadMediaMessage(
          m as any,
          'buffer',
          {},
          {
            logger: pino({ level: 'silent' }) as any,
            reuploadRequest: this.sock?.updateMediaMessage as any,
          }
        )) as Buffer;

        if (buffer && buffer.length > 0) {
          break; // Download succeeded!
        }
      } catch (dlErr: any) {
        console.warn(`Tentativa ${attempt} falhou para ${fileName}:`, dlErr?.message);
        if (attempt === maxRetries) {
          db.addLog({
            step: 'ERRO',
            message: `Falha definitiva no download de '${fileName}' após ${maxRetries} tentativas: ${dlErr?.message}`,
            level: 'ERROR',
            groupId: remoteJid,
          });
          return;
        }
        // Wait 1.5 seconds before retry
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }

    if (!buffer || buffer.length === 0) {
      db.addLog({
        step: 'ERRO',
        message: `Buffer vazio recebido para '${fileName}'. Captura abortada.`,
        level: 'ERROR',
        groupId: remoteJid,
      });
      return;
    }

    // 4. Process and preserve attachment (Items 10, 11, 12, 13, 14, 15)
    await agent.processIncomingAttachment({
      groupId: authCheck.group?.id || remoteJid,
      groupName: authCheck.group?.name || remoteJid,
      senderId,
      senderName,
      fileName,
      mimeType,
      fileBuffer: buffer,
      whatsappMessageId: m.key.id || undefined,
      mediaId: docMsg?.fileSha256 ? Buffer.from(docMsg.fileSha256).toString('hex') : m.key.id || undefined,
    });
  }

  // Query real group metadata from WhatsApp (Parte 1 - Itens 3, 4, 9, 10)
  public async fetchGroupMetadata(
    jid: string
  ): Promise<{
    subject: string;
    description?: string;
    participantsCount?: number;
    owner?: string;
  } | null> {
    if (!this.sock || this.status !== 'CONECTADO') {
      console.warn(`[Baileys] Socket não está conectado para consultar metadata de ${jid}.`);
      return null;
    }

    try {
      const meta = await this.sock.groupMetadata(jid);
      if (meta && meta.subject) {
        db.updateGroupNameByJid(jid, meta.subject);
        return {
          subject: meta.subject,
          description: meta.desc?.toString(),
          participantsCount: meta.participants?.length,
          owner: meta.owner,
        };
      }
      return null;
    } catch (err: any) {
      console.warn(`[Baileys] Erro em groupMetadata(${jid}):`, err?.message || err);
      db.addLog({
        step: 'ERRO_METADADOS_GRUPO',
        message: `groupMetadata falhou para ${jid}: ${err?.message || err}`,
        level: 'WARN',
        groupId: jid,
      });
      return null;
    }
  }

  public async handleConnectionUpdate(update: any): Promise<void> {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      this.status = 'AGUARDANDO_SCAN';
      this.qrCodeRaw = qr;
      try {
        this.qrCodeDataUrl = await QRCode.toDataURL(qr, {
          margin: 2,
          width: 300,
          color: { dark: '#0f172a', light: '#ffffff' },
        });

        // Also print QR Code directly in the terminal console
        const terminalQR = await QRCode.toString(qr, { type: 'terminal', small: true });
        console.log('\n============================================================');
        console.log(' [QUALIARCHIVE] ESCANEIE O QR CODE COM SEU WHATSAPP:');
        console.log('============================================================\n');
        console.log(terminalQR);
        console.log('\nAbra o WhatsApp > Aparelhos Conectados > Conectar Aparelho.\n');
      } catch (qrErr) {
        console.error('Falha ao renderizar QR Code:', qrErr);
      }
    }

    if (connection === 'open') {
      this.status = 'CONECTADO';
      this.connectedAt = new Date().toISOString();
      this.qrCodeDataUrl = null;
      this.qrCodeRaw = null;
      this.reconnectAttempts = 0;
      this.isManualDisconnect = false;
      if (this.reconnectTimeout) {
        clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;
      }

      const userJid = this.sock?.user?.id || '';
      this.phoneNumber = userJid.split(':')[0] || userJid;

      console.log(`\n✅ [QUALIARCHIVE] WhatsApp Conectado com Sucesso! Telefone: ${this.phoneNumber}`);

      db.addLog({
        step: 'CONEXAO_WHATSAPP_ESTABELECIDA',
        message: `WhatsApp conectado com sucesso via Baileys local. Número: ${this.phoneNumber}`,
        level: 'SUCCESS',
      });
    }

    if (connection === 'close') {
      this.status = 'DESCONECTADO';
      this.qrCodeDataUrl = null;
      this.isInitializing = false;

      const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
      const isLoggedOut = statusCode === DisconnectReason.loggedOut;

      this.lastDisconnectReason = `Código: ${statusCode || 'desconhecido'}`;

      console.log(`⚠️ [QUALIARCHIVE] Conexão WhatsApp fechada. Motivo: ${this.lastDisconnectReason}`);

      db.addLog({
        step: 'DESCONEXAO_WHATSAPP',
        message: `Sessão WhatsApp desconectada (${this.lastDisconnectReason}).`,
        level: 'WARN',
      });

      // 1. Desconexão manual solicitada pelo usuário: não tentar reconectar
      if (this.isManualDisconnect) {
        console.log('[Baileys] Desconexão manual confirmada. Reconexão automática suspensa.');
        return;
      }

      // 2. Sessão deslogada/revogada no aparelho celular (401 loggedOut): limpar credenciais e NÃO reconectar
      if (isLoggedOut) {
        console.log('[Baileys] Sessão desconectada no aparelho (loggedOut). Limpando credenciais.');
        await this.logout();
        return;
      }

      // 3. Queda inesperada do WhatsApp/rede: tenta reconectar respeitando o limite
      if (this.reconnectAttempts < this.maxReconnectAttempts) {
        this.reconnectAttempts += 1;
        console.log(`Tentando reconectar (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
        if (this.reconnectTimeout) {
          clearTimeout(this.reconnectTimeout);
        }
        this.reconnectTimeout = setTimeout(() => {
          this.reconnectTimeout = null;
          this.connect();
        }, 3000);
      }
    }
  }

  public async disconnect(): Promise<void> {
    this.isManualDisconnect = true;
    this.reconnectAttempts = 0;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    try {
      if (this.sock) {
        this.sock.end(new Error('Desconexão solicitada pelo usuário'));
        this.sock = null;
      }
    } catch (err) {
      console.error('Erro ao desconectar Baileys:', err);
    }
    this.isInitializing = false;
    this.status = 'DESCONECTADO';
    this.qrCodeDataUrl = null;
    this.phoneNumber = null;
    this.connectedAt = null;
  }

  public async logout(): Promise<void> {
    this.isManualDisconnect = true;
    this.reconnectAttempts = 0;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    await this.disconnect();
    try {
      if (fs.existsSync(AUTH_DIR)) {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        fs.mkdirSync(AUTH_DIR, { recursive: true });
      }
    } catch (err) {
      console.error('Erro ao limpar diretório de autenticação do Baileys:', err);
    }
    db.addLog({
      step: 'LOGOUT_WHATSAPP',
      message: 'Sessão WhatsApp desconectada e credenciais locais limpas. Pronto para novo QR Code.',
      level: 'INFO',
    });
  }
}

export const baileysConnector = new BaileysConnector();
