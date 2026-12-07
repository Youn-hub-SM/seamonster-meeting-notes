// 주요 지표 [페이지] 탭(2026-12-07) — 페이지별 방문에서 결제 완료까지의 흐름. 꼴과 주소 규칙은 board-pages-types.ts.
//  · 숫자는 GA4 에서 그때그때 받는다(고른 기간 통째로 — 사용자 수는 날마다 더할 수 없어 180일 묶음에 넣지 못한다).
//  · 받은 답은 b2b_settings kv `board_pages_cache` 한 칸에 그날 것만 모아 둔다(기간·페이지별, 60개까지). 같은 날 같은 기간을 다시 열면 GA 를 부르지 않는다.
//  · 흐름 = 닫힌 유입경로(그 페이지를 본 사용자 중 그 뒤에 다음 단계로 간 사용자). '결제 완료'는 그 상품의 구매가 아니라 그 사람의 주문 완료다.
//  · 정기배송은 GA 가 정기 주문서와 일반 주문서를 가르지 못한다 — 실제 신청 수와 유지는 카페24 수집 표(127)로 따로 센다.
import { supabaseAdmin } from "./supabase";
import { readKvSoft, mutateKv } from "./production-kv";
import { isGaConfigured, runGaReport, runGaFunnel, runGaFunnelTrend, type GaFilter, type GaFunnelStep, type GaMatch } from "./ga";
import { shiftDay, daysBetween } from "./board-types";
import { getTallyApiKey, tallyFetch } from "./voc-tally";
import { pageOf, pageRegex, escRe, PAGE_KEY_RE, SCROLL_EVENTS, FLOW_STEPS, PRODUCT_DASH_STEPS, type GroupDash, type PageRef, type PageRow, type PageList, type PageDetail, type PageAction, type SubFlow, type PFail, type PageGoal, type GoalStep } from "./board-pages-types";

const KV = "board_pages_cache";
const CACHE_MAX = 60;
const LIST_MAX = 40;          // 목록에 올리는 페이지 수(방문 많은 순) — 페이지마다 흐름을 한 번씩 받는다
const FUNNEL_CHUNK = 7;       // GA4 는 한 속성에 동시에 10개까지만 받는다(묶음 대시보드는 한 칸이 두 번 부른다)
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
// 페이지의 흐름 단계 — 전환 기준을 정한 페이지는 방문 → (중간) → 전환(그 페이지에서 누른 자리), 아니면 결제 완료까지
function flowStepsOf(key: string, goal?: PageGoal | null): GaFunnelStep[] {
  const path = pageRegex(key);
  const first: GaFunnelStep = { name: "s1", page_path: path, page_match: "regex_full" };
  if (!goal) return [first, ...ORDER_STEPS];
  const click = (name: string, g: GoalStep): GaFunnelStep => ({ name, page_path: path, page_match: "regex_full", click: { area: g.area, label: g.label || null } });
  return [first, ...(goal.mid ? [click("s2", goal.mid)] : []), click(goal.mid ? "s3" : "s2", goal)];
}
const pageFlow = (key: string, from: string, to: string, goal?: PageGoal | null) => funnelUsers(from, to, flowStepsOf(key, goal));

// ── 전환 기준 ── b2b_settings kv 한 칸에 페이지 key → 기준. 읽지 못하면 기준 없음으로 계산한다(화면은 계속 돈다)
const GOALS_KV = "board_pages_goals";
type Goals = Record<string, PageGoal>;
const AREA_RE = /^[A-Za-z0-9_.-]{1,60}$/;
async function readGoals(): Promise<Goals> {
  const v = (await readKvSoft<Goals>(GOALS_KV)).value;
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}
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
    const base = cleanStep(input);
    if (!base) throw new PagesError("전환 기준이 올바르지 않습니다.");
    const o = input as { mid?: unknown; tally?: { id?: unknown; name?: unknown } | null };
    const mid = o.mid ? cleanStep(o.mid) : null;
    const tid = String(o.tally?.id ?? "").trim();
    goal = { ...base, mid: mid && !(mid.area === base.area && mid.label === base.label) ? mid : null, tally: /^[A-Za-z0-9_-]{1,40}$/.test(tid) ? { id: tid, name: String(o.tally?.name ?? "").trim().slice(0, 80) || tid } : null };
  }
  await mutateKv<Goals>(GOALS_KV, (cur) => {
    const next: Goals = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur } : {};
    if (goal) next[key] = goal; else delete next[key];
    return next;
  });
  return goal;
}
// 받아 둔 답의 이름표 — 기준이 바뀌면 다른 답이다
const sig = (v: unknown) => { const t = JSON.stringify(v ?? null); let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };

// 탈리 폼의 그 기간 제출 건수(완료된 제출, 제출일은 한국 날짜) — 100건씩 30쪽까지
const TALLY_PAGES = 30;
async function tallyCount(formId: string, from: string, to: string): Promise<{ count: number; truncated: boolean }> {
  const apiKey = await getTallyApiKey();
  if (!apiKey) throw new Error("탈리가 연결되지 않았습니다.");
  // 시작 시각은 하루 앞의 UTC 로 넉넉히 넘기고 날짜는 아래에서 한국 날짜로 거른다 — '+09:00' 꼴로 넘겼더니 첫날 제출이 빠진 것으로 보인다(2026-12-07 대표: 23건 ↔ 24건)
  const start = encodeURIComponent(`${shiftDay(from, -1)}T00:00:00.000Z`);
  const seen = new Map<string, string>();   // 제출 ID → 제출 시각
  let fields = "";
  // 확인용 한 줄(2026-12-07 대표: 화면 23건 ↔ 탈리 22건) — 센 제출의 시각과 제출 한 건의 칸 이름만. 응답 내용·연락처는 남기지 않는다
  const done = (truncated: boolean) => {
    console.info("[board-pages] tally", formId, from, to, JSON.stringify({ count: seen.size, truncated, fields, at: [...seen.values()].sort().slice(0, 200) }));
    return { count: seen.size, truncated };
  };
  for (let page = 1; page <= TALLY_PAGES; page++) {
    const json = await tallyFetch(`/forms/${encodeURIComponent(formId)}/submissions?filter=completed&limit=100&page=${page}&startDate=${start}`, apiKey);
    const list = (json.submissions || []) as { id?: string; submittedAt?: string }[];
    if (!fields && list[0]) fields = Object.keys(list[0]).filter((k) => k !== "responses").join(",");
    for (const s of list) {
      const t = Date.parse(String(s?.submittedAt || ""));
      if (!s?.id || !Number.isFinite(t)) continue;
      const day = new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
      if (day >= from && day <= to) seen.set(s.id, String(s.submittedAt));
    }
    if (!json.hasMore || list.length === 0) { await tallyDiag(formId, from, to, apiKey, new Set(seen.keys())); return done(false); }
  }
  return done(true);
}
// 확인용(2026-12-07 대표: 화면 39건 ↔ 탈리 목록 41건, 모두 완료) — 거르지 않고 받은 제출을 앞뒤 하루씩 넓혀 시각·완료 여부만 남긴다. 원인을 찾으면 지운다
async function tallyDiag(formId: string, from: string, to: string, apiKey: string, counted: Set<string>): Promise<void> {
  try {
    const lo = Date.parse(`${shiftDay(from, -1)}T00:00:00+09:00`), hi = Date.parse(`${shiftDay(to, 2)}T00:00:00+09:00`);
    const out: string[] = [];
    let meta = "";
    for (let page = 1; page <= 5; page++) {
      const json = await tallyFetch(`/forms/${encodeURIComponent(formId)}/submissions?limit=100&page=${page}`, apiKey);
      if (page === 1) meta = JSON.stringify({ keys: Object.keys(json), total: json.totalNumberOfSubmissionsPerFilter ?? null });
      const list = (json.submissions || []) as { id?: string; submittedAt?: string; createdAt?: string; isCompleted?: boolean }[];
      for (const s of list) {
        const t = Date.parse(String(s.submittedAt || s.createdAt || ""));
        if (Number.isFinite(t) && t >= lo && t < hi) out.push(`${s.submittedAt ?? "-"}|${s.createdAt ?? "-"}|${s.isCompleted ? "done" : "part"}|${s.id && counted.has(s.id) ? "counted" : "no"}`);
      }
      if (!json.hasMore || list.length === 0) break;
    }
    console.info("[board-pages] tally-all", formId, from, to, meta, JSON.stringify(out.sort()));
  } catch (e) { console.warn("[board-pages] tally-all 실패", errMsg(e)); }
}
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
async function groupDash(group: "product" | "landing", regex: string | null, from: string, to: string, prev: Range): Promise<GroupDash | null> {
  if (!regex) return null;
  const tail: { page_path: string; page_match: GaMatch }[] = [{ page_path: regex, page_match: "regex_full" }, { page_path: "/order/(basket|orderform)", page_match: "regex" }, { page_path: "/order/orderform", page_match: "contains" }, { page_path: "/order/order_result", page_match: "contains" }];
  const steps = group === "product" ? [{ page_path: "/.*", page_match: "regex_full" as GaMatch }, ...tail] : tail;
  const [r, before] = await Promise.all([
    runGaFunnelTrend({ since: from, until: to, steps }),
    funnelUsers(prev.from, prev.to, steps.map((s, i) => ({ name: `s${i + 1}`, ...s }))).catch(() => null),
  ]);
  const days: string[] = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) days.push(d);
  return { steps: r.totals, days, daily: r.totals.map((_, i) => days.map((d) => r.byDay[d]?.[i] ?? 0)), names: [...(group === "product" ? PRODUCT_DASH_STEPS : FLOW_STEPS)], prev: before };
}

// ── 목록 ── 방문이 잡힌 주소를 페이지로 묶고, 방문 많은 순으로 흐름을 받는다
async function buildList(from: string, to: string, goals: Goals): Promise<PageList> {
  const rep = await runGaReport({ since: from, until: to, dimensions: ["page_path"], metrics: ["sessions"], limit: 5000 });
  const [cP, cS] = rep.columns;
  const byKey = new Map<string, { ref: PageRef; sessions: number; top: number }>();
  for (const r of rep.rows) {
    const ref = pageOf(String(r[cP] || ""));
    if (!ref) continue;
    const s = num(r[cS]);
    const cur = byKey.get(ref.key);
    if (!cur) byKey.set(ref.key, { ref, sessions: s, top: s });
    else { cur.sessions += s; if (s > cur.top) { cur.top = s; cur.ref = ref; } }   // 이름·대표 주소는 방문이 가장 많은 주소의 것
  }
  // 문턱 = 30일에 방문 100(기간 길이에 비례, 최소 10) — 시험 주소·잘못 들어온 주소를 걸러 낸다
  const minSessions = Math.max(10, Math.round((100 * daysBetween(from, to)) / 30));
  const picked = [...byKey.values()].filter((x) => x.sessions >= minSessions).sort((a, b) => b.sessions - a.sessions).slice(0, LIST_MAX);
  const rows: PageRow[] = [];
  let sub: number[] | null = null, subPrev: number[] | null = null;
  const dash: { product: GroupDash | null; landing: GroupDash | null } = { product: null, landing: null };
  // 묶음의 흐름은 결제까지의 흐름이다 — 전환 기준을 따로 정한 페이지(신청형)는 뺀다(넣으면 그 방문자가 구매 전환율을 끌어내린다)
  const keysOf = (g: string) => picked.filter((x) => x.ref.group === g && !goals[x.ref.key]).map((x) => x.ref.key);
  // 직전 기간 — 페이지별로는 방문 수만(주소별 표 한 번). 흐름까지 받으면 호출이 두 배가 된다
  const prev = prevRange(from, to);
  const prevSessions = new Map<string, number>();
  let prevOk = false;
  const jobs: (() => Promise<void>)[] = [
    async () => { sub = await subSteps(from, to).catch(() => null); },
    async () => { subPrev = await subSteps(prev.from, prev.to).catch(() => null); },
    async () => { dash.product = await groupDash("product", groupRegex("product", keysOf("product")), from, to, prev).catch(() => null); },
    async () => { dash.landing = await groupDash("landing", groupRegex("landing", keysOf("landing")), from, to, prev).catch(() => null); },
    async () => {
      const before = await runGaReport({ since: prev.from, until: prev.to, dimensions: ["page_path"], metrics: ["sessions"], limit: 5000 }).catch(() => null);
      if (!before) return;
      prevOk = true;
      for (const r of before.rows) { const ref = pageOf(String(r[before.columns[0]] || "")); if (ref) prevSessions.set(ref.key, (prevSessions.get(ref.key) || 0) + num(r[before.columns[1]])); }
    },
    ...picked.map((x) => async () => { const goal = goals[x.ref.key]; rows.push({ ...x.ref, sessions: x.sessions, steps: await pageFlow(x.ref.key, from, to, goal).catch(() => null), ...(goal ? { goal } : {}) }); }),
  ];
  for (let i = 0; i < jobs.length; i += FUNNEL_CHUNK) await Promise.all(jobs.slice(i, i + FUNNEL_CHUNK).map((j) => j()));
  if (prevOk) for (const r of rows) r.prevSessions = prevSessions.get(r.key) || 0;
  rows.sort((a, b) => b.sessions - a.sessions);
  return { from, to, builtAt: new Date().toISOString(), minSessions, rows, sub, subPrev, prevFrom: prev.from, prevTo: prev.to, truncated: rep.truncated, dash };
}

// ── 페이지 하나 ── 흐름 + 그 페이지에서 일어난 일(스크롤·누른 자리·보인 구역) + 들어온 곳·기기·날짜별 방문
async function buildDetail(key: string, from: string, to: string, goal: PageGoal | null): Promise<PageDetail> {
  const on: GaFilter = { dimension: "page_path", match: "regex_full", value: pageRegex(key) };
  const base = { since: from, until: to, filter: on };
  const prev = prevRange(from, to);
  const flowSteps = flowStepsOf(key, goal);
  const [steps, prevSteps, tally, prevDev, byDev, ev, daily, src, dev] = await Promise.all([
    pageFlow(key, from, to, goal),
    pageFlow(key, prev.from, prev.to, goal).catch(() => null),
    goal?.tally ? tallyCount(goal.tally.id, from, to).catch(pfail) : Promise.resolve(null),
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
  const byDevice = [...devFlow.entries()].map(([name, s]) => ({ name, steps: s })).filter((d) => d.steps[0] > 0).sort((a, b) => b.steps[0] - a.steps[0]);
  return {
    prev: { from: prev.from, to: prev.to, steps: prevSteps, sessions: prevDev ? prevDev.rows.reduce((a, r) => a + num(r[prevDev.columns[1]]), 0) : null },
    byDevice, goal, tally,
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
  return { from, to, builtAt: new Date().toISOString(), steps, refs: [...refs.entries()].map(([name, views]) => ({ name, views })).sort((a, b) => b.views - a.views), banner, signups, cohorts };
}

// ── 밖에서 부르는 것 ──
export async function pageList(from: string, to: string, force = false): Promise<PageList> {
  checkRange(from, to);
  const goals = await readGoals();
  return cached(`L3|${from}|${to}|${sig(goals)}`, force, () => buildList(from, to, goals));
}
export async function pageDetail(key: string, from: string, to: string, force = false): Promise<PageDetail> {
  checkRange(from, to);
  if (!PAGE_KEY_RE.test(key)) throw new PagesError("없는 페이지입니다.", 404);
  const goal = (await readGoals())[key] ?? null;
  return cached(`D5|${key}|${from}|${to}|${sig(goal)}`, force, () => buildDetail(key, from, to, goal));
}
export async function subFlow(from: string, to: string, force = false): Promise<SubFlow> {
  checkRange(from, to);
  return cached(`S|${from}|${to}`, force, () => buildSub(from, to));
}
