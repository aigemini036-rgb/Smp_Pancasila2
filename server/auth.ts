import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';

export interface ServerAdminUser {
  id: string;
  full_name: string;
  email: string;
  password?: string;
  role: 'superadmin' | 'admin' | 'editor' | 'operator';
  avatar?: string;
  phone?: string;
  linked_person_id?: string;
  status?: 'active' | 'inactive';
  last_login?: string;
  created_at?: string;
  updated_at?: string;
}

export type PublicAdminUser = Omit<ServerAdminUser, 'password'>;

export interface AuthTokenPayload {
  uid: string;
  email: string;
  role: ServerAdminUser['role'];
  iat: number;
  exp: number;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: PublicAdminUser;
      authPayload?: AuthTokenPayload;
    }
  }
}

// Ephemeral in-memory fallback signing key if SESSION_SECRET env var is not configured
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_SECONDS = 12 * 60 * 60; // 12 hours

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SESSION_SECRET;
}

// -----------------------------------------------------------------------------
// Password Hashing (scrypt + constant-time verification)
// -----------------------------------------------------------------------------
const SCRYPT_PREFIX = 'scrypt$';
const SCRYPT_KEYLEN = 64;

export function isHashedPassword(stored?: string): boolean {
  return typeof stored === 'string' && stored.startsWith(SCRYPT_PREFIX);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `${SCRYPT_PREFIX}${salt}$${derived}`;
}

export function verifyPassword(
  candidate: string,
  stored?: string
): { valid: boolean; needsRehash: boolean } {
  if (!candidate || typeof stored !== 'string' || stored.length === 0) {
    return { valid: false, needsRehash: false };
  }

  if (stored.startsWith(SCRYPT_PREFIX)) {
    const parts = stored.split('$');
    if (parts.length !== 3) {
      return { valid: false, needsRehash: false };
    }
    const [, salt, storedHex] = parts;
    if (!salt || !storedHex) {
      return { valid: false, needsRehash: false };
    }
    try {
      const derivedBuf = crypto.scryptSync(candidate, salt, SCRYPT_KEYLEN);
      const storedBuf = Buffer.from(storedHex, 'hex');
      if (derivedBuf.length !== storedBuf.length) {
        return { valid: false, needsRehash: false };
      }
      return {
        valid: crypto.timingSafeEqual(derivedBuf, storedBuf),
        needsRehash: false,
      };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Legacy plaintext compatibility for pre-existing DB rows:
  // compare fixed-length SHA-256 digests in constant time, then force rehash to scrypt
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const storedDigest = crypto.createHash('sha256').update(stored, 'utf8').digest();
  const matched = crypto.timingSafeEqual(candidateDigest, storedDigest);
  return { valid: matched, needsRehash: matched };
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function sanitizeAdminUser(user: ServerAdminUser): PublicAdminUser {
  const { password: _removed, ...rest } = user;
  return rest;
}

// -----------------------------------------------------------------------------
// Stateless HMAC-SHA256 Signed Bearer Tokens
// -----------------------------------------------------------------------------
function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64').toString('utf8');
}

export function signAuthToken(user: Pick<ServerAdminUser, 'id' | 'email' | 'role'>): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: AuthTokenPayload = {
    uid: user.id,
    email: user.email.toLowerCase(),
    role: user.role,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest();
  return `${encodedPayload}.${base64UrlEncode(sig)}`;
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getSessionSecret()).update(encodedPayload).digest()
  );

  if (!timingSafeStringEqual(providedSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as AuthTokenPayload;
    if (!parsed || !parsed.uid || !parsed.email || !parsed.role || !parsed.exp) {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (parsed.exp <= now) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

// -----------------------------------------------------------------------------
// Optional Environment-Configured Super Admin Override
// -----------------------------------------------------------------------------
export function getEnvAdminConfig(): { email: string; password: string } | null {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase() || '';
  const password = process.env.ADMIN_PASSWORD || '';
  if (email && password) {
    return { email, password };
  }
  return null;
}

export function buildEnvSuperAdmin(email: string): PublicAdminUser {
  return {
    id: 'env-superadmin',
    full_name: 'Super Administrator',
    email: email.toLowerCase(),
    role: 'superadmin',
    status: 'active',
    last_login: new Date().toISOString(),
  };
}

// -----------------------------------------------------------------------------
// In-Memory Login Rate Limiter (per IP)
// -----------------------------------------------------------------------------
interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const loginFailures = new Map<string, RateLimitEntry>();

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginFailures.get(ip);
  if (!entry) return { allowed: true };
  if (entry.resetAt <= now) {
    loginFailures.delete(ip);
    return { allowed: true };
  }
  if (entry.count >= LOGIN_MAX_FAILURES) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((entry.resetAt - now) / 1000),
    };
  }
  return { allowed: true };
}

export function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const entry = loginFailures.get(ip);
  if (!entry || entry.resetAt <= now) {
    loginFailures.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearLoginFailures(ip: string): void {
  loginFailures.delete(ip);
}

// -----------------------------------------------------------------------------
// Express Middleware Factories
// -----------------------------------------------------------------------------
export function createAuthMiddleware(
  loadUsers: () => Promise<ServerAdminUser[]>
) {
  return async function requireAuth(req: Request, res: Response, next: NextFunction) {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'Sesi login diperlukan. Silakan masuk terlebih dahulu.',
        });
      }

      const payload = verifyAuthToken(token);
      if (!payload) {
        return res.status(401).json({
          success: false,
          error: 'Sesi login tidak valid atau telah berakhir. Silakan login kembali.',
        });
      }

      const envAdmin = getEnvAdminConfig();
      if (payload.uid === 'env-superadmin' && envAdmin && envAdmin.email === payload.email) {
        req.authPayload = payload;
        req.authUser = buildEnvSuperAdmin(envAdmin.email);
        return next();
      }

      const users = await loadUsers();
      const matched = users.find((u) => u.id === payload.uid);
      if (!matched) {
        return res.status(401).json({
          success: false,
          error: 'Akun tidak lagi terdaftar. Silakan login kembali.',
        });
      }

      if (matched.status === 'inactive') {
        return res.status(403).json({
          success: false,
          error: 'Akun ini telah dinonaktifkan oleh Super Administrator.',
        });
      }

      req.authPayload = payload;
      req.authUser = sanitizeAdminUser(matched);
      return next();
    } catch (err) {
      console.error('[Server Auth Middleware Error]:', (err as Error)?.message || err);
      return res.status(500).json({
        success: false,
        error: 'Terjadi gangguan saat memverifikasi sesi login. Silakan coba lagi.',
      });
    }
  };
}

export function requireRoles(...roles: Array<ServerAdminUser['role']>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Sesi login diperlukan.',
      });
    }
    if (!roles.includes(user.role)) {
      return res.status(403).json({
        success: false,
        error: 'Anda tidak memiliki hak akses untuk melakukan tindakan ini.',
      });
    }
    return next();
  };
}
