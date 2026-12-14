import React, { useMemo, useState } from 'react';
import { LogIn, QrCode, Search, Trash2 } from 'lucide-react';
import type { ProductItem } from '../types';

interface PriceBookPanelProps {
  products: ProductItem[];
  isLoading: boolean;
  isAuthenticated: boolean;
  onSignIn: () => void;
  onSelectProduct: (product: ProductItem) => void;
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
  onDeleteProduct,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [products, query]);

  return (
    <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">내 단가표 (저장된 바코드 상품)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            스캔 후 업로드한 상품은 바코드와 단가가 자동 저장되어 다음 스캔 시 즉시 표시됩니다.
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="상품명 또는 바코드 검색"
            className="w-full min-h-[40px] pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-teal-600 focus:bg-white"
          />
        </div>
      </div>

      {!isAuthenticated ? (
        <div className="p-8 text-center space-y-4">
          <p className="text-sm font-semibold text-slate-900">
            로그인하면 나만의 상품 단가표를 저장할 수 있습니다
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
        <div className="p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-900">저장된 상품이 없습니다</p>
          <p className="text-xs text-slate-500">
            바코드 스캔 화면에서 제품을 장부에 업로드하면 이곳에 단가가 자동 기록됩니다.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {filtered.map((item) => (
            <div
              key={item.barcode}
              className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
            >
              <button
                type="button"
                onClick={() => onSelectProduct(item)}
                className="flex-1 min-w-0 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2 text-xs text-slate-500 mb-0.5 flex-wrap">
                  <span className="font-mono tabular-nums text-slate-700">{item.barcode}</span>
                  <span aria-hidden="true">·</span>
                  <span>{item.category || '기타'}</span>
                  {item.spec && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{item.spec}</span>
                    </>
                  )}
                </div>
                <p className="text-sm font-semibold text-slate-900 truncate">{item.name}</p>
                {item.brand && <p className="text-xs text-slate-500 truncate">{item.brand}</p>}
              </button>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-sm font-bold font-mono tabular-nums text-teal-700">
                  {formatKRW(item.unitPrice)}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectProduct(item)}
                  aria-label="이 상품 장부에 추가"
                  className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>불러오기</span>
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
          ))}
        </div>
      )}
    </section>
  );
};
