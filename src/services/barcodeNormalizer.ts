export const FORMAT_UPC_A = 14;

export function isValidUpcACheckDigit(code12: string): boolean {
  if (!/^\d{12}$/.test(code12)) return false;
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const digit = Number(code12[i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(code12[11]);
}

export function normalizeScannedBarcode(rawText: string, format?: number): string {
  const cleaned = rawText.trim().replace(/\s+/g, '');
  if (!cleaned) return '';

  // EAN-13으로 시작 숫자 '0'이 붙은 바코드(예: 0 013227318162)를 스캐너가 UPC-A 12자리(013227318162)로
  // 축약 디코딩한 경우 선행 '0'을 복원해 13자리 EAN-13으로 정규화합니다.
  if (
    /^\d{12}$/.test(cleaned) &&
    (format === FORMAT_UPC_A || (format === undefined && isValidUpcACheckDigit(cleaned)))
  ) {
    return `0${cleaned}`;
  }

  return cleaned;
}

export function getBarcodeLookupCandidates(barcode: string): string[] {
  const candidates: string[] = [];
  const pushUnique = (val: string) => {
    if (val && !candidates.includes(val)) candidates.push(val);
  };

  pushUnique(barcode);

  if (/^0\d{12}$/.test(barcode)) {
    pushUnique(barcode.slice(1));
  } else if (/^\d{12}$/.test(barcode) && isValidUpcACheckDigit(barcode)) {
    pushUnique(`0${barcode}`);
  }

  if (/[a-zA-Z]/.test(barcode)) {
    const upper = barcode.toUpperCase();
    pushUnique(upper);
    for (const variant of [barcode, upper]) {
      if (variant.includes('-')) {
        pushUnique(variant.replace(/-/g, ''));
      } else {
        const cretecMatch = /^([A-Za-z]\d{3})(\d{4})$/.exec(variant);
        if (cretecMatch) {
          pushUnique(`${cretecMatch[1]}-${cretecMatch[2]}`);
        }
      }
    }
  }

  return candidates;
}

