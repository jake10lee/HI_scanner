import type { ProductDraft } from '../types';
import { getSavedProductByBarcode, sanitizeBarcode } from './ledgerService';

async function fetchOpenDatabaseDirect(barcode: string): Promise<ProductDraft> {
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
      const res = await fetch(ep.url);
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

export async function lookupProductByBarcode(
  rawBarcode: string,
  uid?: string | null,
  options?: { useAi?: boolean }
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
      // Fall through to open DB / web lookup if saved lookup fails
    }
  }

  // 2. 서버 바코드 조회 (정적 호스팅(GitHub Pages 등)에서는 무료 상품 DB 직접 조회로 폴백)
  try {
    const response = await fetch('/api/lookup-barcode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode, useAi: options?.useAi !== false }),
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return await fetchOpenDatabaseDirect(barcode);
    }

    const data = (await response.json()) as Partial<ProductDraft> & { error?: string };
    if (!response.ok) {
      throw new Error(data.error || '제품 정보를 조회하지 못했습니다.');
    }

    const basePrice = Number(data.unitPrice ?? 0);
    return {
      found: Boolean(data.found),
      barcode: data.barcode || barcode,
      name: data.name || '',
      brand: data.brand || '',
      category: data.category || '식품/생활',
      spec: data.spec || '',
      unitPrice: basePrice,
      purchasePrice: Number(data.purchasePrice ?? basePrice),
      supplier: data.supplier || '',
      salePrice: Number(data.salePrice ?? basePrice),
      customer: data.customer || '',
      priceNote: data.priceNote || '조회 완료',
      source: data.source || 'manual',
      imageUrl: data.imageUrl,
      sources: data.sources || [],
    };
  } catch (err) {
    if (err instanceof SyntaxError || err instanceof TypeError) {
      return await fetchOpenDatabaseDirect(barcode);
    }
    throw err;
  }
}

export async function analyzeProductPhoto(
  imageBase64: string,
  mimeType: string
): Promise<ProductDraft> {
  const response = await fetch('/api/analyze-product-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64, mimeType }),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('정적 배포(GitHub Pages) 환경에서는 사진 AI 분석 서버를 사용할 수 없습니다. 바코드 스캔이나 번호 입력을 이용해 주세요.');
  }

  const data = (await response.json()) as Partial<ProductDraft> & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || '이미지 인식에 실패했습니다.');
  }

  const basePrice = Number(data.unitPrice ?? 0);
  return {
    found: Boolean(data.found),
    barcode: data.barcode || '',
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
