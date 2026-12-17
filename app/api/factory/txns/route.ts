import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, factoryWho, readProducts, isPending005, PENDING_005, isPending007, PENDING_007 } from "@/app/lib/factory-db";
import { DEFAULT_STORAGE, IN_KINDS, isDefaultStorage, LOT_TAGS, OUT_KINDS, PRICED_KINDS, TXN_TYPES, kgNum, productLabel, signedKg, type HistEvent, type TxnKind, type TxnType } from "@/app/lib/factory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const kstDate = (iso: string) => new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(0, 10);
const validDate = (s: string) => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const pending = () => NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
const pending7 = () => NextResponse.json({ ok: false, error: PENDING_007, pending_migration: true }, { status: 503 });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 1000; // PostgREST 한도 — 이보다 크게 달라고 해도 1000행에서 잘린다
// 알림은 기다리되 오래 붙잡지 않는다 — 웹훅이 느려 함수가 시간 초과되면 저장됐는데 '실패'로 보인다
const num = (v: unknown) => (v == null ? null : Number(v));

// 007 부터 수량은 kg. box_kg·boxes 는 입고 때 적은 참고 정보(없을 수 있다).
type TxnRow = {
  id: string; batch_id: string; product_id: string; txn_date: string; type: TxnType;
  mfg_date: string | null; kg: number | string | null; target_kg: number | string | null;   // kg null = 중량을 모르는 기록(018)
  box_kg: number | string | null; boxes: number | null; partner: string | null; tape_color?: string | null; memo: string | null;
  kind?: TxnKind | null; storage?: string | null; unit_price?: number | string | null; move_id?: string | null; vessel?: string | null; lot_note?: string | null; tag?: string | null;
  created_by: string | null; created_at: string; cancelled_at: string | null; cancelled_by: string | null;
};
// 열 목록은 string 으로 둔다 — 리터럴이면 supabase 가 결과 타입을 추론하지만 폴백(COLS_NO_TAPE)과 타입이 어긋난다. 결과는 TxnRow 로 캐스팅.
const COLS_009: string = "id, batch_id, product_id, txn_date, type, mfg_date, kg, target_kg, box_kg, boxes, partner, tape_color, memo, created_by, created_at, cancelled_at, cancelled_by";
// 새 열이 없는 DB 에서도 죽지 않게 차례로 줄여 읽는다: 012 → 011(구분·보관처·단가·이동) → 009(테잎색) → 그 전
//  vessel(본선명) 칸은 2026-12-09 화면에서 없앴다(대표: 쓰지 않는다). 열은 DB 에 남아 있고, 여기서는 012 적용 여부를 가리는 데만 읽는다(값은 내보내지 않는다).
const COLS_011 = `${COLS_009}, kind, storage, unit_price, move_id`;
//  017(태그 tag) 이 맨 앞, 그다음 016(적요 lot_note) — 없으면 한 칸씩 내려간다
const COL_TRIES: string[] = [`${COLS_011}, vessel, lot_note, tag`, `${COLS_011}, vessel, lot_note`, `${COLS_011}, vessel`, COLS_011, COLS_009, COLS_009.replace(", tape_color", "")];
const LEVEL_011 = 3; // 이 번호 이하로 읽혔으면 011 이 적용된 DB
const LEVEL_012 = 2; // 이 번호 이하로 읽혔으면 012(vessel 열)가 적용된 DB
const isMissingCol = (e: { message?: string } | null) => !!e?.message && /(tape_color|kind|storage|unit_price|move_id|vessel|lot_note|\btag\b)/.test(e.message);
// run(cols) 를 되는 열 목록이 나올 때까지 시도한다. level = 쓴 목록 번호
async function withCols<T extends { error: { message?: string } | null }>(run: (cols: string) => PromiseLike<T>, from = 0): Promise<{ res: T; level: number }> {
  let level = from;
  let res = await run(COL_TRIES[level]);
  while (isMissingCol(res.error) && level < COL_TRIES.length - 1) res = await run(COL_TRIES[++level]);
  return { res, level };
}

// GET ?from=&to= — 히스토리: 기록(입고·출고·조정) + 기록 취소(취소한 날) + 품목 변경(바꾼 날). 최신순.
//  기록은 거래일이 기간 안이거나 **입력한 날**이 기간 안이면 나온다 — 지난 날짜로 넣은 기록도 입력한 날 이력에서 보인다.
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;

    // ?product_id= — 재고 목록의 품목 히스토리 창: 그 품목의 기록 전부(취소 포함), 최신순.
    //  전후 재고는 화면이 누적합으로 계산하므로 한도(LIMIT)에 닿으면 capped 로 알린다.
    const productId = sp.get("product_id") || "";
    if (productId) {
      if (!UUID_RE.test(productId)) return NextResponse.json({ ok: false, error: "품목이 올바르지 않습니다." }, { status: 400 });
      const { res: { data, error } } = await withCols((cols) => factoryDb().from("stock_txns").select(cols).eq("product_id", productId)
        .order("txn_date", { ascending: false }).order("created_at", { ascending: false }).limit(LIMIT));
      if (error) throw error;
      const rows = ((data || []) as unknown as TxnRow[]).map((t) => ({ ...t, kg: num(t.kg), target_kg: num(t.target_kg), box_kg: num(t.box_kg) }));
      return NextResponse.json({ ok: true, rows, capped: rows.length >= LIMIT });
    }

    const to = validDate(sp.get("to") || "") ? sp.get("to")! : kstToday();
    const from = validDate(sp.get("from") || "") ? sp.get("from")! : to;
    // KST 하루 경계 → UTC 시각
    const fromTs = new Date(Date.parse(`${from}T00:00:00Z`) - 9 * 3600e3).toISOString();
    const toTs = new Date(Date.parse(`${to}T00:00:00Z`) + 15 * 3600e3).toISOString(); // to 다음 날 00:00 KST

    const db = factoryDb();
    const txQ = (cols: string) => db.from("stock_txns").select(cols)
      .or(`and(txn_date.gte.${from},txn_date.lte.${to}),and(created_at.gte."${fromTs}",created_at.lt."${toTs}")`)
      .order("txn_date", { ascending: false }).order("created_at", { ascending: false }).limit(LIMIT);
    const cxQ = (cols: string) => db.from("stock_txns").select(cols).gte("cancelled_at", fromTs).lt("cancelled_at", toTs)
      .order("cancelled_at", { ascending: false }).limit(LIMIT);
    const { res: tx, level } = await withCols(txQ);
    const { res: cx } = await withCols(cxQ, level);
    const ch = await db.from("product_changes").select("*").gte("changed_at", fromTs).lt("changed_at", toTs)
      .order("changed_at", { ascending: false }).limit(LIMIT);
    for (const r of [tx, cx, ch]) if (r.error) throw r.error;
    // 이름표는 이번에 보이는 기록의 품목만 읽는다(품목이 수천 개라 통째로 읽지 않는다)
    const pids = [...new Set([...(tx.data || []), ...(cx.data || [])].map((t) => (t as unknown as TxnRow).product_id))];
    const prods: { id: string; sku: string; name: string; spec: string | null }[] = [];
    for (let i = 0; i < pids.length; i += 200) {
      const r = await db.from("products").select("id, sku, name, spec").in("id", pids.slice(i, i + 200));
      if (r.error) throw r.error;
      prods.push(...((r.data || []) as typeof prods));
    }

    // 화면·검색에는 "품목 규격"으로 — HistEvent.name 을 그대로 쓴다(규격 열을 따로 두지 않는다)
    const prod = new Map(prods.map((p) => [p.id, { ...p, name: productLabel(p) }]));
    const base = (t: TxnRow) => ({
      txn_id: t.id, txn_type: t.type, mfg_date: t.mfg_date,
      kg: num(t.kg), target_kg: num(t.target_kg), box_kg: num(t.box_kg), boxes: t.boxes,
      partner: t.partner, tape_color: t.tape_color ?? null, lot_note: t.lot_note ?? null, tag: t.tag ?? null, memo: t.memo, cancelled_at: t.cancelled_at, cancelled_by: t.cancelled_by,
      txn_kind: t.kind ?? null, storage: t.storage ?? null, unit_price: num(t.unit_price ?? null), move_id: t.move_id ?? null,
      batch_id: t.batch_id,
      sku: prod.get(t.product_id)?.sku ?? null, name: prod.get(t.product_id)?.name ?? null,
    });
    const events: HistEvent[] = [
      ...((tx.data || []) as unknown as TxnRow[]).map((t) => ({
        key: `t:${t.id}`, kind: t.type, date: t.txn_date, at: t.created_at, who: t.created_by, ...base(t),
      })),
      ...((cx.data || []) as unknown as TxnRow[]).map((t) => ({
        key: `c:${t.id}`, kind: "취소" as const, date: kstDate(t.cancelled_at!), at: t.cancelled_at!, who: t.cancelled_by, ...base(t),
      })),
      ...((ch.data || []) as { id: string; sku: string | null; name: string | null; field: string; old_value: string | null; new_value: string | null; changed_by: string | null; changed_at: string }[])
        .map((c) => ({
          key: `p:${c.id}`, kind: "변경" as const, date: kstDate(c.changed_at), at: c.changed_at, who: c.changed_by,
          sku: c.sku, name: c.name, field: c.field, old_value: c.old_value, new_value: c.new_value,
        })),
    ];
    events.sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at));
    const capped = [tx, cx, ch].some((r) => (r.data || []).length >= LIMIT);
    return NextResponse.json({ ok: true, events, from, to, capped, kinds: level <= LEVEL_011, docs: level <= LEVEL_012 });   // 012(vessel 열)가 읽혔으면 출고증 번호가 있는 DB
  } catch (err) {
    if (isPending005(err)) return pending();
    if (isPending007(err)) return pending7();
    console.error("[factory/txns GET]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "히스토리 조회 실패") }, { status: 500 });
  }
}

// POST { type, kind?, storage?, to_storage?, txn_date?, partner?, memo?, batch_id?,
//        lines: [{ product_id, mfg_date?, kg | target_kg, box_kg?, boxes?, tape_color?, partner?, storage?, unit_price? }] }
//  011: kind = 구분(입고: 생산·매입·반품 / 출고: 매출·현장투입). storage = 새로 들어오는 줄의 보관처(창 머리), 줄의 storage = 그 로트의 보관처(출고·조정·이동).
//       unit_price = kg당 단가(매입·매출·반품). type '이동' = 줄마다 '출고(이동) + 입고(이동)' 두 기록(같은 move_id), to_storage 로 옮긴다.
//       화면은 011 이 적용됐을 때만 이 칸들을 보낸다 — 안 보내면 전과 똑같이 저장된다.
//  입고·출고 = kg(양수, 0.001 단위), 조정 = target_kg(실사 kg — 현재와의 차이만 기록, 오늘 날짜만).
//  box_kg·boxes 는 입고 때 적은 참고(총 kg 계산 보조) — 없어도 된다.
//  batch_id = 화면이 만든 입력 번호 — 응답을 못 받고 다시 눌러도 한 번만 기록된다.
//  잔량 확인·기록은 DB 함수(factory.post_stock_txns)가 품목 잠금 안에서 한 번에 한다 — 한 줄이라도 안 되면 전부 취소.
export async function POST(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const isMove = b.type === "이동";
    const type = (isMove ? "출고" : String(b.type || "")) as TxnType;
    if (!TXN_TYPES.includes(type)) return NextResponse.json({ ok: false, error: "유형을 고르세요." }, { status: 400 });
    const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });
    // 구분 — 유형에 맞는 것만. 조정에는 없다
    const kindIn = String(b.kind || "").trim();
    let kind: TxnKind | null = null;
    if (isMove) kind = "이동";
    else if (kindIn) {
      const allowed: readonly string[] = type === "입고" ? IN_KINDS : type === "출고" ? OUT_KINDS : [];
      if (!allowed.includes(kindIn)) return bad("구분이 올바르지 않습니다.");
      kind = kindIn as TxnKind;
    }
    const storageOf = (v: unknown) => String(v ?? "").trim();
    const headStorage = storageOf(b.storage), toStorage = storageOf(b.to_storage);
    if (headStorage.length > 40 || toStorage.length > 40) return bad("입고지 이름이 너무 깁니다(40자까지).");
    if (isMove && !toStorage) return bad("옮길 입고지를 고르세요.");
    const txn_date = String(b.txn_date || "") || kstToday();
    if (!validDate(txn_date)) return NextResponse.json({ ok: false, error: "날짜가 올바르지 않습니다." }, { status: 400 });
    if (txn_date > kstToday()) return NextResponse.json({ ok: false, error: "오늘 이후 날짜로는 기록할 수 없습니다." }, { status: 400 });
    // 조정은 '지금' 실사 수량과 현재 수량의 차이 — 지난 날짜로 넣으면 그 뒤 기록이 지워진 것처럼 된다
    if (type === "조정" && txn_date !== kstToday()) return NextResponse.json({ ok: false, error: "조정은 오늘 날짜로만 기록합니다." }, { status: 400 });
    const batch = UUID_RE.test(String(b.batch_id || "")) ? String(b.batch_id) : null;
    const partner = String(b.partner || "").trim() || null;
    const memo = String(b.memo || "").trim() || null;
    const raw = Array.isArray(b.lines) ? (b.lines as Record<string, unknown>[]) : [];
    if (raw.length === 0) return NextResponse.json({ ok: false, error: "품목을 추가하세요." }, { status: 400 });
    if (raw.length > 200) return NextResponse.json({ ok: false, error: "한 번에 200줄까지 저장할 수 있습니다." }, { status: 400 });

    const db = factoryDb();
    if (isMove) {
      // 이동은 011 이 있어야 한다 — 옛 저장 함수는 보관처를 몰라 같은 로트에 넣었다 빼는 헛기록이 된다
      const probe = await db.from("stock_txns").select("storage, move_id").limit(1);
      if (probe.error) return NextResponse.json({ ok: false, error: "DB 준비 전입니다 — supabase/migrations/factory/011_txn_kinds.sql 을 적용하세요." }, { status: 503 });
    }
    const ids = [...new Set(raw.map((l) => String(l.product_id || "")))];
    const { data: prods, error: pe } = await db.from("products").select("id, sku, name, spec, stock_tracked").in("id", ids);
    if (pe) throw pe;
    const prod = new Map(((prods || []) as { id: string; sku: string; name: string; spec: string | null; stock_tracked: boolean }[]).map((p) => [p.id, { ...p, name: productLabel(p) }]));

    const rows: Record<string, unknown>[] = [];
    for (const [i, l] of raw.entries()) {
      const no = `${i + 1}번째 줄`;
      const p = prod.get(String(l.product_id || ""));
      if (!p) return NextResponse.json({ ok: false, error: `${no}: 품목을 찾을 수 없습니다.` }, { status: 400 });
      if (!p.stock_tracked) return NextResponse.json({ ok: false, error: `${p.name}: 재고관리 사용안함 품목입니다.` }, { status: 400 });
      const mfg = String(l.mfg_date || "");
      if (mfg && !validDate(mfg)) return NextResponse.json({ ok: false, error: `${p.name}: 제조일자가 올바르지 않습니다.` }, { status: 400 });
      // 거래처 — 입고는 줄마다(이 재고가 나갈 곳), 출고는 창 머리 값. 줄에 적은 것이 있으면 그것이 우선
      const linePartner = String(l.partner ?? "").trim();
      if (linePartner.length > 60) return NextResponse.json({ ok: false, error: `${p.name}: 거래처가 너무 깁니다(60자까지).` }, { status: 400 });
      const row: Record<string, unknown> = { product_id: p.id, type, txn_date, mfg_date: mfg || null, partner: linePartner || partner, memo, box_kg: null, boxes: null };
      // 011 — 보낸 것만 싣는다(안 보내면 DB 기본값: 구분 없음·기본 보관처)
      if (kind) row.kind = kind;
      const lineStorage = storageOf(l.storage);
      if (lineStorage.length > 40) return bad(`${p.name}: 입고지 이름이 너무 깁니다(40자까지).`);
      // 입고 새 줄은 창 머리의 입고지, 출고·조정·이동의 로트 줄은 그 로트의 입고지.
      //  새 줄이 기본 입고지(구평)면 안 보낸다 — DB 기본값이 들어간다(013 전에는 옛 이름 구평창고1층, 뒤에는 구평 — 둘이 갈라지지 않게)
      const storage = lineStorage || (isDefaultStorage(headStorage) ? "" : headStorage);
      if (storage) row.storage = storage;
      if (isMove && (isDefaultStorage(storage) ? DEFAULT_STORAGE : storage) === (isDefaultStorage(toStorage) ? DEFAULT_STORAGE : toStorage)) return bad(`${p.name}: 이미 ${toStorage}에 있는 재고입니다.`);
      if (l.unit_price !== undefined && l.unit_price !== null && String(l.unit_price) !== "") {
        const up = Math.round(Number(l.unit_price) * 100) / 100;
        if (!Number.isFinite(up) || up < 0 || up > 1e9) return bad(`${p.name}: 단가가 올바르지 않습니다.`);
        if (kind && PRICED_KINDS.includes(kind)) row.unit_price = up;
      }
      // 테잎색(009) — 입고 줄마다. 60자까지
      const tape = String(l.tape_color ?? "").trim();
      if (tape) {
        if (tape.length > 60) return NextResponse.json({ ok: false, error: `${p.name}: 테잎색이 너무 깁니다(60자까지).` }, { status: 400 });
        row.tape_color = tape;
      }
      // 적요(016) — 입고 줄마다. 100자까지. 016 전의 DB 함수는 이 값을 그냥 버린다
      const lotNote = type === "입고" ? String(l.lot_note ?? "").trim() : "";
      if (lotNote) {
        if (lotNote.length > 100) return bad(`${p.name}: 적요가 너무 깁니다(100자까지).`);
        row.lot_note = lotNote;
      }
      // 태그(017) — 입고 줄마다 고른다. 출고·조정은 DB 함수가 그 로트의 태그를 따라 붙인다. 017 전의 DB 함수는 이 값을 그냥 버린다
      const tag = type === "입고" ? String(l.tag ?? "").trim() : "";
      if (tag) {
        if (!(LOT_TAGS as readonly string[]).includes(tag)) return bad(`${p.name}: 태그가 올바르지 않습니다.`);
        row.tag = tag;
      }
      // 참고 정보 — 적었으면 값이 맞아야 한다
      if (l.box_kg !== undefined && l.box_kg !== null && String(l.box_kg) !== "") {
        const bk = kgNum(Number(l.box_kg));
        if (!Number.isFinite(bk) || bk <= 0 || bk > 1000) return NextResponse.json({ ok: false, error: `${p.name}: 박스 중량(kg)이 올바르지 않습니다.` }, { status: 400 });
        row.box_kg = bk;
      }
      if (l.boxes !== undefined && l.boxes !== null && String(l.boxes) !== "") {
        const bx = Number(l.boxes);
        if (!Number.isInteger(bx) || bx <= 0 || bx > 1e6) return NextResponse.json({ ok: false, error: `${p.name}: 박스 수는 1 이상 정수로 입력하세요.` }, { status: 400 });
        row.boxes = bx;
      }
      if (type === "조정") {
        const t = Math.round(Number(l.target_kg) * 1000) / 1000;
        if (!Number.isFinite(t) || t < 0 || t > 1e7) return NextResponse.json({ ok: false, error: `${p.name}: 실사 kg 을 0 이상으로 입력하세요.` }, { status: 400 });
        row.target_kg = t;
      } else {
        const n = Math.round(Number(l.kg) * 1000) / 1000;
        if (!Number.isFinite(n) || n <= 0 || n > 1e7) return NextResponse.json({ ok: false, error: `${p.name}: kg 을 0보다 크게 입력하세요.` }, { status: 400 });
        row.kg = n;
      }
      rows.push(row);
    }

    // 이미 저장된 입력 번호면 다시 기록하지 않는다(DB 함수도 같은 확인을 잠금 안에서 한 번 더 한다)
    if (batch) {
      const { data: dup, error: de } = await db.from("stock_txns").select("id").eq("batch_id", batch).limit(1);
      if (de) throw de;
      if ((dup || []).length) return NextResponse.json({ ok: true, count: 0, duplicate: true });
    }
    // 이동 — 줄마다 나간 줄(출고) 바로 뒤에 들어온 줄(입고)을 붙인다. 들어온 줄은 원래 로트의 거래처·테잎색·적요·태그를 물려받는다.
    let post = rows;
    if (isMove) {
      post = [];
      for (const r of rows) {
        const from = String(r.storage || DEFAULT_STORAGE);
        // 그 로트의 기록 — 최신순. 적요(016) 열이 없는 DB 면 그 열을 빼고 다시 읽는다
        const readLot = (cols: string, inOnly: boolean) => {
          let q = db.from("stock_txns").select(cols).eq("product_id", String(r.product_id)).eq("storage", from)
            .is("cancelled_at", null).order("created_at", { ascending: false }).limit(20);
          if (inOnly) q = q.eq("type", "입고");
          q = r.mfg_date == null ? q.is("mfg_date", null) : q.eq("mfg_date", String(r.mfg_date));
          q = r.box_kg == null ? q.is("box_kg", null) : q.eq("box_kg", Number(r.box_kg));
          return q;
        };
        let { data: tags, error: te } = await readLot("partner, tape_color, lot_note", true);
        if (te && /lot_note/.test(te.message)) ({ data: tags, error: te } = await readLot("partner, tape_color", true));
        if (te) throw te;
        const tag = (tags || []) as unknown as { partner: string | null; tape_color: string | null; lot_note?: string | null }[];
        const noteOf = tag.find((t) => t.lot_note)?.lot_note;
        // 태그(017)는 입고가 아닌 기록에만 붙어 있을 수도 있다(조정으로 생긴 로트) — 유형을 가리지 않고 찾는다. 열이 없으면 넘어간다
        const tr = await readLot("tag", false).not("tag", "is", null).limit(1);
        if (tr.error && !/\btag\b/.test(tr.error.message)) throw tr.error;
        const tagOf = ((tr.data || []) as unknown as { tag: string | null }[])[0]?.tag;
        const move_id = crypto.randomUUID();
        post.push({ ...r, type: "출고", kind: "이동", storage: from, partner: null, move_id });
        post.push({
          ...r, type: "입고", kind: "이동", storage: toStorage, move_id,
          partner: tag.find((t) => t.partner)?.partner ?? null, tape_color: tag.find((t) => t.tape_color)?.tape_color ?? null,
          ...(noteOf ? { lot_note: noteOf } : {}), ...(tagOf ? { tag: tagOf } : {}),
        });
      }
    }
    const { data, error } = await db.rpc("post_stock_txns", { p_rows: post, p_actor: u.name, p_batch: batch });
    if (error) {
      if ((error as { code?: string }).code === "P0001") return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      if (/tape_color/.test(error.message)) return NextResponse.json({ ok: false, error: "DB 준비 전입니다 — supabase/migrations/factory/009_tape_color.sql 을 적용하세요." }, { status: 503 });
      throw error;
    }
    const saved = (data || []) as TxnRow[];
    if (saved.length === 0) return NextResponse.json({ ok: false, error: "현재 수량과 같아 바뀐 것이 없습니다." }, { status: 400 });
    if (!("kg" in saved[0])) return pending7(); // 옛 함수가 돌았다(007 미적용)

    // 012 — 적은 거래처가 목록에 없으면 이름만으로 등록해 둔다(매입 기록이면 매입처). 실패해도 기록 저장에는 영향이 없다
    const names = [...new Set(saved.map((t) => String(t.partner || "").trim().replace(/\s+/g, " ")).filter((x) => x && x.length <= 60))];
    if (names.length && !isMove) {
      try {
        const { data: have } = await db.from("partners").select("name").limit(5000);
        const known = new Set(((have || []) as { name: string }[]).map((x) => x.name.toLowerCase()));
        const fresh = names.filter((x) => !known.has(x.toLowerCase())).map((name) => ({ name, kind: kind === "매입" ? "매입처" : "매출처", created_by: u.name, updated_by: u.name }));
        if (fresh.length) await db.from("partners").insert(fresh);
      } catch { /* 012 미적용 등 — 넘어간다 */ }
    }
    // 012 — 매출 출고면 출고 번호를 매긴다(출고증). 번호를 못 매겨도 기록은 저장된 것이다
    let doc: { batch_id: string; doc_no: string } | null = null;
    if (type === "출고" && !isMove && (kind === "매출" || kind === null)) {
      const r = await db.rpc("issue_out_doc", { p_batch: saved[0].batch_id, p_actor: u.name });
      if (!r.error && r.data) doc = { batch_id: saved[0].batch_id, doc_no: (r.data as { doc_no: string }).doc_no };
    }

    return NextResponse.json({ ok: true, count: isMove ? saved.length / 2 : saved.length, doc });
  } catch (err) {
    if (isPending005(err)) return pending();
    if (isPending007(err)) return pending7();
    console.error("[factory/txns POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "기록 저장 실패") }, { status: 500 });
  }
}
