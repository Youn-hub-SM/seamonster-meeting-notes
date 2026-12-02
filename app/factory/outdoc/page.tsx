"use client";

// 파도소리 출고증 — 출고 한 건(?batch=입력 번호)을 종이 한 장으로 그려 인쇄한다.
//  2026-12-02 대표: 실물 양식(出庫證·칸 선 표) 대신 급여명세서(/hr 급여 › 명세서 인쇄)와 같은 결로 —
//  제목·오른쪽 메타, 칸 선 없이 가는 가로줄, 합계는 굵은 줄 아래, 회사 정보·직인은 종이 맨 아래.
//  받는 곳이 입고지라 입고지마다 따로, 한 장에 12줄 — 넘으면 다음 장. 번호는 서버가 처음 열 때 매기고 다시 열어도 같다.
//  회사 정보(상호·대표·전화·팩스·로고·직인)는 [거래처] 화면의 [회사 정보]에서 관리자가 넣는다.

import { useEffect, useState } from "react";
import { OUT_DOC_ROWS, type OutDoc, type OutDocLine } from "@/app/lib/factory-partners";

const DAYS = ["일", "월", "화", "수", "목", "금", "토"];
const longDate = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return `${t.getUTCFullYear()}년 ${t.getUTCMonth() + 1}월 ${t.getUTCDate()}일 (${DAYS[t.getUTCDay()]})`;
};
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400e3).toISOString().slice(0, 10);
// 발행일자 — 번호를 처음 낸 시각(KST)
const issued = (iso: string) => {
  const k = new Date(Date.parse(iso) + 9 * 3600e3);
  const h = k.getUTCHours();
  return `${k.toISOString().slice(0, 10)} ${h < 12 ? "오전" : "오후"} ${h % 12 === 0 ? 12 : h % 12}:${String(k.getUTCMinutes()).padStart(2, "0")}`;
};
const qty = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
// 단위 표기 — '16KG' 은 박스 단위(수량 = 박스 수), 'KG' 는 kg 그대로
const unitLabel = (u: string) => (u === "KG" ? "kg" : `박스 · ${u.replace(/KG$/i, "kg")}`);

export default function FactoryOutDocPage() {
  const [doc, setDoc] = useState<OutDoc | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const batch = new URLSearchParams(window.location.search).get("batch") || "";
    (async () => {
      try {
        const j = await (await fetch(`/api/factory/outdoc?batch=${encodeURIComponent(batch)}`, { cache: "no-store" })).json();
        if (!j.ok) throw new Error(j.error || "출고증을 불러오지 못했습니다.");
        setDoc(j.doc);
      } catch (e) { setError(e instanceof Error ? e.message : "출고증을 불러오지 못했습니다."); }
    })();
  }, []);

  if (error) return <div className="b2b-container"><div className="b2b-error">{error}</div></div>;
  if (!doc) return <div className="b2b-container"><div className="b2b-loading">불러오는 중...</div></div>;

  // 입고지마다, 12줄마다 한 장
  const pages: { storage: string; lines: OutDocLine[]; count: number; total: { qty: number; unit: string } | null }[] = [];
  for (const s of doc.sheets) {
    for (let at = 0; at < s.lines.length; at += OUT_DOC_ROWS) {
      const lines = s.lines.slice(at, at + OUT_DOC_ROWS);
      const last = at + OUT_DOC_ROWS >= s.lines.length;
      // 합계는 그 입고지의 마지막 장에만(단위가 섞여 있으면 수량을 더할 수 없어 비운다)
      const units = new Set(s.lines.map((l) => l.unit));
      const total = last && units.size === 1 ? { qty: s.lines.reduce((t, l) => t + l.qty, 0), unit: s.lines[0].unit } : null;
      pages.push({ storage: s.storage, lines, count: s.lines.length, total });
    }
  }
  const c = doc.company;
  const coInfo = [c.ceo && `대표 ${c.ceo}`, c.tel && `TEL ${c.tel}`, c.fax && `FAX ${c.fax}`].filter(Boolean) as string[];

  return (
    <div className="fac-od">
      <div className="fac-od-bar">
        <span>출고증 {doc.doc_no} · {pages.length}장</span>
        <button type="button" className="b2b-btn-primary" onClick={() => window.print()}>인쇄</button>
      </div>
      {pages.map((pg, i) => (
        <section key={i} className="fac-od-sheet">
          <header className="fac-od-head">
            <h1>출고증</h1>
            <div className="fac-od-meta">
              <span>No. {doc.doc_no}</span>
              <span>발행 {issued(doc.issued_at)}</span>
              {pages.length > 1 && <span>{i + 1} / {pages.length}장</span>}
            </div>
          </header>

          <dl className="fac-od-kv">
            <div><dt>받는 곳</dt><dd>{pg.storage}</dd></div>
            <div><dt>출고일자</dt><dd>{longDate(doc.out_date)}</dd></div>
            <div><dt>출고 대상</dt><dd>{doc.partner || <i className="fac-od-blank" aria-hidden="true" />}</dd></div>
            <div><dt>냉장료 부담</dt><dd>{longDate(nextDay(doc.out_date))}부터 출고자</dd></div>
          </dl>

          <div className="fac-od-sec-head"><h2>출고 품목</h2><span>{pg.count}줄{pages.length > 1 ? ` · 이 장 ${pg.lines.length}줄` : ""}</span></div>
          <table className="fac-od-table">
            <colgroup><col className="is-name" /><col /><col /><col className="is-date" /><col className="is-qty" /></colgroup>
            <thead><tr><th>품명 · 규격</th><th>본선명</th><th>적요</th><th>입고일자</th><th className="is-num">수량</th></tr></thead>
            <tbody>
              {pg.lines.map((l, r) => (
                <tr key={r}>
                  <td>{l.name}{l.spec && <small>{l.spec}</small>}</td>
                  <td>{l.vessel}</td>
                  <td>{l.memo}</td>
                  <td>{l.in_date}</td>
                  <td className="is-num"><b>{qty(l.qty)}</b><small>{unitLabel(l.unit)}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
          {pg.total && (
            <div className="fac-od-total">
              <span>계</span>
              <i aria-hidden="true" />
              <strong>{qty(pg.total.qty)}<small>{unitLabel(pg.total.unit)}</small></strong>
            </div>
          )}

          <p className="fac-od-text">
            상기 품명 및 수량을 <b>{doc.partner || "　　　　　　"}</b>에게 출고하여 주시기 바랍니다.
            단, 냉장료는 {longDate(nextDay(doc.out_date))}부터 출고자 부담입니다.
          </p>
          <div className="fac-od-sign">
            <span>출고자</span><i aria-hidden="true" />
            <span>차량번호</span><i aria-hidden="true" />
          </div>

          <footer className="fac-od-foot">
            <div className="fac-od-co">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {c.logo && <img className="fac-od-logo" src={c.logo} alt="" />}
              <div>
                <strong>{c.name}</strong>
                {coInfo.length > 0 && <div className="fac-od-co-info">{coInfo.map((t, k) => <span key={k}>{t}</span>)}</div>}
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <div className="fac-od-seal">{c.seal && <img src={c.seal} alt="" />}</div>
          </footer>
        </section>
      ))}
    </div>
  );
}
