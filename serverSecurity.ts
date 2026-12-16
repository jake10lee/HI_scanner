import crypto from 'node:crypto';

export const AI_SERVICE_NAME = 'scanbook-ai-proxy';
export const AI_PROTOCOL_VERSION = '2026-12-byok-v1';

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
}

export function redactSecrets(input: string, secretToRedact?: string): string {
  let out = input || '';
  if (secretToRedact && secretToRedact.trim().length >= 6) {
    out = out.split(secretToRedact.trim()).join('[REDACTED]');
  }
  out = out.replace(/AIza[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]');
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED_TOKEN]');
  return out;
}

export function validateUserGeminiKeyFormat(rawKey: unknown): string | null {
  if (typeof rawKey !== 'string') return null;
  const trimmed = rawKey.trim();
  if (trimmed.length < 20 || trimmed.length > 160) return null;
  // Printable ASCII only, no whitespace/control characters
  if (!/^[\x21-\x7E]+$/.test(trimmed)) return null;
  return trimmed;
}

export class UserRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly hits = new Map<string, number[]>();

  constructor(maxRequests = 10, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  consume(uid: string, now = Date.now()): {
    allowed: boolean;
    retryAfterSec: number;
    remaining: number;
  } {
    const cutoff = now - this.windowMs;
    const prev = this.hits.get(uid) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      this.hits.set(uid, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec, remaining: 0 };
    }

    recent.push(now);
    this.hits.set(uid, recent);

    if (this.hits.size > 5000) {
      for (const [k, list] of this.hits.entries()) {
        if (list.every((ts) => ts <= cutoff)) {
          this.hits.delete(k);
        }
      }
    }

    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, this.maxRequests - recent.length),
    };
  }
}

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
  }

  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`인증서 조회 실패 (${res.status})`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = {
    certs,
    expiresAt: now + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (normalized.length % 4)) % 4;
  const decoded = Buffer.from(normalized + '='.repeat(pad), 'base64').toString('utf8');
  return JSON.parse(decoded) as Record<string, unknown>;
}

function decodeBase64UrlBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(pad), 'base64');
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectId: string,
  options?: {
    fetchCerts?: (forceRefresh?: boolean) => Promise<Record<string, string>>;
    nowSec?: number;
  }
): Promise<VerifiedFirebaseUser> {
  if (!token || typeof token !== 'string' || token.length > 8192) {
    throw new Error('유효하지 않은 인증 토큰입니다.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('잘못된 JWT 토큰 형식입니다.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    throw new Error('인증 토큰을 해석할 수 없습니다.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('지원되지 않는 토큰 서명 알고리즘입니다.');
  }

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;

  if (payload.aud !== expectedProjectId || payload.iss !== expectedIssuer) {
    throw new Error('토큰 프로젝트 정보가 일치하지 않습니다.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('토큰 사용자 식별자가 올바르지 않습니다.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('로그인 인증이 만료되었습니다. 다시 시도해 주세요.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('토큰 발급 시간이 올바르지 않습니다.');
  }
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 300) {
    throw new Error('인증 시간이 올바르지 않습니다.');
  }

  const certLoader = options?.fetchCerts ?? fetchGooglePublicCerts;
  let certs = await certLoader(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await certLoader(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error('인증 서명 키를 찾을 수 없습니다.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const sigBuf = decodeBase64UrlBuffer(signatureB64);
  const valid = verifier.verify(pem, sigBuf);
  if (!valid) {
    throw new Error('인증 토큰 서명 검증에 실패했습니다.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
}

export function isOriginAllowed(
  origin: string | undefined,
  requestHost: string | undefined,
  allowedOriginsEnv?: string,
  appUrlEnv?: string,
  isProd = false
): boolean {
  if (!origin) return true;
  if (origin === 'null') return false;

  let parsedOrigin: string;
  try {
    parsedOrigin = new URL(origin).origin;
  } catch {
    return false;
  }

  const allowed = new Set<string>();

  if (requestHost) {
    allowed.add(`https://${requestHost}`);
    if (!isProd) {
      allowed.add(`http://${requestHost}`);
    }
  }

  if (appUrlEnv) {
    try {
      allowed.add(new URL(appUrlEnv).origin);
    } catch {
      // Ignore invalid APP_URL
    }
  }

  if (allowedOriginsEnv) {
    for (const item of allowedOriginsEnv.split(',')) {
      const trimmed = item.trim();
      if (!trimmed || trimmed === '*') continue;
      try {
        allowed.add(new URL(trimmed).origin);
      } catch {
        // Ignore invalid origin entry
      }
    }
  }

  if (!isProd) {
    allowed.add('http://localhost:3000');
    allowed.add('http://127.0.0.1:3000');
  }

  return allowed.has(parsedOrigin);
}
