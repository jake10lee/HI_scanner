export const AI_SERVICE_NAME = 'scanbook-ai-proxy';
export const AI_PROTOCOL_VERSION = '2026-12-byok-v1';

export interface AiCapabilitiesPayload {
  service: string;
  protocolVersion: string;
  aiEnabled: boolean;
  requiresFirebaseAuth: boolean;
  requiresUserGeminiKey: boolean;
  usesSharedOperatorKey: boolean;
  rateLimited?: boolean;
  supportedFeatures?: string[];
}

export type AiBackendStatus =
  | 'checking'
  | 'verified'
  | 'static_no_backend'
  | 'insecure_backend_url'
  | 'protocol_mismatch'
  | 'unreachable';

export interface AiBackendVerification {
  status: AiBackendStatus;
  baseUrl: string | null;
  capabilities: AiCapabilitiesPayload | null;
  message: string;
}

export interface BackendTargetResolution {
  trustedTarget: boolean;
  baseUrl: string | null;
  reason?: Exclude<AiBackendStatus, 'checking' | 'verified'>;
}

export function redactUserKey(input: string, userKey?: string): string {
  let out = input || '';
  if (userKey && userKey.trim().length >= 6) {
    out = out.split(userKey.trim()).join('[REDACTED]');
  }
  out = out.replace(/AIza[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]');
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED_TOKEN]');
  return out;
}

export function isGitHubPagesHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'github.io' || lower.endsWith('.github.io');
}

export function resolveAiBackendTarget(opts?: {
  envBackendUrl?: string;
  currentHostname?: string;
  currentProtocol?: string;
}): BackendTargetResolution {
  const envUrl = (
    opts?.envBackendUrl ??
    ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_AI_BACKEND_URL || '')
  ).trim();

  const currentHostname =
    opts?.currentHostname ??
    (typeof window !== 'undefined' ? window.location.hostname : '');
  const currentProtocol =
    opts?.currentProtocol ??
    (typeof window !== 'undefined' ? window.location.protocol : '');

  if (envUrl) {
    let parsed: URL;
    try {
      parsed = new URL(envUrl);
    } catch {
      return { trustedTarget: false, baseUrl: null, reason: 'insecure_backend_url' };
    }

    if (isGitHubPagesHost(parsed.hostname)) {
      return { trustedTarget: false, baseUrl: null, reason: 'static_no_backend' };
    }

    const isLocalDev =
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      (currentHostname === 'localhost' || currentHostname === '127.0.0.1');

    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalDev)) {
      return { trustedTarget: false, baseUrl: null, reason: 'insecure_backend_url' };
    }

    return { trustedTarget: true, baseUrl: parsed.origin };
  }

  if (!currentHostname || currentProtocol === 'file:' || isGitHubPagesHost(currentHostname)) {
    return { trustedTarget: false, baseUrl: null, reason: 'static_no_backend' };
  }

  const isLocalHost = currentHostname === 'localhost' || currentHostname === '127.0.0.1';
  if (currentProtocol === 'https:' || (currentProtocol === 'http:' && isLocalHost)) {
    return { trustedTarget: true, baseUrl: '' };
  }

  return { trustedTarget: false, baseUrl: null, reason: 'insecure_backend_url' };
}

export function isValidCapabilitiesResponse(data: unknown): data is AiCapabilitiesPayload {
  if (!data || typeof data !== 'object') return false;
  const d = data as Partial<AiCapabilitiesPayload>;
  return (
    d.service === AI_SERVICE_NAME &&
    d.protocolVersion === AI_PROTOCOL_VERSION &&
    d.aiEnabled === true &&
    d.requiresFirebaseAuth === true &&
    d.requiresUserGeminiKey === true &&
    d.usesSharedOperatorKey === false
  );
}

export async function verifyAiBackendCapabilities(
  fetchFn: typeof fetch = fetch,
  target: BackendTargetResolution = resolveAiBackendTarget()
): Promise<AiBackendVerification> {
  if (!target.trustedTarget || target.baseUrl === null) {
    const reason = target.reason ?? 'static_no_backend';
    const message =
      reason === 'insecure_backend_url'
        ? 'AI 백엔드 URL이 HTTPS 보안 규격에 맞지 않아 AI 기능을 비활성화했습니다.'
        : 'GitHub Pages는 정적 웹 호스팅이므로 별도의 HTTPS AI 백엔드 서버가 연결되기 전까지 AI 기능을 사용할 수 없습니다. 무료 DB·단가표·샘플 조회는 정상 동작합니다.';
    return {
      status: reason,
      baseUrl: null,
      capabilities: null,
      message,
    };
  }

  try {
    const res = await fetchFn(`${target.baseUrl}/api/ai-capabilities`, {
      method: 'GET',
      cache: 'no-store',
    });

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        status: 'protocol_mismatch',
        baseUrl: null,
        capabilities: null,
        message: '서버가 새 BYOK 보안 프로토콜을 지원하지 않아 키 보호를 위해 AI 기능을 비활성화했습니다.',
      };
    }

    const data = (await res.json()) as unknown;
    if (!isValidCapabilitiesResponse(data)) {
      return {
        status: 'protocol_mismatch',
        baseUrl: null,
        capabilities: null,
        message: '서버의 AI 보안 프로토콜 버전 또는 공용키 차단 정책이 일치하지 않아 AI 기능을 차단했습니다.',
      };
    }

    return {
      status: 'verified',
      baseUrl: target.baseUrl,
      capabilities: data,
      message: '신뢰된 HTTPS AI 프록시 서버 연결 확인 완료 (사용자 본인 키 전용)',
    };
  } catch {
    return {
      status: 'unreachable',
      baseUrl: null,
      capabilities: null,
      message: 'AI 백엔드 서버에 연결할 수 없어 AI 기능을 비활성화했습니다. 무료 DB·단가표는 계속 이용할 수 있습니다.',
    };
  }
}

export async function postProtectedAiRequest<T>(opts: {
  endpoint: '/api/ai/lookup-barcode' | '/api/ai/analyze-product-image';
  verification: AiBackendVerification;
  idToken: string | null | undefined;
  userGeminiKey: string;
  body: Record<string, unknown>;
  fetchFn?: typeof fetch;
}): Promise<T> {
  const cleanKey = opts.userGeminiKey.trim();

  if (opts.verification.status !== 'verified' || opts.verification.baseUrl === null) {
    throw new Error(
      opts.verification.message ||
        '검증된 AI 백엔드 서버가 없어 AI 요청을 보낼 수 없습니다.'
    );
  }

  if (opts.verification.baseUrl) {
    const parsed = new URL(opts.verification.baseUrl);
    if (isGitHubPagesHost(parsed.hostname)) {
      throw new Error('정적 호스팅 URL로는 API 키를 전송할 수 없습니다.');
    }
  } else if (typeof window !== 'undefined' && isGitHubPagesHost(window.location.hostname)) {
    throw new Error('GitHub Pages 정적 URL로는 API 키를 전송할 수 없습니다.');
  }

  if (!opts.idToken) {
    throw new Error('Google 로그인 인증이 필요합니다.');
  }

  if (!cleanKey || cleanKey.length < 20 || /[\s\r\n\t]/.test(cleanKey)) {
    throw new Error('유효한 본인 Gemini Developer API 키를 먼저 입력해 주세요.');
  }

  const fetchImpl = opts.fetchFn ?? fetch;

  try {
    const response = await fetchImpl(`${opts.verification.baseUrl}${opts.endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.idToken}`,
        'X-Gemini-Api-Key': cleanKey,
      },
      body: JSON.stringify(opts.body),
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('AI 서버 응답 형식이 올바르지 않습니다.');
    }

    const data = (await response.json()) as T & { error?: string };
    if (!response.ok) {
      throw new Error(redactUserKey(data.error || 'AI 요청 처리에 실패했습니다.', cleanKey));
    }

    return data;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(redactUserKey(msg, cleanKey));
  }
}

export function nextUserGeminiKeyOnAuthChange(
  currentKey: string,
  prevUid: string | null,
  nextUid: string | null
): string {
  if (!nextUid || prevUid !== nextUid) {
    return '';
  }
  return currentKey;
}

