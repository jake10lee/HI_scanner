import React, { useRef } from 'react';
import {
  Eraser,
  ImagePlus,
  KeyRound,
  ScanBarcode,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import type { AiBackendVerification } from '../services/aiBackendClient';
import { normalizeScannedBarcode } from '../services/barcodeNormalizer';

export interface QuickSampleItem {
  barcode: string;
  label: string;
  name: string;
  brand: string;
  category: string;
  spec: string;
  purchasePrice: number;
  supplier: string;
  salePrice: number;
  customer: string;
}

interface BarcodeScannerProps {
  scanMode: 'price_check' | 'ledger_upload';
  manualCode: string;
  onChangeManualCode: (next: string) => void;
  manualInputRef: React.RefObject<HTMLInputElement | null>;
  onOpenScanner: () => void;
  onBarcodeDetected: (barcode: string) => void;
  onScanError: (message: string) => void;
  onQuickSample: (sample: QuickSampleItem) => void;
  onImageAnalyze: (base64: string, mimeType: string) => void;
  useAiLookup: boolean;
  onToggleAiLookup: (next: boolean) => void;
  isLookingUp: boolean;
  isAuthenticated: boolean;
  userGeminiKey: string;
  onChangeUserGeminiKey: (next: string) => void;
  onClearUserGeminiKey: () => void;
  aiVerification: AiBackendVerification;
}

const SUPPORTED_FORMATS = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.QR_CODE,
];

const QUICK_TEST_SAMPLES: QuickSampleItem[] = [
  {
    barcode: '8801043014809',
    label: '신라면',
    name: '농심 신라면 봉지면',
    brand: '농심',
    category: '라면/식품',
    spec: '120g',
    purchasePrice: 750,
    supplier: '농심대리점',
    salePrice: 1000,
    customer: '매장소매',
  },
  {
    barcode: '8801094012403',
    label: '코카콜라',
    name: '코카콜라 페트',
    brand: '코카콜라',
    category: '음료',
    spec: '500ml',
    purchasePrice: 1100,
    supplier: '음료도매',
    salePrice: 1800,
    customer: '매장소매',
  },
  {
    barcode: '8808244201043',
    label: '제주삼다수',
    name: '제주삼다수 생수',
    brand: '광동제약',
    category: '생수/음료',
    spec: '500ml',
    purchasePrice: 450,
    supplier: '도매유통',
    salePrice: 900,
    customer: '매장소매',
  },
];

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  scanMode,
  manualCode,
  onChangeManualCode,
  manualInputRef,
  onOpenScanner,
  onBarcodeDetected,
  onScanError,
  onQuickSample,
  onImageAnalyze,
  useAiLookup,
  onToggleAiLookup,
  isLookingUp,
  isAuthenticated,
  userGeminiKey,
  onChangeUserGeminiKey,
  onClearUserGeminiKey,
  aiVerification,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backendReady = aiVerification.status === 'verified';
  const hasUserKey = userGeminiKey.trim().length >= 20;
  const aiReady = backendReady && isAuthenticated && hasUserKey;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const reader = new Html5Qrcode('photo-barcode-decoder', {
        formatsToSupport: SUPPORTED_FORMATS,
        verbose: false,
      });
      const decodedResult = await reader.scanFileV2(file, false);
      const normalized = normalizeScannedBarcode(
        decodedResult?.decodedText || '',
        decodedResult?.result?.format?.format
      );
      reader.clear();
      if (normalized && normalized.length >= 3) {
        onChangeManualCode(normalized);
        onBarcodeDetected(normalized);
        return;
      }
    } catch {
      // Barcode not found directly in file
    }

    if (aiReady) {
      try {
        const fileReader = new FileReader();
        fileReader.onload = () => {
          const result = typeof fileReader.result === 'string' ? fileReader.result : '';
          if (result) {
            onImageAnalyze(result, file.type || 'image/jpeg');
          } else {
            onScanError('이미지 파일을 읽지 못했습니다. 다시 시도해 주세요.');
          }
        };
        fileReader.onerror = () => {
          onScanError('이미지 파일을 읽지 못했습니다. 다시 시도해 주세요.');
        };
        fileReader.readAsDataURL(file);
        return;
      } catch {
        onScanError('이미지를 읽지 못했습니다. 다시 시도해 주세요.');
        return;
      }
    }

    onScanError(
      '사진에서 바코드를 인식하지 못했습니다. 선명하게 다시 촬영하거나 바코드 번호를 직접 입력해 주세요.'
    );
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeScannedBarcode(manualCode);
    if (!cleaned || cleaned.length < 3) {
      onScanError('바코드 번호는 최소 3자리 이상 입력해 주세요.');
      return;
    }
    onChangeManualCode(cleaned);
    onBarcodeDetected(cleaned);
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
      <div id="photo-barcode-decoder" className="hidden" aria-hidden="true" />

      {/* Primary Scan Entry Card (No embedded camera preview on main screen) */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            disabled={isLookingUp}
            onClick={onOpenScanner}
            className="flex-1 min-h-[54px] px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] disabled:opacity-50 text-white text-base font-semibold transition-all flex items-center justify-center gap-2.5 whitespace-nowrap cursor-pointer"
          >
            <ScanBarcode className="w-5 h-5" />
            <span>스캔</span>
          </button>

          <button
            type="button"
            disabled={isLookingUp}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[54px] px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-sm font-medium transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ImagePlus className="w-4 h-4" />
            <span>{aiReady ? '사진 AI 스캔' : '사진 스캔'}</span>
          </button>
        </div>

        <p className="text-xs text-slate-500 leading-relaxed">
          {scanMode === 'price_check'
            ? '스캔 버튼을 누르면 바코드 촬영 화면으로 이동하며, 인식 후 자동으로 메인 화면에 가격을 표시합니다.'
            : '스캔 버튼을 누르면 바코드 촬영 화면으로 이동하며, 인식 후 자동으로 메인 화면에서 장부에 올릴 수 있습니다.'}
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handleFileChange}
        />
      </div>

      {/* Manual Input & Zero-API Quick Sample Barcodes */}
      <div className="pt-3 border-t border-slate-100 space-y-3">
        <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
          <div className="relative flex-1">
            <input
              ref={manualInputRef}
              type="text"
              inputMode="text"
              value={manualCode}
              onChange={(e) => onChangeManualCode(e.target.value)}
              placeholder="바코드 또는 상품코드 입력 (예: 8801043014809, C522-0326)"
              className="w-full min-h-[44px] pl-3.5 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white transition-colors"
            />
          </div>
          <button
            type="submit"
            disabled={isLookingUp || !manualCode.trim()}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-sm font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>조회</span>
          </button>
        </form>

        <div className="flex items-center flex-wrap gap-2">
          <span className="text-xs text-slate-500">빠른 테스트 (API 미소모):</span>
          {QUICK_TEST_SAMPLES.map((sample) => (
            <button
              key={sample.barcode}
              type="button"
              disabled={isLookingUp}
              onClick={() => {
                onChangeManualCode(sample.barcode);
                onQuickSample(sample);
              }}
              className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>

      {/* BYOK Gemini API Key & Backend Availability Section */}
      <div className="pt-3 border-t border-slate-100 space-y-2.5">
        <label
          className={`flex items-start gap-2 ${
            aiReady ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'
          }`}
        >
          <input
            type="checkbox"
            checked={useAiLookup && aiReady}
            disabled={!aiReady}
            onChange={(e) => {
              if (!aiReady) return;
              onToggleAiLookup(e.target.checked);
            }}
            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 disabled:opacity-50"
          />
          <span className="text-xs text-slate-700 leading-relaxed">
            내 단가표·무료 DB에 없을 때 본인 Gemini 키로 웹 AI 검색 사용
            {!aiReady && ' (현재 비활성 · 무료 DB/단가표는 정상 작동)'}
          </span>
        </label>

        {!backendReady ? (
          <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200/80 text-xs text-amber-900 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>AI 기능 사용 불가 (정적 배포 · 별도 서버 필요)</span>
            </div>
            <p className="leading-relaxed text-amber-800">
              {aiVerification.status === 'checking'
                ? 'AI 프록시 서버 지원 여부를 확인하고 있습니다...'
                : aiVerification.message}
            </p>
            <p className="text-[11px] text-amber-700 leading-relaxed">
              보안을 위해 검증된 별도 HTTPS 백엔드 서버가 없으면 사용자 키 입력·전송이 차단됩니다. 무료 상품 DB, 내 단가표, 장부 기록, 빠른 테스트는 서버 없이 그대로 동작합니다.
            </p>
          </div>
        ) : !isAuthenticated ? (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
            Google 로그인 후 본인의 Gemini Developer API 키를 입력한 경우에만 AI 기능을 사용할 수 있습니다. Google 로그인만으로 Gemini API가 자동 연결되거나 운영자 키가 제공되지는 않습니다.
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="user-gemini-key-input"
                className="text-xs font-semibold text-slate-800 flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5 text-teal-700" />
                <span>본인 Gemini API 키 (선택 · 현재 탭 메모리 전용)</span>
              </label>
              {userGeminiKey && (
                <button
                  type="button"
                  onClick={onClearUserGeminiKey}
                  className="min-h-[28px] px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-700 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Eraser className="w-3 h-3" />
                  <span>지우기</span>
                </button>
              )}
            </div>

            <input
              id="user-gemini-key-input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={userGeminiKey}
              onChange={(e) => onChangeUserGeminiKey(e.target.value)}
              placeholder="본인 Gemini Developer API 키 입력 (AIza...)"
              className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
            />

            <p className="text-[11px] text-slate-500 leading-relaxed">
              입력한 키는 현재 브라우저 탭 메모리에만 유지되며 새로고침·로그아웃·계정 변경 시 즉시 삭제됩니다(DB·스토리지 미저장). AI 사용 시 본인 Google 계정에 요금이 과금될 수 있으며, 키 없이도 무료 DB·단가표·장부는 정상 작동합니다.
            </p>
          </div>
        )}
      </div>
    </section>
  );
};
