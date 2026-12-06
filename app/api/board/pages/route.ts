import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { verifySessionFull, resolveUserName } from "@/app/lib/b2b-auth";
import { PagesError, pageList, pageDetail, subFlow, saveGoal } from "@/app/lib/board-pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// 주요 지표 [페이지] 탭(app/lib/board-pages.ts) — 페이지별 방문에서 결제 완료까지의 흐름(GA4).
//  GET ?from=&to=                 → { list }   페이지 목록과 흐름
//  GET ?from=&to=&key=<페이지>     → { detail } 페이지 하나
//  GET ?from=&to=&key=sub         → { sub }    정기배송 전체 흐름
//  POST { key, goal }             → { goal }   그 페이지의 전환 기준 저장(goal = null 이면 결제 완료로). 로그인한 내부 직원 누구나(2026-12-07 대표)
//  &force=1 = 그날 받아 둔 답을 쓰지 않고 다시 받는다. 로그인한 내부 직원(공장 계정 제외).
async function loginName(req: NextRequest): Promise<string | null> {
  const t = req.cookies.get("b2b_auth")?.value;
  const sess = await verifySessionFull(t);
  if (sess) return sess.role === "factory" ? null : sess.name;
  return resolveUserName(t) || null;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await loginName(req))) return NextResponse.json({ ok: false, error: "권한이 없습니다." }, { status: 401 });
    const q = new URL(req.url).searchParams;
    const from = q.get("from") || "", to = q.get("to") || "", key = q.get("key") || "", force = q.get("force") === "1";
    if (key === "sub") return NextResponse.json({ ok: true, sub: await subFlow(from, to, force) });
    if (key) return NextResponse.json({ ok: true, detail: await pageDetail(key, from, to, force) });
    return NextResponse.json({ ok: true, list: await pageList(from, to, force) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof PagesError ? e.message : extractErrorMsg(e, "페이지 숫자를 불러오지 못했습니다") }, { status: e instanceof PagesError ? e.status : 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!(await loginName(req))) return NextResponse.json({ ok: false, error: "권한이 없습니다." }, { status: 401 });
    const body = (await req.json().catch(() => ({}))) as { key?: unknown; goal?: unknown };
    return NextResponse.json({ ok: true, goal: await saveGoal(String(body.key || ""), body.goal ?? null) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof PagesError ? e.message : extractErrorMsg(e, "전환 기준을 저장하지 못했습니다") }, { status: e instanceof PagesError ? e.status : 500 });
  }
}
