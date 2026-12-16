export type TransactionType = 'purchase' | 'sale' | 'inventory';

export type LookupSourceType = 'custom' | 'openfoodfacts' | 'gemini_search' | 'manual';

export interface LookupReference {
  title: string;
  uri: string;
}

export interface ProductDraft {
  found: boolean;
  barcode: string;
  productCode: string;
  name: string;
  brand: string;
  category: string;
  spec: string;
  unitPrice: number;
  purchasePrice: number;
  supplier: string;
  salePrice: number;
  customer: string;
  priceNote: string;
  source: LookupSourceType;
  imageUrl?: string;
  sources: LookupReference[];
}

export interface ProductItem {
  id: string;
  ownerId: string;
  barcode: string;
  productCode: string;
  name: string;
  brand: string;
  category: string;
  spec: string;
  unitPrice: number;
  purchasePrice: number;
  supplier: string;
  salePrice: number;
  customer: string;
  currency: 'KRW';
  source: LookupSourceType;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LedgerEntry {
  id: string;
  ownerId: string;
  barcode: string;
  productCode: string;
  productName: string;
  brand: string;
  category: string;
  spec: string;
  txType: TransactionType;
  unitPrice: number;
  purchasePrice: number;
  supplier: string;
  salePrice: number;
  customer: string;
  quantity: number;
  totalAmount: number;
  memo: string;
  occurredDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}
