"use client";

// 파도소리 입고 및 출고 — 메뉴를 누르면 업무도우미 '입고/출고 기록'처럼 기록 폼이 바로 펼쳐진다(2026-11-27 대표 지시 — 버튼으로 여는 모달이 아니라).
//  폼(TxnForm inline)은 재고 목록의 기록 창과 같은 것 — 위 입고·출고·조정 탭으로 유형을 고른다. 저장하면 폼이 비워지고 아래 내역에 바로 보인다.
//  아래 '입고·출고 내역' 카드에는 기록(입고·출고·조정)만 보인다 — 품목 변경·취소 이력까지는 히스토리 메뉴. 기록 취소는 여기서도 된다.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { matchKoQuery, hangulInputValue } from "@/app/lib/hangul";
import { useEscClose } from "@/app/lib/use-esc";
import { DEFAULT_FACTORY_FIELDS, DEFAULT_STORAGE, HIST_COLOR, kgStr, productLabel, signedKg, type FactoryFields, type FormType, type HistEvent, type StockRow } from "@/app/lib/factory";
import type { TxnImportPreview } from "@/app/lib/factory-txn-xlsx";
import TxnForm from "../TxnForm";
import { today, daysAgo } from "../util";
import { describe, hm, qtyBox, qtyKg, stamp } from "../hist-util";

type Tab = "전체" | "입고" | "출고" | "조정";
const TABS: Tab[] = ["전체", "입고", "출고", "조정"];
const PRESETS = [["오늘", 0, 0], ["어제", 1, 1], ["7일", 6, 0], ["30일", 29, 0]] as const;

export default function FactoryTradePage() {
  // 기록 창에 줄 재고·설정 — 재고 목록과 같은 출처
  const [rows, setRows] = useState<StockRow[]>([]);
  const [fields, setFields] = useState<FactoryFields>(DEFAULT_FACTORY_FIELDS);
  const [suggest, setSuggest] = useState<{ partners: string[]; tape_colors: string[]; lot_notes?: string[] }>({ partners: [], tape_colors: [] });
  const [kinds, setKinds] = useState(false);
  const [storages, setStorages] = useState<string[]>([DEFAULT_STORAGE]);
  const [admin, setAdmin] = useState(false);
  const [formKey, setFormKey] = useState(0);   // 저장·그만두기 때 올려 폼을 새로 띄운다
  const [formType, setFormType] = useState<FormType>("입고");   // 머리의 입고·출고·조정·이동 버튼 — 재고 메뉴와 같은 버튼(2026-12-09 대표)
  const [stockReady, setStockReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [doc, setDoc] = useState<{ batch_id: string; doc_no: string } | null>(null);
  const [error, setError] = useState("");

  // 내역
  const [events, setEvents] = useState<HistEvent[]>([]);
  const [tab, setTab] = useState<Tab>("전체");
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(today());
  const [kw, setKw] = useState("");
  const [loading, setLoading] = useState(true);
  const [capped, setCapped] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const seq = useRef(0);
  // 엑셀 올리기(관리자) — 파일을 고르면 미리보기, [등록]을 누르면 같은 파일을 다시 보내 저장한다
  const [xl, setXl] = useState<{ file: File; preview: TxnImportPreview } | null>(null);
  const [xlBusy, setXlBusy] = useState<"" | "read" | "apply">("");

  const loadStock = useCallback(async () => {
    try {
      const j = await (await fetch("/api/factory/stock", { cache: "no-store" })).json();
      if (j.ok) setRows(j.rows || []); else setError(j.error || "재고를 불러오지 못했습니다. 새로고침하세요.");
    } catch { setError("재고를 불러오지 못했습니다. 새로고침하세요."); }
    setStockReady(true);
  }, []);
  const loadFields = useCallback(async () => {
    try {
      const j = await (await fetch("/api/factory/fields", { cache: "no-store" })).json();
      if (j.ok) {
        setFields(j.fields); setSuggest({ partners: j.partners || [], tape_colors: j.tape_colors || [], lot_notes: j.lot_notes || [] });
        setKinds(!!j.kinds); setAdmin(!!j.admin);
        if (Array.isArray(j.storages) && j.storages.length) setStorages(j.storages);
      }
    } catch { /* 설정을 못 읽으면 기본값 */ }
  }, []);
  const loadEvents = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const j = await (await fetch(`/api/factory/txns?from=${from}&to=${to}`, { cache: "no-store" })).json();
      if (my !== seq.current) return;
      if (!j.ok) throw new Error(j.error || "내역을 불러오지 못했습니다. 새로고침하세요.");
      // 기록만 — 취소·품목 변경 이벤트는 히스토리에서
      setEvents(((j.events || []) as HistEvent[]).filter((e) => e.kind === "입고" || e.kind === "출고" || e.kind === "조정"));
      setCapped(!!j.capped);
    } catch (e) { if (my === seq.current) setError(e instanceof Error ? e.message : "내역을 불러오지 못했습니다. 새로고침하세요."); }
    if (my === seq.current) setLoading(false);
  }, [from, to]);
  useEffect(() => { loadStock(); loadFields(); }, [loadStock, loadFields]);
  useEffect(() => { loadEvents(); }, [loadEvents]);

  const list = useMemo(() => {
    const q = kw.trim();
    return events
      .filter((e) => tab === "전체" || e.kind === tab)
      .filter((e) => !q || matchKoQuery(`${e.name || ""} ${e.sku || ""} ${e.who || ""} ${e.partner || ""} ${e.tape_color || ""} ${e.lot_note || ""} ${e.tag || ""} ${e.memo || ""}`, q));
  }, [events, tab, kw]);
  const resetForm = () => { setNotice(""); setDoc(null); setError(""); setFormType("입고"); setFormKey((n) => n + 1); window.scrollTo({ top: 0 }); };

  async function cancel(e: HistEvent) {
    if (!e.txn_id) return;
    if (!confirm(`이 ${e.txn_type} 기록을 취소할까요?\n${e.name} · ${describe(e)} · ${signedKg(e.kg || 0)}`)) return;
    setBusy(e.txn_id); setError(""); setNotice("");
    try {
      const res = await fetch(`/api/factory/txns/${e.txn_id}`, { method: "DELETE" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "취소 실패");
      setNotice("기록을 취소했습니다.");
      await Promise.all([loadEvents(), loadStock()]);
    } catch (err) { setError(err instanceof Error ? err.message : "취소 실패"); }
    setBusy(null);
  }

  async function readExcel(file: File) {
    setXlBusy("read"); setError(""); setNotice(""); setDoc(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/factory/txns/import", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "엑셀을 읽지 못했습니다.");
      setXl({ file, preview: j as TxnImportPreview });
    } catch (err) { setError(err instanceof Error ? err.message : "엑셀을 읽지 못했습니다."); }
    setXlBusy("");
  }
  async function applyExcel() {
    if (!xl) return;
    setXlBusy("apply"); setError("");
    try {
      const fd = new FormData();
      fd.append("file", xl.file); fd.append("apply", "1");
      const res = await fetch("/api/factory/txns/import", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "등록 실패");
      setXl(null);
      setNotice(Number(j.count).toLocaleString("ko-KR") + "줄을 등록했습니다.");
    } catch (err) { setXl(null); setError(err instanceof Error ? err.message : "등록 실패"); }
    setXlBusy("");
    // 실패해도 앞 묶음은 들어갔을 수 있다 — 늘 다시 읽는다
    loadStock(); loadFields(); loadEvents();
  }

  const pill = (e: HistEvent) => <span className="b2b-status-pill" style={{ background: HIST_COLOR[e.kind].bg, color: HIST_COLOR[e.kind].fg }}>{e.kind}</span>;
  const cancelBtn = (e: HistEvent) => !e.cancelled_at ? (
    <button className="b2b-link-btn fac-cancel" disabled={busy === e.txn_id} onClick={() => cancel(e)}>{busy === e.txn_id ? "취소 중..." : "기록 취소"}</button>
  ) : null;
  // 출고증 — 취소 안 된 매출 출고(구분 없는 옛 출고 포함)
  const docBtn = (e: HistEvent) => kinds && e.kind === "출고" && !e.cancelled_at && e.batch_id && (!e.txn_kind || e.txn_kind === "매출") ? (
    <a className="b2b-link-btn" href={`/factory/outdoc?batch=${e.batch_id}`} target="_blank" rel="noreferrer">출고증</a>
  ) : null;
  const cancelledNote = (e: HistEvent) => e.cancelled_at ? <span className="fac-cancelled">취소됨 · {e.cancelled_by || "-"} · {hm(e.cancelled_at)}</span> : null;

  return (
    <div className="b2b-container fac-stock fac-trade">
      {/* 기록하는 곳 — 제목·유형 버튼·폼을 옅은 바탕의 한 상자로 묶어 아래 내역과 다른 공간으로 보이게 한다(2026-12-17 대표 지시) */}
      <div className="fac-txn-panel">
      <header className="b2b-page-head">
        <div><h1 className="b2b-page-title">입고/출고 기록</h1></div>
        <div className="b2b-page-actions fac-head-actions">
          {((kinds && storages.length > 1 ? ["입고", "출고", "조정", "이동"] : ["입고", "출고", "조정"]) as FormType[]).map((t) => (
            <button key={t} type="button" className={formType === t ? "b2b-btn-primary" : "b2b-btn-secondary"} aria-pressed={formType === t} onClick={() => setFormType(t)}>{t}</button>
          ))}
        </div>
      </header>

      {error && <div className="b2b-error">{error}</div>}
      {notice && (
        <div className="sm-success">
          {notice}
          {doc && <> · <a className="b2b-link-btn" href={`/factory/outdoc?batch=${doc.batch_id}`} target="_blank" rel="noreferrer">출고증 {doc.doc_no}</a></>}
        </div>
      )}

      {/* 기록 폼 — 재고 목록을 받은 뒤 띄운다(출고·조정 로트는 재고에서 나온다). 저장·그만두기 → key 가 바뀌어 빈 폼 */}
      {!stockReady ? <div className="b2b-loading">불러오는 중...</div> : (
        <TxnForm key={formKey} inline rows={rows} initialType="입고" typeCtl={formType}
          fields={fields} suggest={suggest} onFields={setFields}
          kinds={kinds} storages={storages} admin={admin} onStorages={setStorages}
          onClose={resetForm}
          onSaved={(msg, d) => { resetForm(); setNotice(msg); setDoc(d || null); loadStock(); loadFields(); loadEvents(); }} />
      )}
      </div>

      <section className="b2b-card">
        <div className="b2b-card-head">
          <span className="b2b-card-title">입고·출고 내역</span>
          {/* 엑셀로 여러 줄 올리기 — 관리자, PC 화면에서만 */}
          {admin && (
            <div className="fac-xl-actions">
              <a className="b2b-btn-secondary" href="/api/factory/txns/import">양식 받기</a>
              <label className="b2b-btn-secondary fac-upload">
                {xlBusy === "read" ? "읽는 중..." : "엑셀 올리기"}
                <input type="file" accept=".xlsx" hidden disabled={!!xlBusy}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) readExcel(f); e.target.value = ""; }} />
              </label>
            </div>
          )}
        </div>

        <div className="fac-toolbar">
          <div className="sm-tabs">
            {TABS.map((t) => <button key={t} type="button" className={`sm-tab ${tab === t ? "is-active" : ""}`} onClick={() => setTab(t)}>{t}</button>)}
          </div>
          <div className="sm-tabs">
            {PRESETS.map(([label, a, b]) => (
              <button key={label} type="button" className={`sm-tab ${from === daysAgo(a) && to === daysAgo(b) ? "is-active" : ""}`}
                onClick={() => { setFrom(daysAgo(a)); setTo(daysAgo(b)); }}>{label}</button>
            ))}
          </div>
          <div className="fac-range">
            <input type="date" className="b2b-input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            <span className="sm-faint">~</span>
            <input type="date" className="b2b-input" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </div>
          <input className="b2b-input fac-search" value={kw} onChange={(e) => setKw(hangulInputValue(e))} placeholder="품목·거래처 검색" />
        </div>
        {capped && <div className="sm-warn">기록이 많아 일부만 보입니다 — 기간을 줄이세요.</div>}

        {loading && events.length === 0 ? <div className="b2b-loading">불러오는 중...</div> : list.length === 0 ? (
          <div className="b2b-empty">{events.length === 0 ? "이 기간에 입고·출고 기록이 없습니다." : "조건에 맞는 기록이 없습니다."}</div>
        ) : (
          <>
            <div className="b2b-table-wrap fac-hist-table">
              <table className="b2b-table fac-table">
                <thead><tr>
                  <th>날짜</th><th>유형</th><th>품목</th><th>내용</th>
                  <th className="num">kg</th><th className="num">박스</th><th>담당</th><th>메모</th><th></th>
                </tr></thead>
                <tbody>
                  {list.map((e) => {
                    const q = qtyKg(e);
                    return (
                      <tr key={e.key} className={e.cancelled_at ? "fac-row-cancelled" : ""}>
                        <td className="sm-nowrap">{e.date}<div className="fac-sub">{stamp(e)}</div></td>
                        <td>{pill(e)}</td>
                        <td><strong>{e.name || "-"}</strong></td>
                        <td>{describe(e)}{cancelledNote(e) && <div>{cancelledNote(e)}</div>}</td>
                        <td className="num fac-num">{q == null ? "-" : signedKg(q)}</td>
                        <td className="num fac-num">{qtyBox(e) ?? "-"}</td>
                        <td className="sm-nowrap">{e.who || "-"}</td>
                        <td className="sm-faint">{e.memo || "-"}</td>
                        <td className="sm-nowrap">{docBtn(e)}{cancelBtn(e)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="fac-list">
              {list.map((e) => {
                const q = qtyKg(e);
                return (
                  <div key={e.key} className={`fac-hist-item ${e.cancelled_at ? "fac-row-cancelled" : ""}`}>
                    <div className="fac-hist-top">
                      {pill(e)}
                      <span className="fac-hist-name">{e.name || "-"}</span>
                      {q != null && <span className="fac-hist-qty fac-num">{signedKg(q)}</span>}
                    </div>
                    <div className="fac-hist-desc">{describe(e)}{qtyBox(e) ? ` · ${qtyBox(e)}` : ""}</div>
                    <div className="fac-hist-meta">
                      <span>{e.date} {stamp(e)}</span>
                      <span>{e.who || "-"}</span>
                      {e.memo && <span>{e.memo}</span>}
                    </div>
                    {(cancelledNote(e) || docBtn(e) || cancelBtn(e)) && (
                      <div className="fac-hist-foot">{cancelledNote(e)}<span>{docBtn(e)}{cancelBtn(e)}</span></div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {xl && <ExcelPreviewModal preview={xl.preview} fileName={xl.file.name} applying={xlBusy === "apply"} onApply={applyExcel} onClose={() => setXl(null)} />}
    </div>
  );
}

// 엑셀 올리기 — 등록 전 확인(입고·출고 줄 수와 kg → 새 품목 → 오류). 오류가 한 줄이라도 있으면 [등록]이 없다.
function ExcelPreviewModal({ preview, fileName, applying, onApply, onClose }: { preview: TxnImportPreview; fileName: string; applying: boolean; onApply: () => void; onClose: () => void }) {
  useEscClose(onClose, applying);
  const s = preview.summary;
  const n = (v: number) => v.toLocaleString("ko-KR");
  const same = preview.same;
  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720 }}>
        <div className="b2b-modal-head">
          <span className="b2b-modal-title">엑셀 올리기</span>
          <button className="b2b-modal-close" onClick={onClose} aria-label="닫기" disabled={applying}>✕</button>
        </div>
        <div className="b2b-modal-body">
          <div className="fac-sub">{fileName}</div>
          <div className="fac-imp-sum">
            <span>입고 <strong>{n(s.in_rows)}</strong>줄 · {kgStr(s.in_kg)}</span>
            <span>출고 <strong>{n(s.out_rows)}</strong>줄 · {kgStr(s.out_kg)}</span>
            {preview.newProducts.length > 0 && <span>새 품목 <strong className="fac-imp-new">{n(preview.newProducts.length)}</strong></span>}
            {s.skipped > 0 && <span className="sm-faint">이미 등록됨 {n(s.skipped)}줄</span>}
            {preview.errors.length > 0 && <span className="fac-imp-err">오류 {n(preview.errors.length)}</span>}
          </div>

          {preview.errors.length === 0 && preview.todo === 0 && <div className="b2b-empty">새로 등록할 줄이 없습니다.</div>}

          {preview.errors.length > 0 && (
            <section className="fac-imp-sec">
              <div className="b2b-field-label fac-imp-err">오류 ({n(preview.errors.length)})</div>
              <ul className="fac-imp-list fac-imp-err">
                {preview.errors.map((e, i) => <li key={i}>{e.line}행: {e.msg}</li>)}
              </ul>
            </section>
          )}

          {same.length > 0 && (
            <div className="sm-warn">같은 기록이 이미 있는 줄 {n(same.length)}개 — {same.slice(0, 20).join(", ")}{same.length > 20 ? " …" : ""}행</div>
          )}

          {preview.newProducts.length > 0 && (
            <section className="fac-imp-sec">
              <div className="b2b-field-label">새 품목 ({n(preview.newProducts.length)})</div>
              <ul className="fac-imp-list">
                {preview.newProducts.map((p) => <li key={p.pkey}>{productLabel(p)} <span className="fac-sub">{[p.origin, n(p.lines) + "줄"].filter(Boolean).join(" · ")}</span></li>)}
              </ul>
            </section>
          )}
        </div>
        <div className="b2b-modal-foot">
          <span />
          <div className="b2b-modal-foot-right">
            <button className="b2b-btn-secondary" onClick={onClose} disabled={applying}>{preview.todo > 0 ? "취소" : "닫기"}</button>
            {preview.todo > 0 && <button className="b2b-btn-primary" data-hotkey="save" onClick={onApply} disabled={applying}>{applying ? "등록 중..." : n(preview.todo) + "줄 등록"}</button>}
          </div>
        </div>
      </div>
    </div>
  );
}
