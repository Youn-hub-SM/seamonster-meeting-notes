import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, isPending005, PENDING_005 } from "@/app/lib/factory-db";
import { requireLogin } from "@/app/lib/require-login";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 10000;

// POST { ids: string[] | "all", stock_tracked: boolean } — 재고관리 사용/사용안함을 여러 품목에 한 번에(2026-12-17 대표: 사용안함을 한 번에 풀 수 있게).
//  ids: "all" = 반대 상태인 품목 전부(전체 살리기 = { ids: "all", stock_tracked: true }).
//  DB 함수 factory.set_products_tracked(018) — 20개까지는 품목마다 변경 이력을 남기고, 그보다 많으면 남기지 않는다(히스토리가 그 줄로 덮인다).
//  018 전의 DB 에서는 품목 표를 직접 고친다(이력이 품목마다 남는다).
export async function POST(req: NextRequest) {
  const login = await requireLogin(req, "factory");
  if (login.res) return login.res;
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });
    if (typeof b.stock_tracked !== "boolean") return bad("사용 여부가 없습니다.");
    const tracked = b.stock_tracked;
    const all = b.ids === "all";
    const ids = all ? null : Array.isArray(b.ids) ? [...new Set((b.ids as unknown[]).map((x) => String(x)))] : [];
    if (ids) {
      if (ids.length === 0) return bad("품목을 고르세요.");
      if (ids.length > MAX_IDS) return bad(`한 번에 ${MAX_IDS.toLocaleString("ko-KR")}개까지 바꿀 수 있습니다.`);
      if (ids.some((x) => !UUID_RE.test(x))) return bad("품목이 올바르지 않습니다.");
    }

    const db = factoryDb();
    const { data, error } = await db.rpc("set_products_tracked", { p_ids: ids, p_tracked: tracked, p_actor: login.name });
    if (!error) return NextResponse.json({ ok: true, count: Number(data) || 0 });
    if (!(/set_products_tracked/.test(error.message) && /(does not exist|schema cache|Could not find)/i.test(error.message))) throw error;

    // 018 미적용 — 표를 직접 고친다. 주소 길이 한도가 있어 100개씩 나눈다
    const stamp = { stock_tracked: tracked, updated_at: new Date().toISOString(), updated_by: login.name };
    let count = 0;
    if (!ids) {
      const r = await db.from("products").update(stamp).eq("stock_tracked", !tracked).select("id");
      if (r.error) throw r.error;
      count = (r.data || []).length;
    } else {
      for (let i = 0; i < ids.length; i += 100) {
        const r = await db.from("products").update(stamp).in("id", ids.slice(i, i + 100)).eq("stock_tracked", !tracked).select("id");
        if (r.error) throw r.error;
        count += (r.data || []).length;
      }
    }
    return NextResponse.json({ ok: true, count });
  } catch (err) {
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    console.error("[factory/products/tracked POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "품목 저장 실패") }, { status: 500 });
  }
}
