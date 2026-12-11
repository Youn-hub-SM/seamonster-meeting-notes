"use client";

// 파도소리 상품마스터(파도소리 계정·관리자, 2026-10-20 관리자 전용 해제) — SKU · 품목 · 규격 · 원산지 · 비고 · 제품원가 · 판매가 · 재고관리 사용안함.
//  엑셀 추출 → 고쳐서 엑셀 업로드 → 변경 확인 → 적용(씨몬스터 상품 마스터와 같은 방식, ID 가 매칭 키).
//  바꾼 값은 히스토리 '변경'에 남는다. 입출고 기록이 있는 품목은 지울 수 없다(재고관리 사용안함으로 숨긴다).

import { useCallback, useEffect, useMemo, useState } from "react";
import { matchKoQuery, hangulInputValue } from "@/app/lib/hangul";
import { useEscClose } from "@/app/lib/use-esc";
import { ORIGINS, type FactoryProduct } from "@/app/lib/factory";

const won = (n: number | null) => (n == null ? "-" : `${Number(n).toLocaleString("ko-KR")}원`);

type ImportRow = Record<string, unknown>;
type ImportPreview = {
  summary: { creates: number; updates: number; unchanged: number; errors: number };
  creates: { name: string; row: ImportRow }[];
  updates: { id: string; name: string; changes: { label: string; from: string; to: string }[]; row: ImportRow }[];
  errors: { line: number; msg: string }[];
};

export default function FactoryProductsPage() {
  const [products, setProducts] = useState<FactoryProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [kw, setKw] = useState("");
  const [showOff, setShowOff] = useState(false);
  const [edit, setEdit] = useState<FactoryProduct | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const j = await (await fetch("/api/factory/products", { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error || "조회 실패");
      setProducts(j.products || []);
    } catch (e) { setError(e instanceof Error ? e.message : "조회 오류"); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const list = useMemo(() => {
    const q = kw.trim();
    // 재고관리 사용안함(지난 품목 포함)은 체크해야 보인다(2026-12-11) — 과거 기록에만 남은 품목이 목록을 덮지 않게
    return products.filter((p) => (showOff || p.stock_tracked) && (!q || matchKoQuery(`${p.name} ${p.spec || ""} ${p.sku} ${p.origin || ""} ${p.note || ""}`, q)));
  }, [products, kw, showOff]);

  async function handleImportFile(file: File) {
    setImporting(true); setError(""); setNotice("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/factory/products/import", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "파일 분석 실패");
      setPreview(j as ImportPreview);
    } catch (e) { setError(e instanceof Error ? e.message : "파일 분석 실패"); }
    setImporting(false);
  }

  async function applyImport() {
    if (!preview) return;
    setApplying(true); setError(""); setNotice("");
    try {
      const res = await fetch("/api/factory/products/import/apply", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ creates: preview.creates.map((c) => c.row), updates: preview.updates.map((u) => u.row) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok && !Array.isArray(j.errors)) throw new Error(j.error || "적용 실패");
      setPreview(null);
      await load();
      setNotice(`신규 ${j.created || 0}건 · 수정 ${j.updated || 0}건을 반영했습니다.`);
      if (j.errors && j.errors.length) setError(`일부 실패: ${j.errors.join("; ")}`);
    } catch (e) { setError(e instanceof Error ? e.message : "적용 실패"); }
    setApplying(false);
  }

  return (
    <div className="b2b-container fac-products">
      <header className="b2b-page-head">
        <div><h1 className="b2b-page-title">상품마스터</h1></div>
        <div className="b2b-page-actions">
          <a className="b2b-btn-secondary" href="/api/factory/products/export" title="전 품목을 엑셀로 내려받기(ID 포함, 고쳐서 다시 업로드)">엑셀 추출</a>
          <label className="b2b-btn-secondary fac-upload" title="추출한 엑셀을 고쳐 업로드 — 변경 내역 확인 후 반영">
            {importing ? "분석 중..." : "엑셀 업로드"}
            <input type="file" accept=".xlsx" hidden disabled={importing}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImportFile(f); e.target.value = ""; }} />
          </label>
          <button className="b2b-btn-primary" onClick={() => { setNotice(""); setEdit("new"); }}>품목 등록</button>
        </div>
      </header>

      {error && <div className="b2b-error">{error}</div>}
      {notice && <div className="sm-success">{notice}</div>}

      <div className="fac-toolbar">
        <label className="fac-check">
          <input type="checkbox" className="b2b-checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} />
          사용안함 포함
        </label>
        <input className="b2b-input fac-search" value={kw} onChange={(e) => setKw(hangulInputValue(e))} placeholder="품목·SKU 검색" />
      </div>

      {loading ? <div className="b2b-loading">불러오는 중...</div> : list.length === 0 ? (
        <div className="b2b-empty">{products.length === 0 ? "등록된 품목이 없습니다." : "조건에 맞는 품목이 없습니다."}</div>
      ) : (
        <div className="b2b-table-wrap">
          <table className="b2b-table is-responsive">
            <thead><tr>
              <th>SKU</th><th>품목</th><th>규격</th><th>원산지</th><th className="num">박스 중량</th><th className="num">제품원가(kg당)</th><th className="num">판매가</th><th>재고관리</th><th>비고</th><th></th>
            </tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} className={p.stock_tracked ? "" : "fac-row-off"}>
                  <td data-label="SKU" className="fac-sku">{p.sku}</td>
                  <td data-label="품목"><strong>{p.name}</strong></td>
                  <td data-label="규격">{p.spec || "-"}</td>
                  <td data-label="원산지">{p.origin || "-"}</td>
                  <td data-label="박스 중량" className="num">{p.box_kg == null ? "-" : `${Number(p.box_kg)}kg`}</td>
                  <td data-label="제품원가" className="num">{won(p.cost)}</td>
                  <td data-label="판매가" className="num">{won(p.price)}</td>
                  <td data-label="재고관리">
                    {p.stock_tracked ? "사용" : <span className="b2b-status-pill fac-pill-off">사용안함</span>}
                  </td>
                  <td data-label="비고" className="sm-faint">{p.note || "-"}</td>
                  <td className="actions"><button className="b2b-link-btn" onClick={() => { setNotice(""); setEdit(p); }}>수정</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {edit && (
        <ProductModal product={edit === "new" ? null : edit} onClose={() => setEdit(null)}
          onSaved={(msg) => { setEdit(null); setNotice(msg); load(); }} />
      )}
      {preview && (
        <ImportPreviewModal preview={preview} applying={applying} onApply={applyImport} onClose={() => setPreview(null)} />
      )}
    </div>
  );
}

// 엑셀 업로드 — 변경 확인(씨몬스터 상품 마스터와 같은 구성: 요약 → 변경(칸별 이전→이후) → 신규 → 오류)
function ImportPreviewModal({ preview, applying, onApply, onClose }: { preview: ImportPreview; applying: boolean; onApply: () => void; onClose: () => void }) {
  useEscClose(onClose, applying);
  const n = preview.summary.creates + preview.summary.updates;
  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720 }}>
        <div className="b2b-modal-head">
          <span className="b2b-modal-title">엑셀 업로드 — 변경 확인</span>
          <button className="b2b-modal-close" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="b2b-modal-body">
          <div className="fac-imp-sum">
            <span>신규 <strong className="fac-imp-new">{preview.summary.creates}</strong></span>
            <span>변경 <strong className="fac-imp-upd">{preview.summary.updates}</strong></span>
            <span className="sm-faint">동일 {preview.summary.unchanged}</span>
            {preview.summary.errors > 0 && <span className="fac-imp-err">오류 {preview.summary.errors}</span>}
          </div>

          {n === 0 && <div className="b2b-empty">반영할 변경이 없습니다.</div>}

          {preview.updates.length > 0 && (
            <section className="fac-imp-sec">
              <div className="b2b-field-label">변경 ({preview.updates.length})</div>
              {preview.updates.map((u) => (
                <div key={u.id} className="fac-imp-item">
                  <strong>{u.name}</strong>
                  <ul>
                    {u.changes.map((c, i) => (
                      <li key={i}>{c.label}: <span className="fac-imp-from">{c.from}</span> → <strong>{c.to}</strong></li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}

          {preview.creates.length > 0 && (
            <section className="fac-imp-sec">
              <div className="b2b-field-label">신규 ({preview.creates.length})</div>
              <ul className="fac-imp-list">
                {preview.creates.map((c, i) => <li key={i}>{c.name} <span className="fac-sub">{String(c.row.sku ?? "")}</span></li>)}
              </ul>
            </section>
          )}

          {preview.errors.length > 0 && (
            <section className="fac-imp-sec">
              <div className="b2b-field-label fac-imp-err">오류 ({preview.errors.length}) — 해당 행은 제외됩니다</div>
              <ul className="fac-imp-list fac-imp-err">
                {preview.errors.map((e, i) => <li key={i}>{e.line}행: {e.msg}</li>)}
              </ul>
            </section>
          )}
        </div>
        <div className="b2b-modal-foot">
          <span />
          <div className="b2b-modal-foot-right">
            <button className="b2b-btn-secondary" onClick={onClose} disabled={applying}>취소</button>
            <button className="b2b-btn-primary" onClick={onApply} disabled={applying || n === 0}>{applying ? "적용 중..." : `${n}건 적용`}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ProductModal({ product, onClose, onSaved }: { product: FactoryProduct | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const [f, setF] = useState({
    sku: product?.sku || "", name: product?.name || "", spec: product?.spec || "", origin: product?.origin || "", note: product?.note || "",
    cost: product?.cost == null ? "" : String(product.cost), price: product?.price == null ? "" : String(product.price),
    off: product ? !product.stock_tracked : false,
    box_kg: product?.box_kg == null ? "" : String(Number(product.box_kg)),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEscClose(onClose, saving);
  const set = (patch: Partial<typeof f>) => { setF((x) => ({ ...x, ...patch })); setError(""); };

  async function save() {
    if (!f.sku.trim()) { setError("SKU 를 입력하세요."); return; }
    if (!f.name.trim()) { setError("품목을 입력하세요."); return; }
    setSaving(true); setError("");
    try {
      const body = { sku: f.sku, name: f.name, spec: f.spec, origin: f.origin, note: f.note, cost: f.cost, price: f.price, stock_tracked: !f.off, box_kg: f.box_kg };
      const res = await fetch(product ? `/api/factory/products/${product.id}` : "/api/factory/products", {
        method: product ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "저장 실패");
      // warn = 규격 칸 DB 미적용(factory/006) — 규격만 빼고 저장됐다
      onSaved((product ? (j.unchanged ? "바뀐 내용이 없습니다." : "품목을 수정했습니다.") : "품목을 등록했습니다.") + (j.warn ? ` ${j.warn}` : ""));
    } catch (e) { setError(e instanceof Error ? e.message : "저장 실패"); }
    setSaving(false);
  }
  async function remove() {
    if (!product || !confirm(`${product.name} 품목을 삭제할까요?`)) return;
    setSaving(true); setError("");
    try {
      const res = await fetch(`/api/factory/products/${product.id}`, { method: "DELETE" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "삭제 실패");
      onSaved("품목을 삭제했습니다.");
    } catch (e) { setError(e instanceof Error ? e.message : "삭제 실패"); }
    setSaving(false);
  }

  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="b2b-modal-head">
          <span className="b2b-modal-title">{product ? "품목 수정" : "품목 등록"}</span>
          <button className="b2b-modal-close" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="b2b-modal-body">
          <label className="b2b-field">
            <span className="b2b-field-label">SKU</span>
            <input className="b2b-input" value={f.sku} onChange={(e) => set({ sku: e.target.value })} autoCapitalize="characters" spellCheck={false} />
          </label>
          <label className="b2b-field">
            <span className="b2b-field-label">품목</span>
            <input className="b2b-input" value={f.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <label className="b2b-field">
            <span className="b2b-field-label">규격</span>
            <input className="b2b-input" value={f.spec} onChange={(e) => set({ spec: e.target.value })} placeholder="150/200 · 블록 · IQF" />
          </label>
          <label className="b2b-field">
            <span className="b2b-field-label">원산지</span>
            {/* 선택 목록(2026-10-22 대표 지시). 목록에 없는 기존 값은 그대로 보이게 끼워 넣는다 */}
            <select className="b2b-input" value={f.origin} onChange={(e) => set({ origin: e.target.value })}>
              <option value="">선택</option>
              {(f.origin && !(ORIGINS as readonly string[]).includes(f.origin) ? [f.origin, ...ORIGINS] : [...ORIGINS]).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          <label className="b2b-field">
            <span className="b2b-field-label">비고</span>
            <input className="b2b-input" value={f.note} onChange={(e) => set({ note: e.target.value })} />
          </label>
          <label className="b2b-field">
            <span className="b2b-field-label">기본 박스 중량(kg)</span>
            <input className="b2b-input" type="number" inputMode="decimal" min={0} step="0.1" value={f.box_kg} onChange={(e) => set({ box_kg: e.target.value })} />
          </label>
          <div className="b2b-field-row">
            <label className="b2b-field">
              <span className="b2b-field-label">제품원가(원/kg)</span>
              <input className="b2b-input" type="number" inputMode="numeric" min={0} value={f.cost} onChange={(e) => set({ cost: e.target.value })} />
            </label>
            <label className="b2b-field">
              <span className="b2b-field-label">판매가(원)</span>
              <input className="b2b-input" type="number" inputMode="numeric" min={0} value={f.price} onChange={(e) => set({ price: e.target.value })} />
            </label>
          </div>
          <label className="fac-check">
            <input type="checkbox" className="b2b-checkbox" checked={f.off} onChange={(e) => set({ off: e.target.checked })} />
            재고관리 사용안함
          </label>
          {error && <div className="b2b-error">{error}</div>}
        </div>
        <div className="b2b-modal-foot">
          {product && <button className="b2b-btn-danger" onClick={remove} disabled={saving}>삭제</button>}
          <div className="b2b-modal-foot-right">
            <button className="b2b-btn-secondary" onClick={onClose} disabled={saving}>닫기</button>
            <button className="b2b-btn-primary" onClick={save} disabled={saving}>{saving ? "저장 중..." : "저장"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
