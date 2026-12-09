import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, factoryWho, isPending005, PENDING_005, isPending007, PENDING_007, isMissingSpec, readFactoryStorages } from "@/app/lib/factory-db";
import { DEFAULT_STORAGE, IN_KINDS, OUT_KINDS, isDefaultStorage, type FactoryProduct } from "@/app/lib/factory";
import {
  TXN_XLSX_HEADERS, TXN_IMPORT_MAX, headerKey, parseTxnImport, checkImportStock, groupImportLines, groupSignature,
  type ImportGroup, type ImportLine, type ImportLot, type ImportSrcRow, type TxnImportPreview,
} from "@/app/lib/factory-txn-xlsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 파도소리 입고·출고 엑셀 올리기(2026-12-09 대표: 초기 이관을 엑셀로). 관리자만.
//  GET  — 양식(머리글 + 유형·구분·입고지 고르는 목록, 둘째 시트에 품목 목록).
//  POST (multipart: file, apply?) — apply 가 없으면 미리보기(DB 를 바꾸지 않는다), apply=1 이면 등록.
//  등록은 기록 창과 같은 DB 함수(factory.post_stock_txns)로 한다 — 새 표·새 함수가 없다.
//   · 오류가 한 줄이라도 있으면 아무것도 등록하지 않는다(미리보기와 등록이 같은 검사를 한다).
//   · 입고는 한 묶음으로 한 번에 들어간다. 출고는 출고일·구분·거래처마다 한 묶음(= 출고증 한 건)으로, 입고 뒤에 들어간다.
//   · 묶음의 입력 번호는 그 내용에서 만든다 — 같은 파일을 다시 올리면 이미 들어간 묶음은 건너뛴다(정확히 한 번).
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

function cellStr(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("").trim();
    if (typeof o.text === "string") return o.text.trim();
    if (o.result != null) {
      if (o.result instanceof Date) return o.result.toISOString().slice(0, 10);
      if (typeof o.result === "object") return "";   // 수식 오류(#N/A 등)
      return String(o.result).trim();
    }
    return "";
  }
  return String(v).trim();
}

// 묶음의 입력 번호 — 내용의 해시를 UUID 모양으로. round = 같은 내용을 취소한 뒤 다시 올린 횟수(아래 resolveBatches)
function batchIdOf(g: ImportGroup, round = 0): string {
  const h = createHash("sha256").update(`factory-import:${g.key}:${groupSignature(g)}${round ? `:again${round}` : ""}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

async function allProducts(): Promise<FactoryProduct[]> {
  const out: FactoryProduct[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await factoryDb().from("products").select("*").order("id").range(at, at + 999);
    if (error) throw error;
    out.push(...((data || []) as FactoryProduct[]));
    if (!data || data.length < 1000) return out;
  }
}
async function allLots(): Promise<ImportLot[]> {
  const out: ImportLot[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await factoryDb().from("stock_lots").select("*")
      .order("product_id").order("mfg_date", { nullsFirst: true }).order("box_kg", { nullsFirst: true }).range(at, at + 999);
    if (error) throw error;
    out.push(...((data || []) as ImportLot[]));
    if (!data || data.length < 1000) return out;
  }
}
// 이미 있는 기록(취소 제외)의 품목·유형·날짜·로트·kg — 같은 줄을 또 올리는지 알리는 데 쓴다
async function existingSignatures(productIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < productIds.length; i += 100) {
    const ids = productIds.slice(i, i + 100);
    for (let at = 0; ; at += 1000) {
      const { data, error } = await factoryDb().from("stock_txns").select("id, product_id, type, txn_date, mfg_date, box_kg, storage, kg")
        .in("product_id", ids).in("type", ["입고", "출고"]).is("cancelled_at", null).order("id").range(at, at + 999);
      if (error) throw error;
      for (const t of (data || []) as { product_id: string; type: string; txn_date: string; mfg_date: string | null; box_kg: number | string | null; storage: string | null; kg: number | string }[]) {
        out.add(sigOf(t.product_id, t.type, t.txn_date, t.mfg_date, t.box_kg == null ? null : Number(t.box_kg), t.storage, Math.abs(Number(t.kg))));
      }
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}
const sigOf = (pid: string, type: string, date: string, mfg: string | null, box: number | null, storage: string | null | undefined, kg: number) =>
  `${pid}|${type}|${date}|${mfg ?? ""}|${box ?? ""}|${isDefaultStorage(storage) ? DEFAULT_STORAGE : storage}|${Math.round(kg * 1000) / 1000}`;

// ── GET — 양식 ──
export async function GET(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    if (!u.admin) return bad("관리자만 쓸 수 있습니다.", 403);
    const [products, storages] = await Promise.all([allProducts(), readFactoryStorages()]);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("입출고");
    ws.addRow([...TXN_XLSX_HEADERS]);
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF3F8" } };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    const col = (h: (typeof TXN_XLSX_HEADERS)[number]) => TXN_XLSX_HEADERS.indexOf(h) + 1;
    TXN_XLSX_HEADERS.forEach((h, i) => {
      const c = ws.getColumn(i + 1);
      c.width = h === "품목" || h === "메모" ? 26 : h === "거래처" || h === "본선명" ? 16 : 12;
      if (h === "일자" || h === "제조일자") c.numFmt = "yyyy-mm-dd";
    });
    // 고르는 칸 — 유형·구분·입고지는 목록에서 고른다(직접 쳐도 된다 — 틀린 값은 올릴 때 줄 번호로 알려 준다)
    const letter = (n: number) => ws.getColumn(n).letter;
    const list = (h: (typeof TXN_XLSX_HEADERS)[number], values: readonly string[]) => {
      const dv = (ws as unknown as { dataValidations: { add: (range: string, v: unknown) => void } }).dataValidations;
      dv.add(`${letter(col(h))}2:${letter(col(h))}${TXN_IMPORT_MAX + 1}`, { type: "list", allowBlank: true, formulae: [`"${values.join(",")}"`] });
    };
    list("유형", ["입고", "출고"]);
    list("구분", [...IN_KINDS, ...OUT_KINDS]);
    if (storages.every((s) => !s.includes(",") && !s.includes('"'))) list("입고지", storages);

    // 둘째 시트 — 품목 목록(SKU 를 옮겨 적으면 품목·규격·원산지를 안 적어도 된다)
    const ps = wb.addWorksheet("품목");
    ps.addRow(["SKU", "품목", "규격", "원산지"]);
    ps.getRow(1).font = { bold: true };
    ps.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF3F8" } };
    for (const p of products.filter((x) => x.stock_tracked !== false).sort((a, b) => a.name.localeCompare(b.name, "ko"))) ps.addRow([p.sku, p.name, p.spec ?? "", p.origin ?? ""]);
    ps.columns.forEach((c, i) => { c.width = i === 1 ? 28 : 14; });

    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="padosori-inout-form.xlsx"`,
      },
    });
  } catch (err) {
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    console.error("[factory/txns/import GET]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "양식을 만들지 못했습니다.") }, { status: 500 });
  }
}

// ── POST — 미리보기 / 등록 ──
export async function POST(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    if (!u.admin) return bad("관리자만 쓸 수 있습니다.", 403);
    const form = await req.formData();
    const file = form.get("file");
    const apply = form.get("apply") === "1";
    if (!file || typeof file === "string") return bad("엑셀 파일을 첨부하세요.");
    if ((file as File).size > 5 * 1024 * 1024) return bad("파일이 너무 큽니다(5MB까지).");
    const wb = new ExcelJS.Workbook();
    try {
      const buf = Buffer.from(await (file as File).arrayBuffer());
      await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    } catch {
      return bad("엑셀(.xlsx) 파일을 읽을 수 없습니다.");
    }
    const ws = wb.getWorksheet("입출고") || wb.worksheets[0];
    if (!ws) return bad("시트를 찾을 수 없습니다.");

    const colByKey = new Map<string, number>();
    ws.getRow(1).eachCell((cell, c) => { const k = headerKey(cellStr(cell.value)); if (k && !colByKey.has(k)) colByKey.set(k, c); });
    const missing = ["일자", "유형"].filter((k) => !colByKey.has(k));
    if (!colByKey.has("품목") && !colByKey.has("SKU")) missing.push("품목");
    if (!colByKey.has("총kg") && !(colByKey.has("박스중량") && colByKey.has("박스수"))) missing.push("총kg");
    if (missing.length) return bad(`첫 줄에 '${missing.join("'·'")}' 칸이 없습니다.`);

    const src: ImportSrcRow[] = [];
    ws.eachRow((row, r) => {
      if (r < 2) return;
      const cells: Record<string, string> = {};
      let any = false;
      for (const [k, c] of colByKey) { const v = cellStr(row.getCell(c).value); cells[k] = v; if (v) any = true; }
      if (any) src.push({ line: r, cells });
    });
    if (src.length === 0) return bad("올릴 줄이 없습니다.");
    if (src.length > TXN_IMPORT_MAX) return bad(`한 번에 ${TXN_IMPORT_MAX.toLocaleString("ko-KR")}줄까지 올릴 수 있습니다(지금 ${src.length.toLocaleString("ko-KR")}줄).`);

    const db = factoryDb();
    const [products, storages, lots] = await Promise.all([allProducts(), readFactoryStorages(), allLots()]);
    const parsed = parseTxnImport(src, products, storages, lots, kstToday());
    // 묶음마다 입력 번호를 정한다. 그 번호로 이미 들어간 기록이 있으면 건너뛴다(같은 파일을 다시 올렸다).
    //  들어갔다가 전부 [기록 취소]된 묶음은 다시 올릴 수 있어야 한다 — 다음 번호(round)로 넘어간다.
    const groups = groupImportLines(parsed.lines).map((g) => ({ ...g, batch: batchIdOf(g) }));
    const done = new Set<string>();
    let open = groups;
    for (let round = 0; open.length && round < 6; round++) {
      const live = new Set<string>(), dead = new Set<string>();
      for (let i = 0; i < open.length; i += 50) {
        const ids = open.slice(i, i + 50).map((g) => g.batch);
        for (let at = 0; ; at += 1000) {
          const { data, error } = await db.from("stock_txns").select("id, batch_id, cancelled_at").in("batch_id", ids).order("id").range(at, at + 999);
          if (error) throw error;
          for (const t of (data || []) as { batch_id: string; cancelled_at: string | null }[]) (t.cancelled_at ? dead : live).add(t.batch_id);
          if (!data || data.length < 1000) break;
        }
      }
      const next: typeof groups = [];
      for (const g of open) {
        if (live.has(g.batch)) done.add(g.batch);
        else if (dead.has(g.batch)) { g.batch = batchIdOf(g, round + 1); next.push(g); }
      }
      open = next;
    }
    if (open.length) return bad("같은 내용을 여러 번 취소하고 다시 올렸습니다. 메모를 바꿔 올리세요.", 409);
    const skip = new Set<number>();
    for (const g of groups) if (done.has(g.batch)) for (const l of g.lines) skip.add(l.line);

    const errors = [...parsed.errors, ...checkImportStock(parsed.lines, lots, skip)].sort((a, b) => a.line - b.line);
    const todoLines = parsed.lines.filter((l) => !skip.has(l.line));
    const sum = (t: "입고" | "출고") => Math.round(todoLines.filter((l) => l.type === t).reduce((s, l) => s + l.kg, 0) * 1000) / 1000;

    if (!apply) {
      // 같은 기록이 이미 있는 줄 — 막지 않고 알린다(고친 파일을 다시 올려 두 번 들어가는 일을 막으려고)
      const ids = [...new Set(todoLines.map((l) => l.product_id).filter((x): x is string => !!x))];
      const have = ids.length ? await existingSignatures(ids) : new Set<string>();
      const same = todoLines.filter((l) => l.product_id && have.has(sigOf(l.product_id, l.type, l.txn_date, l.mfg_date, l.box_kg, l.storage, l.kg))).map((l) => l.line);
      const out: TxnImportPreview = {
        ok: true,
        summary: {
          in_rows: todoLines.filter((l) => l.type === "입고").length, in_kg: sum("입고"),
          out_rows: todoLines.filter((l) => l.type === "출고").length, out_kg: sum("출고"), skipped: skip.size,
        },
        newProducts: parsed.newProducts, errors, same,
        todo: errors.length ? 0 : todoLines.length,
      };
      return NextResponse.json(out);
    }

    if (errors.length) return bad(`${errors[0].line}행: ${errors[0].msg}${errors.length > 1 ? ` (외 ${errors.length - 1}건)` : ""}`);
    if (todoLines.length === 0) return NextResponse.json({ ok: true, count: 0, skipped: skip.size });

    // 새 품목 등록 — 입고 창의 즉시 등록(products/quick)과 같은 규칙: SKU 자동(PD-0001…), 같은 품목·규격·원산지는 하나
    const idByKey = new Map<string, string>();
    if (parsed.newProducts.length) {
      let maxNo = 0;
      for (const p of products) { const m = p.sku.toUpperCase().match(/^PD-(\d+)$/); if (m) maxNo = Math.max(maxNo, Number(m[1])); }
      for (const np of parsed.newProducts) {
        let id: string | null = null;
        for (let attempt = 0; attempt < 5 && !id; attempt++) {
          maxNo += 1;
          const base = { sku: `PD-${String(maxNo).padStart(4, "0")}`, name: np.name, origin: np.origin, stock_tracked: true, created_by: u.name, updated_by: u.name };
          let { data, error } = await db.from("products").insert({ ...base, spec: np.spec }).select("id").single();
          if (error && isMissingSpec(error)) ({ data, error } = await db.from("products").insert(base).select("id").single());
          if (!error) { id = (data as { id: string }).id; break; }
          if ((error as { code?: string }).code !== "23505") throw error;
        }
        if (!id) return bad("SKU 를 만들지 못했습니다. 다시 올리세요.", 409);
        idByKey.set(np.pkey, id);
      }
    }

    // 등록 — 입고 묶음 먼저, 그 뒤 출고 묶음
    const toRow = (l: ImportLine) => {
      const row: Record<string, unknown> = {
        product_id: l.product_id || idByKey.get(l.pkey), type: l.type, txn_date: l.txn_date, mfg_date: l.mfg_date,
        kg: l.kg, box_kg: l.box_kg, boxes: l.boxes, partner: l.partner, memo: l.memo,
      };
      if (l.kind) row.kind = l.kind;
      if (l.storage !== DEFAULT_STORAGE) row.storage = l.storage;   // 기본 입고지는 안 보낸다 — DB 기본값이 들어간다(기록 창과 같다)
      if (l.unit_price != null) row.unit_price = l.unit_price;
      if (l.tape_color) row.tape_color = l.tape_color;
      if (l.vessel) row.vessel = l.vessel;
      return row;
    };
    const todo = groups.filter((g) => !done.has(g.batch));
    let count = 0, posted = 0;
    for (const g of todo) {
      const { data, error } = await db.rpc("post_stock_txns", { p_rows: g.lines.map(toRow), p_actor: u.name, p_batch: g.batch });
      if (error) {
        const msg = (error as { code?: string }).code === "P0001" ? error.message : extractErrorMsg(error, "기록 저장 실패");
        // 검사를 통과한 뒤에 여기서 막히는 것은 그 사이 재고가 바뀐 경우다. 앞 묶음은 이미 들어갔다 — 같은 파일을 다시 올리면 남은 묶음만 들어간다.
        return bad(posted ? `${msg} — ${todo.length}묶음 중 ${posted}묶음(${count}줄)까지 등록됐습니다. 고친 뒤 다시 올리면 남은 것만 등록됩니다.` : msg, (error as { code?: string }).code === "P0001" ? 400 : 500);
      }
      count += ((data || []) as unknown[]).length;
      posted += 1;
      // 매출 출고 묶음 = 출고증 한 건. 번호를 못 매겨도 기록은 저장된 것이다(목록에서 열 때 다시 매겨진다)
      if (g.type === "출고" && (g.lines[0].kind === "매출" || g.lines[0].kind === null)) await db.rpc("issue_out_doc", { p_batch: g.batch, p_actor: u.name });
    }

    // 적은 거래처가 목록에 없으면 이름만으로 등록해 둔다(기록 창과 같다). 실패해도 등록에는 영향이 없다
    try {
      const kindOf = new Map<string, string>();
      for (const l of todoLines) { const n = (l.partner || "").trim(); if (n && !kindOf.has(n.toLowerCase())) kindOf.set(n.toLowerCase(), l.kind === "매입" ? "매입처" : "매출처"); }
      if (kindOf.size) {
        const { data: have } = await db.from("partners").select("name").limit(5000);
        const known = new Set(((have || []) as { name: string }[]).map((x) => x.name.toLowerCase()));
        const names = new Map<string, string>();
        for (const l of todoLines) { const n = (l.partner || "").trim(); if (n && !known.has(n.toLowerCase()) && !names.has(n.toLowerCase())) names.set(n.toLowerCase(), n); }
        const fresh = [...names.entries()].map(([k, name]) => ({ name, kind: kindOf.get(k) || "매출처", created_by: u.name, updated_by: u.name }));
        if (fresh.length) await db.from("partners").insert(fresh);
      }
    } catch { /* 012 미적용 등 — 넘어간다 */ }

    return NextResponse.json({ ok: true, count, skipped: skip.size, created: parsed.newProducts.length });
  } catch (err) {
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    if (isPending007(err)) return NextResponse.json({ ok: false, error: PENDING_007, pending_migration: true }, { status: 503 });
    console.error("[factory/txns/import POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "엑셀을 처리하지 못했습니다.") }, { status: 500 });
  }
}
