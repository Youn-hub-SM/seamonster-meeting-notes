// 파도소리 재고 현황(주간 표) — 공용 타입·계산(클라이언트/서버 공용, DB 코드 없음).
//  엑셀 재고장과 같은 표다: 한 줄 = 로트, 한 장 = 한 주(월~일). 수량은 재고장처럼 박스로 보인다(박스 중량이 없는 로트만 kg).
//   · 지금 기록에서 만드는 표(live) — factory.stock_txns 를 그 주 끝까지 읽어 로트마다 전수량·요일별 출고·현재 수량을 계산한다.
//   · 옛 재고장(보관 표, factory/014) — 엑셀 시트를 그대로 넣어 둔 것. 같은 줄 모양(LedgerRow)으로 돌려준다.
//  전수량 = 주 시작 잔량 + 그 주 입고·조정 → '전수량 − 그 주 출고 = 현재 수량'이 늘 맞는다(재고장과 같은 셈).

import { DEFAULT_STORAGE, isDefaultStorage } from "./factory";

export const LEDGER_FAMS = ["구평", "외부", "씨몬", "급식", "수출", "기타"] as const;
export type LedgerFam = (typeof LEDGER_FAMS)[number];
export const LEDGER_FAM_LABEL: Record<LedgerFam, string> = { 구평: "구평", 외부: "외부 창고", 씨몬: "씨몬", 급식: "급식", 수출: "수출", 기타: "그 밖" };

export interface LedgerOut { d: string | null; day?: number | null; q: number; to: string }
export interface LedgerRow {
  key: string;
  product_id?: string;          // 지금 기록의 줄만 — 줄을 눌러 그 품목의 기록 창을 연다
  name: string;
  note: string;                 // 적요(지금 기록: 입고 때 적은 거래처)
  spec: string;
  tape: string;
  origin: string;
  first_qty: number | null;     // 입고수량(누적 입고)
  wh: string;                   // 창고
  box_kg: number | null;
  unit: "B" | "kg";             // B = 박스, kg = 박스 중량이 없어 kg 으로 센 줄
  open_qty: number | null;      // 전수량
  cur_qty: number | null;       // 현재 수량
  lot_date: string | null;      // 입고일(지금 기록: 제조일자)
  date_raw?: string | null;
  extra?: string | null;        // 옛 재고장의 끝 칸 메모
  outs: LedgerOut[];
}
export interface LedgerSheetInfo {
  id: string; sheet_name: string; fam: LedgerFam; week_start: string | null; layout: "표준" | "원본"; row_count: number;
}
export type LedgerCell = string | number | null;

// ── 날짜 ────────────────────────────────────────────────────────────
const DAY = 86400e3;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(ms(d) + n * DAY).toISOString().slice(0, 10);
// 그 날짜가 든 주의 월요일
export function mondayOf(d: string): string {
  const wd = new Date(ms(d)).getUTCDay();   // 0 = 일
  return addDays(d, wd === 0 ? -6 : 1 - wd);
}
const WD = ["일", "월", "화", "수", "목", "금", "토"];
export const mdLabel = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export const weekLabel = (ws: string) => `${ws} ~ ${addDays(ws, 6)}`;

// ── 요일 칸 ─────────────────────────────────────────────────────────
// 출고 칸 열쇠 — 날짜가 있으면 날짜, 없으면 적힌 '일'(옛 재고장), 그것도 없으면 none
export const outKey = (o: LedgerOut) => o.d || (o.day != null ? `day:${o.day}` : "none");
export interface LedgerDayCol { key: string; label: string }
// 주가 정해진 표는 월~토를 늘 보이고, 그 밖의 날(일요일·주 밖 날짜·날짜 없는 출고)은 있을 때만 뒤에 붙인다
export function dayColumns(rows: LedgerRow[], weekStart: string | null): LedgerDayCol[] {
  const cols: LedgerDayCol[] = [];
  const seen = new Set<string>();
  if (weekStart) {
    for (let i = 0; i < 6; i++) {
      const d = addDays(weekStart, i);
      cols.push({ key: d, label: `${WD[(i + 1) % 7]} ${mdLabel(d)}` });
      seen.add(d);
    }
  }
  const extra = new Set<string>();
  for (const r of rows) for (const o of r.outs) { const k = outKey(o); if (!seen.has(k)) extra.add(k); }
  const rank = (k: string) => (k === "none" ? 3 : k.startsWith("day:") ? 2 : 1);
  for (const k of [...extra].sort((a, b) => rank(a) - rank(b) || (a.startsWith("day:") ? Number(a.slice(4)) - Number(b.slice(4)) : a.localeCompare(b)))) {
    cols.push({
      key: k,
      label: k === "none" ? "날짜 없음" : k.startsWith("day:") ? `${k.slice(4)}일` : `${WD[new Date(ms(k)).getUTCDay()]} ${mdLabel(k)}`,
    });
  }
  return cols;
}
// 한 줄의 그 칸 출고 — 수량 합과 출고처(여럿이면 쉼표)
export function outCell(r: LedgerRow, key: string): { q: number; to: string } | null {
  let q = 0; const to: string[] = []; let hit = false;
  for (const o of r.outs) {
    if (outKey(o) !== key) continue;
    hit = true; q += Number(o.q) || 0;
    if (o.to && !to.includes(o.to)) to.push(o.to);
  }
  return hit ? { q: r2(q), to: to.join(", ") } : null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
export const qtyText = (n: number | null | undefined) => (n == null ? "" : r2(n).toLocaleString("ko-KR", { maximumFractionDigits: 2 }));
export const sumQty = (rows: LedgerRow[], f: (r: LedgerRow) => number | null | undefined) => r2(rows.reduce((s, r) => s + (Number(f(r)) || 0), 0));
export const outSum = (r: LedgerRow) => r2(r.outs.reduce((s, o) => s + (Number(o.q) || 0), 0));

// ── 지금 기록 → 주간 표 ─────────────────────────────────────────────
export interface LedgerTxn {
  product_id: string; txn_date: string; type: "입고" | "출고" | "조정";
  mfg_date: string | null; box_kg: number | string | null; kg: number | string;
  storage?: string | null; kind?: string | null; partner?: string | null; tape_color?: string | null;
}
export interface LedgerProduct { id: string; name: string; spec: string | null; origin: string | null }

// txns 는 취소 제외·거래일이 그 주 일요일까지인 기록 전부. 재고도 움직임도 없는 로트는 빠진다.
export function buildLiveRows(txns: LedgerTxn[], products: LedgerProduct[], weekStart: string): LedgerRow[] {
  const weekEnd = addDays(weekStart, 6);
  const pmap = new Map(products.map((p) => [p.id, p]));
  type Acc = {
    t: LedgerTxn; storage: string; box: number | null;
    open: number; win: number; cur: number; first: number;
    outs: Map<string, { d: string; q: number; to: string }>; tapes: string[]; partners: string[];
  };
  const lots = new Map<string, Acc>();
  for (const t of txns) {
    if (t.txn_date > weekEnd) continue;
    const storage = isDefaultStorage(t.storage) ? DEFAULT_STORAGE : String(t.storage);
    const box = t.box_kg == null || !(Number(t.box_kg) > 0) ? null : Number(t.box_kg);
    const k = `${t.product_id}|${t.mfg_date ?? ""}|${box ?? ""}|${storage}`;
    let a = lots.get(k);
    if (!a) { a = { t, storage, box, open: 0, win: 0, cur: 0, first: 0, outs: new Map(), tapes: [], partners: [] }; lots.set(k, a); }
    const kg = Number(t.kg) || 0;
    a.cur += kg;
    if (t.type === "입고") {
      a.first += kg;
      const tv = (t.tape_color || "").trim(), pv = (t.partner || "").trim();
      if (tv && !a.tapes.includes(tv)) a.tapes.push(tv);
      if (pv && t.kind !== "이동" && !a.partners.includes(pv)) a.partners.push(pv);
    }
    if (t.txn_date < weekStart) { a.open += kg; continue; }
    if (t.type === "출고") {
      const to = t.kind === "현장투입" ? "현장" : t.kind === "이동" ? "이동" : (t.partner || "").trim();
      const ok = `${t.txn_date}|${to}`;
      const o = a.outs.get(ok) || { d: t.txn_date, q: 0, to };
      o.q += Math.abs(kg);
      a.outs.set(ok, o);
    } else a.win += kg;   // 입고·조정
  }
  const rows: LedgerRow[] = [];
  const EPS = 0.0005;
  for (const [key, a] of lots) {
    if (Math.abs(a.open) < EPS && Math.abs(a.win) < EPS && a.outs.size === 0) continue;
    const p = pmap.get(a.t.product_id);
    if (!p) continue;   // 재고관리 사용안함 품목
    const q = (kg: number) => r2(a.box ? kg / a.box : kg);
    rows.push({
      key, product_id: p.id,
      name: p.name, spec: p.spec || "", origin: p.origin || "",
      note: a.partners.join(", "), tape: a.tapes.join(", "),
      first_qty: q(a.first), wh: a.storage, box_kg: a.box, unit: a.box ? "B" : "kg",
      open_qty: q(a.open + a.win), cur_qty: q(a.cur),
      lot_date: a.t.mfg_date,
      outs: [...a.outs.values()].sort((x, y) => x.d.localeCompare(y.d)).map((o) => ({ d: o.d, q: q(o.q), to: o.to })),
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, "ko") || a.spec.localeCompare(b.spec, "ko")
    || String(a.lot_date || "9999").localeCompare(String(b.lot_date || "9999")) || (b.box_kg ?? 0) - (a.box_kg ?? 0) || a.wh.localeCompare(b.wh, "ko"));
  return rows;
}

// ── 표 → 칸 배열(엑셀) ──────────────────────────────────────────────
// 재고장 열 순서: 품명 · 적요 · 규격 · 테잎색 · 원산지 · 입고수량 · 창고 · 중량 · 전수량 · (요일마다 수량·출고처) · 현재 수량 · 입고일
export const LEDGER_HEAD_FRONT = ["품명", "적요", "규격", "테잎색", "원산지", "입고수량", "창고", "중량", "전수량"] as const;
export const LEDGER_HEAD_BACK = ["현재 수량", "입고일"] as const;
export function ledgerMatrix(rows: LedgerRow[], weekStart: string | null): { head1: string[]; head2: string[]; body: LedgerCell[][]; total: LedgerCell[] } {
  const cols = dayColumns(rows, weekStart);
  const head1: string[] = [...LEDGER_HEAD_FRONT, ...cols.flatMap((c) => [c.label, ""]), ...LEDGER_HEAD_BACK];
  const head2: string[] = [...LEDGER_HEAD_FRONT.map(() => ""), ...cols.flatMap(() => ["수량", "출고처"]), ...LEDGER_HEAD_BACK.map(() => "")];
  const qty = (r: LedgerRow, n: number | null) => (n == null ? null : r.unit === "kg" ? `${qtyText(n)}kg` : r2(n));
  const body = rows.map((r) => [
    r.name, r.note, r.spec, r.tape, r.origin, qty(r, r.first_qty), r.wh, r.box_kg, qty(r, r.open_qty),
    ...cols.flatMap((c) => { const o = outCell(r, c.key); return o ? [qty(r, o.q), o.to] : [null, null]; }),
    qty(r, r.cur_qty), r.lot_date || r.date_raw || "",
  ] as LedgerCell[]);
  // 합계는 박스 줄만 더한다(kg 으로 센 줄은 단위가 달라 뺀다)
  const boxed = rows.filter((r) => r.unit === "B");
  const total: LedgerCell[] = [
    "합계", "", "", "", "", sumQty(boxed, (r) => r.first_qty), "", "", sumQty(boxed, (r) => r.open_qty),
    ...cols.flatMap((c) => [sumQty(boxed, (r) => outCell(r, c.key)?.q), ""]),
    sumQty(boxed, (r) => r.cur_qty), "",
  ];
  return { head1, head2, body, total };
}

// ── 옛 재고장 보관 파일(올리기) ─────────────────────────────────────
// 파일의 시트 한 장: n 이름 · f 구분 · w 주 시작일 · l 표준/원본 · rows(표준) 또는 raw(원본).
//  rows 한 줄 = [line, name, note, spec, tape, origin, first, wh, box_kg, unit, open, cur, cum, lot_date, date_raw, loc, extra, outs[[d, q, to, day]]]
export interface LedgerFileSheet { n: string; f: string; w: string | null; l: "표준" | "원본"; rows?: unknown[][]; raw?: unknown[][] }
export const LEDGER_IMPORT_MAX_SHEETS = 60;
export const LEDGER_IMPORT_MAX_ROWS = 8000;

const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const strOf = (v: unknown) => (v == null ? "" : String(v).trim());
const dateOrNull = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// 파일 한 장 → DB 함수(factory.replace_ledger_sheet) 인자. 모양이 틀리면 error.
export function ledgerSheetArgs(s: LedgerFileSheet): { sheet: Record<string, unknown>; rows: Record<string, unknown>[]; error?: string } {
  const name = strOf(s?.n);
  const fam = (LEDGER_FAMS as readonly string[]).includes(strOf(s?.f)) ? strOf(s.f) : "기타";
  const layout = s?.l === "원본" ? "원본" : "표준";
  const sheet: Record<string, unknown> = { sheet_name: name, fam, week_start: dateOrNull(s?.w), layout };
  if (!name) return { sheet, rows: [], error: "시트 이름이 없습니다." };
  if (layout === "원본") {
    if (!Array.isArray(s.raw)) return { sheet, rows: [], error: `${name}: 칸 내용이 없습니다.` };
    sheet.raw = s.raw;
    return { sheet, rows: [] };
  }
  if (!Array.isArray(s.rows)) return { sheet, rows: [], error: `${name}: 줄이 없습니다.` };
  const rows: Record<string, unknown>[] = [];
  for (const r of s.rows) {
    if (!Array.isArray(r) || r.length < 18) return { sheet, rows: [], error: `${name}: 줄 모양이 다릅니다.` };
    const outs = Array.isArray(r[17]) ? (r[17] as unknown[]).filter(Array.isArray).map((o) => {
      const a = o as unknown[];
      return { d: dateOrNull(a[0]), q: numOrNull(a[1]) ?? 0, to: strOf(a[2]), day: numOrNull(a[3]) };
    }) : [];
    rows.push({
      line: numOrNull(r[0]) ?? 0, name: strOf(r[1]), note: strOf(r[2]), spec: strOf(r[3]), tape: strOf(r[4]), origin: strOf(r[5]),
      first_qty: numOrNull(r[6]), wh: strOf(r[7]), box_kg: numOrNull(r[8]), unit: strOf(r[9]),
      open_qty: numOrNull(r[10]), cur_qty: numOrNull(r[11]), cum_qty: numOrNull(r[12]),
      lot_date: dateOrNull(r[13]), date_raw: strOf(r[14]), loc: strOf(r[15]), extra: strOf(r[16]), outs,
    });
  }
  return { sheet, rows };
}

// 보관 표 한 줄(DB) → 화면 줄
export function archiveRow(r: Record<string, unknown>): LedgerRow {
  const unit = strOf(r.unit);
  return {
    key: String(r.id),
    name: strOf(r.name), note: strOf(r.note), spec: strOf(r.spec), tape: strOf(r.tape), origin: strOf(r.origin),
    first_qty: numOrNull(r.first_qty), wh: strOf(r.wh), box_kg: numOrNull(r.box_kg),
    unit: /^kg$/i.test(unit) ? "kg" : "B",
    open_qty: numOrNull(r.open_qty), cur_qty: numOrNull(r.cur_qty),
    lot_date: dateOrNull(r.lot_date), date_raw: strOf(r.date_raw) || null, extra: strOf(r.extra) || null,
    outs: (Array.isArray(r.outs) ? (r.outs as Record<string, unknown>[]) : []).map((o) => ({
      d: dateOrNull(o.d), day: numOrNull(o.day), q: numOrNull(o.q) ?? 0, to: strOf(o.to),
    })),
  };
}
