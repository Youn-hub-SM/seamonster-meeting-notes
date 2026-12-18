"use client";

// 파도소리 재고장 옮기기(관리자, 메뉴 없음 — 주소로만 연다. 2026-12-17 대표: 엑셀 재고장의 과거 기록을 같은 원장에).
//  변환해 둔 파일(재고장_이관.json)을 고르면 들어갈 양을 보여 주고, [넣기]를 누르면 품목 → 기록 순으로 나눠 보낸다.
//  이미 들어간 묶음은 서버가 건너뛴다 — 끊겨도 같은 파일로 다시 누르면 남은 것만 들어간다. [되돌리기] = 옮긴 기록 전부 지우기.

import { useCallback, useEffect, useRef, useState } from "react";

type MigFile = {
  version: number; source: string; made: string;
  summary: {
    products: number; tracked: number; rows: number; by_type: Record<string, number>; nokg_rows: number; first: string; last: string;
    live_lots: number; live_boxes: number; live_kg: number; live_nokg_boxes: number;
  };
  products: [string, string | null, string | null, number][];
  cols: string[];
  batches: { id: string; label: string; rows: (string | number | null)[][] }[];
};
type Status = { imported: number; ready: boolean };
const PENDING_018 = "DB 준비 전입니다 — supabase/migrations/factory/018_nokg_fast_stock_bulk_products.sql 을 적용하세요.";
const n = (v: number) => v.toLocaleString("ko-KR");
const PRODUCT_CHUNK = 500;
const ROW_CHUNK = 1500;

async function call(method: "POST" | "DELETE", body?: unknown) {
  const res = await fetch("/api/factory/migrate", { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.ok) throw new Error(j.error || "요청 실패");
  return j;
}

export default function FactoryMigratePage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [denied, setDenied] = useState(false);
  const [file, setFile] = useState<MigFile | null>(null);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState<"" | "read" | "run" | "undo">("");
  const [prog, setProg] = useState<{ label: string; done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const stop = useRef(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/factory/migrate", { cache: "no-store" });
      if (res.status === 403) { setDenied(true); return; }
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || "상태를 읽지 못했습니다.");
      setStatus({ imported: Number(j.imported) || 0, ready: !!j.ready });
    } catch (e) { setError(e instanceof Error ? e.message : "상태를 읽지 못했습니다."); }
  }, []);
  useEffect(() => { loadStatus(); }, [loadStatus]);

  async function pick(f: File) {
    setBusy("read"); setError(""); setNotice(""); setFile(null); setFileName(f.name);
    try {
      const j = JSON.parse(await f.text()) as MigFile;
      if (j.version !== 1 || !Array.isArray(j.products) || !Array.isArray(j.batches) || !Array.isArray(j.cols) || !j.summary) throw new Error("옮길 파일이 아닙니다.");
      setFile(j);
    } catch (e) { setError(e instanceof Error && e.message === "옮길 파일이 아닙니다." ? e.message : "파일을 읽을 수 없습니다."); }
    setBusy("");
  }

  async function run() {
    if (!file) return;
    if (!confirm(`기록 ${n(file.summary.rows)}건을 넣을까요?`)) return;
    setBusy("run"); setError(""); setNotice(""); stop.current = false;
    let created = 0, inserted = 0;
    try {
      // 1) 품목 — 없는 것만 만들어지고, 보낸 순서대로 번호가 돌아온다
      const ids: string[] = [];
      for (let i = 0; i < file.products.length; i += PRODUCT_CHUNK) {
        setProg({ label: "품목", done: i, total: file.products.length });
        const rows = file.products.slice(i, i + PRODUCT_CHUNK).map(([name, spec, origin, tracked]) => ({ name, spec, origin, stock_tracked: tracked === 1 }));
        const j = await call("POST", { op: "products", rows });
        ids.push(...(j.ids as string[]));
        created += Number(j.created) || 0;
      }
      // 2) 기록 — 묶음을 쪼개지 않고 몇 개씩 모아 보낸다
      const keys = file.cols.map((c) => (c === "p" ? "product_id" : c));
      const pAt = file.cols.indexOf("p");
      let sent = 0;
      for (let i = 0; i < file.batches.length;) {
        if (stop.current) throw new Error("멈췄습니다. 다시 누르면 남은 것부터 이어집니다.");
        const group: { id: string; rows: Record<string, unknown>[] }[] = [];
        let size = 0;
        while (i < file.batches.length && (group.length === 0 || size + file.batches[i].rows.length <= ROW_CHUNK)) {
          const b = file.batches[i++];
          group.push({ id: b.id, rows: b.rows.map((r) => Object.fromEntries(r.map((v, k) => [keys[k], k === pAt ? ids[Number(v)] : v]))) });
          size += b.rows.length;
        }
        setProg({ label: "기록", done: sent, total: file.summary.rows });
        const j = await call("POST", { op: "txns", batches: group });
        for (const d of j.done as { count: number }[]) inserted += Number(d.count) || 0;
        sent += size;
      }
      setNotice(`새 품목 ${n(created)}개 · 기록 ${n(inserted)}건을 넣었습니다.`);
    } catch (e) {
      setError(`${e instanceof Error ? e.message : "넣지 못했습니다."}${inserted ? ` (이번에 ${n(inserted)}건까지 들어감)` : ""}`);
    }
    setProg(null); setBusy("");
    loadStatus();
  }

  async function undo() {
    if (!status?.imported) return;
    if (!confirm(`옮긴 기록 ${n(status.imported)}건을 모두 지울까요? 화면에서 적은 기록은 남습니다.`)) return;
    setBusy("undo"); setError(""); setNotice("");
    try {
      const j = await call("DELETE");
      setNotice(`옮긴 기록 ${n(Number(j.count) || 0)}건을 지웠습니다.`);
    } catch (e) { setError(e instanceof Error ? e.message : "되돌리지 못했습니다."); }
    setBusy("");
    loadStatus();
  }

  if (denied) return <div className="b2b-container"><div className="b2b-empty">관리자만 쓸 수 있습니다.</div></div>;
  const s = file?.summary;
  return (
    <div className="b2b-container fac-migrate">
      <header className="b2b-page-head">
        <div><h1 className="b2b-page-title">재고장 옮기기</h1></div>
        <div className="b2b-page-actions">
          <label className="b2b-btn-secondary fac-upload">
            {busy === "read" ? "읽는 중..." : "파일 고르기"}
            <input type="file" accept=".json,application/json" hidden disabled={!!busy}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ""; }} />
          </label>
          <button className="b2b-btn-primary" onClick={run} disabled={!file || !!busy || status?.ready === false}>{busy === "run" ? "넣는 중..." : "넣기"}</button>
        </div>
      </header>

      {status && !status.ready && <div className="b2b-error">{PENDING_018}</div>}
      {error && <div className="b2b-error">{error}</div>}
      {notice && <div className="sm-success">{notice}</div>}

      <div className="b2b-dash-grid fac-cards">
        <div className="b2b-stat-card">
          <div className="b2b-stat-card-label">옮겨진 기록</div>
          <div className="b2b-stat-card-value">{status ? `${n(status.imported)}건` : "-"}</div>
        </div>
        {s && (
          <>
            <div className="b2b-stat-card">
              <div className="b2b-stat-card-label">파일의 기록</div>
              <div className="b2b-stat-card-value">{n(s.rows)}건</div>
              <div className="b2b-stat-card-hint">{s.first} ~ {s.last}</div>
            </div>
            <div className="b2b-stat-card">
              <div className="b2b-stat-card-label">품목</div>
              <div className="b2b-stat-card-value">{n(s.products)}개</div>
              <div className="b2b-stat-card-hint">사용 {n(s.tracked)} · 사용안함 {n(s.products - s.tracked)}</div>
            </div>
            <div className="b2b-stat-card">
              <div className="b2b-stat-card-label">넣은 뒤 남는 재고</div>
              <div className="b2b-stat-card-value">{n(s.live_kg)}kg</div>
              <div className="b2b-stat-card-hint">{n(s.live_lots)}줄 · {n(s.live_boxes)}박스 · 중량 없음 {n(s.live_nokg_boxes)}박스</div>
            </div>
          </>
        )}
      </div>

      {prog && (
        <div className="fac-mig-prog" role="status">
          <div className="fac-mig-bar"><span style={{ width: `${Math.min(100, Math.round((prog.done / Math.max(1, prog.total)) * 100))}%` }} /></div>
          <span className="fac-sub">{prog.label} {n(prog.done)} / {n(prog.total)}</span>
          <button type="button" className="b2b-link-btn" onClick={() => { stop.current = true; }}>멈춤</button>
        </div>
      )}

      {s && (
        <div className="b2b-table-wrap">
          <table className="b2b-table fac-table">
            <thead><tr><th>{fileName}</th><th className="num">건</th></tr></thead>
            <tbody>
              <tr><td>입고</td><td className="num fac-num">{n(s.by_type["입고"] || 0)}</td></tr>
              <tr><td>출고</td><td className="num fac-num">{n(s.by_type["출고"] || 0)}</td></tr>
              <tr><td>조정</td><td className="num fac-num">{n(s.by_type["조정"] || 0)}</td></tr>
              <tr><td>중량 없는 기록</td><td className="num fac-num">{n(s.nokg_rows)}</td></tr>
              <tr><td>묶음</td><td className="num fac-num">{n(file!.batches.length)}</td></tr>
            </tbody>
          </table>
        </div>
      )}

      {status && status.imported > 0 && (
        <div className="fac-mig-undo">
          <button className="b2b-btn-danger" onClick={undo} disabled={!!busy}>{busy === "undo" ? "지우는 중..." : "되돌리기"}</button>
        </div>
      )}
    </div>
  );
}
