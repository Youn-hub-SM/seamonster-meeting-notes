import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb } from "@/app/lib/factory-db";
import { requireLogin } from "@/app/lib/require-login";
import { LOT_TAGS, kgNum } from "@/app/lib/factory";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST { product_id, mfg_date, box_kg, storage, tag } — 이미 있는 로트의 태그를 바꾸거나 뗀다(tag 가 비면 뗀다). 모든 계정.
//  수량은 건드리지 않는다 — 그 로트의 취소 안 된 기록에 꼬리표만 다시 붙인다(DB 함수 factory.set_lot_tag, 017).
export async function POST(req: NextRequest) {
  const login = await requireLogin(req, "factory");
  if (login.res) return login.res;
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });
    const productId = String(b.product_id || "");
    if (!UUID_RE.test(productId)) return bad("품목이 올바르지 않습니다.");
    const mfg = String(b.mfg_date || "");
    if (mfg && !DATE_RE.test(mfg)) return bad("제조일자가 올바르지 않습니다.");
    const boxKg = b.box_kg == null || String(b.box_kg) === "" ? null : kgNum(Number(b.box_kg));
    if (boxKg !== null && !(boxKg > 0)) return bad("박스 중량이 올바르지 않습니다.");
    const storage = String(b.storage ?? "").trim();
    if (storage.length > 40) return bad("입고지 이름이 너무 깁니다(40자까지).");
    const tag = String(b.tag ?? "").trim();
    if (tag && !(LOT_TAGS as readonly string[]).includes(tag)) return bad("태그가 올바르지 않습니다.");

    const { data, error } = await factoryDb().rpc("set_lot_tag", { p_product: productId, p_mfg: mfg || null, p_box_kg: boxKg, p_storage: storage, p_tag: tag });
    if (error) {
      if (/set_lot_tag|\btag\b/.test(error.message) && /(does not exist|schema cache|Could not find)/i.test(error.message))
        return NextResponse.json({ ok: false, error: "DB 준비 전입니다 — supabase/migrations/factory/017_lot_tag.sql 을 적용하세요." }, { status: 503 });
      throw error;
    }
    return NextResponse.json({ ok: true, count: Number(data) || 0 });
  } catch (err) {
    console.error("[factory/lots/tag POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "태그 저장 실패") }, { status: 500 });
  }
}
