import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import {
  AI_PROTOCOL_VERSION,
  AI_SERVICE_NAME,
  isOriginAllowed,
  redactSecrets,
  UserRateLimiter,
  validateUserGeminiKeyFormat,
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from './serverSecurity.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface LookupSource {
  title: string;
  uri: string;
}

export interface BarcodeLookupResult {
  found: boolean;
  barcode: string;
  name: string;
  brand: string;
  category: string;
  spec: string;
  unitPrice: number;
  priceNote: string;
  source: 'openfoodfacts' | 'gemini_search' | 'manual';
  imageUrl?: string;
  sources: LookupSource[];
  quotaExceeded?: boolean;
}

export interface OpenDbResult {
  found: boolean;
  name?: string;
  brand?: string;
  category?: string;
  spec?: string;
  imageUrl?: string;
  dbUrl?: string;
}

export interface GeminiClientLike {
  models: {
    generateContent: (params: unknown) => Promise<{
      text?: string;
      candidates?: Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>;
    }>;
  };
}

export interface ServerAppDeps {
  firebaseProjectId?: string;
  isProd?: boolean;
  allowedCorsOrigins?: string;
  appUrl?: string;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  verifyToken?: (token: string, projectId: string) => Promise<VerifiedFirebaseUser>;
  createGeminiClient?: (userApiKey: string) => GeminiClientLike;
  fetchOpenDb?: (barcode: string) => Promise<OpenDbResult>;
}

const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

function loadDefaultFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) {
    return process.env.FIREBASE_PROJECT_ID;
  }
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return parsed.projectId || '';
  } catch {
    return '';
  }
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function fetchOpenDatabase(barcode: string): Promise<OpenDbResult> {
  const endpoints = [
    {
      url: `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_ko,brands,quantity,categories_tags,image_front_small_url`,
      page: `https://world.openfoodfacts.org/product/${encodeURIComponent(barcode)}`,
    },
    {
      url: `https://world.openproductsfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_ko,brands,quantity,categories_tags,image_front_small_url`,
      page: `https://world.openproductsfacts.org/product/${encodeURIComponent(barcode)}`,
    },
    {
      url: `https://world.openbeautyfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_ko,brands,quantity,categories_tags,image_front_small_url`,
      page: `https://world.openbeautyfacts.org/product/${encodeURIComponent(barcode)}`,
    },
  ];

  for (const ep of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch(ep.url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'ScanBookLedger/1.0' },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        status?: number;
        product?: {
          product_name_ko?: string;
          product_name?: string;
          brands?: string;
          quantity?: string;
          categories_tags?: string[];
          image_front_small_url?: string;
        };
      };
      if (data.status !== 1 || !data.product) continue;
      const p = data.product;
      const rawName = (p.product_name_ko || p.product_name || '').trim();
      if (!rawName) continue;
      const rawCat = (p.categories_tags?.[0] || '').replace(/^[a-z]{2}:/, '').replace(/-/g, ' ');
      return {
        found: true,
        name: rawName.slice(0, 120),
        brand: (p.brands || '').split(',')[0].trim().slice(0, 80),
        category: rawCat.slice(0, 60),
        spec: (p.quantity || '').trim().slice(0, 80),
        imageUrl: p.image_front_small_url || undefined,
        dbUrl: ep.page,
      };
    } catch {
      // Try next open DB endpoint
    } finally {
      clearTimeout(timer);
    }
  }
  return { found: false };
}

function isQuotaError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429') || raw.toLowerCase().includes('quota');
}

function isInvalidKeyError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  const upper = raw.toUpperCase();
  return (
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('UNAUTHENTICATED') ||
    raw.includes('401') ||
    raw.includes('403')
  );
}

function defaultCreateGeminiClient(userApiKey: string): GeminiClientLike {
  return new GoogleGenAI({
    apiKey: userApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  }) as unknown as GeminiClientLike;
}

export function createServerApp(deps: ServerAppDeps = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  const firebaseProjectId = deps.firebaseProjectId ?? loadDefaultFirebaseProjectId();
  const isProd = deps.isProd ?? process.env.NODE_ENV === 'production';
  const allowedCorsOrigins = deps.allowedCorsOrigins ?? process.env.ALLOWED_CORS_ORIGINS;
  const appUrl = deps.appUrl ?? process.env.APP_URL;

  const verifyToken = deps.verifyToken ?? verifyFirebaseIdToken;
  const createGeminiClient = deps.createGeminiClient ?? defaultCreateGeminiClient;
  const fetchOpenDb = deps.fetchOpenDb ?? fetchOpenDatabase;

  const rateLimiter = new UserRateLimiter(
    deps.rateLimitMax ?? 10,
    deps.rateLimitWindowMs ?? 60_000
  );

  // Public non-AI DB cache ONLY (never stores AI results)
  const openDbCache = new Map<string, { result: OpenDbResult; expiresAt: number }>();
  // Strictly isolated per authenticated Firebase uid (never shared across users)
  const perUserAiCache = new Map<string, { result: BarcodeLookupResult; expiresAt: number }>();

  async function getCachedOpenDb(barcode: string): Promise<OpenDbResult> {
    const cached = openDbCache.get(barcode);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
    const result = await fetchOpenDb(barcode);
    if (result.found) {
      openDbCache.set(barcode, { result, expiresAt: Date.now() + CACHE_TTL_MS });
    }
    return result;
  }

  function applyRestrictedCors(req: Request, res: Response, next: NextFunction) {
    const origin = req.header('origin');
    const host = req.header('x-forwarded-host') || req.header('host');
    if (origin && !isOriginAllowed(origin, host, allowedCorsOrigins, appUrl, isProd)) {
      res.status(403).json({ error: '허용되지 않은 출처(Origin)에서의 요청입니다.' });
      return;
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Gemini-Api-Key');
    }
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  }

  // Public keyless capability check: confirms protocol & zero-operator-key policy before any client sends a key
  app.get('/api/ai-capabilities', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      service: AI_SERVICE_NAME,
      protocolVersion: AI_PROTOCOL_VERSION,
      aiEnabled: Boolean(firebaseProjectId),
      requiresFirebaseAuth: true,
      requiresUserGeminiKey: true,
      usesSharedOperatorKey: false,
      rateLimited: true,
      supportedFeatures: ['barcode_lookup', 'image_analysis'],
    });
  });

  // Free public DB lookup ONLY (never uses Gemini or any operator key)
  app.options('/api/lookup-barcode', applyRestrictedCors);
  app.post('/api/lookup-barcode', applyRestrictedCors, async (req: Request, res: Response) => {
    let cleanBarcode = '';
    try {
      const rawBarcode = typeof req.body?.barcode === 'string' ? req.body.barcode.trim() : '';
      cleanBarcode = rawBarcode.replace(/[^a-zA-Z0-9_-]/g, '');

      if (!cleanBarcode || cleanBarcode.length < 3 || cleanBarcode.length > 64) {
        res.status(400).json({ error: '유효한 바코드 번호(3~64자 영문/숫자)를 입력해 주세요.' });
        return;
      }

      const offResult = await getCachedOpenDb(cleanBarcode);
      const payload: BarcodeLookupResult = offResult.found && offResult.name
        ? {
            found: true,
            barcode: cleanBarcode,
            name: offResult.name,
            brand: offResult.brand || '',
            category: offResult.category || '식품/생활',
            spec: offResult.spec || '',
            unitPrice: 0,
            priceNote: '무료 상품 DB 조회 완료 (AI 미사용 · 단가 직접 입력)',
            source: 'openfoodfacts',
            imageUrl: offResult.imageUrl,
            sources: offResult.dbUrl ? [{ title: 'Open Food Facts', uri: offResult.dbUrl }] : [],
          }
        : {
            found: false,
            barcode: cleanBarcode,
            name: '',
            brand: '',
            category: '공구/자재',
            spec: '',
            unitPrice: 0,
            priceNote: '무료 DB에 없는 바코드입니다. 직접 입력해 저장하세요 (AI 미사용).',
            source: 'manual',
            sources: [],
          };

      res.json(payload);
    } catch (error) {
      console.error('Free barcode lookup error:', redactSecrets(error instanceof Error ? error.message : String(error)));
      res.status(500).json({ error: '바코드 조회 중 오류가 발생했습니다.', barcode: cleanBarcode });
    }
  });

  async function requireAuthenticatedByokUser(
    req: Request,
    res: Response
  ): Promise<{ uid: string; userApiKey: string } | null> {
    if (!firebaseProjectId) {
      res.status(503).json({ error: '서버의 Firebase 프로젝트 설정을 확인할 수 없습니다.' });
      return null;
    }

    const authHeader = req.header('authorization') || '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!bearerMatch) {
      res.status(401).json({ error: 'Google 로그인 인증 토큰이 필요합니다. 로그인 후 다시 시도해 주세요.' });
      return null;
    }

    let verifiedUser: VerifiedFirebaseUser;
    try {
      verifiedUser = await verifyToken(bearerMatch[1].trim(), firebaseProjectId);
    } catch {
      res.status(401).json({ error: 'Google 로그인 인증이 유효하지 않거나 만료되었습니다. 다시 로그인해 주세요.' });
      return null;
    }

    const userApiKey = validateUserGeminiKeyFormat(req.header('x-gemini-api-key'));
    if (!userApiKey) {
      res.status(400).json({
        error: '본인의 Gemini Developer API 키를 입력해야 AI 기능을 사용할 수 있습니다. 공용/운영자 키는 제공되지 않습니다.',
      });
      return null;
    }

    const rate = rateLimiter.consume(verifiedUser.uid);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `AI 요청 횟수 제한을 초과했습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
      });
      return null;
    }

    return { uid: verifiedUser.uid, userApiKey };
  }

  app.options('/api/ai/lookup-barcode', applyRestrictedCors);
  app.post('/api/ai/lookup-barcode', applyRestrictedCors, async (req: Request, res: Response) => {
    const authCtx = await requireAuthenticatedByokUser(req, res);
    if (!authCtx) return;

    const { uid, userApiKey } = authCtx;
    let cleanBarcode = '';

    try {
      const rawBarcode = typeof req.body?.barcode === 'string' ? req.body.barcode.trim() : '';
      cleanBarcode = rawBarcode.replace(/[^a-zA-Z0-9_-]/g, '');

      if (!cleanBarcode || cleanBarcode.length < 3 || cleanBarcode.length > 64) {
        res.status(400).json({ error: '유효한 바코드 번호(3~64자 영문/숫자)를 입력해 주세요.' });
        return;
      }

      const userCacheKey = `${uid}:${cleanBarcode}`;
      const cached = perUserAiCache.get(userCacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.json(cached.result);
        return;
      }

      const offResult = await getCachedOpenDb(cleanBarcode);
      const hintText = offResult.found
        ? `참고로 Open Food Facts DB에서 확인된 정보: 제품명="${offResult.name}", 브랜드="${offResult.brand || ''}", 규격="${offResult.spec || ''}".`
        : 'Open Food Facts DB에는 해당 바코드가 등록되어 있지 않습니다.';

      const prompt = `당신은 한국의 유통·편의점·마트·공구 상품 바코드 및 소비자 가격 조회 전문가입니다.
바코드 번호 "${cleanBarcode}"에 해당하는 실제 제품 정보와 한국 시중 평균 판매 가격(원화 KRW)을 Google 검색으로 정확히 조회하세요.
${hintText}

반드시 아래 JSON 형식으로만 응답하세요. 확인되지 않은 정보는 추측하지 말고 found를 false로 반환하세요.
\`\`\`json
{
  "found": true,
  "name": "정확한 한국어 제품명 (예: 농심 신라면 120g)",
  "brand": "브랜드 또는 제조사 (예: 농심)",
  "category": "간단한 한국어 분류 (예: 라면/면류, 음료, 과자, 공구/자재, 생활용품 등)",
  "spec": "용량/규격 (예: 120g, 500ml)",
  "unitPrice": 1000,
  "priceNote": "가격 기준 설명 (예: 시중 평균 소비자가 기준)"
}
\`\`\`
주의:
- unitPrice는 숫자만 입력하세요 (원화 정수, 모르면 0).
- 제품이 실제로 검색되지 않으면 found: false, name: "", unitPrice: 0으로 반환하세요.`;

      const ai = createGeminiClient(userApiKey);
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const parsed = extractJsonObject(response.text ?? '');
      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const sources: LookupSource[] = [];
      for (const chunk of groundingChunks) {
        const web = chunk.web;
        if (web?.uri) {
          sources.push({
            title: web.title || web.uri,
            uri: web.uri,
          });
        }
      }
      if (offResult.found && offResult.dbUrl) {
        sources.push({
          title: 'Open Food Facts',
          uri: offResult.dbUrl,
        });
      }

      const geminiFound =
        Boolean(parsed?.found) && typeof parsed?.name === 'string' && parsed.name.trim().length > 0;
      const finalFound = geminiFound || offResult.found;

      const parsedPrice =
        typeof parsed?.unitPrice === 'number' && Number.isFinite(parsed.unitPrice)
          ? Math.max(0, Math.round(parsed.unitPrice))
          : 0;

      const result: BarcodeLookupResult = {
        found: finalFound,
        barcode: cleanBarcode,
        name: geminiFound
          ? String(parsed?.name ?? '').trim().slice(0, 120)
          : offResult.name || '',
        brand: (typeof parsed?.brand === 'string' && parsed.brand.trim()
          ? parsed.brand.trim()
          : offResult.brand || ''
        ).slice(0, 80),
        category: (typeof parsed?.category === 'string' && parsed.category.trim()
          ? parsed.category.trim()
          : offResult.category || '기타'
        ).slice(0, 60),
        spec: (typeof parsed?.spec === 'string' && parsed.spec.trim()
          ? parsed.spec.trim()
          : offResult.spec || ''
        ).slice(0, 80),
        unitPrice: parsedPrice,
        priceNote:
          typeof parsed?.priceNote === 'string' && parsed.priceNote.trim()
            ? parsed.priceNote.trim().slice(0, 120)
            : parsedPrice > 0
              ? '본인 키 웹 검색 기준 예상가'
              : '가격 정보 없음 (직접 입력)',
        source: geminiFound ? 'gemini_search' : offResult.found ? 'openfoodfacts' : 'manual',
        imageUrl: offResult.imageUrl,
        sources: sources.slice(0, 4),
      };

      if (result.found && result.source === 'gemini_search') {
        perUserAiCache.set(userCacheKey, { result, expiresAt: Date.now() + CACHE_TTL_MS });
      }
      res.json(result);
    } catch (error) {
      const safeMsg = redactSecrets(error instanceof Error ? error.message : String(error), userApiKey);
      console.error('AI barcode lookup error:', safeMsg);

      if (isInvalidKeyError(error)) {
        res.status(401).json({
          error: '입력하신 Gemini API 키가 유효하지 않거나 권한이 없습니다. 키를 다시 확인해 주세요.',
        });
        return;
      }
      if (isQuotaError(error)) {
        res.status(429).json({
          error: '입력하신 Gemini API 키의 할당량이 초과되었습니다. 무료 DB·단가표·직접 입력을 이용해 주세요.',
        });
        return;
      }
      res.status(502).json({
        error: 'AI 바코드 조회 중 오류가 발생했습니다. 잠시 후 다시 시도하거나 직접 입력해 주세요.',
      });
    }
  });

  app.options('/api/ai/analyze-product-image', applyRestrictedCors);
  app.post('/api/ai/analyze-product-image', applyRestrictedCors, async (req: Request, res: Response) => {
    const authCtx = await requireAuthenticatedByokUser(req, res);
    if (!authCtx) return;

    const { userApiKey } = authCtx;

    try {
      const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'image/jpeg';

      if (!imageBase64) {
        res.status(400).json({ error: '이미지 데이터가 비어 있습니다.' });
        return;
      }
      if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(mimeType)) {
        res.status(400).json({ error: '지원하지 않는 이미지 형식입니다.' });
        return;
      }

      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
      const ai = createGeminiClient(userApiKey);

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: `사진 속 상품 또는 가격표, 바코드를 판독해서 한국어로 제품 정보를 추출하세요.
반드시 아래 JSON 형식으로만 답하세요:
\`\`\`json
{
  "found": true,
  "barcode": "사진에 바코드 숫자가 보이면 숫자만 입력, 안 보이면 빈 문자열",
  "name": "제품명",
  "brand": "브랜드",
  "category": "분류 (예: 음료, 과자, 생활용품, 공구/자재)",
  "spec": "용량/규격",
  "unitPrice": 0,
  "priceNote": "가격표가 보이면 가격표 기준, 아니면 예상 시중가 설명"
}
\`\`\``,
            },
          ],
        },
      });

      const parsed = extractJsonObject(response.text ?? '');
      const rawBarcode =
        typeof parsed?.barcode === 'string'
          ? parsed.barcode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
          : '';

      res.json({
        found:
          Boolean(parsed?.found) && typeof parsed?.name === 'string' && parsed.name.trim().length > 0,
        barcode: rawBarcode,
        name: typeof parsed?.name === 'string' ? parsed.name.trim().slice(0, 120) : '',
        brand: typeof parsed?.brand === 'string' ? parsed.brand.trim().slice(0, 80) : '',
        category: typeof parsed?.category === 'string' ? parsed.category.trim().slice(0, 60) : '기타',
        spec: typeof parsed?.spec === 'string' ? parsed.spec.trim().slice(0, 80) : '',
        unitPrice:
          typeof parsed?.unitPrice === 'number' && Number.isFinite(parsed.unitPrice)
            ? Math.max(0, Math.round(parsed.unitPrice))
            : 0,
        priceNote:
          typeof parsed?.priceNote === 'string' ? parsed.priceNote.trim().slice(0, 120) : '사진 인식 결과',
        source: 'gemini_search',
        sources: [],
      });
    } catch (error) {
      const safeMsg = redactSecrets(error instanceof Error ? error.message : String(error), userApiKey);
      console.error('AI image analysis error:', safeMsg);

      if (isInvalidKeyError(error)) {
        res.status(401).json({
          error: '입력하신 Gemini API 키가 유효하지 않거나 권한이 없습니다. 키를 다시 확인해 주세요.',
        });
        return;
      }
      if (isQuotaError(error)) {
        res.status(429).json({
          error: '입력하신 Gemini API 키의 할당량이 초과되었습니다. 바코드 스캔이나 번호 직접 입력을 이용해 주세요.',
        });
        return;
      }
      res.status(502).json({ error: '이미지 AI 분석 중 오류가 발생했습니다.' });
    }
  });

  return app;
}
