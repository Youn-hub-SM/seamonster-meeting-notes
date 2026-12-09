import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, factoryWho, isPending005, PENDING_005, isPending007, PENDING_007, isMissingSpec, readFactoryStorages } from "@/app/lib/factory-db";
import { DEFAULT_STORAGE, isDefaultStorage, type FactoryProduct } from "@/app/lib/factory";
import { headerKey, type ImportLot, type ImportSrcRow } from "@/app/lib/factory-txn-xlsx";
import { STOCK_XLSX_HEADERS, STOCK_IMPORT_MAX, parseStockImport, type StockImportPreview } from "@/app/lib/factory-stock-xlsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 파도소리 재고 엑셀 수정(2026-12-09 대표: 첫 이관 때 재고를 엑셀로 맞춘다). 관리자만.
//  GET  — 지금 재고를 로트마다 한 줄로 내려받는다(재고가 없는 품목은 빈 로트 한 줄). '실사kg' 칸을 채워 다시 올린다.
//  POST (multipart: file, apply?) — apply 가 없으면 미리보기(DB 를 바꾸지 않는다), apply=1 이면 반영.
//  반영 = 지금 재고와 다른 줄마다 '조정' 기록 하나(기록 창의 조정과 같은 DB 함수 factory.post_stock_txns — 새 표·새 함수 없음).
//   · 오류가 한 줄이라도 있으면 아무것도 반영하지 않는다. 전부가 한 묶음이라 한 번에 다 들어가거나 하나도 안 들어간다.
//   · 실사 칸을 비운 줄, 파일에 없는 로트는 그대로 둔다.
//   · 같은 파일을 다시 올리면 지금 재고와 이미 같으므로 바뀌는 줄이 없다.
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });
const MEMO = "엑셀 재고 수정";

function cellStr(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("").trim();
    if (typeof o.text === "string") return o.text.trim();
    if (o.result != null) {
      if (o.result instanceof Date) return o.result.toISOString().slice(0, 10);
      if (typeof o.result === "object") return "";
      return String(o.result).trim();
    }
    return "";
  }
  return String(v).trim();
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

// ── GET — 지금 재고 ──
export async function GET(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    if (!u.admin) return bad("관리자만 쓸 수 있습니다.", 403);
    const [products, lots, storages] = await Promise.all([allProducts(), allLots(), readFactoryStorages()]);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("재고");
    ws.addRow([...STOCK_XLSX_HEADERS]);
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF3F8" } };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    const col = (h: (typeof STOCK_XLSX_HEADERS)[number]) => STOCK_XLSX_HEADERS.indexOf(h) + 1;
    STOCK_XLSX_HEADERS.forEach((h, i) => {
      const c = ws.getColumn(i + 1);
      c.width = h === "품목" ? 28 : h === "SKU" || h === "규격" ? 14 : 12;
      if (h === "제조일자") c.numFmt = "yyyy-mm-dd";
    });
    // 채우는 칸(실사kg·실사박스수)은 연한 색으로 — 어디에 적는지 보이게
    for (const h of ["실사kg", "실사박스수"] as const) ws.getCell(1, col(h)).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF3C4" } };

    const byProduct = new Map<string, ImportLot[]>();
    for (const l of lots) {
      if (Math.abs(Number(l.kg) || 0) < 0.0005) continue;   // 다 나간 로트는 싣지 않는다
      const a = byProduct.get(l.product_id) || [];
      a.push(l);
      byProduct.set(l.product_id, a);
    }
    const sorted = products.filter((p) => p.stock_tracked !== false).sort((a, b) => a.name.localeCompare(b.name, "ko") || String(a.spec || "").localeCompare(String(b.spec || ""), "ko"));
    for (const p of sorted) {
      const ls = byProduct.get(p.id) || [];
      const base = [p.sku, p.name, p.spec ?? "", p.origin ?? ""];
      if (ls.length === 0) { ws.addRow([...base, "", "", "", 0, "", ""]); continue; }
      for (const l of ls) {
        ws.addRow([...base, l.mfg_date ? new Date(`${l.mfg_date}T00:00:00Z`) : "", l.box_kg == null ? "" : Number(l.box_kg),
          isDefaultStorage(l.storage) ? DEFAULT_STORAGE : l.storage, Math.round(Number(l.kg) * 1000) / 1000, "", ""]);
      }
    }
    if (storages.every((s) => !s.includes(",") && !s.includes('"'))) {
      const L = ws.getColumn(col("입고지")).letter;
      (ws as unknown as { dataValidations: { add: (range: string, v: unknown) => void } }).dataValidations
        .add(`${L}2:${L}${STOCK_IMPORT_MAX + 1}`, { type: "list", allowBlank: true, formulae: [`"${storages.join(",")}"`] });
    }

    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="padosori-stock-${kstToday()}.xlsx"`,
      },
    });
  } catch (err) {
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    console.error("[factory/stock/excel GET]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "재고 엑셀을 만들지 못했습니다.") }, { status: 500 });
  }
}

// ── POST — 미리보기 / 반영 ──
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
    const ws = wb.getWorksheet("재고") || wb.worksheets[0];
    if (!ws) return bad("시트를 찾을 수 없습니다.");

    const colByKey = new Map<string, number>();
    ws.getRow(1).eachCell((cell, c) => { const k = headerKey(cellStr(cell.value)); if (k && !colByKey.has(k)) colByKey.set(k, c); });
    const missing: string[] = [];
    if (!colByKey.has("품목") && !colByKey.has("SKU")) missing.push("품목");
    if (!colByKey.has("실사kg") && !colByKey.has("실사박스수")) missing.push("실사kg");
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
    if (src.length > STOCK_IMPORT_MAX) return bad(`한 번에 ${STOCK_IMPORT_MAX.toLocaleString("ko-KR")}줄까지 올릴 수 있습니다(지금 ${src.length.toLocaleString("ko-KR")}줄).`);

    const db = factoryDb();
    const [products, storages, lots] = await Promise.all([allProducts(), readFactoryStorages(), allLots()]);
    const parsed = parseStockImport(src, products, storages, lots, kstToday());
    const { changes, errors } = parsed;

    if (!apply) {
      const sum = (f: (d: number) => boolean) => Math.round(changes.map((c) => c.target - c.before).filter(f).reduce((s, d) => s + Math.abs(d), 0) * 1000) / 1000;
      const out: StockImportPreview = {
        ok: true,
        summary: { changes: changes.length, up_kg: sum((d) => d > 0), down_kg: sum((d) => d < 0), new_lots: changes.filter((c) => c.before === 0).length, same: parsed.same, blank: parsed.blank },
        changes: changes.slice(0, 300).map((c) => ({ line: c.line, label: c.label, lot: c.lot, before: c.before, target: c.target })),
        newProducts: parsed.newProducts, errors,
        todo: errors.length ? 0 : changes.length,
      };
      return NextResponse.json(out);
    }

    if (errors.length) return bad(`${errors[0].line}행: ${errors[0].msg}${errors.length > 1 ? ` (외 ${errors.length - 1}건)` : ""}`);
    if (changes.length === 0) return NextResponse.json({ ok: true, count: 0 });

    // 새 품목 등록 — 입고 창의 즉시 등록(products/quick)과 같은 규칙: SKU 자동(PD-0001…)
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

    // 조정 기록 — 전부 한 묶음(한 번의 DB 호출). 입력 번호는 '바꾸기 전 → 후' 내용에서 만든다:
    //  같은 요청이 두 번 와도 한 번만 기록되고, 그 사이 재고가 달라졌으면 다른 번호가 된다.
    const today = kstToday();
    const rows = changes.map((c) => {
      const row: Record<string, unknown> = { product_id: c.product_id || idByKey.get(c.pkey), type: "조정", txn_date: today, mfg_date: c.mfg_date, box_kg: c.box_kg, target_kg: c.target, memo: MEMO };
      if (c.storage !== DEFAULT_STORAGE) row.storage = c.storage;
      return row;
    });
    const h = createHash("sha256").update(`factory-stock-set:${today}:${JSON.stringify(changes.map((c) => [c.pkey, c.mfg_date, c.box_kg, c.storage, c.before, c.target]))}`).digest("hex");
    const batch = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
    const { data, error } = await db.rpc("post_stock_txns", { p_rows: rows, p_actor: u.name, p_batch: batch });
    if (error) {
      const code = (error as { code?: string }).code;
      return bad(code === "P0001" ? error.message : extractErrorMsg(error, "재고 반영 실패"), code === "P0001" ? 400 : 500);
    }
    return NextResponse.json({ ok: true, count: ((data || []) as unknown[]).length, created: parsed.newProducts.length });
  } catch (err) {
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    if (isPending007(err)) return NextResponse.json({ ok: false, error: PENDING_007, pending_migration: true }, { status: 503 });
    console.error("[factory/stock/excel POST]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "엑셀을 처리하지 못했습니다.") }, { status: 500 });
  }
}
