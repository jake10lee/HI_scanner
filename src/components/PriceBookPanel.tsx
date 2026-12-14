import React, { useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  LogIn,
  Plus,
  QrCode,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { LookupSourceType, ProductItem } from '../types';

interface PriceBookPanelProps {
  products: ProductItem[];
  isLoading: boolean;
  isAuthenticated: boolean;
  onSignIn: () => void;
  onSelectProduct: (product: ProductItem) => void;
  onUpsertProduct: (product: {
    barcode: string;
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
  onDeleteProduct: (barcode: string) => Promise<void>;
}

function formatKRW(amount: number): string {
  return `${Math.round(amount).toLocaleString('ko-KR')}원`;
}

export const PriceBookPanel: React.FC<PriceBookPanelProps> = ({
  products,
  isLoading,
  isAuthenticated,
  onSignIn,
  onSelectProduct,
  onUpsertProduct,
  onDeleteProduct,
}) => {
  const [query, setQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [isNewMode, setIsNewMode] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [form, setForm] = useState({
    barcode: '',
    name: '',
    brand: '',
    category: '공구/자재',
    spec: '',
    purchasePrice: '0',
    supplier: '',
    salePrice: '0',
    customer: '',
    source: 'manual' as LookupSourceType,
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.supplier.toLowerCase().includes(q) ||
        p.customer.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [products, query]);

  const openCreateModal = () => {
    setIsNewMode(true);
    setForm({
      barcode: '',
      name: '',
      brand: '',
      category: '공구/자재',
      spec: '',
      purchasePrice: '0',
      supplier: '',
      salePrice: '0',
      customer: '',
      source: 'manual',
    });
    setModalOpen(true);
  };

  const openEditModal = (item: ProductItem) => {
    setIsNewMode(false);
    setForm({
      barcode: item.barcode,
      name: item.name,
      brand: item.brand,
      category: item.category || '기타',
      spec: item.spec,
      purchasePrice: String(item.purchasePrice),
      supplier: item.supplier,
      salePrice: String(item.salePrice),
      customer: item.customer,
      source: item.source,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.barcode.trim() || !form.name.trim()) return;
    setIsSaving(true);
    try {
      await onUpsertProduct({
        barcode: form.barcode,
        name: form.name,
        brand: form.brand,
        category: form.category,
        spec: form.spec,
        purchasePrice: Number(form.purchasePrice.replace(/[^0-9]/g, '')) || 0,
        supplier: form.supplier,
        salePrice: Number(form.salePrice.replace(/[^0-9]/g, '')) || 0,
        customer: form.customer,
        source: form.source,
      });
      setModalOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            내 단가표 (바코드 · 매입/매출 기준표)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            바코드별로 매입가/매입처, 매출가/매출처를 등록해 두면 스캔 즉시 불러옵니다.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-60">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="바코드, 품명, 거래처 검색"
              className="w-full min-h-[40px] pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-teal-600 focus:bg-white"
            />
          </div>
          {isAuthenticated && (
            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>품목 등록</span>
            </button>
          )}
        </div>
      </div>

      {!isAuthenticated ? (
        <div className="p-8 text-center space-y-4">
          <p className="text-sm font-semibold text-slate-900">
            로그인하면 바코드별 매입가/매입처, 매출가/매출처 단가표를 저장할 수 있습니다
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>Google 로그인</span>
          </button>
        </div>
      ) : isLoading ? (
        <div className="p-6 text-center text-sm text-slate-500">단가표를 불러오는 중...</div>
      ) : filtered.length === 0 ? (
        <div className="p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-900">저장된 상품이 없습니다</p>
          <p className="text-xs text-slate-500">
            바코드를 스캔해 올리거나 상단 &quot;품목 등록&quot; 버튼으로 직접 등록해 보세요.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {filtered.map((item) => {
            const margin = item.salePrice > 0 && item.purchasePrice > 0
              ? item.salePrice - item.purchasePrice
              : null;
            return (
              <div
                key={item.barcode}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onSelectProduct(item)}
                  className="flex-1 min-w-0 text-left cursor-pointer space-y-1"
                >
                  <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
                    <span className="font-mono tabular-nums text-slate-800 font-semibold">
                      {item.barcode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.category || '기타'}</span>
                    {item.spec && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{item.spec}</span>
                      </>
                    )}
                    {margin !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-teal-700 font-medium">
                          마진 {margin > 0 ? '+' : ''}{formatKRW(margin)}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {item.name}
                    {item.brand ? ` (${item.brand})` : ''}
                  </p>
                  <p className="text-xs text-slate-600 font-mono tabular-nums truncate">
                    매입 {formatKRW(item.purchasePrice)}
                    {item.supplier ? ` (${item.supplier})` : ''} · 매출 {formatKRW(item.salePrice)}
                    {item.customer ? ` (${item.customer})` : ''}
                  </p>
                </button>

                <div className="flex items-center justify-end gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectProduct(item)}
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>장부에 쓰기</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    aria-label="단가 수정"
                    className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteProduct(item.barcode)}
                    aria-label="단가표에서 삭제"
                    className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-rose-50 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Upsert Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {isNewMode ? '단가표 품목 등록' : '단가표 품목 수정'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="닫기"
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    바코드 번호 <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!isNewMode}
                    maxLength={64}
                    value={form.barcode}
                    onChange={(e) =>
                      setForm({ ...form, barcode: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') })
                    }
                    placeholder="바코드 숫자/영문"
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    제품명 <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="예: 보쉬 충전드릴 GSR 120"
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매입가 (원)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={form.purchasePrice}
                    onChange={(e) =>
                      setForm({ ...form, purchasePrice: e.target.value.replace(/[^0-9]/g, '') })
                    }
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매입처</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={form.supplier}
                    onChange={(e) => setForm({ ...form, supplier: e.target.value })}
                    placeholder="예: 크레텍"
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매출가 (원)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={form.salePrice}
                    onChange={(e) =>
                      setForm({ ...form, salePrice: e.target.value.replace(/[^0-9]/g, '') })
                    }
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매출처</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={form.customer}
                    onChange={(e) => setForm({ ...form, customer: e.target.value })}
                    placeholder="예: OO현장"
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">브랜드</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={form.brand}
                    onChange={(e) => setForm({ ...form, brand: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">분류</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">규격</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={form.spec}
                    onChange={(e) => setForm({ ...form, spec: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-slate-700 text-sm font-medium cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSaving ? '저장 중...' : '저장하기'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
