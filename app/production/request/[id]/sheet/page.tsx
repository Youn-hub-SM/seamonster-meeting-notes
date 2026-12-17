"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { UNREQUESTED_ITEM_MEMO, byPriority, toPriority, type ProductionRequest, type PrItem } from "@/app/lib/wholesale-production";
import { buildWeightTable, cleanWeightMemos, WEIGHT_MEMO_MAX, type ProdWeight } from "@/app/lib/production-weight";
import { useConfirm, useToast } from "@/app/components/Feedback";
import "./sheet.css";

// 생산 요청서(문서 보기, /production/request/[id]/sheet) — 요청 한 건을 제조사에 넘기는 A4 세로 한 장으로 보여 준다. 생산 요청 목록의 [요청서 보기]가 연다.
//  주소 끝을 'sheet' 로 고정한 이유: 마지막 칸이 동적이면 '아무값.png' 로 미들웨어(로그인 검사)를 건너뛴다(middleware.ts matcher 주석).
//  화면이 곧 인쇄 미리보기다([인쇄 / PDF 저장] = window.print). 열린 요청서(요청·진행중)는 문서 안에서
//  수량·비고·총중량 메모를 바로 고쳐 [변경 저장]으로 저장한다 — 품목 추가·삭제·우선순위·날짜는 목록의 [수정] 창에서.
//  담는 내용은 종전 엑셀 요청서와 같다: 내부 정보(요청자·담당·제목·용도)는 뺀다(대표 확정). '[요청서에 없음]' 자동 줄도 싣지 않는다.
//  총중량 표는 수정 창과 같은 함수(production-weight.ts)로 계산하고, 품목 표와 열 폭을 따로 잡는다
//  (엑셀에서는 품목 표의 좁은 '단위' 열에 총중량 값을 맞추느라 글씨가 줄어 보였다 — 2026-12-17 대표).

const LOAD_FAIL = "요청서를 불러오지 못했습니다.";
const SAVE_FAIL = "변경을 저장하지 못했습니다. [변경 저장]을 다시 누르세요.";
const todayKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const fmtQty = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 }); // 요청 수량은 소수 둘째 자리까지(104)
const isAuto = (it: PrItem) => (Number(it.requested_qty) || 0) <= 0 && it.memo === UNREQUESTED_ITEM_MEMO;
const noteOf = (it: PrItem) => (it.memo || "").replace(UNREQUESTED_ITEM_MEMO, "").trim(); // 자동 줄 표식은 제조사 비고에 찍지 않는다
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " "); // 비고·메모는 한 줄 글이다 — 칸은 길이에 맞춰 늘어나되(줄바꿈 표시) 줄바꿈 문자는 넣지 않는다
const itemName = (it: PrItem) => (it.spec && !it.name.includes(it.spec) ? `${it.name} ${it.spec}` : it.name);
const sameMemos = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};

export default function RequestSheetPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [req, setReq] = useState<ProductionRequest | null>(null);
  const [weights, setWeights] = useState<Map<string, ProdWeight>>(new Map());
  const [qtys, setQtys] = useState<Record<string, string>>({});       // 품목 id → 수량 입력값
  const [notes, setNotes] = useState<Record<string, string>>({});     // 품목 id → 비고
  const [wMemos, setWMemos] = useState<Record<string, string>>({});   // 총중량 표 줄 키 → 메모
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false); // [변경 저장]을 누른 뒤에만 빈 수량 칸을 빨갛게

  // 서버에서 받은 요청서로 입력값을 다시 채운다(처음 열 때·저장 뒤)
  const apply = useCallback((r: ProductionRequest) => {
    setReq(r);
    setQtys(Object.fromEntries(r.items.map((it) => [it.id, String(it.requested_qty)])));
    setNotes(Object.fromEntries(r.items.map((it) => [it.id, noteOf(it)])));
    setWMemos({ ...(r.weight_memos || {}) });
    setChecked(false);
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true); setError("");
    try {
      const j = await (await fetch(`/api/production/requests/${id}`, { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error || LOAD_FAIL);
      const r = j.request as ProductionRequest;
      // 품목의 속성·중량 3단 — 다 읽은 뒤에만 총중량 표를 그린다(읽기 전의 문자열 폴백은 줄 묶음이 달라 메모가 엉뚱한 줄에 붙는다)
      const ids = [...new Set(r.items.map((it) => it.product_id))];
      const wj = await (await fetch("/api/production/weights", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) })).json();
      if (!wj.ok) throw new Error(wj.error || LOAD_FAIL);
      const map = new Map<string, ProdWeight>();
      // 마스터에 없는 품목은 빈 값으로 둔다(이름·규격에서 읽는다)
      for (const pid of ids) map.set(pid, (wj.weights?.[pid] as ProdWeight | undefined) ?? { attrs: "", ow: null, pw: null, sw: null });
      setWeights(map);
      apply(r);
    } catch (e) { setError(e instanceof Error ? e.message : LOAD_FAIL); }
    setLoading(false);
  }, [id, apply]);
  useEffect(() => { void load(); }, [load]);

  // 문서에 싣는 품목 — 요청 수량이 있는 줄만. 제조사 요청서에 우선순위가 하나라도 있으면 그 순서로, 맨 앞에 [우선순위] 열.
  //  저장된 수량 기준으로 고른다(입력 중에 줄이 사라지지 않게).
  const hasPriority = !!req && req.purpose === "재고 보충" && req.items.some((it) => (Number(it.requested_qty) || 0) > 0 && it.priority != null);
  const shown = useMemo(() => {
    if (!req) return [];
    const requested = req.items.filter((it) => (Number(it.requested_qty) || 0) > 0);
    return hasPriority ? byPriority(requested) : requested;
  }, [req, hasPriority]);

  const editable = !!req && (req.status === "요청" || req.status === "진행중");
  const memoCol = !!req && req.weight_memos !== undefined; // 칸이 아직 없는 DB(177 미적용)면 메모는 손으로 적는 빈 칸으로만
  const totalQty = shown.reduce((s, it) => s + (Number(qtys[it.id]) || 0), 0);
  const table = useMemo(
    () => buildWeightTable(shown.map((it) => ({ product_id: it.product_id, name: it.name, spec: it.spec, requested_qty: Number(qtys[it.id]) || 0 })), weights),
    [shown, qtys, weights]);

  // 바뀐 것만 보낸다 — 안 바뀐 칸을 보내면 수정 알림이 나간다
  const itemsDirty = shown.some((it) => Number(qtys[it.id]) !== Number(it.requested_qty) || (notes[it.id] ?? "").trim() !== noteOf(it));
  const rowKeys = table.rows.map((w) => w.key);
  const nextMemos = cleanWeightMemos(wMemos, rowKeys);
  const memosDirty = memoCol && !sameMemos(nextMemos, cleanWeightMemos(req?.weight_memos || {}, rowKeys));
  const dirty = editable && (itemsDirty || memosDirty);

  // 저장하지 않고 창을 닫거나 새로고침하면 브라우저가 한 번 묻는다
  useEffect(() => {
    if (!dirty) return;
    const h = (ev: BeforeUnloadEvent) => { ev.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  async function leave(e: React.MouseEvent) {
    if (!dirty) return;
    e.preventDefault();
    if (await confirm({ title: "저장하지 않은 변경이 있습니다", body: "나가면 고친 내용이 사라집니다.", action: "저장하지 않고 나가기" })) router.push("/production/request");
  }

  async function save() {
    if (!req || !dirty || busy) return;
    setChecked(true);
    if (shown.some((it) => !(Number(qtys[it.id]) > 0))) { setError("수량을 입력하세요"); return; }
    const payload: Record<string, unknown> = {};
    if (itemsDirty) {
      // 품목은 전체 교체 방식이라 문서에 안 보이는 줄까지 모두 보낸다([수정] 창과 같은 모양·같은 순서).
      //  자동 줄은 수량 0 그대로 — 서버가 표식을 지킨다. 우선순위는 받은 값 그대로 돌려보낸다(안 보내면 지워진다).
      payload.items = (req.purpose === "재고 보충" ? byPriority(req.items) : req.items).map((it) => ({
        id: it.id,
        product_id: it.product_id,
        requested_qty: isAuto(it) ? 0 : Math.round((Number(qtys[it.id]) || 0) * 100) / 100,
        memo: isAuto(it) ? undefined : ((notes[it.id] ?? "").trim() || undefined),
        priority: req.purpose === "재고 보충" ? toPriority(it.priority) : null,
      }));
    }
    if (memosDirty) payload.weight_memos = nextMemos;
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/production/requests/${req.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const j = await res.json();
      if (!j.ok) {
        const msg = j.error || SAVE_FAIL;
        // 409 = 그사이 완료·취소됨 — 새로 읽어 지금 상태(읽기 전용)를 보여 준다. load 가 오류 띠를 비우므로 글은 그 뒤에 건다
        if (res.status === 409) { await load(); setError(msg); return; }
        throw new Error(msg);
      }
      apply(j.request as ProductionRequest);
      toast.success("변경을 저장했습니다");
    } catch (e) { setError(e instanceof Error ? e.message : SAVE_FAIL); }
    finally { setBusy(false); }
  }

  return (
    <>
      {/* 용지와 본문 여백 — 이 화면이 떠 있는 동안에만 적용된다. 여백은 @page 가 맡으므로 화면용 .b2b-main 여백은 인쇄에서 빼고,
          앱 바탕(.app-shell 의 회색·화면 높이 채움)도 걷는다 — 안 걷으면 문서 아래 빈 자리가 회색으로 찍힌다 */}
      <style>{"@media print { @page { size: A4 portrait; margin: 14mm 12mm; } .b2b-main { padding: 0 !important; max-width: none !important; } .app-shell { min-height: 0 !important; background: none !important; } }"}</style>
      <header className="b2b-page-head no-print">
        <div>
          <h1 className="b2b-page-title">생산 요청서</h1>
        </div>
        <div className="b2b-page-actions">
          <Link prefetch={false} href="/production/request" className="b2b-btn-secondary" onClick={leave}>생산 요청 목록으로 돌아가기</Link>
          {editable && <button type="button" className={dirty ? "b2b-btn-primary" : "b2b-btn-secondary"} onClick={save} disabled={!dirty || busy}>{busy ? "저장 중..." : "변경 저장"}</button>}
          <button type="button" className={dirty ? "b2b-btn-secondary" : "b2b-btn-primary"} onClick={() => window.print()} disabled={loading || !req}>인쇄 / PDF 저장</button>
        </div>
      </header>

      {error && (
        <div className="b2b-error no-print" style={{ marginBottom: 12 }}>
          {error}{!req && <> <button type="button" className="b2b-link-btn" onClick={() => void load()} disabled={loading}>다시 불러오기</button></>}
        </div>
      )}

      {loading && !req ? (
        <div className="b2b-loading">불러오는 중...</div>
      ) : !req ? (
        error ? null : <div className="b2b-empty">요청서를 찾을 수 없습니다.</div>
      ) : (
        <section className="prs-paper voc-print">
          <h2 className="prs-title">생산 요청서</h2>
          <dl className="prs-meta">
            <div><dt>요청번호</dt><dd>{req.req_no || "-"}</dd></div>
            <div><dt>요청일</dt><dd>{req.request_date}</dd></div>
            <div><dt>생산마감일</dt><dd className="is-key">{req.due_date || "-"}</dd></div>
            <div><dt>발행일</dt><dd>{todayKst()}</dd></div>
          </dl>

          {/* 품목 표 — 비고는 제조사 참고 멘트, 작업완료는 손으로 체크하는 빈 칸 */}
          <div className="b2b-table-wrap">
            <table className="prs-table">
              <colgroup>
                {hasPriority && <col style={{ width: 76 }} />}
                <col />
                <col style={{ width: 96 }} />
                <col style={{ width: 60 }} />
                <col style={{ width: "27%" }} />
                <col style={{ width: 76 }} />
              </colgroup>
              <thead>
                <tr>{hasPriority && <th>우선순위</th>}<th>상품명</th><th>수량</th><th>단위</th><th>비고(제조사 참고)</th><th>작업완료</th></tr>
              </thead>
              <tbody>
                {shown.map((it) => {
                  const q = Number(qtys[it.id]);
                  return (
                    <tr key={it.id}>
                      {hasPriority && <td className="mid" style={{ fontWeight: 600 }}>{it.priority ?? ""}</td>}
                      <td>{itemName(it)}</td>
                      {editable ? (
                        <td className="num prs-edit">
                          <input type="number" min={0} step={0.01} className="prs-in num no-print" value={qtys[it.id] ?? ""} aria-label={`${it.name} 수량`} aria-invalid={checked && !(q > 0) ? true : undefined}
                            onChange={(e) => { setQtys((prev) => ({ ...prev, [it.id]: e.target.value })); if (checked) setError(""); /* 고치기 시작하면 오류 띠를 걷는다 — 아직 빈 칸은 빨간 테두리가 알린다 */ }} />
                          <span className="print-only">{q > 0 ? fmtQty(q) : ""}</span>
                        </td>
                      ) : <td className="num">{fmtQty(Number(it.requested_qty) || 0)}</td>}
                      <td className="mid">{it.unit || "개"}</td>
                      {editable ? (
                        <td className="prs-edit">
                          <textarea rows={1} className="prs-in no-print" maxLength={200} value={notes[it.id] ?? ""} aria-label={`${it.name} 비고`}
                            onChange={(e) => setNotes((prev) => ({ ...prev, [it.id]: oneLine(e.target.value) }))} />
                          <span className="print-only">{notes[it.id] ?? ""}</span>
                        </td>
                      ) : <td>{noteOf(it)}</td>}
                      <td />
                    </tr>
                  );
                })}
                <tr className="prs-sum">
                  <td colSpan={hasPriority ? 2 : 1}>합계</td>
                  <td className="num">{fmtQty(totalQty)}</td>
                  <td /><td /><td />
                </tr>
              </tbody>
            </table>
          </div>

          {/* 상품명·옵션별 총중량 — 제조사가 원료 준비량을 바로 가늠하는 표. 수량을 고치면 바로 다시 계산된다 */}
          {table.rows.length > 0 && (
            <>
              <h3 className="prs-h">상품명·옵션별 총중량 (kg)</h3>
              <div className="b2b-table-wrap">
                <table className="prs-table">
                  <colgroup>
                    <col />
                    <col style={{ width: 96 }} />
                    <col style={{ width: 200 }} />
                    <col style={{ width: "32%" }} />
                  </colgroup>
                  <thead>
                    <tr><th>상품명</th><th>옵션중량</th><th>총중량(kg)</th><th>메모</th></tr>
                  </thead>
                  <tbody>
                    {table.rows.map((w) => (
                      <tr key={w.key}>
                        <td>{w.base}</td>
                        <td className="mid">{w.wLabel}</td>
                        <td className="num">{w.text}</td>
                        {editable && memoCol ? (
                          <td className="prs-edit">
                            <textarea rows={1} className="prs-in no-print" maxLength={WEIGHT_MEMO_MAX} value={wMemos[w.key] || ""} aria-label={`${w.base} ${w.wLabel} 총중량 메모`}
                              onChange={(e) => setWMemos((prev) => ({ ...prev, [w.key]: oneLine(e.target.value) }))} />
                            <span className="print-only">{wMemos[w.key] || ""}</span>
                          </td>
                        ) : <td>{req.weight_memos?.[w.key] || ""}</td>}
                      </tr>
                    ))}
                    <tr className="prs-sum"><td>합계</td><td /><td className="num">{table.totalText}</td><td /></tr>
                  </tbody>
                </table>
              </div>
            </>
          )}
          {table.unknown > 0 && <p className="prs-note">* 중량을 인식하지 못한 품목 {table.unknown}건은 총중량 합계에서 빠져 있습니다.</p>}

          <div className="prs-sign">
            <div><span>발주자 확인</span><span className="prs-sign-line" /></div>
            <div><span>제조사 확인</span><span className="prs-sign-line" /></div>
          </div>
        </section>
      )}
    </>
  );
}
