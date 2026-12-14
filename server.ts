import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface LookupSource {
  title: string;
  uri: string;
}

interface BarcodeLookupResult {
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

// Server-side in-memory cache to avoid redundant external/API calls for the same barcode
const lookupCache = new Map<string, { result: BarcodeLookupResult; expiresAt: number }>();
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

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

async function fetchOpenDatabase(barcode: string): Promise<{
  found: boolean;
  name?: string;
  brand?: string;
  category?: string;
  spec?: string;
  imageUrl?: string;
  dbUrl?: string;
}> {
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  app.post('/api/lookup-barcode', async (req: Request, res: Response) => {
    let cleanBarcode = '';
    try {
      const rawBarcode = typeof req.body?.barcode === 'string' ? req.body.barcode.trim() : '';
      const useAi = req.body?.useAi !== false;
      cleanBarcode = rawBarcode.replace(/[^a-zA-Z0-9_-]/g, '');

      if (!cleanBarcode || cleanBarcode.length < 3 || cleanBarcode.length > 64) {
        res.status(400).json({ error: '유효한 바코드 번호(3~64자 영문/숫자)를 입력해 주세요.' });
        return;
      }

      const cached = lookupCache.get(cleanBarcode);
      if (cached && cached.expiresAt > Date.now()) {
        res.json(cached.result);
        return;
      }

      const offResult = await fetchOpenDatabase(cleanBarcode);
      const ai = useAi ? getGeminiClient() : null;

      if (!ai) {
        const payload: BarcodeLookupResult = offResult.found && offResult.name
          ? {
              found: true,
              barcode: cleanBarcode,
              name: offResult.name,
              brand: offResult.brand || '',
              category: offResult.category || '식품/생활',
              spec: offResult.spec || '',
              unitPrice: 0,
              priceNote: useAi
                ? '무료 상품 DB에서 제품 정보를 불러왔습니다. 단가를 직접 입력해 주세요.'
                : '무료 상품 DB 조회 완료 (웹 AI 검색 꺼짐 — API 미소모)',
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
              priceNote: useAi
                ? '상품 DB에 등록되지 않은 바코드입니다. 직접 입력해 저장하면 다음부터 즉시 조회됩니다.'
                : '무료 DB에 없는 바코드입니다. 직접 입력해 저장하세요 (API 미소모).',
              source: 'manual',
              sources: [],
            };
        if (payload.found) {
          lookupCache.set(cleanBarcode, { result: payload, expiresAt: Date.now() + CACHE_TTL_MS });
        }
        res.json(payload);
        return;
      }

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

      try {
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
          const web = (chunk as { web?: { uri?: string; title?: string } }).web;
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

        const geminiFound = Boolean(parsed?.found) && typeof parsed?.name === 'string' && parsed.name.trim().length > 0;
        const finalFound = geminiFound || offResult.found;

        const parsedPrice = typeof parsed?.unitPrice === 'number' && Number.isFinite(parsed.unitPrice)
          ? Math.max(0, Math.round(parsed.unitPrice))
          : 0;

        const result: BarcodeLookupResult = {
          found: finalFound,
          barcode: cleanBarcode,
          name: geminiFound
            ? String(parsed?.name ?? '').trim().slice(0, 120)
            : (offResult.name || ''),
          brand: (typeof parsed?.brand === 'string' && parsed.brand.trim()
            ? parsed.brand.trim()
            : (offResult.brand || '')
          ).slice(0, 80),
          category: (typeof parsed?.category === 'string' && parsed.category.trim()
            ? parsed.category.trim()
            : (offResult.category || '기타')
          ).slice(0, 60),
          spec: (typeof parsed?.spec === 'string' && parsed.spec.trim()
            ? parsed.spec.trim()
            : (offResult.spec || '')
          ).slice(0, 80),
          unitPrice: parsedPrice,
          priceNote: typeof parsed?.priceNote === 'string' && parsed.priceNote.trim()
            ? parsed.priceNote.trim().slice(0, 120)
            : (parsedPrice > 0 ? '웹 검색 기준 시중 예상가' : '가격 정보 없음 (직접 입력)'),
          source: geminiFound ? 'gemini_search' : (offResult.found ? 'openfoodfacts' : 'manual'),
          imageUrl: offResult.imageUrl,
          sources: sources.slice(0, 4),
        };

        if (result.found) {
          lookupCache.set(cleanBarcode, { result, expiresAt: Date.now() + CACHE_TTL_MS });
        }
        res.json(result);
      } catch (geminiErr) {
        const quotaHit = isQuotaError(geminiErr);
        const fallbackPayload: BarcodeLookupResult = offResult.found && offResult.name
          ? {
              found: true,
              barcode: cleanBarcode,
              name: offResult.name,
              brand: offResult.brand || '',
              category: offResult.category || '식품/생활',
              spec: offResult.spec || '',
              unitPrice: 0,
              priceNote: quotaHit
                ? '무료 상품 DB에서 제품명을 찾았습니다. (웹 검색 할당량 초과로 단가는 직접 입력)'
                : '무료 상품 DB에서 제품명을 찾았습니다. 단가는 직접 입력해 주세요.',
              source: 'openfoodfacts',
              imageUrl: offResult.imageUrl,
              sources: offResult.dbUrl ? [{ title: 'Open Food Facts', uri: offResult.dbUrl }] : [],
              quotaExceeded: quotaHit,
            }
          : {
              found: false,
              barcode: cleanBarcode,
              name: '',
              brand: '',
              category: '공구/자재',
              spec: '',
              unitPrice: 0,
              priceNote: quotaHit
                ? '웹 검색 API 할당량이 초과되었습니다. 아래에 직접 입력해 저장하면 다음부터 API 없이 즉시 조회됩니다.'
                : '웹 조회에 실패했습니다. 아래에 제품명과 가격을 직접 입력해 주세요.',
              source: 'manual',
              sources: [],
              quotaExceeded: quotaHit,
            };
        res.json(fallbackPayload);
      }
    } catch (error) {
      console.error('Barcode lookup error:', error);
      res.status(500).json({ error: '바코드 조회 중 오류가 발생했습니다.', barcode: cleanBarcode });
    }
  });

  app.post('/api/analyze-product-image', async (req: Request, res: Response) => {
    try {
      const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'image/jpeg';

      if (!imageBase64) {
        res.status(400).json({ error: '이미지 데이터가 비어 있습니다.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({ error: 'GEMINI_API_KEY가 설정되지 않았습니다.' });
        return;
      }

      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');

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
      const rawBarcode = typeof parsed?.barcode === 'string'
        ? parsed.barcode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
        : '';

      res.json({
        found: Boolean(parsed?.found) && typeof parsed?.name === 'string' && parsed.name.trim().length > 0,
        barcode: rawBarcode,
        name: typeof parsed?.name === 'string' ? parsed.name.trim().slice(0, 120) : '',
        brand: typeof parsed?.brand === 'string' ? parsed.brand.trim().slice(0, 80) : '',
        category: typeof parsed?.category === 'string' ? parsed.category.trim().slice(0, 60) : '기타',
        spec: typeof parsed?.spec === 'string' ? parsed.spec.trim().slice(0, 80) : '',
        unitPrice: typeof parsed?.unitPrice === 'number' && Number.isFinite(parsed.unitPrice)
          ? Math.max(0, Math.round(parsed.unitPrice))
          : 0,
        priceNote: typeof parsed?.priceNote === 'string' ? parsed.priceNote.trim().slice(0, 120) : '사진 인식 결과',
        source: 'gemini_search',
        sources: [],
      });
    } catch (error) {
      console.error('Image analysis error:', error);
      const message = isQuotaError(error)
        ? '사진 AI 인식 API 할당량이 초과되었습니다. 바코드 스캔이나 번호 직접 입력을 이용해 주세요.'
        : '이미지 인식 중 오류가 발생했습니다.';
      res.status(isQuotaError(error) ? 429 : 500).json({ error: message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
