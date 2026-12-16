import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { LedgerEntry, LookupSourceType, ProductItem, TransactionType } from '../types';
import { getBarcodeLookupCandidates } from './barcodeNormalizer';

export function sanitizeBarcode(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export function sanitizeProductCode(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .slice(0, 64);
}

export function resolveProductDocId(rawBarcode: string, rawProductCode: string): string {
  const barcode = sanitizeBarcode(rawBarcode);
  if (barcode) return barcode;
  const codeCompact = sanitizeProductCode(rawProductCode)
    .replace(/\s+/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (!codeCompact) return '';
  return `PC_${codeCompact}`.slice(0, 64);
}

export function getTodayString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function clampPrice(val: number): number {
  if (!Number.isFinite(val) || val < 0) return 0;
  return Math.min(1000000000, Math.round(val));
}

export function clampQuantity(val: number): number {
  if (!Number.isFinite(val) || val < 1) return 1;
  return Math.min(100000, Math.round(val));
}

function mapProductDoc(uid: string, id: string, data: Record<string, unknown>, fallbackBarcode = ''): ProductItem {
  const fallbackUnit = Number(data.unitPrice ?? 0);
  return {
    id,
    ownerId: String(data.ownerId ?? uid),
    barcode: String(data.barcode ?? fallbackBarcode),
    productCode: String(data.productCode ?? ''),
    name: String(data.name ?? ''),
    brand: String(data.brand ?? ''),
    category: String(data.category ?? '기타'),
    spec: String(data.spec ?? ''),
    unitPrice: fallbackUnit,
    purchasePrice: Number(data.purchasePrice ?? fallbackUnit),
    supplier: String(data.supplier ?? ''),
    salePrice: Number(data.salePrice ?? fallbackUnit),
    customer: String(data.customer ?? ''),
    currency: 'KRW',
    source: (data.source as LookupSourceType) || 'custom',
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export async function getSavedProductByBarcode(
  uid: string,
  rawQuery: string
): Promise<ProductItem | null> {
  const cleanedBarcode = sanitizeBarcode(rawQuery);
  const cleanedProductCode = sanitizeProductCode(rawQuery);
  if (!uid || (!cleanedBarcode && !cleanedProductCode)) return null;

  const candidates = getBarcodeLookupCandidates(cleanedBarcode || cleanedProductCode.replace(/\s+/g, ''));

  // 1. Direct doc lookup by barcode ID or PC_<productCode> ID
  for (const candidate of candidates) {
    const directIds = [candidate];
    if (/[a-zA-Z]/.test(candidate) && !candidate.startsWith('PC_')) {
      directIds.push(`PC_${candidate}`);
    }
    for (const docId of directIds) {
      const path = `users/${uid}/products/${docId}`;
      try {
        const snap = await getDoc(doc(db, 'users', uid, 'products', docId));
        if (!snap.exists()) continue;
        return mapProductDoc(uid, snap.id, snap.data() as Record<string, unknown>, docId.startsWith('PC_') ? '' : docId);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }
  }

  // 2. Query by linked barcode field (e.g. a Cretec PC_ doc that had a physical barcode linked later)
  const productsCol = collection(db, 'users', uid, 'products');
  for (const candidate of candidates) {
    try {
      const snap = await getDocs(
        query(productsCol, where('ownerId', '==', uid), where('barcode', '==', candidate), limit(1))
      );
      if (!snap.empty) {
        const first = snap.docs[0];
        return mapProductDoc(uid, first.id, first.data() as Record<string, unknown>);
      }
    } catch {
      // Ignore query errors and continue fallback lookup
    }
  }

  // 3. Exact productCode lookup (e.g. "C 522-0326")
  if (cleanedProductCode) {
    try {
      const snap = await getDocs(
        query(productsCol, where('ownerId', '==', uid), where('productCode', '==', cleanedProductCode), limit(1))
      );
      if (!snap.empty) {
        const first = snap.docs[0];
        return mapProductDoc(uid, first.id, first.data() as Record<string, unknown>);
      }
    } catch {
      // Ignore query errors
    }
  }

  return null;
}

export function subscribeLedgerEntries(
  uid: string,
  onData: (entries: LedgerEntry[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${uid}/ledger`;
  const q = query(
    collection(db, 'users', uid, 'ledger'),
    where('ownerId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(200)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: LedgerEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        const txType = (data.txType as TransactionType) || 'purchase';
        const fallbackUnit = Number(data.unitPrice ?? 0);
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          barcode: String(data.barcode ?? ''),
          productCode: String(data.productCode ?? ''),
          productName: String(data.productName ?? ''),
          brand: String(data.brand ?? ''),
          category: String(data.category ?? ''),
          spec: String(data.spec ?? ''),
          txType,
          unitPrice: fallbackUnit,
          purchasePrice: Number(
            data.purchasePrice ?? (txType !== 'sale' ? fallbackUnit : 0)
          ),
          supplier: String(data.supplier ?? ''),
          salePrice: Number(
            data.salePrice ?? (txType === 'sale' ? fallbackUnit : 0)
          ),
          customer: String(data.customer ?? ''),
          quantity: Number(data.quantity ?? 1),
          totalAmount: Number(data.totalAmount ?? 0),
          memo: String(data.memo ?? ''),
          occurredDate: String(data.occurredDate ?? getTodayString()),
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeSavedProducts(
  uid: string,
  onData: (products: ProductItem[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${uid}/products`;
  const q = query(
    collection(db, 'users', uid, 'products'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc'),
    limit(1000)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: ProductItem[] = snapshot.docs.map((d) =>
        mapProductDoc(uid, d.id, d.data() as Record<string, unknown>, d.id.startsWith('PC_') ? '' : d.id)
      );
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export interface UploadLedgerInput {
  barcode: string;
  productCode?: string;
  productName: string;
  brand: string;
  category: string;
  spec: string;
  txType: TransactionType;
  purchasePrice: number;
  supplier: string;
  salePrice: number;
  customer: string;
  quantity: number;
  memo: string;
  occurredDate: string;
  source: LookupSourceType;
  saveToPriceBook?: boolean;
}

export function resolveEffectiveUnitPrice(
  txType: TransactionType,
  purchasePrice: number,
  salePrice: number
): number {
  if (txType === 'sale') {
    return salePrice > 0 ? salePrice : purchasePrice;
  }
  return purchasePrice > 0 ? purchasePrice : salePrice;
}

export async function uploadLedgerEntry(uid: string, input: UploadLedgerInput): Promise<void> {
  const barcode = sanitizeBarcode(input.barcode);
  const productCode = sanitizeProductCode(input.productCode ?? '');
  const productName = input.productName.trim().slice(0, 120);
  if (!uid) throw new Error('로그인이 필요합니다.');
  if (!barcode && !productCode) throw new Error('바코드 번호 또는 상품코드를 입력해 주세요.');
  if (!productName) throw new Error('제품명을 입력해 주세요.');

  const brand = input.brand.trim().slice(0, 80);
  const category = (input.category.trim() || '기타').slice(0, 60);
  const spec = input.spec.trim().slice(0, 80);
  const purchasePrice = clampPrice(input.purchasePrice);
  const supplier = input.supplier.trim().slice(0, 80);
  const salePrice = clampPrice(input.salePrice);
  const customer = input.customer.trim().slice(0, 80);
  const unitPrice = resolveEffectiveUnitPrice(input.txType, purchasePrice, salePrice);
  const quantity = clampQuantity(input.quantity);
  const totalAmount = Math.min(100000000000, unitPrice * quantity);
  const memo = input.memo.trim().slice(0, 200);
  const occurredDate = /^\d{4}-\d{2}-\d{2}$/.test(input.occurredDate)
    ? input.occurredDate
    : getTodayString();

  const entryRef = doc(collection(db, 'users', uid, 'ledger'));
  const ledgerPath = `users/${uid}/ledger/${entryRef.id}`;

  const batch = writeBatch(db);
  batch.set(entryRef, {
    ownerId: uid,
    barcode,
    productCode,
    productName,
    brand,
    category,
    spec,
    txType: input.txType,
    unitPrice,
    purchasePrice,
    supplier,
    salePrice,
    customer,
    quantity,
    totalAmount,
    memo,
    occurredDate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (input.saveToPriceBook !== false) {
    const productDocId = resolveProductDocId(barcode, productCode);
    if (productDocId) {
      const productRef = doc(db, 'users', uid, 'products', productDocId);
      const existingSnap = await getDoc(productRef).catch(() => null);
      const repUnit = salePrice > 0 ? salePrice : purchasePrice;
      if (existingSnap?.exists()) {
        batch.update(productRef, {
          barcode,
          productCode,
          name: productName,
          brand,
          category,
          spec,
          unitPrice: repUnit,
          purchasePrice,
          supplier,
          salePrice,
          customer,
          source: input.source,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(productRef, {
          ownerId: uid,
          barcode,
          productCode,
          name: productName,
          brand,
          category,
          spec,
          unitPrice: repUnit,
          purchasePrice,
          supplier,
          salePrice,
          customer,
          currency: 'KRW',
          source: input.source,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, ledgerPath);
  }
}

export async function updateLedgerEntry(
  uid: string,
  entryId: string,
  updates: {
    barcode: string;
    productCode?: string;
    productName: string;
    brand: string;
    category: string;
    spec: string;
    txType: TransactionType;
    purchasePrice: number;
    supplier: string;
    salePrice: number;
    customer: string;
    quantity: number;
    memo: string;
    occurredDate: string;
  }
): Promise<void> {
  const path = `users/${uid}/ledger/${entryId}`;
  const barcode = sanitizeBarcode(updates.barcode);
  const productCode = sanitizeProductCode(updates.productCode ?? '');
  if (!barcode && !productCode) throw new Error('바코드 번호 또는 상품코드를 입력해 주세요.');

  const purchasePrice = clampPrice(updates.purchasePrice);
  const salePrice = clampPrice(updates.salePrice);
  const unitPrice = resolveEffectiveUnitPrice(updates.txType, purchasePrice, salePrice);
  const quantity = clampQuantity(updates.quantity);
  const totalAmount = Math.min(100000000000, unitPrice * quantity);
  const occurredDate = /^\d{4}-\d{2}-\d{2}$/.test(updates.occurredDate)
    ? updates.occurredDate
    : getTodayString();

  try {
    await updateDoc(doc(db, 'users', uid, 'ledger', entryId), {
      barcode,
      productCode,
      productName: updates.productName.trim().slice(0, 120) || '미등록 상품',
      brand: updates.brand.trim().slice(0, 80),
      category: (updates.category.trim() || '기타').slice(0, 60),
      spec: updates.spec.trim().slice(0, 80),
      txType: updates.txType,
      unitPrice,
      purchasePrice,
      supplier: updates.supplier.trim().slice(0, 80),
      salePrice,
      customer: updates.customer.trim().slice(0, 80),
      quantity,
      totalAmount,
      memo: updates.memo.trim().slice(0, 200),
      occurredDate,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLedgerEntry(uid: string, entryId: string): Promise<void> {
  const path = `users/${uid}/ledger/${entryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'ledger', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertSavedProduct(
  uid: string,
  product: {
    docId?: string;
    barcode: string;
    productCode?: string;
    name: string;
    brand: string;
    category: string;
    spec: string;
    purchasePrice: number;
    supplier: string;
    salePrice: number;
    customer: string;
    source: LookupSourceType;
  }
): Promise<void> {
  const barcode = sanitizeBarcode(product.barcode);
  const productCode = sanitizeProductCode(product.productCode ?? '');
  if (!barcode && !productCode) {
    throw new Error('바코드 번호 또는 상품코드를 입력해 주세요.');
  }

  const targetId = sanitizeBarcode(product.docId || '') || resolveProductDocId(barcode, productCode);
  if (!targetId) throw new Error('유효한 식별 코드가 필요합니다.');

  const purchasePrice = clampPrice(product.purchasePrice);
  const salePrice = clampPrice(product.salePrice);
  const repUnit = salePrice > 0 ? salePrice : purchasePrice;
  const path = `users/${uid}/products/${targetId}`;
  const ref = doc(db, 'users', uid, 'products', targetId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        barcode,
        productCode,
        name: product.name.trim().slice(0, 120) || '미등록 상품',
        brand: product.brand.trim().slice(0, 80),
        category: (product.category.trim() || '기타').slice(0, 60),
        spec: product.spec.trim().slice(0, 80),
        unitPrice: repUnit,
        purchasePrice,
        supplier: product.supplier.trim().slice(0, 80),
        salePrice,
        customer: product.customer.trim().slice(0, 80),
        source: product.source,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        barcode,
        productCode,
        name: product.name.trim().slice(0, 120) || '미등록 상품',
        brand: product.brand.trim().slice(0, 80),
        category: (product.category.trim() || '기타').slice(0, 60),
        spec: product.spec.trim().slice(0, 80),
        unitPrice: repUnit,
        purchasePrice,
        supplier: product.supplier.trim().slice(0, 80),
        salePrice,
        customer: product.customer.trim().slice(0, 80),
        currency: 'KRW',
        source: product.source,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function bulkUpsertProducts(
  uid: string,
  items: {
    barcode: string;
    productCode?: string;
    name: string;
    brand?: string;
    category?: string;
    spec?: string;
    purchasePrice: number;
    supplier?: string;
    salePrice: number;
    customer?: string;
  }[],
  existingProductIds: Set<string>
): Promise<number> {
  if (!uid) throw new Error('로그인이 필요합니다.');

  const validMap = new Map<
    string,
    {
      docId: string;
      barcode: string;
      productCode: string;
      name: string;
      brand?: string;
      category?: string;
      spec?: string;
      purchasePrice: number;
      supplier?: string;
      salePrice: number;
      customer?: string;
    }
  >();

  for (const raw of items) {
    const barcode = sanitizeBarcode(raw.barcode);
    const productCode = sanitizeProductCode(raw.productCode ?? '');
    const docId = resolveProductDocId(barcode, productCode);
    const name = raw.name.trim().slice(0, 120);
    if (!docId || !name) continue;
    validMap.set(docId, { ...raw, docId, barcode, productCode, name });
  }

  const deduped = Array.from(validMap.values());
  if (deduped.length === 0) return 0;

  const CHUNK_SIZE = 200;
  let savedCount = 0;

  for (let i = 0; i < deduped.length; i += CHUNK_SIZE) {
    const chunk = deduped.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    const path = `users/${uid}/products`;

    for (const item of chunk) {
      const ref = doc(db, 'users', uid, 'products', item.docId);
      const purchasePrice = clampPrice(item.purchasePrice);
      const salePrice = clampPrice(item.salePrice);
      const repUnit = salePrice > 0 ? salePrice : purchasePrice;
      const brand = (item.brand ?? '').trim().slice(0, 80);
      const category = ((item.category ?? '').trim() || '공구/자재').slice(0, 60);
      const spec = (item.spec ?? '').trim().slice(0, 80);
      const supplier = (item.supplier ?? '').trim().slice(0, 80);
      const customer = (item.customer ?? '').trim().slice(0, 80);

      let exists = existingProductIds.has(item.docId);
      if (!exists && existingProductIds.size >= 1000) {
        const snap = await getDoc(ref).catch(() => null);
        exists = Boolean(snap?.exists());
      }

      if (exists) {
        batch.update(ref, {
          barcode: item.barcode,
          productCode: item.productCode,
          name: item.name,
          brand,
          category,
          spec,
          unitPrice: repUnit,
          purchasePrice,
          supplier,
          salePrice,
          customer,
          source: 'custom',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ownerId: uid,
          barcode: item.barcode,
          productCode: item.productCode,
          name: item.name,
          brand,
          category,
          spec,
          unitPrice: repUnit,
          purchasePrice,
          supplier,
          salePrice,
          customer,
          currency: 'KRW',
          source: 'custom',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    try {
      await batch.commit();
      savedCount += chunk.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return savedCount;
}

export async function deleteSavedProduct(uid: string, productIdOrBarcode: string): Promise<void> {
  const clean = sanitizeBarcode(productIdOrBarcode);
  const path = `users/${uid}/products/${clean}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'products', clean));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
