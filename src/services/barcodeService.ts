import type { ProductDraft } from '../types';
import {
  postProtectedAiRequest,
  redactUserKey,
  type AiBackendVerification,
} from './aiBackendClient';
import { getSavedProductByBarcode, sanitizeBarcode } from './ledgerService';

export async function fetchOpenDatabaseDirect(
  barcode: string,
  fetchFn: typeof fetch = fetch
): Promise<ProductDraft> {
  const endpoints = [
    {
      url: `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_ko,brands,quantity,categories_tags,image_front_small_url`,
      page: `https://world.openfoodfacts.org/product/${encodeURIComponent(barcode)}`,
    },
    {
      url: `https://world.openproductsfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_ko,brands,quantity,categories_tags,image_front_small_url`,
      page: `https://world.openproductsfacts.org/product/${encodeURIComponent(barcode)}`,
    },
  ];

  for (const ep of endpoints) {
    try {
      const res = await fetchFn(ep.url);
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
        barcode,
        productCode: '',
        name: rawName.slice(0, 120),
        brand: (p.brands || '').split(',')[0].trim().slice(0, 80),
        category: rawCat.slice(0, 60) || '식품/생활',
        spec: (p.quantity || '').trim().slice(0, 80),
        unitPrice: 0,
        purchasePrice: 0,
        supplier: '',
        salePrice: 0,
        customer: '',
        priceNote: '무료 상품 DB 조회 (단가 직접 입력)',
        source: 'openfoodfacts',
        imageUrl: p.image_front_small_url,
        sources: [{ title: 'Open Product DB', uri: ep.page }],
      };
    } catch {
      // Try next endpoint
    }
  }

  return {
    found: false,
    barcode,
    productCode: '',
    name: '',
    brand: '',
    category: '공구/자재',
    spec: '',
    unitPrice: 0,
    purchasePrice: 0,
    supplier: '',
    salePrice: 0,
    customer: '',
    priceNote: '미등록 상품입니다. 제품명과 매입가·매출가를 직접 입력해 주세요.',
    source: 'manual',
    sources: [],
  };
}

export interface LookupBarcodeOptions {
  useAi?: boolean;
  aiVerification?: AiBackendVerification;
  idToken?: string | null;
  userGeminiKey?: string;
  fetchFn?: typeof fetch;
}

export async function lookupProductByBarcode(
  rawBarcode: string,
  uid?: string | null,
  options?: LookupBarcodeOptions
): Promise<ProductDraft> {
  const barcode = sanitizeBarcode(rawBarcode);
  if (!barcode || barcode.length < 3) {
    throw new Error('바코드는 최소 3자리 이상의 영문/숫자여야 합니다.');
  }

  // 1. 사용자 개인 단가표(Firestore) 우선 조회 (API 미소모)
  if (uid) {
    try {
      const saved = await getSavedProductByBarcode(uid, barcode);
      if (saved) {
        return {
          found: true,
          barcode: saved.barcode,
          productCode: saved.productCode,
          name: saved.name,
          brand: saved.brand,
          category: saved.category,
          spec: saved.spec,
          unitPrice: saved.unitPrice,
          purchasePrice: saved.purchasePrice,
          supplier: saved.supplier,
          salePrice: saved.salePrice,
          customer: saved.customer,
          priceNote: '내 단가표에 저장된 기준단가·표준가격 (API 미소모)',
          source: 'custom',
          sources: [],
        };
      }
    } catch {
      // Fall through to open DB / BYOK AI lookup if saved lookup fails
    }
  }

  const fetchImpl = options?.fetchFn ?? fetch;

  // 2. 사용자가 명시적으로 AI 검색을 요청한 경우: 엄격한 BYOK 검증 게이트 통과 필수
  if (options?.useAi) {
    if (!uid || !options.idToken) {
      throw new Error('AI 바코드 검색을 사용하려면 먼저 Google 로그인을 해주세요. (무료 DB·단가표는 로그인 없이 조회 가능)');
    }
    if (!options.userGeminiKey || !options.userGeminiKey.trim()) {
      throw new Error('본인의 Gemini Developer API 키를 입력한 경우에만 AI 검색을 사용할 수 있습니다. 공용 키는 제공되지 않습니다.');
    }
    if (!options.aiVerification || options.aiVerification.status !== 'verified') {
      throw new Error(
        options.aiVerification?.message ||
          '현재 배포 환경에서는 검증된 AI 백엔드 서버가 없어 AI 검색을 사용할 수 없습니다.'
      );
    }

    const data = await postProtectedAiRequest<Partial<ProductDraft>>({
      endpoint: '/api/ai/lookup-barcode',
      verification: options.aiVerification,
      idToken: options.idToken,
      userGeminiKey: options.userGeminiKey,
      body: { barcode },
      fetchFn: fetchImpl,
    });

    const basePrice = Number(data.unitPrice ?? 0);
    return {
      found: Boolean(data.found),
      barcode: data.barcode || barcode,
      productCode: '',
      name: data.name || '',
      brand: data.brand || '',
      category: data.category || '식품/생활',
      spec: data.spec || '',
      unitPrice: basePrice,
      purchasePrice: Number(data.purchasePrice ?? basePrice),
      supplier: data.supplier || '',
      salePrice: Number(data.salePrice ?? basePrice),
      customer: data.customer || '',
      priceNote: data.priceNote || '본인 키 AI 검색 완료',
      source: data.source || 'gemini_search',
      imageUrl: data.imageUrl,
      sources: data.sources || [],
    };
  }

  // 3. 무료 조회 전용 경로 (키/AI 미사용): 검증된 서버가 있으면 무료 DB API, 정적 호스팅이면 브라우저 직접 조회
  const verifiedBaseUrl =
    options?.aiVerification?.status === 'verified' ? options.aiVerification.baseUrl : null;

  if (verifiedBaseUrl !== null) {
    try {
      const response = await fetchImpl(`${verifiedBaseUrl}/api/lookup-barcode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode }),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        return await fetchOpenDatabaseDirect(barcode, fetchImpl);
      }

      const data = (await response.json()) as Partial<ProductDraft> & { error?: string };
      if (!response.ok) {
        throw new Error(redactUserKey(data.error || '제품 정보를 조회하지 못했습니다.'));
      }

      const basePrice = Number(data.unitPrice ?? 0);
      return {
        found: Boolean(data.found),
        barcode: data.barcode || barcode,
        productCode: '',
        name: data.name || '',
        brand: data.brand || '',
        category: data.category || '식품/생활',
        spec: data.spec || '',
        unitPrice: basePrice,
        purchasePrice: Number(data.purchasePrice ?? basePrice),
        supplier: data.supplier || '',
        salePrice: Number(data.salePrice ?? basePrice),
        customer: data.customer || '',
        priceNote: data.priceNote || '무료 DB 조회 완료',
        source: data.source || 'manual',
        imageUrl: data.imageUrl,
        sources: data.sources || [],
      };
    } catch (err) {
      if (err instanceof SyntaxError || err instanceof TypeError) {
        return await fetchOpenDatabaseDirect(barcode, fetchImpl);
      }
      throw err;
    }
  }

  return await fetchOpenDatabaseDirect(barcode, fetchImpl);
}

export async function analyzeProductPhoto(
  imageBase64: string,
  mimeType: string,
  options: {
    aiVerification?: AiBackendVerification;
    idToken?: string | null;
    userGeminiKey?: string;
    fetchFn?: typeof fetch;
  }
): Promise<ProductDraft> {
  if (!options.idToken) {
    throw new Error('AI 사진 분석을 사용하려면 Google 로그인을 먼저 해주세요.');
  }
  if (!options.userGeminiKey || !options.userGeminiKey.trim()) {
    throw new Error('본인의 Gemini Developer API 키를 입력해야 AI 사진 분석을 사용할 수 있습니다.');
  }
  if (!options.aiVerification || options.aiVerification.status !== 'verified') {
    throw new Error(
      options.aiVerification?.message ||
        '현재 배포 환경에서는 검증된 AI 백엔드 서버가 없어 사진 AI 분석을 사용할 수 없습니다.'
    );
  }

  const data = await postProtectedAiRequest<Partial<ProductDraft>>({
    endpoint: '/api/ai/analyze-product-image',
    verification: options.aiVerification,
    idToken: options.idToken,
    userGeminiKey: options.userGeminiKey,
    body: { imageBase64, mimeType },
    fetchFn: options.fetchFn,
  });

  const basePrice = Number(data.unitPrice ?? 0);
  return {
    found: Boolean(data.found),
    barcode: data.barcode || '',
    productCode: '',
    name: data.name || '',
    brand: data.brand || '',
    category: data.category || '기타',
    spec: data.spec || '',
    unitPrice: basePrice,
    purchasePrice: Number(data.purchasePrice ?? basePrice),
    supplier: data.supplier || '',
    salePrice: Number(data.salePrice ?? basePrice),
    customer: data.customer || '',
    priceNote: data.priceNote || '사진 인식 결과',
    source: data.source || 'gemini_search',
    imageUrl: data.imageUrl,
    sources: data.sources || [],
  };
}
