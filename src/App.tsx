import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  AlertTriangle,
  BookOpen,
  LogIn,
  LogOut,
  QrCode,
  RotateCcw,
  Search,
  Tag,
  UploadCloud,
  X,
} from 'lucide-react';
import { auth, googleProvider } from './firebase';
import { BarcodeScanner, type QuickSampleItem } from './components/BarcodeScanner';
import { BarcodeScannerScreen } from './components/BarcodeScannerScreen';
import { ProductLookupCard, type ScanMode } from './components/ProductLookupCard';
import { LedgerPanel } from './components/LedgerPanel';
import { PriceBookPanel } from './components/PriceBookPanel';
import { analyzeProductPhoto, lookupProductByBarcode } from './services/barcodeService';
import {
  nextUserGeminiKeyOnAuthChange,
  redactUserKey,
  verifyAiBackendCapabilities,
  type AiBackendVerification,
} from './services/aiBackendClient';
import {
  bulkUpsertProducts,
  deleteLedgerEntry,
  deleteSavedProduct,
  subscribeLedgerEntries,
  subscribeSavedProducts,
  updateLedgerEntry,
  uploadLedgerEntry,
  upsertSavedProduct,
  type UploadLedgerInput,
} from './services/ledgerService';
import type {
  LedgerEntry,
  LookupSourceType,
  ProductDraft,
  ProductItem,
  TransactionType,
} from './types';

type ActiveTab = 'scan' | 'ledger' | 'pricebook';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('scan');
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [productsLoading, setProductsLoading] = useState(false);

  const [scanMode, setScanMode] = useState<ScanMode>('price_check');
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [scanErrorPopup, setScanErrorPopup] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [priceCheckHistory, setPriceCheckHistory] = useState<ProductDraft[]>([]);
  const [lastScannedBarcode, setLastScannedBarcode] = useState('');
  const [userGeminiKey, setUserGeminiKey] = useState('');
  const [aiVerification, setAiVerification] = useState<AiBackendVerification>({
    status: 'checking',
    baseUrl: null,
    capabilities: null,
    message: 'AI 백엔드 서버 상태를 확인하고 있습니다...',
  });
  const [useAiLookup, setUseAiLookup] = useState(false);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  const pendingUploadRef = useRef<UploadLedgerInput | null>(null);
  const prevUidRef = useRef<string | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToastMessage({ text: redactUserKey(text), tone });
    window.setTimeout(() => {
      setToastMessage((prev) => (prev?.text === redactUserKey(text) ? null : prev));
    }, 3200);
  }, []);

  useEffect(() => {
    let active = true;
    void verifyAiBackendCapabilities().then((result) => {
      if (active) {
        setAiVerification(result);
        if (result.status !== 'verified') {
          setUseAiLookup(false);
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const uid = user?.uid ?? null;

  // 로그아웃 또는 Google 계정 전환 시 메모리 내 Gemini 키 및 AI 옵션 즉시 초기화
  useEffect(() => {
    const prevUid = prevUidRef.current;
    if (!uid || prevUid !== uid) {
      setUserGeminiKey((curr) => nextUserGeminiKeyOnAuthChange(curr, prevUid, uid));
      if (!uid || (prevUid && prevUid !== uid)) {
        setUseAiLookup(false);
      }
    }
    prevUidRef.current = uid;
  }, [uid]);

  useEffect(() => {
    if (!authReady || !uid) {
      setEntries([]);
      setProducts([]);
      setLedgerLoading(false);
      setProductsLoading(false);
      return;
    }

    setLedgerLoading(true);
    setProductsLoading(true);

    const unsubLedger = subscribeLedgerEntries(
      uid,
      (list) => {
        setEntries(list);
        setLedgerLoading(false);
      },
      (err) => {
        setLedgerLoading(false);
        showToast(err.message || '장부 데이터를 불러오지 못했습니다.', 'err');
      }
    );

    const unsubProducts = subscribeSavedProducts(
      uid,
      (list) => {
        setProducts(list);
        setProductsLoading(false);
      },
      (err) => {
        setProductsLoading(false);
        showToast(err.message || '단가표를 불러오지 못했습니다.', 'err');
      }
    );

    return () => {
      unsubLedger();
      unsubProducts();
    };
  }, [authReady, uid, showToast]);

  // Complete queued upload automatically after sign-in
  useEffect(() => {
    if (!uid || !pendingUploadRef.current) return;
    const queued = pendingUploadRef.current;
    pendingUploadRef.current = null;

    setIsUploading(true);
    void uploadLedgerEntry(uid, queued)
      .then(() => {
        showToast(`"${queued.productName}" 장부에 업로드 완료`);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : '업로드에 실패했습니다.', 'err');
      })
      .finally(() => {
        setIsUploading(false);
      });
  }, [uid, showToast]);

  const handleSignIn = async (): Promise<string | null> => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return cred.user.uid;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '로그인에 실패했습니다.';
      if (!msg.includes('popup-closed-by-user')) {
        showToast(msg, 'err');
      }
      return null;
    }
  };

  const handleSignOut = async () => {
    setUserGeminiKey('');
    setUseAiLookup(false);
    try {
      await signOut(auth);
      showToast('로그아웃되었습니다. 입력된 API 키는 메모리에서 삭제되었습니다.');
    } catch {
      showToast('로그아웃 중 오류가 발생했습니다.', 'err');
    }
  };

  const recordPriceCheckHistory = useCallback(
    (item: ProductDraft) => {
      if (scanMode !== 'price_check') return;
      const itemKey = item.barcode || item.productCode;
      setPriceCheckHistory((prev) =>
        [item, ...prev.filter((h) => (h.barcode || h.productCode) !== itemKey)].slice(0, 8)
      );
    },
    [scanMode]
  );

  const handleBarcodeDetected = useCallback(
    async (barcode: string) => {
      setManualCode(barcode);
      setLastScannedBarcode(barcode);
      setIsLookingUp(true);
      setLookupError(null);
      try {
        const shouldUseAi = useAiLookup && aiVerification.status === 'verified';
        const idToken = shouldUseAi && user ? await user.getIdToken() : null;
        const result = await lookupProductByBarcode(barcode, uid, {
          useAi: shouldUseAi,
          aiVerification,
          idToken,
          userGeminiKey,
        });
        setDraft(result);
        recordPriceCheckHistory(result);
      } catch (err) {
        const msg = redactUserKey(
          err instanceof Error ? err.message : '제품 조회에 실패했습니다.',
          userGeminiKey
        );
        setLookupError(msg);
        setScanErrorPopup(msg);
      } finally {
        setIsLookingUp(false);
      }
    },
    [uid, user, useAiLookup, aiVerification, userGeminiKey, recordPriceCheckHistory]
  );

  const handleOpenScanner = useCallback(() => {
    setScanErrorPopup(null);
    setLookupError(null);
    setIsScannerOpen(true);
  }, []);

  const handleScanError = useCallback(
    (message: string) => {
      setIsScannerOpen(false);
      setScanErrorPopup(redactUserKey(message, userGeminiKey));
    },
    [userGeminiKey]
  );

  const handleQuickSample = useCallback(
    (sample: QuickSampleItem) => {
      setLastScannedBarcode(sample.barcode);
      setLookupError(null);
      const saved = products.find((p) => p.barcode === sample.barcode);
      if (saved) {
        const nextDraft: ProductDraft = {
          found: true,
          barcode: saved.barcode,
          productCode: saved.productCode,
          name: saved.name,
          brand: saved.brand,
          category: saved.category,
          spec: saved.spec,
          unitPrice: saved.unitPrice,
          purchasePrice: saved.purchasePrice,
          supplier: saved.supplier,
          salePrice: saved.salePrice,
          customer: saved.customer,
          priceNote: '내 단가표에서 불러옴 (API 미소모)',
          source: 'custom',
          sources: [],
        };
        setDraft(nextDraft);
        recordPriceCheckHistory(nextDraft);
        return;
      }
      const nextDraft: ProductDraft = {
        found: true,
        barcode: sample.barcode,
        productCode: '',
        name: sample.name,
        brand: sample.brand,
        category: sample.category,
        spec: sample.spec,
        unitPrice: sample.salePrice,
        purchasePrice: sample.purchasePrice,
        supplier: sample.supplier,
        salePrice: sample.salePrice,
        customer: sample.customer,
        priceNote: '테스트 샘플 데이터 (API 미소모)',
        source: 'manual',
        sources: [],
      };
      setDraft(nextDraft);
      recordPriceCheckHistory(nextDraft);
    },
    [products, recordPriceCheckHistory]
  );

  const handleImageAnalyze = useCallback(
    async (base64: string, mimeType: string) => {
      setIsLookingUp(true);
      setLookupError(null);
      try {
        const idToken = user ? await user.getIdToken() : null;
        const result = await analyzeProductPhoto(base64, mimeType, {
          aiVerification,
          idToken,
          userGeminiKey,
        });
        if (result.barcode) {
          setManualCode(result.barcode);
          setLastScannedBarcode(result.barcode);
        }
        setDraft(result);
        recordPriceCheckHistory(result);
      } catch (err) {
        const msg = redactUserKey(
          err instanceof Error ? err.message : '사진 인식에 실패했습니다.',
          userGeminiKey
        );
        setLookupError(msg);
        setScanErrorPopup(msg);
      } finally {
        setIsLookingUp(false);
      }
    },
    [user, aiVerification, userGeminiKey, recordPriceCheckHistory]
  );

  const handleUploadToLedger = async (payload: UploadLedgerInput) => {
    if (!uid) {
      pendingUploadRef.current = payload;
      await handleSignIn();
      return;
    }

    setIsUploading(true);
    try {
      await uploadLedgerEntry(uid, payload);
      showToast(`"${payload.productName}" (${payload.barcode || payload.productCode}) 장부에 업로드되었습니다.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '장부 업로드에 실패했습니다.', 'err');
    } finally {
      setIsUploading(false);
    }
  };

  const handleUpdateEntry = async (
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
  ) => {
    if (!uid) return;
    await updateLedgerEntry(uid, entryId, updates);
    showToast('장부 내역이 수정되었습니다.');
  };

  const handleDeleteEntry = async (entryId: string) => {
    if (!uid) return;
    await deleteLedgerEntry(uid, entryId);
    showToast('장부에서 삭제되었습니다.');
  };

  const handleUpsertProduct = async (product: {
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
  }) => {
    if (!uid) return;
    await upsertSavedProduct(uid, product);
    showToast(`"${product.name}" 단가표에 저장되었습니다.`);
  };

  const handleSavePriceBookOnly = async (product: {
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
  }) => {
    const activeUid = uid ?? (await handleSignIn());
    if (!activeUid) return;
    await upsertSavedProduct(activeUid, product);
    const updatedDraft: ProductDraft = {
      found: true,
      barcode: product.barcode,
      productCode: product.productCode,
      name: product.name,
      brand: product.brand,
      category: product.category,
      spec: product.spec,
      unitPrice: product.salePrice || product.purchasePrice,
      purchasePrice: product.purchasePrice,
      supplier: product.supplier,
      salePrice: product.salePrice,
      customer: product.customer,
      priceNote: '내 단가표에 저장된 매입·매출 기준 가격',
      source: 'custom',
      sources: draft?.sources ?? [],
      imageUrl: draft?.imageUrl,
    };
    const updatedKey = updatedDraft.barcode || updatedDraft.productCode;
    setDraft(updatedDraft);
    setPriceCheckHistory((prev) =>
      [updatedDraft, ...prev.filter((h) => (h.barcode || h.productCode) !== updatedKey)].slice(0, 8)
    );
    showToast(`"${product.name}" 단가표에 저장되었습니다.`);
  };

  const handleBulkImportProducts = async (
    rows: {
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
    }[]
  ) => {
    if (!uid) return 0;
    const existingSet = new Set(products.map((p) => p.id));
    const count = await bulkUpsertProducts(uid, rows, existingSet);
    showToast(`${count}건의 단가표가 일괄 등록되었습니다.`);
    return count;
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!uid) return;
    await deleteSavedProduct(uid, productId);
    showToast('단가표에서 삭제되었습니다.');
  };

  const handleSelectSavedProduct = (product: ProductItem) => {
    setDraft({
      found: true,
      barcode: product.barcode,
      productCode: product.productCode,
      name: product.name,
      brand: product.brand,
      category: product.category,
      spec: product.spec,
      unitPrice: product.unitPrice,
      purchasePrice: product.purchasePrice,
      supplier: product.supplier,
      salePrice: product.salePrice,
      customer: product.customer,
      priceNote: '내 단가표에서 불러온 매입·매출 기준 가격',
      source: 'custom',
      sources: [],
    });
    setLookupError(null);
    setActiveTab('scan');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-20 lg:pb-10">
      {/* Top Bar (3-zone contract; static on mobile to respect sticky cap, sticky on desktop) */}
      <header className="bg-white border-b border-slate-200 lg:sticky lg:top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('scan');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            스캔장부
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('scan')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'scan'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              바코드 스캔
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'ledger'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              장부 내역
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pricebook')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'pricebook'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              내 단가표
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {!authReady ? (
              <span className="text-xs text-slate-400 whitespace-nowrap">확인 중</span>
            ) : user ? (
              <div className="flex items-center gap-2.5">
                <span className="hidden sm:inline text-xs text-slate-600 max-w-[140px] truncate">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>로그아웃</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Google 로그인</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6">
        {activeTab === 'scan' && (
          <div className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                  {scanMode === 'price_check' ? '단순 가격 조회 스캔' : '장부 업로드용 스캔'}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-1">
                  {scanMode === 'price_check'
                    ? '장부에 기록하지 않고 바코드별 기준단가(매입)와 표준가격(매출)만 빠르게 확인합니다.'
                    : '카메라로 바코드를 찍거나 번호를 입력하면 바코드 번호와 매입가/매입처, 매출가/매출처를 장부에 기록합니다.'}
                </p>
              </div>

              <div className="flex flex-col sm:items-end gap-2 shrink-0">
                <div
                  role="tablist"
                  aria-label="스캔 용도 선택"
                  className="grid grid-cols-2 sm:inline-grid p-1 bg-slate-200/80 rounded-xl gap-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scanMode === 'price_check'}
                    onClick={() => setScanMode('price_check')}
                    className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      scanMode === 'price_check'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>단순 가격 조회</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scanMode === 'ledger_upload'}
                    onClick={() => setScanMode('ledger_upload')}
                    className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      scanMode === 'ledger_upload'
                        ? 'bg-white text-teal-800 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>장부 업로드용</span>
                  </button>
                </div>

                {uid && (
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    장부 {entries.length.toLocaleString('ko-KR')}건 · 단가표 {products.length.toLocaleString('ko-KR')}개
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-5">
                <BarcodeScanner
                  scanMode={scanMode}
                  manualCode={manualCode}
                  onChangeManualCode={setManualCode}
                  manualInputRef={manualInputRef}
                  onOpenScanner={handleOpenScanner}
                  onBarcodeDetected={(code) => void handleBarcodeDetected(code)}
                  onScanError={handleScanError}
                  onQuickSample={handleQuickSample}
                  onImageAnalyze={(b64, mime) => void handleImageAnalyze(b64, mime)}
                  useAiLookup={useAiLookup}
                  onToggleAiLookup={setUseAiLookup}
                  isLookingUp={isLookingUp}
                  isAuthenticated={Boolean(uid)}
                  userGeminiKey={userGeminiKey}
                  onChangeUserGeminiKey={setUserGeminiKey}
                  onClearUserGeminiKey={() => {
                    setUserGeminiKey('');
                    setUseAiLookup(false);
                  }}
                  aiVerification={aiVerification}
                />
              </div>

              <div className="lg:col-span-7 space-y-5">
                <ProductLookupCard
                  scanMode={scanMode}
                  draft={draft}
                  savedProducts={products}
                  isLoading={isLookingUp}
                  lookupError={lookupError}
                  isUploading={isUploading}
                  isAuthenticated={Boolean(uid)}
                  onUpload={handleUploadToLedger}
                  onSavePriceBookOnly={handleSavePriceBookOnly}
                  onSwitchToLedgerUpload={() => setScanMode('ledger_upload')}
                  onReset={() => {
                    setDraft(null);
                    setLookupError(null);
                  }}
                  onManualEntry={() => {
                    setLookupError(null);
                    setDraft({
                      found: false,
                      barcode: lastScannedBarcode || `ITEM_${Date.now()}`,
                      productCode: '',
                      name: '',
                      brand: '',
                      category: '공구/자재',
                      spec: '',
                      unitPrice: 0,
                      purchasePrice: 0,
                      supplier: '',
                      salePrice: 0,
                      customer: '',
                      priceNote: '직접 입력 모드',
                      source: 'manual',
                      sources: [],
                    });
                  }}
                />

                {/* Session Price Check History (when in price_check mode) */}
                {scanMode === 'price_check' && priceCheckHistory.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-slate-700">
                        최근 가격 조회 내역 (장부 미등록)
                      </h2>
                      <button
                        type="button"
                        onClick={() => setPriceCheckHistory([])}
                        className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        내역 비우기
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {priceCheckHistory.map((item) => (
                        <button
                          key={item.barcode || item.productCode}
                          type="button"
                          onClick={() => {
                            setDraft(item);
                            setLookupError(null);
                          }}
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 truncate">
                              {item.name || '미등록 상품'}
                            </p>
                            <p className="text-xs text-slate-500 font-mono tabular-nums truncate">
                              {[item.productCode && `코드 ${item.productCode}`, item.barcode && `바코드 ${item.barcode}`]
                                .filter(Boolean)
                                .join(' · ')}{' '}
                              · 매입 {item.purchasePrice.toLocaleString('ko-KR')}원
                              {item.supplier ? ` (${item.supplier})` : ''}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-xs text-slate-400">표준가격</p>
                            <p className="text-sm font-bold font-mono tabular-nums text-teal-700">
                              {item.salePrice > 0
                                ? `${item.salePrice.toLocaleString('ko-KR')}원`
                                : '미등록'}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Recent Ledger Preview (when in ledger_upload mode) */}
                {scanMode === 'ledger_upload' && uid && entries.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-slate-700">최근 장부 업로드 내역</h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab('ledger')}
                        className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                      >
                        전체 장부 보기
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {entries.slice(0, 4).map((entry) => (
                        <div key={entry.id} className="px-4 py-3 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 truncate">
                              {entry.productName}
                            </p>
                            <p className="text-xs text-slate-500 font-mono tabular-nums truncate">
                              {[entry.productCode && `코드 ${entry.productCode}`, entry.barcode]
                                .filter(Boolean)
                                .join(' · ')}{' '}
                              · {entry.occurredDate} · {entry.quantity}개
                              {entry.supplier ? ` · 매입:${entry.supplier}` : ''}
                              {entry.customer ? ` · 매출:${entry.customer}` : ''}
                            </p>
                          </div>
                          <span className="text-sm font-bold font-mono tabular-nums text-slate-900 shrink-0">
                            {entry.totalAmount.toLocaleString('ko-KR')}원
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'ledger' && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">장부 내역</h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                바코드 번호와 매입가/매입처, 매출가/매출처 기록을 확인하고 CSV로 내보낼 수 있습니다.
              </p>
            </div>
            <LedgerPanel
              entries={entries}
              isLoading={ledgerLoading}
              isAuthenticated={Boolean(uid)}
              onSignIn={() => void handleSignIn()}
              onUpdateEntry={handleUpdateEntry}
              onDeleteEntry={handleDeleteEntry}
              onGoToScan={() => setActiveTab('scan')}
            />
          </div>
        )}

        {activeTab === 'pricebook' && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">내 단가표</h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                바코드별 매입가/매입처와 매출가/매출처를 등록하고 관리합니다.
              </p>
            </div>
            <PriceBookPanel
              products={products}
              isLoading={productsLoading}
              isAuthenticated={Boolean(uid)}
              onSignIn={() => void handleSignIn()}
              onSelectProduct={handleSelectSavedProduct}
              onUpsertProduct={handleUpsertProduct}
              onBulkImportProducts={handleBulkImportProducts}
              onDeleteProduct={handleDeleteProduct}
            />
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation (Thumb Zone) */}
      <nav
        aria-label="주요 메뉴"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-3 h-14 items-center">
          <button
            type="button"
            onClick={() => setActiveTab('scan')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              activeTab === 'scan' ? 'text-teal-700' : 'text-slate-500'
            }`}
          >
            <QrCode className="w-5 h-5" />
            <span className="text-[11px] font-medium tracking-tight">스캔</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ledger')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              activeTab === 'ledger' ? 'text-teal-700' : 'text-slate-500'
            }`}
          >
            <BookOpen className="w-5 h-5" />
            <span className="text-[11px] font-medium tracking-tight">
              장부{entries.length > 0 ? ` (${entries.length})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('pricebook')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              activeTab === 'pricebook' ? 'text-teal-700' : 'text-slate-500'
            }`}
          >
            <Tag className="w-5 h-5" />
            <span className="text-[11px] font-medium tracking-tight">단가표</span>
          </button>
        </div>
      </nav>

      {/* Fullscreen Barcode Scanner View */}
      <BarcodeScannerScreen
        isOpen={isScannerOpen}
        scanMode={scanMode}
        canUseAiPhoto={
          aiVerification.status === 'verified' &&
          Boolean(uid) &&
          userGeminiKey.trim().length >= 20
        }
        onScanSuccess={(code) => {
          setIsScannerOpen(false);
          setActiveTab('scan');
          void handleBarcodeDetected(code);
        }}
        onScanError={handleScanError}
        onImageAnalyze={(b64, mime) => {
          setIsScannerOpen(false);
          setActiveTab('scan');
          void handleImageAnalyze(b64, mime);
        }}
        onClose={() => setIsScannerOpen(false)}
      />

      {/* Scan Recognition Error Popup Modal */}
      {scanErrorPopup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="scan-error-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-rose-700">
                <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h2 id="scan-error-modal-title" className="text-base font-bold text-slate-900">
                  바코드 인식 오류
                </h2>
              </div>
              <button
                type="button"
                aria-label="닫기"
                onClick={() => setScanErrorPopup(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed break-words">
              {scanErrorPopup}
            </p>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setScanErrorPopup(null);
                  window.setTimeout(() => manualInputRef.current?.focus(), 60);
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                직접 입력
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanErrorPopup(null);
                  setIsScannerOpen(true);
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>다시 스캔</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className={`fixed bottom-18 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg whitespace-nowrap ${
            toastMessage.tone === 'err'
              ? 'bg-rose-700 text-white'
              : 'bg-slate-900 text-white'
          }`}
        >
          {toastMessage.text}
        </div>
      )}
    </div>
  );
}
