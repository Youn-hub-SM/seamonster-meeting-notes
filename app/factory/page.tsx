"use client";

// 파도소리 재고 목록 — 씨몬스터 재고 목록 '전체' 탭과 같은 틀(2026-10-20 대표 지시). 수량 기준 = kg(007, 원물 관리).
//  요약 카드(품목 수·현재 재고·재고 자산·기간 총출고) → 기간 탭·검색 → 표. 계산식 안내줄은 뺐다(대표: 불필요한 요소 최소화).
//  표: 품목(누르면 히스토리) | 현재고(kg) | 하루 출고(kg) | 예상소진 | 총입고 | 총출고 | 재고자산 | 기록.
//  씨몬스터에만 있는 것(입고 예정·권장생산·생산 요청·AI 조언·프로모션)은 파도소리에 해당이 없어 뺐다.
//  재고 부족 판정은 대표가 추후 정한다(그때 카드·'부족만 보기'·경고색을 붙인다).
//  파도소리 고유: 행을 누르면 로트(제조일자 × 박스 중량)가 펼쳐지고, 현재고 아래 박스 중량별 박스 수(kg ÷ 중량)가 보인다.
//  PC = 표, 모바일(≤900px) = 목록 + 하단 입고·출고·조정 버튼.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { matchKoQuery, hangulInputValue } from "@/app/lib/hangul";
import { useEscClose } from "@/app/lib/use-esc";
import { DEFAULT_FACTORY_FIELDS, DEFAULT_STORAGE, HIST_COLOR, KIND_LABEL, LOT_TAGS, boxBreakdown, boxGroups, boxQty, boxStr, boxSummary, boxesOf, kgStr, kgNum, lotKeyOf, lotLabel, lotLive, productLabel, signedKg, type FactoryFields, type FormType, type StockLot, type StockRow, type TxnKind, type TxnType } from "@/app/lib/factory";
import TxnForm from "./TxnForm";
import type { StockImportPreview } from "@/app/lib/factory-stock-xlsx";
import { today, daysAgo } from "./util";
import { useKbd } from "./hotkeys";

const PERIODS = [["일일", 1], ["7일", 7], ["14일", 14], ["30일", 30], ["지정", 0]] as const;
type PMode = (typeof PERIODS)[number][0];

type SortKey = "name" | "kg" | "daily_out_kg" | "depletion_days" | "period_in_kg" | "period_out_kg" | "value";
const won = (n: number | null) => (n == null ? "-" : `${n.toLocaleString("ko-KR")}원`);
const num = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
// 남은 재고가 있는 로트에 붙은 태그(고유, LOT_TAGS 순)
const liveTags = (r: StockRow) => LOT_TAGS.filter((t) => r.lots.some((l) => lotLive(l) && l.tags?.includes(t)));
const hasStock = (r: StockRow) => r.kg !== 0 || (r.nokg_boxes ?? 0) !== 0;

export default function FactoryStockPage() {
  const [rows, setRows] = useState<StockRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [doc, setDoc] = useState<{ batch_id: string; doc_no: string } | null>(null); // 방금 저장한 매출 출고의 출고증
  const [kw, setKw] = useState("");
  const kbd = useKbd();
  const [showEmpty, setShowEmpty] = useState(false);
  const [tagF, setTagF] = useState("");   // 태그로 걸러 보기(017) — 그 태그가 붙은 로트만 센다
  const [pmode, setPmode] = useState<PMode>("30일");
  const [cfrom, setCfrom] = useState(daysAgo(6));
  const [cto, setCto] = useState(today());
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "depletion_days", dir: "asc" });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<{ type: FormType; productId?: string } | null>(null);
  const [priceFor, setPriceFor] = useState<StockRow | null>(null);
  const [historyFor, setHistoryFor] = useState<StockRow | null>(null);
  const [weighFor, setWeighFor] = useState<{ row: StockRow; lot: StockLot } | null>(null);   // 중량 없는 로트에 박스 중량 넣기(018)
  // 선택 칸 설정 + 이전에 적은 값(드롭다운) — 입출고 창이 쓰고, 로트 줄 표시도 이 설정을 따른다
  const [fields, setFields] = useState<FactoryFields>(DEFAULT_FACTORY_FIELDS);
  const [suggest, setSuggest] = useState<{ partners: string[]; tape_colors: string[]; lot_notes?: string[] }>({ partners: [], tape_colors: [] });
  // 구분·보관처·단가·이동(factory/011) — DB 가 준비됐을 때만 켠다. 보관처가 둘 이상이면 [이동]이 보인다
  const [kinds, setKinds] = useState(false);
  const [storages, setStorages] = useState<string[]>([DEFAULT_STORAGE]);
  const [admin, setAdmin] = useState(false);
  const canMove = kinds && storages.length > 1;
  const loadFields = useCallback(async () => {
    try {
      const j = await (await fetch("/api/factory/fields", { cache: "no-store" })).json();
      if (j.ok) {
        setFields(j.fields); setSuggest({ partners: j.partners || [], tape_colors: j.tape_colors || [], lot_notes: j.lot_notes || [] });
        setKinds(!!j.kinds); setAdmin(!!j.admin);
        if (Array.isArray(j.storages) && j.storages.length) setStorages(j.storages);
      }
    } catch { /* 설정을 못 읽으면 기본값(둘 다 보임) */ }
  }, []);
  useEffect(() => { loadFields(); }, [loadFields]);

  const range = useMemo(() => {
    if (pmode === "지정") return { from: cfrom, to: cto };
    const days = PERIODS.find((p) => p[0] === pmode)?.[1] || 30;
    return { from: daysAgo(days - 1), to: today() };
  }, [pmode, cfrom, cto]);

  // 마지막 요청의 응답만 반영 — 기간을 빠르게 바꾸면 늦게 온 이전 응답이 표를 덮어쓴다(씨몬스터 재고 목록과 같은 처리)
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true); setError("");
    try {
      const sp = new URLSearchParams({ from: range.from, to: range.to });
      const j = await (await fetch(`/api/factory/stock?${sp}`, { cache: "no-store" })).json();
      if (seq !== loadSeq.current) return;
      if (!j.ok) throw new Error(j.error || "재고를 불러오지 못했습니다. 새로고침하세요.");
      setRows(j.rows || []);
    } catch (e) { if (seq === loadSeq.current) setError(e instanceof Error ? e.message : "재고를 불러오지 못했습니다. 새로고침하세요."); }
    if (seq === loadSeq.current) setLoading(false);
  }, [range.from, range.to]);
  useEffect(() => { load(); }, [load]);

  // 태그로 걸러 보면 그 태그가 붙은 로트만 남기고 수량·기간 합·예상소진을 그 로트 기준으로 다시 센다(엑셀 재고장의 급식·씨몬·수출 시트 자리)
  const view = useMemo(() => {
    if (!tagF) return rows;
    const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86400e3) + 1;
    const out: StockRow[] = [];
    for (const r of rows) {
      const lots = r.lots.filter((l) => l.tags?.includes(tagF));
      if (!lots.length) continue;
      const sum = (f: (l: StockLot) => number) => kgNum(lots.reduce((s, l) => s + f(l), 0));
      const kg = sum((l) => l.kg);
      const nokg = lots.reduce((s, l) => s + (l.nokg_boxes ?? 0), 0);
      const pt = r.period_tags?.[tagF] || { in_kg: 0, out_kg: 0 };
      const daily = kgNum(pt.out_kg / days);
      out.push({
        ...r, lots, kg, nokg_boxes: nokg || undefined, in_kg: sum((l) => l.in_kg), out_kg: sum((l) => l.out_kg), adj_kg: sum((l) => l.adj_kg),
        period_in_kg: pt.in_kg, period_out_kg: pt.out_kg, daily_out_kg: daily,
        depletion_days: daily > 0 ? Math.max(0, Math.floor(kg / daily)) : null,
        value: r.cost == null ? null : Math.round(Math.max(0, kg) * r.cost),
      });
    }
    return out;
  }, [rows, tagF, range.from, range.to]);
  const fullRow = (r: StockRow) => rows.find((x) => x.id === r.id) || r;   // 창(히스토리·가격)에는 걸러 보기 전의 품목 전체를 넘긴다

  // 재고 없는 품목은 기본으로 숨기되, 기간 안에 움직임이 있었으면 보인다(이번 기간에 다 나간 품목)
  const scoped = useMemo(
    () => view.filter((r) => showEmpty || hasStock(r) || r.period_in_kg > 0 || r.period_out_kg > 0),
    [view, showEmpty],
  );

  const totals = useMemo(() => ({
    items: scoped.length,
    kg: kgNum(scoped.reduce((s, r) => s + r.kg, 0)),
    value: scoped.reduce((s, r) => s + (r.value ?? 0), 0),
    noCost: scoped.filter((r) => r.value == null && r.kg > 0).length,
    // 박스 수 합 — 중량이 다른 박스를 더한 값이라 참고용. kg 만 적은 로트는 셀 수 없어 빼고, 중량 없이 박스 수만 있는 로트(018)는 그 박스 수를 더한다
    boxes: Math.round(scoped.reduce((s, r) => s + r.lots.reduce((t, l) => t + (boxesOf(l.kg, l.box_kg) ?? 0) + (l.nokg_boxes ?? 0), 0), 0) * 100) / 100,
    outKg: kgNum(scoped.reduce((s, r) => s + r.period_out_kg, 0)),
  }), [scoped]);

  const shown = useMemo(() => {
    const q = kw.trim();
    const f = scoped.filter((r) => !q || matchKoQuery(`${r.name} ${r.spec || ""} ${r.sku} ${r.origin || ""} ${r.note || ""}`, q));
    const mul = sort.dir === "asc" ? 1 : -1;
    const val = (r: StockRow): number | string =>
      sort.key === "name" ? r.name
        : sort.key === "depletion_days" ? (r.depletion_days ?? Number.POSITIVE_INFINITY)
        : sort.key === "value" ? (r.value ?? -1)
        : r[sort.key];
    return [...f].sort((a, b) => {
      const x = val(a), y = val(b);
      if (typeof x === "string" || typeof y === "string") return String(x).localeCompare(String(y), "ko") * mul;
      if (x === y) return a.name.localeCompare(b.name, "ko");
      if (x === Number.POSITIVE_INFINITY) return 1;   // 예상소진 계산 불가는 방향과 관계없이 맨 뒤
      if (y === Number.POSITIVE_INFINITY) return -1;
      return (x - y) * mul;
    });
  }, [scoped, kw, sort]);

  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" || key === "depletion_days" ? "asc" : "desc" }));
  // 재고 엑셀 수정(관리자·PC) — 파일을 고르면 미리보기, [반영]을 누르면 같은 파일을 다시 보내 조정 기록으로 남긴다
  const [xl, setXl] = useState<{ file: File; preview: StockImportPreview } | null>(null);
  const [xlBusy, setXlBusy] = useState<"" | "read" | "apply">("");
  async function sendExcel(file: File, apply: boolean) {
    setXlBusy(apply ? "apply" : "read"); setError(""); setNotice(""); setDoc(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (apply) fd.append("apply", "1");
      const res = await fetch("/api/factory/stock/excel", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "엑셀을 처리하지 못했습니다.");
      if (apply) { setXl(null); setNotice("재고 " + Number(j.count).toLocaleString("ko-KR") + "줄을 맞췄습니다."); }
      else setXl({ file, preview: j as StockImportPreview });
    } catch (e) { setXl(null); setError(e instanceof Error ? e.message : "엑셀을 처리하지 못했습니다."); }
    setXlBusy("");
    if (apply) load();
  }

  const openForm = (type: FormType, productId?: string) => { setNotice(""); setDoc(null); setForm({ type, productId }); };

  // 로트 태그 바꾸기 — 이미 있는 로트에 꼬리표를 붙이거나 뗀다(수량은 그대로)
  const [tagBusy, setTagBusy] = useState("");
  async function setLotTag(r: StockRow, l: StockLot, tag: string) {
    const key = `${r.id}|${lotKeyOf(l)}`;
    setTagBusy(key); setError(""); setNotice(""); setDoc(null);
    try {
      const res = await fetch("/api/factory/lots/tag", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_id: r.id, mfg_date: l.mfg_date, box_kg: l.box_kg, storage: l.storage, tag }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "태그 저장 실패");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "태그 저장 실패"); }
    setTagBusy("");
  }

  const Th = ({ k, label, numeric }: { k: SortKey; label: string; numeric?: boolean }) => (
    <th className={`fac-th-sort ${numeric ? "num" : ""}`} onClick={() => toggleSort(k)} title="눌러서 정렬">
      {label}
      <span className={`fac-sort-mark ${sort.key === k ? "is-on" : ""}`}>{sort.key === k ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}</span>
    </th>
  );

  // 로트·가격·버튼 — PC 펼침 행과 모바일 펼침이 같이 쓴다
  const detail = (r: StockRow) => (
    <div className="fac-detail">
      <div className="fac-sub">
        최신 입고 {r.last_in_date || "-"} · 최고령 입고 {r.oldest_in_date || "-"} · 누적 입고 {kgStr(r.in_kg)} · 누적 출고 {kgStr(r.out_kg)}
      </div>
      {/* 중량별 박스 — 표·목록에는 요약만 보이므로 펼침에서 전부 */}
      {boxGroups(r.lots).length > 0 && (
        <div className="fac-box-chips">
          {boxGroups(r.lots).map((g) => (
            <span key={g.box_kg ?? "none"} className="fac-chip is-on">{g.box_kg && g.boxes != null ? `${kgStr(g.box_kg)} × ${boxQty(g.boxes)}` : `중량 미상 ${kgStr(g.kg)}`}</span>
          ))}
        </div>
      )}
      {r.lots.length === 0 ? <div className="fac-sub">기록이 없습니다.</div> : (
        <div className="fac-lots">
          {r.lots.filter((l) => lotLive(l) || open.has(`${r.id}:all`)).map((l) => (
            <div key={lotKeyOf(l)} className={`fac-lot ${lotLive(l) ? "" : "is-zero"}`}>
              <span className="fac-lot-name">
                {lotLabel(l)}
                {fields.tag && (
                  <select className={`fac-lot-tag ${l.tags?.length ? "is-on" : ""}`} value={l.tags?.[0] || ""} aria-label="태그" title={l.tags && l.tags.length > 1 ? l.tags.join("/") : undefined}
                    disabled={tagBusy === `${r.id}|${lotKeyOf(l)}`} onChange={(e) => setLotTag(r, l, e.target.value)}>
                    <option value="">태그</option>
                    {LOT_TAGS.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                )}
              </span>
              <span className="fac-sub">
                {[l.in_date ? `입고 ${l.in_date}` : "", l.adj_kg ? `조정 ${signedKg(l.adj_kg)}` : "",
                  fields.tape_color && l.tape_colors.length ? `테잎 ${l.tape_colors.join("/")}` : "",
                  fields.lot_note && l.notes?.length ? l.notes.join("/") : "",
                  fields.partner && l.partners.length ? l.partners.join("/") : ""].filter(Boolean).join(" · ")}
              </span>
              {/* 중량을 모르는 박스(018) — 박스 수만 보이고, [중량 넣기]로 박스 중량을 넣으면 kg 로 바뀐다 */}
              <span className="fac-lot-qty">
                {l.nokg_boxes ? <button type="button" className="b2b-link-btn fac-lot-weigh" onClick={() => setWeighFor({ row: fullRow(r), lot: l })}>중량 넣기</button> : null}
                {(l.kg !== 0 || !l.nokg_boxes) && <>{kgStr(l.kg)}{boxesOf(l.kg, l.box_kg) != null && <small>{boxQty(boxesOf(l.kg, l.box_kg)!)}</small>}</>}
                {l.nokg_boxes ? (l.kg !== 0 ? <small>{boxStr(l.nokg_boxes)}</small> : boxStr(l.nokg_boxes)) : null}
              </span>
            </div>
          ))}
          {r.lots.some((l) => !lotLive(l)) && (
            <button type="button" className="b2b-link-btn fac-lot-more" onClick={() => toggle(`${r.id}:all`)}>
              {open.has(`${r.id}:all`) ? "소진 로트 접기" : `소진 로트 ${r.lots.filter((l) => !lotLive(l)).length}개 보기`}
            </button>
          )}
        </div>
      )}
      <div className="fac-detail-foot">
        <span className="fac-sub">
          원가 {r.cost == null ? "-" : `${won(r.cost)}/kg`} · 판매가 {won(r.price)}{r.note ? ` · ${r.note}` : ""}
        </span>
        <div className="fac-detail-btns">
          <button type="button" className="b2b-btn-secondary" onClick={() => openForm("입고", r.id)}>입고</button>
          <button type="button" className="b2b-btn-secondary" onClick={() => openForm("출고", r.id)} disabled={r.kg <= 0}>출고</button>
          <button type="button" className="b2b-btn-secondary" onClick={() => openForm("조정", r.id)}>조정</button>
          {canMove && <button type="button" className="b2b-btn-secondary" onClick={() => openForm("이동", r.id)} disabled={r.kg <= 0}>이동</button>}
          <button type="button" className="b2b-btn-secondary" onClick={() => setPriceFor(fullRow(r))}>가격 수정</button>
          <button type="button" className="b2b-btn-secondary" onClick={() => setHistoryFor(fullRow(r))}>히스토리</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="b2b-container fac-stock">
      <header className="b2b-page-head">
        <div><h1 className="b2b-page-title">재고 목록</h1></div>
        <div className="b2b-page-actions fac-head-actions">
          <button className="b2b-btn-primary" onClick={() => openForm("입고")}>입고</button>
          <button className="b2b-btn-secondary" onClick={() => openForm("출고")}>출고</button>
          <button className="b2b-btn-secondary" onClick={() => openForm("조정")}>조정</button>
          {canMove && <button className="b2b-btn-secondary" onClick={() => openForm("이동")}>이동</button>}
        </div>
      </header>

      {error && <div className="b2b-error">{error}</div>}
      {notice && (
        <div className="sm-success">
          {notice}
          {doc && <> <a className="sm-link" href={`/factory/outdoc?batch=${doc.batch_id}`} target="_blank" rel="noreferrer">출고증 {doc.doc_no}</a></>}
        </div>
      )}

      {/* 요약 카드 — 표에 보이는 범위(재고 없는 품목 포함 여부)와 같은 범위로 센다. 검색은 무시 */}
      <div className="b2b-dash-grid fac-cards">
        <div className="b2b-stat-card"><div className="b2b-stat-card-label">품목 수</div><div className="b2b-stat-card-value">{totals.items.toLocaleString()}</div></div>
        <div className="b2b-stat-card">
          <div className="b2b-stat-card-label">현재 재고</div>
          <div className="b2b-stat-card-value">{kgStr(totals.kg)}</div>
          {totals.boxes > 0 && <div className="b2b-stat-card-hint">{boxQty(totals.boxes)}</div>}
        </div>
        <div className="b2b-stat-card">
          <div className="b2b-stat-card-label">재고 자산(원가)</div>
          <div className="b2b-stat-card-value b2b-money">{won(totals.value)}</div>
          {totals.noCost > 0 && <div className="b2b-stat-card-hint">원가 미입력 {totals.noCost}종 제외</div>}
        </div>
        <div className="b2b-stat-card">
          <div className="b2b-stat-card-label">기간 총출고</div>
          <div className="b2b-stat-card-value">{kgStr(totals.outKg)}</div>
        </div>
      </div>

      <div className="fac-toolbar">
        <div className="sm-tabs" style={{ margin: 0 }}>
          {PERIODS.map(([k]) => (
            <button key={k} className={`sm-tab ${pmode === k ? "is-active" : ""}`} onClick={() => setPmode(k)}>{k === "지정" ? "날짜 지정" : k}</button>
          ))}
        </div>
        {pmode === "지정" && (
          <span className="fac-range">
            <input type="date" className="b2b-input" value={cfrom} max={cto} onChange={(e) => setCfrom(e.target.value)} />
            <span className="fac-sub">~</span>
            <input type="date" className="b2b-input" value={cto} min={cfrom} max={today()} onChange={(e) => setCto(e.target.value)} />
          </span>
        )}
        <label className="fac-check">
          <input type="checkbox" className="b2b-checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} />
          재고 없는 품목 포함
        </label>
        {fields.tag && (
          <select className="b2b-input fac-tag-filter" value={tagF} onChange={(e) => setTagF(e.target.value)} aria-label="태그로 걸러 보기">
            <option value="">태그 전체</option>
            {LOT_TAGS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        <input className="b2b-input fac-search" data-hotkey="find" value={kw} onChange={(e) => setKw(hangulInputValue(e))} placeholder={"품목 검색" + (kbd ? "   Ctrl+F" : "")} aria-label="품목·원산지 검색(초성 가능)" />
        {admin && (
          <span className="fac-xl-actions is-end">
            <a className="b2b-btn-secondary" href="/api/factory/stock/excel">재고 엑셀 받기</a>
            <label className="b2b-btn-secondary fac-upload">
              {xlBusy === "read" ? "읽는 중..." : "재고 엑셀 올리기"}
              <input type="file" accept=".xlsx" hidden disabled={!!xlBusy}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) sendExcel(f, false); e.target.value = ""; }} />
            </label>
          </span>
        )}
      </div>

      {loading && rows.length === 0 ? <div className="b2b-loading">불러오는 중...</div> : shown.length === 0 ? (
        <div className="b2b-empty">{rows.length === 0 ? "등록된 품목이 없습니다." : "조건에 맞는 품목이 없습니다."}</div>
      ) : (
        <>
          {/* PC 표 */}
          <div className="b2b-table-wrap fac-stock-table">
            <table className="b2b-table is-clickable">
              <thead><tr>
                <Th k="name" label="품목" />
                <Th k="kg" label="현재고(kg)" numeric />
                <Th k="daily_out_kg" label="하루 출고(kg)" numeric />
                <Th k="depletion_days" label="예상소진" numeric />
                <Th k="period_in_kg" label="총입고(kg)" numeric />
                <Th k="period_out_kg" label="총출고(kg)" numeric />
                <Th k="value" label="재고자산" numeric />
                <th></th>
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <StockTableRow key={r.id} r={r} opened={open.has(r.id)} onToggle={() => toggle(r.id)} detail={detail}
                    tags={fields.tag ? liveTags(r) : []}
                    onHistory={() => setHistoryFor(fullRow(r))} onRecord={() => openForm(r.kg > 0 ? "출고" : "입고", r.id)} />
                ))}
              </tbody>
            </table>
          </div>

          {/* 모바일 목록 */}
          <div className="fac-list">
            {shown.map((r) => (
              <div key={r.id} className={`fac-item ${open.has(r.id) ? "is-open" : ""}`}>
                <div className="fac-item-row" onClick={() => toggle(r.id)}>
                  <div className="fac-item-main">
                    <div className="fac-item-name">{r.name}{r.spec && <span className="fac-spec"> {r.spec}</span>}{fields.tag && liveTags(r).map((t) => <span key={t} className="b2b-status-pill fac-tag">{t}</span>)}</div>
                    {r.origin && <div className="fac-item-sub">{r.origin}</div>}
                    {r.kg !== 0 && <div className="fac-item-weights" title={boxBreakdown(r.lots)}>{boxSummary(r.lots)}</div>}
                    {r.nokg_boxes ? <div className="fac-item-weights">중량 없음 {boxStr(r.nokg_boxes)}</div> : null}
                  </div>
                  {/* 현재고 바로 아래 예상소진일 — 펼치지 않아도 보인다(2026-12-09 대표: "그게 제일 시급") */}
                  <div className={`fac-item-qty ${r.kg === 0 ? "is-zero" : ""}`}>
                    <div>{num(r.kg)}<small>kg</small></div>
                    {r.depletion_days != null && <div className="fac-item-dep">예상소진 <b>{r.depletion_days}일</b></div>}
                  </div>
                </div>
                {open.has(r.id) && (
                  <div className="fac-item-more">
                    <div className="fac-item-facts">
                      <span>하루 출고 <b>{r.daily_out_kg ? kgStr(r.daily_out_kg) : "-"}</b></span>
                      <span>기간 입고 <b>{kgStr(r.period_in_kg)}</b></span>
                      <span>기간 출고 <b>{kgStr(r.period_out_kg)}</b></span>
                      <span>재고자산 <b>{won(r.value)}</b></span>
                    </div>
                    {detail(r)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {form && (
        <TxnForm rows={rows} initialType={form.type} initialProductId={form.productId}
          fields={fields} suggest={suggest} onFields={setFields}
          kinds={kinds} storages={storages} admin={admin} onStorages={setStorages}
          onClose={() => setForm(null)}
          onSaved={(msg, d) => { setForm(null); setNotice(msg); setDoc(d || null); load(); loadFields(); }} />
      )}
      {priceFor && (
        <PriceModal product={priceFor} onClose={() => setPriceFor(null)}
          onSaved={() => { setPriceFor(null); setNotice("가격을 바꿨습니다."); load(); }} />
      )}
      {historyFor && <HistoryModal product={historyFor} onClose={() => setHistoryFor(null)} />}
      {weighFor && (
        <WeightModal row={weighFor.row} lot={weighFor.lot} onClose={() => setWeighFor(null)}
          onSaved={(n) => { setWeighFor(null); setNotice(`기록 ${n.toLocaleString("ko-KR")}줄에 중량을 넣었습니다.`); setDoc(null); load(); }} />
      )}
      {xl && <StockExcelModal preview={xl.preview} fileName={xl.file.name} applying={xlBusy === "apply"} onApply={() => sendExcel(xl.file, true)} onClose={() => setXl(null)} />}
    </div>
  );
}

// 재고 엑셀 올리기 — 반영 전 확인(바뀌는 로트의 이전 → 실사). 오류가 한 줄이라도 있으면 [반영]이 없다.
function StockExcelModal({ preview, fileName, applying, onApply, onClose }: { preview: StockImportPreview; fileName: string; applying: boolean; onApply: () => void; onClose: () => void }) {
  useEscClose(onClose, applying);
  const s = preview.summary;
  const n = (v: number) => v.toLocaleString("ko-KR");
  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760 }}>
        <div className="b2b-modal-head">
          <span className="b2b-modal-title">재고 엑셀 올리기</span>
          <button className="b2b-modal-close" onClick={onClose} aria-label="닫기" disabled={applying}>✕</button>
        </div>
        <div className="b2b-modal-body">
          <div className="fac-sub">{fileName}</div>
          <div className="fac-imp-sum">
            <span>바뀜 <strong className="fac-imp-upd">{n(s.changes)}</strong></span>
            {s.up_kg > 0 && <span>늘어남 <strong>{signedKg(s.up_kg)}</strong></span>}
            {s.down_kg > 0 && <span>줄어듦 <strong>{signedKg(-s.down_kg)}</strong></span>}
            {preview.newProducts.length > 0 && <span>새 품목 <strong className="fac-imp-new">{n(preview.newProducts.length)}</strong></span>}
            <span className="sm-faint">그대로 {n(s.same + s.blank)}</span>
            {preview.errors.length > 0 && <span className="fac-imp-err">오류 {n(preview.errors.length)}</span>}
          </div>

          {preview.errors.length === 0 && preview.todo === 0 && <div className="b2b-empty">지금 재고와 다른 줄이 없습니다.</div>}

          {preview.errors.length > 0 && (
            <section className="fac-imp-sec">
              <div className="b2b-field-label fac-imp-err">오류 ({n(preview.errors.length)})</div>
              <ul className="fac-imp-list fac-imp-err">
                {preview.errors.map((e, i) => <li key={i}>{e.line}행: {e.msg}</li>)}
              </ul>
            </section>
          )}

          {preview.changes.length > 0 && (
            <div className="b2b-table-wrap fac-xl-table">
              <table className="b2b-table">
                <thead><tr><th>품목</th><th>로트</th><th className="num">지금</th><th className="num">실사</th><th className="num">차이</th></tr></thead>
                <tbody>
                  {preview.changes.map((c) => (
                    <tr key={c.line}>
                      <td><strong>{c.label}</strong></td>
                      <td className="sm-faint">{c.lot}</td>
                      <td className="num fac-num">{kgStr(c.before)}</td>
                      <td className="num fac-num"><strong>{kgStr(c.target)}</strong></td>
                      <td className="num fac-num">{signedKg(kgNum(c.target - c.before))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {s.changes > preview.changes.length && <div className="fac-sub">외 {n(s.changes - preview.changes.length)}줄</div>}

          {preview.newProducts.length > 0 && (
            <section className="fac-imp-sec">
              <div className="b2b-field-label">새 품목 ({n(preview.newProducts.length)})</div>
              <ul className="fac-imp-list">
                {preview.newProducts.map((p) => <li key={p.pkey}>{p.spec ? p.name + " " + p.spec : p.name} <span className="fac-sub">{p.origin || ""}</span></li>)}
              </ul>
            </section>
          )}
        </div>
        <div className="b2b-modal-foot">
          <span />
          <div className="b2b-modal-foot-right">
            <button className="b2b-btn-secondary" onClick={onClose} disabled={applying}>{preview.todo > 0 ? "취소" : "닫기"}</button>
            {preview.todo > 0 && <button className="b2b-btn-primary" data-hotkey="save" onClick={onApply} disabled={applying}>{applying ? "반영 중..." : n(preview.todo) + "줄 반영"}</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function StockTableRow({ r, opened, onToggle, detail, tags, onHistory, onRecord }: {
  r: StockRow; opened: boolean; onToggle: () => void; detail: (r: StockRow) => React.ReactNode;
  tags: string[];                                          // 남은 재고에 붙은 태그(017)
  onHistory: () => void; onRecord: () => void;
}) {
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <>
      <tr className={`fac-row ${opened ? "is-open" : ""}`} onClick={onToggle}>
        <td onClick={stop}>
          {/* 품목명 = 히스토리, 줄의 다른 곳 = 로트 펼침 */}
          <button type="button" className="fac-name-btn" onClick={onHistory} title="누르면 이 품목의 기록 히스토리">
            <strong>{r.name}</strong>
            {r.spec && <span className="fac-spec"> {r.spec}</span>}
            {r.origin && <span className="fac-sub"> {r.origin}</span>}
          </button>
          {tags.map((t) => <span key={t} className="b2b-status-pill fac-tag">{t}</span>)}
        </td>
        <td className="num">
          <strong className={r.kg === 0 ? "fac-zero" : ""}>{num(r.kg)}</strong>
          {r.kg !== 0 && <div className="fac-sub" title={boxBreakdown(r.lots)}>{boxSummary(r.lots)}</div>}
          {r.nokg_boxes ? <div className="fac-sub">중량 없음 {boxStr(r.nokg_boxes)}</div> : null}
        </td>
        <td className={`num ${r.daily_out_kg ? "" : "fac-zero"}`}>{r.daily_out_kg ? num(r.daily_out_kg) : "-"}</td>
        <td className={`num ${r.depletion_days == null ? "fac-zero" : ""}`}>{r.depletion_days == null ? "-" : `${r.depletion_days}일`}</td>
        <td className="num">{r.period_in_kg ? <span style={{ color: HIST_COLOR.입고.fg }}>{num(r.period_in_kg)}</span> : <span className="fac-zero">-</span>}</td>
        <td className="num">{r.period_out_kg ? <span style={{ color: HIST_COLOR.출고.fg }}>{num(r.period_out_kg)}</span> : <span className="fac-zero">-</span>}</td>
        <td className="num b2b-money" title={r.cost == null ? "제품원가 미입력" : `${kgStr(Math.max(0, r.kg))} × ${r.cost.toLocaleString()}원/kg`}>
          {r.value == null ? <span className="fac-zero">-</span> : r.value.toLocaleString()}
        </td>
        <td onClick={stop}>
          <button type="button" className="b2b-btn-secondary fac-rec-btn" onClick={onRecord}>입·출·조정</button>
        </td>
      </tr>
      {opened && (
        <tr className="fac-row-detail"><td colSpan={8}>{detail(r)}</td></tr>
      )}
    </>
  );
}

// 품목 히스토리(관측 전용) — 그 품목의 기록을 최신순으로, 각 기록 전후의 품목 전체 재고(kg)와 함께.
//  전후 재고는 전체 이력의 누적합이라 한도(1000건)에 닿으면 생략한다 — 잘린 이력으로 계산하면 숫자가 틀어진다.
//  취소된 기록은 흐리게 두고 누적에서 뺀다. 취소·되돌리기는 왼쪽 '히스토리' 메뉴에서.
type HistTxn = {
  id: string; txn_date: string; type: TxnType; mfg_date: string | null; kg: number | null; box_kg: number | null; boxes: number | null;   // kg null = 중량을 모르는 기록(박스 수만)
  partner: string | null; memo: string | null; created_by: string | null; cancelled_at: string | null;
  kind?: TxnKind | null; storage?: string | null;
};
function HistoryModal({ product, onClose }: { product: StockRow; onClose: () => void }) {
  const [rows, setRows] = useState<HistTxn[]>([]);
  const [capped, setCapped] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEscClose(onClose, false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const j = await (await fetch(`/api/factory/txns?product_id=${encodeURIComponent(product.id)}`, { cache: "no-store" })).json();
        if (!j.ok) throw new Error(j.error || "기록을 불러오지 못했습니다. 창을 닫았다 다시 여세요.");
        if (alive) { setRows(j.rows || []); setCapped(!!j.capped); }
      } catch (e) { if (alive) setError(e instanceof Error ? e.message : "기록을 불러오지 못했습니다. 창을 닫았다 다시 여세요."); }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, [product.id]);

  const withBalance = useMemo(() => {
    let bal = 0;
    return [...rows].reverse().map((t) => {
      const before = bal;
      if (!t.cancelled_at) bal = kgNum(bal + (Number(t.kg) || 0));
      return { ...t, before, after: bal };
    }).reverse();
  }, [rows]);

  return (
    <div className="b2b-modal-backdrop" onClick={onClose}>
      <div className="b2b-modal fac-hist-modal" onClick={(e) => e.stopPropagation()}>
        <div className="b2b-modal-head">
          <span className="b2b-modal-title">
            히스토리 — {product.name}{product.spec ? ` ${product.spec}` : ""}
            <span className="fac-sub" style={{ marginLeft: 10 }} title={boxBreakdown(product.lots)}>현재고 {kgStr(product.kg)}{boxSummary(product.lots) ? ` · ${boxSummary(product.lots)}` : ""}</span>
          </span>
          <button className="b2b-modal-close" aria-label="닫기" onClick={onClose}>✕</button>
        </div>
        <div className="b2b-modal-body">
          {loading ? <div className="b2b-loading">불러오는 중...</div>
            : error ? <div className="b2b-error">{error}</div>
            : rows.length === 0 ? <div className="b2b-empty">기록이 없습니다.</div>
            : (
              <div className="b2b-table-wrap fac-hist-scroll">
                <table className="b2b-table">
                  <thead><tr><th>거래일</th><th>유형</th><th>로트</th><th className="num">kg (박스)</th><th className="num">재고(kg)</th><th>거래처</th><th>메모</th><th>담당</th></tr></thead>
                  <tbody>
                    {withBalance.map((t) => {
                      const c = HIST_COLOR[t.type];
                      return (
                        <tr key={t.id} className={t.cancelled_at ? "fac-row-cancelled" : undefined}>
                          <td className="sm-nowrap">{t.txn_date}</td>
                          <td className="sm-nowrap">
                            <span className="b2b-status-pill" style={{ background: c.bg, color: c.fg }}>{t.kind ? KIND_LABEL[t.kind] : t.type}</span>
                            {t.cancelled_at && <span className="b2b-status-pill" style={{ marginLeft: 4, background: HIST_COLOR.취소.bg, color: HIST_COLOR.취소.fg }}>취소</span>}
                          </td>
                          <td className="sm-nowrap">{lotLabel(t)}</td>
                          <td className="num fac-num" style={{ color: t.cancelled_at ? undefined : c.fg, fontWeight: 700 }}>
                            {t.kg == null ? `${(t.boxes ?? 0) < 0 ? "−" : "+"}${boxStr(Math.abs(t.boxes ?? 0))}` : signedKg(Number(t.kg))}
                            {t.kg != null && boxesOf(Math.abs(Number(t.kg)), t.box_kg) != null && <div className="fac-sub">{boxQty(boxesOf(Math.abs(Number(t.kg)), t.box_kg)!)}</div>}
                          </td>
                          <td className="num sm-nowrap">
                            {capped || t.cancelled_at ? <span className="fac-zero">-</span>
                              : <><span className="fac-sub">{num(t.before)}</span> → <strong>{num(t.after)}</strong></>}
                          </td>
                          <td>{t.partner || "-"}</td>
                          <td className="fac-hist-memo" title={t.memo || ""}>{t.memo || "-"}</td>
                          <td className="fac-sub sm-nowrap">{t.created_by || "-"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {capped && <p className="fac-sub" style={{ padding: "6px 2px" }}>기록이 1,000건 이상이라 재고 전후 표시는 생략했습니다.</p>}
              </div>
            )}
        </div>
        <div className="b2b-modal-foot">
          <span />
          <div className="b2b-modal-foot-right">
            <button className="b2b-btn-secondary" onClick={onClose}>닫기</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// 중량 넣기(018) — 엑셀 재고장에서 박스 중량 없이 넘어온 로트에 박스 중량을 넣는다. 그 로트의 중량 없는 기록 전부가 kg(박스 수 × 박스 중량)로 바뀐다.
function WeightModal({ row, lot, onClose, onSaved }: { row: StockRow; lot: StockLot; onClose: () => void; onSaved: (count: number) => void }) {
  const [v, setV] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEscClose(onClose, saving);
  const boxes = lot.nokg_boxes ?? 0;
  const w = Number(v);
  const ok = v.trim() !== "" && Number.isFinite(w) && w > 0 && w <= 1000;
  async function save() {
    if (!ok) { setError("박스 중량을 0보다 큰 숫자로 입력하세요."); return; }
    setSaving(true); setError("");
    try {
      const res = await fetch("/api/factory/lots/weight", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_id: row.id, mfg_date: lot.mfg_date, storage: lot.storage, box_kg: w }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "저장 실패");
      onSaved(Number(j.count) || 0);
    } catch (e) { setError(e instanceof Error ? e.message : "저장 실패"); }
    setSaving(false);
  }
  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="b2b-modal-head">
          <span className="b2b-modal-title">중량 넣기 · {productLabel(row)}</span>
          <button className="b2b-modal-close" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="b2b-modal-body">
          <div className="fac-sub">{lotLabel(lot)} · {boxStr(boxes)}</div>
          <label className="b2b-field">
            <span className="b2b-field-label">박스 중량(kg)</span>
            <input className="b2b-input" type="number" inputMode="decimal" min={0} step="0.1" value={v} autoFocus
              onChange={(e) => { setV(e.target.value); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
          </label>
          {ok && <div className="fac-weigh-sum">{boxStr(boxes)} × {kgStr(w)} = <strong>{kgStr(kgNum(boxes * w))}</strong></div>}
          {error && <div className="b2b-error">{error}</div>}
        </div>
        <div className="b2b-modal-foot">
          <div className="b2b-modal-foot-right">
            <button className="b2b-btn-secondary" onClick={onClose} disabled={saving}>닫기</button>
            <button className="b2b-btn-primary" data-hotkey="save" onClick={save} disabled={saving}>{saving ? "저장 중..." : "저장"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// 제품원가(kg당)·판매가 — 모든 계정이 바꿀 수 있고 히스토리에 남는다
function PriceModal({ product, onClose, onSaved }: { product: StockRow; onClose: () => void; onSaved: () => void }) {
  const [cost, setCost] = useState(product.cost == null ? "" : String(product.cost));
  const [price, setPrice] = useState(product.price == null ? "" : String(product.price));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEscClose(onClose, saving);
  async function save() {
    setSaving(true); setError("");
    try {
      const res = await fetch(`/api/factory/products/${product.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cost, price }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "저장 실패");
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "저장 실패"); }
    setSaving(false);
  }
  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="b2b-modal-head">
          <span className="b2b-modal-title">가격 수정 · {product.name}{product.spec ? ` ${product.spec}` : ""}</span>
          <button className="b2b-modal-close" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="b2b-modal-body">
          <label className="b2b-field">
            <span className="b2b-field-label">제품원가(원/kg)</span>
            <input className="b2b-input" type="number" inputMode="numeric" min={0} value={cost} onChange={(e) => setCost(e.target.value)} />
          </label>
          <label className="b2b-field">
            <span className="b2b-field-label">판매가(원)</span>
            <input className="b2b-input" type="number" inputMode="numeric" min={0} value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <div className="fac-sub">변경 내용은 히스토리에 남습니다.</div>
          {error && <div className="b2b-error">{error}</div>}
        </div>
        <div className="b2b-modal-foot">
          <div className="b2b-modal-foot-right">
            <button className="b2b-btn-secondary" onClick={onClose} disabled={saving}>닫기</button>
            <button className="b2b-btn-primary" data-hotkey="save" onClick={save} disabled={saving}>{saving ? "저장 중..." : "저장"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
