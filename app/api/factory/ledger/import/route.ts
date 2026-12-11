import { NextRequest, NextResponse } from "next/server";
import { extractErrorMsg } from "@/app/lib/supabase";
import { factoryDb, factoryWho } from "@/app/lib/factory-db";
import { ledgerSheetArgs, LEDGER_IMPORT_MAX_ROWS, LEDGER_IMPORT_MAX_SHEETS, type LedgerFileSheet } from "@/app/lib/factory-ledger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 옛 재고장 올리기(관리자) — 보관 파일의 시트를 몇 장씩 받아 보관 표(factory/014)에 넣는다.
//  POST { sheets: LedgerFileSheet[] } — 화면이 파일을 풀어 여러 번에 나눠 보낸다(요청 하나의 크기 한도 때문).
//  시트 한 장 = DB 함수 한 번(factory.replace_ledger_sheet, 한 트랜잭션) — 같은 이름의 시트는 지우고 다시 넣으므로 같은 파일을 또 올려도 겹치지 않는다.
//  지금 재고(stock_txns)는 건드리지 않는다.
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });
const errMsg = (e: unknown) => String((e as { message?: string })?.message ?? e ?? "");
const isPending014 = (e: unknown) => /(ledger_sheets|ledger_rows|replace_ledger_sheet)/.test(errMsg(e)) && /(does not exist|schema cache|Could not find)/i.test(errMsg(e));

export async function POST(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    if (!u.admin) return bad("관리자만 올릴 수 있습니다.", 403);
    const body = await req.json().catch(() => null) as { sheets?: LedgerFileSheet[] } | null;
    const sheets = Array.isArray(body?.sheets) ? body!.sheets : [];
    if (sheets.length === 0) return bad("올릴 시트가 없습니다.");
    if (sheets.length > LEDGER_IMPORT_MAX_SHEETS) return bad("한 번에 보낸 시트가 너무 많습니다.");

    // 먼저 전부 검사 — 모양이 틀린 시트가 하나라도 있으면 이 묶음은 넣지 않는다
    const args = sheets.map(ledgerSheetArgs);
    const wrong = args.find((a) => a.error);
    if (wrong) return bad(wrong.error!);
    if (args.reduce((n, a) => n + a.rows.length, 0) > LEDGER_IMPORT_MAX_ROWS) return bad("한 번에 보낸 줄이 너무 많습니다.");

    let rows = 0;
    for (const a of args) {
      const { error } = await factoryDb().rpc("replace_ledger_sheet", { p_sheet: a.sheet, p_rows: a.rows, p_actor: u.name });
      if (error) {
        if (isPending014(error)) return bad("DB 준비 전입니다 — supabase/migrations/factory/014_ledger_archive.sql 을 적용하세요.", 503);
        return bad(`${String(a.sheet.sheet_name)}: ${extractErrorMsg(error, "저장 실패")}`, 500);
      }
      rows += a.rows.length;
    }
    return NextResponse.json({ ok: true, sheets: args.length, rows });
  } catch (err) {
    console.error("[factory/ledger import]", err);
    return bad(extractErrorMsg(err, "올리지 못했습니다."), 500);
  }
}
