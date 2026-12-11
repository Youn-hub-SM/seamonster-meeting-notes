import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabase";
import { validDate, kstDay, md, retailDaySales } from "@/app/lib/analyst";
import { reportItemsFor, reportPlanItems, sendsSalesReport } from "@/app/lib/analyst-period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// 리포트 기준일의 계획(2026-12-06 대표: 매출 적용 뒤 리포트가 바로 돌지 않고, 기준일을 정한 뒤 시작한다) — 읽기 전용.
//  매출 업로드 화면이 [리포트 생성 시작] 전에, '수동 발송'은 일일 매출 리포트를 보낸 뒤에 부른다.
//  GET ?date=YYYY-MM-DD → { date, label, finished, rows, revenue, items, salesReport }
//   finished = 어제까지의 날짜인가(오늘은 하루가 끝나지 않아 리포트를 만들지 않는다)
//   salesReport = 매출 리포트 메일을 따로 보내는 기준일인가(2026-12-11 — 일요일만. 월~토는 일일 종합 리포트 한 통에 합쳐졌다)
//   rows·revenue = 그 날짜 소매 매출의 행 수·합계(일일 종합 리포트의 '매출 반영' 판정과 같은 조건). 0 이면 화면이 시작을 막는다.
//   items = 이어서 만들 종합 리포트 — 기준일이 월~토면 그날의 일일, 일요일이면 일일 없이 그 주의 주간(2026-12-07 대표)
//           + 월간(기준일, 일요일이면 금·토·일 가운데 끝난 달의 말일이 있고 그날 소매 매출이 있을 때). 시작할 수 없는 날짜(끝나지 않았거나 매출 없음)면 빈 배열.
//           무엇을 만들지는 analyst-period.ts reportItemsFor · reportPlanItems 가 정한다.
//  매출을 읽지 못하면 오류로 답한다 — '매출 없음'으로 보고 넘어가지 않는다(docs/ledger-standard.md S4).
export async function GET(req: NextRequest) {
  try {
    const date = req.nextUrl.searchParams.get("date");
    if (!validDate(date)) return NextResponse.json({ ok: false, error: "기준일이 올바르지 않습니다." }, { status: 400 });
    const today = kstDay(0);
    const days = [...new Set([date, ...reportItemsFor(date, today).map((x) => x.until)])];   // 기준일 + 리포트마다 그 기간의 마지막 날
    const sales = await retailDaySales(supabaseAdmin(), days);
    const own = sales.get(date) ?? { n: 0, rev: 0 };
    const items = reportPlanItems(date, (d) => (sales.get(d)?.n ?? 0) > 0, today).map((x) => ({ period: x.period, date: x.date, label: x.label }));
    return NextResponse.json({ ok: true, date, label: md(date), finished: date < today, rows: own.n, revenue: own.rev, items, salesReport: sendsSalesReport(date) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
