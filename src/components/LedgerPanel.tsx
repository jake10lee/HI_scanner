import React, { useMemo, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  LogIn,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { LedgerEntry, TransactionType } from '../types';

interface LedgerPanelProps {
  entries: LedgerEntry[];
  isLoading: boolean;
  isAuthenticated: boolean;
  onSignIn: () => void;
  onUpdateEntry: (
    entryId: string,
    updates: {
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
    }
  ) => Promise<void>;
  onDeleteEntry: (entryId: string) => Promise<void>;
  onGoToScan?: () => void;
}

function formatKRW(amount: number): string {
  return `${Math.round(amount).toLocaleString('ko-KR')}원`;
}

function txTypeText(txType: TransactionType): string {
  if (txType === 'sale') return '매출';
  if (txType === 'inventory') return '재고';
  return '매입';
}

function txTypeColor(txType: TransactionType): string {
  if (txType === 'sale') return 'text-emerald-700';
  if (txType === 'inventory') return 'text-slate-600';
  return 'text-rose-700';
}

export const LedgerPanel: React.FC<LedgerPanelProps> = ({
  entries,
  isLoading,
  isAuthenticated,
  onSignIn,
  onUpdateEntry,
  onDeleteEntry,
  onGoToScan,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | TransactionType>('all');
  const [editingEntry, setEditingEntry] = useState<LedgerEntry | null>(null);
  const [editForm, setEditForm] = useState<{
    barcode: string;
    productCode: string;
    productName: string;
    brand: string;
    category: string;
    spec: string;
    txType: TransactionType;
    purchasePrice: string;
    supplier: string;
    salePrice: string;
    customer: string;
    quantity: number;
    memo: string;
    occurredDate: string;
  } | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qCompact = q.replace(/[\s-]+/g, '');
    return entries.filter((item) => {
      if (filterType !== 'all' && item.txType !== filterType) return false;
      if (!q) return true;
      return (
        item.productName.toLowerCase().includes(q) ||
        item.barcode.toLowerCase().includes(q) ||
        item.productCode.toLowerCase().includes(q) ||
        (qCompact.length > 0 &&
          (item.barcode.toLowerCase().replace(/[\s-]+/g, '').includes(qCompact) ||
            item.productCode.toLowerCase().replace(/[\s-]+/g, '').includes(qCompact))) ||
        item.supplier.toLowerCase().includes(q) ||
        item.customer.toLowerCase().includes(q) ||
        item.brand.toLowerCase().includes(q) ||
        item.memo.toLowerCase().includes(q)
      );
    });
  }, [entries, filterType, searchQuery]);

  const summary = useMemo(() => {
    let purchaseTotal = 0;
    let saleTotal = 0;
    let totalQty = 0;
    for (const item of filtered) {
      totalQty += item.quantity;
      if (item.txType === 'purchase') purchaseTotal += item.totalAmount;
      if (item.txType === 'sale') saleTotal += item.totalAmount;
    }
    return {
      count: filtered.length,
      totalQty,
      purchaseTotal,
      saleTotal,
      netBalance: saleTotal - purchaseTotal,
    };
  }, [filtered]);

  const handleOpenEdit = (entry: LedgerEntry) => {
    setEditingEntry(entry);
    setEditForm({
      barcode: entry.barcode,
      productCode: entry.productCode || '',
      productName: entry.productName,
      brand: entry.brand,
      category: entry.category,
      spec: entry.spec,
      txType: entry.txType,
      purchasePrice: String(entry.purchasePrice),
      supplier: entry.supplier,
      salePrice: String(entry.salePrice),
      customer: entry.customer,
      quantity: entry.quantity,
      memo: entry.memo,
      occurredDate: entry.occurredDate,
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry || !editForm) return;
    setIsSavingEdit(true);
    try {
      await onUpdateEntry(editingEntry.id, {
        barcode: editForm.barcode,
        productCode: editForm.productCode,
        productName: editForm.productName,
        brand: editForm.brand,
        category: editForm.category,
        spec: editForm.spec,
        txType: editForm.txType,
        purchasePrice: Number(editForm.purchasePrice.replace(/[^0-9]/g, '')) || 0,
        supplier: editForm.supplier,
        salePrice: Number(editForm.salePrice.replace(/[^0-9]/g, '')) || 0,
        customer: editForm.customer,
        quantity: Math.max(1, editForm.quantity),
        memo: editForm.memo,
        occurredDate: editForm.occurredDate,
      });
      setEditingEntry(null);
      setEditForm(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const headers = [
      '날짜',
      '구분',
      '바코드번호',
      '상품코드',
      '제품명',
      '브랜드',
      '규격',
      '매입가(원)',
      '매입처',
      '매출가(원)',
      '매출처',
      '적용단가(원)',
      '수량',
      '합계(원)',
      '메모',
    ];
    const escapeCell = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
    const rows = filtered.map((r) => [
      r.occurredDate,
      txTypeText(r.txType),
      r.barcode,
      r.productCode,
      r.productName,
      r.brand,
      r.spec,
      r.purchasePrice,
      r.supplier,
      r.salePrice,
      r.customer,
      r.unitPrice,
      r.quantity,
      r.totalAmount,
      r.memo,
    ]);
    const csvContent =
      '\uFEFF' + [headers.map(escapeCell).join(','), ...rows.map((row) => row.map(escapeCell).join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `스캔장부_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">조회 건수 · 수량</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {summary.count.toLocaleString('ko-KR')}건
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
            총 {summary.totalQty.toLocaleString('ko-KR')}개
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">매입 · 지출 합계</p>
          <p className="text-xl font-bold font-mono tabular-nums text-rose-700 mt-1">
            {formatKRW(summary.purchaseTotal)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">매출 · 판매 합계</p>
          <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatKRW(summary.saleTotal)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">순차액 (매출 - 매입)</p>
          <p
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              summary.netBalance >= 0 ? 'text-slate-900' : 'text-rose-700'
            }`}
          >
            {summary.netBalance > 0 ? '+' : ''}
            {formatKRW(summary.netBalance)}
          </p>
        </div>
      </div>

      {/* Main Ledger Container */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="바코드, 상품코드, 제품명, 거래처 검색"
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white"
              />
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
              {(['all', 'purchase', 'sale', 'inventory'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilterType(tab)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filterType === tab
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'all' ? '전체' : txTypeText(tab)}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV 저장</span>
            </button>
          </div>
        </div>

        {/* Content States */}
        {!isAuthenticated ? (
          <div className="p-8 text-center space-y-4">
            <p className="text-sm font-semibold text-slate-900">
              Google 로그인 후 내 장부를 실시간으로 저장하고 관리할 수 있습니다
            </p>
            <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
              스마트폰에서 찍은 바코드 번호와 매입가·매입처, 매출가·매출처가 실시간으로 동기화됩니다.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Google 계정으로 시작하기</span>
            </button>
          </div>
        ) : isLoading ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="px-4 py-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-slate-100 rounded w-1/3" />
                  <div className="h-3 bg-slate-100 rounded w-1/2" />
                </div>
                <div className="h-5 bg-slate-100 rounded w-20" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-900">
              {entries.length === 0 ? '아직 장부에 등록된 내역이 없습니다' : '검색 조건과 일치하는 내역이 없습니다'}
            </p>
            <p className="text-xs text-slate-500">
              {entries.length === 0
                ? '바코드를 스캔해 제품과 매입·매출 가격을 입력한 뒤 장부에 업로드해 보세요.'
                : '다른 검색어나 필터를 선택해 보세요.'}
            </p>
            {entries.length === 0 && onGoToScan && (
              <button
                type="button"
                onClick={onGoToScan}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium cursor-pointer"
              >
                첫 바코드 스캔하기
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile List Rows (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {filtered.map((entry) => (
                <div key={entry.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs text-slate-500 flex-wrap">
                      <span className={`font-semibold ${txTypeColor(entry.txType)}`}>
                        {txTypeText(entry.txType)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{entry.occurredDate}</span>
                      {entry.productCode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-teal-800 font-semibold">
                            코드 {entry.productCode}
                          </span>
                        </>
                      )}
                      {entry.barcode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-800 font-medium">
                            {entry.barcode}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {entry.productName}
                    </p>
                    <p className="text-xs text-slate-600 font-mono tabular-nums truncate">
                      매입 {formatKRW(entry.purchasePrice)}
                      {entry.supplier ? `(${entry.supplier})` : ''} · 매출 {formatKRW(entry.salePrice)}
                      {entry.customer ? `(${entry.customer})` : ''}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {formatKRW(entry.unitPrice)} × {entry.quantity}개
                      {entry.memo ? ` · ${entry.memo}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <span className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {formatKRW(entry.totalAmount)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(entry)}
                        aria-label="내역 수정"
                        className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteEntry(entry.id)}
                        aria-label="내역 삭제"
                        className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop High-Density Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4 whitespace-nowrap">날짜</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">구분</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">바코드 / 상품코드</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">제품명</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">매입가 / 매입처</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">매출가 / 매출처</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">수량</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">적용 합계</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {entry.occurredDate}
                      </td>
                      <td className={`py-2.5 px-3 text-xs font-semibold whitespace-nowrap ${txTypeColor(entry.txType)}`}>
                        {txTypeText(entry.txType)}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-xs whitespace-nowrap">
                        <div className="font-medium text-slate-800">
                          {entry.barcode || '바코드 미등록'}
                        </div>
                        {entry.productCode && (
                          <div className="text-[11px] text-teal-800 font-semibold">
                            코드 {entry.productCode}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 max-w-[200px]">
                        <p className="font-medium text-slate-900 truncate">{entry.productName}</p>
                        {(entry.brand || entry.spec || entry.memo) && (
                          <p className="text-xs text-slate-500 truncate">
                            {[entry.brand, entry.spec, entry.memo].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <p className="font-mono tabular-nums text-xs font-medium text-slate-800">
                          {formatKRW(entry.purchasePrice)}
                        </p>
                        <p className="text-xs text-slate-500 truncate max-w-[120px]">
                          {entry.supplier || '—'}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <p className="font-mono tabular-nums text-xs font-medium text-slate-800">
                          {formatKRW(entry.salePrice)}
                        </p>
                        <p className="text-xs text-slate-500 truncate max-w-[120px]">
                          {entry.customer || '—'}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {entry.quantity.toLocaleString('ko-KR')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatKRW(entry.totalAmount)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(entry)}
                            aria-label="내역 수정"
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteEntry(entry.id)}
                            aria-label="내역 삭제"
                            className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Edit Modal / Bottom Sheet */}
      {editingEntry && editForm && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">장부 내역 수정</h3>
              <button
                type="button"
                onClick={() => {
                  setEditingEntry(null);
                  setEditForm(null);
                }}
                aria-label="닫기"
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3">
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
                {(['purchase', 'sale', 'inventory'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setEditForm({ ...editForm, txType: t })}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                      editForm.txType === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {txTypeText(t)}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">바코드 번호</label>
                  <input
                    type="text"
                    maxLength={64}
                    value={editForm.barcode}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        barcode: e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''),
                      })
                    }
                    placeholder="미등록 시 비움"
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">상품코드</label>
                  <input
                    type="text"
                    maxLength={64}
                    value={editForm.productCode}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        productCode: e.target.value.replace(/[^a-zA-Z0-9 _-]/g, ''),
                      })
                    }
                    placeholder="예: C 522-0326"
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">제품명</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={editForm.productName}
                    onChange={(e) => setEditForm({ ...editForm, productName: e.target.value })}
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
                    value={editForm.purchasePrice}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        purchasePrice: e.target.value.replace(/[^0-9]/g, ''),
                      })
                    }
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매입처</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={editForm.supplier}
                    onChange={(e) => setEditForm({ ...editForm, supplier: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매출가 (원)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editForm.salePrice}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        salePrice: e.target.value.replace(/[^0-9]/g, ''),
                      })
                    }
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">매출처</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={editForm.customer}
                    onChange={(e) => setEditForm({ ...editForm, customer: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">수량</label>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={editForm.quantity}
                    onChange={(e) =>
                      setEditForm({ ...editForm, quantity: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">날짜</label>
                  <input
                    type="date"
                    value={editForm.occurredDate}
                    onChange={(e) => setEditForm({ ...editForm, occurredDate: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">메모</label>
                <input
                  type="text"
                  maxLength={200}
                  value={editForm.memo}
                  onChange={(e) => setEditForm({ ...editForm, memo: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingEntry(null);
                    setEditForm(null);
                  }}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-slate-700 text-sm font-medium cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingEdit ? '저장 중...' : '저장하기'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
