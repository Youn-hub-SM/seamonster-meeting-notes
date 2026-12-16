// 주간 종합 리포트의 '금~일 매출' 구역 (2026-12-16 대표 결정: 월요일에는 주간 종합 리포트 한 통만 — docs/report-merge-plan.md 결정 1).
//  월요일에 따로 나가던 금~일 매출 리포트의 내용을 이 구역이 싣는다. 재료 = 그 리포트가 쓰던 집계 그대로
//  (sales-report.ts computeDailyStats, 기준일 = 그 주의 일요일 → 금~일 묶음). 주간 명세(analyst-period.ts)가 '1. 매출' 다음, '2. 광고' 앞에 끼운다.
//  순수 함수(DB·네트워크 없음) — 서버 모듈(sales-report)은 타입으로만 가져온다.
//  금액 = 원 단위 천단위 쉼표(주간 '1. 매출' 표와 같은 표기).
//  기준: 채널별 매출·주문 수·객단가 = 소매(도매는 한 줄로 따로 — 발주 전량이 발송완료일에 잡혀 들쭉날쭉이라 증감 색을 입히지 않는다).
//        누적·예상·채널별 이번달·Top 10·정기배송 비중 = 전체(도매 포함, 옛 매출 리포트와 같은 값).
//  표 머리의 '증감' 열과 첫 칸 '합계' 행은 화면(/briefing SalesTable)·메일(report-email.ts)이 매출 표 규칙으로 색·굵기를 입힌다(report-sections SEC.weekend).
import type { DailyStats, ChannelDecomp, TopSku } from "./sales-report";

export const WEEKLY_LAYOUT = "weekend-1"; // facts.layout — 금~일 매출 구역을 실은 주간 리포트. 이 값이 없는 옛 주간 리포트는 다음 생성 때 다시 만든다(analyst.ts runReport)
export const WEEKEND_HEADING = "금~일 매출";
const WHOLESALE = "도매"; // analyst.ts WHOLESALE 과 같은 값(서버 모듈이라 값을 가져오지 않는다)

const has = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const num = (n: number) => Math.round(n).toLocaleString("en-US");
const won = (n: number) => `${num(n)}원`;
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
const WD = ["일", "월", "화", "수", "목", "금", "토"];
const wd = (ymd: string) => WD[new Date(`${ymd}T00:00:00Z`).getUTCDay()];
const pc = (c: number, p: number): number | null => (p > 0 ? ((c - p) / p) * 100 : null);
// 증감 글자 — '+3.2%' · '-1.5%' · 0 은 '0.0%'(부호 없음 = 색 없음) · 비교 값이 없으면 '-'
const pctT = (p: number | null | undefined): string => {
  if (!has(p)) return "-";
  const v = Math.round(p * 10) / 10;
  return v === 0 ? "0.0%" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
};
const cell = (s: unknown) => String(s ?? "").replace(/[|\r\n]+/g, "/").replace(/\s+/g, " ").trim() || "-";
const table = (heads: string[], rows: string[][]): string[] => [`| ${heads.join(" | ")} |`, `|${heads.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`), ""];
const prevRev = (r: ChannelDecomp) => (has(r.prev_revenue) ? r.prev_revenue : r.prev_aov * r.prev_orders); // 옛 저장분에는 prev_revenue 가 없다
const skuName = (t: TopSku) => `${t.rank}. ${t.label || t.name || t.code}`;
const rankMove = (t: TopSku) => (t.prev_rank == null ? "새로 진입" : t.prev_rank === t.rank ? "-" : t.prev_rank > t.rank ? `${t.prev_rank - t.rank} 상승` : `${t.rank - t.prev_rank} 하락`);

/** 금~일 소매 요일별 매출 — 주간 매출 사실의 요일별 흐름(analyst-period.ts trend, 도매 제외)에서 그 사흘만 */
export type RetailDay = { d: string; rev: number };

/**
 * '## 금~일 매출 (M/D~M/D)' 구역의 글(마크다운). sd 가 없으면: note 가 있을 때는 집계 실패 한 줄, 없으면 빈 글(구역 없음).
 * retailDays = 그 주의 요일별 소매 매출(있으면 요일별 표에 소매 칸이 생긴다).
 */
export function weekendMd(sd: DailyStats | null | undefined, opts: { note?: string | null; retailDays?: RetailDay[] | null } = {}): string {
  if (!sd || !sd.is_sunday) return opts.note ? [`## ${WEEKEND_HEADING}`, `금~일 매출 집계를 만들지 못했습니다 (${cell(opts.note)}).`].join("\n") : "";
  const out: string[] = [`## ${WEEKEND_HEADING} (${md(sd.window_start)}~${md(sd.window_end)})`];

  // 소매 합계 — 채널별 건수 × 객단가(비교 = 지난주 금~일)에서 도매를 뺀 합
  const retail = sd.decomp.filter((r) => r.name !== WHOLESALE);
  const whole = sd.decomp.find((r) => r.name === WHOLESALE) ?? null;
  const sum = retail.reduce((a, r) => ({ rev: a.rev + r.revenue, orders: a.orders + r.orders, qty: a.qty + r.qty_per_order * r.orders, pRev: a.pRev + prevRev(r), pOrders: a.pOrders + r.prev_orders }), { rev: 0, orders: 0, qty: 0, pRev: 0, pOrders: 0 });
  const aov = sum.orders ? sum.rev / sum.orders : 0, pAov = sum.pOrders ? sum.pRev / sum.pOrders : 0;
  const rp = pc(sum.rev, sum.pRev);
  const prevSpan = `${md(sd.decomp_prev_start)}~${md(sd.decomp_prev_end)}`;
  out.push([
    `소매 ${won(sum.rev)}${whole ? `, 도매 ${won(whole.revenue)}` : ""}.`,
    rp != null ? `소매는 지난주 금~일(${prevSpan})보다 ${Math.abs(rp).toFixed(1)}% ${rp >= 0 ? "많습니다" : "적습니다"}.` : "",
  ].filter(Boolean).join(" "), "");

  // 요일별 — 전체는 옛 매출 리포트의 일별 합계(도매 포함), 소매는 주간 요일별 흐름에서
  const days = sd.day_breakdown ?? [];
  if (days.length) {
    const rd = new Map((opts.retailDays ?? []).map((x) => [x.d, x.rev]));
    const withRetail = days.every((x) => rd.has(x.date));
    out.push("### 요일별");
    out.push(...table(["요일", ...(withRetail ? ["소매"] : []), "전체"], [
      ...days.map((x) => [`${wd(x.date)} (${md(x.date)})`, ...(withRetail ? [num(rd.get(x.date) ?? 0)] : []), num(x.revenue)]),
      ["합계", ...(withRetail ? [num(days.reduce((a, x) => a + (rd.get(x.date) ?? 0), 0))] : []), num(days.reduce((a, x) => a + x.revenue, 0))],
    ]));
  }

  // 채널별 매출·주문 수·객단가 — 소매, 지난주 금~일 대비
  if (retail.length) {
    out.push(`### 채널별 매출 (지난주 금~일 ${prevSpan} 대비)`);
    out.push(...table(["채널", "금~일", "지난주 금~일", "증감"], [
      ...retail.map((r) => [r.name, num(r.revenue), num(prevRev(r)), pctT(pc(r.revenue, prevRev(r)))]),
      ["소매 합계", num(sum.rev), num(sum.pRev), pctT(rp)],
    ]));
    if (whole) { out.pop(); out.push(`- 도매 ${won(whole.revenue)} (지난주 금~일 ${won(prevRev(whole))}), 도매를 더한 전체 ${won(sd.decomp_total.revenue)}`, ""); }
    out.push("### 주문 수 (지난주 금~일 대비)");
    out.push(...table(["채널", "주문", "지난주", "증감"], [
      ...retail.map((r) => [r.name, `${num(r.orders)}건 (주문당 ${r.qty_per_order.toFixed(1)}개)`, `${num(r.prev_orders)}건`, pctT(pc(r.orders, r.prev_orders))]),
      ["소매 합계", `${num(sum.orders)}건 (주문당 ${(sum.orders ? sum.qty / sum.orders : 0).toFixed(1)}개)`, `${num(sum.pOrders)}건`, pctT(pc(sum.orders, sum.pOrders))],
    ]));
    out.push("### 객단가 (원, 지난주 금~일 대비)");
    out.push(...table(["채널", "객단가", "지난주", "증감"], [
      ...retail.map((r) => [r.name, num(r.aov), r.prev_aov ? num(r.prev_aov) : "-", pctT(r.prev_aov ? pc(r.aov, r.prev_aov) : null)]),
      ["소매 합계", num(aov), pAov ? num(pAov) : "-", pctT(pAov ? pc(aov, pAov) : null)],
    ]));
  }

  // 주문 구성 — 금~일
  const both = sd.new_cust + sd.repeat_cust, neu = both ? Math.round((sd.new_cust / both) * 100) : 0;
  out.push("### 주문 구성 (금~일)");
  if (both) out.push(`- 신규 ${num(sd.new_cust)}명 (${neu}%), 재구매 ${num(sd.repeat_cust)}명 (${100 - neu}%)`);
  if (sd.unclassified_orders > 0) out.push(`- 신규·재구매 미분류 ${num(sd.unclassified_orders)}건 (${won(sd.unclassified_revenue)})`);
  const codes = (c: string) => (c && c !== "-" ? ` (품목코드 ${cell(c)})` : "");
  out.push(`- 최고 주문 ${won(sd.max_order)}${codes(sd.max_order_codes)}`, `- 최저 주문 ${won(sd.min_order)}${codes(sd.min_order_codes)}`, "");

  // 누적과 예상 — 전체(도매 포함)
  out.push(`### 누적과 예상 (${sd.month}/1~${sd.month}/${sd.day}, 도매 포함)`);
  out.push(...table(["항목", "값", "비교", "증감"], [
    ["이번달 매출", won(sd.mtd_sales), `지난달 같은 기간 ${won(sd.mtd_prev_sales)}`, pctT(sd.mtd_pct)],
    ["이번달 주문", `${num(sd.mtd_orders)}건`, `지난달 같은 기간 ${num(sd.mtd_prev_orders)}건`, pctT(pc(sd.mtd_orders, sd.mtd_prev_orders))],
    ["이번달 객단가", won(sd.mtd_aov), `지난달 같은 기간 ${won(sd.mtd_prev_aov)}`, pctT(pc(sd.mtd_aov, sd.mtd_prev_aov))],
    ["월말 예상", won(sd.month_runrate), `지난달 전체 ${won(sd.prev_month_sales)}`, pctT(sd.month_rr_pct)],
    ["올해 누적", won(sd.ytd_sales), `작년 같은 기간 ${won(sd.ytd_prev_sales)}`, pctT(sd.ytd_pct)],
    ["연말 예상", won(sd.year_runrate), `작년 전체 ${won(sd.last_year_sales)}`, pctT(sd.year_rr_pct)],
  ]));

  // 채널별 이번달 — 월말 예상 = 지금까지의 하루 평균 × 그 달 날수
  const dim = new Date(Date.UTC(sd.year, sd.month, 0)).getUTCDate();
  const run = (m: number) => (sd.day > 0 ? (m / sd.day) * dim : 0);
  const cs = Object.values(sd.channel_summary ?? {}).filter((c) => c.month > 0 || c.prev_month > 0).sort((a, b) => b.month - a.month);
  if (cs.length) {
    out.push(`### 채널별 이번달 (${sd.month}/1~${sd.month}/${sd.day})`);
    out.push(...table(["채널", "이번달 누적", "월말 예상", "지난달 전체", "증감"], [
      ...cs.map((c) => [c.name, num(c.month), num(run(c.month)), num(c.prev_month), pctT(pc(run(c.month), c.prev_month))]),
      ["전체 합계", num(sd.mtd_sales), num(sd.month_runrate), num(sd.prev_month_sales), pctT(sd.month_rr_pct)],
    ]));
  }

  // 상품 — 금~일 Top 10, 이번달 누적 Top 10(순위는 지난달 같은 기간 대비)
  if (sd.top10.length) {
    out.push(`### 금~일 많이 팔린 상품 Top ${sd.top10.length}`);
    out.push(...table(["상품", "수량", "매출", "비중"], sd.top10.map((t) => [skuName(t), `${num(t.qty)}개`, num(t.revenue), `${t.share.toFixed(1)}%`])));
  }
  if (sd.month_top10.length) {
    out.push(`### 이번달 누적 Top ${sd.month_top10.length} (순위는 지난달 같은 기간 대비)`);
    out.push(...table(["상품", "이번달 누적", "순위"], sd.month_top10.map((t) => [skuName(t), num(t.revenue), rankMove(t)])));
  }

  // 정기배송 — 숫자는 정기배송 분석의 자동 수집, 매출은 결제 주문번호를 매출 원장과 맞춘 값(sales-report.ts)
  const s = sd.subscription;
  if (s || sd.subscription_error) out.push("### 정기배송");
  if (!s && sd.subscription_error) out.push(`- 정기배송 수치를 모으지 못했습니다 (${cell(sd.subscription_error)})`, "");
  if (s) {
    const diff = s.prev_active == null ? null : s.active - s.prev_active;
    out.push(
      `- 이용중 ${num(s.active)}명${diff != null && s.prev_as_of ? ` (${md(s.prev_as_of)}보다 ${diff === 0 ? "변화 없음" : `${diff > 0 ? "+" : "-"}${num(Math.abs(diff))}명`})` : ""}, 일시정지 ${num(s.pause)}명`,
      `- 금~일 신규 ${num(s.new_cnt)}건, 해지 ${num(s.cancel_cnt)}건, 재개 ${num(s.resume_cnt)}건`,
      `- 금~일 정기배송 매출 ${won(s.sub_revenue)} (${s.sub_share > 0 ? `전체의 ${s.sub_share.toFixed(1)}%, ` : ""}주문 ${num(s.sub_orders)}건)`,
      ...(s.sub_revenue_month != null ? [`- 이번달 정기배송 매출 ${won(s.sub_revenue_month)}${s.sub_share_month != null && s.sub_share_month > 0 ? ` (전체의 ${s.sub_share_month.toFixed(1)}%)` : ""}`] : []),
      `- 첫결제 전환 ${cell(s.first_pay_rate)}, 3회차 도달 ${cell(s.reach3_rate)}, 배송 주기 ${cell(s.cycle_mix)}`,
      `- 이탈 누적 ${num(s.lost)}명 (전체 ${num(s.total_members)}명), ${md(s.as_of)} 수집 기준`,
      "",
    );
  }

  out.push("- 월말·연말 예상은 지금까지의 하루 평균을 남은 날에 그대로 적용한 값입니다. Top 10 과 정기배송 비중은 도매를 포함한 전체 매출 기준입니다.");
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}
