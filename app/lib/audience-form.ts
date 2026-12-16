// 오디언스 추출 — 탈리 신청자(2026-12-16 대표: "챌린지 신청자 중 구매자가 적어서 … 이들에게 메시지를 보낼 수 있게 리스트를",
//  "엑셀 추출도 되고 알림톡 발송도 하게끔"). 서버 전용.
//  고른 탈리 폼에 답한 사람이 대상이다. 구매 고객·정기배송 고객과 달리 이름·전화번호가 매출 원장이 아니라 폼의 답에서 온다
//  (신청만 하고 사지 않은 사람은 sales_customers 에 없다). 폼의 응답은 그 자리에서 탈리 API 로 읽고 저장하지 않는다.
//  ■ 사람 = 전화번호 하나(주요 지표 [다이어트 챌린지] 퍼널과 같은 기준 — 이름으로 잇지 않는다). 같은 번호로 여러 번 답해도 한 명이다.
//    신청일 = 그 번호로 처음 답한 날(한국 날짜). 신청일 조건은 이 날짜에 건다.
//  ■ 휴대폰 번호로 읽히지 않는 응답은 뺀다 — 보낼 곳이 없다. 퍼널은 구매와 잇는 데에만 뒷 8자리로 번호를 추정하지만(board-topic.ts matchPhone),
//    여기서는 추정한 번호로 보내지 않는다. 그래서 퍼널의 신청자 수보다 적을 수 있다 — 몇 건을 뺐는지 결과에 함께 돌려준다.
//  ■ 신청 뒤 구매 = 신청한 날부터 지금까지의 주문(모든 채널, 그날 주문 포함). 주문 쪽 고객 키는 주문 파일에 적힌 번호의 숫자 그대로라
//    앞자리 0 이 빠졌거나 82 가 붙은 꼴의 키도 같은 사람으로 찾는다(퍼널과 같은 규칙 — 2026-12-11 구매자 수 점검).
//  ■ 읽지 못하면 멈춘다 — 탈리 호출이 실패하거나 응답·주문이 상한을 넘으면 오류로 끝낸다
//    (docs/ledger-standard.md S4: 잘린 조회를 '구매 없음'으로 읽고 보내지 않는다).
//  ■ 기록에는 조건(폼·신청일·구매 여부)과 인원만 남는다 — 전화번호·이름은 남기지 않는다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { runLong } from "./audience";
import { normalizeExcludeForms, excludeText, type ExcludeForm } from "./audience-tally";
import { customerKey } from "./sales-normalize";
import { findPhone } from "./form-sms";
import { getTallyApiKey, tallyFetch, mapTallySubmission, type TallyQ, type TallySub } from "./voc-tally";

export type FormBuy = "none" | "bought";
export const FORM_BUY_LABEL: Record<FormBuy, string> = { none: "신청 뒤 구매 없음", bought: "신청 뒤 구매 있음" };
export type FormCond = {
  mode: "form";
  form?: ExcludeForm;             // 대상 폼(하나)
  from?: string; to?: string;     // 신청일(그 번호로 처음 답한 날)
  buy?: FormBuy;                  // 신청 뒤 구매 — 없으면 가리지 않는다
  excludeForms?: ExcludeForm[];   // 탈리 폼 응답자 빼기(audience-tally.ts) — 찾은 신청자에서 뺀다
};
// 신청자 한 명. customer_key 는 응답자 빼기(dropResponders)와 맞추는 데 쓴다. bought = 신청한 날부터의 주문이 한 줄이라도 있다
export type FormRow = { customer_key: string; name: string; phone: string; applied: string; bought: boolean; orders: number; amount: number; first_buy: string | null; last_buy: string | null };
// responses = 읽은 응답 수, noPhone = 휴대폰 번호를 읽지 못한 응답 수, people = 신청자 수(구매 여부로 가리기 전), buyers = 그중 신청 뒤에 산 사람 — 모두 신청일 조건 안에서 센다
export type FormFound = { rows: FormRow[]; responses: number; noPhone: number; people: number; buyers: number };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: unknown): s is string => typeof s === "string" && DATE_RE.test(s) && !isNaN(Date.parse(`${s}T00:00:00Z`));
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

export const isFormCond = (raw: unknown): boolean => !!raw && typeof raw === "object" && (raw as { mode?: unknown }).mode === "form";

export function normalizeFormCond(raw: unknown): FormCond {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const c: FormCond = { mode: "form" };
  c.form = normalizeExcludeForms([o.form])?.[0];
  if (validDate(o.from)) c.from = o.from;
  if (validDate(o.to)) c.to = o.to;
  if (o.buy === "none" || o.buy === "bought") c.buy = o.buy;
  c.excludeForms = normalizeExcludeForms(o.excludeForms);
  for (const k of Object.keys(c) as (keyof FormCond)[]) if (c[k] === undefined) delete c[k];
  return c;
}
export function formCondError(c: FormCond): string | null {
  if (!c.form) return "탈리 폼을 고르세요.";
  if (c.from && c.to && c.from > c.to) return "신청일의 시작일이 종료일보다 뒤입니다.";
  return null;
}

// 기록·화면에 남기는 조건 한 줄
export function formSummary(c: FormCond): string {
  const parts: string[] = ["탈리 신청자", `'${c.form?.name || ""}'`];
  if (c.from || c.to) parts.push(`신청일 ${c.from || "처음"}~${c.to || "오늘"}`);
  if (c.buy) parts.push(FORM_BUY_LABEL[c.buy]);
  if (c.excludeForms?.length) parts.push(excludeText(c.excludeForms));
  return parts.join(" · ");
}
// 엑셀 '추출 정보' 시트용
export function formLines(c: FormCond): [string, string][] {
  const out: [string, string][] = [["대상", "탈리 신청자"], ["탈리 폼", c.form?.name || ""]];
  if (c.from || c.to) out.push(["신청일", `${c.from || "처음"} ~ ${c.to || "오늘"}`]);
  out.push(["신청 뒤 구매", c.buy ? FORM_BUY_LABEL[c.buy] : "가리지 않음"]);
  if (c.excludeForms?.length) out.push(["탈리 응답자 제외", c.excludeForms.map((f) => f.name).join(", ")]);
  return out;
}

// ── 탈리 응답 읽기 ──
const PAGE_SIZE = 100;
const MAX_PAGES = 50;   // 폼 하나에 응답 5,000건까지 — 넘으면 일부만 뽑게 되므로 멈춘다(탈리 호출 한도: 분당 100회)
type Answer = { label?: string; value?: unknown };
const NAME_LABEL = /이름|성함|성명|name/i;   // 이름 문항의 제목
const kstDay = (iso: string | undefined) => { const t = Date.parse(String(iso || "")); return Number.isFinite(t) ? new Date(t + 9 * 3600e3).toISOString().slice(0, 10) : ""; };
// 이름 — 알림톡의 '고객 이름' 자리와 엑셀에만 쓴다(사람을 잇는 데는 쓰지 않는다). 번호·긴 글이 든 답은 이름으로 보지 않는다
function findName(answers: Answer[]): string {
  for (const a of answers) {
    if (!NAME_LABEL.test(String(a?.label ?? ""))) continue;
    const v = String(a?.value ?? "").replace(/\s+/g, " ").trim();
    if (v && v.length <= 30 && !/\d{5,}/.test(v)) return v;
  }
  return "";
}
type Applicant = { phone: string; name: string; applied: string };
type Sub = { day: string; phone: string | null; name: string };
async function readSubs(form: ExcludeForm): Promise<Sub[]> {
  const apiKey = await getTallyApiKey();
  if (!apiKey) throw new Error("탈리 API 키가 없어 신청자를 읽지 못했습니다 — 관리자 › 설정 › 연결에서 Tally 키를 넣으세요.");
  const qmap = new Map<string, TallyQ>();
  const seen = new Set<string>();
  const subs: Sub[] = [];
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new Error(`탈리 '${form.name}' 응답이 ${(PAGE_SIZE * MAX_PAGES).toLocaleString("ko-KR")}건을 넘어 다 읽지 못했습니다 — 일부만으로 뽑으면 빠지는 신청자가 생기므로 멈췄습니다.`);
    let json: { questions?: TallyQ[]; submissions?: TallySub[]; hasMore?: boolean };
    try { json = await tallyFetch(`/forms/${encodeURIComponent(form.id)}/submissions?filter=completed&limit=${PAGE_SIZE}&page=${page}`, apiKey); }
    catch (e) { throw new Error(`탈리 '${form.name}' 응답을 읽지 못했습니다 — ${e instanceof Error ? e.message : "오류"}`); }
    for (const q of json.questions || []) if (q.id) qmap.set(q.id, q);
    const list = json.submissions || [];
    for (const s of list) {
      if (!s?.id || seen.has(s.id)) continue;
      seen.add(s.id);
      const day = kstDay(s.submittedAt);
      if (!day) continue;
      const answers = ((mapTallySubmission(s, qmap, form.id) as { answers?: Answer[] }).answers || []);
      subs.push({ day, phone: findPhone(answers), name: findName(answers) });
    }
    if (!json.hasMore || list.length === 0) break;
  }
  return subs;
}

// ── 신청한 날부터의 주문 ──
const KEY_CHUNK = 200;      // 고객 키를 한 번에 이만큼씩 조회
const ROW_LIMIT = 50_000;   // 한 번의 조회가 받는 줄 수(고객 키 × 주문일) — 닿으면 잘린 것이라 멈춘다
type Buy = { orders: number; amount: number; first: string; last: string };
async function ordersSince(sb: SupabaseClient, people: Applicant[]): Promise<Map<string, Buy>> {
  const out = new Map<string, Buy>();
  if (!people.length) return out;
  const applied = new Map(people.map((p) => [p.phone, p.applied]));
  const keyOf = new Map<string, string>();   // 고객 키 → 그 사람의 전화번호
  let minDay = people[0].applied;
  for (const p of people) {
    if (p.applied < minDay) minDay = p.applied;
    const rest = p.phone.replace(/^0/, "");   // 10…
    for (const v of [p.phone, rest, `82${rest}`, `820${rest}`]) { const k = customerKey(v); if (k && !keyOf.has(k)) keyOf.set(k, p.phone); }
  }
  const keys = [...keyOf.keys()];
  for (let c = 0; c < keys.length; c += KEY_CHUNK) {
    const rows = await runLong<{ k: string; d: string; rev: number; n: number }>(sb,
      `select o.customer_key as k, o.order_date::text as d, coalesce(sum(o.subtotal_amount), 0)::bigint as rev, count(distinct o.order_unit)::int as n from sales_orders o `
      + `where o.customer_key in (${keys.slice(c, c + KEY_CHUNK).map(lit).join(", ")}) and o.order_date >= ${lit(minDay)} group by 1, 2`, ROW_LIMIT);
    if (rows.length >= ROW_LIMIT) throw new Error("주문이 너무 많아 다 읽지 못했습니다 — 신청일 범위를 좁힌 뒤 다시 찾으세요.");
    for (const r of rows) {
      const phone = keyOf.get(String(r.k)), d = String(r.d).slice(0, 10);
      const from = phone ? applied.get(phone) : undefined;
      if (!phone || !from || d < from) continue;   // 신청 전 주문은 세지 않는다
      const b = out.get(phone) || { orders: 0, amount: 0, first: d, last: d };
      b.orders += Number(r.n) || 0; b.amount += Number(r.rev) || 0;
      if (d < b.first) b.first = d;
      if (d > b.last) b.last = d;
      out.set(phone, b);
    }
  }
  return out;
}

export async function findFormAudience(sb: SupabaseClient, c: FormCond): Promise<FormFound> {
  if (!c.form) throw new Error("탈리 폼을 고르세요.");
  const subs = await readSubs(c.form);
  // 사람마다 처음 답한 날 — 전체 응답으로 정한 뒤에 신청일 조건을 건다(기간 앞에 이미 신청한 사람이 기간 안의 신청자로 잡히지 않게)
  const first = new Map<string, Applicant>();
  for (const s of subs) {
    if (!s.phone) continue;
    const cur = first.get(s.phone);
    if (!cur) first.set(s.phone, { phone: s.phone, name: s.name, applied: s.day });
    else if (s.day < cur.applied) { cur.applied = s.day; if (s.name) cur.name = s.name; }
    else if (!cur.name && s.name) cur.name = s.name;
  }
  const inRange = (d: string) => (!c.from || d >= c.from) && (!c.to || d <= c.to);
  const scoped = subs.filter((s) => inRange(s.day));
  const people = [...first.values()].filter((p) => inRange(p.applied));
  const buys = await ordersSince(sb, people);
  const all: FormRow[] = people.map((p) => {
    const b = buys.get(p.phone);
    return { customer_key: customerKey(p.phone), name: p.name, phone: p.phone, applied: p.applied, bought: !!b, orders: b?.orders ?? 0, amount: b?.amount ?? 0, first_buy: b?.first ?? null, last_buy: b?.last ?? null };
  });
  const rows = (c.buy === "none" ? all.filter((r) => !r.bought) : c.buy === "bought" ? all.filter((r) => r.bought) : all)
    .sort((a, b) => (a.applied < b.applied ? 1 : a.applied > b.applied ? -1 : a.phone < b.phone ? -1 : 1));   // 최근에 신청한 사람부터
  return { rows, responses: scoped.length, noPhone: scoped.filter((s) => !s.phone).length, people: all.length, buyers: all.filter((r) => r.bought).length };
}
