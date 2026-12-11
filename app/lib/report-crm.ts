// 종합 리포트의 CRM 구역(2026-11-30 대표: "주간 브리핑을 없애고 종합 리포트로 합치자 — 일일·주간 둘 다").
//  CRM 메시지를 둘러보고 특이사항을 뽑는 일을 코드가 규칙으로 한다(숫자는 AI 가 만들지 않는다). 판정 기준은 옛 주간 브리핑과 같다(crm-briefing.ts).
//  - 주간: 한 주 요약(전주 대비) · 잘된 메시지 · 살펴볼 메시지 · 점검 · 주목 메시지(즐겨찾기)
//  - 일일: 어제 발송·클릭·구매 · 평소(직전 7일 하루 평균)와 크게 다른 메시지 · 주목 메시지
//  리포트를 만들 때 함께 돈다(따로 예약 실행 없음). 발송 수는 만들기 직전에 솔라피·데이터라이즈에서 받아 온다(못 받으면 그 사실을 적는다).
//  절대 던지지 않는다 — CRM 을 못 읽어도 리포트는 나가야 한다. 못 읽으면 구역에 그 한 줄만 적는다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { isGaConfigured, runGaReport } from "./ga";
import { isSolapiConfigured } from "./solapi";
import { isDatarizeConfigured, syncDatarize } from "./datarize";
import { campaignKeys, isTracked, CRM_CUSTOMER_LABEL, type CrmMessage } from "./crm";
import { trackedHistory, syncSolapi, landingKind, matchesKeys, weekStartOf, kstToday, shiftDays, DATARIZE_BATCH, type HistoryRow } from "./crm-stats";
import { buildBriefing, type BriefMsg } from "./crm-briefing";
import { getStarred } from "./crm-starred";
import { qty, wonText } from "./format";

export const CRM_HEADING = "CRM";
// data = 일일 구역의 같은 숫자를 자료로(2026-12-11 — 일일 종합 리포트 메일이 CRM 구역을 표로 그린다). 글(md)과 같은 계산값이다.
//  rows 의 kind: up = 평소보다 많음 · down = 평소보다 적음 · zero = 보냈는데 유입 없음 · star = 주목 메시지. ga = GA 를 읽었는가(못 읽으면 클릭·구매는 0 이 아니라 '모름').
export type CrmDailyRow = { title: string; kind: "up" | "down" | "zero" | "star"; sent: number | null; clicks: number; avg: number; purchases: number; revenue: number };
export type CrmDaily = { sent: number; ga: boolean; clicks: number; avg_clicks: number; purchases: number; revenue: number; rows: CrmDailyRow[]; notes: string[] };
export type CrmBlock = { md: string; ai: Record<string, unknown> | null; data?: CrmDaily };
type Range = { since: string; until: string };
type MsgLite = Pick<CrmMessage, "id" | "title" | "customer" | "links" | "active" | "solapi_template_id" | "target_ctr">;

const md = (iso: string) => iso.slice(5).replace("-", "/");
const sum = (xs: (number | null | undefined)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
const timeout = <T,>(p: Promise<T>, ms: number): Promise<T | "timeout"> => Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);

// 발송 수 받아 오기 — 솔라피·데이터라이즈. 실패·시간 초과는 글로 돌려준다(리포트 점검에 적는다).
async function pullSends(since: string, until: string): Promise<string[]> {
  const today = kstToday();
  const end = until < today ? until : today;
  const notes: string[] = [];
  const run = async (name: string, job: () => Promise<unknown>) => {
    try { if ((await timeout(job(), 20_000)) === "timeout") notes.push(`${name} 발송 수를 시간 안에 받아 오지 못했습니다`); }
    catch (e) { notes.push(`${name} 발송 수를 받아 오지 못했습니다${e instanceof Error && e.message ? ` (${e.message.slice(0, 80)})` : ""}`); }
  };
  const jobs: Promise<void>[] = [];
  if (isSolapiConfigured()) jobs.push(run("솔라피", () => syncSolapi({ since, until: end })));
  if (isDatarizeConfigured() && since >= shiftDays(today, -179)) jobs.push(run("데이터라이즈", () => syncDatarize({ since, until: end })));
  await Promise.all(jobs);
  return notes;
}

async function activeMessages(sb: SupabaseClient): Promise<MsgLite[]> {
  const { data, error } = await sb.from("crm_messages").select("id,title,customer,links,active,solapi_template_id,target_ctr").eq("active", true).limit(2000);
  if (error) throw new Error(`CRM 메시지를 읽지 못했습니다(${error.message})`);
  return (data || []) as unknown as MsgLite[];
}

const starLine = (title: string, bits: string[]) => `- ${title}: ${bits.join(" · ")}`;
const section = (lines: string[]) => [`## ${CRM_HEADING}`, ...lines].join("\n");

// ── 주간 ──
async function weeklyBlock(sb: SupabaseClient, range: Range): Promise<CrmBlock> {
  const week = weekStartOf(range.since), until = shiftDays(week, 6);
  const notes = await pullSends(shiftDays(week, -7), until);
  const [h, msgs, starred] = await Promise.all([trackedHistory(week, 2), activeMessages(sb), getStarred()]);
  const byId = new Map(msgs.map((m) => [m.id, m]));
  const C = 1, P = 0; // 이 주 · 전주
  const briefMsgs: BriefMsg[] = h.rows.map((r) => ({
    id: r.id, title: r.title, customer: r.customer, sent: r.sent[C], sentBasis: r.sentBasis, sessions: r.sessions[C], ctr: r.ctr[C], targetCtr: r.targetCtr,
    purchases: r.purchases[C], revenue: r.revenue[C], landing: landingKind(byId.get(r.id)?.links), prevSent: r.sent[P], prevCtr: r.ctr[P],
  }));
  const hasGa = h.total.sessions[C] != null;
  const tot = (i: number) => ({
    sent: h.total.sent[i] ?? null, sessions: h.total.sessions[i], ctr: h.total.ctr[i],
    purchases: hasGa ? sum(h.rows.map((r) => r.purchases[i])) : null, revenue: hasGa ? sum(h.rows.map((r) => r.revenue[i])) : null,
  });
  if (h.note) notes.push(h.note);
  const b = buildBriefing({
    week, until, today: kstToday(), channelLabel: "", hasGa,
    cur: { ...tot(C), sent: h.total.sent[C] || 0, cost: null }, prev: tot(P),
    messages: briefMsgs, sources: [], missingSources: [], unmatched: [], noUtm: [], notes,
  });
  // 발송이 끊긴 메시지 — 전주에는 100건 넘게 나갔는데 이 주에는 0(실제 발송 수 기준만)
  const stopped = h.rows.filter((r) => (r.sentBasis === "solapi" || r.sentBasis === "datarize") && (r.sent[P] ?? 0) >= 100 && r.sent[C] === 0);

  const out: string[] = [b.lead];
  for (const s of b.sections) {
    if (s.key === "sources") continue;
    if (s.key !== "summary" && s.lines.length === 0) continue; // 없는 구역은 줄이지 않는다
    out.push("", `### ${s.title}`, ...s.lines.map((l) => `- ${l.text}${l.sub ? `: ${l.sub}` : ""}`));
  }
  if (stopped.length) out.push("", "### 발송이 끊긴 메시지", ...stopped.map((r) => `- ${r.title}: 전주 ${qty(r.sent[P])}건 → 이 주 0건`));
  const stars = h.rows.filter((r) => starred.includes(r.id));
  const untrackedStars = msgs.filter((m) => starred.includes(m.id) && !isTracked(m));
  if (stars.length || untrackedStars.length) {
    out.push("", "### 주목 메시지");
    for (const r of stars) out.push(starLine(r.title, weekBits(r, C, P)));
    for (const m of untrackedStars) out.push(`- ${m.title}: UTM 캠페인이 없어 성과를 셀 수 없습니다`);
  }
  const watch = b.sections.find((s) => s.key === "watch")?.lines.map((l) => l.text) ?? [];
  return {
    md: section(out),
    ai: { lead: b.lead, watch: watch.slice(0, 5), stopped: stopped.map((r) => r.title).slice(0, 5), note: "CRM 섹션은 시스템이 붙였다. 다시 쓰지 않는다." },
  };
}
function weekBits(r: HistoryRow, C: number, P: number): string[] {
  const bits = [`발송 ${r.sent[C] == null ? "-" : `${qty(r.sent[C])}건`}${r.sentBasis === "estimate" ? "(추정)" : ""}`];
  if (r.sessions[C] != null) bits.push(`클릭 ${qty(r.sessions[C])}회`);
  if (r.ctr[C] != null) bits.push(`클릭률 ${r.ctr[C]}%${r.ctr[P] != null ? ` (전주 ${r.ctr[P]}%)` : ""}${r.targetCtr != null ? ` · 목표 ${r.targetCtr}%` : ""}`);
  if (r.purchases[C]) bits.push(`구매 ${qty(r.purchases[C])}건`);
  if (r.revenue[C]) bits.push(`매출 ${wonText(r.revenue[C])}`);
  return bits;
}

// ── 일일 ──
const DAY_MIN = 20;    // 어제나 평소 클릭이 이만큼은 돼야 '크게 다르다'를 따진다(몇 건에 출렁이는 메시지 제외)
const DAY_SWING = 2;   // 평소의 2배 이상 또는 절반 이하
async function dailyBlock(sb: SupabaseClient, y: string): Promise<CrmBlock> {
  const from = shiftDays(y, -7);
  const notes = await pullSends(y, y);
  const [msgs, starred, statRes] = await Promise.all([
    activeMessages(sb), getStarred(),
    sb.from("crm_send_stats").select("source,grain,date,template,sent,utm_campaign,batch").eq("grain", "day").eq("date", y).limit(5000),
  ]);
  if (statRes.error) throw new Error(`발송 기록을 읽지 못했습니다(${statRes.error.message})`);
  const stats = (statRes.data || []) as { source: string; template: string; sent: number; utm_campaign: string | null; batch: string }[];
  const totalSent = sum(stats.map((r) => r.sent));

  // GA: 날짜 × 캠페인(kakao·datarize) — 어제와 직전 7일
  const ga = new Map<string, { y: number; prev: number; purchases: number; revenue: number }>();
  let gaOk = false;
  if (isGaConfigured()) {
    try {
      const r = await runGaReport({ since: from, until: y, dimensions: ["date", "campaign"], metrics: ["sessions", "purchases", "revenue"], limit: 5000, filter: { dimension: "source_medium", match: "regex", value: "^(kakao|datarize)" }, scope: "all" });
      for (const row of r.rows) {
        const c = String(row["캠페인"] || "").trim().toLowerCase(); if (!c) continue;
        const g = ga.get(c) || { y: 0, prev: 0, purchases: 0, revenue: 0 };
        const n = Number(row["세션"]) || 0;
        if (String(row["날짜"] || "") === y) { g.y += n; g.purchases += Number(row["구매"]) || 0; g.revenue += Math.round(Number(row["구매액(원)"]) || 0); } else g.prev += n;
        ga.set(c, g);
      }
      gaOk = true;
    } catch (e) { notes.push(`GA 를 읽지 못해 클릭·구매를 세지 못했습니다${e instanceof Error && e.message ? ` (${e.message.slice(0, 80)})` : ""}`); }
  } else notes.push("GA 가 연결되지 않아 클릭·구매를 세지 못했습니다");

  type Row = { m: MsgLite; sent: number | null; clicks: number; avg: number; purchases: number; revenue: number };
  const rows: Row[] = msgs.filter(isTracked).map((m) => {
    const keys = campaignKeys(m), tid = (m.solapi_template_id || "").trim();
    const sol = tid ? stats.filter((r) => r.source === "solapi" && r.template.endsWith(`:${tid}`)) : [];
    const dz = stats.filter((r) => r.batch === DATARIZE_BATCH && matchesKeys(r.utm_campaign, keys));
    const sent = sol.length ? sum(sol.map((r) => r.sent)) : dz.length ? sum(dz.map((r) => r.sent)) : null;
    const g = keys.reduce((a, k) => { const x = ga.get(k); return x ? { y: a.y + x.y, prev: a.prev + x.prev, purchases: a.purchases + x.purchases, revenue: a.revenue + x.revenue } : a; }, { y: 0, prev: 0, purchases: 0, revenue: 0 });
    return { m, sent, clicks: g.y, avg: Math.round((g.prev / 7) * 10) / 10, purchases: g.purchases, revenue: g.revenue };
  });
  const clicks = sum(rows.map((r) => r.clicks)), purchases = sum(rows.map((r) => r.purchases)), revenue = sum(rows.map((r) => r.revenue));
  const avgAll = Math.round((sum(rows.map((r) => r.avg)) ) * 10) / 10;
  const stars = rows.filter((r) => starred.includes(r.m.id));
  if (!totalSent && !clicks && !stars.length && !notes.length) return { md: "", ai: null }; // 어제 CRM 움직임이 없으면 구역을 만들지 않는다

  const out: string[] = [];
  const head = [`발송 ${qty(totalSent)}건`];
  if (gaOk) { head.push(`클릭(GA 유입) ${qty(clicks)}회${avgAll ? ` · 직전 7일 하루 평균 ${qty(avgAll)}회` : ""}`); head.push(`구매 ${qty(purchases)}건 · 매출 ${wonText(revenue)}`); }
  out.push(`- 어제(${md(y)}) ${head.join(" · ")}`);
  const withName = (r: Row) => `${r.m.title}${r.m.customer ? ` (${CRM_CUSTOMER_LABEL[r.m.customer] || r.m.customer})` : ""}`;
  const up = gaOk ? rows.filter((r) => r.clicks >= DAY_MIN && r.clicks >= r.avg * DAY_SWING).sort((a, b) => b.clicks - a.clicks) : [];
  const down = gaOk ? rows.filter((r) => r.avg >= DAY_MIN && r.clicks <= r.avg / DAY_SWING).sort((a, b) => b.avg - a.avg) : [];
  const zero = gaOk ? rows.filter((r) => (r.sent ?? 0) >= 100 && r.clicks === 0 && landingKind(r.m.links) === "tracked") : [];
  const special = [
    ...up.slice(0, 5).map((r) => `- ${withName(r)}: 클릭 ${qty(r.clicks)}회 · 평소 하루 ${qty(r.avg)}회보다 많음${r.purchases ? ` · 구매 ${qty(r.purchases)}건` : ""}`),
    ...down.slice(0, 5).map((r) => `- ${withName(r)}: 클릭 ${qty(r.clicks)}회 · 평소 하루 ${qty(r.avg)}회보다 적음`),
    ...zero.filter((r) => !down.includes(r)).slice(0, 5).map((r) => `- ${withName(r)}: 발송 ${qty(r.sent)}건인데 유입 0`),
  ];
  if (special.length) out.push("", "### 평소와 다른 메시지", ...special);
  if (stars.length) {
    out.push("", "### 주목 메시지");
    for (const r of stars) out.push(starLine(r.m.title, [`발송 ${r.sent == null ? "-" : `${qty(r.sent)}건`}`, ...(gaOk ? [`클릭 ${qty(r.clicks)}회 (평소 하루 ${qty(r.avg)}회)`, ...(r.purchases ? [`구매 ${qty(r.purchases)}건 · 매출 ${wonText(r.revenue)}`] : [])] : [])]));
  }
  if (notes.length) out.push("", "### 점검", ...notes.map((t) => `- ${t}`));
  // 메일 표의 줄 — 글과 같은 순서·같은 개수(많음 5 · 적음 5 · 유입 없음 5), 그 뒤에 위에 없는 주목 메시지. 같은 메시지는 한 번만.
  const seen = new Set<string>();
  const dataRows: CrmDailyRow[] = [];
  const add = (r: Row, kind: CrmDailyRow["kind"]) => { if (seen.has(r.m.id)) return; seen.add(r.m.id); dataRows.push({ title: withName(r), kind, sent: r.sent, clicks: r.clicks, avg: r.avg, purchases: r.purchases, revenue: r.revenue }); };
  up.slice(0, 5).forEach((r) => add(r, "up"));
  down.slice(0, 5).forEach((r) => add(r, "down"));
  zero.filter((r) => !down.includes(r)).slice(0, 5).forEach((r) => add(r, "zero"));
  stars.forEach((r) => add(r, "star"));
  return {
    md: section(out),
    ai: { sent: totalSent, clicks: gaOk ? clicks : null, up: up.slice(0, 3).map((r) => r.m.title), down: [...down, ...zero].slice(0, 3).map((r) => r.m.title), note: "CRM 섹션은 시스템이 붙였다. 다시 쓰지 않는다." },
    data: { sent: totalSent, ga: gaOk, clicks, avg_clicks: avgAll, purchases, revenue, rows: dataRows, notes },
  };
}

/** 리포트에 붙일 CRM 구역. 던지지 않는다 — 실패·시간 초과면 구역에 그 사실 한 줄. 메시지가 하나도 없으면 빈 글(구역 없음). */
export async function crmReportBlock(sb: SupabaseClient, period: "daily" | "weekly", range: Range): Promise<CrmBlock> {
  try {
    const r = await timeout(period === "weekly" ? weeklyBlock(sb, range) : dailyBlock(sb, range.until), 50_000);
    if (r === "timeout") return { md: section(["- CRM 수치를 시간 안에 모으지 못했습니다. [다시 분석]을 눌러 보세요."]), ai: null };
    return r;
  } catch (e) {
    console.error("[report-crm]", e);
    return { md: section([`- CRM 수치를 모으지 못했습니다${e instanceof Error && e.message ? ` (${e.message.slice(0, 120)})` : ""}`]), ai: null };
  }
}
