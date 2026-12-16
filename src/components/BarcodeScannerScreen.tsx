import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ImagePlus,
  Loader2,
  SwitchCamera,
  Zap,
} from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { normalizeScannedBarcode } from '../services/barcodeNormalizer';

interface BarcodeScannerScreenProps {
  isOpen: boolean;
  scanMode: 'price_check' | 'ledger_upload';
  canUseAiPhoto: boolean;
  onScanSuccess: (barcode: string) => void;
  onScanError: (message: string) => void;
  onImageAnalyze: (base64: string, mimeType: string) => void;
  onClose: () => void;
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

function playBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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

export const BarcodeScannerScreen: React.FC<BarcodeScannerScreenProps> = ({
  isOpen,
  scanMode,
  canUseAiPhoto,
  onScanSuccess,
  onScanError,
  onImageAnalyze,
  onClose,
}) => {
  const scannerRegionId = 'fullscreen-barcode-reader';
  const qrRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const completedRef = useRef(false);

  const onSuccessRef = useRef(onScanSuccess);
  const onErrorRef = useRef(onScanError);
  onSuccessRef.current = onScanSuccess;
  onErrorRef.current = onScanError;

  const [isStarting, setIsStarting] = useState(true);
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [activeCameraIdx, setActiveCameraIdx] = useState(0);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);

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
    try {
      instance.clear();
    } catch {
      // Ignore clear error
    }
    qrRef.current = null;
    setTorchOn(false);
    setTorchSupported(false);
  };

  const startCamera = async (preferredDeviceId?: string) => {
    setIsStarting(true);
    try {
      await stopCamera();

      const instance = new Html5Qrcode(scannerRegionId, {
        formatsToSupport: SUPPORTED_FORMATS,
        experimentalFeatures: {
          useBarCodeDetectorIfSupported: true,
        },
        verbose: false,
      });
      qrRef.current = instance;

      let deviceList = cameras;
      if (deviceList.length === 0) {
        try {
          const found = await Html5Qrcode.getCameras();
          deviceList = found.map((c) => ({ id: c.id, label: c.label || '카메라' }));
          setCameras(deviceList);
        } catch {
          // Ignore enumeration error; facingMode fallback still works
        }
      }

      const cameraConfig: string | MediaTrackConstraints = preferredDeviceId
        ? preferredDeviceId
        : { facingMode: 'environment' };

      await instance.start(
        cameraConfig,
        {
          fps: 12,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
            const w = Math.min(340, Math.floor(viewfinderWidth * 0.82));
            const h = Math.min(200, Math.floor(viewfinderHeight * 0.42));
            return { width: Math.max(200, w), height: Math.max(120, h) };
          },
        },
        (decodedText, decodedResult) => {
          if (completedRef.current) return;
          const cleaned = normalizeScannedBarcode(
            decodedText,
            decodedResult?.result?.format?.format
          );
          if (!cleaned || cleaned.length < 3) {
            completedRef.current = true;
            void stopCamera().finally(() => {
              onErrorRef.current('바코드 형식이 올바르지 않아 인식하지 못했습니다. 다시 스캔하거나 번호를 직접 입력해 주세요.');
            });
            return;
          }

          completedRef.current = true;
          playBeep();
          if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            navigator.vibrate(60);
          }
          void stopCamera().finally(() => {
            onSuccessRef.current(cleaned);
          });
        },
        () => {
          // Per-frame decode miss is normal
        }
      );

      setIsStarting(false);

      try {
        const capabilities = instance.getRunningTrackCameraCapabilities();
        if (capabilities.torchFeature().isSupported()) {
          setTorchSupported(true);
        }
      } catch {
        setTorchSupported(false);
      }
    } catch (err) {
      await stopCamera();
      setIsStarting(false);
      if (completedRef.current) return;
      completedRef.current = true;

      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
        onErrorRef.current('카메라 접근 권한이 거부되어 바코드를 스캔할 수 없습니다. 브라우저 카메라 권한을 허용하거나 바코드 번호를 직접 입력해 주세요.');
      } else if (
        msg.toLowerCase().includes('notfound') ||
        msg.toLowerCase().includes('requested device not found')
      ) {
        onErrorRef.current('사용 가능한 카메라를 찾지 못했습니다. 바코드 사진 업로드 또는 번호 직접 입력을 이용해 주세요.');
      } else {
        onErrorRef.current('카메라 스캔을 시작하지 못했습니다. 바코드 사진 읽기 또는 번호 직접 입력을 이용해 주세요.');
      }
    }
  };

  useEffect(() => {
    if (!isOpen) {
      void stopCamera();
      return;
    }

    completedRef.current = false;
    const timer = window.setTimeout(() => {
      void startCamera();
    }, 60);

    return () => {
      window.clearTimeout(timer);
      completedRef.current = true;
      void stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSwitchCamera = async () => {
    if (cameras.length < 2) return;
    const nextIdx = (activeCameraIdx + 1) % cameras.length;
    setActiveCameraIdx(nextIdx);
    await startCamera(cameras[nextIdx].id);
  };

  const handleToggleTorch = async () => {
    if (!qrRef.current || !torchSupported) return;
    try {
      const next = !torchOn;
      await qrRef.current.applyVideoConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Ignore torch error
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    await stopCamera();
    try {
      const tempScanner = new Html5Qrcode(scannerRegionId, {
        formatsToSupport: SUPPORTED_FORMATS,
        verbose: false,
      });
      const decodedResult = await tempScanner.scanFileV2(file, false);
      const normalized = normalizeScannedBarcode(
        decodedResult?.decodedText || '',
        decodedResult?.result?.format?.format
      );
      tempScanner.clear();
      if (normalized && normalized.length >= 3) {
        completedRef.current = true;
        playBeep();
        onScanSuccess(normalized);
        return;
      }
    } catch {
      // Fall through to AI or error popup
    }

    if (canUseAiPhoto) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (result) {
          completedRef.current = true;
          onImageAnalyze(result, file.type || 'image/jpeg');
        } else {
          completedRef.current = true;
          onScanError('이미지 파일을 읽지 못했습니다. 다시 시도해 주세요.');
        }
      };
      reader.onerror = () => {
        completedRef.current = true;
        onScanError('이미지 파일을 읽지 못했습니다. 다시 시도해 주세요.');
      };
      reader.readAsDataURL(file);
      return;
    }

    completedRef.current = true;
    onScanError(
      '사진에서 바코드를 인식하지 못했습니다. 바코드가 선명하게 보이도록 다시 촬영하거나 번호를 직접 입력해 주세요.'
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="바코드 스캔 화면"
      className="fixed inset-0 z-50 bg-slate-950 flex flex-col"
    >
      {/* Top Bar */}
      <div className="px-4 py-3 flex items-center justify-between gap-3 bg-slate-950/90 border-b border-slate-800">
        <button
          type="button"
          onClick={() => {
            completedRef.current = true;
            void stopCamera().finally(onClose);
          }}
          className="min-h-[44px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>메인으로</span>
        </button>

        <span className="text-sm font-semibold text-white truncate">
          {scanMode === 'price_check' ? '단순 가격 조회 스캔' : '장부 업로드용 스캔'}
        </span>

        <div className="flex items-center gap-2 shrink-0">
          {torchSupported && (
            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              aria-label="플래시 켜기/끄기"
              className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center cursor-pointer ${
                torchOn ? 'bg-amber-400 text-slate-950' : 'bg-slate-900 text-white hover:bg-slate-800'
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
              className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-900 text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <SwitchCamera className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Fullscreen Camera Area */}
      <div className="relative flex-1 overflow-hidden flex items-center justify-center bg-black">
        <div
          id={scannerRegionId}
          className="w-full h-full [&>video]:w-full [&>video]:h-full [&>video]:object-cover"
        />

        {isStarting && (
          <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center gap-3 text-white">
            <Loader2 className="w-8 h-8 text-teal-400 animate-spin" />
            <p className="text-sm font-medium">카메라를 준비하고 있습니다...</p>
          </div>
        )}

        {/* Aiming Frame */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="w-[82%] max-w-[360px] h-[28%] max-h-[200px] relative">
            <span className="absolute top-0 left-0 w-7 h-7 border-t-3 border-l-3 border-teal-400 rounded-tl-lg" />
            <span className="absolute top-0 right-0 w-7 h-7 border-t-3 border-r-3 border-teal-400 rounded-tr-lg" />
            <span className="absolute bottom-0 left-0 w-7 h-7 border-b-3 border-l-3 border-teal-400 rounded-bl-lg" />
            <span className="absolute bottom-0 right-0 w-7 h-7 border-b-3 border-r-3 border-teal-400 rounded-br-lg" />
            <div className="absolute left-3 right-3 top-1/2 h-0.5 bg-teal-400/75" />
          </div>
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="px-4 py-4 bg-slate-950/95 border-t border-slate-800 flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-slate-300">
          바코드를 네모 안에 맞추면 인식 후 자동으로 메인 화면으로 돌아갑니다.
        </p>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ImagePlus className="w-4 h-4" />
            <span>사진으로 스캔</span>
          </button>
          <button
            type="button"
            onClick={() => {
              completedRef.current = true;
              void stopCamera().finally(() => {
                onScanError('바코드 인식이 되지 않아 메인 화면으로 돌아왔습니다. 번호를 직접 입력하거나 다시 스캔해 주세요.');
              });
            }}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-700 hover:bg-slate-900 text-slate-200 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            인식 안됨 · 닫기
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handleFileChange}
        />
      </div>
    </div>
  );
};
