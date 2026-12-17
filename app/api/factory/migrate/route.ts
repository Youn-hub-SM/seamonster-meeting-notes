import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb } from "@/app/lib/factory-db";
import { requireLogin } from "@/app/lib/require-login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 엑셀 재고장 옮기기(2026-12-17 대표: 과거 기록을 같은 원장에). 관리자만 — 화면은 /factory/migrate(메뉴 없음).
//  파일(재고장_이관.json)은 화면이 읽어 나눠 보낸다 — 한 번에 보내기에는 크다(약 8MB, 요청 한도 4.5MB).
//  GET    — 지금까지 옮겨진 기록 수와 DB 준비 여부(factory/018).
//  POST   { op: "products", rows: [{name, spec, origin, stock_tracked}] } — 없는 품목만 만들고 보낸 순서대로 번호를 돌려준다(DB 함수 import_products).
//  POST   { op: "txns", batches: [{ id, rows }] } — 묶음마다 그대로 넣는다(DB 함수 import_stock_txns). 이미 들어간 묶음은 건너뛴다 — 끊겨도 다시 누르면 남은 것만 들어간다.
//  DELETE — 옮긴 기록 전부 지우기(source = '재고장'). 품목은 남는다(재고관리 사용안함이라 화면에 나오지 않는다).
//  넣는 기록은 화면에서 적은 기록과 같은 표(stock_txns)에 source = '재고장' 으로 들어간다. 잔량 검사는 하지 않는다(과거를 있는 그대로 옮긴다).
const SOURCE = "재고장";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = new Set(["입고", "출고", "조정"]);
const MAX_PRODUCTS = 500;   // 한 요청의 품목 수 — 함수 결과가 PostgREST 한도(1000행) 안에 들어오게
const MAX_ROWS = 4000;      // 한 요청의 기록 수
const PENDING_018 = "DB 준비 전입니다 — supabase/migrations/factory/018_nokg_fast_stock_bulk_products.sql 을 적용하세요.";
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });
const missingFn = (e: { message?: string } | null, name: string) => !!e?.message && e.message.includes(name) && /(does not exist|schema cache|Could not find)/i.test(e.message);

async function adminOnly(req: NextRequest) {
  const login = await requireLogin(req, "factory");
  if (login.res) return { res: login.res };
  if (!login.admin) return { res: bad("관리자만 쓸 수 있습니다.", 403) };
  return { name: login.name };
}
// 018 이 적용됐는지 — 중량 없는 기록을 받는 로트 뷰 열로 본다. 적용 전에 넣으면 옛 함수가 중량 없는 줄을 말없이 버린다
async function ready018(): Promise<boolean> {
  const { error } = await factoryDb().from("stock_lots").select("nokg_boxes").limit(1);
  return !error;
}

export async function GET(req: NextRequest) {
  const who = await adminOnly(req);
  if (who.res) return who.res;
  try {
    const ready = await ready018();
    const { count, error } = await factoryDb().from("stock_txns").select("id", { count: "exact", head: true }).eq("source", SOURCE);
    if (error) {
      if (/source/.test(error.message)) return NextResponse.json({ ok: true, imported: 0, ready: false });   // 016 전의 DB
      throw error;
    }
    return NextResponse.json({ ok: true, imported: count || 0, ready });
  } catch (err) {
    console.error("[factory/migrate GET]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "상태를 읽지 못했습니다.") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const who = await adminOnly(req);
  if (who.res) return who.res;
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const db = factoryDb();

    if (b.op === "products") {
      const rows = Array.isArray(b.rows) ? (b.rows as Record<string, unknown>[]) : [];
      if (rows.length === 0) return bad("품목이 없습니다.");
      if (rows.length > MAX_PRODUCTS) return bad(`한 번에 ${MAX_PRODUCTS}개까지 보낼 수 있습니다.`);
      const clean = rows.map((r) => ({
        name: String(r.name ?? "").trim(), spec: r.spec == null ? null : String(r.spec).trim() || null,
        origin: r.origin == null ? null : String(r.origin).trim() || null, stock_tracked: r.stock_tracked !== false,
      }));
      const at = clean.findIndex((r) => !r.name || r.name.length > 100 || (r.spec || "").length > 60);
      if (at >= 0) return bad(`품목 ${at + 1}번째 줄의 품목명·규격이 비었거나 너무 깁니다.`);
      const { data, error } = await db.rpc("import_products", { p_rows: clean, p_actor: who.name });
      if (error) {
        if (missingFn(error, "import_products")) return bad(PENDING_018, 503);
        throw error;
      }
      const out = ((data || []) as { idx: number; id: string; created: boolean }[]).sort((x, y) => x.idx - y.idx);
      if (out.length !== clean.length || out.some((r) => !r.id)) return bad("품목 번호를 다 받지 못했습니다. 다시 누르세요.", 500);
      return NextResponse.json({ ok: true, ids: out.map((r) => r.id), created: new Set(out.filter((r) => r.created).map((r) => r.id)).size });
    }

    if (b.op === "txns") {
      const batches = Array.isArray(b.batches) ? (b.batches as { id?: unknown; rows?: unknown }[]) : [];
      if (batches.length === 0) return bad("기록이 없습니다.");
      let total = 0;
      for (const g of batches) {
        if (!UUID_RE.test(String(g.id || ""))) return bad("묶음 번호가 올바르지 않습니다.");
        const rows = Array.isArray(g.rows) ? (g.rows as Record<string, unknown>[]) : [];
        if (rows.length === 0) return bad("빈 묶음이 있습니다.");
        total += rows.length;
        for (const r of rows) {
          if (!UUID_RE.test(String(r.product_id || ""))) return bad("품목 번호가 없는 기록이 있습니다.");
          if (!DATE_RE.test(String(r.txn_date || "")) || !TYPES.has(String(r.type || ""))) return bad("거래일이나 유형이 올바르지 않은 기록이 있습니다.");
          const kg = r.kg == null ? null : Number(r.kg), boxes = r.boxes == null ? null : Number(r.boxes);
          if (kg !== null ? !Number.isFinite(kg) || kg === 0 : !(boxes !== null && Number.isInteger(boxes) && boxes !== 0)) return bad("수량이 없는 기록이 있습니다.");
        }
      }
      if (total > MAX_ROWS) return bad(`한 번에 ${MAX_ROWS.toLocaleString("ko-KR")}줄까지 보낼 수 있습니다.`);
      if (!(await ready018())) return bad(PENDING_018, 503);

      const done: { id: string; count: number }[] = [];
      for (const g of batches) {
        const { data, error } = await db.rpc("import_stock_txns", { p_rows: g.rows, p_source: SOURCE, p_batch: g.id, p_actor: who.name });
        if (error) {
          const msg = (error as { code?: string }).code === "P0001" ? error.message : extractErrorMsg(error, "기록 저장 실패");
          // 앞 묶음은 이미 들어갔다 — 다시 누르면 남은 묶음부터 이어진다
          return NextResponse.json({ ok: false, error: msg, done }, { status: 500 });
        }
        done.push({ id: String(g.id), count: Number(data) || 0 });
      }
      return NextResponse.json({ ok: true, done });
    }

    return bad("요청이 올바르지 않습니다.");
  } catch (err) {
    console.error("[factory/migrate POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "옮기지 못했습니다.") }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const who = await adminOnly(req);
  if (who.res) return who.res;
  try {
    const { count, error } = await factoryDb().from("stock_txns").delete({ count: "exact" }).eq("source", SOURCE);
    if (error) throw error;
    console.log("[factory/migrate DELETE]", who.name, count);
    return NextResponse.json({ ok: true, count: count || 0 });
  } catch (err) {
    console.error("[factory/migrate DELETE]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "되돌리지 못했습니다.") }, { status: 500 });
  }
}
