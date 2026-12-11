// 주요 지표 주제 보고서(2026-11-16) — 주제 하나(예: 체험단)의 구매·광고 효율·페이지 전환·재구매를 모은다. 서버 전용.
//  대표가 이 화면으로 알고 싶은 것: ① 체험단 구매가 얼마나 생기는가 ② 구매를 유도하는 광고의 효율 ③ 체험단 페이지의 전환율과 병목 ④ 체험 이후 재구매(만족).
//  · 주제 정의는 board-types.ts 의 TOPICS(대표와 같이 정한 정확한 대상). 화면에서 만들거나 고치지 않는다.
//  · 계산한 묶음은 주제마다 b2b_settings kv `board_topic_<id>`. 본 묶음과 같은 기준일·같은 180일. 화면이 기간을 잘라 쓴다.
//  · 하루 한 번: 그날 처음 그 주제를 열 때 계산한다(정의나 기준일이 달라져도 다시 계산). 크론·마이그레이션 없음.
//  · 고객은 '그 상품을 처음 산 날'로 센다 — 한 고객이 하루에만 들어가 기간으로 더해도 겹치지 않는다.
//    신규 = 씨몬스터 첫 주문이 그날, 재구매 = 다음 날부터 기준일까지 주제 밖의 상품을 주문한 고객(1번 이상 = 재구매, 2번 이상 = 재재구매).
//  · 재구매 추적은 전체 기간으로 본다(2026-11-17 대표) — 날짜 칸은 180일 안, total 은 그 밖까지 포함. 결과 제출 폼이 있으면 미션을 마친 사람이 기준이다.
//  · 페이지 단계의 단위가 다르다: 방문·스크롤 = GA4 세션, 주문서 진입 = GA4 상품 결제 시작 수량, 구매 = 매출 원장의 주문 건수.
//  · 폼 신청형 주제(def.forms — 다이어트 챌린지): 전환이 상품 주문이 아니라 탈리 폼 제출이다. 매출·고객 집계 대신 formsSection 이
//    탈리 API 에서 신청·결과 제출을 받아 날짜별 건수로 만든다. 신청한 사람과 결과·구매는 전화번호로 잇는다(저장은 건수만).
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "./supabase";
import { readKvSoft, mutateKv } from "./production-kv";
import { isMetaAdConfigured, getDailyByName } from "./meta-ad";
import { isGaConfigured, runGaReport, type GaFilter } from "./ga";
import { readBoard, salesFingerprint } from "./board";
import { BOARD_DAYS, TOPIC_VERSION, TOPICS, TOPIC_OPINION_MAX, shiftDay as shift, type TopicDef, type TopicSnapshot, type TopicSales, type TopicCust, type TopicGa, type TopicMeta, type TopicForms, type TopicSubmit, type Fail } from "./board-types";
import { getTallyApiKey, tallyFetch, mapTallySubmission, type TallyQ, type TallySub } from "./voc-tally";
import { findPhone, PHONE_LABEL } from "./form-sms";
import { customerKey } from "./sales-normalize";

const kvData = (id: string) => `board_topic_${id}`;
const MANUAL_GAP_MS = 60_000;
const ITEM_LIMIT = 20_000;      // 날짜 × 채널 × 상품 줄 수 상한(넘으면 정의가 너무 넓다)
const TOP_ITEMS = 30, TOP_AFTER = 15, TOP_SOURCES = 12, TOP_ADS = 40;
const FORM_PAGES = 30;          // 탈리 제출 100건씩 최대 30쪽(3,000건) — 넘으면 일부만 받았다고 알린다
const KEY_CHUNK = 200;          // 고객 키를 한 번에 이만큼씩 조회

export class TopicError extends Error { constructor(msg: string, public status = 400) { super(msg); this.name = "TopicError"; } }

const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const num = (v: unknown) => Number(v) || 0;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message?: unknown }).message) : String(e));
const fail = (e: unknown): Fail => ({ ok: false, error: errMsg(e).slice(0, 200) });
const timeout = <T,>(p: Promise<T>, ms: number, label: string): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${label} 조회 시간 초과(${Math.round(ms / 1000)}초)`)), ms))]);
const zeros = (n: number) => new Array<number>(n).fill(0);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const likeLit = (s: string) => lit(`%${s.replace(/[\\%_]/g, "\\$&")}%`);   // 포함 검색(와일드카드 무력화)

async function runQ<T>(sb: SupabaseClient, q: string, limit = 5000): Promise<T[]> {
  const { data, error } = await sb.rpc("run_report", { q, p_limit: limit });
  if (error) throw new Error(`집계 실패: ${error.message}`);
  const rows = (Array.isArray(data) ? data : []) as T[];
  if (rows.length >= limit) throw new Error("집계 결과가 너무 많아 잘렸습니다."); // 잘린 결과로 합계를 내지 않는다
  return rows;
}

// 주제 상품 = 주문 상품명에 정의한 구절이 든 주문 줄
const prodSql = (def: TopicDef) => def.productLike.map((k) => `o.product_name ilike ${likeLit(k)}`).join(" or ");
// 그 고객(t)이 처음 산 다음 날부터 주제 밖의 상품을 산 주문 줄
const otherSql = (def: TopicDef) => `o.order_date > t.first_t and not coalesce((${prodSql(def)}), false)`;

// ── 매출 ──
async function salesSection(sb: SupabaseClient, def: TopicDef, days: string[], base: string): Promise<TopicSales> {
  const where = `o.order_date between '${days[0]}' and '${base}' and (${prodSql(def)})`;
  const sums = `coalesce(sum(o.subtotal_amount),0)::bigint as rev, count(distinct o.order_unit)::int as orders, coalesce(sum(o.quantity),0)::int as qty`;
  type R = { d: string; channel: string; rev: number; orders: number; qty: number };
  const [ch, it] = await Promise.all([
    runQ<R>(sb, `select o.order_date::text as d, o.channel, ${sums} from sales_orders o where ${where} group by 1, 2`),
    runQ<R & { item: string }>(sb, `select o.order_date::text as d, o.channel, case when o.option_name <> '' then o.product_name || ' / ' || o.option_name else o.product_name end as item, ${sums} from sales_orders o where ${where} group by 1, 2, 3`, ITEM_LIMIT),   // 상품명 / 옵션 — 어떤 구성이 팔리는지
  ]);
  const n = days.length, idx = new Map(days.map((x, i) => [x, i]));
  type Cell = { rev: number[]; orders: number[]; qty: number[] };
  const cell = (): Cell => ({ rev: zeros(n), orders: zeros(n), qty: zeros(n) });
  const put = (c: Cell, i: number, r: R) => { c.rev[i] += num(r.rev); c.orders[i] += num(r.orders); c.qty[i] += num(r.qty); };
  const chName = (r: R) => String(r.channel || "").trim() || "기타";

  const byCh = new Map<string, Cell>();
  for (const r of ch) { const i = idx.get(String(r.d)); if (i == null) continue; const k = chName(r); if (!byCh.has(k)) byCh.set(k, cell()); put(byCh.get(k)!, i, r); }
  const channels = [...byCh.entries()].map(([name, c]) => ({ name, ...c })).sort((a, b) => sum(b.rev) - sum(a.rev));

  const byItem = new Map<string, Cell & { name: string; channel: string }>();
  for (const r of it) {
    const i = idx.get(String(r.d)); if (i == null) continue;
    const name = String(r.item || "").trim() || "(이름 없음)", channel = chName(r), k = `${channel}\u0001${name}`;
    if (!byItem.has(k)) byItem.set(k, { name, channel, ...cell() });
    put(byItem.get(k)!, i, r);
  }
  const ranked = [...byItem.values()].sort((a, b) => sum(b.rev) - sum(a.rev));
  // 나머지는 채널마다 '기타' 한 줄로(채널 필터가 그대로 걸리게)
  const rest = new Map<string, Cell & { name: string; channel: string }>();
  for (const r of ranked.slice(TOP_ITEMS)) {
    if (!rest.has(r.channel)) rest.set(r.channel, { name: "기타", channel: r.channel, ...cell() });
    const c = rest.get(r.channel)!;
    for (let i = 0; i < n; i++) { c.rev[i] += r.rev[i]; c.orders[i] += r.orders[i]; c.qty[i] += r.qty[i]; }
  }
  return { ok: true, channels, items: [...ranked.slice(0, TOP_ITEMS), ...rest.values()] };
}

// ── 고객 ── 처음 산 날 기준. 전체 기간에서 첫 구매일을 찾아 날마다 세고(180일 밖은 total 에만), 그 뒤 주제 밖 상품의 주문 수로 재구매(1번 이상)·재재구매(2번 이상)를 가른다.
async function custSection(sb: SupabaseClient, def: TopicDef, days: string[], base: string): Promise<TopicCust> {
  const prod = prodSql(def);
  const first = `select o.customer_key, min(o.order_date) as first_t from sales_orders o where o.customer_key <> '' and o.order_date <= '${base}' and (${prod}) group by 1`;
  const other = otherSql(def);
  const [rows, after] = await Promise.all([
    runQ<{ d: string; n: number; fresh: number; rep1: number; rep2: number; rep_rev: number }>(sb,
      `with t as (${first}), `
      + `a as (select t.customer_key, t.first_t, min(o.order_date) as first_any, count(distinct o.order_unit) filter (where ${other}) as after_n, coalesce(sum(o.subtotal_amount) filter (where ${other}), 0) as after_rev `
      + `from t join sales_orders o on o.customer_key = t.customer_key where o.order_date <= '${base}' group by 1, 2) `
      + `select first_t::text as d, count(*)::int as n, (count(*) filter (where first_any = first_t))::int as fresh, (count(*) filter (where after_n >= 1))::int as rep1, `
      + `(count(*) filter (where after_n >= 2))::int as rep2, coalesce(sum(after_rev), 0)::bigint as rep_rev from a group by 1`),
    runQ<{ d: string; item: string; n: number; rev: number }>(sb,
      `with t as (${first}) select t.first_t::text as d, o.product_name as item, count(distinct t.customer_key)::int as n, coalesce(sum(o.subtotal_amount), 0)::bigint as rev `
      + `from t join sales_orders o on o.customer_key = t.customer_key where t.first_t >= '${days[0]}' and o.order_date <= '${base}' and ${other} group by 1, 2`, ITEM_LIMIT),
  ]);
  const n = days.length, idx = new Map(days.map((x, i) => [x, i]));
  const out: TopicCust = { ok: true, first: zeros(n), fresh: zeros(n), rep1: zeros(n), rep2: zeros(n), repRev: zeros(n), total: { first: 0, rep1: 0, rep2: 0 }, after: [] };
  for (const r of rows) {
    out.total.first += num(r.n); out.total.rep1 += num(r.rep1); out.total.rep2 += num(r.rep2);
    const i = idx.get(String(r.d)); if (i == null) continue;   // 180일보다 먼저 처음 산 고객 — 전체 기간 합계에만
    out.first[i] = num(r.n); out.fresh[i] = num(r.fresh); out.rep1[i] = num(r.rep1); out.rep2[i] = num(r.rep2); out.repRev[i] = num(r.rep_rev);
  }
  const byItem = new Map<string, { name: string; customers: number[]; rev: number[] }>();
  for (const r of after) {
    const i = idx.get(String(r.d)); if (i == null) continue;
    const name = String(r.item || "").trim() || "(이름 없음)";
    if (!byItem.has(name)) byItem.set(name, { name, customers: zeros(n), rev: zeros(n) });
    const c = byItem.get(name)!; c.customers[i] += num(r.n); c.rev[i] += num(r.rev);
  }
  out.after = [...byItem.values()].sort((a, b) => sum(b.customers) - sum(a.customers) || sum(b.rev) - sum(a.rev)).slice(0, TOP_AFTER);
  return out;
}

// ── 랜딩 페이지(GA4) ── 그 주소에서 일어난 이벤트별 방문(세션), 소스/매체별 방문, 그 상품의 결제 시작 수량.
//  소스/매체는 줄이 많아 60일씩 나눠 받는다(한 번에 5,000줄).
async function gaSection(def: TopicDef, days: string[], base: string): Promise<TopicGa> {
  const land = def.landing!;
  const onPage: GaFilter[] = land.paths.map((p): GaFilter => ({ dimension: "page_path", match: "exact", value: p }));
  const parts: { since: string; until: string }[] = [];
  for (let i = 0; i < days.length; i += 60) parts.push({ since: days[i], until: days[Math.min(i + 59, days.length - 1)] });
  const [ev, items, ...src] = await timeout(Promise.all([
    runGaReport({ since: days[0], until: base, limit: 5000, filterAny: onPage, dimensions: ["date", "event_name"], metrics: ["sessions"] }),
    def.gaItemNames.length
      ? runGaReport({ since: days[0], until: base, limit: 5000, filterAny: def.gaItemNames.map((v): GaFilter => ({ dimension: "item_name", match: "exact", value: v })), dimensions: ["date", "item_name"], metrics: ["items_checked_out"] })
      : Promise.resolve(null),
    ...parts.map((p) => runGaReport({ ...p, limit: 5000, filterAny: onPage, dimensions: ["date", "source_medium"], metrics: ["sessions"] })),
  ]), 50_000, "GA4");
  const n = days.length, idx = new Map(days.map((x, i) => [x, i]));
  const byEvent = new Map<string, number[]>();
  { const [cD, cE, cS] = ev.columns;
    for (const r of ev.rows) { const i = idx.get(String(r[cD])); if (i == null) continue; const k = String(r[cE] || ""); if (!byEvent.has(k)) byEvent.set(k, zeros(n)); byEvent.get(k)![i] += num(r[cS]); } }
  const checkout = zeros(n);
  if (items) { const [cD, , cC] = items.columns; for (const r of items.rows) { const i = idx.get(String(r[cD])); if (i != null) checkout[i] += num(r[cC]); } }
  const sMap = new Map<string, number[]>();
  for (const res of src) { const [cD, cM, cS] = res.columns;
    for (const r of res.rows) { const i = idx.get(String(r[cD])); if (i == null) continue; const k = String(r[cM] || "") || "(없음)"; if (!sMap.has(k)) sMap.set(k, zeros(n)); sMap.get(k)![i] += num(r[cS]); } }
  const sRank = [...sMap.entries()].map(([name, sessions]) => ({ name, sessions })).sort((a, b) => sum(b.sessions) - sum(a.sessions));
  const sources = sRank.slice(0, TOP_SOURCES), sRest = sRank.slice(TOP_SOURCES);
  if (sRest.length) sources.push({ name: "기타", sessions: days.map((_, i) => sRest.reduce((s, c) => s + c.sessions[i], 0)) });
  return {
    ok: true,
    visits: byEvent.get("page_view") || zeros(n),
    scroll: land.scroll.map(([label, event]) => ({ label, sessions: byEvent.get(event) || zeros(n) })),
    checkout, sources,
    truncated: ev.truncated || !!items?.truncated || src.some((x) => x.truncated),
  };
}

// ── 메타 광고 ── 캠페인 이름에 정의한 말이 든 캠페인의 광고별 일별 성과. 60일씩 나눠 받는다(일별 × 광고는 줄이 많다).
async function metaSection(def: TopicDef, days: string[]): Promise<TopicMeta> {
  const parts: { since: string; until: string }[] = [];
  for (let i = 0; i < days.length; i += 60) parts.push({ since: days[i], until: days[Math.min(i + 59, days.length - 1)] });
  const res = await timeout(Promise.all(parts.map((p) => getDailyByName(p, def.metaCampaignLike, ["campaign.name"]))), 70_000, "메타 광고");
  const n = days.length, idx = new Map(days.map((x, i) => [x, i]));
  type Ad = TopicMeta["ads"][number];
  const by = new Map<string, Ad>();
  for (const r of res.flatMap((x) => x.rows)) {
    const i = idx.get(r.date); if (i == null) continue;
    if (!by.has(r.id)) by.set(r.id, { id: r.id, campaign: r.campaign, adset: r.adset, name: r.name, spend: zeros(n), impressions: zeros(n), clicks: zeros(n), purchases: zeros(n), value: zeros(n) });
    const a = by.get(r.id)!;
    a.spend[i] += Math.round(num(r.spend)); a.impressions[i] += num(r.impressions); a.clicks[i] += num(r.clicks); a.purchases[i] += num(r.purchases); a.value[i] += Math.round(num(r.purchaseValue));
  }
  const ranked = [...by.values()].sort((a, b) => sum(b.spend) - sum(a.spend));
  const ads = ranked.slice(0, TOP_ADS), rest = ranked.slice(TOP_ADS);
  if (rest.length) {
    const pick = (k: "spend" | "impressions" | "clicks" | "purchases" | "value") => days.map((_, i) => rest.reduce((s, a) => s + a[k][i], 0));
    ads.push({ id: "rest", campaign: "", adset: "", name: `기타 ${rest.length}개`, spend: pick("spend"), impressions: pick("impressions"), clicks: pick("clicks"), purchases: pick("purchases"), value: pick("value") });
  }
  return { ok: true, ads, campaignOnly: res.some((x) => x.campaignOnly) };
}

// ── 탈리 폼(신청·결과) ── 전체 기간의 제출을 받는다(전체 기간 합계 total 을 내려고). 날짜 칸에는 180일 안의 것만 넣는다.
//  사람의 날짜 = 처음 신청한 날(한 사람은 하루에만 들어가 기간으로 더해도 겹치지 않는다). 구매 = 그날부터 기준일까지의 주문(모든 채널).
//  재구매·재재구매 = 미션을 마친(결과를 낸) 사람이 결과를 낸 다음 날부터 한 주문이 1번 이상·2번 이상.
//  퍼널(2026-12-11 대표) = 신청자 → 구매자 → 완료자(구매자 가운데 결과를 낸 사람) → 재구매 → 재재구매. 모두 전화번호 하나가 한 사람이다.
//  who·plen·ans 는 점검 기록 전용이다(건수로만 남긴다 — 묶음·기록에 이름과 번호를 싣지 않는다): who = 이름 칸의 답(띄어쓰기 없이), plen = 연락처 칸 답의 숫자 자릿수(칸이 없으면 -1),
//   ans = 답이 있는 문항의 제목(앞 14자) — 답의 내용은 담지 않는다.
type FormSub = { day: string; phone: string | null; who: string | null; plen: number; ans: string[]; scales: [qid: string, score: number][]; texts: [qid: string, text: string][] };   // scales = 척도 문항의 점수, texts = 글로 답한 문항(의견 목록용 — 쓰는 쪽이 문항을 골라 담는다)
const NAME_LABEL = /이름|성함|name/i;
const OPINION_CHARS = 600;   // 의견 한 편의 최대 길이
const EMPTY_OPINION = /^(딱히\s*)?(없음|없습니다|없어요|없네요|없다|없어용)?[\s.!~\-xX]*$/;   // '없음' 같은 빈 답은 의견으로 치지 않는다
// 구매와 잇는 데 쓸 번호(2026-11-18 대표: "뒷 8자리를 토대로 추적") — 휴대폰 번호로 읽히면 그대로, 아니면 연락처 답의 뒷 8자리에 010 을 붙인다.
//  폼에 82… 로 들어오든 010-… 으로 들어오든, 앞에 다른 숫자가 붙었든 같은 번호가 된다. 주문 쪽 고객 키는 주문자 번호(010…) 전체로 만든 것이라 그대로 맞는다.
//  문자를 보내는 데는 쓰지 않는다(추정이 섞인다) — 잇기 전용.
function matchPhone(answers: { label?: string; value?: unknown }[]): string | null {
  const strict = findPhone(answers);
  if (strict) return strict;
  const tail = (v: unknown) => {
    const raw = String(v ?? "").trim(), d = raw.replace(/\D/g, "");
    return /^[+\d][\d\s\-().]{7,22}$/.test(raw) && d.length >= 10 && d.length <= 14 ? `010${d.slice(-8)}` : null;
  };
  for (const a of answers) if (PHONE_LABEL.test(String(a?.label ?? ""))) { const t = tail(a?.value); if (t) return t; }
  for (const a of answers) { const t = tail(a?.value); if (t) return t; }
  return null;
}
const kstDay = (iso: string | undefined) => { const t = Date.parse(String(iso || "")); return Number.isFinite(t) ? new Date(t + 9 * 3600e3).toISOString().slice(0, 10) : ""; };
async function tallySubs(formId: string, apiKey: string): Promise<{ subs: FormSub[]; truncated: boolean; questions: TallyQ[] }> {
  const qmap = new Map<string, TallyQ>();
  const subs: FormSub[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= FORM_PAGES; page++) {
    const json = await tallyFetch(`/forms/${encodeURIComponent(formId)}/submissions?filter=completed&limit=100&page=${page}`, apiKey);
    for (const q of (json.questions || []) as TallyQ[]) if (q.id) qmap.set(q.id, q);
    const list = (json.submissions || []) as TallySub[];
    for (const s of list) {
      if (!s?.id || seen.has(s.id)) continue;
      seen.add(s.id);
      const day = kstDay(s.submittedAt);
      if (!day) continue;
      const scales: [string, number][] = [], texts: [string, string][] = [];
      for (const r of s.responses || []) {
        if (/SCALE|RATING/i.test(qmap.get(r.questionId)?.type || "")) {   // 척도 문항 — 점수가 글자로 와도 숫자로 읽는다
          const v = Number(r.answer);
          if (Number.isFinite(v) && v > 0) scales.push([r.questionId, v]);
        } else if (typeof r.answer === "string") {
          const tx = r.answer.trim();
          if (tx && !EMPTY_OPINION.test(tx)) texts.push([r.questionId, tx.slice(0, OPINION_CHARS)]);
        }
      }
      const answers = (mapTallySubmission(s, qmap, formId).answers || []) as { label?: string; value?: unknown }[];
      const phone = matchPhone(answers);
      const nameA = answers.find((a) => NAME_LABEL.test(String(a?.label ?? ""))), phoneA = answers.find((a) => PHONE_LABEL.test(String(a?.label ?? "")));
      const who = String(nameA?.value ?? "").replace(/\s+/g, "").toLowerCase() || null;
      const ans = answers.filter((a) => String(a?.value ?? "").trim()).map((a) => String(a?.label ?? "").replace(/\s+/g, " ").trim().slice(0, 14) || "(제목 없는 문항)");
      subs.push({ day, phone, who, plen: phoneA ? String(phoneA.value ?? "").replace(/\D/g, "").length : -1, ans, scales, texts });
    }
    if (!json.hasMore || list.length === 0) return { subs, truncated: false, questions: [...qmap.values()] };
  }
  return { subs, truncated: true, questions: [...qmap.values()] };
}
// 의견 목록에 쓸 주관식 문항(정의에 적은 것만) — 문항 id → 화면에 쓸 이름. 이름·연락처 같은 다른 글 답은 담지 않는다
function textQuestions(questions: TallyQ[], names: [string, string][] | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const q of questions) {
    const title = (q.title || "").replace(/\s+/g, " ").trim();
    const hit = (names || []).find(([m]) => title.includes(m));
    if (hit) out.set(q.id, hit[1]);
  }
  return out;
}
const opinionParts = (s: FormSub, textQ: Map<string, string>) => s.texts.flatMap(([qid, tx]): [string, string][] => { const name = textQ.get(qid); return name ? [[name, tx]] : []; });
type Opinion = TopicSubmit["opinions"][number];
const newestFirst = (list: Opinion[]) => list.map((o, k) => ({ o, k })).sort((a, b) => (a.o.day < b.o.day ? 1 : a.o.day > b.o.day ? -1 : a.k - b.k)).slice(0, TOPIC_OPINION_MAX).map((x) => x.o);

async function formsSection(sb: SupabaseClient, def: TopicDef, days: string[], base: string): Promise<TopicForms> {
  const f = def.forms!;
  const apiKey = await getTallyApiKey();
  if (!apiKey) throw new Error("탈리 API 키가 없습니다. VOC › 설정에서 탈리 API 키를 넣으세요.");
  // 신청 폼도 결과 폼도 여럿일 수 있다(지금 폼 + 예전에 쓰던 폼) — 제출을 한데 모아 센다. 어느 폼에서 막혔는지 알 수 있게 오류에 폼 이름을 붙인다.
  const applyIds = [f.apply.id, ...(f.apply.earlier ?? [])], resultIds = f.result ? [f.result.id, ...(f.result.earlier ?? [])] : [];
  const read = (id: string, what: string) => tallySubs(id, apiKey).catch((e) => {
    const msg = `${what} ${id}: ${e instanceof Error ? e.message : String(e)}`;
    console.log(`[board-topic] ${def.id} 폼 읽기 실패 ${msg.slice(0, 300)}`);
    throw new Error(msg);
  });
  const [aps, rss] = await timeout(Promise.all([
    Promise.all(applyIds.map((id) => read(id, "신청 폼"))),
    Promise.all(resultIds.map((id) => read(id, "결과 폼"))),
  ]), 60_000, "탈리");
  const ap = { subs: aps.flatMap((x) => x.subs), truncated: aps.some((x) => x.truncated) };
  const hasResult = rss.length > 0;
  // 점검 기록(건수·날짜·문항 제목만 — 번호·이름 없음): 폼과 주문이 어떻게 이어졌는지 계산할 때마다 서버 기록에 **한 줄로** 남긴다
  //  (2026-12-11 구매자 수·완료자 수 대조). 서버 기록 조회는 요청마다 첫 줄만 보여 주므로 여러 줄로 나누지 않는다.
  const dayRange = (subs: FormSub[]) => { const ds = subs.map((s) => s.day).sort(); return ds.length ? `${ds[0]}~${ds[ds.length - 1]}` : ""; };
  const formInfo = (id: string, subs: FormSub[]) => {
    const lens: Record<string, number> = {}; for (const s of subs) lens[s.plen] = (lens[s.plen] || 0) + 1;
    const bare = subs.filter((s) => !s.phone), answered: Record<string, number> = {};   // 번호 없는 제출이 어떤 문항에 답했는지(문항 제목별 건수) — 연락처 칸이 없던 것인지 비워 둔 것인지 가른다
    for (const s of bare) for (const t of s.ans) answered[t] = (answered[t] || 0) + 1;
    return { 폼: id, 제출: subs.length, 날짜: dayRange(subs), 번호읽음: subs.length - bare.length, 번호없는날짜: dayRange(bare), 연락처칸자릿수: lens, ...(bare.length ? { 번호없는제출이답한문항: answered } : {}) };
  };
  const titles = (qs: TallyQ[]) => qs.map((q) => `${(q.type || "").replace(/^INPUT_/, "")}:${(q.title || "").replace(/\s+/g, " ").trim().slice(0, 18)}`);
  const diag: Record<string, unknown> = { base, 신청폼: applyIds.map((id, k) => formInfo(id, aps[k].subs)), 인증폼: resultIds.map((id, k) => formInfo(id, rss[k].subs)) };
  const n = days.length, idx = new Map(days.map((x, i) => [x, i]));
  const out: TopicForms = { ok: true, apply: zeros(n), people: zeros(n), result: hasResult ? zeros(n) : null, done: zeros(n), resultPeople: hasResult ? zeros(n) : null,
    buy: { ok: true, people: zeros(n), rev: zeros(n), doneBuy: zeros(n), rep1: zeros(n), rep2: zeros(n), repRev: zeros(n), total: { buy: 0, doneBuy: 0, rep1: 0, rep2: 0 } },
    total: { people: 0, done: 0 }, opinions: [], resultUnmatched: 0, truncated: ap.truncated || rss.some((x) => x.truncated) };

  // 신청 — 사람마다 처음 신청한 날. 전화번호가 없는 제출은 신청으로 치지 않는다(2026-12-11 대표: "신청폼에서 전화번호가 없으면 신청하지 않은 걸로 쳐")
  //  — 신청자 수에도 제출 건수에도 넣지 않는다. 몇 건을 뺐는지는 점검 기록에만 남긴다.
  const firstDay = new Map<string, string>();   // 전화번호 → 처음 신청한 날
  let noPhone = 0;
  for (const s of ap.subs) {
    if (s.day > base) continue;   // 기준일 뒤(오늘) 제출은 다음 계산에
    if (!s.phone) { noPhone++; continue; }
    const i = idx.get(s.day);     // 180일보다 앞선 제출은 날짜 칸 없이 전체 기간 합계에만
    if (i != null) out.apply[i]++;
    const cur = firstDay.get(s.phone);
    if (!cur || s.day < cur) firstDay.set(s.phone, s.day);
  }
  for (const d of firstDay.values()) { out.total.people++; const i = idx.get(d); if (i != null) out.people[i]++; }

  // 결과 — 날짜별 제출 건수와, 신청한 사람 가운데 결과를 낸 사람(신청일 자리에). 결과를 처음 낸 날이 재구매를 세는 기준이 된다.
  //  지금 결과 폼의 제출은 모두 센다. 예전 결과 폼의 제출은 신청자와 전화번호가 같은 것만 센다
  //  (2026-12-11 대표: "여기 폼에서도 인증된 번호가 동일한 게 있다면 성공으로 보자") — 번호가 없거나 신청자가 아닌 제출은 어디에도 넣지 않는다.
  //  예전 인증 폼 NpLl1b 에는 연락처 칸이 없어(2026-12-11 서버 기록: 104건 모두 번호 없음) 지금은 이어지는 제출이 없다.
  const linked = (s: FormSub) => !!s.phone && firstDay.has(s.phone);
  const earlierRs = rss.slice(1).flatMap((x) => x.subs), earlierIn = earlierRs.filter(linked);
  const rs = hasResult ? { subs: [...rss[0].subs, ...earlierIn], questions: rss.flatMap((x) => x.questions) } : null;
  const resultDay = new Map<string, string>();   // 전화번호 → 처음 결과를 낸 날(신청한 사람만)
  if (rs && out.result && out.resultPeople) {
    const textQ = textQuestions(rs.questions, f.result?.textNames);
    const anyFirst = new Map<string, string>();   // 전화번호 → 처음 결과를 낸 날(신청 여부와 무관 — 사람 수를 세는 데 쓴다)
    for (const s of rs.subs) {
      if (s.day > base) continue;
      if (s.phone) { const cur = anyFirst.get(s.phone); if (!cur || s.day < cur) anyFirst.set(s.phone, s.day); }
      else { const j = idx.get(s.day); if (j != null) out.resultPeople[j]++; }
      const known = !!s.phone && firstDay.has(s.phone);
      if (known) { const cur = resultDay.get(s.phone!); if (!cur || s.day < cur) resultDay.set(s.phone!, s.day); }
      const i = idx.get(s.day); if (i == null) continue;
      out.result[i]++;
      if (!known) out.resultUnmatched++;
      const parts = opinionParts(s, textQ);
      if (parts.length) out.opinions.push({ day: s.day, score: null, parts });
    }
    for (const p of resultDay.keys()) { out.total.done++; const i = idx.get(firstDay.get(p)!); if (i != null) out.done[i]++; }
    for (const d of anyFirst.values()) { const i = idx.get(d); if (i != null) out.resultPeople[i]++; }
    out.opinions = newestFirst(out.opinions);
    // 인증 폼을 낸 사람이 신청자와 이어졌는지 — 번호를 못 읽었는지, 읽었는데 신청자에 없는지, 이름은 같은지를 본다(2026-12-11 대표: "위에는 완료자가 43명인데 밑에 완료자는 왜 저렇게 적어")
    const names = new Set(ap.subs.filter((s) => s.phone).map((s) => s.who).filter(Boolean)), tail4 = new Set([...firstDay.keys()].map((p) => p.slice(-4)));
    const lost = rs.subs.filter((s) => !linked(s)), cut = earlierRs.filter((s) => !linked(s));
    diag.인증 = { 낸사람: anyFirst.size + rs.subs.filter((s) => !s.phone).length, 신청자인사람: resultDay.size, 못이은제출: lost.length,
      그중이름이신청자와같음: lost.filter((s) => s.who && names.has(s.who)).length, 그중뒷4자리가신청자와같음: lost.filter((s) => s.phone && tail4.has(s.phone.slice(-4))).length,
      예전폼에서이은제출: earlierIn.length, 예전폼에서뺀제출: cut.length, 뺀것중이름이신청자와같음: cut.filter((s) => s.who && names.has(s.who)).length };
  }
  diag.신청자 = { 사람: firstDay.size, 번호없어뺀제출: noPhone };

  // 주문 — 신청한 사람의 고객 키로 주문 원장을 본다. 실패해도 신청·결과 숫자는 그대로 보여 준다.
  //  주문 쪽 고객 키는 주문 파일에 적힌 번호의 숫자 그대로로 만든다(sales-normalize — 국가코드 변환 없음). 같은 번호라도 파일에서
  //  앞자리 0 이 빠졌거나(엑셀 숫자 칸) 82 가 붙어 있었으면 다른 키가 된다 — 그 꼴의 키도 같은 사람으로 함께 찾는다(2026-12-11 구매자 수 점검).
  //  한 사람의 주문을 키 여러 개에서 모으므로 사람(전화번호)마다 한 번 센다. 신청 전 주문도 받아 '주문 기록은 있는데 신청 뒤에는 안 산 사람'을 가른다(점검용).
  try {
    const who = new Map<string, { apply: string; result: string | null }>();   // 전화번호 → 처음 신청한 날·처음 결과를 낸 날
    const keyOf = new Map<string, { phone: string; exact: boolean }>();        // 고객 키 → 그 사람(exact = 010… 그대로 만든 키)
    for (const [phone, d] of firstDay) {
      const rest = phone.replace(/^0/, "");   // 10…
      const forms = [phone, rest, `82${rest}`, `820${rest}`];
      let any = false;
      forms.forEach((p, j) => { const k = customerKey(p); if (k && !keyOf.has(k)) { keyOf.set(k, { phone, exact: j === 0 }); any = true; } });
      if (any) who.set(phone, { apply: d, result: resultDay.get(phone) ?? null });
    }
    const keys = [...keyOf.keys()];
    const buy: Extract<TopicForms["buy"], { ok: true }> = { ok: true, people: zeros(n), rev: zeros(n), doneBuy: zeros(n), rep1: zeros(n), rep2: zeros(n), repRev: zeros(n), total: { buy: 0, doneBuy: 0, rep1: 0, rep2: 0 } };
    // 사람 → 신청한 날부터의 주문 여부·매출, 결과를 낸 뒤의 주문 수·매출. alt = 다른 꼴의 키로만 찾은 주문이 있다
    const agg = new Map<string, { since: boolean; buyRev: number; repN: number; repRev: number; exact: boolean; alt: boolean }>();
    for (let c = 0; c < keys.length; c += KEY_CHUNK) {
      const rows = await runQ<{ k: string; d: string; rev: number; n: number }>(sb,
        `select o.customer_key as k, o.order_date::text as d, coalesce(sum(o.subtotal_amount), 0)::bigint as rev, count(distinct o.order_unit)::int as n from sales_orders o `
        + `where o.customer_key in (${keys.slice(c, c + KEY_CHUNK).map(lit).join(", ")}) and o.order_date <= '${base}' group by 1, 2`, ITEM_LIMIT);
      for (const r of rows) {
        const hit = keyOf.get(String(r.k)), d = String(r.d).slice(0, 10);
        const m = hit ? who.get(hit.phone) : undefined;
        if (!hit || !m) continue;
        const a = agg.get(hit.phone) || { since: false, buyRev: 0, repN: 0, repRev: 0, exact: false, alt: false };
        if (d >= m.apply) {
          a.since = true; a.buyRev += num(r.rev);
          if (hit.exact) a.exact = true; else a.alt = true;
          if (m.result && d > m.result) { a.repN += num(r.n); a.repRev += num(r.rev); }
        }
        agg.set(hit.phone, a);
      }
    }
    let before = 0, viaAlt = 0;   // 신청 전에만 주문한 사람 · 다른 꼴의 키로만 찾은 구매자
    for (const [phone, a] of agg) {
      if (!a.since) { before++; continue; }
      if (a.alt && !a.exact) viaAlt++;
      const m = who.get(phone)!, i = idx.get(m.apply);
      buy.total.buy++; if (i != null) { buy.people[i]++; buy.rev[i] += a.buyRev; }
      if (m.result) { buy.total.doneBuy++; if (i != null) buy.doneBuy[i]++; }   // 구매자 가운데 결과를 낸 사람(퍼널의 완료자)
      if (a.repN >= 1) { buy.total.rep1++; if (i != null) { buy.rep1[i]++; buy.repRev[i] += a.repRev; } }
      if (a.repN >= 2) { buy.total.rep2++; if (i != null) buy.rep2[i]++; }
    }
    out.buy = buy;
    diag.주문 = { 주문기록있는사람: agg.size, 신청전에만주문: before, 구매자: buy.total.buy, 다른꼴번호로찾은구매자: viaAlt, 결과낸사람: out.total.done, 완료자: buy.total.doneBuy,
      구매못찾은완료자: out.total.done - buy.total.doneBuy, 재구매: buy.total.rep1, 재재구매: buy.total.rep2 };
  } catch (e) { out.buy = fail(e); diag.주문 = `실패: ${errMsg(e).slice(0, 120)}`; }
  diag.문항 = { 신청폼: applyIds.map((id, k) => ({ 폼: id, 문항: titles(aps[k].questions) })), 인증폼: resultIds.map((id, k) => ({ 폼: id, 문항: titles(rss[k].questions) })) };
  console.log(`[board-topic] ${def.id} 점검 ${JSON.stringify(diag).slice(0, 3600)}`);
  return out;
}

// ── 결과 제출 폼(상품 주문형 주제 — 이유식 체험단) ── 날짜별 제출 건수와, 그 상품을 산 고객 가운데 결과를 낸 사람(처음 산 날 자리에).
//  제출한 사람의 전화번호 → 고객 키로 그 상품의 첫 구매일을 찾는다(custSection 의 '처음 산 날'과 같은 기준이라 처음 산 고객 수로 나눌 수 있다).
//  제출은 전체 기간을 받는다 — 결과를 낸 사람(미션 완료)의 재구매·재재구매를 전체 기간 합계(total)로 내려고. 제출 건수·설문·의견의 날짜 칸은 180일 안만.
async function submitSection(sb: SupabaseClient, def: TopicDef, days: string[], base: string): Promise<TopicSubmit> {
  const apiKey = await getTallyApiKey();
  if (!apiKey) throw new Error("탈리 API 키가 없습니다. VOC › 설정에서 탈리 API 키를 넣으세요.");
  const rs = await timeout(tallySubs(def.submit!.id, apiKey), 60_000, "탈리");
  const n = days.length, idx = new Map(days.map((x, i) => [x, i]));
  const out: TopicSubmit = { ok: true, count: zeros(n), done: zeros(n), rep1: zeros(n), rep2: zeros(n), repRev: zeros(n), total: { subs: 0, done: 0, rep1: 0, rep2: 0 },
    unmatched: 0, noPhone: 0, truncated: rs.truncated, survey: [], surveyAnswered: zeros(n), opinions: [] };
  // 설문 척도 문항 — 폼의 순서대로. 이름은 정의에 적어 둔 짧은 이름(없으면 문항 제목 그대로)
  const names = def.submit!.scaleNames || [];
  const scaleQ = new Map<string, TopicSubmit["survey"][number]>();
  if (def.submit!.scaleMax) for (const q of rs.questions) {
    if (!/SCALE|RATING/i.test(q.type || "")) continue;
    const title = (q.title || "").replace(/\s+/g, " ").trim();
    scaleQ.set(q.id, { label: names.find(([m]) => title.includes(m))?.[1] || title || "(제목 없음)", sum: zeros(n), n: zeros(n) });
  }
  const textQ = textQuestions(rs.questions, def.submit!.textNames);
  const byKey = new Map<string, number>();   // 고객 키 → 180일 안의 제출 건수(0 = 그보다 먼저 냈다)
  for (const s of rs.subs) {
    if (s.day > base) continue;   // 기준일 뒤(오늘) 제출은 다음 계산에
    out.total.subs++;
    const i = idx.get(s.day);
    const k = s.phone ? customerKey(s.phone) : "";
    if (k) byKey.set(k, (byKey.get(k) || 0) + (i != null ? 1 : 0));
    if (i == null) continue;      // 180일보다 앞선 제출 — 전체 기간 합계에만 들어간다
    out.count[i]++;
    if (!k) out.noPhone++;
    let scoreSum = 0, scoreN = 0;
    for (const [qid, v] of s.scales) { const q = scaleQ.get(qid); if (q) { q.sum[i] += v; q.n[i]++; scoreSum += v; scoreN++; } }
    if (scoreN > 0) out.surveyAnswered[i]++;
    const parts = opinionParts(s, textQ);
    if (parts.length) out.opinions.push({ day: s.day, score: scoreN > 0 ? Math.round((scoreSum / scoreN) * 10) / 10 : null, parts });
  }
  // 결과를 낸 사람의 첫 구매일과, 그 뒤 주제 밖 상품의 주문 수·매출(재구매 1번 이상, 재재구매 2번 이상)
  const keys = [...byKey.keys()], matched = new Set<string>(), other = otherSql(def);
  for (let c = 0; c < keys.length; c += KEY_CHUNK) {
    const rows = await runQ<{ k: string; d: string; n: number; rev: number }>(sb,
      `with t as (select o.customer_key, min(o.order_date) as first_t from sales_orders o `
      + `where o.customer_key in (${keys.slice(c, c + KEY_CHUNK).map(lit).join(", ")}) and o.order_date <= '${base}' and (${prodSql(def)}) group by 1) `
      + `select t.customer_key as k, t.first_t::text as d, (count(distinct o.order_unit) filter (where ${other}))::int as n, coalesce(sum(o.subtotal_amount) filter (where ${other}), 0)::bigint as rev `
      + `from t join sales_orders o on o.customer_key = t.customer_key where o.order_date <= '${base}' group by 1, 2`);
    for (const r of rows) {
      matched.add(String(r.k));
      const i = idx.get(String(r.d)), repN = num(r.n);   // 180일보다 먼저 산 고객은 전체 기간 합계에만
      out.total.done++; if (i != null) out.done[i]++;
      if (repN >= 1) { out.total.rep1++; if (i != null) { out.rep1[i]++; out.repRev[i] += num(r.rev); } }
      if (repN >= 2) { out.total.rep2++; if (i != null) out.rep2[i]++; }
    }
  }
  for (const [k, cnt] of byKey) if (!matched.has(k)) out.unmatched += cnt;   // 그 상품을 산 기록을 찾지 못한 제출
  // 보정값 — 연락처가 없던 예전 방식 제출을 한 번 대조해 굳힌 숫자(TopicDef.submit.legacy). 이은 사람·재구매·재재구매에 더한다.
  for (const [d, done, r1, r2, rev] of def.submit!.legacy?.rows ?? []) {
    const i = idx.get(d);
    out.total.done += done; out.total.rep1 += r1; out.total.rep2 += r2;
    if (i != null) { out.done[i] += done; out.rep1[i] += r1; out.rep2[i] += r2; out.repRev[i] += rev; }
  }
  out.survey = [...scaleQ.values()].filter((q) => sum(q.n) > 0);
  out.opinions = newestFirst(out.opinions);
  return out;
}

export async function buildTopic(sb: SupabaseClient, def: TopicDef, base: string): Promise<TopicSnapshot> {
  const days = Array.from({ length: BOARD_DAYS }, (_, i) => shift(base, i - (BOARD_DAYS - 1)));
  const isForm = !!def.forms;   // 폼 신청형 — 상품 주문·고객 집계를 하지 않는다
  const [sales, cust, ga, meta, forms, submit] = await Promise.all([
    isForm ? Promise.resolve(null) : salesSection(sb, def, days, base).catch(fail),
    isForm ? Promise.resolve(null) : custSection(sb, def, days, base).catch(fail),
    def.landing && isGaConfigured() ? gaSection(def, days, base).catch(fail) : Promise.resolve(null),
    def.metaCampaignLike.length && isMetaAdConfigured() ? metaSection(def, days).catch(fail) : Promise.resolve(null),
    isForm ? formsSection(sb, def, days, base).catch(fail) : Promise.resolve(null),
    !isForm && def.submit ? submitSection(sb, def, days, base).catch(fail) : Promise.resolve(null),
  ]);
  return { v: TOPIC_VERSION, id: def.id, cond: JSON.stringify(def), base, builtAt: new Date().toISOString(), builtDay: kstToday(), days, sales, cust, ga, meta, forms, submit };
}

/** 주제 하나의 묶음 — 저장된 것이 오늘 계산됐고 정의·기준일이 같으면 그대로, 아니면 계산해 저장한다. force = [다시 계산](1분 안 연타 거절). */
export async function topicData(id: string, opts: { force?: boolean } = {}): Promise<TopicSnapshot> {
  const def = TOPICS.find((t) => t.id === id);
  if (!def) throw new TopicError("없는 주제입니다. 화면을 새로 고치세요.", 404);
  const sb = supabaseAdmin();
  const base = (await readBoard())?.base ?? (await salesFingerprint(sb)).base;   // 본 묶음과 같은 기준일
  const old = (await readKvSoft<TopicSnapshot>(kvData(id))).value;
  if (old && old.v === TOPIC_VERSION && Array.isArray(old.days) && old.cond === JSON.stringify(def)) {
    if (opts.force && Date.now() - Date.parse(old.builtAt) < MANUAL_GAP_MS) throw new TopicError("방금 계산했습니다. 1분 뒤에 다시 누르세요.", 409);
    if (!opts.force && old.base === base && old.builtDay === kstToday()) return old;
  }
  const data = await buildTopic(sb, def, base);
  await mutateKv<TopicSnapshot>(kvData(id), () => data);
  return data;
}
