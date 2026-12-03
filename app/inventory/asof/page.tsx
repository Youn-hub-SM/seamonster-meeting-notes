"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { InventoryRow, InvChannelFilter } from "@/app/lib/inventory";
import { ChannelFilter } from "../ChannelTabs";
import { matchKoQuery } from "@/app/lib/hangul";
import { qty, qtyText, won, wonText } from "@/app/lib/format";
import ItemLabel from "@/app/components/ItemLabel";

const TODAY = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

export default function AsOfPage() {
  const [date, setDate] = useState(TODAY());
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState<InvChannelFilter>("전체");
  const [hideZero, setHideZero] = useState(true);

  const load = useCallback(async (d: string) => {
    setLoading(true); setError("");
    try {
      const cq = channel === "전체" ? "" : `&channel=${encodeURIComponent(channel)}`;
      const j = await (await fetch(`/api/inventory?asof=${d}${cq}`, { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error || "날짜별 재고를 불러오지 못했습니다. 새로고침하세요.");
      setRows(j.rows || []);
    } catch (e) { setError(e instanceof Error ? e.message : "날짜별 재고를 불러오지 못했습니다. 새로고침하세요."); }
    setLoading(false);
  }, [channel]);
  useEffect(() => { load(date); }, [load, date]);

  const shown = useMemo(() => {
    const q = search.trim();
    return rows.filter((r) => {
      if (hideZero && r.qty === 0) return false;
      if (q && !matchKoQuery(`${r.name} ${r.sku || ""}`, q)) return false;
      return true;
    });
  }, [rows, search, hideZero]);
  const totalValue = useMemo(() => shown.reduce((s, r) => s + r.value, 0), [shown]);

  return (
    <div className="b2b-container">
      <header className="b2b-page-head">
        <div><h1 className="b2b-page-title">날짜별 재고</h1></div>
      </header>
      {error && <div className="b2b-error">{error}</div>}

      <div className="sm-between" style={{ marginBottom: 12, gap: 10, flexWrap: "wrap" }}>
        <span className="sm-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="sm-faint" style={{ fontSize: 13 }}>기준일</span>
          <input className="b2b-input" type="date" value={date} max={TODAY()} onChange={(e) => setDate(e.target.value)} style={{ width: "auto" }} />
          <ChannelFilter value={channel} onChange={setChannel} style={{ marginLeft: 4 }} />
          <label className="sm-row" style={{ gap: 6, fontSize: 13, color: "var(--sm-text-mid)", marginLeft: 8 }}><input type="checkbox" checked={hideZero} onChange={(e) => setHideZero(e.target.checked)} /> 0 숨기기</label>
        </span>
        <input className="b2b-input" placeholder="품목·SKU 검색" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 220, maxWidth: "100%" }} />
      </div>

      {loading ? (
        <div className="b2b-loading">불러오는 중...</div>
      ) : (
        <>
          <p className="sm-faint" style={{ fontSize: 13, marginBottom: 8 }}>{date} 마감 기준 · 품목 {qtyText(shown.length, "종")} · 재고자산 <strong className="b2b-money">{wonText(totalValue)}</strong></p>
          {shown.length === 0 ? (
            <div className="b2b-empty">{rows.length === 0 ? "해당 날짜 기준 재고 기록이 없습니다." : <>조건에 맞는 품목이 없습니다.<div className="b2b-empty-action"><button className="b2b-btn-secondary" onClick={() => { setSearch(""); setHideZero(false); }}>조건 지우기</button></div></>}</div>
          ) : (
            <div className="b2b-table-wrap is-sticky-head">
              <table className="b2b-table">
                <thead><tr><th>품목</th><th>SKU</th><th className="num">수량</th><th className="num">재고자산(원)</th></tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.product_id}>
                      <td><ItemLabel name={r.name} spec={r.spec} /></td>
                      <td className="sm-faint">{r.sku || "-"}</td>
                      <td className="num b2b-money" style={{ fontWeight: 600 }}>{qty(r.qty)}{r.unit && r.unit !== "개" ? <span className="sm-faint"> {r.unit}</span> : null}</td>
                      <td className="num b2b-money">{won(r.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
