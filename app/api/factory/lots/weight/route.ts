import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb } from "@/app/lib/factory-db";
import { requireLogin } from "@/app/lib/require-login";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST { product_id, mfg_date, storage, box_kg } — 중량 없이 넘어온 로트(엑셀 재고장에서 박스 중량 칸이 빈 줄)에 박스 중량을 넣는다. 모든 계정.
//  그 로트의 중량 없는 기록 전부가 kg = 박스 수 × 박스 중량으로 바뀐다(DB 함수 factory.set_lot_box_kg, 018). 박스 수는 건드리지 않는다.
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
    const storage = String(b.storage ?? "").trim();
    if (storage.length > 40) return bad("입고지 이름이 너무 깁니다(40자까지).");
    const boxKg = Math.round(Number(b.box_kg) * 100) / 100;
    if (!Number.isFinite(boxKg) || boxKg <= 0 || boxKg > 1000) return bad("박스 중량을 0보다 큰 숫자로 입력하세요.");

    const { data, error } = await factoryDb().rpc("set_lot_box_kg", { p_product: productId, p_mfg: mfg || null, p_storage: storage, p_box_kg: boxKg });
    if (error) {
      if (/set_lot_box_kg/.test(error.message) && /(does not exist|schema cache|Could not find)/i.test(error.message))
        return NextResponse.json({ ok: false, error: "DB 준비 전입니다 — supabase/migrations/factory/018_nokg_fast_stock_bulk_products.sql 을 적용하세요." }, { status: 503 });
      if ((error as { code?: string }).code === "P0001") return bad(error.message);
      throw error;
    }
    const count = Number(data) || 0;
    if (count === 0) return NextResponse.json({ ok: false, error: "중량을 넣을 기록이 없습니다. 새로고침하세요." }, { status: 409 });
    return NextResponse.json({ ok: true, count });
  } catch (err) {
    console.error("[factory/lots/weight POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "중량 저장 실패") }, { status: 500 });
  }
}
