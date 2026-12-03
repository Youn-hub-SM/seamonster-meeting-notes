"use client";

import { useCallback, useEffect, useState } from "react";
import { useConfirm, useToast } from "@/app/components/Feedback";
import { qtyText } from "@/app/lib/format";

type Row = { id: string; txn_date: string; partner: string | null; order_no: string | null; qty: number; unit_amount: number | null };
type Hist = { id: string; created_at: string; actor: string | null; summary: string; reason: string; count: number; reverts: string | null };

const unitOf = (v: number | null) => (v == null ? 0 : Math.round(Number(v) || 0));
const amountOf = (unit: number, q: number) => Math.round(unit * Math.abs(Math.round(q * 100) / 100));
const won = (n: number) => Math.round(n).toLocaleString();
const dtKst = (iso: string) => {
  try { return new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(0, 16); }
  catch { return iso.slice(0, 16).replace("T", " "); }
};

// 매입 단가 수정 — 그 달 그 품목의 입고 기록 단가를 한 번에 고친다(원장을 고친다 — 결산·종합 리포트가 함께 따라온다).
//  사유 필수, 고칠 때마다 '원래 단가 → 새 단가'가 수정 기록에 남고 거기서 되돌릴 수 있다.
export default function PriceModal({ month, item, confirmed, onClose, onChanged }: {
  month: string;
  item: { product_id: string; name: string; spec: string | null };
  confirmed: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [hist, setHist] = useState<Hist[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [unit, setUnit] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState(false); // 빠진 값이 있는 채 [단가 적용]을 눌렀다 — 채울 때까지 빠진 것을 오류 띠로 보여 준다
  const [y, mm] = month.split("-");

  const load = useCallback(async (keepSel: boolean) => {
    try {
      const j = await (await fetch(`/api/inventory/quote/price?month=${month}&product_id=${encodeURIComponent(item.product_id)}`, { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error || "서버 오류");
      const rs: Row[] = j.rows || [];
      setRows(rs); setHist(j.history || []);
      if (!keepSel) setSel(new Set(rs.map((r) => r.id)));
      setError("");
    } catch (e) {
      setError(`입고 기록을 불러오지 못했습니다(${e instanceof Error ? e.message : "네트워크 오류"}). 창을 닫고 다시 여세요.`);
    }
  }, [month, item.product_id]);
  useEffect(() => { void load(false); }, [load]);

  const list = rows ?? [];
  const picked = list.filter((r) => sel.has(r.id));
  const newUnit = /^\d+$/.test(unit.trim()) ? Number(unit.trim()) : 0;
  const willChange = picked.filter((r) => unitOf(r.unit_amount) !== newUnit);
  const before = willChange.reduce((s, r) => s + amountOf(unitOf(r.unit_amount), r.qty), 0);
  const after = willChange.reduce((s, r) => s + amountOf(newUnit, r.qty), 0);
  const why = picked.length === 0 ? "고칠 입고 기록을 고르세요"
    : newUnit <= 0 ? "새 단가를 넣으세요"
    : willChange.length === 0 ? "고른 기록이 이미 그 단가입니다"
    : !reason.trim() ? "사유를 넣으세요" : "";
  const allOn = list.length > 0 && picked.length === list.length;
  const revertedIds = new Set(hist.map((h) => h.reverts).filter(Boolean) as string[]);

  async function post(body: Record<string, unknown>, done: (j: { changed: number; skipped: number }) => string) {
    if (busy) return;
    setBusy(true); setError(""); setAsked(false);
    try {
      const r = await fetch("/api/inventory/quote/price", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, product_id: item.product_id, ...body }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.ok) { setError(j?.error || "단가를 바꾸지 못했습니다(서버 오류). 다시 누르세요."); await load(true); return; }
      toast.success(done(j));
      setUnit(""); setReason("");
      await load(false);
      onChanged();
    } catch { setError("단가를 바꾸지 못했습니다(네트워크 오류). 연결을 확인한 뒤 다시 누르세요."); }
    finally { setBusy(false); }
  }
  // 빠진 값은 버튼 옆 글이 아니라, 눌렀을 때 창 안 오류 띠로 알린다(채우는 대로 다음 빠진 것으로 바뀌고, 다 채우면 사라진다)
  const apply = () => {
    if (why) { setError(""); setAsked(true); return; }
    void post({ ids: willChange.map((r) => r.id), unit_amount: newUnit, reason: reason.trim() },
      (j) => `입고 ${j.changed}건의 단가를 ${won(newUnit)}원으로 바꿨습니다`);
  };
  async function revert(h: Hist) {
    if (!(await confirm({ title: "단가 수정 되돌리기", body: `${dtKst(h.created_at)} 수정 전 단가로 돌아갑니다. 그 뒤에 다시 바뀐 기록은 그대로 둡니다.`, action: "되돌리기" }))) return;
    await post({ revert_id: h.id }, (j) => `입고 ${j.changed}건을 수정 전 단가로 되돌렸습니다${j.skipped ? ` (${j.skipped}건은 그 뒤에 바뀌어 그대로)` : ""}`);
  }

  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720 }}>
        <div className="b2b-modal-head">
          <span className="b2b-modal-title">{y}년 {mm}월 매입 단가 수정 · {item.name}{item.spec ? ` ${item.spec}` : ""}</span>
          <button className="b2b-modal-close" aria-label="닫기" onClick={onClose} disabled={busy}>✕</button>
        </div>
        <div className="b2b-modal-body">
          {confirmed && (
            <div className="sm-warn" style={{ marginBottom: 12 }}>
              이 달은 결산이 확정돼 있습니다. 단가를 바꾸면 확정본과 달라지고, [재확정]을 눌러야 확정본이 바뀝니다.
            </div>
          )}
          {rows === null && !error ? <div className="b2b-loading">불러오는 중...</div> : list.length === 0 && !error ? (
            <div className="b2b-empty">이 달에 이 품목의 매입 입고 기록이 없습니다.</div>
          ) : list.length > 0 && (
            <>
              <div className="b2b-table-wrap" style={{ flexShrink: 0, marginBottom: 12 }}>
                <table className="b2b-table">
                  <thead><tr>
                    <th style={{ width: 36 }}><input type="checkbox" aria-label="전체 선택" checked={allOn} disabled={busy}
                      onChange={() => setSel(allOn ? new Set() : new Set(list.map((r) => r.id)))} /></th>
                    <th>입고일</th><th>거래처</th><th className="num">수량</th><th className="num">지금 단가</th><th className="num">금액</th>
                  </tr></thead>
                  <tbody>
                    {list.map((r) => (
                      <tr key={r.id}>
                        <td><input type="checkbox" aria-label={`${r.txn_date} 입고 선택`} checked={sel.has(r.id)} disabled={busy}
                          onChange={() => setSel((p) => { const n = new Set(p); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /></td>
                        <td>{r.txn_date}</td>
                        <td>{r.partner || "-"}</td>
                        <td className="num b2b-money">{r.qty.toLocaleString()}</td>
                        <td className="num b2b-money">{unitOf(r.unit_amount) > 0 ? won(unitOf(r.unit_amount)) : <span style={{ color: "var(--sm-danger)" }}>없음</span>}</td>
                        <td className="num b2b-money">{won(amountOf(unitOf(r.unit_amount), r.qty))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="sm-row" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                <label className="sm-row" style={{ gap: 6, fontSize: 13, color: "var(--sm-text-mid)" }}>새 단가
                  <input className="b2b-input" type="number" min={1} value={unit} disabled={busy} onChange={(e) => setUnit(e.target.value)} placeholder="공급가액(원)" style={{ width: 140, textAlign: "right" }} /></label>
                <label className="sm-row" style={{ gap: 6, fontSize: 13, color: "var(--sm-text-mid)", flex: 1, minWidth: 240 }}>사유
                  <input className="b2b-input" type="text" maxLength={200} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="예: 11월 원물 가격 인상분 반영" style={{ flex: 1 }} /></label>
              </div>
              {newUnit > 0 && willChange.length > 0 && (
                <div style={{ marginTop: 10, fontSize: 13 }}>
                  입고 {qtyText(willChange.length, "건")} · 매입액 {won(before)}원 → <strong>{won(after)}원</strong>
                  {" "}<span style={{ color: after === before ? "var(--sm-text-light)" : "var(--sm-danger)" }}>({after >= before ? "+" : "-"}{won(Math.abs(after - before))}원)</span>
                </div>
              )}
            </>
          )}
          {hist.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <strong style={{ fontSize: 13 }}>수정 기록</strong>
              <div className="b2b-table-wrap" style={{ flexShrink: 0, marginTop: 6 }}>
                <table className="b2b-table">
                  <tbody>
                    {hist.map((h) => (
                      <tr key={h.id}>
                        <td className="sm-faint" style={{ fontSize: 12, whiteSpace: "nowrap", verticalAlign: "top" }}>{dtKst(h.created_at)}<br />{h.actor || "-"}</td>
                        <td style={{ fontSize: 13 }}>{h.summary}</td>
                        <td className="actions" style={{ verticalAlign: "top" }}>
                          {!h.reverts && !revertedIds.has(h.id) && (
                            <button className="b2b-btn-secondary" style={{ padding: "2px 10px", fontSize: 12 }} onClick={() => revert(h)} disabled={busy}>되돌리기</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {(error || (asked && why)) && <div className="b2b-error" style={{ marginTop: 10 }}>{error || why}</div>}
        </div>
        <div className="b2b-modal-foot">
          <span />
          <div className="b2b-modal-foot-right">
            <button className="b2b-btn-secondary" onClick={onClose} disabled={busy}>그만두기</button>
            <button className="b2b-btn-primary" onClick={apply} disabled={busy || list.length === 0}>{busy ? "적용 중..." : "단가 적용"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
