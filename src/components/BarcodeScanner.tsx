import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Eraser,
  ImagePlus,
  KeyRound,
  Search,
  ShieldAlert,
  Sparkles,
  SwitchCamera,
  Zap,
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
  onBarcodeDetected: (barcode: string) => void;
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

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch {
    // Ignore audio context restrictions
  }
}

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  scanMode,
  onBarcodeDetected,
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
  const backendReady = aiVerification.status === 'verified';
  const hasUserKey = userGeminiKey.trim().length >= 20;
  const aiReady = backendReady && isAuthenticated && hasUserKey;
  const scannerRegionId = 'barcode-reader-viewport';
  const qrRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const onDetectedRef = useRef(onBarcodeDetected);
  onDetectedRef.current = onBarcodeDetected;

  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [activeCameraIdx, setActiveCameraIdx] = useState(0);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [photoStatus, setPhotoStatus] = useState<string | null>(null);

  const stopCamera = async () => {
    const instance = qrRef.current;
    if (!instance) return;
    try {
      if (instance.isScanning) {
        await instance.stop();
      }
    } catch {
      // Ignore stop error if already stopped
    }
    setIsScanning(false);
    setTorchOn(false);
    setTorchSupported(false);
  };

  const startCamera = async (preferredDeviceId?: string) => {
    setCameraError(null);
    setPhotoStatus(null);
    try {
      if (!qrRef.current) {
        qrRef.current = new Html5Qrcode(scannerRegionId, {
          formatsToSupport: SUPPORTED_FORMATS,
          experimentalFeatures: {
            useBarCodeDetectorIfSupported: true,
          },
          verbose: false,
        });
      }

      if (qrRef.current.isScanning) {
        await qrRef.current.stop();
      }

      let deviceList = cameras;
      if (deviceList.length === 0) {
        try {
          const found = await Html5Qrcode.getCameras();
          deviceList = found.map((c) => ({ id: c.id, label: c.label || '카메라' }));
          setCameras(deviceList);
        } catch {
          // Ignore enumeration errors, fallback to facingMode
        }
      }

      const cameraConfig: string | MediaTrackConstraints = preferredDeviceId
        ? preferredDeviceId
        : { facingMode: 'environment' };

      await qrRef.current.start(
        cameraConfig,
        {
          fps: 12,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
            const w = Math.min(320, Math.floor(viewfinderWidth * 0.82));
            const h = Math.min(180, Math.floor(viewfinderHeight * 0.45));
            return { width: Math.max(180, w), height: Math.max(110, h) };
          },
          aspectRatio: 1.5,
        },
        (decodedText, decodedResult) => {
          const cleaned = normalizeScannedBarcode(
            decodedText,
            decodedResult?.result?.format?.format
          );
          const now = Date.now();
          if (
            cleaned &&
            (cleaned !== lastScanRef.current.code || now - lastScanRef.current.time > 2500)
          ) {
            lastScanRef.current = { code: cleaned, time: now };
            setManualCode(cleaned);
            playBeep();
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              navigator.vibrate(60);
            }
            onDetectedRef.current(cleaned);
          }
        },
        () => {
          // Per-frame decode miss is normal
        }
      );

      setIsScanning(true);

      try {
        const capabilities = qrRef.current.getRunningTrackCameraCapabilities();
        if (capabilities.torchFeature().isSupported()) {
          setTorchSupported(true);
        }
      } catch {
        setTorchSupported(false);
      }
    } catch (err) {
      setIsScanning(false);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
        setCameraError('카메라 접근 권한이 필요합니다. 브라우저 설정에서 카메라를 허용하거나 아래 사진 촬영/번호 입력을 이용해 주세요.');
      } else if (msg.toLowerCase().includes('notfound') || msg.toLowerCase().includes('requested device not found')) {
        setCameraError('연결된 카메라를 찾지 못했습니다. 스마트폰에서 접속하거나 바코드 사진 업로드/직접 입력을 이용해 주세요.');
      } else {
        setCameraError('실시간 카메라를 시작하지 못했습니다. 바코드 사진 업로드 또는 번호 직접 입력을 이용해 주세요.');
      }
    }
  };

  useEffect(() => {
    return () => {
      void stopCamera();
    };
  }, []);

  const handleSwitchCamera = async () => {
    if (cameras.length < 2) return;
    const nextIdx = (activeCameraIdx + 1) % cameras.length;
    setActiveCameraIdx(nextIdx);
    await startCamera(cameras[nextIdx].id);
  };

  const handleToggleTorch = async () => {
    if (!qrRef.current || !isScanning || !torchSupported) return;
    try {
      const next = !torchOn;
      await qrRef.current.applyVideoConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Ignore torch toggle failure on unsupported tracks
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setPhotoStatus('이미지에서 바코드를 읽고 있습니다...');
    if (isScanning) {
      await stopCamera();
    }

    try {
      if (!qrRef.current) {
        qrRef.current = new Html5Qrcode(scannerRegionId, {
          formatsToSupport: SUPPORTED_FORMATS,
          verbose: false,
        });
      }
      const decodedResult = await qrRef.current.scanFileV2(file, false);
      const normalized = normalizeScannedBarcode(
        decodedResult?.decodedText || '',
        decodedResult?.result?.format?.format
      );
      if (normalized) {
        setPhotoStatus(null);
        setManualCode(normalized);
        playBeep();
        onBarcodeDetected(normalized);
        return;
      }
    } catch {
      // Barcode not found directly in file
    }

    if (!backendReady) {
      setPhotoStatus(
        '이미지에서 바코드 숫자를 찾지 못했습니다. 현재 정적 배포(서버 없음) 환경에서는 AI 사진 판독을 사용할 수 없으니 바코드 번호를 직접 입력해 주세요.'
      );
      return;
    }
    if (!isAuthenticated || !hasUserKey) {
      setPhotoStatus(
        '이미지에서 바코드 숫자를 찾지 못했습니다. AI 사진 판독은 Google 로그인 후 본인 Gemini API 키를 입력한 경우에만 사용할 수 있습니다.'
      );
      return;
    }

    setPhotoStatus('바코드 숫자 인식이 어려워 본인 Gemini 키로 제품과 가격표를 판독하고 있습니다...');
    try {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (result) {
          onImageAnalyze(result, file.type || 'image/jpeg');
        }
        setPhotoStatus(null);
      };
      reader.readAsDataURL(file);
    } catch {
      setPhotoStatus('이미지를 읽지 못했습니다. 다시 시도해 주세요.');
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    onBarcodeDetected(cleaned);
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {/* Camera Viewport Area */}
      <div className="relative bg-slate-950 aspect-[4/3] sm:aspect-[16/10] w-full overflow-hidden flex items-center justify-center">
        <div id={scannerRegionId} className="w-full h-full [&>video]:object-cover [&>video]:w-full [&>video]:h-full" />

        {!isScanning && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-950/90">
            <div className="w-14 h-14 rounded-2xl bg-teal-950 border border-teal-800/70 flex items-center justify-center text-teal-400 mb-4">
              <Camera className="w-7 h-7" />
            </div>
            <h2 className="text-base font-semibold text-white mb-1.5">
              {scanMode === 'price_check'
                ? '단순 가격 조회 스캔'
                : '장부 업로드용 바코드 스캔'}
            </h2>
            <p className="text-xs text-slate-300 max-w-xs leading-relaxed mb-5">
              {scanMode === 'price_check'
                ? '바코드를 찍으면 장부에 올리지 않고 제품명과 표준가격·기준단가만 즉시 확인합니다.'
                : '바코드를 찍어 수량과 거래처를 확인한 뒤 장부에 바로 업로드합니다.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void startCamera()}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 active:scale-[0.98] text-white text-sm font-medium transition-all flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                <span>카메라 켜기</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ImagePlus className="w-4 h-4" />
                <span>사진 찍기·불러오기</span>
              </button>
            </div>
            {cameraError && (
              <p className="mt-4 text-xs text-amber-300 max-w-sm leading-relaxed">
                {cameraError}
              </p>
            )}
          </div>
        )}

        {/* Active Scanner Overlay Controls */}
        {isScanning && (
          <>
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-[78%] max-w-[300px] h-[44%] max-h-[160px] relative">
                <span className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-teal-400 rounded-tl-md" />
                <span className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-teal-400 rounded-tr-md" />
                <span className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-teal-400 rounded-bl-md" />
                <span className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-teal-400 rounded-br-md" />
                <div className="absolute left-2 right-2 top-1/2 h-0.5 bg-teal-400/70" />
              </div>
            </div>

            <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
              <span className="px-3 py-1.5 rounded-lg bg-black/60 backdrop-blur-sm text-xs font-medium text-white">
                {isLookingUp
                  ? '제품 정보 조회 중...'
                  : scanMode === 'price_check'
                    ? '가격 조회 중 · 바코드를 비춰주세요'
                    : '장부 스캔 중 · 바코드를 비춰주세요'}
              </span>
              <div className="flex items-center gap-2">
                {torchSupported && (
                  <button
                    type="button"
                    onClick={() => void handleToggleTorch()}
                    aria-label="플래시 켜기/끄기"
                    className={`min-h-[44px] min-w-[44px] rounded-xl backdrop-blur-sm flex items-center justify-center transition-colors cursor-pointer ${
                      torchOn
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-black/60 text-white hover:bg-black/80'
                    }`}
                  >
                    <Zap className="w-4 h-4" />
                  </button>
                )}
                {cameras.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void handleSwitchCamera()}
                    aria-label="카메라 전환"
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-black/60 backdrop-blur-sm text-white hover:bg-black/80 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <SwitchCamera className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void stopCamera()}
                  aria-label="카메라 끄기"
                  className="min-h-[44px] px-3 rounded-xl bg-black/60 backdrop-blur-sm text-white hover:bg-black/80 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CameraOff className="w-4 h-4" />
                  <span>종료</span>
                </button>
              </div>
            </div>

            <div className="absolute bottom-3 right-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] px-3.5 rounded-xl bg-black/65 backdrop-blur-sm text-white hover:bg-black/85 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-teal-300" />
                <span>{aiReady ? '사진으로 AI 인식' : '사진에서 바코드 읽기'}</span>
              </button>
            </div>
          </>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handleFileChange}
        />
      </div>

      {photoStatus && (
        <div className="px-4 py-2.5 bg-teal-50 border-b border-teal-100 text-xs text-teal-800 font-medium leading-relaxed">
          {photoStatus}
        </div>
      )}

      {/* Manual Input & Zero-API Quick Sample Barcodes */}
      <div className="p-4 space-y-3">
        <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
          <div className="relative flex-1">
            <input
              type="text"
              inputMode="numeric"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="바코드 숫자 직접 입력 (예: 8801043014809)"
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

        <div className="flex items-center justify-between flex-wrap gap-2 pt-0.5">
          <div className="flex items-center flex-wrap gap-2">
            <span className="text-xs text-slate-500">빠른 테스트 (API 미소모):</span>
            {QUICK_TEST_SAMPLES.map((sample) => (
              <button
                key={sample.barcode}
                type="button"
                disabled={isLookingUp}
                onClick={() => {
                  setManualCode(sample.barcode);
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
      </div>
    </section>
  );
};
