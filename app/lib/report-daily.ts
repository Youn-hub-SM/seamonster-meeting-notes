// 일일 종합 리포트의 '보기 자료'(2026-12-11 대표 결정: 일일 매출 리포트와 일일 종합 리포트를 하나로 합친다 — docs/report-merge-plan.md).
//  저장된 facts(analyst.ts dailySpec)와 AI 가 쓴 글을 받아
//   ① 화면용 마크다운(composeDailyMd → report_md, /briefing 이 그린다)
//   ② 메일용 보기 자료(buildDailyView → report-daily-email.ts 가 그린다)를 만든다. 둘이 같은 숫자를 쓴다.
//  순서(두괄식): 한 줄 요약 → 오늘 확인할 것 → 눈에 띄는 변화와 원인 → 매출 → 상품 → 광고 → 재고 → CRM → 정기배송.
//  숫자·표·분야별 한 줄은 전부 코드가 facts 로 만든다. AI 는 맨 위 세 구역의 글만 쓴다 — 없어도 리포트가 된다('분석 없이 보내기').
//  순수 함수(DB·네트워크 없음). 화면("use client")도 불러 쓰므로 서버 전용 모듈(analyst·sales-report·report-crm)은 타입으로만 가져온다.
//  숫자 기준: 어제 매출 = 소매(도매·전체는 따로 한 줄) · 이번달·올해 누적과 월말·연말 예상 = 전체(도매 포함, 일일 매출 리포트가 쓰던 값 그대로).
//  광고에는 판정 색을 쓰지 않는다(2026-09-30 대표: 기준 없이 사실만). 빨강은 재고 없음·마감 지남·유입 0 에만.
import type { DailyStats } from "./sales-report";
import type { CrmDaily } from "./report-crm";
import type { AdsFacts, SalesFacts } from "./analyst";
import { splitSections, type InventoryFacts } from "./report-sections";

export const DAILY_LAYOUT = "merged-1"; // facts.layout — 이 값이 있는 일일 리포트만 새 메일로 보낸다(옛 리포트는 옛 메일)
export type DailyFacts = {
  layout?: string; date: string; weekday: string; no_ai?: boolean;
  sales: SalesFacts; sales_daily?: DailyStats | null; sales_daily_note?: string;
  ads: AdsFacts; inventory?: InventoryFacts | null; crm?: CrmDaily | null;
};
const WHOLESALE = "도매"; // analyst.ts WHOLESALE 과 같은 값(서버 모듈이라 값을 가져오지 않는다)

// 화면(GET /api/analyst, 2026-12-16)이 보기 자료를 만들 때 facts 에서 꺼내는 칸. 메일(sendReport)은 facts 전체를 읽지만
//  화면은 열 때마다 읽으므로 tool_log·flags 는 꺼내지 않는다.
export const DAILY_FACTS_SELECT = [
  "dv_layout:facts->>layout", "dv_no_ai:facts->>no_ai", "dv_date:facts->>date", "dv_weekday:facts->>weekday",
  "dv_sales:facts->sales", "dv_sales_daily:facts->sales_daily", "dv_sales_daily_note:facts->>sales_daily_note",
  "dv_ads:facts->ads", "dv_inventory:facts->inventory", "dv_crm:facts->crm",
].join(", ");
/** 위 select 로 읽은 행에서 보기 자료의 재료를 떼어 낸다. 합친 일일 리포트(layout merged-1)가 아니면 facts = null — 화면이 종전 모양(글)으로 그린다. */
export function takeDailyFacts(data: Record<string, unknown>): { facts: DailyFacts | null; row: Record<string, unknown> } {
  const { dv_layout, dv_no_ai, dv_date, dv_weekday, dv_sales, dv_sales_daily, dv_sales_daily_note, dv_ads, dv_inventory, dv_crm, ...row } = data;
  const isObj = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
  if (dv_layout !== DAILY_LAYOUT || typeof dv_date !== "string" || !isObj(dv_sales)) return { facts: null, row };
  return {
    row,
    facts: {
      layout: DAILY_LAYOUT, date: dv_date, weekday: typeof dv_weekday === "string" ? dv_weekday : "", no_ai: dv_no_ai === "true" || dv_no_ai === true,
      sales: dv_sales as SalesFacts, sales_daily: isObj(dv_sales_daily) ? (dv_sales_daily as DailyStats) : null,
      ...(typeof dv_sales_daily_note === "string" && dv_sales_daily_note ? { sales_daily_note: dv_sales_daily_note } : {}),
      ads: isObj(dv_ads) ? (dv_ads as AdsFacts) : {}, inventory: isObj(dv_inventory) ? (dv_inventory as InventoryFacts) : null, crm: isObj(dv_crm) ? (dv_crm as CrmDaily) : null,
    },
  };
}

// ── 글 조각: 색·굵기를 가진 글자 — 화면용 글에서는 굵기만(**), 메일에서는 색까지 ──
export type Color = "up" | "dn" | "sub" | "faint" | "red";
export type Seg = string | { t: string; c?: Color; b?: boolean; s?: boolean }; // s = 작은 글자(12)
export type Rich = Seg | Seg[];
export type CellObj = { v: Rich; sub?: Rich; bar?: number };                  // sub = 아래 작은 줄, bar = 이름 뒤 막대(0~100)
export type Cell = Rich | CellObj;
export const isCellObj = (c: Cell): c is CellObj => typeof c === "object" && !Array.isArray(c) && "v" in c;
export const segs = (r: Rich): Seg[] => (Array.isArray(r) ? r : [r]);
export const plain = (r: Rich): string => segs(r).map((s) => (typeof s === "string" ? s : s.t)).join("");
const B = (t: string): Seg => ({ t, b: true });
const RED = (t: string): Seg => ({ t, c: "red", b: true });
const GRAY = (t: string): Seg => ({ t, c: "sub" });
const DASH: Seg = { t: "-", c: "faint" };
const two = (v: Rich, sub: Rich): CellObj => ({ v, sub });

// ── 숫자 표기 ──
const N = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const has = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const num = (n: number) => Math.round(n).toLocaleString("en-US");
/** 금액 줄여 쓰기 — 10억 이상 12.3억 · 1억 이상 2.32억 · 1만 이상 2,140만 · 그 아래 9,900원 */
export const man = (w: number): string => {
  const a = Math.abs(w);
  if (a >= 1e9) return `${(w / 1e8).toFixed(1)}억`;
  if (a >= 1e8) return `${(w / 1e8).toFixed(2)}억`;
  if (a >= 1e4) return `${num(w / 1e4)}만`;
  return a === 0 ? "0" : `${num(w)}원`;
};
const wonWord = (w: number) => (Math.abs(w) >= 1e4 ? `${man(w)} 원` : `${num(w)}원`); // 문장 속 금액
const x2 = (n: number | null | undefined) => (has(n) ? n.toFixed(2) : "-");
const pctS = (n: number | null | undefined) => (has(n) ? `${n.toFixed(2)}%` : "-");
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
const pc = (c: number, p: number): number | null => (p > 0 ? ((c - p) / p) * 100 : null);
export type Tone = "up" | "dn" | "n";
/** 증감 색 — 3% 이상 초록 · -3% 이하 빨강 · 그 사이 회색(report-kpi.ts pctTone 과 같은 규칙) */
export const toneOf = (p: number): Tone => (Math.abs(p) < 3 ? "n" : p > 0 ? "up" : "dn");
export const pctText = (p: number) => `${p > 0 ? "+" : ""}${p.toFixed(1)}%`;
const pctSeg = (p: number | null | undefined): Seg => { if (!has(p)) return DASH; const t = toneOf(p); return { t: pctText(p), c: t === "n" ? "sub" : t }; };
const delta = (p: number | null | undefined): Tile["d"] => (has(p) ? { t: pctText(p), tone: toneOf(p) } : null);

// ── 보기 자료의 모양 ──
export type Table = { k: "table"; heads: string[] | null; rows: Cell[][]; total?: number[]; bar?: boolean }; // heads null = 이름·값 두 칸
export type Tile = { k: string; v: string; red?: boolean; d?: { t: string; tone: Tone } | null; s?: string };
export type Tiles = { k: "tiles"; per: number; list: Tile[] };
export type Bars = { k: "bars"; vals: (number | null)[]; labs?: string[]; fmt: "num" | "x2"; small?: boolean; cap?: { name: string; state: string; rest?: string }; title?: string };
export type Split = { k: "split"; a: number; b: number; text: Rich };  // 두 값의 비율 띠(신규·재구매)
export type Note = { k: "note"; lines: string[] };
export type Block = Table | Tiles | Bars | Split | Note;
export type Card = { title: string; sub?: string; blocks: Block[]; mailOnly?: boolean }; // mailOnly = 화면용 글에는 같은 내용의 다른 표가 들어간다
export type Row = Card | [Card, Card];
export type Section = { id: string; title: string; lead: string; toc: Rich; rows: Row[]; mdBody?: string; mdExtra?: string };
export type TodoItem = { area: string | null; text: string; why: string[] };
export type WhyItem = { tag: "확인됨" | "추정" | null; head: string; base: string | null; pct: number | null; ev: string[] };
export type DailyView = {
  date: string; dateLabel: string; ai: boolean;
  summary: string;
  toc: { id: string; name: string; line: Rich }[];
  kpis: Tile[]; trend: Bars | null;
  todo: TodoItem[]; why: WhyItem[];
  sections: Section[];
};
/** 분야 이름 → 메일 안 그 분야의 자리(id). '오늘 확인할 것'의 [분야] 꼬리표가 쓴다. */
export const AREA_ID: Record<string, string> = { 매출: "sales", 상품: "items", 광고: "ads", 재고: "stock", CRM: "crm", 정기배송: "sub" };

// ── AI 글 읽기 — 형식이 어긋나도 글은 버리지 않는다(못 읽은 줄은 글자 그대로) ──
//  오늘 확인할 것:   - [분야] 할 일 한 문장          + 들여쓴 '- 근거'
//  변화와 원인:      - [확인됨|추정] 변화 (비교 기준) +1.2%  + 들여쓴 '- 근거'
export type RawItem = { text: string; subs: string[] };
export function bulletItems(lines: string[]): { items: RawItem[]; rest: string[] } {
  const items: RawItem[] = [], rest: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const raw = line.replace(/\s+$/, ""); // 줄 끝의 \r(윈도우 줄바꿈)이 남으면 아래 정규식이 글머리를 못 읽는다
    const m = raw.match(/^(\s*)(?:[-*•]|\d+[.)])\s+(.*)$/);
    const indent = (m ? m[1] : raw.match(/^\s*/)?.[0] ?? "").replace(/\t/g, "  ").length;
    const text = (m ? m[2] : raw).trim();
    if (indent >= 2 && items.length) items[items.length - 1].subs.push(text);
    else if (m) items.push({ text, subs: [] });
    else rest.push(text);
  }
  return { items, rest };
}
const unbold = (s: string) => s.replace(/\*\*/g, "");
export function parseTodo(it: RawItem): TodoItem {
  const m = unbold(it.text).match(/^\[([^\]]{1,10})\]\s*(.+)$/);
  return { area: m ? m[1].trim() : null, text: m ? m[2].trim() : it.text, why: it.subs.map(unbold) };
}
const BASE_WORD = /(평균|지난|직전|전일|전주|전월|작년|같은|어제|대비)/;
/** 새 형식([확인됨]·[추정]으로 시작)일 때만 읽는다 — 옛 리포트의 '변화 → 원인' 줄은 null(화면이 옛 방식으로 그린다). */
export function parseWhy(it: RawItem): WhyItem | null {
  const m = unbold(it.text).match(/^\[(확인됨|추정)\]\s*(.+)$/);
  if (!m) return null;
  let head = m[2].trim(), pct: number | null = null, base: string | null = null;
  const p = head.match(/\s*([+\-−]\d{1,4}(?:\.\d+)?)\s*%\s*$/);
  if (p && p.index != null) { pct = parseFloat(p[1].replace("−", "-")); head = head.slice(0, p.index).trim(); }
  const b = head.match(/\s*\(([^()]+)\)\s*$/);
  if (b && b.index != null && BASE_WORD.test(b[1])) { base = b[1].trim(); head = head.slice(0, b.index).trim(); } // 상품 옵션 '(200g)'은 비교 기준이 아니다
  return { tag: m[1] as "확인됨" | "추정", head, base, pct, ev: it.subs.map(unbold) };
}
type AiParts = { summary: string; todoMd: string; whyMd: string; todo: TodoItem[]; why: WhyItem[] };
const trimBlank = (lines: string[]) => { const a = [...lines]; while (a.length && !a[0].trim()) a.shift(); while (a.length && !a[a.length - 1].trim()) a.pop(); return a; };
export function parseAiParts(aiMd: string | null | undefined): AiParts {
  const none: AiParts = { summary: "", todoMd: "", whyMd: "", todo: [], why: [] };
  if (!aiMd || !aiMd.trim()) return none;
  const secs = splitSections(aiMd);
  const of = (kind: string) => trimBlank(secs.find((s) => s.kind === kind)?.lines ?? []);
  const sumLines = of("summary").length ? of("summary") : of("pre"); // 헤딩 없이 쓴 첫 글도 요약으로
  const summary = sumLines.map((l) => unbold(l.trim().replace(/^[-*]\s+/, ""))).filter(Boolean).join(" ");
  const todoL = of("todo"), whyL = of("change");
  const t = bulletItems(todoL), w = bulletItems(whyL);
  return {
    summary, todoMd: todoL.join("\n"), whyMd: whyL.join("\n"),
    todo: [...t.items.map(parseTodo), ...t.rest.map((x) => ({ area: null, text: x, why: [] }))],
    why: [...w.items.map((it) => parseWhy(it) ?? { tag: null, head: it.text, base: null, pct: null, ev: it.subs.map(unbold) }), ...w.rest.map((x) => ({ tag: null, head: x, base: null, pct: null, ev: [] }))],
  };
}

// ── 보기 자료 만들기 ──
export type ViewOpts = { campLimit?: number; noMonthTop?: boolean; noAdTrend?: boolean }; // 메일이 95KB 를 넘을 때 단계적으로 줄이는 손잡이
export function buildDailyView(f: DailyFacts, aiMd: string | null | undefined, o: ViewOpts = {}): DailyView {
  const wd = `${f.weekday}요일`;
  const ai = parseAiParts(aiMd);
  const sales = f.sales, ready = !!sales?.ready && !!sales.retail_total;
  const rt = ready ? sales.retail_total! : null;
  const sd = f.sales_daily ?? null;
  const ads = f.ads ?? {};
  const inv = f.inventory?.ok ? f.inventory : null;
  const now = inv?.now ?? null;

  // 소매 주문·객단가 — 채널별 건수 × 객단가(비교 = 지난주 같은 요일)에서 도매를 뺀 합
  const dec = sd ? sd.decomp.filter((r) => r.name !== WHOLESALE) : [];
  const prevRev = (r: { prev_revenue?: number; prev_aov: number; prev_orders: number }) => (has(r.prev_revenue) ? r.prev_revenue : r.prev_aov * r.prev_orders);
  const dt = dec.length ? dec.reduce((a, r) => ({ orders: a.orders + r.orders, rev: a.rev + r.revenue, qty: a.qty + r.qty_per_order * r.orders, pOrders: a.pOrders + r.prev_orders, pRev: a.pRev + prevRev(r) }), { orders: 0, rev: 0, qty: 0, pOrders: 0, pRev: 0 }) : null;
  const aov = dt && dt.orders ? dt.rev / dt.orders : null, pAov = dt && dt.pOrders ? dt.pRev / dt.pOrders : null;
  const mtd = sd ? { rev: sd.mtd_sales, pct: sd.mtd_pct } : sales?.mtd ? { rev: sales.mtd.rev, pct: sales.mtd.vs_prev_pct } : null;

  // ── 큰 숫자 칸 + 최근 14일 ──
  const kpis: Tile[] = [];
  if (!rt) kpis.push({ k: "소매 매출", v: "매출 없음" });
  else {
    kpis.push({ k: "소매 매출", v: man(rt.rev), d: delta(rt.vs_base_pct), s: `4주 ${wd} 평균 대비` });
    if (dt) kpis.push({ k: "주문", v: `${num(dt.orders)}건`, d: delta(pc(dt.orders, dt.pOrders)), s: `지난주 ${wd} 대비` });
    else kpis.push({ k: "주문", v: `${num(rt.orders)}건` });
    if (aov != null) kpis.push({ k: "객단가 (원)", v: num(aov), d: delta(pAov != null ? pc(aov, pAov) : null), s: `지난주 ${wd} 대비` });
    else kpis.push({ k: "객단가 (원)", v: num(rt.aov) });
    if (mtd) kpis.push({ k: "이번달 누적", v: man(mtd.rev), d: delta(mtd.pct), s: "지난달 같은 기간 대비" });
  }
  const roasOf = (name: string, m: { ok: boolean; roas: number | null; purchases?: number | null } | undefined, unconfirmed = false) =>
    !m ? null : !m.ok ? `${name} 조회 실패` : unconfirmed ? `${name} 미확정` : `${name} ${x2(m.roas)}`;
  const roasTxt = [roasOf("메타", ads.meta), roasOf("네이버", ads.naver, !!ads.naver?.ok && ads.naver.purchases == null)].filter(Boolean).join(", ");
  if (has(ads.spend_ex_vat_total)) kpis.push({ k: "광고비", v: man(ads.spend_ex_vat_total), s: roasTxt ? `ROAS ${roasTxt}` : "" });
  const urgent = now?.urgent_top?.[0];
  if (now) kpis.push({ k: "재고 없음", v: `${num(now.soldout)}개`, red: now.soldout > 0, s: [`부족 ${num(now.short)}개`, urgent && has(urgent.days) ? `가장 급한 품목 ${urgent.days}일` : ""].filter(Boolean).join(", ") });
  const tr = ready && Array.isArray(sales.trend) && sales.trend.length ? sales.trend : null;
  const trend: Bars | null = tr ? { k: "bars", title: "소매 매출, 최근 14일 (만 원)", vals: tr.map((p) => N(p.rev) / 1e4), labs: dayLabels(tr.map((p) => p.d)), fmt: "num" } : null;

  // ── 분야 ──
  const sections: Section[] = [];
  const push = (s: Section | null) => { if (s) sections.push(s); };

  // 매출
  push((() => {
    if (!rt) return { id: "sales", title: "매출", lead: sales?.note || "소매 매출이 아직 올라오지 않았습니다.", toc: "매출 없음", rows: [] };
    const chs = sales.channels ?? [], w = sales.wholesale;
    const maxRev = Math.max(1, ...chs.map((c) => c.rev), w?.rev ?? 0);
    const allRev = rt.rev + (w?.rev ?? 0), allBase = rt.base_avg_rev + (w?.base_avg_rev ?? 0);
    const rows: Row[] = [];
    const chRows: Cell[][] = chs.map((c) => [{ v: c.channel, bar: (c.rev / maxRev) * 100 }, B(man(c.rev)), man(c.base_avg_rev), pctSeg(c.vs_base_pct)]);
    const total = [chRows.length];
    chRows.push([{ v: B("소매 합계") }, B(man(rt.rev)), man(rt.base_avg_rev), pctSeg(rt.vs_base_pct)]);
    if (w) {
      const wp = pc(w.rev, w.base_avg_rev);
      chRows.push([{ v: WHOLESALE, bar: (w.rev / maxRev) * 100 }, B(man(w.rev)), man(w.base_avg_rev), wp == null ? DASH : GRAY(pctText(wp))]); // 도매는 날마다 들쭉날쭉 — 색으로 판정하지 않는다
      total.push(chRows.length);
      chRows.push([{ v: B("전체") }, B(man(allRev)), man(allBase), pctSeg(pc(allRev, allBase))]);
    }
    rows.push({ title: "채널별 매출", sub: `어제, 4주 ${wd} 평균 대비`, blocks: [{ k: "table", heads: ["채널", "어제", "4주 평균", "증감"], rows: chRows, total, bar: true }] });
    if (dec.length && dt) {
      const ordRow = (n: Rich, ord: number, pOrd: number, qpo: number): Cell[] => [n, two(B(`${num(ord)}건`), `주문당 ${qpo.toFixed(1)}개`), `${num(pOrd)}건`, pctSeg(pc(ord, pOrd))];
      const aovRow = (n: Rich, a: number, p: number): Cell[] => [n, B(num(a)), p ? num(p) : DASH, pctSeg(p ? pc(a, p) : null)];
      rows.push([
        { title: "주문 수", sub: `지난주 ${wd} 대비`, blocks: [{ k: "table", heads: ["채널", "주문", "지난주", "증감"], rows: [...dec.map((r) => ordRow(r.name, r.orders, r.prev_orders, r.qty_per_order)), ordRow(B("소매 합계"), dt.orders, dt.pOrders, dt.orders ? dt.qty / dt.orders : 0)], total: [dec.length] }] },
        { title: "객단가 (원)", sub: `지난주 ${wd} 대비`, blocks: [{ k: "table", heads: ["채널", "객단가", "지난주", "증감"], rows: [...dec.map((r) => aovRow(r.name, r.aov, r.prev_aov)), aovRow(B("소매 합계"), aov ?? 0, pAov ?? 0)], total: [dec.length] }] },
      ]);
    }
    if (sd) {
      const both = sd.new_cust + sd.repeat_cust, neuPct = both ? Math.round((sd.new_cust / both) * 100) : 0;
      const cum: Card = { title: "누적", sub: "도매 포함", blocks: [{ k: "table", heads: null, rows: [
        ["이번달 누적", [B(man(sd.mtd_sales)), " ", pctSeg(sd.mtd_pct)]], ["지난달 같은 기간", man(sd.mtd_prev_sales)],
        ["월말 예상", [B(man(sd.month_runrate)), " ", pctSeg(sd.month_rr_pct)]], ["지난달 전체", man(sd.prev_month_sales)],
        ["올해 누적", [B(man(sd.ytd_sales)), " ", pctSeg(sd.ytd_pct)]], ["작년 같은 기간", man(sd.ytd_prev_sales)],
        ["연말 예상", [B(man(sd.year_runrate)), " ", pctSeg(sd.year_rr_pct)]], ["작년 전체", man(sd.last_year_sales)],
      ] }] };
      const mix: Block[] = [];
      if (both) mix.push({ k: "split", a: neuPct, b: 100 - neuPct, text: [`신규 ${num(sd.new_cust)}명 `, B(`${neuPct}%`), { t: "  |  ", c: "faint" }, `재구매 ${num(sd.repeat_cust)}명 `, B(`${100 - neuPct}%`)] });
      mix.push({ k: "table", heads: null, rows: [
        ...(sd.unclassified_orders > 0 ? [["신규·재구매 미분류", two(`${num(sd.unclassified_orders)}건`, man(sd.unclassified_revenue))] as Cell[]] : []),
        ["최고 주문", two(B(`${num(sd.max_order)}원`), sd.max_order_codes ? `품목코드 ${sd.max_order_codes}` : " ")],
        ["최저 주문", two(B(`${num(sd.min_order)}원`), sd.min_order_codes ? `품목코드 ${sd.min_order_codes}` : " ")],
        ["이번달 주문", two([B(`${num(sd.mtd_orders)}건`), " ", pctSeg(pc(sd.mtd_orders, sd.mtd_prev_orders))], `지난달 같은 기간 ${num(sd.mtd_prev_orders)}건`)],
        ["이번달 객단가", two([B(`${num(sd.mtd_aov)}원`), " ", pctSeg(pc(sd.mtd_aov, sd.mtd_prev_aov))], `지난달 같은 기간 ${num(sd.mtd_prev_aov)}원`)],
      ] });
      rows.push([cum, { title: "주문 구성", sub: "어제", blocks: mix }]);
      const dim = daysInMonth(f.date), run = (m: number) => (sd.day > 0 ? (m / sd.day) * dim : 0);
      const cs = Object.values(sd.channel_summary ?? {}).filter((c) => c.month > 0 || c.prev_month > 0).sort((a, b) => b.month - a.month);
      const mRow = (n: Rich, m: number, rr: number, pm: number): Cell[] => [n, B(man(m)), two(man(rr), `지난달 ${man(pm)}`), pctSeg(pc(rr, pm))];
      if (cs.length) rows.push({ title: "채널별 이번달", sub: `1일부터 ${sd.day}일까지`, blocks: [{ k: "table", heads: ["채널", "누적", "월말 예상", "증감"], rows: [...cs.map((c) => mRow(c.name, c.month, run(c.month), c.prev_month)), mRow(B("전체"), sd.mtd_sales, sd.month_runrate, sd.prev_month_sales)], total: [cs.length] }] });
    }
    const movers = chs.filter((c) => c.base_avg_rev >= 300000 && has(c.vs_base_pct) && Math.abs(c.vs_base_pct) >= 10);
    const down = [...movers].filter((c) => (c.vs_base_pct as number) < 0).sort((a, b) => (a.vs_base_pct as number) - (b.vs_base_pct as number))[0];
    const up = [...movers].filter((c) => (c.vs_base_pct as number) > 0).sort((a, b) => (b.vs_base_pct as number) - (a.vs_base_pct as number))[0];
    const lead = [
      `소매 ${man(rt.rev)}${w ? `, 도매 ${man(w.rev)}` : ""}.`,
      down || up ? `4주 ${wd} 평균 대비 ${[down ? `${down.channel} ${pctText(down.vs_base_pct as number)}` : "", up ? `${up.channel} ${pctText(up.vs_base_pct as number)}` : ""].filter(Boolean).join(", ")}.` : "",
      mtd && has(mtd.pct) ? `이번달 누적은 지난달 같은 기간보다 ${Math.abs(mtd.pct).toFixed(1)}% ${mtd.pct >= 0 ? "많습니다" : "적습니다"}.` : "",
      !sd && f.sales_daily_note ? `주문·누적 집계를 만들지 못했습니다 (${f.sales_daily_note}).` : "",
    ].filter(Boolean).join(" ");
    return { id: "sales", title: "매출", lead, toc: [`소매 ${man(rt.rev)}, 4주 평균 대비 `, pctSeg(rt.vs_base_pct), w ? `. 도매 ${man(w.rev)}` : ""], rows };
  })());

  // 상품
  push((() => {
    const top = ready ? (sales.top_skus ?? []).filter((s) => s.rev > 0).slice(0, 10) : [];
    if (!rt || !top.length) return null;
    const rows: Row[] = [];
    rows.push({ title: "어제 많이 팔린 상품", sub: `소매 Top ${top.length}, 4주 ${wd} 평균 대비`, blocks: [{ k: "table", heads: ["상품", "수량", "매출", "평균 대비"], bar: true,
      rows: top.map((s, i) => [{ v: [GRAY(String(i + 1)), `  ${s.name}`], bar: (s.rev / top[0].rev) * 100 }, `${num(s.qty)}개`, two(B(man(s.rev)), rt.rev > 0 ? `${((s.rev / rt.rev) * 100).toFixed(1)}%` : "-"), pctSeg(s.vs_base_pct)]) }] });
    const move = (rank: number, prev: number | null): Rich => (prev == null ? GRAY("새로 진입") : prev === rank ? DASH : prev > rank ? { t: `${prev - rank} 상승`, c: "up" } : { t: `${rank - prev} 하락`, c: "dn" });
    const mt = !o.noMonthTop && sd?.month_top10?.length ? sd.month_top10 : null;
    const monthCard: Card | null = mt ? { title: `이번달 누적 Top ${mt.length}`, sub: "순위는 지난달 같은 기간 대비", blocks: [{ k: "table", heads: ["상품", "누적", "순위"], rows: mt.map((s) => [[GRAY(String(s.rank)), `  ${s.label || s.name}`], B(man(s.revenue)), move(s.rank, s.prev_rank)]) }] } : null;
    const odd = sales.movers ?? [];
    const oddCard: Card | null = odd.length ? { title: "평소와 크게 다른 상품", sub: `4주 ${wd} 평균 대비`, blocks: [{ k: "table", heads: ["상품", "어제", "평균", "증감"], rows: odd.map((s) => [s.name, B(man(s.rev)), man(s.base_avg_rev), pctSeg(s.vs_base_pct)]) }] } : null;
    if (monthCard && oddCard) rows.push([monthCard, oddCard]); else if (monthCard) rows.push(monthCard); else if (oddCard) rows.push(oddCard);
    const based = top.filter((s) => s.base_avg_rev > 0 && has(s.vs_base_pct));
    const hi = [...based].sort((a, b) => (b.vs_base_pct as number) - (a.vs_base_pct as number))[0], lo = [...based].sort((a, b) => (a.vs_base_pct as number) - (b.vs_base_pct as number))[0];
    const hiOk = hi && (hi.vs_base_pct as number) >= 30, loOk = lo && lo !== hi && (lo.vs_base_pct as number) <= -15;
    const share5 = rt.rev > 0 ? (top.slice(0, 5).reduce((a, s) => a + s.rev, 0) / rt.rev) * 100 : null;
    const lead = [
      hiOk ? `Top ${top.length} 가운데 평균보다 가장 많이 팔린 상품은 ${hi.name} (${pctText(hi.vs_base_pct as number)}).` : "",
      loOk ? `가장 많이 줄어든 상품은 ${lo.name} (${pctText(lo.vs_base_pct as number)}).` : "",
      share5 != null ? `상위 ${Math.min(5, top.length)}개가 소매 매출의 ${share5.toFixed(1)}%입니다.` : "",
    ].filter(Boolean).join(" ");
    const toc: Rich = hiOk || loOk ? [hiOk ? [`${hi.name} `, pctSeg(hi.vs_base_pct)] : [], hiOk && loOk ? ", " : "", loOk ? [`${lo.name} `, pctSeg(lo.vs_base_pct)] : []].flat()
      : [`1위 ${top[0].name} ${man(top[0].rev)}`];
    return { id: "items", title: "상품", lead, toc, rows };
  })());

  // 광고 — 판정 색 없음
  push((() => {
    const m = ads.meta, n = ads.naver;
    if (!m && !n) return null;
    const mk = m?.ok ? m : null, nk = n?.ok ? n : null;
    const cols = (a: Cell, b: Cell): Cell[] => [...(m ? [mk ? a : "조회 실패"] : []), ...(n ? [nk ? b : "조회 실패"] : [])];
    const won1 = (v: number | null | undefined) => (has(v) ? `${num(v)}원` : "-");
    const rows: Row[] = [];
    const media: Card = { title: "매체별", sub: "어제. 작은 글자는 직전 7일, 네이버 지출은 부가세 포함", blocks: [{ k: "table", heads: ["지표", ...(m ? ["메타"] : []), ...(n ? ["네이버"] : [])], rows: [
      ["지출", ...cols(two(B(man(mk?.spend ?? 0)), `하루 평균 ${man((mk?.prev_spend ?? 0) / 7)}`), two(B(man(nk?.cost_vat_incl ?? 0)), `하루 평균 ${man((nk?.prev_cost ?? 0) / 7)}`))],
      ["노출", ...cols(num(mk?.impressions ?? 0), num(nk?.imp ?? 0))],
      ["클릭", ...cols(num(mk?.clicks ?? 0), num(nk?.clicks ?? 0))],
      ["CTR", ...cols(pctS(mk?.ctr), pctS(nk?.ctr))],
      ["CPC", ...cols(won1(mk?.cpc), won1(nk?.cpc))],
      ["구매", ...cols(`${num(mk?.purchases ?? 0)}건`, nk?.purchases == null ? "미확정" : `${num(nk.purchases)}건`)],
      ["CPA", ...cols(won1(mk?.cpa), nk && has(nk.purchases) && nk.purchases > 0 ? won1(nk.cost_vat_incl / nk.purchases) : "-")],
      ["구매액", ...cols(man(mk?.value ?? 0), nk?.purchase_sales == null ? "미확정" : man(nk.purchase_sales))],
      ["ROAS", ...cols(two(B(x2(mk?.roas)), has(mk?.prev_roas) ? `직전 7일 ${x2(mk?.prev_roas)}` : " "), nk?.purchases == null ? "미확정" : B(x2(nk.roas)))],
    ] }] };
    const mt = mk?.trend ?? null, nt = nk?.trend ?? null;
    const flow: Block[] = [];
    const cap = (name: string, d: { trend: string; streak: number } | undefined) => ({ name, state: d && d.trend !== "-" ? d.trend : "방향 없음", rest: d && Math.abs(d.streak) >= 3 ? `, ${Math.abs(d.streak)}일 연속 ${d.streak > 0 ? "상승" : "하락"}` : "" });
    if (mt) flow.push({ k: "bars", small: true, fmt: "x2", vals: mt.points.map((p) => p.roas), cap: cap("메타 ROAS", mt.dirs?.roas), ...(nt ? {} : { labs: dayLabelsMd(mt.points.map((p) => p.b)) }) });
    if (nt) flow.push({ k: "bars", small: true, fmt: "x2", vals: nt.points.map((p) => p.roas_all), cap: cap("네이버 전환 ROAS", nt.dirs?.roas_all), labs: dayLabelsMd(nt.points.map((p) => p.b)) });
    const dir = (d: { trend: string } | undefined) => (d && d.trend !== "-" ? d.trend : "-");
    const dirRows: Cell[][] = [...(mt ? [["메타 지출", dir(mt.dirs?.spend)], ["메타 CTR", dir(mt.dirs?.ctr)]] : []), ...(nt ? [["네이버 광고비", dir(nt.dirs?.cost)], ["네이버 CTR", dir(nt.dirs?.ctr)]] : [])];
    if (dirRows.length) flow.push({ k: "table", heads: null, rows: dirRows });
    if (flow.length && !o.noAdTrend) rows.push([media, { title: "최근 14일 흐름", sub: "ROAS", blocks: flow, mailOnly: true }]);
    else rows.push(media);
    type Camp = { name: string; med: string; spend: number; ex: number; ctr: number | null; buy: number | null; cpa: number | null; roas: number | null; sub: string };
    const camps: Camp[] = [
      ...(mk?.campaigns ?? []).filter((c) => c.spend > 0).map((c): Camp => ({ name: c.name, med: "메타", spend: c.spend, ex: c.spend, ctr: c.ctr, buy: c.purchases, cpa: c.cpa, roas: c.roas, sub: has(c.prev_roas) ? `직전 ${x2(c.prev_roas)}` : "" })),
      ...(nk?.campaigns ?? []).filter((c) => c.cost_vat_incl > 0 || c.imp > 0).map((c): Camp => ({ name: c.name, med: "네이버", spend: c.cost_vat_incl, ex: c.cost_vat_incl / 1.1, ctr: c.ctr, buy: c.purchases, cpa: c.cpa, roas: c.roas, sub: has(c.avg_rank) ? `순위 ${c.avg_rank.toFixed(1)}` : "" })),
    ].sort((a, b) => b.ex - a.ex);
    const shown = o.campLimit ? camps.slice(0, o.campLimit) : camps;
    if (shown.length) {
      const maxEx = Math.max(1, shown[0].ex);
      const blocks: Block[] = [{ k: "table", heads: ["캠페인", "지출", "구매", "ROAS"], bar: true, rows: shown.map((c) => [
        { v: [`${c.name} `, { t: c.med, c: "sub", s: true }], bar: (c.ex / maxEx) * 100 },
        two(B(man(c.spend)), `CTR ${pctS(c.ctr)}`),
        c.buy == null ? "미확정" : two(`${num(c.buy)}건`, has(c.cpa) ? `CPA ${num(c.cpa)}` : " "),
        two(B(x2(c.roas)), c.sub || " "),
      ]) }];
      if (shown.length < camps.length) blocks.push({ k: "note", lines: [`지출이 적은 ${camps.length - shown.length}개는 업무도우미 종합 리포트에서 볼 수 있습니다.`] });
      rows.push({ title: "캠페인", sub: "지출 많은 순. ROAS 아래는 메타 직전 7일, 네이버 평균 순위", blocks, mailOnly: true });
    }
    const fails = [m && !m.ok ? "메타 조회 실패" : "", n && !n.ok ? "네이버 조회 실패" : ""].filter(Boolean).join(", ");
    const c0 = camps[0];
    const lead = [
      has(ads.spend_ex_vat_total) ? `지출 ${man(ads.spend_ex_vat_total)} (부가세 제외).` : "",
      roasTxt ? `ROAS ${roasTxt}.` : "",
      c0 ? `지출이 가장 큰 캠페인은 ${c0.med} '${c0.name}' (${man(c0.spend)}, ROAS ${x2(c0.roas)}).` : "",
      fails ? `${fails}.` : "",
    ].filter(Boolean).join(" ");
    return { id: "ads", title: "광고", lead, toc: [has(ads.spend_ex_vat_total) ? `지출 ${man(ads.spend_ex_vat_total)}. ` : "", roasTxt ? `ROAS ${roasTxt}` : fails], rows };
  })());

  // 재고 — '부족'은 검정, 빨강은 재고 없음과 마감 지남에만
  push((() => {
    if (!f.inventory) return null;
    if (!now) return { id: "stock", title: "재고", lead: f.inventory.note || "재고를 집계하지 못했습니다.", toc: f.inventory.ok ? "지금 기준 재고 없음" : "집계 실패", rows: [] };
    const rows: Row[] = [];
    const today = now.at.slice(0, 10);
    if (now.watch.length) rows.push({ title: "주의 품목", sub: "소매 재고, 리포트를 만든 시각 기준", mailOnly: true, blocks: [{ k: "table", heads: ["품목", "현재고", "남은 날", "입고 예정"], rows: now.watch.map((w) => [
      two(w.name, `하루 ${num(w.daily)}개 판매`), B(num(w.stock)),
      w.state === "재고 없음" ? RED("재고 없음") : w.days == null ? DASH : w.days <= 3 ? B(`${w.days}일`) : `${w.days}일`,
      w.inbound > 0 ? two(`${num(w.inbound)}개`, w.due ? (w.due < today ? { t: `${md(w.due)} 지남`, c: "red" } : md(w.due)) : " ") : DASH,
    ]) }] });
    const coming: Card = { title: "오는 중", sub: "열린 제조사 요청서", blocks: [{ k: "table", heads: null, rows: [
      ["입고 예정 합계", B(`${num(now.inbound_total)}개`)],
      ["그중 마감 지남", now.inbound_overdue > 0 ? RED(`${num(now.inbound_overdue)}개`) : "0개"],
      ["마감 지난 요청서", now.overdue_requests == null ? DASH : B(`${num(now.overdue_requests)}건`)],
      ...(urgent ? [["가장 급한 품목", two(B(urgent.name), has(urgent.days) ? `남은 재고 ${urgent.days}일분` : " ")] as Cell[]] : []),
    ] }] };
    const fl = (f.inventory.flow?.cur ?? []).filter((r) => r.qty > 0);
    const flowCard: Card | null = fl.length ? { title: "어제 입출고", sub: "완료된 것", blocks: [{ k: "table", heads: ["구분", "수량", "품목", "금액"], rows: fl.map((r) => [r.kind, B(num(r.kind === "조정" ? r.net : r.qty)), `${num(r.items)}종`, r.cost > 0 ? man(r.cost) : DASH]) }] } : null;
    rows.push(flowCard ? [coming, flowCard] : coming);
    if (f.inventory.note) rows.push({ title: "", blocks: [{ k: "note", lines: [`주의: ${f.inventory.note}`] }], mailOnly: true });
    const lead = `재고 없음 ${num(now.soldout)}개, 부족 ${num(now.short)}개입니다. 오는 중인 입고는 ${num(now.inbound_total)}개${now.inbound_overdue > 0 ? `이고, 그중 ${num(now.inbound_overdue)}개는 마감이 지났습니다.` : "입니다."}`;
    return { id: "stock", title: "재고", lead, toc: [now.soldout > 0 ? RED(`재고 없음 ${num(now.soldout)}개`) : "재고 없음 0개", `, 부족 ${num(now.short)}개`, now.overdue_requests ? `, 마감 지난 요청서 ${num(now.overdue_requests)}건` : ""], rows };
  })());

  // CRM — 숫자는 report-crm.ts 가 모은 그대로
  push((() => {
    const c = f.crm;
    if (!c) return null;
    const rows: Row[] = [];
    if (c.ga) rows.push([
      { title: "", blocks: [{ k: "tiles", per: 2, list: [{ k: "발송", v: `${num(c.sent)}건`, s: " " }, { k: "클릭", v: `${num(c.clicks)}회`, s: c.avg_clicks ? `평소 하루 ${num(c.avg_clicks)}회` : " " }] }] },
      { title: "", blocks: [{ k: "tiles", per: 2, list: [{ k: "구매", v: `${num(c.purchases)}건`, s: " " }, { k: "매출", v: man(c.revenue), s: " " }] }] },
    ]);
    else rows.push({ title: "", blocks: [{ k: "tiles", per: 2, list: [{ k: "발송", v: `${num(c.sent)}건`, s: " " }, { k: "클릭", v: "-", s: "GA 를 읽지 못함" }] }] });
    const MARK: Record<string, Seg> = { up: { t: "평소보다 많음", c: "up", s: true }, down: { t: "평소보다 적음", c: "dn", s: true }, zero: { t: "유입 없음", c: "red", s: true }, star: { t: "주목 메시지", c: "sub", s: true } };
    if (c.rows.length) {
      const maxClk = Math.max(1, ...c.rows.map((r) => r.clicks));
      rows.push({ title: "메시지", sub: "평소와 크게 다른 메시지와 주목 메시지", blocks: [{ k: "table", heads: ["메시지", "발송", "클릭", "구매"], bar: true, rows: c.rows.map((r) => [
        { v: r.title, sub: MARK[r.kind], bar: (r.clicks / maxClk) * 100 },
        r.sent == null ? DASH : `${num(r.sent)}건`,
        c.ga ? two(r.clicks === 0 ? RED("0") : B(`${num(r.clicks)}회`), `평소 ${num(r.avg)}회`) : DASH,
        r.purchases > 0 ? two(`${num(r.purchases)}건`, man(r.revenue)) : DASH,
      ]) }] });
    }
    if (c.notes.length) rows.push({ title: "", blocks: [{ k: "note", lines: c.notes }] });
    const z = c.rows.find((r) => r.kind === "zero");
    const lead = [
      c.ga ? `발송 ${num(c.sent)}건, 클릭 ${num(c.clicks)}회, 구매 ${num(c.purchases)}건입니다.` : `발송 ${num(c.sent)}건입니다. 클릭과 구매는 세지 못했습니다.`,
      z ? `'${z.title}' 메시지는 ${num(z.sent ?? 0)}건을 보냈는데 유입이 없습니다.` : "",
    ].filter(Boolean).join(" ");
    return { id: "crm", title: "CRM", lead, toc: [`발송 ${num(c.sent)}건`, c.ga ? `, 클릭 ${num(c.clicks)}회` : "", z ? [`. ${z.title} 유입 `, RED("0")] : []].flat(), rows };
  })());

  // 정기배송 — 비중은 일일 매출 리포트가 쓰던 값 그대로(전체 매출 대비, sales-report.ts sub_share)
  push((() => {
    if (!sd) return null;
    const s = sd.subscription;
    if (!s) return sd.subscription_error ? { id: "sub", title: "정기배송", lead: `정기배송 수치를 모으지 못했습니다 (${sd.subscription_error}).`, toc: "집계 실패", rows: [] } : null;
    const diff = s.prev_active == null ? null : s.active - s.prev_active;
    const share = s.sub_share > 0 ? s.sub_share : null;
    const shareM = s.sub_share_month != null && s.sub_share_month > 0 ? s.sub_share_month : null;
    const rows: Row[] = [
      { title: "", blocks: [{ k: "tiles", per: 3, list: [
        { k: "이용중", v: `${num(s.active)}명`, d: diff == null || diff === 0 ? null : { t: `${diff > 0 ? "+" : ""}${num(diff)}`, tone: diff > 0 ? "up" : "dn" }, s: `일시정지 ${num(s.pause)}명` },
        { k: "어제 신규", v: `${num(s.new_cnt)}건`, s: `해지 ${num(s.cancel_cnt)}건, 재개 ${num(s.resume_cnt)}건` },
        { k: "어제 매출", v: man(s.sub_revenue), s: [share != null ? `전체의 ${share.toFixed(1)}%` : "", `주문 ${num(s.sub_orders)}건`].filter(Boolean).join(", ") },
      ] }] },
      { title: "이번달과 유지", sub: `${md(s.as_of)} 수집 기준`, blocks: [{ k: "table", heads: null, rows: [
        ...(s.sub_revenue_month != null ? [["이번달 정기배송 매출", two(B(man(s.sub_revenue_month)), shareM != null ? `전체의 ${shareM.toFixed(1)}%` : " ")] as Cell[]] : []),
        ["첫결제 전환", B(s.first_pay_rate)], ["3회차 도달", B(s.reach3_rate)], ["배송 주기", s.cycle_mix],
        ["이탈 누적", two(`${num(s.lost)}명`, `전체 ${num(s.total_members)}명`)],
      ] }] },
    ];
    const lead = [
      `이용중 ${num(s.active)}명${diff != null && s.prev_as_of ? `으로 ${md(s.prev_as_of)}보다 ${diff === 0 ? "변화가 없습니다" : `${num(Math.abs(diff))}명 ${diff > 0 ? "늘었습니다" : "줄었습니다"}`}.` : "입니다."}`,
      `어제 정기배송 매출은 ${wonWord(s.sub_revenue)}${share != null ? `으로 전체 매출의 ${share.toFixed(1)}%입니다.` : "입니다."}`,
    ].join(" ");
    return { id: "sub", title: "정기배송", lead, toc: `이용중 ${num(s.active)}명. 신규 ${num(s.new_cnt)}건, 해지 ${num(s.cancel_cnt)}건`, rows };
  })());

  // ── 결론 한 줄 — AI 글이 없으면 숫자만으로 ──
  const fallback = !rt ? `${dateWord(f.date)} 소매 매출이 아직 올라오지 않았습니다.`
    : has(rt.vs_base_pct) ? `어제 소매 매출은 ${wonWord(rt.rev)}으로 4주 ${wd} 평균보다 ${Math.abs(rt.vs_base_pct).toFixed(1)}% ${rt.vs_base_pct >= 0 ? "높았습니다" : "낮았습니다"}.`
    : `어제 소매 매출은 ${wonWord(rt.rev)}입니다.`;

  // ── 목차 — 분야마다 한 줄 ──
  const toc: DailyView["toc"] = [];
  if (ai.todo.length) {
    const cnt = new Map<string, number>();
    for (const t of ai.todo) if (t.area) cnt.set(t.area, (cnt.get(t.area) ?? 0) + 1);
    toc.push({ id: "todo", name: "오늘 확인할 것", line: `${ai.todo.length}건${cnt.size ? `. ${[...cnt].map(([a, n]) => `${a} ${n}`).join(", ")}` : ""}` });
  }
  if (ai.why.length) {
    const shortHead = (h: string) => { const w = h.split(/\s+/); while (w.length > 1 && /\d/.test(w[w.length - 1])) w.pop(); return w.join(" "); };
    const parts = ai.why.filter((x) => x.tag && x.pct != null).slice(0, 3);
    toc.push({ id: "why", name: "변화와 원인", line: parts.length ? parts.flatMap((x, i): Seg[] => [`${i ? ", " : ""}${shortHead(x.head)} `, pctSeg(x.pct)]) : `${ai.why.length}건` });
  }
  for (const s of sections) toc.push({ id: s.id, name: s.title, line: s.toc });

  return { date: f.date, dateLabel: `${dateWord(f.date)} (${f.weekday})`, ai: !!ai.summary || ai.todo.length > 0 || ai.why.length > 0, summary: ai.summary || fallback, toc, kpis, trend, todo: ai.todo, why: ai.why, sections };
}

// ── 날짜 글자 ──
const dateWord = (ymd: string) => `${Number(ymd.slice(5, 7))}월 ${Number(ymd.slice(8, 10))}일`;
const daysInMonth = (ymd: string) => new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)), 0)).getUTCDate();
// 막대 아래 날짜 — 세 칸마다와 마지막 칸만. 달이 바뀌는 자리와 첫 칸은 '12/3', 나머지는 날짜만.
function dayLabels(days: string[]): string[] {
  let month = "";
  return days.map((d, i) => {
    if (i % 3 !== 0 && i !== days.length - 1) return "";
    const m = d.slice(5, 7), day = String(Number(d.slice(8, 10)));
    const out = m !== month ? `${Number(m)}/${day}` : day;
    month = m;
    return out;
  });
}
// 같은 규칙을 'M/D' 글자(광고 추이의 구간 이름)에
function dayLabelsMd(labels: string[]): string[] {
  let month = "";
  return labels.map((l, i) => {
    if (i % 3 !== 0 && i !== labels.length - 1) return "";
    const [m, day] = l.split("/");
    const out = m !== month ? l : day ?? l;
    month = m;
    return out;
  });
}

// ── AI 에게 넘길 주문·누적·정기배송 요약(sales_daily) — 표는 코드가 그리므로 원인을 짚는 데 필요한 값만 ──
export function dailyStatsForAi(sd: DailyStats | null | undefined): Record<string, unknown> | null {
  if (!sd) return null;
  const dec = sd.decomp.filter((r) => r.name !== WHOLESALE);
  const s = sd.subscription;
  return {
    note: "주문·객단가 비교 = 지난주 같은 요일. 누적·예상은 도매 포함 전체. 표는 시스템이 붙인다.",
    orders_aov: dec.map((r) => ({ channel: r.name, orders: r.orders, prev_orders: r.prev_orders, aov: r.aov, prev_aov: r.prev_aov, qty_per_order: Math.round(r.qty_per_order * 10) / 10 })),
    mtd: { rev: sd.mtd_sales, prev_same_period: sd.mtd_prev_sales, vs_prev_pct: sd.mtd_pct == null ? null : Math.round(sd.mtd_pct * 10) / 10, orders: sd.mtd_orders, prev_orders: sd.mtd_prev_orders, aov: sd.mtd_aov, prev_aov: sd.mtd_prev_aov },
    month_end_forecast: { rev: Math.round(sd.month_runrate), prev_month_total: sd.prev_month_sales, vs_prev_month_pct: sd.month_rr_pct == null ? null : Math.round(sd.month_rr_pct * 10) / 10 },
    month_top10: sd.month_top10.map((t) => ({ rank: t.rank, name: t.label || t.name, rev: t.revenue, prev_rank: t.prev_rank })),
    subscription: s ? { active: s.active, prev_active: s.prev_active, prev_as_of: s.prev_as_of, pause: s.pause, new_cnt: s.new_cnt, cancel_cnt: s.cancel_cnt, resume_cnt: s.resume_cnt, rev: s.sub_revenue, orders: s.sub_orders } : null,
  };
}

// ── 화면용 글(report_md) ──
const mdSeg = (r: Rich): string => segs(r).map((s) => (typeof s === "string" ? s : s.b ? `**${s.t.trim()}**` : s.t)).join("").replace(/\s+/g, " ").trim();
const mdCell = (c: Cell): string => {
  const t = isCellObj(c) ? [mdSeg(c.v), c.sub && plain(c.sub).trim() ? `(${plain(c.sub).trim()})` : ""].filter(Boolean).join(" ") : mdSeg(c);
  return t.replace(/\|/g, "/") || "-";
};
function blockMd(b: Block): string[] {
  if (b.k === "table") {
    const heads = b.heads ?? ["항목", "값"];
    return [`| ${heads.join(" | ")} |`, `|${heads.map(() => "---").join("|")}|`, ...b.rows.map((r) => `| ${r.map(mdCell).join(" | ")} |`)];
  }
  if (b.k === "tiles") return b.list.map((t) => `- ${t.k}: **${t.v}**${[t.d?.t, t.s?.trim()].filter(Boolean).length ? ` (${[t.d?.t, t.s?.trim()].filter(Boolean).join(", ")})` : ""}`);
  if (b.k === "split") return [`- ${plain(b.text).replace(/\s+/g, " ").replace(" | ", " · ").trim()}`];
  if (b.k === "note") return b.lines.map((l) => `- ${l}`);
  return []; // 막대는 화면이 그래프로 그린다
}
function cardMd(c: Card): string[] {
  if (c.mailOnly) return [];
  const body = c.blocks.flatMap((b) => [...blockMd(b), ""]);
  if (!body.length) return [];
  return [...(c.title ? [`### ${c.title}${c.sub ? ` (${c.sub})` : ""}`] : []), ...body];
}
/** 일일 종합 리포트의 화면용 글. extras = 화면이 접기·그래프·배지로 그리는 기존 코드 표(광고 추이·캠페인 전체, 재고 주의 품목)와 CRM 구역 글. */
export function composeDailyMd(f: DailyFacts, aiMd: string | null | undefined, extras: { adMd?: string; invMd?: string; crmMd?: string } = {}): string {
  const v = buildDailyView(f, aiMd);
  const ai = parseAiParts(aiMd);
  const out: string[] = ["## 한 줄 요약", v.summary, ""];
  if (ai.todoMd.trim()) out.push("## 오늘 확인할 것", ai.todoMd, "");
  if (ai.whyMd.trim()) out.push("## 눈에 띄는 변화와 원인", ai.whyMd, "");
  const extraOf: Record<string, string | undefined> = { ads: extras.adMd, stock: extras.invMd };
  let crmDone = false;
  for (const s of v.sections) {
    if (s.id === "crm" && extras.crmMd?.trim()) { out.push(extras.crmMd.trim(), ""); crmDone = true; continue; } // report-crm.ts 의 글 그대로('## CRM' 헤딩 포함)
    out.push(`## ${s.title}`, s.lead, "");
    for (const r of s.rows) for (const c of Array.isArray(r) ? r : [r]) out.push(...cardMd(c));
    const ex = extraOf[s.id];
    if (ex?.trim()) out.push(ex.trim(), "");
  }
  if (!crmDone && extras.crmMd?.trim()) { // 자료 없이 글만 있는 경우(CRM 수치를 모으지 못했다는 한 줄) — 정기배송 앞에
    const at = out.findIndex((l) => l === "## 정기배송");
    if (at >= 0) out.splice(at, 0, extras.crmMd.trim(), ""); else out.push(extras.crmMd.trim(), "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}
