"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import SalesReportPanel from "../SalesReportPanel";
import { won, wonText, qty, qtyText, dateShort, dateFull, dateTime, dateRange, itemText } from "@/app/lib/format";
import { useConfirm } from "@/app/components/Feedback";

type Preview = {
  ok: boolean; error?: string;
  summary?: { total_rows: number; valid: number; invalid: number; dup_in_file: number; dup_in_db: number; new_rows: number; revenue: number };
  date_range?: { from: string; to: string } | null;
  channels?: string[];
  sample?: { order_date: string; channel: string; order_id: string; product_name: string; sku_code: string; quantity: number; subtotal_amount: number }[];
  errors?: string[];
  dup_groups?: { order_date: string; channel: string; order_id: string; product_name: string; option_name: string; quantity: number; subtotal_amount: number; count: number }[];
  dup_group_count?: number;
  // default_period = 파일 날짜(기본) · month_period = 그 달 1일~말일(월 정산 대조용) — 교체 범위 버튼
  replace?: { period: { from: string; to: string } | null; default_period?: { from: string; to: string } | null; month_period?: { from: string; to: string } | null; widen?: boolean; blocked: string | null; scopes: ReplaceScopeView[]; skipped: string[]; outside: number; uncovered_keys?: string[] } | null;
  changed?: { count: number; examples: { channel: string; order_id: string; product_name: string; option_name: string; old_qty: number; old_amount: number; new_qty: number; new_amount: number }[] } | null;
};
// win_from/to = 실제로 지우는 날짜(기본 = 그 채널 파일 날짜) · uncovered = 파일에 그 채널 행이 없거나 지울 행보다 적은데 기존 행이 지워지는 날
//  (rows = 그날 지울 행, file_rows = 그날 파일 행)
type ReplaceScopeView = { channel: string; file_rows: number; file_from: string; file_to: string; win_from?: string; win_to?: string; short?: boolean; existing: number; to_delete: number; delete_amount: number; uncovered?: { date: string; rows: number; amount: number; file_rows?: number; partial?: boolean }[] };
type Batch = { id: string; filename: string; total_rows: number; inserted: number; skipped: number; uploaded_by: string | null; status: "active" | "reverted"; created_at: string; reverted_at: string | null; note?: string | null };
// replaceFrom/To = 미리보기가 계산한 교체 기간(빈칸이면 서버 기본값) — 적용은 이 값을 그대로 보낸다
// widen = 채널 파일 날짜 밖까지 교체 기간 전체로 지움(명시해야만)
type UploadOpts = { dupMode: "merge" | "separate"; replace: boolean; replaceFrom: string; replaceTo: string; widen: boolean };
const NO_OPTS: UploadOpts = { dupMode: "merge", replace: false, replaceFrom: "", replaceTo: "", widen: false };
const sameOpts = (a: UploadOpts, b: UploadOpts) => a.dupMode === b.dupMode && a.replace === b.replace && a.replaceFrom === b.replaceFrom && a.replaceTo === b.replaceTo && a.widen === b.widen;
// [생성 및 배포]가 미리보기에서 멈추는 까닭 — 사람이 미리보기를 보고 정해야 하는 것(오류 행 · 기존과 다른 행 · 파일 안 동일 라인 · 기간 교체 · 신규 행 없음).
//  보이는 미리보기에서 그때그때 만든다 — 옵션을 바꿔 다시 계산하면 사라진 까닭이 '적용 전 확인' 줄에 남지 않는다.
function holdWhy(pv: Preview, po: UploadOpts): string[] {
  const sm = pv.summary;
  const why: string[] = [];
  if (!sm || sm.new_rows === 0) why.push("적재할 신규 행이 없습니다");
  if (sm && sm.invalid > 0) why.push(`오류 행 ${qtyText(sm.invalid, "건")}`);
  if ((pv.changed?.count ?? 0) > 0) why.push(`기존과 다른 행 ${qtyText(pv.changed?.count ?? 0, "건")}`);
  if ((pv.dup_group_count ?? 0) > 0) why.push(`파일 안 동일 라인 ${qtyText(pv.dup_group_count ?? 0, "묶음")}`);
  if (po.replace) why.push("기간 교체");
  return why;
}


export default function SalesUploadPage() {
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"" | "preview" | "apply">("");
  const [applied, setApplied] = useState<{ inserted: number; skipped: number; deleted: number; total_after: number | null } | null>(null);
  const [opts, setOpts] = useState<UploadOpts>(NO_OPTS);
  // previewOpts = 지금 보이는 미리보기를 계산한 옵션 — 적용은 이 값으로만 보낸다. previewFailed = 마지막 미리보기 실패(보이는 숫자가 낡음)
  const [previewOpts, setPreviewOpts] = useState<UploadOpts | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [periodDraft, setPeriodDraft] = useState({ from: "", to: "" }); // 교체 기간 입력 중 값 — '다시 계산' 전엔 적용 막음
  const [skipInvalid, setSkipInvalid] = useState(false); // 오류 행 빼고 적용 — 오류가 있으면 이걸 골라야 적용된다
  const [confirmUncovered, setConfirmUncovered] = useState(false); // 파일 행이 없거나 적은 날의 기존 행 삭제 확인 — 미리보기마다 초기화
  const [future, setFuture] = useState<{ rows: number | null; max: string } | null>(null); // 원장에 오늘 이후 날짜 행
  const [err, setErr] = useState("");
  const [batches, setBatches] = useState<Batch[]>([]);
  const [reverting, setReverting] = useState("");
  const [batchErr, setBatchErr] = useState(false); // 이력 로드 실패 — '업로드 없음'과 구분
  const [applyNonce, setApplyNonce] = useState(0);   // 적용 성공마다 +1 → 인라인 리포트 패널 새로고침(재생성)
  // '수동 발송'일 때의 안내 창(2026-10-01 대표 요청): 적용 → 일일 매출 리포트 메일 발송 → 그 리포트 기준일의 '종합 리포트 생성' 안내 창(일일·주간·월간).
  const [reportPrompt, setReportPrompt] = useState<ReportItem[] | null>(null);
  // 2026-12-03 대표: 파일 선택 → [생성 및 배포]로 미리보기 → 적용. 리포트는 일일 매출 리포트 생성 → 발송 → 종합 리포트 생성 → 발송 순서로 돈다.
  //  기본이 자동이고 '수동 발송'을 체크한 때만 종전 흐름(매출 리포트 패널에서 확인 후 [메일 발송] → 종합 리포트 안내 창).
  // 2026-12-11 대표: 일일 매출 리포트와 일일 종합 리포트를 한 통으로 합쳤다(1단계 = 기준일 월~토). 그 날짜의 흐름은 일일 종합 리포트 생성 → 발송 두 단계뿐이고,
  //  기준일이 일요일(월요일에 올리는 금~일 매출)일 때만 종전대로 매출 리포트 생성 → 발송이 앞에 선다(plan.salesReport). 분석이 실패해 멈추면 [분석 없이 보내기]로 숫자와 표만 보낼 수 있다.
  //  '수동 발송'(월~토 기준일): [리포트 생성 시작]이 생성까지만 돈다(발송 단계 없음). 끝난 줄의 리포트 이름을 누르면 종합 리포트 화면이 열리고, 읽어 본 뒤 거기서 [메일 보내기].
  //   매출 리포트 미리보기와 안내 창은 일요일 기준일(금~일 매출 리포트를 따로 보내는 날)에만 남는다 — 그날은 종전 흐름 그대로.
  // 2026-12-06 대표: 적용 뒤 리포트가 바로 돌지 않는다 — '리포트 기준일'을 정하고 [리포트 생성 시작]을 눌러야 돈다.
  //  reportDate = 기준일(기본값 = 올린 파일의 마지막 날짜, defaultReportDate). plan = 그 날짜의 소매 매출과 이어서 만들 종합 리포트(/api/sales/report/plan).
  //  steps = 리포트 흐름의 단계. 화면에는 진행 표시(FlowProgress)로 나온다 — 시작 전에는 만들 리포트 이름, 도는 동안에는 지금 단계 한 줄과 막대, 끝나면 완료 줄 하나
  //  (2026-12-07 대표: 단계마다 두던 체크박스 줄은 직접 체크해야 하는 것처럼 보여 없앴다). 그 날짜에 소매 매출이 없으면 단계도 시작 버튼도 나오지 않는다.
  //  실패하면 거기서 멈추고 [다시 하기]로 그 단계부터 잇는다. 기준일을 바꾸면 새 기준일의 단계로 바뀐다. 사람이 골라야 하는 것이 있으면(holdWhy) 미리보기에서 멈춘다.
  const [manualSend, setManualSend] = useState(false);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [appliedManual, setAppliedManual] = useState(false); // 이번 적용을 수동 발송으로 했는가(적용 뒤 체크를 바꿔도 화면이 뒤바뀌지 않게)
  const [manualPanel, setManualPanel] = useState(false);     // 수동 발송을 종전 흐름(매출 리포트 패널 → 안내 창)으로 여는가 — 적용한 파일의 기준일이 일요일일 때만
  const [reportDate, setReportDate] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planErr, setPlanErr] = useState("");
  const planSeq = useRef(0);    // 기준일을 연달아 바꿀 때 늦게 온 응답을 버린다
  const flowLock = useRef(false); // 단계가 도는 중 — 버튼을 겹쳐 눌러도 메일이 두 번 나가지 않게
  const flow = useRef<{ base: string; rpt: SalesRpt | null }>({ base: "", rpt: null });
  const [flowT0, setFlowT0] = useState(0); // 이번 실행([리포트 생성 시작]·[다시 하기])이 시작된 시각 — 진행 표시의 지난 시간
  const flowBusy = !!steps && steps.some((c) => c.state === "run");
  const flowStarted = !!steps && steps.some((c) => c.state !== "wait");
  const planWhy = !plan ? "" : !plan.finished ? "아직 끝나지 않은 날짜입니다" : plan.rows === 0 ? "소매 매출이 없습니다" : "";

  function loadBatches() { setBatchErr(false); fetch("/api/sales/upload/batches").then((r) => r.json()).then((j) => { if (j.ok) setBatches(j.batches); else setBatchErr(true); }).catch(() => setBatchErr(true)); }
  function loadBounds() {
    fetch("/api/sales/bounds").then((r) => r.json()).then((j) => {
      setFuture(j?.ok && j.future_max ? { rows: j.future_rows ?? null, max: String(j.future_max) } : null);
    }).catch(() => {});
  }
  useEffect(() => { loadBatches(); loadBounds(); }, []);
  // 단계가 도는 동안 창을 닫으면 남은 단계가 돌지 않는다
  useEffect(() => {
    if (!flowBusy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [flowBusy]);

  // 한 단계 실행. 종합 리포트는 생성(POST /api/analyst)과 발송({ send, auto } — 같은 매출로 이미 보냈으면 건너뜀)을 따로 부른다.
  async function exec(c: Step): Promise<{ state: StepState; msg: string }> {
    const fail = (msg: string) => ({ state: "fail" as const, msg });
    const done = (msg = "") => ({ state: "done" as const, msg });
    const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json().catch(() => null));
    try {
      if (c.kind === "sg") {
        const b = flow.current.base;
        const j: SalesRpt | null = await fetch(`/api/sales/report/daily${b ? `?base=${b}` : ""}`).then((r) => r.json().catch(() => null));
        if (!j?.ok) return fail(j?.error || "리포트를 만들지 못했습니다");
        flow.current.rpt = j;
        return done();
      }
      if (c.kind === "ss") {
        const r = flow.current.rpt;
        if (!r) return fail("보낼 리포트가 없습니다");
        const j = await post("/api/sales/report/send", { report_type: r.report_type, base_date: r.base_date, subject: r.subject, text: r.text, html: r.html, period_start: r.period_start, period_end: r.period_end, recipients: [] });
        return j?.ok ? done() : fail(j?.error || "메일을 보내지 못했습니다");
      }
      const x = c.item;
      if (!x) return fail("대상이 없습니다");
      if (c.kind === "ag") {
        const j = await post("/api/analyst", { period: x.period, date: x.date });
        return j?.ok ? done() : fail(String(j?.error || "리포트를 만들지 못했습니다"));
      }
      const j = await post("/api/analyst", { period: x.period, date: x.date, send: true, auto: true });
      if (j?.ok && j.sent?.ok) return done();
      if (j?.ok && j.skipped) return { state: "skip", msg: String(j.skipped) };
      return fail(String(j?.error || "메일을 보내지 못했습니다"));
    } catch (e) { return fail((e as Error).message); }
  }
  async function runFlow(rows: Step[], from: number) {
    if (flowLock.current) return;
    flowLock.current = true;
    setFlowT0(Date.now());
    try {
      for (let i = from; i < rows.length; i++) {
        const put = (patch: Partial<Step>) => { rows = rows.map((c, k) => (k === i ? { ...c, ...patch } : c)); setSteps(rows); };
        put({ state: "run", msg: "" });
        const res = await exec(rows[i]);
        put(res);
        if (res.state === "fail") return; // 여기서 멈춘다 — [다시 하기]가 이 단계부터 잇는다
      }
    } finally { flowLock.current = false; }
  }
  // 리포트 기준일의 계획을 받아 단계 줄을 대기 상태로 깐다(아직 돌리지 않는다). 기준일을 바꾸면 앞서 돈 단계는 내려가고 새 기준일의 단계로 바뀐다.
  //  연도를 치는 도중의 값(0202-12-03 같은)은 묻지 않는다. genOnly = 수동 발송(생성 단계만 깐다).
  async function loadPlan(date: string, genOnly = appliedManual) {
    const seq = ++planSeq.current;
    setReportDate(date); setPlan(null); setPlanErr(""); setSteps(null);
    if (date < "2000") return;
    try {
      const j: (Plan & { ok: boolean; error?: string }) | null = await fetch(`/api/sales/report/plan?date=${encodeURIComponent(date)}`).then((r) => r.json().catch(() => null));
      if (seq !== planSeq.current) return;
      if (!j?.ok) { setPlanErr(j?.error || "기준일 매출을 확인하지 못했습니다"); return; }
      setPlan(j);
      const st = j.finished && j.rows > 0 ? planSteps(j, genOnly) : [];
      setSteps(st.length ? st : null);
    } catch (e) { if (seq === planSeq.current) setPlanErr((e as Error).message); }
  }
  // [리포트 생성 시작] — 기준일의 첫 단계부터 차례로 돌린다
  async function startFlow() {
    if (!plan || !steps || flowStarted) return;
    flow.current = { base: plan.date, rpt: null };
    await runFlow(steps, 0);
  }
  // [분석 없이 보내기] — AI 분석이 실패해 멈춘 일일 종합 리포트를 숫자와 표만으로 만들어 보낸다(2026-12-11 대표 결정).
  //  생성과 발송을 한 번에 끝내고(뒤따르는 발송 단계가 있으면 함께 닫는다), 남은 단계(말일의 월간)가 있으면 이어서 돌린다. 실패하면 그 단계에 그대로 멈춘다.
  async function sendPlain(rows: Step[], at: number) {
    const x = rows[at]?.item;
    if (flowLock.current || !x || rows[at].kind !== "ag" || x.period !== "daily") return;
    flowLock.current = true;
    setFlowT0(Date.now());
    const paired = rows[at + 1]?.kind === "as" && rows[at + 1].report === rows[at].report; // 수동 발송은 발송 단계가 없다
    let next = rows.map((c, k) => (k === at ? { ...c, state: "run" as StepState, msg: "" } : c));
    setSteps(next);
    let ok = false;
    try {
      const j = await fetch("/api/analyst", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ period: x.period, date: x.date, send: true, auto: true, noAi: true }) }).then((r) => r.json().catch(() => null));
      ok = !!j?.ok && (!!j.sent?.ok || !!j.skipped);
      // 완료 줄에 붙는 꼬리 — 분석 없이 나갔다는 것(수동 발송은 생성 단계뿐이라 발송까지 됐다는 것도)
      const sent: { state: StepState; msg: string } = j?.ok && j.skipped ? { state: "skip", msg: String(j.skipped) } : { state: "done", msg: "분석 없이" };
      next = next.map((c, k) => (k === at ? (ok ? { ...c, state: "done", msg: paired ? "" : j?.skipped ? String(j.skipped) : "분석 없이 발송" } : { ...c, state: "fail", msg: String(j?.error || "리포트를 보내지 못했습니다") }) : k === at + 1 && ok && paired ? { ...c, ...sent } : c));
    } catch (e) {
      next = next.map((c, k) => (k === at ? { ...c, state: "fail", msg: (e as Error).message } : c));
    } finally { flowLock.current = false; }
    setSteps(next);
    if (ok) await runFlow(next, at + (paired ? 2 : 1));
  }
  // '수동 발송'(일요일 기준일) — 일일 매출 리포트를 보낸 뒤 그 기준일의 종합 리포트 안내 창을 띄운다(만들 것이 없으면 띄우지 않는다)
  async function promptReports(base: string) {
    try {
      const j: (Plan & { ok: boolean; error?: string }) | null = await fetch(`/api/sales/report/plan?date=${encodeURIComponent(base)}`).then((r) => r.json().catch(() => null));
      if (!j?.ok) { setErr(j?.error || "종합 리포트 대상을 확인하지 못했습니다"); return; }
      if (j.items.length) setReportPrompt(j.items);
    } catch (e) { setErr((e as Error).message); }
  }

  async function revert(b: Batch) {
    setReverting(b.id); setErr("");
    try {
      // 확인창 숫자 = 실제로 지워질 행 — 이력의 신규 건수는 적용이 중간에 끊기면 실제와 다를 수 있어 서버가 센다
      const c = await fetch(`/api/sales/upload/revert?batch_id=${encodeURIComponent(b.id)}`).then((r) => r.json());
      if (!c.ok) { setErr(c.error || "되돌릴 행 수를 확인하지 못했습니다. 새로고침 뒤 다시 누르세요."); return; }
      const n = Number(c.rows) || 0;
      const diff = n !== b.inserted ? ` (이력 기록 ${qtyText(b.inserted, "건")}과 다름)` : "";
      const replaced = (b.note || "").includes("기간 교체") ? " 기간 교체로 지운 기존 행은 복구되지 않습니다 — 그 기간 매출이 줄어듭니다." : "";
      if (!(await confirm({ title: `'${b.filename}' 업로드 되돌리기`, body: `이 업로드로 추가된 ${qtyText(n, "건")}을 삭제합니다.${diff}${replaced} 되돌릴 수 없습니다.`, action: `${qtyText(n, "건")} 삭제` }))) return;
      const r = await fetch("/api/sales/upload/revert", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batch_id: b.id, expect_rows: n }) });
      const j = await r.json();
      if (!j.ok) setErr(j.error || "업로드를 되돌리지 못했습니다. [되돌리기]를 다시 누르세요.");
      loadBatches();
    } catch (e) { setErr((e as Error).message); }
    finally { setReverting(""); }
  }

  function pick(f: File | null) { setFile(f); setPreview(null); setApplied(null); setErr(""); setOpts(NO_OPTS); setPreviewOpts(null); setPreviewFailed(false); setPeriodDraft({ from: "", to: "" }); setSkipInvalid(false); setConfirmUncovered(false); }

  function formData(o: UploadOpts): FormData {
    const fd = new FormData(); fd.append("file", file as File);
    fd.append("dup_mode", o.dupMode);
    if (o.replace) {
      fd.append("replace", "1");
      if (o.widen) fd.append("replace_widen", "1");
      if (o.replaceFrom) fd.append("replace_from", o.replaceFrom);
      if (o.replaceTo) fd.append("replace_to", o.replaceTo);
    }
    return fd;
  }

  // 옵션을 바꾸면 미리보기를 다시 계산 — 적용은 미리보기를 계산한 옵션(previewOpts)으로만 보낸다.
  //  다시 계산이 실패하면 예전 미리보기는 남기되 낡음으로 표시하고 적용을 막는다(옵션과 숫자가 다른 채 적용 금지).
  function changeOpts(next: UploadOpts) { setOpts(next); setPeriodDraft({ from: next.replaceFrom, to: next.replaceTo }); if (preview) doPreview(next); }
  function restorePreviewOpts() { if (!previewOpts) return; setOpts(previewOpts); setPeriodDraft({ from: previewOpts.replaceFrom, to: previewOpts.replaceTo }); setPreviewFailed(false); setErr(""); }

  async function doPreview(o: UploadOpts = opts): Promise<{ pv: Preview; po: UploadOpts } | null> {
    if (!file) return null;
    let out: { pv: Preview; po: UploadOpts } | null = null;
    setBusy("preview"); setErr(""); setApplied(null); setConfirmUncovered(false);
    try {
      const fd = formData(o);
      const r = await fetch("/api/sales/upload/preview", { method: "POST", body: fd });
      const j: Preview = await r.json();
      if (!j.ok) { setErr(j.error || "미리보기를 만들지 못했습니다. 파일을 확인하고 [생성 및 배포]를 다시 누르세요."); setPreviewFailed(true); }
      else {
        setPreview(j); setPreviewFailed(false);
        // 서버가 정한(또는 받은) 교체 기간을 옵션·입력칸에 맞춘다 — 적용은 이 기간으로만
        const p = o.replace ? j.replace?.period : null;
        const synced = { ...o, replaceFrom: p?.from ?? "", replaceTo: p?.to ?? "" };
        setOpts(synced); setPreviewOpts(synced); setPeriodDraft({ from: synced.replaceFrom, to: synced.replaceTo });
        out = { pv: j, po: synced };
      }
    } catch (e) { setErr((e as Error).message); setPreviewFailed(true); }
    finally { setBusy(""); }
    return out;
  }

  // [생성 및 배포] — 미리보기를 만들고, 골라야 할 것이 없으면 바로 적용한다(적용 뒤에는 리포트 기준일을 정하고 [리포트 생성 시작] — startFlow).
  //  멈추는 경우: 오류 행 · 기존과 다른 행(정정 파일 의심) · 파일 안 동일 라인 · 기간 교체 · 신규 행 없음 — 모두 사람이 미리보기를 보고 정해야 하는 것.
  async function runAll() {
    const r = await doPreview(opts);
    if (!r) return;
    if (holdWhy(r.pv, r.po).length) return; // 미리보기에서 멈춘다 — 까닭은 '적용 전 확인' 줄이 보여 준다
    await doApply(r.pv, r.po);
  }

  // direct* = runAll 이 방금 만든 미리보기(상태에 반영되기 전이라 인자로 받는다 — 이때는 기간 교체·오류 행이 없다)
  async function doApply(directPv?: Preview, directPo?: UploadOpts) {
    const preview = directPv ?? shownPreview;
    const po = directPo ?? previewOpts;
    if (!file || !preview?.ok || !po || (!directPv && previewStale)) return;
    const sc = po.replace ? preview.replace?.scopes ?? [] : [];
    const del = sc.reduce((n, x) => n + x.to_delete, 0);
    // 채널마다 파일 날짜와 실제로 지우는 날짜를 같이 보여 준다(파일 행이 없거나 적은 날이 있으면 그 날짜도)
    const lines = sc.filter((x) => x.to_delete > 0).map((x) => {
      const thin = (x.uncovered ?? []).map((u) => dateShort(u.date));
      return `${x.channel} 파일 ${dateShort(x.file_from)}~${dateShort(x.file_to)} / 교체 ${dateShort(x.win_from ?? po.replaceFrom)}~${dateShort(x.win_to ?? po.replaceTo)}, ${qtyText(x.to_delete, "행")}`
        + (thin.length ? `\n  파일 행이 없거나 적은 날: ${thin.slice(0, 6).join(", ")}${thin.length > 6 ? ` 외 ${qtyText(thin.length - 6, "일")}` : ""}` : "");
    });
    if (del > 0 && !(await confirm({
      title: `기간 교체 — 기존 ${qtyText(del, "행")} 삭제`,
      body: <span style={{ whiteSpace: "pre-line" }}>{`${lines.join("\n")}\n되돌리기로 복구되지 않습니다.`}</span>,
      action: "지우고 적용",
    }))) return;
    setBusy("apply"); setErr("");
    try {
      const fd = formData(po);
      if (skipInvalid) fd.append("confirm_skip_invalid", "1");
      if (po.replace && confirmUncovered && uncoveredKeys.length) fd.append("confirm_uncovered", JSON.stringify(uncoveredKeys));
      // 확인창에 보인 지울 행 수 — 서버가 다시 계산한 수와 다르면 쓰기 전에 거절한다
      if (po.replace && preview.replace && !preview.replace.blocked) fd.append("expect_delete", String(del));
      const r = await fetch("/api/sales/upload/apply", { method: "POST", body: fd });
      const j = await r.json();
      if (!j.ok) { setErr(j.error || "적용하지 못했습니다. 최근 업로드를 확인한 뒤 다시 누르세요."); loadBatches(); loadBounds(); } // 중간 실패여도 이미 쓴 행·이력이 있을 수 있다
      else { setApplied({ inserted: j.inserted, skipped: j.skipped, deleted: Number(j.deleted) || 0, total_after: j.total_after }); loadBounds(); setPreview(null); setFile(null); if (fileRef.current) fileRef.current.value = ""; loadBatches(); setApplyNonce((n) => n + 1); setReportPrompt(null);
        // 리포트는 여기서 돌리지 않는다 — 기준일(기본 = 이 파일의 마지막 날짜)만 채워 두고 [리포트 생성 시작]을 기다린다.
        //  수동 발송: 기준일이 일요일이면 종전 흐름(매출 리포트 패널이 그 기준일로 열린다 — 금~일 매출 리포트), 그 밖의 날은 기준일 줄에서 생성까지만 돈다.
        const base = defaultReportDate(preview.date_range);
        const panel = manualSend && isSunday(base);
        setAppliedManual(manualSend); setManualPanel(panel);
        if (panel) { planSeq.current++; setReportDate(base); setPlan(null); setPlanErr(""); setSteps(null); }
        else void loadPlan(base, manualSend); }
    } catch (e) { setErr(`${(e as Error).message} — 적용이 중간에 끊겼을 수 있습니다. 최근 업로드를 확인하고 같은 파일로 미리보기를 다시 하세요.`); loadBatches(); loadBounds(); }
    finally { setBusy(""); }
  }

  const shownPreview = preview;
  const s = preview?.summary;
  const scopes = preview?.replace?.scopes ?? [];
  const toDelete = scopes.reduce((n, x) => n + x.to_delete, 0);
  const uncoveredKeys = preview?.replace?.uncovered_keys ?? [];
  const uncoveredScopes = scopes.filter((x) => (x.uncovered ?? []).length > 0);
  const uncoveredDays = uncoveredScopes.reduce((n, x) => n + (x.uncovered ?? []).length, 0);
  const uncoveredRows = uncoveredScopes.reduce((n, x) => n + (x.uncovered ?? []).reduce((m, u) => m + u.rows, 0), 0);
  const blockedByInvalid = !!s && s.invalid > 0 && !skipInvalid;
  const nothingToDo = !!s && s.new_rows === 0 && toDelete === 0;
  const periodDirty = opts.replace && (periodDraft.from !== opts.replaceFrom || periodDraft.to !== opts.replaceTo);
  // 보이는 미리보기가 지금 옵션으로 계산된 게 아님(다시 계산 실패) — 적용 불가
  const previewStale = !!preview && (previewFailed || !previewOpts || !sameOpts(opts, previewOpts));
  const canRestore = !!previewOpts && !sameOpts(opts, previewOpts);
  const held = preview && previewOpts && !previewStale ? holdWhy(preview, previewOpts) : [];
  // 교체 범위 버튼 — 파일 날짜(기본, 넓히기 없음) / 그 달 전체(1일~말일 + 넓히기, 월 정산 대조용)
  const defPeriod = preview?.replace?.default_period ?? null, monthPeriod = preview?.replace?.month_period ?? null;
  const isFileRange = !!defPeriod && opts.replaceFrom === defPeriod.from && opts.replaceTo === defPeriod.to && !opts.widen;
  const isMonthRange = !!monthPeriod && opts.replaceFrom === monthPeriod.from && opts.replaceTo === monthPeriod.to && opts.widen;
  // 기간 교체를 골랐는데 계획이 없거나(막힘·기간 미확정) 입력 중이면 적용 불가 — 서버도 같은 이유로 거절
  //  파일 행이 없거나 적은 날의 기존 행이 지워지면 그 날짜 확인 체크 전엔 적용 불가(서버도 확인 안 된 날짜가 있으면 거절)
  const replaceNotReady = opts.replace && (!preview?.replace || !!preview.replace.blocked || periodDirty || (uncoveredKeys.length > 0 && !confirmUncovered));
  const replaceShort = scopes.some((x) => !!x.short);
  const dupGroups = preview?.dup_groups ?? [];
  const dupGroupCount = preview?.dup_group_count ?? 0;
  return (
    <div className="b2b-container">
      <header className="b2b-page-head">
        <div>
          <h1 className="b2b-page-title">매출 데이터 업로드</h1>
        </div>
      </header>

      <section className="b2b-card">
        <div className="sm-row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,.tsv" disabled={flowBusy} onChange={(e) => pick(e.target.files?.[0] || null)} />
          <button className="b2b-btn-primary" onClick={runAll} disabled={!file || busy !== "" || flowBusy}>{busy === "preview" ? "분석 중..." : busy === "apply" ? "적용 중..." : "생성 및 배포"}</button>
          <label className="sm-row" style={{ gap: 6, fontSize: 13 }}>
            <input type="checkbox" className="b2b-checkbox" checked={manualSend} disabled={busy !== "" || flowBusy} onChange={(e) => setManualSend(e.target.checked)} />
            수동 발송
          </label>
          <a className="b2b-btn-secondary" href="/api/sales/upload/template" style={{ marginLeft: "auto" }}>양식 내려받기</a>
        </div>
      </section>

      {future && (
        <div className="sm-warn" style={{ marginTop: 12 }}>
          오늘 이후 날짜 매출 {future.rows != null ? qtyText(future.rows, "건") : "있음"}(최대 {dateFull(future.max)}) — 발송일·업로드 날짜를 확인하세요
        </div>
      )}
      {err && <p style={{ color: "var(--sm-danger)", marginTop: 12, whiteSpace: "pre-wrap" }}>{err}</p>}

      {applied && (
        <section className="b2b-card" style={{ marginTop: 12 }}>
          <DoneLine label="매출 적용" msg={`신규 ${qtyText(applied.inserted, "건")}${applied.skipped > 0 ? ` · 중복 ${qtyText(applied.skipped, "건")} 제외` : ""}${applied.deleted > 0 ? ` · 기존 ${qtyText(applied.deleted, "행")} 삭제` : ""}`} />
          {!manualPanel && (
            <div className="sm-row" style={{ gap: 8, flexWrap: "wrap", fontSize: 13, padding: "8px 0" }}>
              <label htmlFor="sales-report-date">리포트 기준일</label>
              <input id="sales-report-date" type="date" className="b2b-input" style={{ width: 160 }} value={reportDate} max={kstDay(1)} disabled={flowBusy}
                onChange={(e) => { void loadPlan(e.target.value); }} />
              {plan && !planWhy && <span className="sm-muted">소매 매출 {wonText(plan.revenue)}</span>}
              {planWhy && <span style={{ color: "var(--sm-danger)" }}>{planWhy}</span>}
              {steps && !flowStarted && <button className="b2b-btn-primary" onClick={() => { void startFlow(); }}>리포트 생성 시작</button>}
            </div>
          )}
          {!manualPanel && planErr && (
            <div className="b2b-error" style={{ marginBottom: 8 }}>{planErr} <button type="button" className="b2b-link-btn" onClick={() => { void loadPlan(reportDate); }}>다시 불러오기</button></div>
          )}
          {steps && <FlowProgress steps={steps} startedAt={flowT0} onRetry={(i) => { void runFlow(steps, i); }} onPlain={(i) => { void sendPlain(steps, i); }} />}
        </section>
      )}

      {/* 수동 발송의 매출 리포트 미리보기 — 금~일 매출 리포트를 따로 보내는 일요일 기준일에만. 기준일 줄에서 일요일로 바꿨을 때도 열린다(그때 종합 리포트는 기준일 줄이 만든다 — 안내 창 없음) */}
      {applied && appliedManual && (manualPanel || !!plan?.salesReport) && (
        <div style={{ marginTop: 12 }}>
          <SalesReportPanel key={`${applyNonce}-${reportDate}`} autoGenerate initialBase={reportDate}
            onSent={(type, base) => { if (manualPanel && type === "daily") void promptReports(base); }} />
        </div>
      )}

      {s && (
        <section className="b2b-card" style={{ marginTop: 12 }}>
          <div className="b2b-card-head"><span className="b2b-card-title">미리보기 — 적용 전 확인</span></div>
          {held.length > 0 && <div className="sm-warn" style={{ marginBottom: 12 }}>적용 전 확인: {held.join(", ")}</div>}
          {previewStale && (
            <div className="sm-warn" style={{ marginBottom: 12 }}>
              <div style={{ fontWeight: 600 }}>미리보기를 다시 하지 못했습니다 — 아래 숫자는 이전 옵션 기준이라 적용할 수 없습니다</div>
              <div className="sm-row" style={{ gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                <button className="b2b-btn-secondary" disabled={busy !== ""} onClick={() => doPreview()}>{busy === "preview" ? "분석 중..." : "다시 미리보기"}</button>
                {canRestore && <button className="b2b-btn-secondary" disabled={busy !== ""} onClick={restorePreviewOpts}>이전 옵션으로</button>}
              </div>
            </div>
          )}
          <div className="b2b-dash-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(120px,1fr))", gap: 10, marginBottom: 12 }}>
            <Stat label="파일 행" v={qty(s.total_rows)} />
            <Stat label="신규 적재 예정" v={qty(s.new_rows)} accent />
            <Stat label="이미 있는 행(중복)" v={qty(s.dup_in_db)} />
            <Stat label="파일 내 중복" v={qty(s.dup_in_file)} />
            <Stat label="오류(제외)" v={qty(s.invalid)} danger={s.invalid > 0} />
            <Stat label="매출 합계" v={wonText(s.revenue)} />
          </div>
          <p className="sm-faint" style={{ fontSize: 12 }}>
            기간 {preview?.date_range ? dateRange(preview.date_range.from, preview.date_range.to) : "-"} · 채널 {preview?.channels?.join(", ") || "-"}
          </p>
          {preview?.errors && preview.errors.length > 0 && (
            <div style={{ marginTop: 8, fontSize: 12, color: "var(--sm-warning)" }}>오류 예시: {preview.errors.slice(0, 5).join(" / ")}{preview.errors.length > 5 ? " ..." : ""}</div>
          )}
          {s.invalid > 0 && (
            <label className="sm-row" style={{ marginTop: 8, gap: 6, fontSize: 13 }}>
              <input type="checkbox" className="b2b-checkbox" checked={skipInvalid} onChange={(e) => setSkipInvalid(e.target.checked)} />
              오류 행 {qtyText(s.invalid, "건")} 빼고 적용
            </label>
          )}

          {preview?.changed && preview.changed.count > 0 && (
            <div className="sm-warn" style={{ marginTop: 12 }}>
              <div className="sm-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontWeight: 600 }}>기존과 다른 행 {qtyText(preview.changed.count, "건")}. 그대로 적용하면 둘 다 남습니다</span>
                {!opts.replace && s.invalid === 0 && (
                  <button className="b2b-btn-secondary" style={{ padding: "4px 10px", fontSize: 12 }} disabled={busy !== ""}
                    onClick={() => changeOpts({ ...opts, replace: true, replaceFrom: "", replaceTo: "", widen: false })}>기간 교체로 바꾸기</button>
                )}
              </div>
              <div className="b2b-table-wrap" style={{ marginTop: 6 }}>
                <table className="b2b-table">
                  <thead><tr><th>채널</th><th>주문번호</th><th>상품</th><th className="num">기존 수량</th><th className="num">기존 금액 (원)</th><th className="num">새 수량</th><th className="num">새 금액 (원)</th></tr></thead>
                  <tbody>
                    {preview.changed.examples.map((c, i) => (
                      <tr key={i}><td data-label="채널">{c.channel}</td><td data-label="주문번호">{c.order_id}</td><td data-label="상품">{itemText({ name: c.product_name, spec: c.option_name })}</td><td data-label="기존 수량" className="num">{qty(c.old_qty)}</td><td data-label="기존 금액 (원)" className="num">{won(c.old_amount)}</td><td data-label="새 수량" className="num">{qty(c.new_qty)}</td><td data-label="새 금액 (원)" className="num">{won(c.new_amount)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {dupGroupCount > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="sm-between" style={{ gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>파일 안 동일 라인 {qtyText(dupGroupCount, "묶음")}</span>
                <label className="sm-row" style={{ gap: 6, fontSize: 13 }}>
                  <input type="checkbox" className="b2b-checkbox" checked={opts.dupMode === "separate"} disabled={busy !== ""}
                    onChange={(e) => changeOpts({ ...opts, dupMode: e.target.checked ? "separate" : "merge" })} />
                  동일 라인 따로 넣기
                </label>
              </div>
              <div className="b2b-table-wrap">
                <table className="b2b-table">
                  <thead><tr><th>주문일</th><th>채널</th><th>주문번호</th><th>상품</th><th>옵션</th><th className="num">수량</th><th className="num">결제금액 (원)</th><th className="num">줄 수</th></tr></thead>
                  <tbody>
                    {dupGroups.map((g, i) => (
                      <tr key={i}><td data-label="주문일">{dateFull(g.order_date)}</td><td data-label="채널">{g.channel}</td><td data-label="주문번호">{g.order_id}</td><td data-label="상품">{g.product_name}</td><td data-label="옵션">{g.option_name || "-"}</td><td data-label="수량" className="num">{qty(g.quantity)}</td><td data-label="결제금액 (원)" className="num">{won(g.subtotal_amount)}</td><td data-label="줄 수" className="num">{qty(g.count)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {dupGroupCount > dupGroups.length && <p className="sm-faint" style={{ fontSize: 12, marginTop: 4 }}>상위 {qtyText(dupGroups.length, "묶음")}</p>}
            </div>
          )}

          <div style={{ marginTop: 12 }}>
            <label className="sm-row" style={{ gap: 6, fontSize: 13, fontWeight: 600 }}>
              {/* 오류 행이 있으면 켤 수 없다 — 빠진 행의 기존 원장 행이 '파일에 없음'으로 지워진다(서버도 거절) */}
              <input type="checkbox" className="b2b-checkbox" checked={opts.replace} disabled={busy !== "" || (s.invalid > 0 && !opts.replace)}
                onChange={(e) => changeOpts({ ...opts, replace: e.target.checked, replaceFrom: "", replaceTo: "", widen: false })} />
              기간 교체
            </label>
            {s.invalid > 0 && !opts.replace && <p style={{ fontSize: 12, margin: "4px 0 0", color: "var(--sm-warning)" }}>오류 행이 있어 기간 교체를 할 수 없습니다</p>}
            {opts.replace && (defPeriod || monthPeriod) && (
              <div className="sm-row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 8, fontSize: 13 }}>
                <span>교체 범위</span>
                <div className="sm-tabs">
                  {defPeriod && (
                    <button className={`sm-tab ${isFileRange ? "is-active" : ""}`} disabled={busy !== ""}
                      onClick={() => changeOpts({ ...opts, replaceFrom: "", replaceTo: "", widen: false })}>파일 날짜 {dateShort(defPeriod.from)}~{dateShort(defPeriod.to)}</button>
                  )}
                  {monthPeriod && (
                    <button className={`sm-tab ${isMonthRange ? "is-active" : ""}`} disabled={busy !== ""}
                      onClick={() => changeOpts({ ...opts, replaceFrom: monthPeriod.from, replaceTo: monthPeriod.to, widen: true })}>그 달 전체 {dateShort(monthPeriod.from)}~{dateShort(monthPeriod.to)}</button>
                  )}
                </div>
              </div>
            )}
            {opts.replace && (
              <div className="sm-row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 8, fontSize: 13 }}>
                <span>교체 기간</span>
                <input type="date" className="b2b-input" style={{ width: 160 }} value={periodDraft.from} max={periodDraft.to || undefined} disabled={busy !== ""}
                  onChange={(e) => { const v = e.target.value; setPeriodDraft((p) => ({ ...p, from: v })); }} />
                <span>~</span>
                <input type="date" className="b2b-input" style={{ width: 160 }} value={periodDraft.to} min={periodDraft.from || undefined} disabled={busy !== ""}
                  onChange={(e) => { const v = e.target.value; setPeriodDraft((p) => ({ ...p, to: v })); }} />
                {periodDirty && (
                  <button className="b2b-btn-secondary" disabled={busy !== "" || !periodDraft.from || !periodDraft.to}
                    onClick={() => changeOpts({ ...opts, replaceFrom: periodDraft.from, replaceTo: periodDraft.to })}>다시 계산</button>
                )}
              </div>
            )}
            {preview?.replace?.blocked ? (
              <div className="b2b-error" style={{ marginTop: 6 }}>{preview.replace.blocked}</div>
            ) : preview?.replace && (
              preview.replace.scopes.length === 0 ? (
                <div className="b2b-empty" style={{ marginTop: 6 }}>교체할 채널이 없습니다.</div>
              ) : (
                <div className="b2b-table-wrap" style={{ marginTop: 6 }}>
                  <table className="b2b-table">
                    <thead><tr><th>채널</th><th>파일 날짜</th><th>교체 날짜</th><th className="num">파일 행</th><th className="num">기존 행</th><th className="num">지울 행</th><th className="num">지울 금액 (원)</th></tr></thead>
                    <tbody>
                      {preview.replace.scopes.map((x) => {
                        const wFrom = x.win_from ?? opts.replaceFrom, wTo = x.win_to ?? opts.replaceTo;
                        const wider = wFrom < x.file_from || wTo > x.file_to; // 파일 날짜 밖까지 지움(넓히기)
                        const thin = (x.uncovered ?? []).length > 0;          // 파일 행이 없거나 적은 날이 교체 날짜 안에 있음
                        return (
                          <tr key={x.channel}><td data-label="채널">{x.channel}</td><td data-label="파일 날짜">{dateShort(x.file_from)} ~ {dateShort(x.file_to)}</td><td data-label="교체 날짜" style={wider || thin ? { color: "var(--sm-warning)" } : undefined}>{dateShort(wFrom)} ~ {dateShort(wTo)}</td><td data-label="파일 행" className="num">{qty(x.file_rows)}</td><td data-label="기존 행" className="num">{qty(x.existing)}</td><td data-label="지울 행" className="num" style={x.to_delete > 0 ? { color: "var(--sm-danger)" } : undefined}>{qty(x.to_delete)}</td><td data-label="지울 금액 (원)" className="num">{won(x.delete_amount)}</td></tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}
            {preview?.replace && !preview.replace.blocked && (replaceShort || opts.widen) && (
              <div style={{ marginTop: 6 }}>
                <label className="sm-row" style={{ gap: 6, fontSize: 13 }}>
                  <input type="checkbox" className="b2b-checkbox" checked={opts.widen} disabled={busy !== "" || periodDirty}
                    onChange={(e) => changeOpts({ ...opts, widen: e.target.checked })} />
                  파일에 없는 날짜도 교체 기간 전체로 지우기
                </label>
              </div>
            )}
            {preview?.replace && !preview.replace.blocked && uncoveredDays > 0 && (
              <div className="sm-warn" style={{ marginTop: 8 }}>
                <div style={{ fontWeight: 600 }}>파일 행이 없거나 적은 날짜 {qtyText(uncoveredDays, "일")} — 기존 {qtyText(uncoveredRows, "행")}이 지워집니다</div>
                {uncoveredScopes.map((x) => (
                  <div key={x.channel} style={{ fontSize: 12, marginTop: 4 }}>{x.channel}: {(x.uncovered ?? []).map((u) => `${dateShort(u.date)} 파일 ${qtyText(u.file_rows ?? 0, "행")}, 지울 ${qtyText(u.rows, "행")}`).join(", ")}</div>
                ))}
                <label className="sm-row" style={{ gap: 6, fontSize: 13, marginTop: 6 }}>
                  <input type="checkbox" className="b2b-checkbox" checked={confirmUncovered} disabled={busy !== ""} onChange={(e) => setConfirmUncovered(e.target.checked)} />
                  위 날짜의 기존 행도 지웁니다
                </label>
              </div>
            )}
            {!!preview?.replace?.outside && <p className="sm-faint" style={{ fontSize: 12, marginTop: 4 }}>기간 밖 파일 행 {qtyText(preview.replace.outside, "건")} — 추가만</p>}
            {preview?.replace && preview.replace.skipped.length > 0 && <p className="sm-faint" style={{ fontSize: 12, marginTop: 4 }}>교체 안 함: {preview.replace.skipped.join(", ")}</p>}
          </div>
          {preview?.sample && preview.sample.length > 0 && (
            <div style={{ overflowX: "auto", marginTop: 10 }}>
              <table className="b2b-table">
                <thead><tr><th>주문일</th><th>채널</th><th>주문번호</th><th>상품</th><th>SKU</th><th style={{ textAlign: "right" }}>수량</th><th style={{ textAlign: "right" }}>결제금액 (원)</th></tr></thead>
                <tbody>
                  {preview.sample.map((r, i) => (
                    <tr key={i}><td>{dateFull(r.order_date)}</td><td>{r.channel}</td><td>{r.order_id}</td><td>{r.product_name}</td><td>{r.sku_code}</td><td style={{ textAlign: "right" }}>{qty(r.quantity)}</td><td style={{ textAlign: "right" }}>{won(r.subtotal_amount)}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="sm-faint" style={{ fontSize: 12, marginTop: 4 }}>상위 {qtyText(preview.sample.length, "건")}</p>
            </div>
          )}
          <div className="sm-between" style={{ marginTop: 14, flexWrap: "wrap", gap: 8 }}>
            <button className="b2b-btn-secondary" onClick={() => setPreview(null)}>그만두기</button>
            <span className="sm-row">
              <button className="b2b-btn-primary" onClick={() => doApply()} disabled={busy !== "" || nothingToDo || blockedByInvalid || replaceNotReady || previewStale}>
                {busy === "apply" ? "적용 중..." : nothingToDo ? "적재할 신규 행 없음" : toDelete > 0 ? `${qtyText(s.new_rows, "건")} 적용 (${qtyText(toDelete, "행")} 삭제)` : `${qtyText(s.new_rows, "건")} 적용`}
              </button>
            </span>
          </div>
        </section>
      )}

      {(batches.length > 0 || batchErr) && (
        <section className="b2b-card" style={{ marginTop: 16 }}>
          <div className="b2b-card-head"><span className="b2b-card-title">최근 업로드와 되돌리기</span></div>
          {batchErr && <div className="b2b-error" style={{ marginBottom: 8 }}>업로드 이력을 불러오지 못했습니다 — 새로고침해 주세요.</div>}
          <div className="b2b-table-wrap">
            <table className="b2b-table is-responsive">
              <thead><tr><th>시각</th><th>파일</th><th className="num">신규</th><th>올린 사람</th><th>상태</th><th></th></tr></thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td data-label="시각">{dateTime(b.created_at)}</td>
                    <td data-label="파일" style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={b.note || undefined}>{b.filename}{b.note && <div className="sm-faint" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>{b.note}</div>}</td>
                    <td data-label="신규" className="num">{qty(b.inserted)}</td>
                    <td data-label="올린 사람">{b.uploaded_by || "-"}</td>
                    <td data-label="상태">{b.status === "reverted" ? <span className="b2b-status-pill" style={{ background: "var(--sm-bg-subtle)", color: "var(--sm-text-mid)" }}>되돌림</span> : <span className="b2b-status-pill" style={{ background: "var(--sm-success-bg)", color: "var(--sm-success)" }}>적용됨</span>}</td>
                    <td className="actions">
                      {b.status === "active" && <button className="b2b-btn-secondary" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => revert(b)} disabled={reverting !== ""}>{reverting === b.id ? "되돌리는 중..." : "되돌리기"}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {reportPrompt && (
        <div className="b2b-modal-backdrop" onClick={() => setReportPrompt(null)}>
          <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <div className="b2b-modal-head">
              <h2 className="b2b-modal-title">종합 리포트를 만들어 발송하세요</h2>
              <button className="b2b-modal-close" aria-label="닫기" onClick={() => setReportPrompt(null)}>✕</button>
            </div>
            <div className="b2b-modal-body">
              <p style={{ fontSize: 13 }}>{reportPrompt.filter((x) => x.period === "daily").map((x) => x.label).join(", ") || "지난 기간"} 매출이 반영됐습니다.</p>
              {reportPrompt.length > 1 && (
                <div className="sm-row" style={{ gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                  {reportPrompt.map((x) => <a key={`${x.period}${x.date}`} className="b2b-btn-secondary" href={reportHref(x)} target="_blank" rel="noopener">{x.label} {REPORT_NAME[x.period]} 생성</a>)}
                </div>
              )}
            </div>
            <div className="b2b-modal-foot">
              <span />
              <div className="b2b-modal-foot-right">
                <button className="b2b-btn-secondary" onClick={() => setReportPrompt(null)}>나중에</button>
                {reportPrompt.length === 1 && <a className="b2b-btn-primary" href={reportHref(reportPrompt[0])}>{REPORT_NAME[reportPrompt[0].period]} 생성</a>}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type ReportItem = { period: "daily" | "weekly" | "monthly"; date: string; label: string };
const REPORT_NAME: Record<ReportItem["period"], string> = { daily: "일일 종합 리포트", weekly: "주간 종합 리포트", monthly: "월간 종합 리포트" };
const reportHref = (x: ReportItem) => `/briefing?period=${x.period}&date=${x.date}&run=1`;
const viewHref = (x: ReportItem) => `/briefing?period=${x.period}&date=${x.date}`; // 이미 만든 리포트를 열기만(분석을 다시 돌리지 않는다)
// 리포트 기준일의 계획(/api/sales/report/plan) — label = 기준일 표기(12/3), finished = 어제까지의 날짜, rows·revenue = 그 날짜 소매 매출,
//  items = 이어서 만들 종합 리포트(기준일이 월~토면 그날의 일일, 일요일이면 그 주의 주간만, 끝난 달의 말일이 끼면 월간 — 소매 매출이 있는 것만)
//  salesReport = 매출 리포트 메일을 따로 보내는 기준일인가(일요일만 — 월~토의 매출 리포트는 일일 종합 리포트 한 통에 들어 있다, 2026-12-11)
type Plan = { date: string; label: string; finished: boolean; rows: number; revenue: number; items: ReportItem[]; salesReport?: boolean };
// 리포트 흐름의 단계 — sg·ss = 일일 매출 리포트 생성·발송(일요일 기준일만), ag·as = 종합 리포트 생성·발송. report = 그 단계가 속한 리포트 이름, label = 단계 이름(리포트 이름 + 생성|발송)
type StepState = "wait" | "run" | "done" | "skip" | "fail";
type Step = { kind: "sg" | "ss" | "ag" | "as"; report: string; label: string; item?: ReportItem; state: StepState; msg: string };
type SalesRpt = { ok: boolean; error?: string; report_type?: string; base_date?: string; period_start?: string; period_end?: string; subject?: string; html?: string; text?: string };
// genOnly = 수동 발송 — 종합 리포트를 만들기만 한다(발송 단계 없음 · 매출 리포트는 그 아래 패널에서 확인해 보낸다)
function planSteps(p: Plan, genOnly = false): Step[] {
  const mk = (kind: Step["kind"], report: string, item?: ReportItem): Step => ({ kind, report, label: `${report} ${kind === "sg" || kind === "ag" ? "생성" : "발송"}`, item, state: "wait", msg: "" });
  const sales = `${p.label} 일일 매출 리포트`;
  return [
    ...(p.salesReport && !genOnly ? [mk("sg", sales), mk("ss", sales)] : []),
    ...p.items.flatMap((x) => { const name = `${x.label} ${REPORT_NAME[x.period]}`; return genOnly ? [mk("ag", name, x)] : [mk("ag", name, x), mk("as", name, x)]; }),
  ];
}
const kstDay = (back = 0) => new Date(Date.now() + 9 * 3600_000 - back * 86400_000).toISOString().slice(0, 10);
const isSunday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay() === 0;
// 리포트 기준일 기본값 = 올린 파일의 마지막 날짜. 오늘 주문이 섞인 파일이면 어제(하루가 다 찬 마지막 날).
function defaultReportDate(range: { from: string; to: string } | null | undefined): string {
  const y = kstDay(1);
  if (!range) return y;
  return range.to > y && range.from <= y ? y : range.to;
}

// 끝난 일 한 줄(매출 적용·리포트 발송) — 초록 체크 표시 + 이름 + 회색 결과.
//  2026-12-07 대표: 체크박스는 직접 체크해야 하는 것처럼 보인다 → 누르는 것이 아닌 표시로(app/sales/sales.css .sales-done).
function DoneLine({ label, msg }: { label: string; msg?: ReactNode }) {
  return (
    <div className="sales-done">
      <svg className="sales-done-icon" viewBox="0 0 16 16" width="16" height="16" role="img" aria-label="완료">
        <circle cx="8" cy="8" r="8" fill="currentColor" />
        <path d="M4.6 8.3l2.2 2.2 4.6-4.9" />
      </svg>
      <span className="sales-done-label">{label}</span>
      {msg && <span className="sales-done-msg">{msg}</span>}
    </div>
  );
}

// 리포트 이름 나열 — 이름 하나가 줄 사이에서 끊기지 않게 이름마다 한 덩어리로 둔다(가운뎃점은 앞 이름에 붙어 줄 끝에 남는다).
//  href 가 있으면 이름이 그 리포트 화면을 여는 링크다(수동 발송 — 만든 리포트를 종합 리포트 화면에서 읽어 보고 거기서 보낸다).
function ReportNames({ items }: { items: { name: string; href?: string }[] }) {
  return (
    <>
      {items.map((x, i) => (
        <Fragment key={i}>
          <span className="sales-flow-name">{x.href ? <a className="sm-link" href={x.href} target="_blank" rel="noopener">{x.name}</a> : x.name}{i < items.length - 1 ? " ·" : ""}</span>{" "}
        </Fragment>
      ))}
    </>
  );
}

// 리포트 흐름의 진행 표시(2026-12-07 대표: "트렌디한 로딩 화면으로 심플간결하게") — 단계마다 체크박스 줄을 두지 않는다.
//  시작 전 = 만들 리포트 이름만(회색) · 도는 중 = 지금 단계 한 줄 + 칸 하나가 단계 하나인 막대 · 멈춤 = 그 단계와 사유 + [다시 하기] · 끝 = 완료 줄 하나.
//  리포트 하나 = 그 리포트의 마지막 단계로 센다(발송 단계가 있으면 발송, 수동 발송이면 생성). '이미 발송됨'으로 건너뛴 리포트·분석 없이 보낸 리포트는 완료 줄에 그 사유를 붙인다.
//  수동 발송(발송 단계 없음)은 완료 줄이 '리포트 생성'이고 리포트 이름이 종합 리포트 화면을 여는 링크다.
//  아래 오른쪽 숫자 = 이번 실행이 시작된 뒤 지난 시간(분:초). 분석 한 단계가 몇 분 걸리고, OS 의 '동작 줄이기'가 켜진 PC 에서는 막대가 멈춘 모습이라
//  (globals.css 끝 블록) 살아 있다는 표시를 이 숫자가 맡는다 — 움직임이 아니라 값이 바뀌는 것이라 그 설정과 무관하게 보인다.
//  일일 종합 리포트의 생성(분석)에서 멈췄을 때만 [분석 없이 보내기]가 함께 나온다(2026-12-11 대표 결정) — 숫자와 표만 담아 보낸다.
function FlowProgress({ steps, startedAt, onRetry, onPlain }: { steps: Step[]; startedAt: number; onRetry: (i: number) => void; onPlain: (i: number) => void }) {
  const running = steps.some((c) => c.state === "run");
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  const sec = now > startedAt ? Math.floor((now - startedAt) / 1000) : 0;
  const reports = steps.filter((c, i) => i === steps.length - 1 || steps[i + 1].report !== c.report);
  const sends = steps.some((c) => c.kind === "ss" || c.kind === "as");
  if (steps.every((c) => c.state === "wait")) return <p className="sales-flow-plan"><ReportNames items={reports.map((c) => ({ name: c.report }))} /></p>;
  if (steps.every((c) => c.state === "done" || c.state === "skip")) {
    return <DoneLine label={sends ? "리포트 발송" : "리포트 생성"} msg={<ReportNames items={reports.map((c) => ({ name: c.msg ? `${c.report} (${c.msg})` : c.report, href: !sends && c.item ? viewHref(c.item) : undefined }))} />} />;
  }
  const live = steps.findIndex((c) => c.state === "run" || c.state === "fail");
  const at = live >= 0 ? live : Math.max(0, steps.findIndex((c) => c.state === "wait")); // 도는 단계도 멈춘 단계도 없으면(단계 사이의 찰나) 다음 단계
  const cur = steps[at];
  const failed = cur.state === "fail";
  return (
    <div className="sales-flow">
      <div className="sales-flow-head">
        <span className="sales-flow-now" role="status">
          <span>{failed ? cur.label : `${cur.label} 중`}</span>
          {failed && <span className="sales-flow-why">{cur.msg}</span>}
          {failed && <button type="button" className="b2b-btn-secondary" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => onRetry(at)}>다시 하기</button>}
          {failed && cur.kind === "ag" && cur.item?.period === "daily" && <button type="button" className="b2b-btn-secondary" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => onPlain(at)}>분석 없이 보내기</button>}
        </span>
        <span className="sales-flow-count">{at + 1} / {steps.length}</span>
      </div>
      <div className="sales-flow-bar" aria-hidden="true">
        {steps.map((c, i) => <span key={i} className={`sales-flow-seg is-${c.state}`} />)}
      </div>
      {!failed && (
        <div className="sales-flow-foot">
          <span>끝날 때까지 이 창을 닫지 마세요</span>
          <span className="sales-flow-time" aria-hidden="true">{Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}</span>
        </div>
      )}
    </div>
  );
}

function Stat({ label, v, accent, danger }: { label: string; v: string; accent?: boolean; danger?: boolean }) {
  return (
    <div className="b2b-stat-card">
      <div className="b2b-stat-card-label">{label}</div>
      <div className="b2b-stat-card-value b2b-money" style={danger ? { color: "var(--sm-danger)" } : accent ? { fontWeight: 600 } : undefined}>{v}</div>
    </div>
  );
}
