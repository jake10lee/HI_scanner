import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Minus,
  Package,
  Plus,
  Search,
  Tag,
  UploadCloud,
} from 'lucide-react';
import type { LookupSourceType, ProductDraft, ProductItem, TransactionType } from '../types';
import { getTodayString, resolveEffectiveUnitPrice } from '../services/ledgerService';

export type ScanMode = 'price_check' | 'ledger_upload';

interface ProductLookupCardProps {
  scanMode: ScanMode;
  draft: ProductDraft | null;
  savedProducts?: ProductItem[];
  isLoading: boolean;
  lookupError: string | null;
  isUploading: boolean;
  isAuthenticated: boolean;
  onUpload: (payload: {
    barcode: string;
    productCode: string;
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
    source: ProductDraft['source'];
    saveToPriceBook: boolean;
  }) => Promise<void>;
  onSavePriceBookOnly: (product: {
    docId?: string;
    barcode: string;
    productCode: string;
    name: string;
    brand: string;
    category: string;
    spec: string;
    purchasePrice: number;
    supplier: string;
    salePrice: number;
    customer: string;
    source: LookupSourceType;
  }) => Promise<void>;
  onSwitchToLedgerUpload: () => void;
  onReset: () => void;
  onManualEntry: () => void;
}

const TX_OPTIONS: { value: TransactionType; label: string }[] = [
  { value: 'purchase', label: '매입 · 지출' },
  { value: 'sale', label: '매출 · 판매' },
  { value: 'inventory', label: '재고 조사' },
];

function formatKRW(amount: number): string {
  return `${Math.round(amount).toLocaleString('ko-KR')}원`;
}

export const ProductLookupCard: React.FC<ProductLookupCardProps> = ({
  scanMode,
  draft,
  savedProducts = [],
  isLoading,
  lookupError,
  isUploading,
  isAuthenticated,
  onUpload,
  onSavePriceBookOnly,
  onSwitchToLedgerUpload,
  onReset,
  onManualEntry,
}) => {
  const [barcode, setBarcode] = useState('');
  const [productCode, setProductCode] = useState('');
  const [linkedDocId, setLinkedDocId] = useState<string | undefined>(undefined);
  const [productName, setProductName] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState('');
  const [spec, setSpec] = useState('');
  const [purchasePrice, setPurchasePrice] = useState<string>('0');
  const [supplier, setSupplier] = useState('');
  const [salePrice, setSalePrice] = useState<string>('0');
  const [customer, setCustomer] = useState('');
  const [quantity, setQuantity] = useState<number>(1);
  const [txType, setTxType] = useState<TransactionType>('purchase');
  const [memo, setMemo] = useState('');
  const [occurredDate, setOccurredDate] = useState(getTodayString());
  const [saveToPriceBook, setSaveToPriceBook] = useState(true);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [priceBookSaved, setPriceBookSaved] = useState(false);
  const [isSavingPriceBook, setIsSavingPriceBook] = useState(false);
  const [editingInPriceCheck, setEditingInPriceCheck] = useState(false);
  const [copiedBarcode, setCopiedBarcode] = useState(false);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkQuery, setLinkQuery] = useState('');

  useEffect(() => {
    if (!draft) return;
    setBarcode(draft.barcode || '');
    setProductCode(draft.productCode || '');
    setLinkedDocId(undefined);
    setProductName(draft.name || '');
    setBrand(draft.brand || '');
    setCategory(draft.category || '식품/생활');
    setSpec(draft.spec || '');
    setPurchasePrice(String(draft.purchasePrice || draft.unitPrice || 0));
    setSupplier(draft.supplier || '');
    setSalePrice(String(draft.salePrice || draft.unitPrice || 0));
    setCustomer(draft.customer || '');
    setQuantity(1);
    setMemo('');
    setOccurredDate(getTodayString());
    setUploadSuccess(false);
    setPriceBookSaved(false);
    setEditingInPriceCheck(!draft.found);
    setLinkPickerOpen(false);
    setLinkQuery('');
  }, [draft]);

  const linkMatches = useMemo(() => {
    if (!linkPickerOpen || savedProducts.length === 0) return [];
    const q = linkQuery.trim().toLowerCase();
    const qCompact = q.replace(/[\s-]+/g, '');
    const pool = q
      ? savedProducts.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.productCode.toLowerCase().includes(q) ||
            p.spec.toLowerCase().includes(q) ||
            p.brand.toLowerCase().includes(q) ||
            (qCompact.length > 0 && p.productCode.toLowerCase().replace(/[\s-]+/g, '').includes(qCompact))
        )
      : savedProducts;
    return pool.slice(0, 6);
  }, [linkPickerOpen, linkQuery, savedProducts]);

  const handleApplyLinkedProduct = (item: ProductItem) => {
    setLinkedDocId(item.id);
    setProductCode(item.productCode || '');
    setProductName(item.name);
    setBrand(item.brand);
    setCategory(item.category || '공구/자재');
    setSpec(item.spec);
    setPurchasePrice(String(item.purchasePrice || item.unitPrice || 0));
    setSupplier(item.supplier || '');
    setSalePrice(String(item.salePrice || item.unitPrice || 0));
    setCustomer(item.customer || '');
    setLinkPickerOpen(false);
    setLinkQuery('');
  };

  if (isLoading) {
    return (
      <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col items-center justify-center min-h-[260px] text-center">
        <Loader2 className="w-7 h-7 text-teal-700 animate-spin mb-3" />
        <p className="text-sm font-semibold text-slate-900">제품 정보와 가격을 조회하고 있습니다</p>
        <p className="text-xs text-slate-500 mt-1">내 단가표 · 무료 상품 DB 순서대로 확인 중입니다</p>
      </section>
    );
  }

  if (lookupError) {
    return (
      <section className="bg-white border border-rose-200 rounded-2xl p-5 space-y-3">
        <p className="text-sm font-semibold text-rose-700">조회 중 문제가 발생했습니다</p>
        <p className="text-xs text-slate-600 leading-relaxed">{lookupError}</p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={onManualEntry}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium transition-colors cursor-pointer"
          >
            제품명·가격 직접 입력하기
          </button>
          <button
            type="button"
            onClick={onReset}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-medium transition-colors cursor-pointer"
          >
            다시 스캔하기
          </button>
        </div>
      </section>
    );
  }

  if (!draft) {
    return (
      <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col items-center justify-center min-h-[240px] text-center">
        <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mb-3">
          <Package className="w-6 h-6" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">
          {scanMode === 'price_check'
            ? '조회한 제품 가격이 여기에 표시됩니다'
            : '장부에 올릴 스캔 상품이 여기에 표시됩니다'}
        </h3>
        <p className="text-xs text-slate-500 mt-1.5 max-w-sm leading-relaxed">
          {scanMode === 'price_check'
            ? '단순 가격 조회 모드에서는 바코드를 찍어도 장부에 자동 기록되지 않으며, 기준단가와 표준가격만 빠르게 확인합니다.'
            : '바코드를 찍으면 제품명·기준단가·표준가격이 채워지며 수량과 거래 구분을 확인해 장부에 업로드합니다.'}
        </p>
        {scanMode === 'ledger_upload' && (
          <button
            type="button"
            onClick={onManualEntry}
            className="mt-4 min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors cursor-pointer"
          >
            직접 입력으로 장부 등록
          </button>
        )}
      </section>
    );
  }

  const parsedPurchase = Math.max(0, Number(purchasePrice.replace(/[^0-9]/g, '')) || 0);
  const parsedSale = Math.max(0, Number(salePrice.replace(/[^0-9]/g, '')) || 0);
  const activeUnitPrice = resolveEffectiveUnitPrice(txType, parsedPurchase, parsedSale);
  const totalAmount = activeUnitPrice * quantity;
  const unitMargin = parsedSale > 0 && parsedPurchase > 0 ? parsedSale - parsedPurchase : null;
  const marginRate =
    unitMargin !== null && parsedSale > 0
      ? Math.round((unitMargin / parsedSale) * 100)
      : null;

  const sourceLabel =
    draft.source === 'custom'
      ? '내 단가표 불러옴'
      : draft.source === 'openfoodfacts'
        ? '상품 DB 조회'
        : draft.source === 'gemini_search'
          ? '웹 가격 검색'
          : '직접 입력';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productName.trim() || (!barcode.trim() && !productCode.trim())) return;
    await onUpload({
      barcode: barcode.trim(),
      productCode: productCode.trim(),
      productName: productName.trim(),
      brand: brand.trim(),
      category: category.trim() || '기타',
      spec: spec.trim(),
      txType,
      purchasePrice: parsedPurchase,
      supplier: supplier.trim(),
      salePrice: parsedSale,
      customer: customer.trim(),
      quantity,
      memo: memo.trim(),
      occurredDate,
      source: draft.source,
      saveToPriceBook,
    });
    setUploadSuccess(true);
    setTimeout(() => setUploadSuccess(false), 2400);
  };

  const handleSaveToPriceBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!barcode.trim() && !productCode.trim()) || !productName.trim()) return;
    setIsSavingPriceBook(true);
    try {
      await onSavePriceBookOnly({
        docId: linkedDocId,
        barcode: barcode.trim(),
        productCode: productCode.trim(),
        name: productName.trim(),
        brand: brand.trim(),
        category: category.trim() || '기타',
        spec: spec.trim(),
        purchasePrice: parsedPurchase,
        supplier: supplier.trim(),
        salePrice: parsedSale,
        customer: customer.trim(),
        source: draft.source === 'custom' ? 'custom' : 'manual',
      });
      setPriceBookSaved(true);
      setEditingInPriceCheck(false);
      setTimeout(() => setPriceBookSaved(false), 2400);
    } finally {
      setIsSavingPriceBook(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {/* Product Header Summary */}
      <div className="p-5 border-b border-slate-100 flex items-start gap-4">
        {draft.imageUrl ? (
          <img
            src={draft.imageUrl}
            alt={productName || '제품 이미지'}
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0 bg-slate-50"
          />
        ) : (
          <div className="w-16 h-16 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 shrink-0">
            <Package className="w-7 h-7" />
          </div>
        )}

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-1 flex-wrap">
            {productCode && (
              <>
                <span className="font-mono tabular-nums text-teal-800 font-semibold">
                  상품코드 {productCode}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="font-mono tabular-nums text-slate-800 font-semibold">
              {barcode ? `바코드 ${barcode}` : '바코드 미등록'}
            </span>
            {(barcode || productCode) && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(barcode || productCode);
                  setCopiedBarcode(true);
                  setTimeout(() => setCopiedBarcode(false), 1800);
                }}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                title="코드 복사"
              >
                <Copy className="w-3 h-3" />
                <span>{copiedBarcode ? '복사됨' : '복사'}</span>
              </button>
            )}
            <span aria-hidden="true">·</span>
            <span>{sourceLabel}</span>
            <span aria-hidden="true">·</span>
            <a
              href="https://ctx.cretec.kr/CtxApp/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-teal-700 hover:underline"
            >
              <span>크레텍 확인</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            {!draft.found && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 font-medium">미등록 상품</span>
              </>
            )}
          </div>
          <h3 className="text-lg font-bold text-slate-900 leading-snug truncate">
            {productName || '미등록 상품 (제품명을 입력하세요)'}
          </h3>
          <div className="flex items-center gap-2 text-xs text-slate-500 mt-1 flex-wrap">
            <span>{brand || '브랜드 미상'}</span>
            <span aria-hidden="true">·</span>
            <span>{category || '기타'}</span>
            {spec && (
              <>
                <span aria-hidden="true">·</span>
                <span>{spec}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* MODE 1: 단순 가격 조회 전용 뷰 */}
      {scanMode === 'price_check' ? (
        <div className="p-5 space-y-4">
          {/* Large Price Readout */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-4 rounded-xl bg-teal-50/70 border border-teal-200/80">
              <p className="text-xs font-medium text-teal-800">표준가격 / 매출가</p>
              <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-teal-800 mt-1">
                {parsedSale > 0 ? formatKRW(parsedSale) : '미등록'}
              </p>
              <p className="text-xs text-teal-700 mt-1 truncate">
                매출처: {customer || '일반소매 / 미지정'}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs font-medium text-slate-600">기준단가 / 매입가</p>
              <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {parsedPurchase > 0 ? formatKRW(parsedPurchase) : '미등록'}
              </p>
              <p className="text-xs text-slate-500 mt-1 truncate">
                매입처: {supplier || '미지정'}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-600 px-1 flex-wrap gap-2">
            <span>{draft.priceNote}</span>
            {unitMargin !== null && (
              <span className="font-mono tabular-nums font-semibold text-slate-800">
                예상 마진 {unitMargin > 0 ? '+' : ''}
                {formatKRW(unitMargin)}
                {marginRate !== null ? ` (${marginRate}%)` : ''}
              </span>
            )}
          </div>

          {/* Optional inline edit/save to PriceBook in price_check mode */}
          {editingInPriceCheck && (
            <form
              onSubmit={handleSaveToPriceBook}
              className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
            >
              {savedProducts.length > 0 && !draft.found && (
                <div className="space-y-2 pb-2 border-b border-slate-200">
                  <button
                    type="button"
                    onClick={() => setLinkPickerOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800 hover:underline cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>{linkPickerOpen ? '단가표 연결 닫기' : '내 단가표(상품코드) 품목 불러와 바코드 연결'}</span>
                  </button>
                  {linkPickerOpen && (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={linkQuery}
                          onChange={(e) => setLinkQuery(e.target.value)}
                          placeholder="상품코드(예: C522-0326) 또는 품명 검색"
                          className="w-full min-h-[38px] pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs"
                        />
                      </div>
                      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-44 overflow-y-auto">
                        {linkMatches.length === 0 ? (
                          <p className="p-2.5 text-xs text-slate-500">일치하는 단가표 품목이 없습니다.</p>
                        ) : (
                          linkMatches.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handleApplyLinkedProduct(item)}
                              className="w-full px-3 py-2 text-left hover:bg-teal-50/60 flex items-center justify-between gap-2 text-xs cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 truncate">{item.name}</div>
                                <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                                  {item.productCode ? `상품코드 ${item.productCode}` : item.barcode}
                                  {item.spec ? ` · ${item.spec}` : ''}
                                </div>
                              </div>
                              <span className="font-mono tabular-nums text-teal-800 shrink-0">
                                매입 {formatKRW(item.purchasePrice)}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">바코드 번호</label>
                  <input
                    type="text"
                    maxLength={64}
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                    placeholder="미등록 시 비움"
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">상품코드</label>
                  <input
                    type="text"
                    maxLength={64}
                    value={productCode}
                    onChange={(e) => setProductCode(e.target.value.replace(/[^a-zA-Z0-9 _-]/g, ''))}
                    placeholder="예: C 522-0326"
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">제품명</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={productName}
                    onChange={(e) => setProductName(e.target.value)}
                    placeholder="제품명 입력"
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">기준단가 / 매입가 (원)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매입처</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={supplier}
                    onChange={(e) => setSupplier(e.target.value)}
                    placeholder="예: 크레텍"
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">표준가격 / 매출가 (원)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={salePrice}
                    onChange={(e) => setSalePrice(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매출처</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={customer}
                    onChange={(e) => setCustomer(e.target.value)}
                    placeholder="예: 일반소매"
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-sm"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingInPriceCheck(false)}
                  className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 cursor-pointer"
                >
                  닫기
                </button>
                <button
                  type="submit"
                  disabled={isSavingPriceBook || !productName.trim()}
                  className="min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>
                    {isSavingPriceBook
                      ? '저장 중...'
                      : isAuthenticated
                        ? '내 단가표에 저장'
                        : '로그인 후 단가표 저장'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* Actions for Price Check */}
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => setEditingInPriceCheck((v) => !v)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Tag className="w-3.5 h-3.5" />
              <span>{priceBookSaved ? '단가표 저장됨' : editingInPriceCheck ? '편집 접기' : '가격 수정·단가표 저장'}</span>
            </button>

            <button
              type="button"
              onClick={onSwitchToLedgerUpload}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <span>이 상품 장부에 업로드하기</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        /* MODE 2: 장부 업로드용 뷰 */
        <>
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-4 flex-wrap">
            <div>
              <p className="text-xs text-slate-500">
                {txType === 'sale' ? '매출 적용 단가' : txType === 'inventory' ? '재고 평가 단가' : '매입 적용 단가'}
              </p>
              <p className="text-xs text-slate-600 mt-0.5">
                {unitMargin !== null
                  ? `예상 개당 마진: ${unitMargin > 0 ? '+' : ''}${formatKRW(unitMargin)}`
                  : draft.priceNote}
              </p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold font-mono tabular-nums text-teal-700">
                {formatKRW(activeUnitPrice)}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {/* Transaction Type Segmented Control */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
              {TX_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTxType(opt.value)}
                  className={`min-h-[40px] px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    txType === opt.value
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  바코드 번호 (실물 스캔용)
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                  placeholder="예: 8801043014809 (미등록 시 비움)"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  상품코드 (거래처/양식 코드)
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={productCode}
                  onChange={(e) => setProductCode(e.target.value.replace(/[^a-zA-Z0-9 _-]/g, ''))}
                  placeholder="예: C 522-0326"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  제품명 <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="예: 농심 신라면 120g"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>

              {/* Purchase Price & Supplier / Sale Price & Customer */}
              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    기준단가 / 매입가 (원)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="0"
                    className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    매입처
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={supplier}
                    onChange={(e) => setSupplier(e.target.value)}
                    placeholder="예: 크레텍, OO유통"
                    className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    표준가격 / 매출가 (원)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={salePrice}
                    onChange={(e) => setSalePrice(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="0"
                    className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    매출처
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={customer}
                    onChange={(e) => setCustomer(e.target.value)}
                    placeholder="예: OO건설, 매장소매"
                    className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">수량</label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="수량 감소"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full min-h-[44px] px-2 py-2 text-center bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums font-semibold text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                  <button
                    type="button"
                    aria-label="수량 증가"
                    onClick={() => setQuantity((q) => Math.min(100000, q + 1))}
                    className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">날짜</label>
                <input
                  type="date"
                  value={occurredDate}
                  onChange={(e) => setOccurredDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">브랜드 · 규격</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    maxLength={80}
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="브랜드"
                    className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                  <input
                    type="text"
                    maxLength={80}
                    value={spec}
                    onChange={(e) => setSpec(e.target.value)}
                    placeholder="용량/규격"
                    className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">메모</label>
                <input
                  type="text"
                  maxLength={200}
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  placeholder="결제 수단, 현장명 등 (선택)"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 cursor-pointer py-1">
              <input
                type="checkbox"
                checked={saveToPriceBook}
                onChange={(e) => setSaveToPriceBook(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span className="text-xs text-slate-600">
                이 바코드의 매입가/매입처, 매출가/매출처를 내 단가표에 함께 저장
              </span>
            </label>

            {/* Total & Upload CTA */}
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500">장부 반영 합계</p>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
                  {formatKRW(totalAmount)}
                </p>
              </div>

              <button
                type="submit"
                disabled={isUploading || !productName.trim() || (!barcode.trim() && !productCode.trim())}
                className="min-h-[48px] px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.98] disabled:opacity-50 text-white text-sm font-semibold transition-all flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>업로드 중...</span>
                  </>
                ) : uploadSuccess ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>장부 업로드 완료</span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="w-4 h-4" />
                    <span>{isAuthenticated ? '장부에 업로드' : '로그인 후 장부에 업로드'}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </>
      )}

      {draft.sources.length > 0 && (
        <div className="px-5 pb-4 pt-2 border-t border-slate-100">
          <p className="text-xs text-slate-500 mb-1.5">가격·제품 참고 출처</p>
          <div className="flex flex-wrap gap-3">
            {draft.sources.map((src, idx) => (
              <a
                key={`${src.uri}-${idx}`}
                href={src.uri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-teal-700 hover:underline max-w-[220px] truncate"
              >
                <span className="truncate">{src.title}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
