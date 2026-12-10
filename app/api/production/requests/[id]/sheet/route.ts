import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { supabaseAdmin, extractErrorMsg } from "@/app/lib/supabase";
import { loadRequests } from "@/app/lib/wholesale-production-db";
import { UNREQUESTED_ITEM_MEMO, byPriority } from "@/app/lib/wholesale-production";
import { buildWeightTable } from "@/app/lib/production-weight";
import { loadProdWeights } from "@/app/lib/production-weight-db";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET /api/production/requests/[id]/sheet — 생산 요청 한 건을 제조사 전달용 엑셀(편집·인쇄)로.
//  텍스트 복사([요청서])와 같은 원칙: 내부 정보(요청자·담당·제목·용도)는 뺀다(대표 확정).
//  표(상품명·수량·단위·비고·작업완료) + 하단 품목·중량별 총중량(옆에 메모 칸) + 확인 서명란. A4 세로 인쇄 맞춤.
//  제조사 요청서에 우선순위(172)가 하나라도 있으면 표 맨 앞에 [우선순위] 열이 붙고 품목이 그 순서로 나온다(2026-11-19 대표).
//  순번이 없는 요청서·다른 용도는 종전 5열 그대로다.
//  총중량 표의 계산은 요청서 수정 창과 같은 함수(production-weight.ts)다 — 수정 창에서 넣은 줄별 메모(177)가 메모 칸에 찍힌다.
type Ctx = { params: Promise<{ id: string }> };

const THIN = { style: "thin" as const, color: { argb: "FFBBBBBB" } };
const BOX = { top: THIN, bottom: THIN, left: THIN, right: THIN };

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const [r] = await loadRequests(supabaseAdmin(), { id });
    if (!r) return NextResponse.json({ ok: false, error: "요청서를 찾을 수 없습니다." }, { status: 404 });

    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("생산요청서", {
      pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } },
    });
    // '[요청서에 없음]' 자동 줄(요청수량 0 — 요청서에 없던 품목의 입고 기록 자리)은 제조사에 보내는 요청서에 넣지 않는다
    const requested = r.items.filter((it) => (Number(it.requested_qty) || 0) > 0);
    // 우선순위 열 — 제조사 요청서에 순번이 하나라도 있을 때만. P = 앞에 붙는 열 수(0 또는 1), N = 전체 열 수.
    const hasPriority = r.purpose === "재고 보충" && requested.some((it) => it.priority != null);
    const sheetItems = hasPriority ? byPriority(requested) : requested;
    const P = hasPriority ? 1 : 0;
    const N = 5 + P;
    // 첫 칸이 [우선순위]+[상품명] 두 열에 걸치는 줄(머리 정보·합계·총중량 표·서명) — 빈 칸 하나를 끼우고 아래에서 합친다
    const wide = (first: string, ...rest: (string | number)[]): (string | number)[] => (P ? [first, "", ...rest] : [first, ...rest]);
    ws.columns = [...(P ? [{ width: 10 }] : []), { width: 32 }, { width: 10 }, { width: 12 }, { width: 28 }, { width: 10 }]; // 단위 열 = 아래 총중량 칸이기도 해 조금 넓다

    const title = ws.addRow(["생산 요청서"]);
    title.font = { bold: true, size: 18 };
    title.height = 28;
    ws.mergeCells(title.number, 1, title.number, N);
    title.getCell(1).alignment = { horizontal: "center", vertical: "middle" };

    const meta1 = ws.addRow(wide(`요청번호  ${r.req_no || "-"}`, "", "", `요청일  ${r.request_date}`, ""));
    ws.mergeCells(meta1.number, 1, meta1.number, 3 + P);
    ws.mergeCells(meta1.number, 4 + P, meta1.number, N);
    const meta2 = ws.addRow(wide(`생산마감일  ${r.due_date || "-"}`, "", "", `발행일  ${today}`, ""));
    ws.mergeCells(meta2.number, 1, meta2.number, 3 + P);
    ws.mergeCells(meta2.number, 4 + P, meta2.number, N);
    meta2.getCell(1).font = { bold: true };
    ws.addRow([]);

    // ── 품목 표 — 비고는 제조사 참고 멘트 칸(요청 메모를 미리 채워두고 엑셀에서 수정), 작업완료는 수기 체크 칸 ──
    const header = ws.addRow([...(P ? ["우선순위"] : []), "상품명", "수량", "단위", "비고(제조사 참고)", "작업완료"]);
    header.font = { bold: true };
    header.height = 20;
    header.eachCell((c) => {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F2F2" } };
      c.border = BOX;
      c.alignment = { horizontal: "center", vertical: "middle" };
    });
    for (const it of sheetItems) {
      const nameCell = it.spec && !it.name.includes(it.spec) ? `${it.name} ${it.spec}` : it.name;
      const row = ws.addRow([...(P ? [it.priority ?? ""] : []), nameCell, it.requested_qty, it.unit || "개", (it.memo || "").replace(UNREQUESTED_ITEM_MEMO, "").trim(), ""]); // 자동 줄 표식은 제조사 비고에 찍지 않는다
      row.height = 22; // 수기 메모·체크 여유
      row.getCell(2 + P).numFmt = "#,##0";
      row.eachCell({ includeEmpty: true }, (c, col) => {
        c.border = BOX;
        c.alignment = { vertical: "middle", horizontal: col === 1 + P || col === 4 + P ? "left" : "center" };
      });
      // includeEmpty 로도 마지막 열이 비면 스킵될 수 있어 명시적으로 테두리를 채운다
      for (let col = 1; col <= N; col++) row.getCell(col).border = BOX;
      if (P) row.getCell(1).font = { bold: true };
    }
    const totalQty = sheetItems.reduce((s, it) => s + (Number(it.requested_qty) || 0), 0);
    const tRow = ws.addRow(wide("합계", totalQty, "", "", ""));
    if (P) ws.mergeCells(tRow.number, 1, tRow.number, 2);
    tRow.font = { bold: true };
    tRow.getCell(2 + P).numFmt = "#,##0";
    for (let col = 1; col <= N; col++) tRow.getCell(col).border = BOX;

    // ── 상품명·옵션별 총중량 — 제조사가 원료 준비량을 바로 가늠하도록(대표 확정, 2026-08-28).
    //  묶음 기준: 상품명 + 옵션중량(조각당) 두 축. 벌크(속성)는 줄을 나누지 않고 같은 줄에서
    //  "110 + 30(벌크) = 140" 처럼 일반·벌크·합계(kg)로 표시한다. 수량(팩) 열은 뺐다. ──
    ws.addRow([]);
    const wTitle = ws.addRow(["상품명·옵션별 총중량 (kg)"]);
    wTitle.font = { bold: true, size: 12 };
    ws.mergeCells(wTitle.number, 1, wTitle.number, N);

    // 품목 속성·중량 3단 조회 — '벌크' 판정 + 마스터 중량 우선 계산. 조회 실패는 문자열 파싱 폴백.
    const weights = await loadProdWeights(supabaseAdmin(), sheetItems.map((it) => it.product_id));
    const table = buildWeightTable(sheetItems, weights);
    const memos = r.weight_memos || {};

    // 총중량 옆 [메모] — 요청서 수정 창에서 넣은 줄별 메모(177)가 찍히고, 비어 있으면 엑셀·인쇄물에 적는다(2026-12-10 대표).
    //  총중량 칸은 한 열, 메모는 남은 두 열을 합친다. "110 + 30(벌크) = 140" 처럼 긴 값은 칸에 맞게 줄여 보인다(shrinkToFit).
    const wHeader = ws.addRow(wide("상품명", "옵션중량", "총중량(kg)", "메모", ""));
    if (P) ws.mergeCells(wHeader.number, 1, wHeader.number, 2);
    ws.mergeCells(wHeader.number, 4 + P, wHeader.number, N);
    wHeader.font = { bold: true };
    wHeader.eachCell({ includeEmpty: true }, (c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F2F2" } }; c.alignment = { horizontal: "center" } });
    for (let col = 1; col <= N; col++) wHeader.getCell(col).border = BOX;

    for (const g of table.rows) {
      const row = ws.addRow(wide(g.base, g.wLabel, g.text, memos[g.key] || "", ""));
      if (P) ws.mergeCells(row.number, 1, row.number, 2);
      ws.mergeCells(row.number, 4 + P, row.number, N);
      row.height = 22; // 수기 메모 여유
      for (let col = 1; col <= N; col++) {
        const c = row.getCell(col);
        c.border = BOX;
        if (col === 3 + P) c.alignment = { horizontal: "center", vertical: "middle", shrinkToFit: true };
        else if (col > 3 + P) c.alignment = { horizontal: "left", vertical: "middle" };
        else c.alignment = { horizontal: col > 1 + P ? "center" : "left", vertical: "middle" };
      }
    }
    const wTotal = ws.addRow(wide("합계", "", table.totalText, "", ""));
    if (P) ws.mergeCells(wTotal.number, 1, wTotal.number, 2);
    ws.mergeCells(wTotal.number, 4 + P, wTotal.number, N);
    wTotal.font = { bold: true };
    for (let col = 1; col <= N; col++) { wTotal.getCell(col).border = BOX; if (col > 1 + P) wTotal.getCell(col).alignment = { horizontal: "center", shrinkToFit: col === 3 + P }; }
    if (table.unknown) {
      const note = ws.addRow([`* 중량을 인식하지 못한 품목 ${table.unknown}건은 총중량 합계에서 빠져 있습니다.`]);
      note.font = { size: 9, color: { argb: "FF888888" } };
      ws.mergeCells(note.number, 1, note.number, N);
    }

    // ── 확인 서명란 ──
    ws.addRow([]);
    ws.addRow([]);
    const sign = ws.addRow(wide("발주자 확인:  ____________________", "", "", "제조사 확인:  ____________________", ""));
    ws.mergeCells(sign.number, 1, sign.number, 3 + P);
    ws.mergeCells(sign.number, 4 + P, sign.number, N);
    sign.height = 24;

    const buf = await wb.xlsx.writeBuffer();
    const label = (r.req_no || r.id.slice(0, 8)).replace(/[^\w-]/g, "");
    return new NextResponse(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="production-request-${label}.xlsx"; filename*=UTF-8''${encodeURIComponent(`생산요청서_${r.req_no || r.request_date}.xlsx`)}`,
      },
    });
  } catch (err) {
    console.error("[production/requests/sheet]", err);
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "요청서 생성 실패") }, { status: 500 });
  }
}
