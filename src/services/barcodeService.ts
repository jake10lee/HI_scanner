import type { ProductDraft } from '../types';
import { getSavedProductByBarcode, sanitizeBarcode } from './ledgerService';

export async function lookupProductByBarcode(
  rawBarcode: string,
  uid?: string | null
): Promise<ProductDraft> {
  const barcode = sanitizeBarcode(rawBarcode);
  if (!barcode || barcode.length < 3) {
    throw new Error('바코드는 최소 3자리 이상의 영문/숫자여야 합니다.');
  }

  // 1. 사용자 개인 단가표(Firestore) 우선 조회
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
          priceNote: '내 단가표에 저장된 기준 가격',
          source: 'custom',
          sources: [],
        };
      }
    } catch {
      // Fall through to web lookup if saved lookup fails
    }
  }

  // 2. 서버 바코드 조회 (OpenFoodFacts + Gemini Google Search Grounding)
  const response = await fetch('/api/lookup-barcode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ barcode }),
  });

  const data = (await response.json()) as ProductDraft & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || '제품 정보를 조회하지 못했습니다.');
  }

  return data;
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

  const data = (await response.json()) as ProductDraft & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || '이미지 인식에 실패했습니다.');
  }

  return data;
}
