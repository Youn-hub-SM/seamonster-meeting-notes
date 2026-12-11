"use client";

// 파도소리 재고 화면의 재고장 보기 — 엑셀 재고장과 같은 주간 표(2026-12-11 대표 지시: 쓰던 양식 그대로, 과거 재고장도 여기서 본다).
//  따로 된 화면이 아니다 — 재고 화면(page.tsx)의 보기 탭 가운데 둘이다(대표 12-11: "재고 현황과 지금 재고가 합쳐져 있어야 해. 따로 두지 않을 거야").
//  한 줄 = 로트, 수량 = 박스. 열 순서는 재고장 그대로: 품명 · 적요 · 규격 · 테잎색 · 원산지 · 입고수량 · 창고 · 중량 · 전수량 · 요일별 출고(수량·출고처) · 현재 수량 · 입고일.
//   · mode "live" — 지금 기록(입고·출고·조정)에서 그 주의 표를 만든다. 줄을 누르면 그 품목의 출고 창이 열린다(onPick).
//   · mode "old"  — 올려 둔 엑셀 재고장(2021년~). 구분(구평·외부 창고…)과 주를 고른다. 올리기는 관리자만.
//  reloadKey 가 바뀌면(기록을 저장했을 때) 지금 기록의 표를 다시 읽는다.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { matchKoQuery, hangulInputValue } from "@/app/lib/hangul";
import {
  addDays, dayColumns, mondayOf, outCell, qtyText, sumQty, weekLabel, LEDGER_FAMS, LEDGER_FAM_LABEL,
  type LedgerCell, type LedgerFam, type LedgerFileSheet, type LedgerRow, type LedgerSheetInfo,
} from "@/app/lib/factory-ledger";
import { today } from "./util";

type Company = { name: string; tel: string };
type Live = { week: string; rows: LedgerRow[]; this_week: string; first_week: string; company: Company };
type Old = { sheet: LedgerSheetInfo; rows: LedgerRow[]; raw: LedgerCell[][] | null; company: Company };

const ALL = "전체";
const sheetLabel = (s: LedgerSheetInfo) => (s.week_start ? weekLabel(s.week_start) : s.sheet_name);
const qty = (r: LedgerRow, n: number | null | undefined) => (n == null ? "" : r.unit === "kg" ? `${qtyText(n)}kg` : qtyText(n));

// 파일을 요청 여러 번으로 나눈다 — 요청 하나의 크기 한도를 넘지 않게 줄 수로 끊는다
function batches(sheets: LedgerFileSheet[]): LedgerFileSheet[][] {
  const out: LedgerFileSheet[][] = [];
  let cur: LedgerFileSheet[] = [], n = 0;
  for (const s of sheets) {
    const size = (s.rows?.length ?? 0) + (s.raw?.length ?? 0);
    if (cur.length && (n + size > 2500 || cur.length >= 20)) { out.push(cur); cur = []; n = 0; }
    cur.push(s); n += size;
  }
  if (cur.length) out.push(cur);
  return out;
}
async function readArchive(file: File): Promise<LedgerFileSheet[]> {
  const text = /\.gz$/i.test(file.name)
    ? await new Response(file.stream().pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).text()
    : await file.text();
  const j = JSON.parse(text) as { sheets?: LedgerFileSheet[] };
  if (!Array.isArray(j.sheets) || j.sheets.length === 0) throw new Error("재고장 보관 파일이 아닙니다.");
  return j.sheets;
}

function LedgerTable({ rows, weekStart, onPick }: { rows: LedgerRow[]; weekStart: string | null; onPick?: (productId: string) => void }) {
  const cols = useMemo(() => dayColumns(rows, weekStart), [rows, weekStart]);
  const boxed = useMemo(() => rows.filter((r) => r.unit === "B"), [rows]);
  return (
    <div className="b2b-table-wrap fac-lg-table">
      <table className={`b2b-table ${onPick ? "is-clickable" : ""}`}>
        <thead>
          <tr>
            <th rowSpan={2}>품명</th><th rowSpan={2}>적요</th><th rowSpan={2}>규격</th><th rowSpan={2}>테잎색</th><th rowSpan={2}>원산지</th>
            <th rowSpan={2} className="num">입고수량</th><th rowSpan={2}>창고</th><th rowSpan={2} className="num">중량</th><th rowSpan={2} className="num">전수량</th>
            {cols.map((c) => <th key={c.key} colSpan={2} className="fac-lg-day">{c.label}</th>)}
            <th rowSpan={2} className="num">현재 수량</th><th rowSpan={2}>입고일</th>
          </tr>
          <tr>
            {cols.map((c) => [<th key={`${c.key}q`} className="num fac-lg-day">수량</th>, <th key={`${c.key}t`}>출고처</th>])}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={!r.cur_qty ? "fac-lg-done" : ""} onClick={onPick && r.product_id && (r.cur_qty ?? 0) > 0 ? () => onPick(r.product_id!) : undefined}>
              <td className="fac-lg-name">{r.name}</td>
              <td>{r.note}</td><td>{r.spec}</td><td>{r.tape}</td><td>{r.origin}</td>
              <td className="num fac-num">{qty(r, r.first_qty)}</td>
              <td>{r.wh}</td>
              <td className="num fac-num">{r.box_kg ?? ""}</td>
              <td className="num fac-num">{qty(r, r.open_qty)}</td>
              {cols.map((c) => {
                const o = outCell(r, c.key);
                return [
                  <td key={`${c.key}q`} className="num fac-num fac-lg-day">{o ? qty(r, o.q) : ""}</td>,
                  <td key={`${c.key}t`} className="fac-lg-to">{o?.to || ""}</td>,
                ];
              })}
              <td className="num fac-num fac-lg-cur">{qty(r, r.cur_qty)}</td>
              <td className="sm-nowrap">{r.lot_date || r.date_raw || ""}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5}>합계 {rows.length.toLocaleString("ko-KR")}줄</td>
            <td className="num fac-num">{qtyText(sumQty(boxed, (r) => r.first_qty))}</td>
            <td /><td />
            <td className="num fac-num">{qtyText(sumQty(boxed, (r) => r.open_qty))}</td>
            {cols.map((c) => [
              <td key={`${c.key}q`} className="num fac-num fac-lg-day">{qtyText(sumQty(boxed, (r) => outCell(r, c.key)?.q)) || ""}</td>,
              <td key={`${c.key}t`} />,
            ])}
            <td className="num fac-num fac-lg-cur">{qtyText(sumQty(boxed, (r) => r.cur_qty))}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default function LedgerView({ mode: tab, reloadKey, onPick }: { mode: "live" | "old"; reloadKey: number; onPick: (productId: string) => void }) {
  const [week, setWeek] = useState(() => mondayOf(today()));
  const [live, setLive] = useState<Live | null>(null);
  const [wh, setWh] = useState(ALL);
  const [sheets, setSheets] = useState<LedgerSheetInfo[] | null>(null);
  const [admin, setAdmin] = useState(false);
  const [fam, setFam] = useState<LedgerFam>("구평");
  const [sheetId, setSheetId] = useState("");
  const [old, setOld] = useState<Old | null>(null);
  const [kw, setKw] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [up, setUp] = useState<{ done: number; total: number } | null>(null);
  const seq = useRef(0);

  const get = useCallback(async (url: string, fail: string) => {
    const res = await fetch(url, { cache: "no-store" });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.ok) throw new Error(j.error || fail);
    return j;
  }, []);

  // 지금 기록의 주간 표
  const loadLive = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true); setError("");
    try {
      const j = await get(`/api/factory/ledger?week=${week}`, "재고 현황을 불러오지 못했습니다.");
      if (my !== seq.current) return;
      setLive(j as Live); setAdmin(!!j.admin);
    } catch (e) { if (my === seq.current) setError(e instanceof Error ? e.message : "재고 현황을 불러오지 못했습니다."); }
    if (my === seq.current) setLoading(false);
  }, [get, week, reloadKey]);   // eslint-disable-line react-hooks/exhaustive-deps -- reloadKey 는 다시 읽으라는 신호

  // 옛 재고장 목록
  const loadSheets = useCallback(async () => {
    try {
      const j = await get("/api/factory/ledger?sheets=1", "과거 재고장을 불러오지 못했습니다.");
      setSheets((j.sheets || []) as LedgerSheetInfo[]); setAdmin(!!j.admin);
    } catch (e) { setSheets([]); setError(e instanceof Error ? e.message : "과거 재고장을 불러오지 못했습니다."); }
  }, [get]);

  useEffect(() => { if (tab === "live") loadLive(); }, [tab, loadLive]);
  useEffect(() => { if (tab === "old" && sheets === null) loadSheets(); }, [tab, sheets, loadSheets]);

  const fams = useMemo(() => LEDGER_FAMS.filter((f) => (sheets || []).some((s) => s.fam === f)), [sheets]);
  const famSheets = useMemo(() => (sheets || []).filter((s) => s.fam === fam), [sheets, fam]);
  // 구분을 바꾸거나 목록이 오면 그 구분의 가장 최근 시트를 연다
  useEffect(() => {
    if (tab !== "old" || !sheets) return;
    if (fams.length && !fams.includes(fam)) { setFam(fams[0]); return; }
    if (!famSheets.some((s) => s.id === sheetId)) setSheetId(famSheets[0]?.id || "");
  }, [tab, sheets, fams, fam, famSheets, sheetId]);

  useEffect(() => {
    if (tab !== "old") return;
    if (!sheetId) { setOld(null); return; }
    const my = ++seq.current;
    setLoading(true); setError("");
    get(`/api/factory/ledger?sheet=${sheetId}`, "재고장을 불러오지 못했습니다.")
      .then((j) => { if (my === seq.current) setOld(j as Old); })
      .catch((e) => { if (my === seq.current) setError(e instanceof Error ? e.message : "재고장을 불러오지 못했습니다."); })
      .finally(() => { if (my === seq.current) setLoading(false); });
  }, [tab, sheetId, get]);

  async function upload(file: File) {
    setError(""); setNotice("");
    try {
      setUp({ done: 0, total: 0 });
      const all = await readArchive(file);
      const parts = batches(all);
      let done = 0;
      setUp({ done, total: all.length });
      for (const part of parts) {
        const res = await fetch("/api/factory/ledger/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sheets: part }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.ok) throw new Error(j.error || "올리지 못했습니다.");
        done += part.length;
        setUp({ done, total: all.length });
      }
      setNotice(`재고장 ${all.length.toLocaleString("ko-KR")}장을 올렸습니다.`);
    } catch (e) { setError(e instanceof Error ? e.message : "올리지 못했습니다."); }
    setUp(null);
    setSheets(null);   // 목록 다시 읽기
  }

  const whs = useMemo(() => [...new Set((live?.rows || []).map((r) => r.wh))].sort((a, b) => a.localeCompare(b, "ko")), [live]);
  useEffect(() => { if (wh !== ALL && !whs.includes(wh)) setWh(ALL); }, [whs, wh]);

  const base = tab === "live" ? (live?.rows || []).filter((r) => wh === ALL || r.wh === wh) : old?.rows || [];
  const q = kw.trim();
  const rows = q ? base.filter((r) => matchKoQuery(`${r.name} ${r.note} ${r.spec} ${r.origin} ${r.wh} ${r.outs.map((o) => o.to).join(" ")}`, q)) : base;
  const weekStart = tab === "live" ? week : old?.sheet.week_start ?? null;
  const company = (tab === "live" ? live?.company : old?.company) || { name: "", tel: "" };
  const period = tab === "live" ? weekLabel(week) : old ? sheetLabel(old.sheet) : "";
  const xlsxHref = tab === "live" ? `/api/factory/ledger?week=${week}&format=xlsx` : sheetId ? `/api/factory/ledger?sheet=${sheetId}&format=xlsx` : "";
  const idx = famSheets.findIndex((s) => s.id === sheetId);
  const raw = tab === "old" ? old?.raw : null;

  return (
    <>
      <style>{"@media print { @page { size: A4 landscape; margin: 8mm; } }"}</style>
      {error && <div className="b2b-error">{error}</div>}
      {notice && <div className="sm-success">{notice}</div>}

      <div className="fac-toolbar fac-lg-bar">
        {tab === "live" ? (
          <div className="fac-range">
            <button type="button" className="b2b-btn-secondary" disabled={!live || week <= live.first_week} onClick={() => setWeek(addDays(week, -7))}>이전 주</button>
            <input type="date" className="b2b-input" value={week} max={today()} aria-label="주 고르기"
              onChange={(e) => { if (e.target.value) setWeek(mondayOf(e.target.value)); }} />
            <span className="sm-faint">~ {addDays(week, 6)}</span>
            <button type="button" className="b2b-btn-secondary" disabled={!live || week >= live.this_week} onClick={() => setWeek(addDays(week, 7))}>다음 주</button>
          </div>
        ) : famSheets.length > 0 && (
          <div className="fac-range">
            <button type="button" className="b2b-btn-secondary" disabled={idx < 0 || idx >= famSheets.length - 1} onClick={() => setSheetId(famSheets[idx + 1].id)}>이전 주</button>
            <select className="b2b-input" value={sheetId} aria-label="주 고르기" onChange={(e) => setSheetId(e.target.value)}>
              {famSheets.map((s) => <option key={s.id} value={s.id}>{sheetLabel(s)}</option>)}
            </select>
            <button type="button" className="b2b-btn-secondary" disabled={idx <= 0} onClick={() => setSheetId(famSheets[idx - 1].id)}>다음 주</button>
          </div>
        )}
        <input className="b2b-input fac-search" value={kw} onChange={(e) => setKw(hangulInputValue(e))} placeholder="품명·적요·출고처 검색" />
        <span className="fac-xl-actions is-end">
          {admin && tab === "old" && (
            <label className="b2b-btn-secondary fac-upload">
              {up ? `올리는 중 ${up.done.toLocaleString("ko-KR")} / ${up.total.toLocaleString("ko-KR")}` : "과거 재고장 올리기"}
              <input type="file" accept=".gz,.json" hidden disabled={!!up}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
            </label>
          )}
          {xlsxHref && <a className="b2b-btn-secondary" href={xlsxHref}>엑셀 받기</a>}
          {xlsxHref && <button type="button" className="b2b-btn-secondary" onClick={() => window.print()}>인쇄</button>}
        </span>
      </div>

      {tab === "live" && whs.length > 1 && (
        <div className="sm-tabs fac-lg-sub">
          {[ALL, ...whs].map((w) => <button key={w} type="button" className={`sm-tab ${wh === w ? "is-active" : ""}`} onClick={() => setWh(w)}>{w}</button>)}
        </div>
      )}
      {tab === "old" && fams.length > 1 && (
        <div className="sm-tabs fac-lg-sub">
          {fams.map((f) => <button key={f} type="button" className={`sm-tab ${fam === f ? "is-active" : ""}`} onClick={() => setFam(f)}>{LEDGER_FAM_LABEL[f]}</button>)}
        </div>
      )}

      <div className="fac-lg-printhead">
        <strong>{company.name || "파도소리"} 재고 현황</strong>
        <span>{period}</span>
        {company.tel && <span>TEL {company.tel}</span>}
      </div>

      {tab === "old" && sheets !== null && sheets.length === 0 ? (
        <div className="b2b-empty">올린 재고장이 없습니다.</div>
      ) : loading && rows.length === 0 && !raw ? (
        <div className="b2b-loading">불러오는 중...</div>
      ) : raw ? (
        <div className="b2b-table-wrap fac-lg-table">
          <table className="b2b-table">
            <tbody>
              {raw.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k} className={typeof c === "number" ? "num fac-num" : ""}>{c ?? ""}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      ) : rows.length === 0 ? (
        <div className="b2b-empty">{base.length === 0 ? "이 주에 재고와 기록이 없습니다." : "조건에 맞는 줄이 없습니다."}</div>
      ) : (
        <LedgerTable rows={rows} weekStart={weekStart} onPick={tab === "live" ? onPick : undefined} />
      )}
    </>
  );
}
