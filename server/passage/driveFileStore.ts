import fs from 'fs';
import { PassageFileStore, StoredFileInfo } from './types';

type FetchFn = typeof fetch;

export interface DriveConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Pasta raiz privada no Drive do Fabio (ex.: "QualiArchive"). */
  rootFolderName?: string;
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const IDEMPOTENCY_PROPERTY = 'qualiarchiveKey';

/**
 * Arquivo definitivo no Google Drive do Fabio, via OAuth (refresh token
 * guardado só em variável de ambiente do Render). Conta de serviço não
 * serve: não tem cota para gravar no Meu Drive comum.
 *
 * Idempotência: a chave (messageId:sha256) vai em appProperties; antes de
 * subir, procura pela chave — retry/reenvio encontra o arquivo existente
 * e não duplica. O Drive expõe tamanho e MD5 (não SHA-256): a conferência
 * usa os dois, e o SHA-256 fica gravado no banco externo.
 *
 * NÃO testado contra um Drive real: exige o consentimento OAuth do Fabio.
 * A lógica é coberta por teste com fetch simulado.
 */
export class DriveFileStore implements PassageFileStore {
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;
  private folderCache = new Map<string, string>();
  private folderInFlight = new Map<string, Promise<string>>();

  constructor(
    private config: DriveConfig,
    private fetchFn: FetchFn = fetch
  ) {
    if (!config.clientId || !config.clientSecret || !config.refreshToken) {
      throw new Error(
        'Credenciais do Drive ausentes (GOOGLE_DRIVE_CLIENT_ID/SECRET/REFRESH_TOKEN).'
      );
    }
  }

  static fromEnv(fetchFn?: FetchFn): DriveFileStore {
    return new DriveFileStore(
      {
        clientId: (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim(),
        clientSecret: (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim(),
        refreshToken: (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim(),
        rootFolderName: (process.env.GOOGLE_DRIVE_ROOT_FOLDER || 'QualiArchive').trim(),
      },
      fetchFn
    );
  }

  private async token(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessTokenExpiresAt - 60_000) {
      return this.accessToken;
    }
    const res = await this.fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        refresh_token: this.config.refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });
    if (!res.ok) {
      const detail = await res
        .json()
        .then((b: any) =>
          [b?.error, b?.error_description].filter(Boolean).join(': ')
        )
        .catch(() => '');
      throw new Error(
        `OAuth do Drive falhou (${res.status})${detail ? `: ${detail}` : ': token pode ter sido revogado.'}`
      );
    }
    const body: any = await res.json();
    this.accessToken = body.access_token;
    this.accessTokenExpiresAt = Date.now() + Number(body.expires_in || 3600) * 1000;
    return this.accessToken as string;
  }

  private async api(pathAndQuery: string, init: RequestInit = {}): Promise<any> {
    const res = await this.fetchFn(`https://www.googleapis.com/${pathAndQuery}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${await this.token()}`,
        ...(init.headers || {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Drive API falhou (${res.status}): ${text.slice(0, 300)}`);
    }
    return res.json();
  }

  private escapeQueryValue(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  async stat(idempotencyKey: string): Promise<StoredFileInfo | undefined> {
    const q = `appProperties has { key='${IDEMPOTENCY_PROPERTY}' and value='${this.escapeQueryValue(idempotencyKey)}' } and trashed=false`;
    const body = await this.api(
      `drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,size,md5Checksum)&pageSize=1`
    );
    const file = body.files?.[0];
    if (!file) return undefined;
    return {
      remoteId: file.id,
      remotePath: file.name,
      sizeBytes: Number(file.size || 0),
      md5: file.md5Checksum,
      alreadyExisted: true,
    };
  }

  private async ensureFolder(name: string, parentId: string): Promise<string> {
    const cacheKey = `${parentId}/${name}`;
    const cached = this.folderCache.get(cacheKey);
    if (cached) return cached;
    // Uploads concorrentes criavam pastas duplicadas com o mesmo nome
    // (ex.: duas "QualiArchive", duas por grupo): um só cria, os demais esperam.
    const inFlight = this.folderInFlight.get(cacheKey);
    if (inFlight) return inFlight;
    const promise = this.ensureFolderInner(name, parentId, cacheKey)
      .finally(() => this.folderInFlight.delete(cacheKey));
    this.folderInFlight.set(cacheKey, promise);
    return promise;
  }

  private async ensureFolderInner(name: string, parentId: string, cacheKey: string): Promise<string> {
    const q =
      `name='${this.escapeQueryValue(name)}' and mimeType='${FOLDER_MIME}' ` +
      `and '${parentId}' in parents and trashed=false`;
    const found = await this.api(
      `drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,createdTime)&orderBy=createdTime&pageSize=1`
    );
    let id = found.files?.[0]?.id as string | undefined;
    if (!id) {
      const created = await this.api('drive/v3/files?fields=id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
      });
      id = created.id;
    }
    this.folderCache.set(cacheKey, id as string);
    return id as string;
  }

  async putIfAbsent(args: {
    idempotencyKey: string;
    remotePath: string;
    buffer: Buffer;
    mimeType: string;
  }): Promise<StoredFileInfo> {
    const existing = await this.stat(args.idempotencyKey);
    if (existing) {
      // Mantém o nome real já gravado: quem procura o arquivo no Drive
      // precisa do nome que existe lá, não do nome desta tentativa.
      return existing;
    }

    const segments = args.remotePath.split('/').filter(Boolean);
    const fileName = segments.pop() || 'arquivo';
    let parentId = 'root';
    parentId = await this.ensureFolder(this.config.rootFolderName || 'QualiArchive', parentId);
    for (const segment of segments) {
      parentId = await this.ensureFolder(segment, parentId);
    }

    const boundary = `qualiarchive-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const metadata = {
      name: fileName,
      parents: [parentId],
      appProperties: { [IDEMPOTENCY_PROPERTY]: args.idempotencyKey },
    };
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
          `${JSON.stringify(metadata)}\r\n` +
          `--${boundary}\r\nContent-Type: ${args.mimeType}\r\n\r\n`
      ),
      args.buffer,
      Buffer.from(`\r\n--${boundary}--`),
    ]);

    const uploaded = await this.api(
      'upload/drive/v3/files?uploadType=multipart&fields=id,name,size,md5Checksum',
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: body as any,
      }
    );

    return {
      remoteId: uploaded.id,
      remotePath: args.remotePath,
      sizeBytes: Number(uploaded.size || 0),
      md5: uploaded.md5Checksum,
      alreadyExisted: false,
    };
  }

  /**
   * Upload resumível do Drive lendo o temporário em stream. Evita as
   * cópias Buffer.concat/fetch de mídia grande que pressionavam os
   * 512 MB do Render Free. Idempotência igual ao putIfAbsent.
   */
  async putFileIfAbsent(args: {
    idempotencyKey: string;
    remotePath: string;
    filePath: string;
    sizeBytes: number;
    mimeType: string;
  }): Promise<StoredFileInfo> {
    const existing = await this.stat(args.idempotencyKey);
    if (existing) return existing;

    const segments = args.remotePath.split('/').filter(Boolean);
    const fileName = segments.pop() || 'arquivo';
    let parentId = 'root';
    parentId = await this.ensureFolder(this.config.rootFolderName || 'QualiArchive', parentId);
    for (const segment of segments) {
      parentId = await this.ensureFolder(segment, parentId);
    }

    const metadata = {
      name: fileName,
      parents: [parentId],
      appProperties: { [IDEMPOTENCY_PROPERTY]: args.idempotencyKey },
    };
    const initRes = await this.fetchFn(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,md5Checksum',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await this.token()}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': args.mimeType,
          'X-Upload-Content-Length': String(args.sizeBytes),
        },
        body: JSON.stringify(metadata),
      }
    );
    if (!initRes.ok) {
      const text = await initRes.text().catch(() => '');
      throw new Error(`Drive API falhou (${initRes.status}): ${text.slice(0, 300)}`);
    }
    const sessionUrl = initRes.headers.get('location');
    if (!sessionUrl) throw new Error('Drive não devolveu URL da sessão de upload resumível.');

    const uploadRes = await this.fetchFn(sessionUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': args.mimeType,
        'Content-Length': String(args.sizeBytes),
      },
      body: fs.createReadStream(args.filePath) as any,
      // Node/undici exige duplex ao enviar stream como corpo.
      duplex: 'half',
    } as any);
    if (!uploadRes.ok) {
      const text = await uploadRes.text().catch(() => '');
      throw new Error(`Drive API falhou (${uploadRes.status}): ${text.slice(0, 300)}`);
    }
    const uploaded: any = await uploadRes.json();
    return {
      remoteId: uploaded.id,
      remotePath: args.remotePath,
      sizeBytes: Number(uploaded.size || 0),
      md5: uploaded.md5Checksum,
      alreadyExisted: false,
    };
  }
}
