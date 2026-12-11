import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, factoryWho, isPending005, PENDING_005, readFactoryCompany } from "@/app/lib/factory-db";
import {
  addDays, archiveRow, buildLiveRows, ledgerMatrix, mondayOf, weekLabel, LEDGER_HEAD_FRONT,
  type LedgerCell, type LedgerProduct, type LedgerRow, type LedgerSheetInfo, type LedgerTxn,
} from "@/app/lib/factory-ledger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 파도소리 재고 현황 — 엑셀 재고장과 같은 주간 표(2026-12-11 대표 지시: 쓰던 양식 그대로 + 과거 재고장도 여기서).
//  GET ?week=YYYY-MM-DD        지금 기록(stock_txns)에서 만든 그 주의 표. 날짜는 그 주 아무 날이나(월요일로 맞춘다). 없으면 이번 주.
//  GET ?sheets=1               보관해 둔 옛 재고장 시트 목록(factory/014). 표가 아직 없으면 빈 목록 + pending.
//  GET ?sheet=<id>             옛 재고장 한 장.
//  &format=xlsx                같은 내용을 재고장 열 순서의 엑셀로.
//  읽기 전용 — 재고를 바꾸지 않는다. 파도소리 계정 누구나 본다(올리기는 /api/factory/ledger/import, 관리자).
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const validDate = (s: string) => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const errMsg = (e: unknown) => String((e as { message?: string })?.message ?? e ?? "");
const isPending014 = (e: unknown) => /(ledger_sheets|ledger_rows)/.test(errMsg(e)) && /(does not exist|schema cache|Could not find)/i.test(errMsg(e));
const PENDING_014 = "DB 준비 전입니다 — supabase/migrations/factory/014_ledger_archive.sql 을 적용하세요.";

// 그 주 일요일까지의 기록 전부(취소 제외) — 1000행 한도를 넘어도 잘리지 않게 id 순 페이지로. 새 열이 없으면(011·009 미적용) 빼고 다시 읽는다.
async function txnsUntil(weekEnd: string): Promise<LedgerTxn[]> {
  const tries = [
    "id, product_id, txn_date, type, mfg_date, box_kg, kg, partner, storage, kind, tape_color",
    "id, product_id, txn_date, type, mfg_date, box_kg, kg, partner, tape_color",
    "id, product_id, txn_date, type, mfg_date, box_kg, kg, partner",
  ];
  let ti = 0;
  const out: LedgerTxn[] = [];
  for (let at = 0; ; at += 1000) {
    const read = () => factoryDb().from("stock_txns").select(tries[ti])
      .is("cancelled_at", null).lte("txn_date", weekEnd).order("id").range(at, at + 999);
    let { data, error } = await read();
    while (error && ti < tries.length - 1 && /(storage|kind|tape_color)/.test(error.message)) { ti++; ({ data, error } = await read()); }
    if (error) throw error;
    out.push(...((data || []) as unknown as LedgerTxn[]));
    if (!data || data.length < 1000) return out;
  }
}

async function archiveRows(sheetId: string): Promise<LedgerRow[]> {
  const out: LedgerRow[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await factoryDb().from("ledger_rows").select("*").eq("sheet_id", sheetId).order("line").order("id").range(at, at + 999);
    if (error) throw error;
    out.push(...((data || []) as Record<string, unknown>[]).map(archiveRow));
    if (!data || data.length < 1000) return out;
  }
}

function xlsxResponse(buf: ArrayBuffer, filename: string) {
  return new NextResponse(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

// 재고장 열 순서의 엑셀 한 장 — 제목·기간·머리 두 줄·줄·합계
async function tableXlsx(title: string, sub: string, rows: LedgerRow[], weekStart: string | null): Promise<ArrayBuffer> {
  const { head1, head2, body, total } = ledgerMatrix(rows, weekStart);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("재고 현황");
  ws.addRow([title]);
  ws.addRow([sub]);
  ws.mergeCells(1, 1, 1, head1.length);
  ws.mergeCells(2, 1, 2, head1.length);
  ws.getRow(1).font = { bold: true, size: 14 };
  ws.getRow(1).alignment = { horizontal: "center" };
  ws.addRow(head1);
  ws.addRow(head2);
  const front = LEDGER_HEAD_FRONT.length;
  for (let c = 1; c <= head1.length; c++) {
    const pair = c > front && c <= head1.length - 2;
    if (!pair) ws.mergeCells(3, c, 4, c);
    else if ((c - front) % 2 === 1) ws.mergeCells(3, c, 3, c + 1);
  }
  for (const n of [3, 4]) {
    const r = ws.getRow(n);
    r.font = { bold: true };
    r.alignment = { horizontal: "center", vertical: "middle" };
    r.eachCell({ includeEmpty: true }, (cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF3F8" } }; });
  }
  for (const b of body) ws.addRow(b as LedgerCell[]);
  const tr = ws.addRow(total);
  tr.font = { bold: true };
  ws.columns.forEach((col, i) => {
    const h = head1[i] || head2[i];
    col.width = i === 0 ? 22 : h === "적요" || h === "규격" ? 14 : i >= front && i < head1.length - 2 ? ((i - front) % 2 === 0 ? 7 : 11) : h === "입고일" ? 12 : 9;
  });
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 4 }];
  ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export async function GET(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    const sp = req.nextUrl.searchParams;
    const xlsx = sp.get("format") === "xlsx";
    const company = await readFactoryCompany();
    const title = `${company.name || "파도소리"} 재고 현황`;

    // 옛 재고장 목록
    if (sp.has("sheets")) {
      const { data, error } = await factoryDb().from("ledger_sheets").select("id, sheet_name, fam, week_start, layout, row_count")
        .order("week_start", { ascending: false, nullsFirst: false }).order("sheet_name");
      if (error) {
        if (isPending014(error)) return NextResponse.json({ ok: true, sheets: [], pending: true, admin: u.admin });
        throw error;
      }
      return NextResponse.json({ ok: true, sheets: (data || []) as LedgerSheetInfo[], admin: u.admin });
    }

    // 옛 재고장 한 장
    const sheetId = sp.get("sheet");
    if (sheetId) {
      if (!UUID_RE.test(sheetId)) return NextResponse.json({ ok: false, error: "시트를 찾을 수 없습니다." }, { status: 400 });
      const { data: sheet, error } = await factoryDb().from("ledger_sheets").select("id, sheet_name, fam, week_start, layout, row_count, raw").eq("id", sheetId).maybeSingle();
      if (error) throw error;
      if (!sheet) return NextResponse.json({ ok: false, error: "시트를 찾을 수 없습니다." }, { status: 404 });
      const raw = sheet.layout === "원본" && Array.isArray(sheet.raw) ? (sheet.raw as LedgerCell[][]) : null;
      const rows = raw ? [] : await archiveRows(sheetId);
      if (xlsx) {
        const name = `padosori-ledger-${sheet.week_start || "sheet"}.xlsx`;
        if (raw) {
          const wb = new ExcelJS.Workbook();
          const ws = wb.addWorksheet("재고장");
          for (const r of raw) ws.addRow(r);
          return xlsxResponse((await wb.xlsx.writeBuffer()) as ArrayBuffer, name);
        }
        return xlsxResponse(await tableXlsx(title, sheet.week_start ? weekLabel(sheet.week_start) : sheet.sheet_name, rows, sheet.week_start), name);
      }
      const { raw: _raw, ...info } = sheet;
      void _raw;
      return NextResponse.json({ ok: true, sheet: info as LedgerSheetInfo, rows, raw, company: { name: company.name, tel: company.tel } });
    }

    // 지금 기록에서 만든 그 주의 표
    const thisWeek = mondayOf(kstToday());
    const asked = sp.get("week") || "";
    let week = validDate(asked) ? mondayOf(asked) : thisWeek;
    if (week > thisWeek) week = thisWeek;
    const [pr, txns, first] = await Promise.all([
      factoryDb().from("products").select("*").eq("stock_tracked", true),
      txnsUntil(addDays(week, 6)),
      factoryDb().from("stock_txns").select("txn_date").is("cancelled_at", null).order("txn_date").limit(1),
    ]);
    if (pr.error) throw pr.error;
    if (first.error) throw first.error;
    const rows = buildLiveRows(txns, (pr.data || []) as LedgerProduct[], week);
    if (xlsx) return xlsxResponse(await tableXlsx(title, weekLabel(week), rows, week), `padosori-stock-status-${week}.xlsx`);
    const firstDate = (first.data?.[0] as { txn_date?: string } | undefined)?.txn_date;
    return NextResponse.json({
      ok: true, week, rows, this_week: thisWeek, first_week: firstDate ? mondayOf(firstDate) : thisWeek,
      company: { name: company.name, tel: company.tel }, admin: u.admin,
    });
  } catch (err) {
    if (isPending014(err)) return NextResponse.json({ ok: false, error: PENDING_014, pending_migration: true }, { status: 503 });
    if (isPending005(err)) return NextResponse.json({ ok: false, error: PENDING_005, pending_migration: true }, { status: 503 });
    console.error("[factory/ledger]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "재고 현황을 불러오지 못했습니다.") }, { status: 500 });
  }
}
