export interface BulkImportRow {
  barcode: string;
  productCode: string;
  name: string;
  brand?: string;
  category?: string;
  spec?: string;
  purchasePrice: number;
  supplier?: string;
  salePrice: number;
  customer?: string;
}

export function parseDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

export function parsePriceNumber(val: string | undefined): number {
  if (!val) return 0;
  const cleaned = val.replace(/,/g, '').replace(/[^0-9.-]/g, '').trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(1000000000, Math.round(num));
}

function sanitizeBarcodeCell(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\s+/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
}

function sanitizeProductCodeCell(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .slice(0, 64);
}

export function parseBulkText(rawText: string): BulkImportRow[] {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const firstCols = parseDelimitedLine(lines[0], delimiter).map((c) => c.toLowerCase().trim());

  const hasHeader = firstCols.some(
    (c) =>
      c.includes('바코드') ||
      c.includes('barcode') ||
      c.includes('상품코드') ||
      c.includes('품목코드') ||
      c.includes('품명') ||
      c.includes('제품명') ||
      c.includes('상품명') ||
      c.includes('기준단가') ||
      c.includes('표준가격') ||
      c.includes('공급단가')
  );

  let idxBarcodeCol = 0;
  let idxProductCodeCol = -1;
  let idxName = 1;
  let idxBrand = -1;
  let idxCategory = -1;
  let idxSpec = -1;
  let idxShipUnit = -1;
  let idxPurchase = 2;
  let idxSupplier = 3;
  let idxSale = 4;
  let idxCustomer = 5;

  if (hasHeader) {
    idxBarcodeCol = firstCols.findIndex((c) => c.includes('바코드') || c.includes('barcode'));
    idxProductCodeCol = firstCols.findIndex(
      (c) =>
        c.includes('상품코드') ||
        c.includes('품목코드') ||
        c.includes('품번') ||
        c === 'item_code' ||
        c === 'code'
    );
    idxName = firstCols.findIndex(
      (c) => c.includes('품명') || c.includes('제품명') || c.includes('상품명') || c === 'name'
    );
    idxBrand = firstCols.findIndex((c) => c.includes('브랜드') || c.includes('제조사') || c === 'brand');
    idxCategory = firstCols.findIndex(
      (c) => c.includes('분류') || c.includes('카테고리') || c === 'category'
    );
    idxSpec = firstCols.findIndex((c) => c.includes('규격') || c.includes('용량') || c === 'spec');
    idxShipUnit = firstCols.findIndex((c) => c.includes('출고/단위') || c === '단위');
    idxPurchase = firstCols.findIndex(
      (c) =>
        c.includes('기준단가') ||
        c.includes('매입단가') ||
        c.includes('매입가') ||
        c.includes('공급단가')
    );
    idxSupplier = firstCols.findIndex((c) => c.includes('매입처') || c.includes('공급처'));
    idxSale = firstCols.findIndex(
      (c) =>
        c.includes('표준가격') ||
        c.includes('표준단가') ||
        c.includes('매출가') ||
        c.includes('소비자가') ||
        c.includes('판매가')
    );
    idxCustomer = firstCols.findIndex((c) => c.includes('매출처') || c.includes('거래처'));
  }

  const startRow = hasHeader ? 1 : 0;
  const rows: BulkImportRow[] = [];

  for (let i = startRow; i < lines.length; i++) {
    const cols = parseDelimitedLine(lines[i], delimiter);

    const barcode = hasHeader
      ? idxBarcodeCol >= 0
        ? sanitizeBarcodeCell(cols[idxBarcodeCol])
        : ''
      : sanitizeBarcodeCell(cols[0]);
    const productCode =
      hasHeader && idxProductCodeCol >= 0 ? sanitizeProductCodeCell(cols[idxProductCodeCol]) : '';

    const rawName = idxName >= 0 ? cols[idxName] : !hasHeader ? cols[1] : '';
    const name = (rawName ?? '').trim().slice(0, 120);
    if ((!barcode && !productCode) || !name) continue;

    const rawSpec = idxSpec >= 0 ? (cols[idxSpec] ?? '').trim() : '';
    const rawShipUnit = idxShipUnit >= 0 ? (cols[idxShipUnit] ?? '').trim() : '';
    const spec = (rawSpec || rawShipUnit).slice(0, 80);

    const brand = (idxBrand >= 0 ? cols[idxBrand] ?? '' : '').trim().slice(0, 80);
    const category = ((idxCategory >= 0 ? cols[idxCategory] ?? '' : '').trim() || '공구/자재').slice(0, 60);
    const supplier = (idxSupplier >= 0 ? cols[idxSupplier] ?? '' : '크레텍').trim().slice(0, 80);
    const customer = (idxCustomer >= 0 ? cols[idxCustomer] ?? '' : '').trim().slice(0, 80);

    rows.push({
      barcode,
      productCode,
      name,
      brand,
      category,
      spec,
      purchasePrice: idxPurchase >= 0 ? parsePriceNumber(cols[idxPurchase]) : 0,
      supplier,
      salePrice: idxSale >= 0 ? parsePriceNumber(cols[idxSale]) : 0,
      customer,
    });
  }

  return rows;
}
