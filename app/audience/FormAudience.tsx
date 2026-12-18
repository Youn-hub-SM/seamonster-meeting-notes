"use client";

// 오디언스 추출 — 탈리 신청자(2026-12-16 대표: 챌린지 신청자 가운데 사지 않은 사람에게 메시지를 보내려고).
//  고른 탈리 폼에 답한 사람이 대상이다. 조건 = 폼 · 신청일(그 번호로 처음 답한 날) · 신청 뒤 구매 여부.
//  이름·전화번호는 폼의 답에서 온다(신청만 하고 사지 않은 사람은 매출 원장에 없다) — 계산은 서버(app/lib/audience-form.ts).
//  검색·추출 기록, 엑셀 받기, 알림톡 보내기는 부모(page.tsx)와 같은 길을 쓴다(cond.mode = "form").
import { useMemo, useRef, useState } from "react";
import { useConfirm } from "@/app/components/Feedback";
import { Combobox, type ComboOption } from "@/app/b2b/orders/Combobox";
import { qty, won } from "@/app/lib/format";
import TallyExclude, { tallyText, type ExForm, type TallyStat } from "./TallyExclude";
import AlimtalkSend, { type SendRow } from "./AlimtalkSend";

const BUYS = [{ key: "", label: "전체" }, { key: "none", label: "없음" }, { key: "bought", label: "있음" }] as const;
type Buy = (typeof BUYS)[number]["key"];
type Cond = { form: ExForm | null; from: string; to: string; buy: Buy; excludeForms: ExForm[] };
const EMPTY: Cond = { form: null, from: "", to: "", buy: "", excludeForms: [] };
const toPayload = (c: Cond) => ({ mode: "form", form: c.form, from: c.from, to: c.to, buy: c.buy || undefined, excludeForms: c.excludeForms });
type Preview = { name: string; phone: string; applied: string; orders: number; amount: number; last_buy: string | null };
type Result = { count: number; people: number; buyers: number; responses: number; noPhone: number; summary: string; preview: Preview[]; cond: Cond; tally?: TallyStat | null };

export default function FormAudience({ download, onLogged, exporting, canSend, sends }: { download: (payload: unknown) => Promise<void>; onLogged: () => void; exporting: boolean; canSend: boolean; sends: SendRow[] | null }) {
  const confirm = useConfirm();
  const [cond, setCond] = useState<Cond>(EMPTY);
  const [result, setResult] = useState<Result | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [forms, setForms] = useState<ExForm[] | null>(null); // 폼 칸을 처음 누를 때 한 번 읽는다
  const [formsError, setFormsError] = useState("");
  const asked = useRef(false);

  const set = <K extends keyof Cond>(k: K, v: Cond[K]) => setCond((c) => ({ ...c, [k]: v }));
  const isEmpty = JSON.stringify(cond) === JSON.stringify(EMPTY);
  const busy = searching || exporting;

  const loadForms = () => {
    if (asked.current) return;
    asked.current = true;
    fetch("/api/audience?forms=1", { cache: "no-store" }).then((r) => r.json()).then((j) => {
      if (!j.ok) throw new Error(j.error);
      setForms(j.forms || []); setFormsError("");
    }).catch((e) => { asked.current = false; setFormsError(e instanceof Error ? e.message : "탈리 폼 목록을 불러오지 못했습니다."); });
  };
  const options: ComboOption[] = useMemo(() => (forms || []).map((f) => ({ id: f.id, label: f.name })), [forms]);

  const search = async () => {
    setError("");
    if (!cond.form) { setError("탈리 폼을 고르세요."); return; }
    setSearching(true);
    try {
      const j = await (await fetch("/api/audience", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "search", cond: toPayload(cond) }) })).json();
      if (!j.ok) throw new Error(j.error);
      setResult({ ...j, cond });
      onLogged();
    } catch (e) { setResult(null); setError(e instanceof Error ? e.message : "신청자를 찾지 못했습니다."); }
    finally { setSearching(false); }
  };
  const exportXlsx = async () => {
    if (!result) return;
    if (!(await confirm({ title: "엑셀 내려받기", body: `${qty(result.count)}명의 이름과 전화번호가 든 엑셀을 내려받습니다. 추출 기록에 남습니다.`, action: "엑셀 내려받기", danger: false }))) return;
    await download(toPayload(result.cond));
  };

  return (
    <>
      <section className="b2b-form-section">
        {error && <div className="b2b-error" style={{ marginBottom: "var(--sm-space-4)" }}>{error}</div>}
        <div className="aud-form">
          <div className="b2b-field aud-wide" onFocusCapture={loadForms} onPointerDownCapture={loadForms}>
            <span className="b2b-field-label">탈리 폼</span>
            {formsError && <div className="b2b-error">{formsError}</div>}
            <Combobox value={cond.form?.name || ""} options={options} onSelect={(o) => set("form", { id: o.id, name: o.label })}
              ariaLabel="탈리 폼 검색" placeholder="탈리 폼 검색" emptyText={forms ? "일치하는 폼이 없습니다" : "폼을 불러오는 중..."} />
          </div>
          <div className="b2b-field">
            <span className="b2b-field-label">신청일</span>
            <div className="aud-range">
              <input type="date" className="b2b-input" value={cond.from} onChange={(e) => set("from", e.target.value)} aria-label="신청일 시작" />
              <span>~</span>
              <input type="date" className="b2b-input" value={cond.to} onChange={(e) => set("to", e.target.value)} aria-label="신청일 끝" />
            </div>
          </div>
          <div className="b2b-field">
            <span className="b2b-field-label">신청 뒤 구매</span>
            <div className="sm-tabs" role="group" aria-label="신청 뒤 구매">
              {BUYS.map((b) => (
                <button key={b.key} type="button" className={`sm-tab ${cond.buy === b.key ? "is-active" : ""}`} aria-pressed={cond.buy === b.key} onClick={() => set("buy", b.key)}>{b.label}</button>
              ))}
            </div>
          </div>
          <TallyExclude value={cond.excludeForms} onChange={(v) => set("excludeForms", v)} />
          <div className="aud-actions aud-wide">
            <button type="button" className="b2b-btn-primary" onClick={search} disabled={busy}>{searching ? "찾는 중" : "고객 찾기"}</button>
            <button type="button" className="b2b-btn-secondary" onClick={() => { setCond(EMPTY); setResult(null); setError(""); }} disabled={busy || (isEmpty && !result)}>조건 지우기</button>
          </div>
        </div>
      </section>

      {result && (
        <section className="b2b-form-section">
          <div className="aud-result-head">
            <span className="aud-count">{qty(result.count)}명</span>
            <span className="aud-count-sub">신청자 {qty(result.people)}명 · 신청 뒤 구매 {qty(result.buyers)}명 · 휴대폰 번호를 읽지 못한 응답 {qty(result.noPhone)}건 제외{tallyText(result.tally)}</span>
            <div className="aud-result-actions">
              {canSend && <AlimtalkSend payload={toPayload(result.cond)} count={result.count} summary={result.summary} sends={sends} disabled={busy} onSent={onLogged} />}
              <button type="button" className="b2b-btn-secondary" onClick={exportXlsx} disabled={busy || result.count === 0}>{exporting ? "만드는 중" : "엑셀 내려받기"}</button>
            </div>
          </div>
          <div className="aud-cond">{result.summary}</div>
          {!!result.tally?.noPhone && <div className="sm-warn" style={{ marginBottom: "var(--sm-space-3)" }}>전화번호를 찾지 못한 탈리 응답 {qty(result.tally.noPhone)}건은 빼지 못했습니다.</div>}
          {result.count === 0 ? <div className="b2b-empty">조건에 맞는 신청자가 없습니다.</div> : (
            <div className="b2b-table-wrap">
              <table className="b2b-table sm-list">
                <thead><tr><th>이름</th><th>전화번호</th><th className="mid">신청일</th><th className="num">신청 뒤 주문</th><th className="num">신청 뒤 구매 금액</th><th className="mid">마지막 구매일</th></tr></thead>
                <tbody>
                  {result.preview.map((p, i) => (
                    <tr key={i}>
                      <td>{p.name}</td><td className="sm-nowrap">{p.phone}</td><td className="sm-nowrap mid">{p.applied}</td>
                      <td className="num sm-nowrap">{qty(p.orders)}회</td><td className="num sm-nowrap">{won(p.amount)}원</td><td className="sm-nowrap mid">{p.last_buy || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
