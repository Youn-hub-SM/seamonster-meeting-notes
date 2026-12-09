// 파도소리 입고·출고 엑셀 올리기(2026-12-09 대표: 초기 이관을 엑셀로) — 양식·줄 검사·재고 맞춤. DB 코드 없음(서버·화면 공용 타입).
//  양식은 [양식 받기](GET /api/factory/txns/import)와 올리기(POST)가 같은 머리글을 쓴다. 머리글 이름으로 칸을 찾으므로 열 순서가 바뀌어도 된다.
//  줄 검사 규칙은 기록 창 저장(POST /api/factory/txns)과 같다 — 길이·숫자 범위·구분·단가.
//  품목은 SKU 로 찾고, SKU 가 비면 품목·규격·원산지가 모두 같은 품목(productKey)으로 찾는다. 없으면 새 품목으로 등록한다.
import { DEFAULT_STORAGE, IN_KINDS, OUT_KINDS, PRICED_KINDS, isDefaultStorage, productKey, productLabel, type TxnKind } from "./factory";

export const TXN_XLSX_HEADERS = ["일자", "유형", "구분", "SKU", "품목", "규격", "원산지", "제조일자", "박스중량(kg)", "박스수", "총kg", "입고지", "거래처", "단가(원/kg)", "테잎색", "본선명", "메모"] as const;
export const TXN_IMPORT_MAX = 2000;   // 한 파일의 줄 수

// 머리글을 느슨하게 맞춘다 — 공백·괄호 안 단위를 떼고 본다('박스 중량 (kg)' = '박스중량')
const ALIAS: Record<string, string> = { 품목명: "품목", kg: "총kg", 중량: "총kg", 총중량: "총kg", 박스: "박스수", 날짜: "일자", 보관처: "입고지", 테이프색: "테잎색", 비고: "메모" };
export function headerKey(h: string): string {
  const k = String(h || "").replace(/\(.*?\)/g, "").replace(/\s+/g, "");
  return ALIAS[k] || ALIAS[k.toLowerCase()] || k;
}

export type ImportSrcRow = { line: number; cells: Record<string, string> };   // cells 의 열쇠 = headerKey
export type ImportProduct = { id: string; sku: string; name: string; spec: string | null; origin: string | null; stock_tracked: boolean };
export type ImportLot = { product_id: string; mfg_date: string | null; box_kg: number | string | null; storage?: string | null; kg: number | string };

export type ImportLine = {
  line: number;
  type: "입고" | "출고";
  kind: TxnKind | null;
  txn_date: string;
  product_id: string | null;      // 없으면 새 품목(pkey 로 묶는다)
  pkey: string;                   // productKey — 품목·규격·원산지
  label: string;                  // 화면 표기(품목 + 규격)
  mfg_date: string | null;
  box_kg: number | null;
  boxes: number | null;
  kg: number;
  storage: string;                // 기본 입고지는 DEFAULT_STORAGE 로 맞춘 값
  partner: string | null;
  unit_price: number | null;
  tape_color: string | null;
  vessel: string | null;
  memo: string | null;
};
export type ImportError = { line: number; msg: string };
export type ImportNewProduct = { pkey: string; name: string; spec: string | null; origin: string | null; lines: number };

export const normCell = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ");

// 날짜 칸 — 2026-12-09 · 2026.12.9 · 2026/12/09 · 20261209 · 엑셀 날짜 일련번호
export function parseDateCell(v: string): string | null {
  const s = String(v || "").trim();
  if (!s) return null;
  let y = 0, m = 0, d = 0;
  const a = s.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/);
  const b = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (a) { y = +a[1]; m = +a[2]; d = +a[3]; }
  else if (b) { y = +b[1]; m = +b[2]; d = +b[3]; }
  else if (/^\d{5}(\.\d+)?$/.test(s)) {
    const t = new Date(Math.round((Number(s) - 25569) * 86400e3));   // 엑셀 일련번호(1900 날짜 체계)
    return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10);
  } else return null;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(iso) ? iso : null;
}
// 숫자 칸 — 쉼표·단위(kg·원·박스)를 떼고 읽는다. 빈 칸은 null, 숫자가 아니면 NaN
export function parseNum(v: string): number | null {
  const s = String(v || "").replace(/,/g, "").replace(/(kg|원|박스|개)$/i, "").trim();
  if (!s) return null;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN;
}

const lotKey = (pref: string, mfg: string | null, box: number | null, storage: string) => `${pref}|${mfg ?? ""}|${box == null ? "" : Number(box)}|${storage}`;
export const storageOf = (s: string | null | undefined) => (isDefaultStorage(s) ? DEFAULT_STORAGE : String(s));

// 1단계 — 줄마다 읽고 검사한다. 재고 맞춤(출고가 남은 양을 넘는지)은 checkImportStock 이 따로 본다.
export function parseTxnImport(rows: ImportSrcRow[], products: ImportProduct[], storages: string[], lots: ImportLot[], today: string): {
  lines: ImportLine[]; errors: ImportError[]; newProducts: ImportNewProduct[];
} {
  const bySku = new Map(products.map((p) => [p.sku.trim().toUpperCase(), p]));
  const byKey = new Map(products.map((p) => [productKey(p), p]));
  // 고를 수 있는 입고지 = 설정 목록 + 지금 재고가 있는 입고지
  const okStorage = new Set<string>([DEFAULT_STORAGE, ...storages.map(storageOf), ...lots.map((l) => storageOf(l.storage))]);
  const lines: ImportLine[] = [];
  const errors: ImportError[] = [];
  const fresh = new Map<string, ImportNewProduct>();

  for (const r of rows) {
    const c = (k: string) => normCell(r.cells[k]);
    const bad = (msg: string) => { errors.push({ line: r.line, msg }); };
    const before = errors.length;

    const txn_date = parseDateCell(c("일자"));
    if (!c("일자")) bad("일자를 적으세요.");
    else if (!txn_date) bad(`일자를 읽을 수 없습니다: ${c("일자")}`);
    else if (txn_date > today) bad("오늘 이후 날짜로는 기록할 수 없습니다.");

    const type = c("유형");
    if (type !== "입고" && type !== "출고") bad(type ? `유형은 입고·출고만 됩니다: ${type}` : "유형(입고·출고)을 적으세요.");

    const kindIn = c("구분").replace(/\s+/g, "");
    let kind: TxnKind | null = null;
    if (kindIn && (type === "입고" || type === "출고")) {
      const allowed: readonly string[] = type === "입고" ? IN_KINDS : OUT_KINDS;
      if (!allowed.includes(kindIn)) bad(`${type}의 구분은 ${allowed.join("·")}만 됩니다: ${c("구분")}`);
      else kind = kindIn as TxnKind;
    }

    // 품목 — SKU 가 있으면 SKU 로만 찾는다(없는 SKU 는 오류: 오타로 새 품목이 생기지 않게)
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

    const boxKgIn = parseNum(c("박스중량")), boxesIn = parseNum(c("박스수")), kgIn = parseNum(c("총kg"));
    let box_kg: number | null = null, boxes: number | null = null;
    if (boxKgIn != null) {
      box_kg = Math.round(boxKgIn * 100) / 100;   // 숫자가 아니면 NaN — 아래에서 걸린다
      if (!Number.isFinite(box_kg) || box_kg <= 0 || box_kg > 1000) { bad("박스 중량(kg)이 올바르지 않습니다."); box_kg = null; }
    }
    if (boxesIn != null) {
      boxes = boxesIn;
      if (!Number.isInteger(boxes) || boxes <= 0 || boxes > 1e6) { bad("박스 수는 1 이상 정수로 적으세요."); boxes = null; }
    }
    // 총kg 이 있으면 그 값, 없으면 박스 중량 × 박스 수
    let kg = 0, hasKg = false;
    if (kgIn != null && Number.isNaN(kgIn)) bad("총kg 을 숫자로 적으세요: " + c("총kg"));
    else if (kgIn != null) { kg = Math.round(kgIn * 1000) / 1000; hasKg = true; }
    else if (boxKgIn != null && boxesIn != null) {
      if (box_kg != null && boxes != null) { kg = Math.round(box_kg * boxes * 1000) / 1000; hasKg = true; }   // 아니면 위에서 이미 오류를 적었다
    } else bad("총kg 을 적거나 박스 중량과 박스 수를 함께 적으세요.");
    if (hasKg && (!Number.isFinite(kg) || kg <= 0 || kg > 1e7)) bad("kg 이 0보다 커야 합니다.");

    const storageIn = c("입고지");
    const storage = storageOf(storageIn);
    if (storageIn.length > 40) bad("입고지 이름이 너무 깁니다(40자까지).");
    else if (!okStorage.has(storage)) bad(`입고지가 목록에 없습니다: ${storageIn}`);

    const partner = c("거래처") || null;
    if (partner && partner.length > 60) bad("거래처가 너무 깁니다(60자까지).");
    const tape_color = c("테잎색") || null;
    if (tape_color && tape_color.length > 60) bad("테잎색이 너무 깁니다(60자까지).");
    const vessel = c("본선명") || null;
    if (vessel && vessel.length > 60) bad("본선명이 너무 깁니다(60자까지).");
    const memo = c("메모") || null;
    if (memo && memo.length > 200) bad("메모가 너무 깁니다(200자까지).");

    // 단가 — 매입·매출·반품에만 남는다. 구분이 다른데 단가가 있으면 조용히 버리지 않고 알린다
    const priceIn = parseNum(c("단가"));
    let unit_price: number | null = null;
    if (priceIn != null) {
      unit_price = Math.round(priceIn * 100) / 100;
      if (!Number.isFinite(unit_price) || unit_price < 0 || unit_price > 1e9) bad("단가가 올바르지 않습니다.");
      else if (!kind || !PRICED_KINDS.includes(kind)) bad(`단가는 구분이 ${PRICED_KINDS.join("·")}일 때만 적습니다.`);
    }

    if (errors.length > before) continue;
    if (!product) {
      const f = fresh.get(pkey) || { pkey, name, spec, origin, lines: 0 };
      f.lines += 1;
      fresh.set(pkey, f);
    }
    lines.push({
      line: r.line, type: type as "입고" | "출고", kind, txn_date: txn_date!, product_id: product?.id ?? null, pkey,
      label: product ? productLabel(product) : productLabel({ name, spec }),
      mfg_date, box_kg, boxes, kg, storage, partner, unit_price, tape_color, vessel: type === "입고" ? vessel : null, memo,
    });
  }
  return { lines, errors, newProducts: [...fresh.values()] };
}

// 2단계 — 출고가 그 로트(품목 × 제조일자 × 박스 중량 × 입고지)의 남은 양을 넘는지 본다.
//  DB 저장 함수와 같은 판정이다. 파일의 입고를 먼저 더한 뒤 파일 순서대로 출고를 뺀다(등록도 입고 → 출고 순).
//  skip = 이미 등록돼 건너뛰는 줄(다시 올린 파일) — 그 양은 지금 재고에 벌써 들어 있다.
export function checkImportStock(lines: ImportLine[], lots: ImportLot[], skip: Set<number>): ImportError[] {
  const bal = new Map<string, number>();
  const add = (k: string, v: number) => bal.set(k, Math.round(((bal.get(k) || 0) + v) * 1000) / 1000);
  const idToKey = new Map<string, string>();
  for (const l of lines) if (l.product_id) idToKey.set(l.product_id, l.pkey);
  for (const l of lots) {
    const pk = idToKey.get(l.product_id);
    if (pk) add(lotKey(pk, l.mfg_date, l.box_kg == null ? null : Number(l.box_kg), storageOf(l.storage)), Number(l.kg) || 0);
  }
  for (const l of lines) if (l.type === "입고" && !skip.has(l.line)) add(lotKey(l.pkey, l.mfg_date, l.box_kg, l.storage), l.kg);
  const errors: ImportError[] = [];
  for (const l of lines) {
    if (l.type !== "출고" || skip.has(l.line)) continue;
    const k = lotKey(l.pkey, l.mfg_date, l.box_kg, l.storage);
    const have = bal.get(k) || 0;
    if (have + 0.0005 < l.kg) {
      const lot = [l.mfg_date ? `제조 ${l.mfg_date}` : "제조일 미상", l.box_kg != null ? `${l.box_kg}kg박스` : "", l.storage !== DEFAULT_STORAGE ? l.storage : ""].filter(Boolean).join(" · ");
      errors.push({ line: l.line, msg: `${l.label} (${lot}) 재고 ${have.toLocaleString("ko-KR")}kg보다 많이 출고할 수 없습니다.` });
    } else add(k, -l.kg);
  }
  return errors;
}

// 등록 묶음 — 입고는 한 묶음(한 번에 전부 저장되거나 전부 안 된다), 출고는 출고일·구분·거래처마다 한 묶음(= 출고증 한 건).
export type ImportGroup = { key: string; type: "입고" | "출고"; lines: ImportLine[] };
export function groupImportLines(lines: ImportLine[]): ImportGroup[] {
  const out: ImportGroup[] = [];
  const ins = lines.filter((l) => l.type === "입고");
  if (ins.length) out.push({ key: "입고", type: "입고", lines: ins });
  const byKey = new Map<string, ImportGroup>();
  for (const l of lines) {
    if (l.type !== "출고") continue;
    const key = `출고|${l.txn_date}|${l.kind ?? ""}|${(l.partner ?? "").toLowerCase()}`;
    let g = byKey.get(key);
    if (!g) { g = { key, type: "출고", lines: [] }; byKey.set(key, g); out.push(g); }
    g.lines.push(l);
  }
  return out;
}
// 묶음의 내용을 글자로 — 같은 내용이면 같은 글자(이걸로 입력 번호를 만든다: 같은 파일을 다시 올려도 한 번만 기록된다)
export function groupSignature(g: ImportGroup): string {
  return JSON.stringify(g.lines.map((l) => [l.type, l.kind, l.txn_date, l.pkey, l.mfg_date, l.box_kg, l.boxes, l.kg, l.storage, l.partner, l.unit_price, l.tape_color, l.vessel, l.memo]));
}

// 화면이 받는 미리보기
export type TxnImportPreview = {
  ok: true;
  summary: { in_rows: number; in_kg: number; out_rows: number; out_kg: number; skipped: number };
  newProducts: ImportNewProduct[];
  errors: ImportError[];
  same: number[];       // 같은 기록(품목·로트·날짜·kg)이 이미 있는 줄 번호 — 막지는 않고 알린다
  todo: number;         // [등록]을 누르면 저장될 줄 수(오류가 있으면 0)
};
