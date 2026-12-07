// 주요 지표 [페이지] 탭(2026-12-07) — 페이지별 방문에서 결제 완료까지의 흐름. 꼴과 주소 규칙은 board-pages-types.ts.
//  · 숫자는 GA4 에서 그때그때 받는다(고른 기간 통째로 — 사용자 수는 날마다 더할 수 없어 180일 묶음에 넣지 못한다).
//  · 받은 답은 b2b_settings kv `board_pages_cache` 한 칸에 그날 것만 모아 둔다(기간·페이지별, 60개까지). 같은 날 같은 기간을 다시 열면 GA 를 부르지 않는다.
//  · 흐름 = 닫힌 유입경로(그 페이지를 본 사용자 중 그 뒤에 다음 단계로 간 사용자).
//    상품 페이지의 '결제 완료' = 그 페이지를 본 사람 중 그 상품을 산 사람(2026-12-07 대표 확정 — 전에는 아무 주문이나 셌다. 가운데 장바구니·주문서 칸은 여전히 아무 상품).
//  · 정기배송은 GA 가 정기 주문서와 일반 주문서를 가르지 못한다 — 실제 신청 수와 유지는 카페24 수집 표(127)로 따로 센다.
import { supabaseAdmin } from "./supabase";
import { readKvSoft, mutateKv } from "./production-kv";
import { isGaConfigured, runGaReport, runGaFunnel, runGaFunnelTrend, type GaFilter, type GaFunnelStep, type GaMatch } from "./ga";
import { shiftDay, daysBetween } from "./board-types";
import { getTallyApiKey, tallyFetch } from "./voc-tally";
import { pageOf, pageRegex, escRe, PAGE_KEY_RE, SCROLL_EVENTS, FLOW_STEPS, PRODUCT_DASH_STEPS, OPT_STEP, OPT_AREAS, LANDING_SKIP, isProductKey, itemOf, defaultGoal, goalNames, tallyNames, type GroupDash, type PageRef, type PageRow, type PageList, type PageDetail, type PageAction, type SubFlow, type PFail, type PageGoal, type GoalStep } from "./board-pages-types";

const KV = "board_pages_cache";
const CACHE_MAX = 60;
const LIST_MAX = 40;          // 목록에 올리는 페이지 수(방문 많은 순) — 페이지마다 흐름을 한 번씩 받는다
const TOP_ACTIONS = 20, TOP_SOURCES = 8;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SUB_RE = "(/skin-skin[0-9]+)?/subscript/?";

export class PagesError extends Error { constructor(msg: string, public status = 400) { super(msg); this.name = "PagesError"; } }

const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const num = (v: unknown) => Number(v) || 0;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pfail = (e: unknown): PFail => ({ ok: false, error: errMsg(e).slice(0, 200) });

// ── 그날의 답 모음 ──
type Cache = { day: string; items: Record<string, { at: number; data: unknown }> };
async function cached<T>(key: string, force: boolean, build: () => Promise<T>): Promise<T> {
  const day = kstToday();
  if (!force) {
    const cur = (await readKvSoft<Cache>(KV)).value;
    const hit = cur && cur.day === day ? cur.items?.[key] : null;
    if (hit) return hit.data as T;
  }
  const data = await build();
  // 저장은 덤이다 — 실패해도 숫자는 돌려준다
  await mutateKv<Cache>(KV, (cur) => {
    const items = cur && cur.day === day ? { ...cur.items } : {};
    items[key] = { at: Date.now(), data };
    const keep = Object.entries(items).sort((a, b) => b[1].at - a[1].at).slice(0, CACHE_MAX);
    return { day, items: Object.fromEntries(keep) };
  }).catch((e) => console.warn("[board-pages] 저장 실패", errMsg(e)));
  return data;
}

function checkRange(from: string, to: string) {
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) throw new PagesError("기간이 올바르지 않습니다.");
  if (daysBetween(from, to) > 400) throw new PagesError("기간은 400일까지 볼 수 있습니다.");
  if (!isGaConfigured()) throw new PagesError("GA4 가 연결되지 않았습니다.", 503);
}

// 직전 같은 길이 기간(증감 표시용)
type Range = { from: string; to: string };
function prevRange(from: string, to: string): Range {
  const end = shiftDay(from, -1);
  return { from: shiftDay(end, -(daysBetween(from, to) - 1)), to: end };
}

// ── 흐름 ── 단계마다 사용자 수. 답의 '단계' 칸은 '1. 이름' 꼴이다
const ORDER_STEPS: GaFunnelStep[] = [
  { name: "s2", page_path: "/order/(basket|orderform)", page_match: "regex" },
  { name: "s3", page_path: "/order/orderform", page_match: "contains" },
  { name: "s4", page_path: "/order/order_result", page_match: "contains" },
];
async function funnelUsers(from: string, to: string, steps: GaFunnelStep[]): Promise<number[]> {
  const r = await runGaFunnel({ since: from, until: to, steps });
  const out = new Array<number>(steps.length).fill(0);
  for (const row of r.rows) {
    const i = parseInt(String(row["단계"] ?? ""), 10) - 1;
    if (i >= 0 && i < out.length) out[i] = num(row["사용자"]);
  }
  return out;
}
// 페이지의 흐름 단계 — 전환 기준을 정한 페이지는 방문 → (중간) → 전환(그 페이지에서 누른 자리나 그 상품의 결제),
//  아니면 결제 완료까지. 상품번호를 아는 페이지의 결제 완료는 그 상품이 든 구매다(itemOf).
function flowStepsOf(key: string, goal?: PageGoal | null): GaFunnelStep[] {
  const path = pageRegex(key);
  const first: GaFunnelStep = { name: "s1", page_path: path, page_match: "regex_full" };
  if (!goal) {
    const item = itemOf(key);
    return [first, ORDER_STEPS[0], ORDER_STEPS[1], item ? { name: "s4", item } : ORDER_STEPS[2]];
  }
  const click = (name: string, g: GoalStep): GaFunnelStep => ({ name, page_path: path, page_match: "regex_full", click: { area: g.area, label: g.label || null } });
  const last = goal.mid ? "s3" : "s2";
  return [first, ...(goal.mid ? [click("s2", goal.mid)] : []), goal.item ? { name: last, item: goal.item.id } : click(last, goal)];
}
const pageFlow = (key: string, from: string, to: string, goal?: PageGoal | null) => funnelUsers(from, to, flowStepsOf(key, goal));
// 상품 페이지의 '구매 창·옵션 선택' — 그 페이지에서 OPT_AREAS 중 하나라도 누른 사람. 흐름과 따로 세어 방문 다음 칸에 끼운다(OPT_STEP 주석)
const hasOpt = (key: string, goal?: PageGoal | null) => !goal && isProductKey(key);
const optSteps = (key: string): GaFunnelStep[] => { const path = pageRegex(key); return [{ name: "s1", page_path: path, page_match: "regex_full" }, { name: "s2", page_path: path, page_match: "regex_full", areas: OPT_AREAS }]; };
const optUsers = (key: string, from: string, to: string) => funnelUsers(from, to, optSteps(key)).then((r) => r[1]);
const withOpt = <T extends number[] | null>(steps: T, n: number | null): T => (steps && n != null ? ([steps[0], n, ...steps.slice(1)] as T) : steps);
// 단계 이름 — steps 와 길이가 같다
const namesOf = (goal: PageGoal | null | undefined, byTally: boolean, opt: boolean): string[] =>
  goal ? (byTally ? tallyNames(goal) : goalNames(goal)) : opt ? [FLOW_STEPS[0], OPT_STEP, ...FLOW_STEPS.slice(1)] : [...FLOW_STEPS];

// ── 전환 기준 ── b2b_settings kv 한 칸에 페이지 key → 기준. 읽지 못하면 기본 기준만으로 계산한다(화면은 계속 돈다)
//  칸의 값이 null 이면 '기본 기준이 있는 페이지를 화면에서 결제 완료로 되돌렸다'는 뜻이다.
const GOALS_KV = "board_pages_goals";
type Saved = Record<string, PageGoal | null>;
type Goals = { saved: Saved };
const AREA_RE = /^[A-Za-z0-9_.-]{1,60}$/;
async function readGoals(): Promise<Goals> {
  const v = (await readKvSoft<Saved>(GOALS_KV)).value;
  return { saved: v && typeof v === "object" && !Array.isArray(v) ? v : {} };
}
const goalOf = (g: Goals, key: string): PageGoal | null => (key in g.saved ? g.saved[key] : defaultGoal(key));
function cleanStep(v: unknown): GoalStep | null {
  const o = (v || {}) as { area?: unknown; label?: unknown };
  const area = String(o.area ?? "").trim(), label = String(o.label ?? "").trim();
  return AREA_RE.test(area) && label.length <= 120 ? { area, label } : null;
}
/** 전환 기준 저장 — goal 이 null 이면 '결제 완료'로 되돌린다. 로그인한 내부 직원 누구나(2026-12-07 대표) */
export async function saveGoal(key: string, input: unknown): Promise<PageGoal | null> {
  if (!PAGE_KEY_RE.test(key)) throw new PagesError("없는 페이지입니다.", 404);
  let goal: PageGoal | null = null;
  if (input != null) {
    const o = input as { mid?: unknown; tally?: { id?: unknown; name?: unknown } | null; item?: { id?: unknown; name?: unknown } | null };
    const iid = String(o.item?.id ?? "").trim();
    const item = /^\d{1,6}$/.test(iid) ? { id: iid, name: String(o.item?.name ?? "").trim().slice(0, 80) || iid } : null;
    const base = item ? { area: "purchase", label: item.id } : cleanStep(input);
    if (!base) throw new PagesError("전환 기준이 올바르지 않습니다.");
    const mid = o.mid ? cleanStep(o.mid) : null;
    const tid = String(o.tally?.id ?? "").trim();
    goal = { ...base, mid: mid && !(mid.area === base.area && mid.label === base.label) ? mid : null, tally: !item && /^[A-Za-z0-9_-]{1,40}$/.test(tid) ? { id: tid, name: String(o.tally?.name ?? "").trim().slice(0, 80) || tid } : null, item };
  }
  await mutateKv<Saved>(GOALS_KV, (cur) => {
    const next: Saved = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur } : {};
    if (goal) next[key] = goal; else if (defaultGoal(key)) next[key] = null; else delete next[key];
    return next;
  });
  return goal;
}
// 받아 둔 답의 이름표 — 기준이 바뀌면 다른 답이다
const sig = (v: unknown) => { const t = JSON.stringify(v ?? null); let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };

// 탈리 폼의 그 기간 제출 건수(완료된 제출) — 100건씩 30쪽까지.
//  날짜는 한국 날짜다(2026-12-07 대표: "한국 시각 기준으로"). 탈리에서 내려받은 엑셀의 시각은 국제 표준시라 9시간 늦게 적혀 있어, 엑셀로 세면 하루 경계가 오전 9시가 된다
//  (11/30~12/6 화면 39건 ↔ 엑셀 41건의 원인 — 화면이 맞다). 시작 시각은 하루 앞의 UTC 로 넉넉히 넘기고 아래에서 한국 날짜로 거른다.
const TALLY_PAGES = 30;
async function tallyCount(formId: string, from: string, to: string): Promise<{ count: number; truncated: boolean }> {
  const apiKey = await getTallyApiKey();
  if (!apiKey) throw new Error("탈리가 연결되지 않았습니다.");
  const start = encodeURIComponent(`${shiftDay(from, -1)}T00:00:00.000Z`);
  const seen = new Set<string>();
  for (let page = 1; page <= TALLY_PAGES; page++) {
    const json = await tallyFetch(`/forms/${encodeURIComponent(formId)}/submissions?filter=completed&limit=100&page=${page}&startDate=${start}`, apiKey);
    const list = (json.submissions || []) as { id?: string; submittedAt?: string }[];
    for (const s of list) {
      const t = Date.parse(String(s?.submittedAt || ""));
      if (!s?.id || !Number.isFinite(t)) continue;
      const day = new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
      if (day >= from && day <= to) seen.add(s.id);
    }
    if (!json.hasMore || list.length === 0) return { count: seen.size, truncated: false };
  }
  return { count: seen.size, truncated: true };
}
// 탈리 폼을 고른 페이지의 전환 = 탈리 제출 건수(2026-12-07 대표: "탈리 제출 건수로 바꿔서 진행") — 흐름의 마지막 칸을 그 건수로 바꾼다.
//  GA4 의 버튼 클릭은 추적을 막은 방문자를 못 잡아 실제 접수보다 적다(39건 ↔ 35명). 탈리를 받지 못하면 버튼 클릭 그대로 둔다.
const withTally = (steps: number[] | null, n: number | null): number[] | null => (steps && n != null ? [...steps.slice(0, -1), n] : steps);
const subSteps = (from: string, to: string) =>
  funnelUsers(from, to, [{ name: "s1", page_path: SUB_RE, page_match: "regex_full" }, { name: "s2", page_path: "/subscript-sm/", page_match: "contains" }, ORDER_STEPS[1], ORDER_STEPS[2]]);

// ── 묶음 대시보드 ── 그 묶음의 페이지 중 하나라도 본 사람의 흐름과 날짜별 추이. 주소 조건은 목록에 오른 페이지로 만든다.
//  상품 = 상품번호가 든 상세 주소 전부 + 목록의 그 밖 상품 주소. 랜딩 = 목록의 랜딩 주소(메인 '/' 은 뺀다 — 넣으면 메인 방문이 전부를 덮는다).
const SKIN = "(/skin-skin[0-9]+)?";
function groupRegex(group: "product" | "landing", keys: string[]): string | null {
  const plain = keys.filter((k) => k.startsWith("/") && k !== "/").map((k) => `${escRe(k)}(/|/index\\.html)?`);
  if (group === "product") return `${SKIN}(${["/product/[^/]+/[0-9]+(/.*)?", ...plain].join("|")})`;
  return plain.length ? `${SKIN}(${plain.join("|")})` : null;
}
//  상품 묶음은 맨 앞에 '사이트 방문'(아무 화면이나 본 사람)을 둔다 — 사이트에 온 사람 중 상품을 본 비율부터 보인다(PRODUCT_DASH_STEPS).
//  직전 같은 길이 기간의 단계별 사용자도 함께(증감 표시용 — 합계만, 날짜별은 받지 않는다).
//  상품 묶음은 '상품 조회' 다음에 '구매 창·옵션 선택'을 끼운다 — 따로 센 숫자다(사이트 방문 → 상품 조회 → 그 화면에서 누름). 받지 못하면 그 칸 없이 보인다.
async function groupDash(group: "product" | "landing", regex: string | null, from: string, to: string, prev: Range): Promise<GroupDash | null> {
  if (!regex) return null;
  type St = { page_path: string; page_match: GaMatch; areas?: string[] };
  const tail: St[] = [{ page_path: regex, page_match: "regex_full" }, { page_path: "/order/(basket|orderform)", page_match: "regex" }, { page_path: "/order/orderform", page_match: "contains" }, { page_path: "/order/order_result", page_match: "contains" }];
  const site: St = { page_path: "/.*", page_match: "regex_full" };
  const steps = group === "product" ? [site, ...tail] : tail;
  const optSt: St[] | null = group === "product" ? [site, tail[0], { ...tail[0], areas: OPT_AREAS }] : null;
  const named = (s: St[]) => s.map((x, i) => ({ name: `s${i + 1}`, ...x }));
  const [r, before, o, oBefore] = await Promise.all([
    runGaFunnelTrend({ since: from, until: to, steps }),
    funnelUsers(prev.from, prev.to, named(steps)).catch(() => null),
    optSt ? runGaFunnelTrend({ since: from, until: to, steps: optSt }).catch(() => null) : Promise.resolve(null),
    optSt ? funnelUsers(prev.from, prev.to, named(optSt)).then((x) => x[2]).catch(() => null) : Promise.resolve(null),
  ]);
  const days: string[] = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) days.push(d);
  const daily = r.totals.map((_, i) => days.map((d) => r.byDay[d]?.[i] ?? 0));
  const names: string[] = [...(group === "product" ? PRODUCT_DASH_STEPS : FLOW_STEPS)];
  if (!o) return { steps: r.totals, days, daily, names, prev: before };
  const at = 2;   // 사이트 방문 · 상품 조회 다음
  const ins = <T,>(a: T[], v: T) => [...a.slice(0, at), v, ...a.slice(at)];
  return { steps: ins(r.totals, o.totals[2]), days, daily: ins(daily, days.map((d) => o.byDay[d]?.[2] ?? 0)), names: ins(names, OPT_STEP), prev: before && oBefore != null ? ins(before, oBefore) : null };
}

// ── 목록 ── 방문이 잡힌 주소를 페이지로 묶고, 방문 많은 순으로 흐름을 받는다
async function buildList(from: string, to: string, goals: Goals): Promise<PageList> {
  const rep = await runGaReport({ since: from, until: to, dimensions: ["page_path"], metrics: ["sessions"], limit: 5000 });
  const [cP, cS] = rep.columns;
  const byKey = new Map<string, { ref: PageRef; sessions: number; top: number }>();
  for (const r of rep.rows) {
    const ref = pageOf(String(r[cP] || ""));
    if (!ref || LANDING_SKIP.has(ref.key)) continue;
    const s = num(r[cS]);
    const cur = byKey.get(ref.key);
    if (!cur) byKey.set(ref.key, { ref, sessions: s, top: s });
    else { cur.sessions += s; if (s > cur.top) { cur.top = s; cur.ref = ref; } }   // 이름·대표 주소는 방문이 가장 많은 주소의 것
  }
  // 문턱 = 30일에 방문 100(기간 길이에 비례, 최소 10) — 시험 주소·잘못 들어온 주소를 걸러 낸다
  const minSessions = Math.max(10, Math.round((100 * daysBetween(from, to)) / 30));
  //  정기배송 페이지는 몇 개 없어 문턱 없이 전부 올린다(2026-12-07 피드백: 방문이 적은 set-b 도 보이게)
  const picked = [...byKey.values()].filter((x) => x.ref.group === "sub" || x.sessions >= minSessions).sort((a, b) => b.sessions - a.sessions).slice(0, LIST_MAX);
  const rows: PageRow[] = [];
  let sub: number[] | null = null, subPrev: number[] | null = null, subSignups: number | null = null, subSignupsPrev: number | null = null;
  const dash: { product: GroupDash | null; landing: GroupDash | null } = { product: null, landing: null };
  // 묶음의 흐름은 결제까지의 흐름이다 — 전환 기준을 따로 정한 페이지(신청형)는 뺀다(넣으면 그 방문자가 구매 전환율을 끌어내린다)
  const keysOf = (g: string) => picked.filter((x) => x.ref.group === g && !goalOf(goals, x.ref.key)).map((x) => x.ref.key);
  const signupCount = (a: string, b: string) => runQ<{ n: number }>(`select count(*)::int as n from cafe24_subscriptions where created_date between '${a}' and '${b}'`).then((r) => num(r[0]?.n)).catch(() => null);
  // 직전 기간 — 페이지별로는 방문 수만(주소별 표 한 번). 흐름까지 받으면 호출이 두 배가 된다
  const prev = prevRange(from, to);
  const prevSessions = new Map<string, number>();
  let prevOk = false;
  const jobs: (() => Promise<void>)[] = [
    async () => { sub = await subSteps(from, to).catch(() => null); },
    async () => { subPrev = await subSteps(prev.from, prev.to).catch(() => null); },
    async () => { dash.product = await groupDash("product", groupRegex("product", keysOf("product")), from, to, prev).catch(() => null); },
    // 랜딩 묶음의 통합 흐름은 받지 않는다(2026-12-07 피드백: 목표가 다른 페이지를 합친 흐름은 뜻이 없다 — 페이지별 표만)
    async () => { [subSignups, subSignupsPrev] = await Promise.all([signupCount(from, to), signupCount(prev.from, prev.to)]); },
    async () => {
      const before = await runGaReport({ since: prev.from, until: prev.to, dimensions: ["page_path"], metrics: ["sessions"], limit: 5000 }).catch(() => null);
      if (!before) return;
      prevOk = true;
      for (const r of before.rows) { const ref = pageOf(String(r[before.columns[0]] || "")); if (ref) prevSessions.set(ref.key, (prevSessions.get(ref.key) || 0) + num(r[before.columns[1]])); }
    },
    // 페이지마다 흐름 한 번(상품 페이지는 '구매 창·옵션 선택'을 한 번 더 — 한 칸이 두 번 부른다)
    ...picked.map((x) => async () => {
      const key = x.ref.key, goal = goalOf(goals, key);
      const [ga, n, opt] = await Promise.all([
        pageFlow(key, from, to, goal).catch(() => null),
        goal?.tally ? tallyCount(goal.tally.id, from, to).then((t) => t.count).catch(() => null) : Promise.resolve(null),
        hasOpt(key, goal) ? optUsers(key, from, to).catch(() => null) : Promise.resolve(null),
      ]);
      const byTally = !!ga && n != null, withO = !!ga && opt != null;
      rows.push({ ...x.ref, sessions: x.sessions, steps: withOpt(withTally(ga, n), opt), names: namesOf(goal, byTally, withO), ...(goal ? { goal } : {}), ...(byTally ? { byTally: true } : {}) });
    }),
  ];
  const CHUNK = 4;   // 한 칸이 두 번까지 부른다 — 동시에 10개를 넘지 않게
  for (let i = 0; i < jobs.length; i += CHUNK) await Promise.all(jobs.slice(i, i + CHUNK).map((j) => j()));
  if (prevOk) for (const r of rows) r.prevSessions = prevSessions.get(r.key) || 0;
  rows.sort((a, b) => b.sessions - a.sessions);
  return { from, to, builtAt: new Date().toISOString(), minSessions, rows, sub, subPrev, subSignups, subSignupsPrev, prevFrom: prev.from, prevTo: prev.to, truncated: rep.truncated, dash };
}

// ── 페이지 하나 ── 흐름 + 그 페이지에서 일어난 일(스크롤·누른 자리·보인 구역) + 들어온 곳·기기·날짜별 방문
async function buildDetail(key: string, from: string, to: string, goal: PageGoal | null): Promise<PageDetail> {
  const on: GaFilter = { dimension: "page_path", match: "regex_full", value: pageRegex(key) };
  const base = { since: from, until: to, filter: on };
  const prev = prevRange(from, to);
  const flowSteps = flowStepsOf(key, goal);
  // '구매 창·옵션 선택'(상품 페이지) — 기기별로 한 번 받으면 합계 줄도 함께 온다. 직전 기간은 합계만
  const opt = hasOpt(key, goal);
  const [optDev, optPrev] = await Promise.all([
    opt ? runGaFunnel({ since: from, until: to, steps: optSteps(key), breakdown: "device" }).catch(() => null) : Promise.resolve(null),
    opt ? optUsers(key, prev.from, prev.to).catch(() => null) : Promise.resolve(null),
  ]);
  const [gaSteps, prevGa, tally, prevTally, prevDev, byDev, ev, daily, src, dev] = await Promise.all([
    pageFlow(key, from, to, goal),
    pageFlow(key, prev.from, prev.to, goal).catch(() => null),
    goal?.tally ? tallyCount(goal.tally.id, from, to).catch(pfail) : Promise.resolve(null),
    goal?.tally ? tallyCount(goal.tally.id, prev.from, prev.to).then((t) => t.count).catch(() => null) : Promise.resolve(null),
    runGaReport({ since: prev.from, until: prev.to, filter: on, dimensions: ["device"], metrics: ["sessions"], limit: 10 }).catch(() => null),
    runGaFunnel({ since: from, until: to, steps: flowSteps, breakdown: "device" }).catch(() => null),
    runGaReport({ ...base, dimensions: ["event_name"], extraDimension: "customEvent:sm_area", extraDimension2: "customEvent:sm_label", metrics: ["sessions", "event_count"], limit: 2000 }),
    runGaReport({ ...base, dimensions: ["date"], metrics: ["sessions"], limit: 500 }),
    runGaReport({ ...base, dimensions: ["source_medium"], metrics: ["sessions"], limit: 200 }),
    runGaReport({ ...base, dimensions: ["device"], metrics: ["sessions"], limit: 10 }),
  ]);
  const days: string[] = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) days.push(d);
  const idx = new Map(days.map((d, i) => [d, i]));
  const dailyOut = new Array<number>(days.length).fill(0);
  { const [cD, cS] = daily.columns; for (const r of daily.rows) { const i = idx.get(String(r[cD])); if (i != null) dailyOut[i] += num(r[cS]); } }

  const [cE, cA, cL, cS, cC] = ev.columns;
  const byEvent = new Map<string, number>();
  const acts = new Map<string, PageAction & { kind: string }>();
  const clean = (v: unknown) => { const s = String(v ?? "").trim(); return s === "(not set)" ? "" : s; };
  for (const r of ev.rows) {
    const e = String(r[cE] || ""), area = clean(r[cA]), label = clean(r[cL]);
    if (e !== "sm_click" && e !== "sm_view") { byEvent.set(e, (byEvent.get(e) || 0) + num(r[cS])); continue; }
    if (!area) continue;
    const k = `${e}\u0001${area}\u0001${label}`;
    const cur = acts.get(k);
    if (cur) { cur.sessions += num(r[cS]); cur.count += num(r[cC]); } else acts.set(k, { kind: e, area, label, sessions: num(r[cS]), count: num(r[cC]) });
  }
  const pick = (kind: string) => [...acts.values()].filter((a) => a.kind === kind).sort((a, b) => b.sessions - a.sessions).slice(0, TOP_ACTIONS).map(({ area, label, sessions, count }) => ({ area, label, sessions, count }));
  const devices = dev.rows.map((r) => ({ name: String(r[dev.columns[0]] || ""), sessions: num(r[dev.columns[1]]) })).filter((d) => d.sessions > 0);
  const sAll = src.rows.map((r) => ({ name: String(r[src.columns[0]] || "") || "(없음)", sessions: num(r[src.columns[1]]) })).sort((a, b) => b.sessions - a.sessions);
  const sources = sAll.slice(0, TOP_SOURCES), rest = sAll.slice(TOP_SOURCES).reduce((a, x) => a + x.sessions, 0);
  if (rest > 0) sources.push({ name: "기타", sessions: rest });
  // 기기별 흐름 — 답은 (단계, 기기) 한 줄씩. '합계' 줄은 뺀다
  const devFlow = new Map<string, number[]>();
  for (const row of byDev?.rows ?? []) {
    const i = parseInt(String(row["단계"] ?? ""), 10) - 1, name = String(row["기기"] ?? "");
    if (i < 0 || i >= flowSteps.length || !name || name === "합계") continue;
    let cur = devFlow.get(name);
    if (!cur) devFlow.set(name, (cur = new Array<number>(flowSteps.length).fill(0)));
    cur[i] = num(row["사용자"]);
  }
  // 둘째 단계('구매 창·옵션 선택')의 사용자 — 합계와 기기별
  let optAll: number | null = null;
  const optBy = new Map<string, number>();
  for (const row of optDev?.rows ?? []) {
    if (parseInt(String(row["단계"] ?? ""), 10) !== 2) continue;
    const name = String(row["기기"] ?? "");
    if (name === "합계") optAll = num(row["사용자"]); else if (name) optBy.set(name, num(row["사용자"]));
  }
  if (optDev && optAll == null) optAll = [...optBy.values()].reduce((a, b) => a + b, 0);
  const byDevice = [...devFlow.entries()].map(([name, s]) => ({ name, steps: withOpt(s, optAll != null ? optBy.get(name) ?? 0 : null) })).filter((d) => d.steps[0] > 0).sort((a, b) => b.steps[0] - a.steps[0]);
  const tallyN = tally && !("ok" in tally) ? tally.count : null, byTally = tallyN != null;
  const steps = withOpt(withTally(gaSteps, tallyN) ?? gaSteps, optAll);
  const prevSteps = byTally ? withTally(prevGa, prevTally) : prevGa;
  return {
    prev: { from: prev.from, to: prev.to, steps: optAll != null ? (prevSteps && optPrev != null ? withOpt(prevSteps, optPrev) : null) : prevSteps, sessions: prevDev ? prevDev.rows.reduce((a, r) => a + num(r[prevDev.columns[1]]), 0) : null },
    byDevice, goal, tally, byTally, names: namesOf(goal, byTally, optAll != null),
    key, from, to, builtAt: new Date().toISOString(), steps,
    sessions: devices.reduce((a, d) => a + d.sessions, 0) || dailyOut.reduce((a, b) => a + b, 0),
    days, daily: dailyOut,
    scroll: SCROLL_EVENTS.map(([, e]) => byEvent.get(e) || 0),
    clicks: pick("sm_click"), views: pick("sm_view"), sources, devices,
  };
}

// ── 정기배송 전체 흐름 ──
// 랜딩에 들어오기 직전 주소 → 화면 이름. 같은 랜딩 안에서 다시 그린 것은 세지 않는다(null)
function refName(url: string): string | null {
  const u = url.trim();
  if (!u) return "바로 들어옴";
  const m = /^https?:\/\/([^/?#]+)([^?#]*)/.exec(u);
  if (!m) return "그 밖";
  const host = m[1].toLowerCase(), path = m[2] || "/";
  if (/(^|\.)blog\.seamonster\.kr$/.test(host)) return "블로그";
  if (/(^|\.)seamonster\.kr$/.test(host)) {
    const p = path.replace(/^\/skin-skin\d+(?=\/)/, "");
    if (/^\/subscript\/?$/.test(p)) return null;
    if (p.startsWith("/order/basket")) return "장바구니";
    if (p === "/" || p === "/index.html") return "메인";
    if (/^\/buy\/?$/.test(p)) return "구매하기";
    if (p.startsWith("/product/")) return "상품 상세·목록";
    if (p.startsWith("/category/")) return "상품 상세·목록";
    if (p.startsWith("/myshop/")) return "마이쇼핑";
    if (p.startsWith("/subscript-sm/")) return "세트·골라담기";
    return "공식몰의 다른 화면";
  }
  if (/instagram/.test(host)) return "인스타그램";
  if (/facebook|fb\.com/.test(host)) return "페이스북";
  if (/naver/.test(host)) return "네이버";
  if (/google/.test(host)) return "구글";
  if (/kakao|daum/.test(host)) return "카카오·다음";
  return "그 밖";
}
async function runQ<T>(q: string): Promise<T[]> {
  const { data, error } = await supabaseAdmin().rpc("run_report", { q, p_limit: 5000 });
  if (error) throw new Error(`집계 실패: ${error.message}`);
  return (Array.isArray(data) ? data : []) as T[];
}
async function buildSub(from: string, to: string): Promise<SubFlow> {
  const days: string[] = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) days.push(d);
  const since12 = `${shiftDay(`${to.slice(0, 8)}01`, -335).slice(0, 8)}01`;   // 이번 달 포함 12달
  const before = prevRange(from, to);
  const prevSteps = await subSteps(before.from, before.to).catch(() => null);
  const [steps, ref, basket, signups, cohorts] = await Promise.all([
    subSteps(from, to),
    runGaReport({ since: from, until: to, filter: { dimension: "page_path", match: "regex_full", value: SUB_RE }, dimensions: ["page_referrer"], metrics: ["page_views"], limit: 1000 }),
    runGaReport({ since: from, until: to, filter: { dimension: "page_path", match: "contains", value: "/order/basket" }, dimensions: ["event_name"], extraDimension: "customEvent:sm_area", metrics: ["sessions", "event_count"], limit: 500 }),
    runQ<{ d: string; n: number }>(`select created_date::text as d, count(*)::int as n from cafe24_subscriptions where created_date between '${from}' and '${to}' group by 1`)
      .then((rows) => { const idx = new Map(days.map((d, i) => [d, i])); const daily = new Array<number>(days.length).fill(0); for (const r of rows) { const i = idx.get(String(r.d)); if (i != null) daily[i] += num(r.n); } return { days, daily }; })
      .catch(pfail),
    runQ<{ m: string; n: number; r2: number; r3: number; active: number }>(`
      with pay as (select subscription_id, count(*) filter (where coalesce(status, '') <> 'failed')::int as paid from cafe24_subscription_payments group by 1)
      select to_char(s.created_date, 'YYYY-MM') as m, count(*)::int as n,
             count(*) filter (where coalesce(p.paid, 0) >= 2)::int as r2, count(*) filter (where coalesce(p.paid, 0) >= 3)::int as r3,
             count(*) filter (where s.state = 'U')::int as active
      from cafe24_subscriptions s left join pay p on p.subscription_id = s.subscription_id
      where s.created_date >= '${since12}' and s.created_date <= '${to}' group by 1 order by 1 desc`)
      .then((rows) => rows.map((r) => ({ month: String(r.m), n: num(r.n), r2: num(r.r2), r3: num(r.r3), active: num(r.active) })))
      .catch(pfail),
  ]);
  const refs = new Map<string, number>();
  for (const r of ref.rows) { const name = refName(String(r[ref.columns[0]] || "")); if (name) refs.set(name, (refs.get(name) || 0) + num(r[ref.columns[1]])); }
  const banner = { sessions: 0, count: 0 };
  { const [cE, cA, cS, cC] = basket.columns; for (const r of basket.rows) if (r[cE] === "sm_click" && r[cA] === "subscribe") { banner.sessions += num(r[cS]); banner.count += num(r[cC]); } }
  // 첫 실데이터 확인용 한 줄(개인정보 없음 — 건수만)
  console.info("[board-pages] sub", from, to, JSON.stringify({ steps, banner, signups: "ok" in signups ? signups.error : signups.daily.reduce((a, b) => a + b, 0), cohorts: Array.isArray(cohorts) ? cohorts.slice(0, 6) : cohorts.error }));
  return { from, to, builtAt: new Date().toISOString(), steps, prevSteps, refs: [...refs.entries()].map(([name, views]) => ({ name, views })).sort((a, b) => b.views - a.views), banner, signups, cohorts };
}

// ── 밖에서 부르는 것 ──
export async function pageList(from: string, to: string, force = false): Promise<PageList> {
  checkRange(from, to);
  const goals = await readGoals();
  return cached(`L5|${from}|${to}|${sig(goals.saved)}`, force, () => buildList(from, to, goals));
}
export async function pageDetail(key: string, from: string, to: string, force = false): Promise<PageDetail> {
  checkRange(from, to);
  if (!PAGE_KEY_RE.test(key)) throw new PagesError("없는 페이지입니다.", 404);
  const goal = goalOf(await readGoals(), key);
  return cached(`D7|${key}|${from}|${to}|${sig(goal)}`, force, () => buildDetail(key, from, to, goal));
}
export async function subFlow(from: string, to: string, force = false): Promise<SubFlow> {
  checkRange(from, to);
  return cached(`S2|${from}|${to}`, force, () => buildSub(from, to));
}
