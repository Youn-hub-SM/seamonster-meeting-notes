import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, factoryWho, readProducts, isPending005, PENDING_005, isPending007, PENDING_007 } from "@/app/lib/factory-db";
import { DEFAULT_STORAGE, kgNum, type FactoryProduct, type StockLot, type StockMeta, type StockRow } from "@/app/lib/factory";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const validDate = (s: string) => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400e3);

// factory.stock_lots 1행 — 품목 × 제조일자 × 박스 중량, kg (008)
//  011 부터 보관처(storage)까지 나뉜다 — 미적용이면 열이 없어 기본 보관처로 본다
type LotRow = {
  product_id: string; mfg_date: string | null; box_kg: number | string | null; storage?: string | null;
  kg: number | string; in_kg: number | string; out_kg: number | string; adj_kg: number | string;
  first_in_date: string | null; last_in_date: string | null; first_txn_date: string | null;
  live_in_date: string | null;
  nokg_boxes?: number | string | null;   // 018 — 중량을 모르는 박스 잔량
  // stock_live(018)가 로트마다 묶어 주는 값 — 옛 방식(뷰 전체 읽기)에서는 없다
  partners?: string[] | null; tape_colors?: string[] | null; notes?: string[] | null; tags?: string[] | null;
};
const isMissing018 = (e: { message?: string } | null) =>
  !!e?.message && /(stock_live|stock_product_totals)/.test(e.message) && /(does not exist|schema cache|Could not find)/i.test(e.message);

// 재고 화면용 로트(018) — 재고관리 사용 품목의, 잔량이 있거나 최근 90일에 움직인 로트만. 입고 때 적은 값·태그가 함께 온다.
//  과거 기록 수만 건이 원장에 있어도 읽는 양이 늘지 않는다. 함수가 없으면(018 미적용) null — 옛 방식으로 읽는다.
async function liveLots(): Promise<LotRow[] | null> {
  const out: LotRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await factoryDb().rpc("stock_live", {})
      .order("product_id").order("mfg_date", { nullsFirst: true }).order("box_kg", { nullsFirst: true }).order("storage").range(from, from + 999);
    if (error) { if (isMissing018(error)) return null; throw error; }
    out.push(...((data || []) as LotRow[]));
    if (!data || data.length < 1000) return out;
  }
}
// 품목별 누적 입고·출고·조정·최신 입고일(018 뷰) — 화면에 안 싣는 소진 로트까지 합친 값
type TotalRow = { product_id: string; in_kg: number | string; out_kg: number | string; adj_kg: number | string; last_in_date: string | null };
async function productTotals(): Promise<Map<string, TotalRow> | null> {
  const out = new Map<string, TotalRow>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await factoryDb().from("stock_product_totals").select("*").order("product_id").range(from, from + 999);
    if (error) { if (isMissing018(error)) return null; throw error; }
    for (const t of (data || []) as TotalRow[]) out.set(t.product_id, t);
    if (!data || data.length < 1000) return out;
  }
}

// 로트 뷰 전체 — PostgREST 한도(1000행)를 넘어도 잘리지 않게 페이지로 읽는다. 정렬을 고정해야 페이지끼리 겹치거나 빠지지 않는다.
async function allLots(): Promise<LotRow[]> {
  const out: LotRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await factoryDb().from("stock_lots").select("*")
      .order("product_id").order("mfg_date", { nullsFirst: true }).order("box_kg", { nullsFirst: true }).range(from, from + 999);
    if (error) throw error;
    out.push(...((data || []) as LotRow[]));
    if (!data || data.length < 1000) return out;
  }
}

type PeriodTxn = { id: string; product_id: string; type: "입고" | "출고"; kg: number | string; kind?: string | null; tag?: string | null };
type InTag = { product_id: string; mfg_date: string | null; box_kg: number | string | null; storage?: string | null; partner: string | null; tape_color: string | null; lot_note?: string | null };
const lotKey = (t: { product_id: string; mfg_date: string | null; box_kg: number | string | null; storage?: string | null }) =>
  `${t.product_id}|${t.mfg_date ?? ""}|${t.box_kg == null ? "" : Number(t.box_kg)}|${t.storage || DEFAULT_STORAGE}`;
const isMissing011 = (e: { message?: string } | null) => !!e?.message && /(kind|storage)/.test(e.message);

// 입고 때 적은 거래처·테잎색·적요 — 로트별로 최근 순 고유값(취소 제외). 새 열이 없으면(016·011·009 미적용) 그 열 없이.
async function inboundTags(): Promise<Map<string, { partners: string[]; tape_colors: string[]; notes: string[] }>> {
  const out = new Map<string, { partners: string[]; tape_colors: string[]; notes: string[] }>();
  // 새 열이 없으면(011·009 미적용) 그 열을 빼고 다시 읽는다
  const tries = ["product_id, mfg_date, box_kg, storage, partner, tape_color, lot_note", "product_id, mfg_date, box_kg, storage, partner, tape_color", "product_id, mfg_date, box_kg, partner, tape_color", "product_id, mfg_date, box_kg, partner"];
  let ti = 0;
  for (let at = 0; ; at += 1000) {
    const read = () => factoryDb().from("stock_txns").select(tries[ti])
      .is("cancelled_at", null).eq("type", "입고").order("created_at", { ascending: false }).range(at, at + 999);
    let { data, error } = await read();
    while (error && ti < tries.length - 1 && /(storage|tape_color|lot_note)/.test(error.message)) { ti++; ({ data, error } = await read()); }
    if (error) throw error;
    for (const t of (data || []) as unknown as InTag[]) {
      const k = lotKey(t);
      const a = out.get(k) || { partners: [], tape_colors: [], notes: [] };
      const pv = (t.partner || "").trim(), tv = (t.tape_color || "").trim(), nv = (t.lot_note || "").trim();
      if (nv && !a.notes.includes(nv)) a.notes.push(nv);
      if (pv && !a.partners.includes(pv)) a.partners.push(pv);
      if (tv && !a.tape_colors.includes(tv)) a.tape_colors.push(tv);
      out.set(k, a);
    }
    if (!data || data.length < 1000) return out;
  }
}

// 로트에 붙은 태그(017) — 태그가 적힌 기록만 읽는다(유형 무관, 취소 제외, 최근 순 고유). 열이 없으면(017 미적용) 빈 목록.
async function lotTags(): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (let at = 0; ; at += 1000) {
    const { data, error } = await factoryDb().from("stock_txns").select("product_id, mfg_date, box_kg, storage, tag")
      .is("cancelled_at", null).not("tag", "is", null).order("created_at", { ascending: false }).order("id").range(at, at + 999);
    if (error) { if (/\btag\b/.test(error.message)) return out; throw error; }
    for (const t of (data || []) as unknown as (InTag & { tag: string | null })[]) {
      const v = (t.tag || "").trim();
      if (!v) continue;
      const k = lotKey(t);
      const a = out.get(k) || [];
      if (!a.includes(v)) a.push(v);
      out.set(k, a);
    }
    if (!data || data.length < 1000) return out;
  }
}

// 기간 입고·출고 — 거래일이 [from, to] 안, 취소 제외. 1000행 한도를 넘어도 잘리지 않게 id 순 페이지로 읽는다.
//  창고 사이 이동(011)은 입고·출고 합에 넣지 않는다 — 보관처만 바뀐 것이라 하루 출고·예상소진이 부풀면 안 된다.
async function periodTxns(from: string, to: string): Promise<PeriodTxn[]> {
  const out: PeriodTxn[] = [];
  // 새 열이 없으면 그 열을 빼고 다시 읽는다: 017(tag) → 011(kind) → 그 전
  const tries = ["id, product_id, type, kg, kind, tag", "id, product_id, type, kg, kind", "id, product_id, type, kg"];
  let ti = 0;
  for (let at = 0; ; at += 1000) {
    const read = () => factoryDb().from("stock_txns").select(tries[ti])
      .is("cancelled_at", null).in("type", ["입고", "출고"]).gte("txn_date", from).lte("txn_date", to)
      .order("id").range(at, at + 999);
    let { data, error } = await read();
    while (error && ti < tries.length - 1 && (/\btag\b/.test(error.message) || isMissing011(error))) { ti++; ({ data, error } = await read()); }
    if (error) throw error;
    out.push(...((data || []) as unknown as PeriodTxn[]).filter((t) => t.kind !== "이동"));
    if (!data || data.length < 1000) return out;
  }
}

// GET ?from=&to= — 재고장: 재고관리 사용 품목 전체 + 합계 + 로트(품목 × 제조일자 × 박스 중량). 단위 kg, 박스 수 = kg ÷ 박스 중량.
//  최신 입고일 = 가장 최근 입고 기록일, 최고령 입고일 = 남은 kg 가 들어온 가장 오래된 입고일(뷰 live_in_date).
//  총 입고·총 출고 = 누적(취소 제외). 현재 kg = 입고 − 출고 ± 조정. 기간 입고·출고·하루 출고·예상소진·재고자산.
export async function GET(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    const sp = req.nextUrl.searchParams;
    const today = kstToday();
    let to = validDate(sp.get("to") || "") ? sp.get("to")! : today;
    if (to > today) to = today;
    let from = validDate(sp.get("from") || "") ? sp.get("from")! : to;
    if (from > to) from = to;
    const periodDays = dayDiff(from, to) + 1;

    const [pr, live, totals018, ptx] = await Promise.all([
      readProducts<FactoryProduct>("*", { tracked: true, order: "name" }),
      liveLots(),
      productTotals(),
      periodTxns(from, to),
    ]);
    // 018 이 적용돼 있으면 함수 한 번으로 끝난다. 아니면 옛 방식 — 로트 뷰 전체 + 입고 기록 전체를 읽어 묶는다
    const fast = !!live && !!totals018;
    const lotRows = fast ? live! : await allLots();
    const [tags, ltags] = fast ? [null, null] : await Promise.all([inboundTags(), lotTags()]);
    const totals = fast ? totals018 : null;
    // 007 미적용 — 옛 뷰(boxes 열)가 돌아온다
    if (lotRows.length && !("kg" in lotRows[0])) return NextResponse.json({ ok: false, error: PENDING_007, pending_migration: true }, { status: 503 });

    // 기간 합 — 품목별 kg. 출고 kg 는 음수로 저장돼 있어 절댓값.
    const per = new Map<string, { inKg: number; outKg: number }>();
    const perTag = new Map<string, Record<string, { in_kg: number; out_kg: number }>>();   // 품목 → 태그 → 기간 합(017)
    for (const t of ptx) {
      const a = per.get(t.product_id) || { inKg: 0, outKg: 0 };
      const kg = Math.abs(Number(t.kg) || 0);
      if (t.type === "입고") a.inKg += kg; else a.outKg += kg;
      per.set(t.product_id, a);
      const tg = (t.tag || "").trim();
      if (!tg) continue;
      const m = perTag.get(t.product_id) || {};
      const b = m[tg] || { in_kg: 0, out_kg: 0 };
      if (t.type === "입고") b.in_kg = kgNum(b.in_kg + kg); else b.out_kg = kgNum(b.out_kg + kg);
      m[tg] = b;
      perTag.set(t.product_id, m);
    }

    const byProduct = new Map<string, LotRow[]>();
    for (const l of lotRows) {
      const a = byProduct.get(l.product_id) || [];
      a.push(l);
      byProduct.set(l.product_id, a);
    }

    const rows: StockRow[] = pr.map((p) => {
      const lots: StockLot[] = (byProduct.get(p.id) || []).map((l) => ({
        mfg_date: l.mfg_date,
        box_kg: l.box_kg == null ? null : Number(l.box_kg),
        storage: l.storage || DEFAULT_STORAGE,
        tape_colors: (tags ? tags.get(lotKey(l))?.tape_colors : l.tape_colors) ?? [],
        partners: (tags ? tags.get(lotKey(l))?.partners : l.partners) ?? [],
        notes: (tags ? tags.get(lotKey(l))?.notes : l.notes) ?? [],
        tags: (ltags ? ltags.get(lotKey(l)) : l.tags) ?? [],
        kg: kgNum(Number(l.kg) || 0),
        ...(Number(l.nokg_boxes) ? { nokg_boxes: Number(l.nokg_boxes) } : {}),
        in_kg: kgNum(Number(l.in_kg) || 0),
        out_kg: kgNum(Number(l.out_kg) || 0),
        adj_kg: kgNum(Number(l.adj_kg) || 0),
        in_date: l.live_in_date || l.first_in_date || l.first_txn_date,
        last_in_date: l.last_in_date,
      }));
      // 잔량 있는 로트 먼저, 그 안에서 오래된 입고(→제조일자) 순 — 출고할 때 오래된 것부터 보이게
      lots.sort((a, b) => (Number(b.kg > 0 || (b.nokg_boxes ?? 0) > 0) - Number(a.kg > 0 || (a.nokg_boxes ?? 0) > 0))
        || String(a.in_date || "9999").localeCompare(String(b.in_date || "9999"))
        || String(a.mfg_date || "9999").localeCompare(String(b.mfg_date || "9999"))
        || (b.box_kg ?? 0) - (a.box_kg ?? 0)
        || a.storage.localeCompare(b.storage, "ko"));
      const sum = (f: (l: StockLot) => number) => kgNum(lots.reduce((s, l) => s + f(l), 0));
      const live = lots.filter((l) => l.kg > 0 || (l.nokg_boxes ?? 0) > 0);
      const inDates = lots.map((l) => l.last_in_date).filter((d): d is string => !!d).sort();
      const tot = totals?.get(p.id);
      const nokg = lots.reduce((s, l) => s + (l.nokg_boxes ?? 0), 0);
      const liveDates = live.map((l) => l.in_date).filter((d): d is string => !!d).sort();
      const kg = sum((l) => l.kg);
      const pp = per.get(p.id) || { inKg: 0, outKg: 0 };
      const daily = kgNum(pp.outKg / periodDays);
      const cost = p.cost == null ? null : Number(p.cost);
      return {
        ...p,
        cost,
        price: p.price == null ? null : Number(p.price),
        kg,
        ...(nokg ? { nokg_boxes: nokg } : {}),
        // 누적은 소진 로트까지 합친 값이어야 한다 — 018 뷰가 있으면 그 값, 없으면(로트 전부를 읽었으므로) 로트 합
        in_kg: tot ? kgNum(Number(tot.in_kg) || 0) : totals ? 0 : sum((l) => l.in_kg),
        out_kg: tot ? kgNum(Number(tot.out_kg) || 0) : totals ? 0 : sum((l) => l.out_kg),
        adj_kg: tot ? kgNum(Number(tot.adj_kg) || 0) : totals ? 0 : sum((l) => l.adj_kg),
        last_in_date: totals ? (tot?.last_in_date ?? null) : inDates.length ? inDates[inDates.length - 1] : null,
        oldest_in_date: liveDates.length ? liveDates[0] : null,
        lots,
        period_in_kg: kgNum(pp.inKg),
        period_out_kg: kgNum(pp.outKg),
        daily_out_kg: daily,
        // 남은 게 없으면 0일, 기간 출고가 없으면 계산 불가(null)
        depletion_days: daily > 0 ? Math.max(0, Math.floor(kg / daily)) : null,
        // 제품원가 = kg당(대표 확정 2026-10-20). 마이너스 재고는 자산 0 으로 본다.
        value: cost == null ? null : Math.round(Math.max(0, kg) * cost),
        ...(perTag.has(p.id) ? { period_tags: perTag.get(p.id) } : {}),
      };
    });
    const meta: StockMeta = { from, to, periodDays };
    return NextResponse.json({ ok: true, rows, meta, admin: u.admin, who: u.name });
  } catch (err) {
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    if (isPending007(err)) return NextResponse.json({ ok: false, error: PENDING_007, pending_migration: true }, { status: 503 });
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "재고 조회 실패") }, { status: 500 });
  }
}
