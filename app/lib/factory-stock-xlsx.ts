// 파도소리 재고 엑셀 수정(2026-12-09 대표: 첫 이관 때 재고를 엑셀로 맞춘다) — 양식·줄 검사·바뀌는 것 계산. DB 코드 없음.
//  한 줄 = 로트 하나(품목 × 제조일자 × 박스 중량 × 입고지). '실사kg'(또는 실사박스수 × 박스중량)을 적은 줄만 본다 — 비운 줄은 그대로 둔다.
//  지금 재고와 다른 줄만 '조정' 기록이 된다(기록 창의 조정과 같은 DB 함수: 실사 kg 과 지금 kg 의 차이를 적는다).
//  품목 찾기·날짜·숫자 읽기는 입고·출고 엑셀(factory-txn-xlsx.ts)과 같다. 없는 품목은 새 품목으로 등록한다.
import { DEFAULT_STORAGE, productKey, productLabel } from "./factory";
import { normCell, parseDateCell, parseNum, storageOf, type ImportError, type ImportLot, type ImportNewProduct, type ImportProduct, type ImportSrcRow } from "./factory-txn-xlsx";

export const STOCK_XLSX_HEADERS = ["SKU", "품목", "규격", "원산지", "제조일자", "박스중량(kg)", "입고지", "현재kg", "실사kg", "실사박스수"] as const;
export const STOCK_IMPORT_MAX = 3000;

export type StockSetLine = {
  line: number;
  product_id: string | null;   // 없으면 새 품목(pkey 로 묶는다)
  pkey: string;
  label: string;               // 품목 + 규격
  lot: string;                 // 로트 표기(제조일자 · 박스 중량 · 입고지)
  mfg_date: string | null;
  box_kg: number | null;
  storage: string;
  before: number;              // 지금 kg
  target: number;              // 실사 kg
};

const lotKey = (pref: string, mfg: string | null, box: number | null, storage: string) => `${pref}|${mfg ?? ""}|${box == null ? "" : Number(box)}|${storage}`;
const lotText = (mfg: string | null, box: number | null, storage: string) =>
  [mfg ? `제조 ${mfg}` : "제조일 미상", box != null ? `${box}kg박스` : "", storage !== DEFAULT_STORAGE ? storage : ""].filter(Boolean).join(" · ");

export function parseStockImport(rows: ImportSrcRow[], products: ImportProduct[], storages: string[], lots: ImportLot[], today: string): {
  changes: StockSetLine[]; same: number; blank: number; errors: ImportError[]; newProducts: ImportNewProduct[];
} {
  const bySku = new Map(products.map((p) => [p.sku.trim().toUpperCase(), p]));
  const byKey = new Map(products.map((p) => [productKey(p), p]));
  const okStorage = new Set<string>([DEFAULT_STORAGE, ...storages.map(storageOf), ...lots.map((l) => storageOf(l.storage))]);
  // 지금 재고 — 로트 열쇠(품목 id 기준)마다 kg
  const have = new Map<string, number>();
  for (const l of lots) {
    const k = lotKey(l.product_id, l.mfg_date, l.box_kg == null ? null : Number(l.box_kg), storageOf(l.storage));
    have.set(k, Math.round(((have.get(k) || 0) + (Number(l.kg) || 0)) * 1000) / 1000);
  }
  const changes: StockSetLine[] = [];
  const errors: ImportError[] = [];
  const fresh = new Map<string, ImportNewProduct>();
  const seen = new Map<string, number>();   // 같은 로트를 두 줄에 적었는지
  let same = 0, blank = 0;

  for (const r of rows) {
    const c = (k: string) => normCell(r.cells[k]);
    const before = errors.length;
    const bad = (msg: string) => { errors.push({ line: r.line, msg }); };

    // 실사 수량을 안 적은 줄은 건드리지 않는다
    if (!c("실사kg") && !c("실사박스수")) { blank += 1; continue; }

    const sku = c("SKU"), name = c("품목"), spec = c("규격") || null, origin = c("원산지") || null;
    let product: ImportProduct | undefined;
    let pkey = "";
    if (sku) {
      product = bySku.get(sku.toUpperCase());
      if (!product) bad(`SKU 가 상품마스터에 없습니다: ${sku}`);
    } else if (!name) bad("품목이나 SKU 를 적으세요.");
    else {
      pkey = productKey({ name, spec, origin });
      product = byKey.get(pkey);
      if (!product) {
        if (name.length > 100) bad("품목명이 너무 깁니다(100자까지).");
        if (spec && spec.length > 60) bad("규격이 너무 깁니다(60자까지).");
      }
    }
    if (product) {
      pkey = productKey(product);
      if (!product.stock_tracked) bad(`${productLabel(product)}: 재고관리 사용안함 품목입니다.`);
    }

    const mfgIn = c("제조일자");
    const mfg_date = mfgIn ? parseDateCell(mfgIn) : null;
    if (mfgIn && !mfg_date) bad(`제조일자를 읽을 수 없습니다: ${mfgIn}`);
    else if (mfg_date && mfg_date > today) bad("제조일자가 오늘 이후입니다.");

    const boxKgIn = parseNum(c("박스중량"));
    let box_kg: number | null = null;
    if (boxKgIn != null) {
      box_kg = Math.round(boxKgIn * 100) / 100;
      if (!Number.isFinite(box_kg) || box_kg <= 0 || box_kg > 1000) { bad("박스 중량(kg)이 올바르지 않습니다."); box_kg = null; }
    }

    const storageIn = c("입고지");
    const storage = storageOf(storageIn);
    if (storageIn.length > 40) bad("입고지 이름이 너무 깁니다(40자까지).");
    else if (!okStorage.has(storage)) bad(`입고지가 목록에 없습니다: ${storageIn}`);

    // 실사 kg — 적었으면 그 값, 아니면 실사 박스 수 × 박스 중량
    const kgIn = parseNum(c("실사kg")), boxesIn = parseNum(c("실사박스수"));
    let target = Number.NaN;
    if (kgIn != null) {
      if (Number.isNaN(kgIn)) bad(`실사kg 을 숫자로 적으세요: ${c("실사kg")}`);
      else target = Math.round(kgIn * 1000) / 1000;
    } else if (boxesIn != null) {
      if (!Number.isInteger(boxesIn) || boxesIn < 0 || boxesIn > 1e6) bad("실사 박스 수는 0 이상 정수로 적으세요.");
      else if (boxKgIn == null) bad("실사 박스 수만 적었습니다 — 박스 중량을 함께 적거나 실사kg 을 적으세요.");
      else if (box_kg != null) target = Math.round(boxesIn * box_kg * 1000) / 1000;
    }
    if (!Number.isNaN(target) && (target < 0 || target > 1e7)) bad("실사 kg 은 0 이상으로 적으세요.");

    if (errors.length > before) continue;

    const dupKey = lotKey(pkey, mfg_date, box_kg, storage);
    const first = seen.get(dupKey);
    if (first != null) { bad(`${first}행과 같은 로트입니다(품목·제조일자·박스 중량·입고지가 같다).`); continue; }
    seen.set(dupKey, r.line);

    const now = product ? have.get(lotKey(product.id, mfg_date, box_kg, storage)) || 0 : 0;
    if (Math.abs(now - target) < 0.0005) { same += 1; continue; }
    if (!product) {
      const f = fresh.get(pkey) || { pkey, name, spec, origin, lines: 0 };
      f.lines += 1;
      fresh.set(pkey, f);
    }
    changes.push({
      line: r.line, product_id: product?.id ?? null, pkey,
      label: product ? productLabel(product) : productLabel({ name, spec }),
      lot: lotText(mfg_date, box_kg, storage), mfg_date, box_kg, storage, before: now, target,
    });
  }
  return { changes, same, blank, errors, newProducts: [...fresh.values()] };
}

// 화면이 받는 미리보기
export type StockImportPreview = {
  ok: true;
  summary: { changes: number; up_kg: number; down_kg: number; new_lots: number; same: number; blank: number };
  changes: { line: number; label: string; lot: string; before: number; target: number }[];   // 앞 300줄
  newProducts: ImportNewProduct[];
  errors: ImportError[];
  todo: number;   // [반영]을 누르면 바뀔 줄 수(오류가 있으면 0)
};
