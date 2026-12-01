import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin, extractErrorMsg } from "@/app/lib/supabase";
import { verifySession, resolveUserName } from "@/app/lib/b2b-auth";
import { fetchQuoteTxns, validMonth } from "../fetch";

export const dynamic = "force-dynamic";

// 월간 매입 결산 › 매입 단가 수정(2026-12-01 대표 결정: 누구나 고칠 수 있다 · 사유 필수 · 기록은 반드시 남긴다 · 확정된 달도 허용).
//  그 달 그 품목의 입고 기록(inventory_txns.unit_amount)을 한 번에 고친다 — 결산·종합 리포트 월 매입액이 같은 원장을 읽으므로 함께 따라온다.
//  고치는 대상은 결산이 매입으로 세는 입고뿐이다(fetchQuoteTxns — 완료·소매·이동과 고객 반품 제외). 수량·날짜·품목은 건드리지 않는다(재고 무관).
//  기록 우선: activity_log 에 '원래 단가 → 새 단가 · 사유'를 먼저 쓰고, 쓰지 못하면 단가를 바꾸지 않는다.
//   recordActivity(b2b-activity)는 실패를 삼키므로 쓰지 않고 여기서 직접 넣어 오류를 확인한다.
const EVENT = "inventory.unit_price_changed";
const CHUNK = 100;

type PlanRow = { id: string; txn_date: string; qty: number; before: number | null; after: number | null };
type LogMeta = {
  month: string; product_id: string; sku: string | null; name: string; reason: string;
  rows: PlanRow[]; before_amount: number; after_amount: number; reverts?: string;
};

async function actorOf(req: NextRequest): Promise<string | null> {
  const token = req.cookies.get("b2b_auth")?.value;
  return (await verifySession(token)) || resolveUserName(token);
}
const unitOf = (v: number | null | undefined) => (v == null ? 0 : Math.round(Number(v) || 0));
const amountOf = (unit: number | null, q: number) => Math.round(unitOf(unit) * Math.abs(Math.round((Number(q) || 0) * 100) / 100));
const wonText = (v: number | null) => (unitOf(v) > 0 ? `${unitOf(v).toLocaleString("ko-KR")}원` : "단가 없음");
const sideText = (vals: (number | null)[]) => {
  const set = [...new Set(vals.map(unitOf))];
  return set.length === 1 ? wonText(set[0]) : "여러 단가";
};

async function eligibleRows(month: string, productId: string) {
  const txns = await fetchQuoteTxns(month); // 읽기 실패는 던진다(S4) — 못 읽은 채로 고치지 않는다
  return txns.filter((t) => t.product_id === productId && !!t.id);
}

async function readHistory(month: string, productId: string) {
  const sb = supabaseAdmin();
  const { data, error } = await sb.from("activity_log").select("*")
    .eq("event_type", EVENT).eq("meta->>product_id", productId).eq("meta->>month", month)
    .order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  return (data ?? []).map((a: { id: string; created_at: string; actor?: string | null; summary: string; meta: LogMeta | null }) => ({
    id: String(a.id), created_at: a.created_at, actor: a.actor ?? null, summary: a.summary,
    reason: a.meta?.reason ?? "", count: a.meta?.rows?.length ?? 0, reverts: a.meta?.reverts ?? null,
  }));
}

// GET ?month=YYYY-MM&product_id= — 그 달 그 품목의 매입 입고 기록과 단가 수정 기록
export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams;
    const month = validMonth(sp.get("month"));
    const productId = (sp.get("product_id") || "").trim();
    if (!month || !productId) return NextResponse.json({ ok: false, error: "대상 월과 품목이 필요합니다." }, { status: 400 });
    const [rows, history] = await Promise.all([eligibleRows(month, productId), readHistory(month, productId)]);
    return NextResponse.json({
      ok: true,
      rows: rows.map((t) => ({ id: t.id, txn_date: t.txn_date, partner: t.partner ?? null, order_no: t.order_no ?? null, qty: Math.abs(Number(t.qty) || 0), unit_amount: t.unit_amount }))
        .sort((a, b) => a.txn_date.localeCompare(b.txn_date)),
      history,
    });
  } catch (err) {
    console.error("[inventory/quote/price GET]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "입고 기록을 불러오지 못했습니다") }, { status: 500 });
  }
}

// POST { month, product_id, ids[], unit_amount, reason } — 고른 입고 기록의 단가를 새 단가로
// POST { month, product_id, revert_id }                 — 그 수정 기록을 되돌린다(그 뒤에 또 바뀐 기록은 건너뛴다)
export async function POST(req: NextRequest) {
  try {
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const month = validMonth(typeof b?.month === "string" ? b.month : null);
    const productId = String(b?.product_id || "").trim();
    if (!month || !productId) return NextResponse.json({ ok: false, error: "대상 월과 품목이 필요합니다." }, { status: 400 });
    const sb = supabaseAdmin();
    const eligible = await eligibleRows(month, productId);
    const byId = new Map(eligible.map((t) => [String(t.id), t]));
    const prod = eligible[0]?.product;
    const name = prod?.name ?? "(삭제된 품목)";

    let plan: PlanRow[] = [];
    let reason = "";
    let reverts: string | undefined;
    let skipped = 0;

    if (b?.revert_id) {
      const { data: log, error } = await sb.from("activity_log").select("id, meta").eq("id", String(b.revert_id)).eq("event_type", EVENT).maybeSingle();
      if (error) throw error;
      const meta = (log?.meta ?? null) as LogMeta | null;
      if (!log || !meta || meta.product_id !== productId || meta.month !== month) {
        return NextResponse.json({ ok: false, error: "수정 기록을 찾지 못했습니다. 창을 닫고 다시 여세요." }, { status: 404 });
      }
      for (const r of meta.rows || []) {
        const cur = byId.get(r.id);
        // 그 수정 뒤에 다시 바뀌었거나 지워진 기록은 건드리지 않는다
        if (!cur || unitOf(cur.unit_amount) !== unitOf(r.after) || unitOf(r.before) === unitOf(r.after)) { skipped++; continue; }
        plan.push({ id: r.id, txn_date: cur.txn_date, qty: Math.abs(Number(cur.qty) || 0), before: cur.unit_amount, after: r.before });
      }
      if (plan.length === 0) return NextResponse.json({ ok: false, error: "되돌릴 기록이 없습니다. 이미 되돌렸거나 그 뒤에 단가가 다시 바뀌었습니다." }, { status: 400 });
      reason = `되돌리기 - ${meta.reason}`.slice(0, 300);
      reverts = String(log.id);
    } else {
      reason = String(b?.reason ?? "").trim().slice(0, 200);
      if (!reason) return NextResponse.json({ ok: false, error: "사유를 넣으세요." }, { status: 400 });
      const raw = typeof b?.unit_amount === "number" ? String(b.unit_amount) : String(b?.unit_amount ?? "").trim();
      if (!/^\d+$/.test(raw) || Number(raw) <= 0) return NextResponse.json({ ok: false, error: "새 단가는 0보다 큰 숫자로 넣으세요." }, { status: 400 });
      const unit = Number(raw);
      const ids = Array.isArray(b?.ids) ? [...new Set((b.ids as unknown[]).map(String))] : [];
      if (ids.length === 0) return NextResponse.json({ ok: false, error: "고칠 입고 기록을 고르세요." }, { status: 400 });
      if (ids.some((id) => !byId.has(id))) {
        return NextResponse.json({ ok: false, error: "입고 기록이 바뀌었습니다. 창을 닫고 다시 여세요." }, { status: 409 });
      }
      for (const id of ids) {
        const cur = byId.get(id)!;
        if (unitOf(cur.unit_amount) === unit) { skipped++; continue; } // 이미 그 단가 — 두 번 눌러도 기록이 두 번 남지 않는다
        plan.push({ id, txn_date: cur.txn_date, qty: Math.abs(Number(cur.qty) || 0), before: cur.unit_amount, after: unit });
      }
      if (plan.length === 0) return NextResponse.json({ ok: false, error: "고른 기록이 이미 그 단가입니다." }, { status: 400 });
    }

    plan = plan.sort((a, c) => a.txn_date.localeCompare(c.txn_date));
    const beforeAmount = plan.reduce((s, r) => s + amountOf(r.before, r.qty), 0);
    const afterAmount = plan.reduce((s, r) => s + amountOf(r.after, r.qty), 0);
    const meta: LogMeta = {
      month, product_id: productId, sku: prod?.sku ?? null, name, reason, rows: plan,
      before_amount: beforeAmount, after_amount: afterAmount, ...(reverts ? { reverts } : {}),
    };
    const summary = `매입 단가 ${reverts ? "되돌리기" : "수정"} · ${name}${prod?.spec ? ` ${prod.spec}` : ""} · ${month} 입고 ${plan.length}건 · `
      + `${sideText(plan.map((r) => r.before))} → ${sideText(plan.map((r) => r.after))} · `
      + `매입액 ${beforeAmount.toLocaleString("ko-KR")}원 → ${afterAmount.toLocaleString("ko-KR")}원 · 사유: ${reason}`;

    // 1) 기록 먼저 — 못 남기면 단가를 바꾸지 않는다
    const { data: logRow, error: logErr } = await sb.from("activity_log")
      .insert({ event_type: EVENT, summary, meta, actor: await actorOf(req) }).select("id").single();
    if (logErr || !logRow) {
      console.error("[inventory/quote/price] 기록 실패", logErr?.message);
      return NextResponse.json({ ok: false, error: "수정 기록을 남기지 못해 단가를 바꾸지 않았습니다. 다시 누르세요." }, { status: 500 });
    }

    // 2) 단가 적용 — 같은 값끼리 묶어 갱신. 중간에 실패하면 이미 바꾼 것을 원래 단가로 돌리고 기록을 지운다(S3)
    const setUnit = async (rows: PlanRow[], pick: (r: PlanRow) => number | null) => {
      const groups = new Map<string, { v: number | null; ids: string[] }>();
      for (const r of rows) {
        const v = pick(r); const k = String(v);
        const g = groups.get(k) ?? { v, ids: [] };
        g.ids.push(r.id); groups.set(k, g);
      }
      for (const g of groups.values()) {
        for (let i = 0; i < g.ids.length; i += CHUNK) {
          const { error } = await sb.from("inventory_txns").update({ unit_amount: g.v }).in("id", g.ids.slice(i, i + CHUNK));
          if (error) throw error;
        }
      }
    };
    try {
      await setUnit(plan, (r) => r.after);
    } catch (applyErr) {
      console.error("[inventory/quote/price] 적용 실패", applyErr);
      try {
        await setUnit(plan, (r) => r.before);
        await sb.from("activity_log").delete().eq("id", logRow.id);
        return NextResponse.json({ ok: false, error: "단가를 바꾸지 못했습니다. 바뀐 것은 없습니다. 다시 누르세요." }, { status: 500 });
      } catch (undoErr) {
        console.error("[inventory/quote/price] 원복 실패", undoErr);
        return NextResponse.json({ ok: false, error: "단가를 일부만 바꾼 채 멈췄습니다. 창을 닫고 다시 열어 입고 기록의 단가를 확인하세요." }, { status: 500 });
      }
    }
    return NextResponse.json({ ok: true, changed: plan.length, skipped, before_amount: beforeAmount, after_amount: afterAmount });
  } catch (err) {
    console.error("[inventory/quote/price POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "단가를 바꾸지 못했습니다") }, { status: 500 });
  }
}
