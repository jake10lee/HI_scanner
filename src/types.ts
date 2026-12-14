export type TransactionType = 'purchase' | 'sale' | 'inventory';

export type LookupSourceType = 'custom' | 'openfoodfacts' | 'gemini_search' | 'manual';

export interface LookupReference {
  title: string;
  uri: string;
}

export interface ProductDraft {
  found: boolean;
  barcode: string;
  name: string;
  brand: string;
  category: string;
  spec: string;
  unitPrice: number;
  priceNote: string;
  source: LookupSourceType;
  imageUrl?: string;
  sources: LookupReference[];
}

export interface ProductItem {
  id: string;
  ownerId: string;
  barcode: string;
  name: string;
  brand: string;
  category: string;
  spec: string;
  unitPrice: number;
  currency: 'KRW';
  source: LookupSourceType;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LedgerEntry {
  id: string;
  ownerId: string;
  barcode: string;
  productName: string;
  brand: string;
  category: string;
  spec: string;
  txType: TransactionType;
  unitPrice: number;
  quantity: number;
  totalAmount: number;
  memo: string;
  occurredDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PendingDraftItem {
  localId: string;
  barcode: string;
  productName: string;
  brand: string;
  category: string;
  spec: string;
  txType: TransactionType;
  unitPrice: number;
  quantity: number;
  totalAmount: number;
  memo: string;
  occurredDate: string;
  source: LookupSourceType;
}
