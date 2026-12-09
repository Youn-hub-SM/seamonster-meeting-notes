import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, factoryWho, isPending012, PENDING_012 } from "@/app/lib/factory-db";
import { productLabel } from "@/app/lib/factory";
import type { OutDocRow } from "@/app/lib/factory-partners";

export const dynamic = "force-dynamic";

// GET ?from=&to= — 출고증 목록(2026-12-09 대표: 출고증을 검색할 수 있게). 모든 계정.
//  한 줄 = 출고증 한 건(factory.out_docs — 매출 출고를 저장할 때 번호가 매겨진다). 출고일이 [from, to] 안인 것, 최신순.
//  from·to 를 안 주면 전체(최근 MAX 건까지). 번호·거래처·품목으로 거르는 것은 화면이 한다(받은 목록 안에서).
//  품목·수량은 그 묶음의 취소 안 된 매출 출고 줄에서 읽는다 — 전부 취소됐으면 cancelled.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX = 2000;

export async function GET(req: NextRequest) {
  try {
    await factoryWho(req);
    const sp = req.nextUrl.searchParams;
    const from = DATE_RE.test(sp.get("from") || "") ? sp.get("from")! : null;
    const to = DATE_RE.test(sp.get("to") || "") ? sp.get("to")! : null;
    const db = factoryDb();

    type Doc = { batch_id: string; doc_no: string; out_date: string; seq: number; partner: string | null; created_by: string | null; created_at: string };
    const docs: Doc[] = [];
    for (let at = 0; at < MAX; at += 1000) {
      let q = db.from("out_docs").select("batch_id, doc_no, out_date, seq, partner, created_by, created_at");
      if (from) q = q.gte("out_date", from);
      if (to) q = q.lte("out_date", to);
      const { data, error } = await q.order("out_date", { ascending: false }).order("seq", { ascending: false }).range(at, at + 999);
      if (error) throw error;
      docs.push(...((data || []) as Doc[]));
      if (!data || data.length < 1000) break;
    }
    const capped = docs.length >= MAX;

    // 그 묶음들의 출고 줄 — 100묶음씩, 1000행 한도를 넘어도 잘리지 않게 id 순 페이지로
    type Tx = { batch_id: string; product_id: string; kg: number | string; box_kg: number | string | null; kind: string | null; partner: string | null; cancelled_at: string | null };
    const txns: Tx[] = [];
    for (let i = 0; i < docs.length; i += 100) {
      const ids = docs.slice(i, i + 100).map((d) => d.batch_id);
      for (let at = 0; ; at += 1000) {
        const { data, error } = await db.from("stock_txns").select("id, batch_id, product_id, kg, box_kg, kind, partner, cancelled_at")
          .in("batch_id", ids).eq("type", "출고").order("id").range(at, at + 999);
        if (error) throw error;
        txns.push(...((data || []) as Tx[]));
        if (!data || data.length < 1000) break;
      }
    }
    const pids = [...new Set(txns.map((t) => t.product_id))];
    const prod = new Map<string, { name: string; sku: string }>();
    for (let i = 0; i < pids.length; i += 200) {
      const { data, error } = await db.from("products").select("id, sku, name, spec").in("id", pids.slice(i, i + 200));
      if (error) throw error;
      for (const p of (data || []) as { id: string; sku: string; name: string; spec: string | null }[]) prod.set(p.id, { name: productLabel(p), sku: p.sku });
    }

    const byBatch = new Map<string, Tx[]>();
    for (const t of txns) {
      if (t.kind && t.kind !== "매출") continue;   // 현장 투입·이동은 출고증에 없다
      const a = byBatch.get(t.batch_id) || [];
      a.push(t);
      byBatch.set(t.batch_id, a);
    }
    const rows: OutDocRow[] = docs.map((d) => {
      const all = byBatch.get(d.batch_id) || [];
      const live = all.filter((t) => !t.cancelled_at);
      const use = live.length ? live : all;   // 전부 취소된 출고증도 무엇이었는지는 보이게
      const items = [...new Set(use.map((t) => prod.get(t.product_id)?.name || "-"))];
      const skus = [...new Set(use.map((t) => prod.get(t.product_id)?.sku || "").filter(Boolean))];
      const kg = Math.round(use.reduce((s, t) => s + Math.abs(Number(t.kg)), 0) * 100) / 100;
      // 박스 수 — 모든 줄에 박스 중량이 있고 딱 떨어질 때만
      let boxes: number | null = 0;
      for (const t of use) {
        const bk = t.box_kg == null ? 0 : Number(t.box_kg);
        const n = bk > 0 ? Math.abs(Number(t.kg)) / bk : Number.NaN;
        if (!Number.isFinite(n) || Math.abs(n - Math.round(n)) > 1e-6) { boxes = null; break; }
        boxes += Math.round(n);
      }
      return {
        batch_id: d.batch_id, doc_no: d.doc_no, out_date: d.out_date,
        partner: d.partner || use.find((t) => t.partner)?.partner || "",
        items, skus, lines: use.length, kg, boxes: use.length ? boxes : null,
        created_by: d.created_by || "", created_at: d.created_at, cancelled: live.length === 0,
      };
    });
    return NextResponse.json({ ok: true, rows, capped });
  } catch (err) {
    if (isPending012(err)) return NextResponse.json({ ok: false, error: PENDING_012, pending_migration: true }, { status: 503 });
    console.error("[factory/outdocs GET]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "출고증 목록 조회 실패") }, { status: 500 });
  }
}
