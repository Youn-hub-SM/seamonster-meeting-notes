"use client";

// 파도소리 출고증 목록 — 출고증을 번호·거래처·품목으로 찾는다(2026-12-09 대표 지시).
//  한 줄 = 출고증 한 건(매출 출고를 저장할 때 번호가 매겨진다). 줄을 누르면 인쇄 화면(/factory/outdoc)이 새 창에 열린다.
//  기간은 출고일 기준(오늘·7일·30일·전체·날짜 지정), 검색은 받은 목록 안에서 바로 거른다.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { matchKoQuery, hangulInputValue } from "@/app/lib/hangul";
import { kgStr } from "@/app/lib/factory";
import type { OutDocRow } from "@/app/lib/factory-partners";
import { today, daysAgo } from "../util";
import { hm } from "../hist-util";
import { useKbd } from "../hotkeys";

const PRESETS = [["오늘", 0], ["7일", 6], ["30일", 29]] as const;
const itemsText = (r: OutDocRow) => (r.items.length <= 2 ? r.items.join(", ") : `${r.items[0]} 외 ${r.items.length - 1}`);
const qtyText = (r: OutDocRow) => (r.boxes != null ? `${r.boxes.toLocaleString("ko-KR")}박스 · ${kgStr(r.kg)}` : kgStr(r.kg));
const open = (r: OutDocRow) => window.open(`/factory/outdoc?batch=${r.batch_id}`, "_blank", "noopener");

export default function FactoryOutDocsPage() {
  const [rows, setRows] = useState<OutDocRow[]>([]);
  const [all, setAll] = useState(false);            // 전체 기간
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const [kw, setKw] = useState("");
  const kbd = useKbd();
  const [loading, setLoading] = useState(true);
  const [capped, setCapped] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true); setError("");
    try {
      const j = await (await fetch(`/api/factory/outdocs${all ? "" : `?from=${from}&to=${to}`}`, { cache: "no-store" })).json();
      if (my !== seq.current) return;
      if (!j.ok) throw new Error(j.error || "출고증을 불러오지 못했습니다.");
      setRows(j.rows || []); setCapped(!!j.capped);
    } catch (e) { if (my === seq.current) setError(e instanceof Error ? e.message : "출고증을 불러오지 못했습니다."); }
    if (my === seq.current) setLoading(false);
  }, [all, from, to]);
  useEffect(() => { load(); }, [load]);

  const list = useMemo(() => {
    const q = kw.trim();
    if (!q) return rows;
    const bare = q.replace(/[\s-]/g, "");
    return rows.filter((r) =>
      (/^\d+$/.test(bare) && r.doc_no.replace(/-/g, "").includes(bare))
      || matchKoQuery(`${r.doc_no} ${r.partner} ${r.items.join(" ")} ${r.skus.join(" ")}`, q));
  }, [rows, kw]);

  const status = (r: OutDocRow) => (r.cancelled ? <span className="fac-cancelled">취소됨</span> : null);

  return (
    <div className="b2b-container fac-stock fac-outdocs">
      <header className="b2b-page-head">
        <div><h1 className="b2b-page-title">출고증</h1></div>
      </header>

      {error && <div className="b2b-error">{error} <button type="button" className="b2b-link-btn" onClick={load}>다시 불러오기</button></div>}

      <div className="fac-toolbar">
        <div className="sm-tabs">
          {PRESETS.map(([label, n]) => (
            <button key={label} type="button" className={`sm-tab ${!all && from === daysAgo(n) && to === today() ? "is-active" : ""}`}
              onClick={() => { setAll(false); setFrom(daysAgo(n)); setTo(today()); }}>{label}</button>
          ))}
          <button type="button" className={`sm-tab ${all ? "is-active" : ""}`} onClick={() => setAll(true)}>전체</button>
        </div>
        <div className="fac-range">
          <input type="date" className="b2b-input" value={all ? "" : from} max={to} onChange={(e) => { if (e.target.value) { setAll(false); setFrom(e.target.value); } }} />
          <span className="sm-faint">~</span>
          <input type="date" className="b2b-input" value={all ? "" : to} min={from} max={today()} onChange={(e) => { if (e.target.value) { setAll(false); setTo(e.target.value); } }} />
        </div>
        <input className="b2b-input fac-search" data-hotkey="find" value={kw} onChange={(e) => setKw(hangulInputValue(e))} placeholder={"번호·거래처·품목 검색" + (kbd ? "   Ctrl+F" : "")} />
      </div>
      {capped && <div className="sm-warn">출고증이 많아 최근 것만 보입니다 — 기간을 줄이세요.</div>}

      {loading && rows.length === 0 ? <div className="b2b-loading">불러오는 중...</div> : list.length === 0 ? (
        <div className="b2b-empty">
          {rows.length === 0 ? "이 기간에 출고증이 없습니다." : <>조건에 맞는 출고증이 없습니다. <button type="button" className="b2b-link-btn" onClick={() => setKw("")}>검색 지우기</button></>}
        </div>
      ) : (
        <>
          <div className="b2b-table-wrap fac-hist-table">
            <table className="b2b-table is-clickable fac-table">
              <thead><tr>
                <th>번호</th><th>출고일</th><th>거래처</th><th>품목</th><th className="num">수량</th><th>발행</th>
              </tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.batch_id} className={r.cancelled ? "fac-row-cancelled" : ""} onClick={r.cancelled ? undefined : () => open(r)}>
                    <td className="sm-nowrap fac-num"><strong>{r.doc_no}</strong>{status(r) && <div>{status(r)}</div>}</td>
                    <td className="sm-nowrap">{r.out_date}</td>
                    <td>{r.partner || "-"}</td>
                    <td>{itemsText(r)}<div className="fac-sub">{r.lines}줄</div></td>
                    <td className="num fac-num sm-nowrap">{qtyText(r)}</td>
                    <td className="sm-nowrap">{r.created_by || "-"}<div className="fac-sub">{hm(r.created_at)}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="fac-list">
            {list.map((r) => (
              <div key={r.batch_id} className={`fac-hist-item ${r.cancelled ? "fac-row-cancelled" : ""}`} onClick={r.cancelled ? undefined : () => open(r)}>
                <div className="fac-hist-top">
                  <span className="fac-hist-name">{r.partner || "-"}</span>
                  <span className="fac-hist-qty fac-num">{kgStr(r.kg)}</span>
                </div>
                <div className="fac-hist-desc">{itemsText(r)}{r.boxes != null ? ` · ${r.boxes.toLocaleString("ko-KR")}박스` : ""}</div>
                <div className="fac-hist-meta">
                  <span>{r.doc_no}</span>
                  <span>{r.out_date}</span>
                  <span>{r.created_by || "-"}</span>
                  {status(r)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
