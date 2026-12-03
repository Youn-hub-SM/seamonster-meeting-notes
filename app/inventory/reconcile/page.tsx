"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { InvChannelFilter } from "@/app/lib/inventory";
import { ChannelFilter } from "../ChannelTabs";
import { matchKoQuery } from "@/app/lib/hangul";
import { qtyText } from "@/app/lib/format";

type Row = {
  product_id: string; sku: string | null; name: string;
  current_qty: number; ledger_in: number; ledger_out: number; ledger_adj: number; sold: number;
  out_nonsale?: number; // 협찬·폐기 등 비판매 출고(099) — 미적용 환경이면 없음
};

const won = (n: number) => Math.round(n).toLocaleString(); // 반올림 — format.ts won 과 동일 규칙
// KST 기준 날짜(back일 전) YYYY-MM-DD
const kstDay = (back = 0) => { const d = new Date(Date.now() + 9 * 3600e3); d.setUTCDate(d.getUTCDate() - back); return d.toISOString().slice(0, 10); };

export default function InventoryReconcilePage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [salesMax, setSalesMax] = useState<string | null>(null); // 매출 입력 최신일(영업일에만 입력, 오늘 이하 · 소매·전체 탭은 소매 매출만)
  const [salesMaxErr, setSalesMaxErr] = useState(false);          // 최신일을 확인하지 못함(시차 안내를 못 함)
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [channel, setChannel] = useState<InvChannelFilter>("소매"); // 도매는 B2B 발주에서 따로 관리 — 이 화면 기본은 소매만
  const [from, setFrom] = useState(kstDay(6));   // 기본: 최근 7일
  const [to, setTo] = useState(kstDay(0));
  const [q, setQ] = useState("");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [sort, setSort] = useState<"sold" | "gap" | "stock">("sold");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const p = new URLSearchParams();
      if (from) p.set("from", from);
      if (to) p.set("to", to);
      if (channel !== "전체") p.set("channel", channel);
      const j = await (await fetch(`/api/inventory/reconcile?${p.toString()}`, { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error || "재고 대사 결과를 불러오지 못했습니다. 새로고침하세요.");
      setRows(j.rows || []);
      setSalesMax(j.salesMax || null);
      setSalesMaxErr(!!j.salesMaxError);
    } catch (e) { setError(e instanceof Error ? e.message : "재고 대사 결과를 불러오지 못했습니다. 새로고침하세요."); }
    setLoading(false);
  }, [from, to, channel]);
  useEffect(() => { load(); }, [load]);

  // 판정
  const enriched = useMemo(() => rows.map((r) => {
    const nonsale = Number(r.out_nonsale) || 0;           // 협찬·폐기 등 판매 아닌 출고(099 미적용이면 0)
    const saleOut = r.ledger_out - nonsale;               // 판매로 나간 출고만 — 매출과 비교할 값
    const notSubtracted = r.sold - saleOut;               // 팔렸는데 재고에서 안 빠진 수
    const noBuy = r.sold > 0 && r.ledger_in === 0;        // 산 기록(구매) 없이 팔림
    const minusStock = r.current_qty < 0;                 // 재고가 마이너스(오류)
    const emptySelling = r.current_qty <= 0 && r.sold > 0;// 재고 0인데 계속 팔림
    const issue = noBuy || minusStock || emptySelling || Math.abs(notSubtracted) > 0;
    return { ...r, nonsale, saleOut, notSubtracted, noBuy, minusStock, emptySelling, issue };
  }), [rows]);

  const kpi = useMemo(() => {
    const sold = enriched.reduce((s, r) => s + r.sold, 0);
    const out = enriched.reduce((s, r) => s + r.saleOut, 0); // 판매 출고만 — 협찬 등은 nonsale 로 따로
    const nonsale = enriched.reduce((s, r) => s + r.nonsale, 0);
    const adj = enriched.reduce((s, r) => s + r.ledger_adj, 0);
    const noBuy = enriched.filter((r) => r.noBuy);
    const minus = enriched.filter((r) => r.minusStock);
    return {
      sold, out, nonsale, adj,
      coverage: sold > 0 ? Math.round((out / sold) * 1000) / 10 : (out > 0 ? 100 : 0),
      noBuyCount: noBuy.length, noBuySold: noBuy.reduce((s, r) => s + r.sold, 0),
      minusCount: minus.length,
    };
  }, [enriched]);

  const shown = useMemo(() => {
    const s = q.trim();
    let arr = enriched.filter((r) => (!s || matchKoQuery(`${r.name} ${r.sku || ""}`, s)) && (!issuesOnly || r.issue));
    arr = [...arr].sort((a, b) =>
      sort === "gap" ? Math.abs(b.notSubtracted) - Math.abs(a.notSubtracted)
      : sort === "stock" ? a.current_qty - b.current_qty
      : b.sold - a.sold);
    return arr;
  }, [enriched, q, issuesOnly, sort]);

  const setPreset = (f: string, t: string) => { setFrom(f); setTo(t); };
  // 날짜 축 안내(S6) — 소매 온라인 출고는 처리한 날(④ 출고, KST), 매출은 주문일. 주말·휴일 주문은 다음 처리일에 빠지므로
  //  하루·며칠 단위로는 '안 빠진 판매'가 생겼다 없어진다. 도매는 원장 차감일 = 판매일이라 어긋나지 않는다.
  const spanDays = from && to ? Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400e3) + 1 : 0;
  const retailAxis = channel === "소매" || channel === "전체";
  const shortSpan = retailAxis && spanDays > 0 && spanDays < 7;
  const beyondSales = retailAxis && !!salesMax && !!to && to > salesMax;

  return (
    <div className="b2b-container">
      <header className="b2b-page-head">
        <div>
          <h1 className="b2b-page-title">재고 대사</h1>
        </div>
        {/* 프로모션 풀은 판매 소스가 없어 대사 의미가 없다(RPC 도 전사 판매로 오탐 — 검증 확정) → 제외.
            도매·도매 대량 판매는 원장 차감과 같은 규칙(발주 전량 · 첫 발송일 · 세트 전개, 132) */}
        <div className="b2b-page-actions"><ChannelFilter value={channel} onChange={setChannel} exclude={["프로모션"]} /></div>
      </header>

      {/* 기간 */}
      <div className="sm-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <div className="sm-tabs" style={{ margin: 0 }}>
          <button className="sm-tab" onClick={() => setPreset(kstDay(0), kstDay(0))}>오늘</button>
          <button className="sm-tab" onClick={() => setPreset(kstDay(1), kstDay(1))}>어제</button>
          <button className="sm-tab" onClick={() => setPreset(kstDay(6), kstDay(0))}>최근 7일</button>
          <button className="sm-tab" onClick={() => setPreset(kstDay(29), kstDay(0))}>최근 30일</button>
        </div>
        <input type="date" className="b2b-input" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: "auto" }} title="시작일" />
        <span style={{ color: "var(--sm-text-light)" }}>~</span>
        <input type="date" className="b2b-input" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: "auto" }} title="끝일" />
      </div>
      <p className="sm-faint" style={{ fontSize: 12, margin: "-4px 0 12px" }}>
        팔린 수 = <strong>{channel === "도매" ? "발송완료 발주 전량(첫 발송일 · 대량 발주 제외)" : channel === "도매 대량" ? "대량 발주 발송완료 전량(첫 발송일)" : channel === "소매" ? "소매 매출" : "소매 매출 + 도매 발송완료 발주 전량"}</strong> · 세트는 낱개 환산 · 남은 재고 = 끝일 기준
        {retailAxis && <> · 소매 매출은 주문일, 소매 출고는 처리한 날</>}
        {/* 소매·전체 탭의 최신일 = 소매 매출만(API salesMaxScope 'retail') — 도매 매출 행은 발송일(오늘)로 들어와 소매 입력 지연을 가린다 */}
        {salesMax && <> · {retailAxis ? "소매 매출 입력" : "매출 입력"} <strong>~{salesMax}</strong>{beyondSales && " (그 뒤 소매 출고는 '안 빠진 판매'에 마이너스로 잡힘)"}</>}
        {salesMaxErr && <> · {retailAxis ? "소매 매출 입력" : "매출 입력"} 최신일 확인 못 함</>}
      </p>
      {!loading && !error && shortSpan && (
        <div className="sm-warn">기간이 {spanDays}일입니다. 짧은 기간에는 &apos;안 빠진 판매&apos;가 생겼다 없어집니다. <button type="button" className="b2b-link-btn" onClick={() => setPreset(kstDay(6), kstDay(0))}>최근 7일로 보기</button></div>
      )}

      {error && <div className="b2b-error">{error}{error.includes("051") ? " — supabase/migrations/132_reconcile_fix_ledger_check.sql 를 적용하세요." : ""}</div>}

      {loading ? <div className="b2b-loading">불러오는 중...</div> : (
        <>
          {/* 안내 배너 */}
          {kpi.sold > 0 && kpi.coverage < 90 && (
            <div style={{ padding: "12px 16px", borderRadius: 10, background: "var(--sm-warning-bg)", border: "1px solid var(--sm-warning)", marginBottom: 16, fontSize: 13, lineHeight: 1.6 }}>
              이 기간에 실제로 <strong>{qtyText(kpi.sold)}</strong>가 팔렸는데, 재고에서 빠진 건 <strong>{qtyText(kpi.out)}({kpi.coverage}%)</strong>뿐입니다.
            </div>
          )}

          <div className="b2b-dash-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", marginBottom: 16 }}>
            <div className="b2b-stat-card"><div className="b2b-stat-card-label">팔린 수(판매)</div><div className="b2b-stat-card-value b2b-money">{won(kpi.sold)}</div></div>
            <div className="b2b-stat-card"><div className="b2b-stat-card-label">재고에서 빠진 판매</div><div className="b2b-stat-card-value b2b-money" style={{ color: kpi.coverage < 90 ? "var(--sm-danger)" : "var(--sm-success)" }}>{won(kpi.out)} <span style={{ fontSize: 13 }}>({kpi.coverage}%)</span></div></div>
            <div className="b2b-stat-card"><div className="b2b-stat-card-label">산 기록 없이 팔린 품목</div><div className="b2b-stat-card-value" style={{ color: kpi.noBuyCount ? "var(--sm-danger)" : "var(--sm-black)" }}>{qtyText(kpi.noBuyCount)} <span className="sm-faint" style={{ fontSize: 12 }}>(판매 {won(kpi.noBuySold)})</span></div></div>
            <div className="b2b-stat-card"><div className="b2b-stat-card-label">재고 마이너스(오류)</div><div className="b2b-stat-card-value" style={{ color: kpi.minusCount ? "var(--sm-danger)" : "var(--sm-black)" }}>{qtyText(kpi.minusCount)}</div></div>
            <div className="b2b-stat-card"><div className="b2b-stat-card-label">협찬·기타 출고</div><div className="b2b-stat-card-value b2b-money">{won(kpi.nonsale)}</div></div>
            <div className="b2b-stat-card"><div className="b2b-stat-card-label">직접 맞춘 수(보정)</div><div className="b2b-stat-card-value b2b-money" style={{ color: "var(--sm-warning)" }}>{kpi.adj > 0 ? "+" : ""}{won(kpi.adj)}</div></div>
          </div>

          <section className="b2b-card">
            <div className="b2b-card-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <span className="b2b-card-title">품목별로 보기</span>
              <div className="sm-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--sm-text-mid)" }}>
                  <input type="checkbox" checked={issuesOnly} onChange={(e) => setIssuesOnly(e.target.checked)} /> 문제만 보기
                </label>
                <div className="sm-tabs" style={{ margin: 0 }}>
                  {([["sold", "많이 팔린 순"], ["gap", "안 빠진 순"], ["stock", "재고 적은 순"]] as const).map(([v, l]) => (
                    <button key={v} className={`sm-tab ${sort === v ? "is-active" : ""}`} onClick={() => setSort(v)}>{l}</button>
                  ))}
                </div>
                <input className="b2b-input" placeholder="품목·SKU 검색" aria-label="품목·SKU 검색" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 150 }} />
              </div>
            </div>
            <div className="b2b-table-wrap">
              <table className="b2b-table">
                <thead><tr>
                  <th>품목</th><th>코드</th>
                  <th className="num">남은 재고</th><th className="num">팔린 수</th>
                  <th className="num">산 수(구매)</th><th className="num">뺀 수(판매)</th><th className="num">협찬·기타</th><th className="num">직접 맞춤</th>
                  <th className="num">안 빠진 판매</th><th>확인</th>
                </tr></thead>
                <tbody>
                  {shown.length === 0 ? (
                    <tr><td colSpan={10}><div className="b2b-empty" style={{ padding: "20px 10px" }}>{q.trim() || issuesOnly ? <>조건에 맞는 품목이 없습니다.<div className="b2b-empty-action"><button className="b2b-btn-secondary" onClick={() => { setQ(""); setIssuesOnly(false); }}>조건 지우기</button></div></> : "품목이 없습니다."}</div></td></tr>
                  ) : shown.map((r) => (
                    <tr key={r.product_id}>
                      <td><strong>{r.name}</strong></td>
                      <td className="sm-faint" style={{ fontSize: 12 }}>{r.sku || "-"}</td>
                      <td className="num b2b-money" style={{ fontWeight: 600, color: r.current_qty < 0 ? "var(--sm-danger)" : undefined }}>{won(r.current_qty)}</td>
                      <td className="num b2b-money">{r.sold ? won(r.sold) : "-"}</td>
                      <td className="num b2b-money" style={{ color: r.ledger_in ? "var(--sm-success)" : "var(--sm-text-light)" }}>{r.ledger_in ? won(r.ledger_in) : "-"}</td>
                      <td className="num b2b-money" style={{ color: r.saleOut ? "var(--sm-info)" : "var(--sm-text-light)" }}>{r.saleOut ? won(r.saleOut) : "-"}</td>
                      <td className="num b2b-money" style={{ color: r.nonsale ? "var(--sm-text-mid)" : "var(--sm-text-light)" }}>{r.nonsale ? won(r.nonsale) : "-"}</td>
                      <td className="num b2b-money" style={{ color: r.ledger_adj ? "var(--sm-warning)" : "var(--sm-text-light)" }}>{r.ledger_adj ? (r.ledger_adj > 0 ? "+" : "") + won(r.ledger_adj) : "-"}</td>
                      <td className="num b2b-money" style={{ fontWeight: 600, color: r.notSubtracted > 0 ? "var(--sm-warning)" : r.notSubtracted < 0 ? "var(--sm-danger)" : "var(--sm-text-light)" }}>{r.notSubtracted ? (r.notSubtracted > 0 ? "+" : "") + won(r.notSubtracted) : "0"}</td>
                      <td>
                        <span className="sm-row" style={{ gap: 4, flexWrap: "wrap" }}>
                          {r.noBuy && <span className="b2b-status-pill" style={{ background: "var(--sm-danger-bg)", color: "var(--sm-danger)" }}>산 기록 없음</span>}
                          {r.minusStock && <span className="b2b-status-pill" style={{ background: "var(--sm-danger-bg)", color: "var(--sm-danger)" }}>재고 마이너스</span>}
                          {!r.minusStock && r.emptySelling && <span className="b2b-status-pill" style={{ background: "var(--sm-warning-bg)", color: "var(--sm-warning)" }}>재고 0인데 팔림</span>}
                          {!r.issue && <span className="sm-faint" style={{ fontSize: 12 }}>이상 없음</span>}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="sm-faint" style={{ fontSize: 12, marginTop: 8 }}><strong>안 빠진 판매</strong> = 팔린 수 − 뺀 수(판매)</p>
          </section>
        </>
      )}
    </div>
  );
}
