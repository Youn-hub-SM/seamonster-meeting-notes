import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { getStarred, setStarred } from "@/app/lib/crm-starred";
import { trackedHistory, weekStartOf, kstToday } from "@/app/lib/crm-stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// CRM 즐겨찾기(주목 메시지, 2026-11-30) — 팀 공용 목록.
//  GET            → { ids }
//  GET ?stats=1   → { ids, weeks, rows, note } — 즐겨찾기한 메시지의 최근 12주(발송·클릭·클릭률·구매·매출). 끝 주 = 이번 주(진행 중).
//  POST { id, starred } → { ids }
export async function GET(req: NextRequest) {
  try {
    const ids = await getStarred();
    if (req.nextUrl.searchParams.get("stats") !== "1" || ids.length === 0) return NextResponse.json({ ok: true, ids, weeks: [], rows: [], note: "" });
    const h = await trackedHistory(weekStartOf(kstToday()), 12, { onlyIds: ids });
    return NextResponse.json({ ok: true, ids, weeks: h.weeks, rows: h.rows, note: h.note });
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "즐겨찾기를 불러오지 못했습니다") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const b = (await req.json().catch(() => ({}))) as { id?: string; starred?: boolean };
    const ids = await setStarred(String(b.id || ""), b.starred === true);
    return NextResponse.json({ ok: true, ids });
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "즐겨찾기를 저장하지 못했습니다") }, { status: 500 });
  }
}
