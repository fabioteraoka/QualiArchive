import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

export interface AdminSession {
  token: string;
  user: {
    username: string;
    role: string;
  };
  createdAt: number;
  expiresAt: number;
}

// In-memory active sessions map (24 hours TTL)
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const activeSessions = new Map<string, AdminSession>();

export function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD || '';
}

export function isAuthConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0);
}

export function createSession(user = { username: 'admin', role: 'admin' }): string {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const session: AdminSession = {
    token,
    user,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  activeSessions.set(token, session);
  return token;
}

export function validateSession(token: string): AdminSession | null {
  if (!token) return null;
  const session = activeSessions.get(token);
  if (!session) return null;

  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return null;
  }
  return session;
}

export function deleteSession(token: string): void {
  activeSessions.delete(token);
}

export function getCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;

  const cookies = cookieHeader.split(';');
  for (const c of cookies) {
    const [k, v] = c.trim().split('=');
    if (k === name && v) {
      return decodeURIComponent(v);
    }
  }
  return null;
}

export function setSessionCookie(res: Response, token: string): void {
  const isProduction = process.env.NODE_ENV === 'production';
  // HttpOnly, SameSite=Lax, Secure in production
  const maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000);
  let cookieVal = `qualiarchive_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
  if (isProduction) {
    cookieVal += '; Secure';
  }
  res.setHeader('Set-Cookie', cookieVal);
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    'qualiarchive_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  );
}

/**
 * Middleware para proteger a superfície administrativa.
 * Aceita:
 * 1. Cookie HttpOnly de sessão (`qualiarchive_session`) - usado pelo frontend do navegador.
 * 2. Authorization Header `Bearer <token>` correspondente a ADMIN_PASSWORD ou QUALIS_API_KEY - usado por automações/testes.
 * 3. Header `x-api-key` correspondente a QUALIS_API_KEY ou ADMIN_PASSWORD.
 */
export function authenticateAdmin(req: Request, res: Response, next: NextFunction): void {
  // 1. Verificar cookie de sessão do navegador
  const sessionToken = getCookie(req, 'qualiarchive_session');
  if (sessionToken) {
    const session = validateSession(sessionToken);
    if (session) {
      (req as any).adminUser = session.user;
      return next();
    }
  }

  // 2. Verificar Authorization header ou x-api-key para chamadas de sistema / scripts
  const authHeader = req.headers.authorization;
  const xApiKey = req.headers['x-api-key'] as string | undefined;

  let providedSecret = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    providedSecret = authHeader.substring(7).trim();
  } else if (authHeader) {
    providedSecret = authHeader.trim();
  } else if (xApiKey) {
    providedSecret = xApiKey.trim();
  }

  const adminPassword = getAdminPassword();
  const qualisApiKey = process.env.QUALIS_API_KEY || '';

  if (providedSecret) {
    if (adminPassword && providedSecret.length === adminPassword.length) {
      try {
        if (crypto.timingSafeEqual(Buffer.from(providedSecret), Buffer.from(adminPassword))) {
          (req as any).adminUser = { username: 'admin', role: 'admin' };
          return next();
        }
      } catch {}
    }

    if (qualisApiKey && providedSecret.length === qualisApiKey.length) {
      try {
        if (crypto.timingSafeEqual(Buffer.from(providedSecret), Buffer.from(qualisApiKey))) {
          (req as any).adminUser = { username: 'api_client', role: 'api' };
          return next();
        }
      } catch {}
    }
  }

  // Se nenhuma credencial válida foi apresentada:
  res.status(401).json({
    error: 'Acesso não autorizado. Autenticação administrativa necessária.',
    code: 'ADMIN_AUTH_REQUIRED',
    path: req.path,
  });
}
