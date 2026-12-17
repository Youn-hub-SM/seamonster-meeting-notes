import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin, extractErrorMsg } from "@/app/lib/supabase";
import { loadProdWeights } from "@/app/lib/production-weight-db";

export const dynamic = "force-dynamic";

// POST { ids: string[] } — 품목의 속성·중량 3단. 요청서 화면(/production/request/[id]/sheet)과 요청서 수정 창이 '상품명·옵션별 총중량' 표를 그리는 데 쓴다.
//  읽기 전용이다. 품목 수가 많아 주소가 길어질 수 있어 POST 로 받는다.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function POST(req: NextRequest) {
  try {
    const b = (await req.json().catch(() => ({}))) as { ids?: unknown };
    const ids = Array.isArray(b.ids) ? b.ids.map((x) => String(x)).filter((x) => UUID_RE.test(x)).slice(0, 1000) : [];
    const map = await loadProdWeights(supabaseAdmin(), ids);
    return NextResponse.json({ ok: true, weights: Object.fromEntries(map) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "중량 조회 실패") }, { status: 500 });
  }
}
