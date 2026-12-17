import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin, extractErrorMsg } from "@/app/lib/supabase";
import { verifySession, resolveUserName, isAdminName } from "@/app/lib/b2b-auth";
import { runReport, rowKey, RUN_STALE_MS } from "@/app/lib/analyst";
import { specFor, isFinished } from "@/app/lib/analyst-period";
import { reportKpi, takeKpiParts, KPI_FACTS_SELECT } from "@/app/lib/report-kpi";
import { buildDailyView, takeDailyFacts, DAILY_FACTS_SELECT, type DailyView } from "@/app/lib/report-daily";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800; // 사실 집계 + AI 도구 루프 — 2026-12-17 생각 강도 high 로 올리며 300에서 늘렸다(분석 마감 740초, analyst.ts runReport · Pro + Fluid 한도 800)

// 종합 리포트(일일·주간·월간, 2026-09-30) — 로그인한 모두가 보고, 만들고, 메일로 보낸다(담당자가 매출 업로드 후 생성·발송).
//  send 응답의 sent = analyst.ts SendResult { ok, error?, mail } 그대로(화면이 안내·오류를 그린다).
//  매출이 그대로인데 새로 분석(force)은 관리자만 — 반복 AI 비용 통제. 매출이 바뀌었으면 누구나 다시 분석된다(지문 비교).
//  period = daily(기본)|weekly|monthly, date = 그 기간 안의 아무 날(주간·월간은 그 주·달로 맞춘다). 주간·월간은 끝난 기간만.
async function who(req: NextRequest): Promise<{ name: string | null; admin: boolean }> {
  const t = req.cookies.get("b2b_auth")?.value;
  const name = (await verifySession(t)) || resolveUserName(t) || null;
  return { name, admin: isAdminName(name || "") };
}
const dateOf = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);

// GET ?period=&date= — 리포트 단건 + 관리자 여부 + 기간
export async function GET(req: NextRequest) {
  try {
    const u = await who(req);
    if (!u.name) return NextResponse.json({ ok: false, error: "로그인이 필요합니다." }, { status: 401 });
    const sp = req.nextUrl.searchParams;
    const spec = specFor(sp.get("period"), dateOf(sp.get("date")));
    const meta = { period: spec.period, date: spec.key, range: spec.range, label: spec.label, title: spec.title, admin: u.admin };
    const sb = supabaseAdmin();
    // 광고 추이(그래프용)와 KPI 띠 재료(report-kpi.ts KPI_FACTS_SELECT, 메일 발송과 공용)는 facts 안에서 그 경로만 꺼낸다 — 캠페인 배열·tool_log 는 DB 에서 꺼내지 않는다
    const cols = [
      "report_date, status, sales_ready, sales_fp, report_md, model, usage, trigger, error, sent_at, created_at, updated_at",
      "trend_meta:facts->ads->meta->trend, trend_naver:facts->ads->naver->trend",
      KPI_FACTS_SELECT,
      ...(spec.period === "daily" ? [DAILY_FACTS_SELECT] : []), // 일일은 메일과 같은 구성으로 그릴 재료도(2026-12-16) — 아래 daily_view
    ].join(", ");
    const q = (c: string) => { let x = sb.from(spec.table).select(c); for (const [k, v] of Object.entries(rowKey(spec))) x = x.eq(k, v); return x.maybeSingle(); };
    let q1 = await q(`${cols}, sent_fp`);
    if (q1.error && /sent_fp/i.test(q1.error.message)) q1 = await q(cols); // 123 미적용
    const { data, error } = q1 as unknown as { data: Record<string, unknown> | null; error: { message: string } | null };
    if (error) {
      if (new RegExp(spec.table, "i").test(error.message)) return NextResponse.json({ ok: true, report: null, ...meta, pending_migration: spec.migration });
      throw error;
    }
    // running = 지금 도는 중(6분 넘은 'running' 은 죽은 실행 — 다시 분석 가능)
    // sent_current = 지금 버전을 보냈다 = 마지막 생성(updated_at) 뒤에 보냈다 — 다시 분석했으면 false
    // kpi = 화면 KPI 띠·매출 추이·재고 주의 행(옛 리포트는 facts 가 없어 null → 띠 생략)
    // daily_view = 합친 일일 리포트(2026-12-11)를 메일과 같은 구성으로 그릴 보기 자료 — 메일과 같은 함수(report-daily.ts buildDailyView)·같은 숫자.
    //  옛 일일 리포트·주간·월간은 null → 화면이 글(report_md)로 그린다. 만들다 실패해도 null(종전 모양으로 보인다).
    const report = data ? (() => {
      const daily = takeDailyFacts(data);
      const { parts, row } = takeKpiParts(daily.row);
      const mdText = typeof row.report_md === "string" ? row.report_md : "";
      let dailyView: DailyView | null = null;
      if (daily.facts && mdText) { try { dailyView = buildDailyView(daily.facts, daily.facts.no_ai ? null : mdText); } catch { dailyView = null; } }
      return {
        ...row,
        running: row.status === "running" && Date.now() - Date.parse(String(row.updated_at)) < RUN_STALE_MS,
        sent_current: !!row.sent_at && Date.parse(String(row.sent_at)) >= Date.parse(String(row.updated_at)),
        kpi: reportKpi(spec.period, parts),
        daily_view: dailyView,
      };
    })() : null;
    return NextResponse.json({ ok: true, report, ...meta });
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "종합 리포트 조회 실패") }, { status: 500 });
  }
}

// POST { period?, date?, force?, send?, auto? } — 분석(force = 매출이 그대로여도 새로, 관리자만), send=true 면 기존 본문을 발송(매출이 바뀌었으면 다시 분석 뒤 발송)
//  auto = 매출 업로드 화면의 리포트 흐름(2026-12-03, 12-06 부터는 기준일을 정해 [리포트 생성 시작]을 눌렀을 때) — 지금 버전을 이미 보냈으면 다시 보내지 않고 skipped '이미 발송됨'
export async function POST(req: NextRequest) {
  const startedAt = Date.now(); // 분석 마감(740초)은 요청 시작 기준
  try {
    const u = await who(req);
    if (!u.name) return NextResponse.json({ ok: false, error: "로그인이 필요합니다." }, { status: 401 });
    const b = (await req.json().catch(() => ({}))) as { period?: string; date?: string; force?: boolean; send?: boolean; auto?: boolean; noAi?: boolean };
    const spec = specFor(b.period, dateOf(b.date));
    if (spec.period !== "daily" && !isFinished(spec.range))
      return NextResponse.json({ ok: false, error: `아직 끝나지 않은 기간입니다(${spec.label}).` }, { status: 400 });
    const force = u.admin && b.force === true && !b.send;
    // noAi = 분석 없이(2026-12-11) — 매출 업로드 화면의 [분석 없이 보내기]. 일일과 주간만(2026-12-16 주간 추가 — 금~일 매출 리포트를 따로 보내지 않게 되어서). 월간은 AI 가 본문을 쓴다.
    const noAi = b.noAi === true && (spec.period === "daily" || spec.period === "weekly");
    const r = await runReport(spec, { trigger: "manual", force, send: !!b.send, onlyUnsent: !!b.send && b.auto === true, startedAt, noAi });
    if (!r.ok) return NextResponse.json(r, { status: r.pending_migration ? 503 : r.skipped ? 409 : 502 });
    return NextResponse.json(r);
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "종합 리포트 생성 실패") }, { status: 500 });
  }
}
