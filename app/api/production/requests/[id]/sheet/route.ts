import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { supabaseAdmin, extractErrorMsg } from "@/app/lib/supabase";
import { loadRequests } from "@/app/lib/wholesale-production-db";
import { UNREQUESTED_ITEM_MEMO, byPriority } from "@/app/lib/wholesale-production";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET /api/production/requests/[id]/sheet — 생산 요청 한 건을 제조사 전달용 엑셀(편집·인쇄)로.
//  텍스트 복사([요청서])와 같은 원칙: 내부 정보(요청자·담당·제목·용도)는 뺀다(대표 확정).
//  표(상품명·수량·단위·비고·작업완료) + 하단 품목·중량별 총중량(옆에 빈 메모 칸) + 확인 서명란. A4 세로 인쇄 맞춤.
//  제조사 요청서에 우선순위(172)가 하나라도 있으면 표 맨 앞에 [우선순위] 열이 붙고 품목이 그 순서로 나온다(2026-11-19 대표).
//  순번이 없는 요청서·다른 용도는 종전 5열 그대로다.
type Ctx = { params: Promise<{ id: string }> };

// 소포장 단위 판정 — 총중량 표를 '단위중량 × 팩 수'로 집계하기 위한 분해(대표 확정, 2026-08-25).
//  같은 소포장이면 낱개 상품과 묶음 상품을 한 줄로 합쳐야 제조사가 몇 팩을 만들지 바로 안다.
//   예) 삼치순살 100g ×900 + 삼치순살 1kg(100g*10) ×150 → 100g 팩 2400개 = 240kg (한 줄)
//  규칙(우선순위) — 표기된 값만 쓰고 없는 값은 지어내지 않는다:
//   1. 옵션중량이 있는 경우 = 곱셈형 "100g*10"·"500g×2" → 옵션중량 100g × 팩 10개.
//      이름에 총량(1kg)이 함께 있어도 곱셈형(소포장)이 이긴다.
//   2. 속성이 '벌크'면 규격/이름의 "5x2"(단위 없는 곱셈)를 kg 로 읽어 5kg 팩 2개.
//   3. 옵션중량이 없는 경우 = 단일 토큰("200g"·"1.5kg") → 그 포장중량 × 요청수량(팩 1개).
//   4. 아무 표기도 없으면 계산하지 않는다(합계에서 빼고 각주로 알린다) — 추정값은 넣지 않는다.
type UnitSpec = { grams: number | null; packs: number; label: string };
function parseUnit(isBulk: boolean, ...sources: (string | null | undefined)[]): UnitSpec {
  // 1) 단위 명시 곱셈형 — 묶음 상품의 실제 소포장. "1kg(100g*10)"에서 100g×10 을 집는다.
  for (const src of sources) {
    if (!src) continue;
    const m = src.match(/(\d+(?:\.\d+)?)\s*(kg|g)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    if (m) {
      const v = parseFloat(m[1]) * (m[2].toLowerCase() === "kg" ? 1000 : 1);
      const n = parseFloat(m[3]);
      if (v > 0 && n > 0) return { grams: v, packs: n, label: unitLabel(v) };
    }
  }
  // 2) 벌크 — 단위 없는 곱셈("5x2")은 kg 관례
  if (isBulk) {
    for (const src of sources) {
      if (!src) continue;
      const b = src.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
      if (b) {
        const kg = parseFloat(b[1]);
        const n = parseFloat(b[2]);
        if (kg > 0 && n > 0) return { grams: kg * 1000, packs: n, label: unitLabel(kg * 1000) };
      }
    }
    // 벌크인데 포장 표기가 없으면 아래 단일 토큰 규칙으로 내려간다(그것도 없으면 계산 불가).
  }
  // 3) 단일 중량 토큰 — 옵션중량이 없는 상품의 포장중량
  for (const src of sources) {
    if (!src) continue;
    const ms = [...src.matchAll(/(\d+(?:\.\d+)?)\s*(kg|g)(?!\s*[x×*])/gi)];
    if (ms.length) {
      const m = ms[ms.length - 1];
      const v = parseFloat(m[1]) * (m[2].toLowerCase() === "kg" ? 1000 : 1);
      if (v > 0) return { grams: v, packs: 1, label: unitLabel(v) };
    }
  }
  return { grams: null, packs: 1, label: "-" };
}
const unitLabel = (g: number) => (g >= 1000 ? `${+(g / 1000).toFixed(2)}kg` : `${+g.toFixed(0)}g`);
// 상품마스터 중량 3단(098)이 있으면 그 값을 우선 사용(대표 확정, 2026-08-28):
//  옵션중량=조각 1개(표 '옵션중량' 칸 표시용), 포장중량=소포장 1개(집계 단위), SKU중량=판매 단위 1개.
//  집계 단위 = 포장중량(없으면 조각 1개=소포장 1개로 보고 옵션중량), 팩 수 = SKU중량÷집계 단위
//  (SKU중량 없으면 문자열의 곱셈형, 그것도 없으면 1). 마스터에 아무 값도 없으면 문자열 파싱(parseUnit) 폴백.
type ProdWeights = { ow: number | null; pw: number | null; sw: number | null };
function resolveUnit(p: ProdWeights | undefined, isBulk: boolean, ...sources: (string | null | undefined)[]): UnitSpec {
  const unit = p?.pw || p?.ow || null;
  if (unit) {
    const packs = p?.sw ? Math.max(1, Math.round(p.sw / unit)) : parseUnit(isBulk, ...sources).packs;
    return { grams: unit, packs, label: unitLabel(p?.ow || unit) };
  }
  return parseUnit(isBulk, ...sources);
}
// 중량·곱셈 토큰을 걷어낸 상품명 — 총중량 표의 '상품명' 축. "참돔순살(100g)"→"참돔순살", "대구순살 5x2"→"대구순살"
function baseName(name: string): string {
  const s = name
    .replace(/\(\s*\d+(?:\.\d+)?\s*(?:kg|g)?\s*[x×*]\s*\d+(?:\.\d+)?\s*\)/gi, "")
    .replace(/\d+(?:\.\d+)?\s*(?:kg|g)?\s*[x×*]\s*\d+(?:\.\d+)?/gi, "")
    .replace(/\(\s*\d+(?:\.\d+)?\s*(?:kg|g)\s*\)/gi, "")
    .replace(/\d+(?:\.\d+)?\s*(?:kg|g)/gi, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ").trim();
  return s || name;
}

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
    const ids = [...new Set(sheetItems.map((it) => it.product_id).filter(Boolean))];
    const numOrNull = (v: unknown) => (v == null || !(Number(v) > 0) ? null : Number(v));
    const prodMap = new Map<string, ProdWeights & { attrs: string }>();
    if (ids.length) {
      const sb = supabaseAdmin();
      try {
        const { data, error } = await sb.from("products").select("id, attrs, option_weight_g, pack_weight_g, sku_weight_g").in("id", ids);
        if (error) throw error;
        type Row = { id: string; attrs: string | null; option_weight_g: number | null; pack_weight_g: number | null; sku_weight_g: number | null };
        for (const p of (data || []) as Row[]) prodMap.set(String(p.id), { attrs: String(p.attrs || ""), ow: numOrNull(p.option_weight_g), pw: numOrNull(p.pack_weight_g), sw: numOrNull(p.sku_weight_g) });
      } catch {
        // 098 미적용 환경 — 속성만 조회(중량은 문자열 파싱)
        try {
          const { data } = await sb.from("products").select("id, attrs").in("id", ids);
          for (const p of (data || []) as { id: string; attrs: string | null }[]) prodMap.set(String(p.id), { attrs: String(p.attrs || ""), ow: null, pw: null, sw: null });
        } catch { /* attrs 미적용 환경 등 — 비벌크·문자열 파싱 취급 */ }
      }
    }

    const groups = new Map<string, { base: string; sortG: number; wLabel: string; normalKg: number; bulkKg: number }>();
    let unknown = 0;
    for (const it of sheetItems) {
      const pinfo = prodMap.get(String(it.product_id));
      const isBulk = (pinfo?.attrs || "").includes("벌크");
      const { grams, packs, label: wLabel } = resolveUnit(pinfo, isBulk, it.spec, it.name);
      if (grams == null) { unknown++; continue; } // 중량 미인식 — 각주로 알린다
      // 상품명 축 — 벌크도 같은 줄에 합치므로 이름의 '벌크' 표기는 걷어낸다
      const base = baseName(it.name).replace(/\(?\s*벌크\s*\)?/g, "").replace(/\s{2,}/g, " ").trim() || baseName(it.name);
      const key = `${base}|${wLabel}`;
      const g = groups.get(key) || { base, sortG: pinfo?.ow || grams, wLabel, normalKg: 0, bulkKg: 0 };
      const kg = (grams * (Number(it.requested_qty) || 0) * packs) / 1000;
      if (isBulk) g.bulkKg += kg; else g.normalKg += kg;
      groups.set(key, g);
    }
    // 총중량 칸: "110 + 30(벌크) = 140" — 한쪽만 있으면 그 값만
    const fmtKg = (kg: number) => String(+kg.toFixed(1));
    const cellText = (normal: number, bulk: number) => {
      const parts: string[] = [];
      if (normal > 0) parts.push(fmtKg(normal));
      if (bulk > 0) parts.push(`${fmtKg(bulk)}(벌크)`);
      if (!parts.length) return "-";
      return parts.length === 2 ? `${parts.join(" + ")} = ${fmtKg(normal + bulk)}` : parts[0];
    };
    // 총중량 옆 [메모] — 빈 칸으로 내보내 엑셀·인쇄물에 적는다(2026-12-10 대표). 총중량 칸은 한 열, 메모는 남은 두 열을 합친다.
    //  "110 + 30(벌크) = 140" 처럼 긴 값은 칸에 맞게 줄여 보인다(shrinkToFit).
    const wHeader = ws.addRow(wide("상품명", "옵션중량", "총중량(kg)", "메모", ""));
    if (P) ws.mergeCells(wHeader.number, 1, wHeader.number, 2);
    ws.mergeCells(wHeader.number, 4 + P, wHeader.number, N);
    wHeader.font = { bold: true };
    wHeader.eachCell({ includeEmpty: true }, (c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F2F2" } }; c.alignment = { horizontal: "center" } });
    for (let col = 1; col <= N; col++) wHeader.getCell(col).border = BOX;

    let sumNormal = 0, sumBulk = 0;
    // 상품명 가나다순, 같은 상품명 안에서는 조각 중량 오름차순
    const sorted = [...groups.values()].sort((a, b) =>
      a.base.localeCompare(b.base, "ko") || a.sortG - b.sortG);
    for (const g of sorted) {
      sumNormal += g.normalKg; sumBulk += g.bulkKg;
      const row = ws.addRow(wide(g.base, g.wLabel, cellText(g.normalKg, g.bulkKg), "", ""));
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
    const wTotal = ws.addRow(wide("합계", "", cellText(sumNormal, sumBulk), "", ""));
    if (P) ws.mergeCells(wTotal.number, 1, wTotal.number, 2);
    ws.mergeCells(wTotal.number, 4 + P, wTotal.number, N);
    wTotal.font = { bold: true };
    for (let col = 1; col <= N; col++) { wTotal.getCell(col).border = BOX; if (col > 1 + P) wTotal.getCell(col).alignment = { horizontal: "center", shrinkToFit: col === 3 + P }; }
    if (unknown) {
      const note = ws.addRow([`* 중량을 인식하지 못한 품목 ${unknown}건은 총중량 합계에서 빠져 있습니다.`]);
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
