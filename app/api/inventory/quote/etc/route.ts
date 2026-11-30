import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin, extractErrorMsg } from "@/app/lib/supabase";
import { getQuoteEtc, setQuoteEtc } from "@/app/lib/quote-etc";
import { validMonth } from "../fetch";

export const dynamic = "force-dynamic";

// GET ?month=YYYY-MM — 그 달의 면세 기타·과세 기타.
//  넣은 적이 없는 달이면 확정본에 들어 있는 값을, 확정본도 없으면 0 을 준다(화면과 확정본이 어긋나지 않게).
export async function GET(req: NextRequest) {
  try {
    const month = validMonth(req.nextUrl.searchParams.get("month"));
    if (!month) return NextResponse.json({ ok: false, error: "month(YYYY-MM)이 필요합니다." }, { status: 400 });
    const saved = await getQuoteEtc(month);
    if (saved) return NextResponse.json({ ok: true, ...saved, from: "saved" });
    const { data, error } = await supabaseAdmin().from("quote_snapshots").select("summary").eq("month", month).maybeSingle();
    if (error && !/quote_snapshots/i.test(error.message)) throw error; // 표가 없으면(101 미적용) 확정본 없음으로 본다
    const s = (data?.summary ?? null) as { exemptEtc?: number; taxableEtc?: number } | null;
    if (s) return NextResponse.json({ ok: true, etc: Math.max(0, Number(s.exemptEtc) || 0), tax_etc: Math.max(0, Number(s.taxableEtc) || 0), from: "snapshot" });
    return NextResponse.json({ ok: true, etc: 0, tax_etc: 0, from: "none" });
  } catch (err) {
    console.error("[quote/etc GET]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "기타 금액 조회 실패") }, { status: 500 });
  }
}

// PUT { month, etc, tax_etc } — 그 달의 값을 저장한다(0 도 저장 — 지운 것을 기억한다).
export async function PUT(req: NextRequest) {
  try {
    const b = (await req.json()) as Record<string, unknown>;
    const month = validMonth(String(b.month || ""));
    if (!month) return NextResponse.json({ ok: false, error: "month(YYYY-MM)이 필요합니다." }, { status: 400 });
    const saved = await setQuoteEtc(month, { etc: b.etc, tax_etc: b.tax_etc });
    return NextResponse.json({ ok: true, ...saved });
  } catch (err) {
    console.error("[quote/etc PUT]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "기타 금액 저장 실패") }, { status: 500 });
  }
}
