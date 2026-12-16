import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, factoryWho, isPending005, PENDING_005, parseProductInput, isMissingSpec, PENDING_006_HINT, isMissingBoxKg, PENDING_016_HINT } from "@/app/lib/factory-db";
import { productKey } from "@/app/lib/factory";

export const dynamic = "force-dynamic";

// GET — 품목 마스터 전체(재고관리 사용안함 포함) + 관리자 여부
export async function GET(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    const { data, error } = await factoryDb().from("products").select("*").order("name").order("sku");
    if (error) throw error;
    return NextResponse.json({ ok: true, products: data || [], admin: u.admin });
  } catch (err) {
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "품목 조회 실패") }, { status: 500 });
  }
}

// POST { sku, name, spec?, origin?, note?, cost?, price?, stock_tracked?, box_kg? } — 품목 등록. 등록 이력은 DB 트리거가 남긴다.
export async function POST(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    // 파도소리 계정도 등록한다(2026-10-20 대표 지시) — 구역 접근은 미들웨어가 파도소리 계정·관리자로 막는다
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const { patch, error: bad } = parseProductInput({ sku: b.sku, name: b.name, spec: b.spec, origin: b.origin, note: b.note, cost: b.cost, price: b.price, stock_tracked: b.stock_tracked, ...("box_kg" in b ? { box_kg: b.box_kg } : {}) });
    if (bad) return NextResponse.json({ ok: false, error: bad }, { status: 400 });

    const db = factoryDb();
    const { data: all, error: ae } = await db.from("products").select("id, name, spec, origin");
    if (ae) throw ae;
    const dup = ((all || []) as { id: string; name: string; spec: string | null; origin: string | null }[]).find((x) => productKey(x) === productKey(patch as { name: string }));
    if (dup) return NextResponse.json({ ok: false, error: "같은 품목명·규격·원산지가 이미 있습니다. 규격이나 원산지가 다르면 그 칸을 채우세요." }, { status: 409 });
    if (patch.box_kg == null) delete patch.box_kg;   // 비운 칸은 보내지 않는다(016 전의 DB 에는 그 열이 없다)
    let { data, error } = await db.from("products").insert({ ...patch, created_by: u.name }).select("*").single();
    let warn: string | undefined;
    if (error && isMissingBoxKg(error) && "box_kg" in patch) {
      // 016 미적용 — 기본 박스 중량만 빼고 저장
      delete patch.box_kg;
      ({ data, error } = await db.from("products").insert({ ...patch, created_by: u.name }).select("*").single());
      warn = PENDING_016_HINT;
    }
    if (error && isMissingSpec(error) && "spec" in patch) {
      // 006 미적용 — 규격만 빼고 저장
      const { spec: _s, ...rest } = patch; void _s;
      ({ data, error } = await db.from("products").insert({ ...rest, created_by: u.name }).select("*").single());
      warn = PENDING_006_HINT;
    }
    if (error) {
      if ((error as { code?: string }).code === "23505") return NextResponse.json({ ok: false, error: `이미 있는 SKU입니다: ${patch.sku}` }, { status: 409 });
      throw error;
    }
    return NextResponse.json({ ok: true, product: data, warn });
  } catch (err) {
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "품목 등록 실패") }, { status: 500 });
  }
}
