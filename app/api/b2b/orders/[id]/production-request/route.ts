import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin, extractErrorMsg } from "@/app/lib/supabase";
import { verifySession, resolveUserName } from "@/app/lib/b2b-auth";
import { createProductionRequest, CreateError, kstTodayIso, type CreateItem } from "@/app/lib/production-request-create";
import { getAllBundles, expandBundleQty } from "@/app/lib/product-bundles";
import { getUntracked } from "@/app/lib/stock-tracked";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// 대량 발주 → 도매 대량 생산 요청서(2026-12-08 대표: "도매 대량 발주를 등록하면 자동으로 '생산요청을 바로 등록하겠습니까?'로 이어져서
//  해당 발주건의 품목을 생산요청에 등록되게"). 발주 등록 화면이 저장 뒤 확인을 받고 부른다.
//  POST → { ok, request, existing, skipped } — 그 발주의 품목으로 요청서 한 장(용도 도매 대량, 그 발주·거래처에 묶음, 상태 '요청' — 확정은 생산 요청 화면에서).
//   · 수량은 발송 선점과 같은 규칙으로 센다: 세트는 구성품으로 풀고(expandBundleQty), '재고 관리 사용 안함' 품목은 뺀다.
//   · 상품을 연결하지 않은 줄은 담지 못한다 — skipped 로 이름을 돌려준다.
//   · 재시도 키 = 발주 id. 같은 발주로 두 번 불러도 요청서는 한 장이다(existing, S2).
//   · 읽기 실패는 멈춘다(S4) — 품목·세트 구성을 못 읽은 채 일부만 담지 않는다.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ ok: false, error: "없는 발주입니다." }, { status: 404 });
    const sb = supabaseAdmin();
    const { data: order, error: oe } = await sb.from("orders").select("id, company_id, is_bulk, status").eq("id", id).maybeSingle();
    if (oe) throw oe;
    if (!order) return NextResponse.json({ ok: false, error: "없는 발주입니다." }, { status: 404 });
    const o = order as { id: string; company_id: string | null; is_bulk: boolean | null; status: string | null };
    if (!o.is_bulk) return NextResponse.json({ ok: false, error: "대량 발주가 아닙니다." }, { status: 400 });
    if (o.status === "취소") return NextResponse.json({ ok: false, error: "취소된 발주입니다." }, { status: 400 });

    const { data: lines, error: le } = await sb.from("order_items").select("product_id, product_name, qty, sort_order").eq("order_id", id).order("sort_order", { ascending: true });
    if (le) throw le;
    const rows = (lines ?? []) as { product_id: string | null; product_name: string | null; qty: number | null }[];
    const skipped = rows.filter((r) => !r.product_id && String(r.product_name || "").trim()).map((r) => String(r.product_name).trim());

    const [bundles, untracked] = await Promise.all([getAllBundles(sb), getUntracked(sb)]);
    const per = new Map<string, number>();   // 품목 → 수량(세트는 구성품으로). 넣은 순서 = 발주 줄 순서
    for (const r of rows) if (r.product_id && Number(r.qty) > 0) expandBundleQty(bundles, r.product_id, Number(r.qty), per);
    const items: CreateItem[] = [...per.entries()].filter(([pid, q]) => !untracked.ids.has(pid) && q > 0).map(([product_id, q]) => ({ product_id, requested_qty: Math.round(q * 100) / 100, memo: null }));
    if (!items.length) return NextResponse.json({ ok: false, error: "생산 요청에 담을 품목이 없습니다 — 발주 품목에 상품을 연결하세요.", skipped }, { status: 400 });

    // 마감일 = 발송예정일 하루 전(2026-12-08 대표: "생산요청의 마감일은 발송예정일 d-1일"). 차수가 여럿이면 가장 이른 발송예정일 기준.
    //  발송예정일이 없으면 비운다(확정형 기본). 하루 전이 이미 지났으면 오늘로 둔다.
    const { data: ships, error: se } = await sb.from("shipments").select("ship_date, status").eq("order_id", id);
    if (se) throw se;
    const first = ((ships ?? []) as { ship_date: string | null; status: string | null }[]).filter((s) => s.ship_date && s.status !== "취소").map((s) => String(s.ship_date)).sort()[0];
    let due_date: string | null = null;
    if (first && /^\d{4}-\d{2}-\d{2}$/.test(first)) {
      const before = new Date(Date.parse(`${first}T00:00:00Z`) - 86400e3).toISOString().slice(0, 10);
      const today = kstTodayIso();
      due_date = before < today ? today : before;
    }

    const token = req.cookies.get("b2b_auth")?.value;
    const who = (await verifySession(token)) || resolveUserName(token);
    const { request, existing } = await createProductionRequest(sb, {
      purpose: "도매 대량",
      order_id: o.id,
      company_id: o.company_id,
      due_date,
      items,
      status: "요청",
      assignee: null,
      created_by: who,
      client_key: `order:${o.id}`,
    });
    return NextResponse.json({ ok: true, request, existing, skipped });
  } catch (err) {
    if (err instanceof CreateError) return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    console.error("[b2b/orders/production-request POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "생산 요청을 등록하지 못했습니다") }, { status: 500 });
  }
}
