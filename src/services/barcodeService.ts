import type { ProductDraft } from '../types';
import { getSavedProductByBarcode, sanitizeBarcode } from './ledgerService';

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

  // 2. 서버 바코드 조회 (무료 OpenFoodFacts DB 우선 + 선택적 Gemini 검색)
  const response = await fetch('/api/lookup-barcode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ barcode, useAi: options?.useAi !== false }),
  });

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
