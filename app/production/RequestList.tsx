"use client";

// 생산 요청 목록 — 신청번호(req_no)별 요청서 + 품목별 입고 처리. (/production/request '생산 요청' 메뉴)
//  재고 목록(/inventory)의 '선택 N종 생산 요청' 버튼이 여기로 넘어와 새 요청 창을 연다(권장 수량 채움).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  PR_LINE_COLOR, PR_PURPOSES, PR_PURPOSE_LABEL, UNREQUESTED_ITEM_MEMO, lineState, allLinesFilled, toPrPurpose, isFactoryPurpose, CONFIRMED_PURPOSES, byPriority, toPriority,
  type ProductionRequest, type PrItem, type PrStatus, type PrPurpose, DUE_LABEL,
} from "@/app/lib/wholesale-production";
import { defaultDueDate, defaultProdStart } from "@/app/lib/production-schedule";
import { buildWeightTable, cleanWeightMemos, WEIGHT_MEMO_MAX, type ProdWeight } from "@/app/lib/production-weight";
import { Combobox } from "@/app/b2b/orders/Combobox";
import { useEscClose } from "@/app/lib/use-esc";
import { dateShort, dateRange, qty, qtyText, itemText } from "@/app/lib/format";
import ItemLabel from "@/app/components/ItemLabel";
import { useConfirm } from "@/app/components/Feedback";

// KST 오늘 — 서버(UTC SSR)·클라이언트 모두 서울 벽시계 날짜로 일치(새벽 하이드레이션 불일치 방지)
function todayIso() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
const DATE_OK = /^\d{4}-\d{2}-\d{2}$/;
const r2 = (n: number) => Math.round(n * 100) / 100;

// 행 액션 버튼 공통 모양(요청서 · 수정 · 삭제 · 마감 · 다시 열기) — 글꼴·크기 동일. 좁으면 줄바꿈(가로 스크롤 금지)
const ACT = { padding: "2px 7px", fontSize: 12, textDecoration: "none", whiteSpace: "nowrap" } as const;

// 요청서의 미입고 잔여 = 품목별 max(0, 요청 − 입고) 합 — production-inbound 의 '입고 예정' 정의와 같은 규칙.
//  (헤더 합계 차이로 세면 한 품목의 초과 입고가 다른 품목의 미입고를 상쇄해 안내가 사라진다)
const openRemainQty = (items: { requested_qty: number; received_qty: number }[]) =>
  Math.round(items.reduce((s, it) => s + Math.max(0, it.requested_qty - it.received_qty), 0) * 100) / 100;

// ───────────────────────────── 도매 재고 생산 요청 ─────────────────────────────

type Prod = { product_id: string; sku: string | null; name: string; spec: string | null; unit: string; qty: number };

type NewLine = {
  item_id?: string;          // 수정 모드: 기존 라인 id (신규 추가 라인은 없음)
  received: number;          // 수정 모드: 입고 누계 — 입고 있는 라인은 뺄 수 없음
  product_id: string; sku: string | null; name: string; spec: string | null; unit: string;
  stock: number | null;      // 도매재고(모를 때 null 표시)
  requested_qty: string; memo: string;
  priority?: string;         // 생산 우선순위(172) — 숫자 순번, 1 이 가장 먼저. 제조사 요청서만
  auto?: boolean;            // 수정 모드: '[요청서에 없음]' 자동 줄(요청 0·입고 있음) — 수량을 넣으면 정식 요청 줄로 승격
};

export function RequestList() {
  const confirm = useConfirm();
  const [requests, setRequests] = useState<ProductionRequest[]>([]);
  const [showDone, setShowDone] = useState(false); // 기본 진행(요청·진행중)만 — 완료·취소는 토글로
  // 탭 = 용도(PR_PURPOSES) 그대로 — 제조사(재고 보충, 이행=입고) / 도매(도매 납품) / 프로모션(113) / 도매 대량(115).
  //  라벨은 PR_PURPOSE_LABEL. 용도가 늘면 탭도 같이 는다.
  const [tab, setTab] = useState<PrPurpose>("재고 보충");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ warn: boolean; text: string } | null>(null); // 프로모션 마감 합류 결과
  const [products, setProducts] = useState<Prod[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editReq, setEditReq] = useState<ProductionRequest | null>(null); // 수정 모달 대상
  const [linkReq, setLinkReq] = useState<ProductionRequest | null>(null); // [입고 연결] 창 대상
  const [busy, setBusy] = useState(false);
  const [prefill, setPrefill] = useState<NewLine[] | null>(null); // 재고 목록에서 넘어온 품목·권장수량

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const j = await (await fetch("/api/production/requests", { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error || "요청서 목록을 불러오지 못했습니다. [다시 불러오기]를 누르세요.");
      setRequests(j.requests || []);
    } catch (e) { setError(e instanceof Error ? e.message : "요청서 목록을 불러오지 못했습니다. [다시 불러오기]를 누르세요."); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const byTab = useMemo(
    () => requests.filter((r) => toPrPurpose(r.purpose) === tab), // 모르는 값(옛 데이터·미적용 환경)은 재고 보충 = 제조사 탭
    [requests, tab]);
  const displayed = useMemo(
    () => (showDone ? byTab : byTab.filter((r) => r.status === "요청" || r.status === "진행중")),
    [byTab, showDone]);
  // 이동으로 채우는 탭(도매·프로모션·도매 대량) 종합 — 열린(요청·진행중) 요청을 품목별로 합산해 한눈에.
  const wholesaleSummary = useMemo(() => {
    if (isFactoryPurpose(tab)) return [];
    const agg = new Map<string, { name: string; sku: string | null; requested: number; received: number }>();
    for (const r of byTab) {
      if (r.status !== "요청" && r.status !== "진행중") continue;
      for (const it of r.items) {
        const k = it.product_id;
        const cur = agg.get(k) ?? { name: it.name, sku: it.sku, requested: 0, received: 0 };
        cur.requested += it.requested_qty;
        cur.received += it.received_qty;
        agg.set(k, cur);
      }
    }
    return [...agg.values()].sort((a, b) => (b.requested - b.received) - (a.requested - a.received));
  }, [tab, byTab]);

  // 용도별 열린(요청·진행중) 건수 — 탭 배지. 용도가 늘어도 이 블록은 그대로다.
  const tabCounts = useMemo(() => {
    const m = new Map<PrPurpose, number>(PR_PURPOSES.map((p) => [p, 0]));
    for (const r of requests) {
      if (r.status !== "요청" && r.status !== "진행중") continue;
      const p = toPrPurpose(r.purpose);
      m.set(p, (m.get(p) || 0) + 1);
    }
    return m;
  }, [requests]);

  // '확정' 버튼용 로그인 사용자 이름(담당자로 기록)
  const [userName, setUserName] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/b2b/auth", { cache: "no-store" }).then((r) => r.json()).then((j) => setUserName(j?.ok ? j.name || null : null)).catch(() => {});
  }, []);

  const [retailQty, setRetailQty] = useState<Map<string, number>>(new Map()); // 소매 현재고(제조사 요청 작성 시 표시)
  // 도매 필요량 = 열린(요청·진행중) 도매 요청의 잔여(요청-이전) 합 — 제조사 요청 수량 판단 근거
  const wholesaleNeed = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of requests) {
      if (r.purpose !== "도매 납품" || (r.status !== "요청" && r.status !== "진행중")) continue;
      for (const it of r.items) m.set(it.product_id, (m.get(it.product_id) || 0) + Math.max(0, it.requested_qty - it.received_qty));
    }
    return m;
  }, [requests]);
  useEffect(() => {
    (async () => {
      try {
        const [w, r] = await Promise.all([
          (await fetch("/api/inventory/overview?channel=도매", { cache: "no-store" })).json(),
          (await fetch("/api/inventory/overview?channel=소매", { cache: "no-store" })).json(),
        ]);
        // 묶음(세트)은 자체 재고가 없어(구성품 기준) 생산 입고 대상이 아님 → 선택기에서 제외.
        if (w.ok) setProducts((w.rows || []).filter((x: { is_bundle?: boolean }) => !x.is_bundle).map((x: Prod) => ({ product_id: x.product_id, sku: x.sku, name: x.name, spec: x.spec, unit: x.unit, qty: x.qty })));
        if (r.ok) setRetailQty(new Map((r.rows || []).map((x: { product_id: string; qty: number }) => [x.product_id, Number(x.qty) || 0])));
      } catch { /* noop */ }
    })();
  }, []);

  // 권장 원자료 — 재고 목록 권장 열과 같은 합산식(①원값+②−⑤)을 창 안에서 재계산한다(수정 창의 자기 잔여 차감 때문).
  //  recReady=false 면 모달은 권장을 '-' 로 표시한다(로드 전/실패를 '권장 0' 으로 오독하면 수량을 깎게 된다).
  //  소매 행은 권장뿐 아니라 원값(입고 예정·현재고·안전재고·수요)까지 보관한다 — 수정 창이 자기 요청서 잔여를 빼고 다시 계산하기 위해.
  //  요청서를 만들거나 고치면(잔여가 바뀌면) 다시 조회한다 — 마운트 스냅샷만 쓰면 방금 만든 요청서가 '입고 예정 0' 으로 보여 같은 물량을 또 시킨다.
  const [recRetail, setRecRetail] = useState<Map<string, RecRow>>(new Map());
  const [recWhole, setRecWhole] = useState<Map<string, number>>(new Map()); // 도매 gross ② — 제조사 planFor 전용
  const [recWholeReq, setRecWholeReq] = useState<Map<string, number>>(new Map()); // 도매 요청 잔여(R) — 도매 납품 권장에서만 뺀다
  const [wholeReqOk, setWholeReqOk] = useState(true);
  const [recReady, setRecReady] = useState(false);
  const [inbOk, setInbOk] = useState(true); // 입고 예정 집계 실패면 권장이 시켜 둔 물량을 못 뺀 값 — 창에 경고
  const [settingsOk, setSettingsOk] = useState(true); // 행사 일정·안전재고 보정 조회 실패면 권장이 행사 출고·보정을 못 뺀 값 — 창에 경고(S4)
  const recSeq = useRef(0); // 순번 가드 — 늦게 온 옛 응답이 최신 입고 예정을 덮어쓰지 않게
  const loadRec = useCallback(async () => {
    const seq = ++recSeq.current;
    setRecReady(false);
    try {
      const [r, w] = await Promise.all([
        (await fetch("/api/production/inventory?channel=소매", { cache: "no-store" })).json(),
        (await fetch("/api/production/inventory?channel=도매", { cache: "no-store" })).json(),
      ]);
      if (seq !== recSeq.current) return; // 그 사이 새 조회가 나감 — 이 응답은 버린다
      type Row = { sku: string; recommend: number; inbound?: number; stock?: number | null; safety?: number; demand?: number; wholesaleReq?: number };
      if (r.ok) {
        setRecRetail(new Map(((r.rows || []) as Row[]).map((x) => [x.sku.toUpperCase(), {
          recommend: Number(x.recommend) || 0, inbound: Number(x.inbound) || 0,
          stock: x.stock == null ? null : Number(x.stock), safety: Number(x.safety) || 0, demand: Number(x.demand) || 0,
        }])));
        setInbOk(r.inboundOk !== false);
        setSettingsOk(r.settingsOk !== false);
      }
      if (w.ok) {
        setRecWhole(new Map(((w.rows || []) as Row[]).map((x) => [x.sku.toUpperCase(), Number(x.recommend) || 0])));
        setRecWholeReq(new Map(((w.rows || []) as Row[]).map((x) => [x.sku.toUpperCase(), Number(x.wholesaleReq) || 0])));
        setWholeReqOk(w.wholesaleReqOk !== false);
      }
      if (r.ok && w.ok) setRecReady(true);
    } catch { /* 권장 없이도 요청 작성은 가능 — 권장 열은 '-' 로 남는다 */ }  }, []);
  useEffect(() => { loadRec(); }, [loadRec]);

  // 재고 목록 '선택 N종 생산 요청' → 핸드오프: sessionStorage 의 {purpose, at, items:[{sku, qty}]} 를
  //  품목 목록 로드 후 SKU로 매칭해, 권장 수량이 채워진 새 요청 모달을 자동으로 연다. (구 배열 형식도 허용)
  useEffect(() => {
    if (!products.length) return;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem("prod_req_prefill"); sessionStorage.removeItem("prod_req_prefill"); } catch { /* noop */ }
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      const obj = parsed && !Array.isArray(parsed) && typeof parsed === "object" ? (parsed as { purpose?: unknown; at?: unknown; items?: unknown }) : null;
      // 넘어온 지 10분이 지난 권장은 버린다 — 품목 로드 실패로 소비되지 않고 남았다가 한참 뒤 낡은 수량으로 열리는 것 방지
      const at = Number(obj?.at) || 0;
      if (at && Date.now() - at > 10 * 60_000) return;
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(obj?.items) ? (obj!.items as unknown[]) : [];
      // 안 넘어왔거나 모르는 값이면 null = 탭을 바꾸지 않는다(toPrPurpose 는 모르는 값을 재고 보충으로 바꾸므로 여기선 쓰지 않는다)
      const purpose: PrPurpose | null = (PR_PURPOSES as readonly string[]).includes(String(obj?.purpose ?? "")) ? (obj!.purpose as PrPurpose) : null;
      const lines: NewLine[] = [];
      const missed: string[] = [];
      for (const it of arr as { sku?: unknown; qty?: unknown }[]) {
        const sku = String(it?.sku ?? "").trim();
        if (!sku) continue;
        const p = products.find((x) => (x.sku || "").toUpperCase() === sku.toUpperCase());
        if (!p) { missed.push(sku); continue; }
        const qty = Math.max(0, Math.round(Number(it?.qty) || 0));
        lines.push({ received: 0, product_id: p.product_id, sku: p.sku, name: p.name, spec: p.spec, unit: p.unit, stock: p.qty, requested_qty: qty ? String(qty) : "", memo: "" });
      }
      if (missed.length) setError(`넘어온 품목 중 ${qtyText(missed.length, "종")}은 품목 목록에 없어 제외했습니다: ${missed.join(", ")} (묶음이거나 SKU 미등록)`);
      if (lines.length) {
        if (purpose) setTab(purpose); // 모달 기본 요청도 탭을 따라간다
        setPrefill(lines); setCreateOpen(true);
      }
    } catch { /* 형식 오류 — 무시 */ }
  }, [products]);

  // 목록 갱신 후 펼친 요청서 최신본 반영
  function applyUpdated(updated: ProductionRequest) {
    setRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  }

  async function createRequest(payload: unknown) {
    setBusy(true); setError("");
    try {
      const j = await (await fetch("/api/production/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })).json();
      if (!j.ok) throw new Error(j.error || "요청서를 만들지 못했습니다. [요청서 만들기]를 다시 누르세요.");
      setCreateOpen(false);
      setPrefill(null); // 소비 완료 — 안 지우면 다음 '+ 새 생산 요청'에 방금 요청한 품목이 다시 채워져 중복 요청이 된다
      void loadRec(); // 방금 만든 요청서 잔여가 '입고 예정'에 반영되도록 권장 재조회
      await load();
      if (j.request?.purpose) setTab(toPrPurpose(j.request.purpose)); // 창에서 용도를 바꿔 만들었으면 그 탭으로 — 안 보이면 또 만든다
      setExpandedId(j.request?.id ?? null);
    } catch (e) { setError(e instanceof Error ? e.message : "요청서를 만들지 못했습니다. [요청서 만들기]를 다시 누르세요."); }
    setBusy(false);
  }

  async function updateRequest(id: string, payload: unknown) {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/production/requests/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const j = await res.json();
      // 409(그사이 완료·취소·상태 변경) — 창을 닫아 새로 읽은 목록과 오류가 보이게 한다(창이 가리면 같은 저장을 되풀이한다)
      if (!j.ok) { if (res.status === 409) { setEditReq(null); setCreateOpen(false); void load(); window.scrollTo({ top: 0, behavior: "smooth" }); } throw new Error(j.error || "수정을 저장하지 못했습니다. [수정 저장]을 다시 누르세요."); }
      applyUpdated(j.request);
      setEditReq(null);
      void loadRec(); // 수량·상태 변경 = 잔여 변경 → 입고 예정·권장 재조회
    } catch (e) { setError(e instanceof Error ? e.message : "수정을 저장하지 못했습니다. [수정 저장]을 다시 누르세요."); }
    setBusy(false);
  }

  // 프로모션 마감·취소·[합류 다시 실행] = 소매 합류 결과 배너
  type PromoRel = { moved: { name: string; qty: number }[]; kept: { name: string; qty: number }[]; failed: string[]; unlinked?: string[]; error?: string };
  function showRelease(label: string, pr: PromoRel) {
    const list = (xs: { name: string; qty: number }[]) => xs.map((x) => itemText({ name: x.name, qty: x.qty })).join(", ");
    if (pr.error) { setNotice({ warn: true, text: `${label}했지만 프로모션 재고를 소매로 옮기지 못했습니다(${pr.error}) — 행의 [합류 다시 실행]을 누르거나 '재고 이동'에서 프로모션에서 소매로 직접 옮기세요.` }); return; }
    setNotice({
      warn: pr.failed.length > 0 || (pr.unlinked?.length ?? 0) > 0,
      text: [
        pr.moved.length ? `${label} — 프로모션 재고를 소매로 옮겼습니다: ${list(pr.moved)}.` : `${label} — 소매로 옮길 프로모션 재고가 없습니다.`,
        pr.kept.length ? `다른 열린 프로모션 요청서 몫으로 남김: ${list(pr.kept)}.` : "",
        pr.failed.length ? `옮기지 못함: ${pr.failed.join(", ")} — 행의 [합류 다시 실행]을 누르거나 '재고 이동'에서 직접 옮기세요.` : "",
        pr.unlinked?.length ? `이행 정리 실패: ${pr.unlinked.join(", ")} — 다시 열면 확보분이 남은 것처럼 보일 수 있습니다.` : "",
      ].filter(Boolean).join(" "),
    });
  }

  // expect_status = 화면이 알고 있던 상태 — 그사이 자동 완료·취소됐으면 서버가 409 로 거부하고 목록을 새로 읽는다(스냅샷으로 되살리기 방지)
  //  프로모션 다시 열기는 소매로 넘어간 확보분이 있으면 서버가 확인을 요구한다(need_confirm) — 확인하면 confirm_reopen 으로 다시 보낸다.
  async function patchStatus(id: string, status: PrStatus, expect?: PrStatus, extra?: Record<string, unknown>) {
    setBusy(true); setError(""); setNotice(null);
    let retry: Record<string, unknown> | null = null;
    try {
      const res = await fetch(`/api/production/requests/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, ...(expect ? { expect_status: expect } : {}), ...(extra || {}) }) });
      const j = await res.json();
      if (!j.ok && res.status === 409 && j.need_confirm === "reopen_promo") {
        if (await confirm({ title: "프로모션 요청서 다시 열기", body: String(j.error), action: "그래도 다시 열기" })) retry = { confirm_reopen: true };
      } else {
        if (!j.ok) { if (res.status === 409) void load(); throw new Error(j.error || "상태를 바꾸지 못했습니다. [다시 불러오기] 뒤 다시 누르세요."); }
        applyUpdated(j.request);
        if (j.promo_release) showRelease(status, j.promo_release as PromoRel);
        if (j.warning) setNotice({ warn: true, text: String(j.warning) });
        void loadRec(); // 완료·취소·다시 열기 = 입고 예정 변경
      }
    } catch (e) { setError(e instanceof Error ? e.message : "상태를 바꾸지 못했습니다. [다시 불러오기] 뒤 다시 누르세요."); }
    setBusy(false);
    if (retry) await patchStatus(id, status, expect, retry);
  }

  // [합류 다시 실행] — 닫힌 프로모션 요청서인데 소매 합류가 끝나지 않은 것(합류 미확인)
  async function rerunRelease(r: ProductionRequest) {
    if (!(await confirm({ title: `${r.req_no || "이 요청서"} 프로모션 재고 소매 합류`, body: "프로모션 칸의 확보분이 소매로 옮겨집니다. 같은 품목의 다른 열린 프로모션 요청서에 배정된 수량은 남깁니다.", action: "합류 다시 실행" }))) return;
    setBusy(true); setError(""); setNotice(null);
    try {
      let res = await fetch(`/api/production/requests/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "promo_release" }) });
      let j = await res.json();
      // 합류 시작 기록이 없는 요청서(이전 버전에서 마감) — 합류는 그때 돌았다. 다시 돌리지 않고 완료 표시만 할지 묻는다
      if (!j.ok && j.code === "promo_legacy") {
        if (!(await confirm({ title: "합류 완료로 표시", body: String(j.confirm || j.error), action: "완료로 표시", danger: false }))) { setBusy(false); return; }
        res = await fetch(`/api/production/requests/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "promo_release", mark_released: true }) });
        j = await res.json();
      }
      if (!j.ok) { if (res.status === 409) void load(); throw new Error(j.error || "합류를 다시 실행하지 못했습니다. [다시 불러오기] 뒤 다시 누르세요."); }
      applyUpdated(j.request);
      if (j.marked) setNotice({ warn: false, text: `${r.req_no || "요청서"} 합류 완료로 표시했습니다 — 프로모션 칸에 남은 재고가 있으면 [재고 이동]에서 옮기세요.` });
      if (j.promo_release) showRelease("합류", j.promo_release as PromoRel);
    } catch (e) { setError(e instanceof Error ? e.message : "합류를 다시 실행하지 못했습니다. [다시 불러오기] 뒤 다시 누르세요."); }
    setBusy(false);
  }

  // 입고 연결 해제 — 원장(재고)은 그대로, 이 요청서 연결만 뺀다(S11)
  async function unlinkReceipt(id: string, rid: string) {
    if (!(await confirm({ title: "입고의 요청서 연결 해제", body: "재고(입고 기록)는 그대로이고, 이 요청서의 입고 수량에서만 빠집니다.", action: "연결 해제" }))) return;
    setBusy(true); setError(""); setNotice(null);
    try {
      const j = await (await fetch(`/api/production/requests/${id}/link?rid=${rid}`, { method: "DELETE" })).json();
      if (!j.ok) throw new Error(j.error || "연결을 해제하지 못했습니다. [다시 불러오기] 뒤 다시 누르세요.");
      applyUpdated(j.request);
      void loadRec(); // 연결 해제 = 잔여 복원
    } catch (e) { setError(e instanceof Error ? e.message : "연결을 해제하지 못했습니다. [다시 불러오기] 뒤 다시 누르세요."); }
    setBusy(false);
  }

  async function removeRequest(r: ProductionRequest) {
    // 입고 기록이 있으면 삭제 불가(입고 증거·재고 정합) → '취소' 상태 전환으로 대체.
    const hasReceipts = r.items.some((it) => it.receipts.length > 0);
    // 제조사 요청의 미입고 잔여는 재고 목록 '입고 예정'으로 권장생산에서 빠져 있다 — 닫으면 그만큼 권장이 다시 올라간다
    const remain = openRemainQty(r.items);
    const inbNote = r.purpose === "재고 보충" && remain > 0 ? ` 미입고 ${qtyText(remain)}는 '입고 예정'에서 빠져 재고 목록의 권장생산이 그만큼 늘어납니다.`
      : r.purpose === "도매 납품" && remain > 0 ? ` 미이동 ${qtyText(remain)}는 도매 '입고 예정'에서 빠져 도매 권장생산이 그만큼 늘어납니다.`
      : r.purpose === "프로모션" && hasReceipts ? " 취소하면 이 요청서 품목의 프로모션 재고가 소매로 넘어갑니다(같은 품목의 다른 열린 프로모션 요청서에 배정된 수량은 남깁니다)." : "";
    const name = r.req_no || "이 요청서";
    if (hasReceipts) {
      if (!(await confirm({ title: `${name} 취소 처리`, body: `입고 기록이 있어 삭제할 수 없습니다. 대신 '취소' 상태로 바꾸면 기록은 보존되고 목록·이행률에서 빠집니다.${inbNote}`, action: "취소 처리" }))) return;
      await patchStatus(r.id, "취소", r.status);
      return;
    }
    if (!(await confirm({ title: `${name} 삭제`, body: `요청서가 지워집니다.${inbNote}`, action: "요청서 삭제" }))) return;
    setBusy(true); setError("");
    try {
      const j = await (await fetch(`/api/production/requests/${r.id}`, { method: "DELETE" })).json();
      if (!j.ok) throw new Error(j.error || "요청서를 삭제하지 못했습니다. [다시 불러오기] 뒤 다시 누르세요.");
      setRequests((prev) => prev.filter((x) => x.id !== r.id));
      void loadRec();
    } catch (e) { setError(e instanceof Error ? e.message : "요청서를 삭제하지 못했습니다. [다시 불러오기] 뒤 다시 누르세요."); }
    setBusy(false);
  }

  async function cancelReceipt(id: string, rid: string) {
    if (!(await confirm({ title: "입고 취소", body: "이 입고 기록이 지워지고 도매 재고에서도 원복됩니다.", action: "입고 취소" }))) return;
    setBusy(true); setError("");
    try {
      const j = await (await fetch(`/api/production/requests/${id}/receive?rid=${rid}`, { method: "DELETE" })).json();
      if (!j.ok) throw new Error(j.error || "입고를 취소하지 못했습니다. [다시 불러오기] 뒤 다시 누르세요.");
      applyUpdated(j.request);
      void loadRec(); // 입고 취소 = 잔여 복원
    } catch (e) { setError(e instanceof Error ? e.message : "입고를 취소하지 못했습니다. [다시 불러오기] 뒤 다시 누르세요."); }
    setBusy(false);
  }

  const doneCount = useMemo(() => byTab.filter((r) => r.status === "완료" || r.status === "취소").length, [byTab]);
  // 우선순위표 — 열린(요청·진행중) 제조사 요청서의 아직 덜 들어온 품목만. 다 들어온 품목·마감한 요청서는 표에서 빠진다.
  const prioritySheet = useMemo(() => prioritySections(requests), [requests]);
  // 종료일 지난 열린 제조사·도매 요청서(현재 탭) — 잔여가 입고 예정에 남아 권장을 누르므로 마감(또는 종료일 수정) 대상.
  //  도매 요청 잔여는 도매 탭 권장에서 빠진다(2026-09-29) — 자동 마감이 없어 잊힌 요청이 도매 권장을 누른다.
  const overdueOpen = useMemo(() => {
    const t = todayIso();
    if (tab !== "재고 보충" && tab !== "도매 납품") return 0;
    return requests.filter((r) => r.purpose === tab && (r.status === "요청" || r.status === "진행중") && !!r.due_date && r.due_date < t && openRemainQty(r.items) > 0).length;
  }, [requests, tab]);

  // 행사일(목표일)이 된 열린 프로모션 요청서 — 자동 합류가 없으니(2026-10-06) 사람이 '마감'해야 확보분이 소매로 간다
  const promoDue = useMemo(() => {
    if (tab !== "프로모션") return 0;
    const t = todayIso();
    return requests.filter((r) => r.purpose === "프로모션" && (r.status === "요청" || r.status === "진행중") && !!r.due_date && r.due_date <= t).length;
  }, [requests, tab]);

  // 확정(옛 '담당 확인', 2026-10-29 대표) — 담당자=본인 기록 + 진행중 전환. 확정된 요청서만 재고 목록 '입고 예정'에 잡힌다(production-inbound).
  async function confirmRequest(r: ProductionRequest) {
    await updateRequest(r.id, { assignee: userName || "확정", status: r.status === "요청" ? "진행중" : r.status, expect_status: r.status });
  }
  // 확정 해제(드롭다운에서 '확정 필요'로 되돌림) — 담당 비우고 요청으로. 입고 예정에서 빠진다.
  async function unconfirmRequest(r: ProductionRequest) {
    await updateRequest(r.id, { assignee: "", status: "요청", expect_status: r.status });
  }

  return (
    <div>
      {/* 이 화면의 인쇄는 우선순위표뿐이다 — 목록·창은 인쇄에서 빼고, 표는 인쇄할 때만 보인다 */}
      <PrioritySheet sections={prioritySheet} />
      <div className="no-print">
      {error && <div className="b2b-error" style={{ marginBottom: 12 }}>{error}</div>}
      {notice && <div className={notice.warn ? "sm-warn" : "sm-success"} style={{ marginBottom: 12 }}>{notice.text}</div>}

      <div className="sm-row" style={{ justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
        <div className="sm-row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <div className="sm-tabs" style={{ margin: 0 }}>
            {PR_PURPOSES.map((pp) => (
              <button key={pp} className={`sm-tab ${tab === pp ? "is-active" : ""}`} onClick={() => setTab(pp)}>{PR_PURPOSE_LABEL[pp]} 요청<span className="sm-tab-count">{tabCounts.get(pp) || 0}</span></button>
            ))}
          </div>
          {tab === "프로모션" && promoDue > 0 && (
            <span className="b2b-status-pill" style={{ background: "var(--sm-danger-bg)", color: "var(--sm-danger)" }}>행사일이 된 프로모션 요청서 {qtyText(promoDue, "건")} — '마감'을 누르면 확보분이 소매로 넘어갑니다</span>
          )}
          {(tab === "재고 보충" || tab === "도매 납품") && overdueOpen > 0 && (
            <span className="b2b-status-pill" style={{ background: "var(--sm-danger-bg)", color: "var(--sm-danger)" }}>종료일 지난 요청서 {qtyText(overdueOpen, "건")} — 마감하거나 종료일을 고치세요</span>
          )}
          <label className="sm-row" style={{ gap: 6, fontSize: 13, color: "var(--sm-text-mid)", cursor: "pointer" }}>
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> 완료·취소 보기 <span className="sm-faint" style={{ fontSize: 12 }}>({doneCount})</span>
          </label>
        </div>
        <div className="sm-row" style={{ gap: 8 }}>
          <button className="b2b-btn-secondary" onClick={() => { load(); void loadRec(); }} disabled={loading}>{loading ? "불러오는 중..." : "다시 불러오기"}</button>
          {tab === "재고 보충" && <button className="b2b-btn-secondary" onClick={() => window.print()} disabled={loading || prioritySheet.length === 0}>우선순위표 출력</button>}
          <button className="b2b-btn-primary" onClick={() => { setError(""); setCreateOpen(true); }} disabled={busy}>+ 새 생산 요청</button>
        </div>
      </div>

      {!isFactoryPurpose(tab) && wholesaleSummary.length > 0 && (
        <section className="b2b-form-section" style={{ marginBottom: 16 }}>
          <div className="b2b-form-section-title" style={{ marginBottom: 10 }}>{PR_PURPOSE_LABEL[tab]} 요청 종합 <span className="sm-faint" style={{ fontWeight: 400, textTransform: "none" }}>(열린 요청 기준)</span></div>
          <div className="b2b-table-wrap">
            <table className="b2b-table" style={{ tableLayout: "fixed", minWidth: 560, fontSize: 13 }}>
              <thead><tr><th>품목</th><th className="num" style={{ width: "14%" }}>요청</th><th className="num" style={{ width: "14%" }}>이전 완료</th><th className="num" style={{ width: "14%" }}>잔여</th><th className="num" style={{ width: "12%" }}>이행률</th></tr></thead>
              <tbody>
                {wholesaleSummary.map((r) => {
                  const remain = r.requested - r.received;
                  const pct = r.requested > 0 ? Math.round((r.received / r.requested) * 100) : 0;
                  return (
                    <tr key={`${r.name}-${r.sku}`}>
                      <td style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}{r.sku ? <span className="sm-faint" style={{ marginLeft: 6, fontSize: 12 }}>{r.sku}</span> : null}</td>
                      <td className="num b2b-money">{qty(r.requested)}</td>
                      <td className="num b2b-money">{qty(r.received)}</td>
                      <td className="num b2b-money" style={{ fontWeight: 600, color: remain > 0 ? undefined : "var(--sm-success)" }}>{qty(remain)}</td>
                      <td className="num" style={{ color: pct >= 100 ? "var(--sm-success)" : "var(--sm-text-mid)" }}>{pct}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {loading ? (
        <div className="b2b-loading">불러오는 중...</div>
      ) : displayed.length === 0 ? (
        <div className="b2b-empty">{showDone ? `${PR_PURPOSE_LABEL[tab]} 요청이 없습니다.` : `진행 중인 ${PR_PURPOSE_LABEL[tab]} 요청이 없습니다.`}</div>
      ) : (
        <section className="b2b-form-section">
        <div className="b2b-form-section-title" style={{ marginBottom: 10 }}>{PR_PURPOSE_LABEL[tab]} 요청 목록</div>
        <div className="b2b-table-wrap">
          {/* tableLayout fixed — 탭(제조사/도매) 전환 시 내용 길이와 무관하게 두 탭의 표 모양 동일 */}
          <table className="b2b-table is-clickable" style={{ tableLayout: "fixed", minWidth: 940 }}>
            <thead>
              <tr>
                <th style={{ width: 28 }}></th>
                <th style={{ width: "9%" }}>요청번호</th>
                <th>품목</th>
                <th className="b2b-col-date" style={{ width: "11%" }}>진행</th>
                <th className="b2b-col-date" style={{ width: "9%" }}>요청일</th>
                <th className="b2b-col-date" style={{ width: "11%" }}>마감일</th>
                <th className="b2b-col-date" style={{ width: "9%" }}>확정</th>
                <th style={{ width: "18%" }}></th>
              </tr>
            </thead>
            <tbody>
              {displayed.map((r) => (
                <RequestRow
                  key={r.id} req={r} expanded={expandedId === r.id} busy={busy}
                  onToggle={() => setExpandedId(expandedId === r.id ? null : r.id)}
                  onCancelReceipt={(rid) => cancelReceipt(r.id, rid)}
                  onUnlink={(rid) => unlinkReceipt(r.id, rid)}
                  onLink={() => { setError(""); setLinkReq(r); }}
                  onRerunRelease={() => rerunRelease(r)}
                  onStatus={(s) => patchStatus(r.id, s, r.status)}
                  onConfirm={() => confirmRequest(r)}
                  onUnconfirm={() => unconfirmRequest(r)}
                  onEdit={() => { setError(""); setEditReq(r); }}
                  onDelete={() => removeRequest(r)}
                />
              ))}
            </tbody>
          </table>
        </div>
        </section>
      )}

      {createOpen && <RequestModal products={products} retailQty={retailQty} wholesaleNeed={wholesaleNeed} error={error} recRetail={recRetail} recWhole={recWhole} recWholeReq={recWholeReq} wholeReqOk={wholeReqOk} recReady={recReady} inbOk={inbOk} settingsOk={settingsOk} prefill={prefill ?? undefined} defaultPurpose={tab} busy={busy} onClose={() => { setCreateOpen(false); setPrefill(null); }} onSubmit={createRequest} onReloadRec={() => { void loadRec(); }} />}
      {linkReq && (
        <LinkModal
          req={linkReq}
          onClose={() => setLinkReq(null)}
          onLinked={(updated, text, warn) => { applyUpdated(updated); setLinkReq(null); setNotice({ warn, text }); void loadRec(); }}
        />
      )}
      {editReq && <RequestModal initial={editReq} products={products} retailQty={retailQty} wholesaleNeed={wholesaleNeed} error={error} recRetail={recRetail} recWhole={recWhole} recWholeReq={recWholeReq} wholeReqOk={wholeReqOk} recReady={recReady} inbOk={inbOk} settingsOk={settingsOk} busy={busy} onClose={() => setEditReq(null)} onSubmit={(payload) => updateRequest(editReq.id, payload)} onReloadRec={() => { void loadRec(); }} />}
      </div>
    </div>
  );
}

// ───────────────────────────── 우선순위표(출력용) ─────────────────────────────
// 열린(요청·진행중) 제조사 요청서마다 한 묶음 — 품목은 우선순위 순, 순번 없는 품목은 뒤.
//  요청 수량만큼 다 들어온 품목은 뺀다(생산이 끝난 것). 남은 품목이 없는 요청서·마감한 요청서도 빠진다.
//  묶음 순서 = 생산종료일이 이른 요청서 먼저.
type PrioritySection = { req: ProductionRequest; rows: PrItem[] };
function prioritySections(requests: ProductionRequest[]): PrioritySection[] {
  return requests
    .filter((r) => toPrPurpose(r.purpose) === "재고 보충" && (r.status === "요청" || r.status === "진행중"))
    .map((r) => ({ req: r, rows: byPriority(r.items).filter((it) => it.requested_qty > 0 && it.received_qty < it.requested_qty) }))
    .filter((s) => s.rows.length > 0)
    .sort((a, b) => (a.req.due_date || "9999").localeCompare(b.req.due_date || "9999") || a.req.request_date.localeCompare(b.req.request_date) || (a.req.req_no || "").localeCompare(b.req.req_no || ""));
}

function PrioritySheet({ sections }: { sections: PrioritySection[] }) {
  // 인쇄물은 회색 토큰이 옅게 나온다 — 글자는 전부 검정
  const cell = { color: "var(--sm-black)" } as const;
  return (
    <div className="print-only">
      <h1 style={{ fontSize: 24, fontWeight: 600, margin: "0 0 4px", color: "var(--sm-black)" }}>생산 우선순위표</h1>
      <p style={{ fontSize: 13, margin: "0 0 16px", color: "var(--sm-black)" }}>출력일 {todayIso()}</p>
      {sections.map(({ req, rows }) => (
        <section key={req.id} style={{ marginBottom: 20, pageBreakInside: "avoid" }}>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6, color: "var(--sm-black)" }}>
            {req.req_no || "요청서"}{req.title ? ` · ${req.title}` : ""} · 생산기간 {dateRange(req.prod_start || req.request_date, req.due_date)}{req.status === "요청" ? " · 확정 필요" : ""}
          </div>
          <table className="b2b-table" style={{ tableLayout: "fixed", width: "100%" }}>
            <thead>
              <tr>
                <th style={{ ...cell, width: "9%" }}>우선순위</th>
                <th style={cell}>품목</th>
                <th className="num" style={{ ...cell, width: "11%" }}>요청</th>
                <th className="num" style={{ ...cell, width: "11%" }}>입고</th>
                <th className="num" style={{ ...cell, width: "11%" }}>잔여</th>
                <th style={{ ...cell, width: "24%" }}>메모</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((it) => (
                <tr key={it.id}>
                  <td style={{ ...cell, fontWeight: 600 }}>{it.priority ?? "-"}</td>
                  <td style={cell}>{it.name}{it.spec ? ` · ${it.spec}` : ""}{it.sku ? <span style={{ marginLeft: 6, fontSize: 12 }}>{it.sku}</span> : null}</td>
                  <td className="num" style={cell}>{qty(it.requested_qty)}</td>
                  <td className="num" style={cell}>{qty(it.received_qty)}</td>
                  <td className="num" style={{ ...cell, fontWeight: 600 }}>{qty(r2(it.requested_qty - it.received_qty))}</td>
                  <td style={cell}>{it.memo || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

// 진행(입고/요청) 표시 — 테이블 셀용 텍스트. 초과=danger, 완료=success, 그 외 회색.
function ProgressCell({ received, requested, released }: { received: number; requested: number; released?: number }) {
  const over = received > requested;
  const done = requested > 0 && received >= requested;
  const color = over ? "var(--sm-danger)" : done ? "var(--sm-success)" : "var(--sm-text-mid)";
  const pct = requested > 0 ? (received / requested) * 100 : null;
  // 열 너비(fixed layout)를 넘지 않게 %는 둘째 줄로 — 숫자가 길어도 옆 칸을 침범하지 않는다
  //  프로모션은 이행 = 순확보(마감·취소로 소매에 넘어간 양을 뺀 값) — 넘어간 양은 둘째 줄에 따로
  return (
    <span style={{ fontSize: 13, fontWeight: 500, color, whiteSpace: "nowrap" }}>
      {qty(received)} / {qty(requested)}
      {pct != null && <span className="sm-faint" style={{ display: "block", fontSize: 12, fontWeight: 400 }}>({Math.round(pct)}%{released ? `, 소매 합류 ${qty(released)}` : ""})</span>}
    </span>
  );
}

// 발주관리 테이블과 동일한 형태 — 한 줄=한 요청, 클릭하면 그 아래 확장 행으로 입고 처리 상세가 펼쳐짐.
function RequestRow({ req, expanded, busy, onToggle, onCancelReceipt, onUnlink, onLink, onRerunRelease, onStatus, onConfirm, onUnconfirm, onEdit, onDelete }: {
  req: ProductionRequest; expanded: boolean; busy: boolean;
  onToggle: () => void;
  onCancelReceipt: (rid: string) => void;
  onUnlink: (rid: string) => void;
  onLink: () => void;
  onRerunRelease: () => void;
  onStatus: (s: PrStatus) => void;
  onConfirm: () => void;
  onUnconfirm: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const confirm = useConfirm();
  const suggestComplete = req.status === "진행중" && allLinesFilled(req.items);
  const editable = req.status === "요청" || req.status === "진행중";
  // 합류 미확인 — 닫힌 프로모션인데 소매 합류 완료 표시(136)가 비어 있다(마감 중 끊김·일부 실패). 미적용이면 undefined → 표시 안 함
  //  이전 버전에서 마감된 건(시작 기록 없음)도 여기 뜬다 — [합류 다시 실행]을 누르면 서버가 다시 돌리지 않고 '완료로 표시만'을 묻는다(promo_legacy)
  const releasePending = req.purpose === "프로모션" && (req.status === "완료" || req.status === "취소") && req.promo_released_at === null;
  // 요청수량 0 = 요청서에 없던 품목이 그 주간에 입고돼 자동으로 붙은 줄 — '×0' 대신 그 뜻을 적는다
  //  품목 표기는 공용 ItemLabel/itemText('상품명 · 규격 ×수량') 하나 — 뒤에 붙는 '(요청서에 없음 +N)' 만 이 화면 고유
  const unreq = (it: PrItem) => it.requested_qty <= 0 && it.memo === UNREQUESTED_ITEM_MEMO;
  const itemLabel = (it: PrItem) => unreq(it) ? `${itemText({ name: it.name, spec: it.spec })} (요청서에 없음 +${qty(it.received_qty)})` : itemText({ name: it.name, spec: it.spec, qty: it.requested_qty });
  const itemPreview = req.items.slice(0, 2).map((it, i) => (
    <span key={it.id || i}>{i > 0 ? ", " : ""}{unreq(it) ? <><ItemLabel name={it.name} spec={it.spec} /> (요청서에 없음 +{qty(it.received_qty)})</> : <ItemLabel name={it.name} spec={it.spec} qty={it.requested_qty} />}</span>
  ));
  // 셀이 말줄임으로 잘리므로 전체 품목은 마우스 오버 툴팁으로 — 한 줄에 한 품목
  const itemsFull = req.items.map(itemLabel).join("\n");
  return (
    <>
      <tr onClick={onToggle} className={expanded ? "is-parent" : ""}>
        <td style={{ padding: "8px", color: "var(--sm-text-light)" }}>{expanded ? "▾" : "▸"}</td>
        <td style={{ whiteSpace: "nowrap" }}>
          <span style={{ fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontWeight: 600, color: "var(--sm-dark)" }}>{req.req_no || "—"}</span>
          {req.title ? <span className="sm-faint" style={{ display: "block", fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>{req.title}</span> : null}
        </td>
        <td title={itemsFull} style={{ fontSize: 13, color: "var(--sm-text-mid)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {req.items.length ? itemPreview : "품목 없음"}
          {req.items.length > 2 ? <span className="sm-faint"> 외 {qtyText(req.items.length - 2, "종")}</span> : null}
        </td>
        <td className="b2b-col-date"><ProgressCell received={req.total_received} requested={req.total_requested} released={req.total_released} /></td>
        <td className="b2b-col-date" style={{ whiteSpace: "nowrap" }}>
          {req.request_date}
          {req.requested_by ? <span className="sm-faint" style={{ display: "block", fontSize: 12 }}>{req.requested_by}</span> : null}
        </td>
        <td className="b2b-col-date" style={{ whiteSpace: "nowrap" }}>
          {req.due_date || "-"}
          {req.purpose === "재고 보충" && req.prod_start ? <span className="sm-faint" style={{ display: "block", fontSize: 12 }}>{dateRange(req.prod_start, req.due_date)}</span> : null}
          {/* 종료일이 지났는데 열려 있으면 마감(또는 종료일 수정)이 필요하다 — 잔여가 입고 예정에 남아 권장을 누른다 */}
          {(req.purpose === "재고 보충" || req.purpose === "도매 납품") && (req.status === "요청" || req.status === "진행중") && req.due_date && req.due_date < todayIso() && openRemainQty(req.items) > 0
            ? <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--sm-danger)" }}>지남 (잔여 {qty(openRemainQty(req.items))})</span> : null}
          {req.purpose === "프로모션" && (req.status === "요청" || req.status === "진행중") && req.due_date && req.due_date <= todayIso()
            ? <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--sm-danger)" }}>행사일</span> : null}
          {releasePending ? <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--sm-danger)" }}>합류 미확인</span> : null}
        </td>
        <td className="b2b-col-date" onClick={(e) => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
          {/* 확정 드롭다운(도매 발주의 상태 select 와 같은 모양, 2026-10-29 대표) — '확정 필요' ▸ '확정'. 확정 = 담당 본인 기록 + 진행중 전환 → 입고 예정에 잡힌다.
              되돌리면 담당 비움 + 요청(입고 예정에서 빠짐). 닫힌 요청서(완료·취소)는 담당 이름과 상태만 보인다. */}
          {(req.status === "요청" || req.status === "진행중") ? (() => {
            const confirmed = req.status === "진행중";
            const color = confirmed ? { bg: "var(--sm-success-bg)", fg: "var(--sm-success)" } : { bg: "var(--sm-warning-bg)", fg: "var(--sm-warning)" };
            return (
              <span style={{ display: "inline-flex", flexDirection: "column", gap: 2 }}>
                <select className="b2b-status-select" value={confirmed ? "확정" : "확정 필요"} disabled={busy}
                  onChange={(e) => { if (e.target.value === "확정" && !confirmed) onConfirm(); else if (e.target.value === "확정 필요" && confirmed) onUnconfirm(); }}
                  title={confirmed ? `담당 ${req.assignee || "-"} · 확정된 요청서만 재고 목록 입고 예정에 잡힙니다` : "확정하면 담당이 본인으로 기록되고 재고 목록 입고 예정에 잡힙니다"}
                  style={{ background: color.bg, color: color.fg }}>
                  <option value="확정 필요">확정 필요</option>
                  <option value="확정">확정</option>
                </select>
                {confirmed && req.assignee && <span className="sm-faint" style={{ fontSize: 11, paddingLeft: 2 }}>{req.assignee}</span>}
              </span>
            );
          })() : (
            <span style={{ fontSize: 13, fontWeight: 500 }}>{req.assignee || <span className="sm-faint">-</span>}
              <span className="sm-faint" style={{ marginLeft: 5, fontSize: 12 }}>{req.status}</span>
            </span>
          )}
        </td>
        <td onClick={(e) => e.stopPropagation()} style={{ paddingLeft: 8, paddingRight: 8 }}>
          {/* 행 액션 4개(요청서 · 수정 · 삭제 · 마감)는 같은 버튼 모양·글꼴 — 대표 지시. 닫힌 요청서는 마감 대신 다시 열기 */}
          <div className="sm-row" style={{ gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
          {/* prefetch 끔 — 목록의 줄 수만큼 미리 요청이 나가지 않게 */}
          <Link prefetch={false} className="b2b-btn-secondary" style={ACT} href={`/production/request/${req.id}/sheet`}>요청서 보기</Link>
          {editable && <button className="b2b-btn-secondary" style={ACT} disabled={busy} onClick={onEdit}>수정</button>}
          {(req.status === "완료" || req.status === "취소") ? (
            <>
              {releasePending && <button className="b2b-btn-secondary" style={ACT} disabled={busy} onClick={onRerunRelease}>합류 다시 실행</button>}
              <button className="b2b-btn-secondary" style={ACT} disabled={busy} onClick={() => onStatus("진행중")}>다시 열기</button>
            </>
          ) : (
            <>
              <button className="b2b-btn-secondary" style={ACT} disabled={busy} onClick={onDelete}>삭제</button>
              {/* 마감 — 전 품목 100%면 자동으로 닫히지만, 덜 들어온 채 끝낼 때 사람이 닫는다(수동 마감은 입고 취소로 되살아나지 않음).
                  프로모션은 자동으로 닫히지 않고 마감 = 확보분 소매 합류(2026-10-06) */}
              <button className="b2b-btn-secondary" style={ACT} disabled={busy}
                onClick={async () => {
                  const pct = req.total_requested > 0 ? Math.round((req.total_received / req.total_requested) * 100) : 0;
                  const remain = openRemainQty(req.items);
                  const inbNote = req.purpose === "재고 보충" && remain > 0
                    ? ` 미입고 ${qtyText(remain)}는 입고 예정에서 빠집니다. 아직 올 물량이면 마감하지 마세요.`
                    : req.purpose === "도매 납품" && remain > 0
                    ? ` 미이동 ${qtyText(remain)}는 도매 입고 예정에서 빠집니다. 아직 옮길 물량이면 마감하지 마세요.`
                    : req.purpose === "프로모션"
                    ? " 마감하면 이 요청서 품목의 프로모션 재고가 소매로 넘어갑니다(같은 품목의 다른 열린 프로모션 요청서에 배정된 수량은 남깁니다). 행사 판매를 시작할 때 누르세요."
                    : "";
                  // 마감은 입고 예정·프로모션 합류(원장)가 바뀌어 되돌리기 토스트가 아니라 모달
                  if (await confirm({ title: `${req.req_no || "요청서"} 마감`, body: `이행률 ${pct}% (${qty(req.total_received)}/${qty(req.total_requested)}).${inbNote}`, action: "마감" })) onStatus("완료");
                }}>마감</button>
            </>
          )}
          </div>
        </td>
      </tr>

      {expanded && (
        <tr className="b2b-child-row">
          <td></td>
          <td colSpan={7} style={{ padding: "8px 18px 16px" }}>
            {req.memo && <p className="sm-faint" style={{ fontSize: 13, marginBottom: 10, whiteSpace: "pre-line" }}>메모: {req.memo}</p>}
            {/* 연결 안 된 소매 입고(조기 납품·'연결 안 함'·연결 실패)를 이 요청서에 붙인다 — 원장은 그대로, 연결만 */}
            {req.purpose === "재고 보충" && editable && (
              <div className="sm-row" style={{ justifyContent: "flex-end", marginBottom: 8 }}>
                <button className="b2b-btn-secondary" style={ACT} disabled={busy} onClick={onLink}>입고 연결</button>
              </div>
            )}
            <div className="b2b-table-wrap">
              <table className="b2b-table" style={{ tableLayout: "fixed", minWidth: 700 }}>
                <thead>
                  <tr>{req.purpose === "재고 보충" && <th className="num" style={{ width: "9%" }}>우선순위</th>}<th>품목</th><th className="num" style={{ width: "12%" }}>요청</th><th className="num" style={{ width: "12%" }}>{req.purpose === "재고 보충" ? "입고" : "이전"}</th><th className="num" style={{ width: "12%" }}>잔여</th><th style={{ width: "10%" }}>상태</th><th style={{ width: "18%" }}>입고 이력</th></tr>
                </thead>
                <tbody>
                  {(req.purpose === "재고 보충" ? byPriority(req.items) : req.items).map((it) => (
                    <ItemRow key={it.id} item={it} factory={req.purpose === "재고 보충"} canEdit={req.status !== "완료" && req.status !== "취소"} busy={busy} onCancelReceipt={onCancelReceipt} onUnlink={onUnlink} />
                  ))}
                </tbody>
              </table>
            </div>

            {suggestComplete && (req.status === "요청" || req.status === "진행중") && (
              <p style={{ fontSize: 13, color: "var(--sm-success)", margin: "10px 0 0" }}>{req.purpose === "프로모션"
                ? "모든 품목이 배정됐습니다 — 행사 판매를 시작할 때 행의 '마감'을 누르면 확보분이 소매로 넘어갑니다."
                : "모든 품목이 요청 수량 이상 들어왔습니다 — 행의 '마감'을 누르세요."}</p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function ItemRow({ item, factory, canEdit, busy, onCancelReceipt, onUnlink }: {
  item: PrItem; factory: boolean; canEdit: boolean; busy: boolean;
  onCancelReceipt: (rid: string) => void;
  onUnlink: (rid: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const remaining = item.requested_qty - item.received_qty;
  const st = lineState(item.requested_qty, item.received_qty);

  return (
    <>
      <tr>
        {factory && <td className="num" style={{ fontWeight: 600, color: item.priority ? undefined : "var(--sm-text-light)" }}>{item.priority ?? "-"}</td>}
        <td>
          <div style={{ fontWeight: 500 }}>{item.name}</div>
          <div style={{ fontSize: 13, color: "var(--sm-text-light)" }}>{item.sku || ""}{item.spec ? ` · ${item.spec}` : ""}</div>
        </td>
        <td className="num">{st === "요청서에 없음" ? <span className="sm-faint" title="요청서에 없던 품목이 이 주간에 입고돼 자동으로 붙은 줄">-</span> : qty(item.requested_qty)}</td>
        <td className="num" style={{ fontWeight: 600 }}>{qty(item.received_qty)}</td>
        <td className="num" style={{ color: st === "요청서에 없음" ? "var(--sm-text-light)" : remaining > 0 ? "var(--sm-text-mid)" : remaining < 0 ? "var(--sm-danger)" : "var(--sm-success)" }}>{st === "요청서에 없음" ? "-" : qty(remaining)}</td>
        <td><span style={{ fontSize: 13, fontWeight: 600, color: PR_LINE_COLOR[st] }}>{st}</span></td>
        <td>
          {item.receipts.length > 0 ? (
            <button className="b2b-btn-secondary" style={{ padding: "4px 12px" }} disabled={busy} onClick={() => setOpen((v) => !v)}>{open ? "입고 이력 닫기" : "입고 이력 보기"}</button>
          ) : <span style={{ fontSize: 13, color: "var(--sm-text-light)" }}>—</span>}
        </td>
      </tr>

      {open && (
        <tr>
          <td colSpan={factory ? 7 : 6} style={{ background: "var(--sm-bg-subtle)" }}>

            {item.receipts.length > 0 ? (
              <div style={{ marginTop: canEdit ? 10 : 2 }}>
                <div className="sm-faint" style={{ fontSize: 13, fontWeight: 500, marginBottom: 2 }}>입고 이력</div>
                {item.receipts.map((rc) => (
                  <div key={rc.id} className="sm-row" style={{ gap: 8, alignItems: "center", fontSize: 13, padding: "3px 2px", flexWrap: "wrap" }}>
                    <span style={{ color: "var(--sm-text-light)" }}>{rc.receipt_date}</span>
                    <span style={{ fontWeight: 600, color: rc.qty < 0 ? "var(--sm-danger)" : "var(--sm-success)" }}>{rc.qty > 0 ? "+" : ""}{qty(rc.qty)}</span>
                    {rc.received_by && <span style={{ color: "var(--sm-text-mid)" }}>{rc.received_by}</span>}
                    {rc.memo && <span style={{ color: "var(--sm-text-mid)" }}>· {rc.memo}</span>}
                    {/* 원장과 연결된 기록(inv_txn_id)은 원장이 다른 화면 소유 — 여기서 '취소'하면 실제 재고 원장까지 지워진다(S11).
                        제조사 입고 연결은 [연결 해제](연결만 빼고 재고는 그대로), 이동 배정·프로모션 합류는 이동 행에서 취소한다 */}
                    {rc.inv_txn_id && factory
                      ? <button className="b2b-link-btn" style={{ fontSize: 13 }} disabled={busy} onClick={() => onUnlink(rc.id)}>연결 해제</button>
                      : (rc.inv_txn_id || rc.memo?.includes("이전 연동") || rc.memo?.includes("이전 배정"))
                      ? (canEdit || rc.qty < 0) && <Link className="sm-link" style={{ fontSize: 12 }} href="/inventory/move">재고 이동 열기</Link>
                      : !canEdit ? null
                      : (rc.memo?.includes("기간 자동 매칭") || rc.memo?.includes("입고 연결") || rc.memo?.includes("입고/출고 연동"))
                      ? <Link className="sm-link" style={{ fontSize: 12 }} href="/inventory/trade">입고 및 출고 열기</Link>
                      : <button className="b2b-link-btn" style={{ fontSize: 13, color: "var(--sm-danger)" }} disabled={busy} onClick={() => onCancelReceipt(rc.id)}>입고 취소</button>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="sm-faint" style={{ fontSize: 13, margin: "4px 2px" }}>입고 기록이 없습니다.</p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

// 생성/수정 겸용 — initial 이 있으면 수정 모드(기존 라인 id 유지, 입고 있는 라인은 뺄 수 없음).
// 소매 수식 행의 원값 — 수정 창에서 자기 요청서 잔여를 빼고 권장을 다시 계산하는 데 쓴다
type RecRow = { recommend: number; inbound: number; stock: number | null; safety: number; demand: number };

function RequestModal({ initial, prefill, defaultPurpose, products, retailQty, wholesaleNeed, error, recRetail, recWhole, recWholeReq, wholeReqOk, recReady, inbOk, settingsOk, busy, onClose, onSubmit, onReloadRec }: {
  initial?: ProductionRequest; prefill?: NewLine[]; defaultPurpose?: PrPurpose; products: Prod[]; retailQty: Map<string, number>; wholesaleNeed: Map<string, number>; error?: string; recRetail: Map<string, RecRow>; recWhole: Map<string, number>; recWholeReq: Map<string, number>; wholeReqOk: boolean; recReady: boolean; inbOk: boolean; settingsOk: boolean; busy: boolean; onClose: () => void; onSubmit: (payload: unknown) => void;
  onReloadRec: () => void; // 권장 원값(입고 예정·도매 요청 잔여·보정)을 다시 불러온다 — 불러오지 못했다는 경고 안의 [다시 불러오기]
}) {
  const isEdit = !!initial;
  // 재시도 키(136) — 창을 열 때 하나 만들어 재시도에도 같은 키를 보낸다. 응답을 잃고 다시 눌러도 요청서는 한 장(S2)
  const [clientKey] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`));
  const stockOf = (pid: string): number | null => { const p = products.find((x) => x.product_id === pid); return p ? p.qty : null; };
  const [requestedBy, setRequestedBy] = useState(initial?.requested_by || "");
  const [date, setDate] = useState(initial?.request_date || todayIso());
  // 생산 일정(영업일, 2026-09-29 대표 정정): 작성 D → 컨펌·제출 D+1 → 생산 시작 D+3 → 생산 마감 D+7 → 판매 가능 D+8.
  //  제조사 요청 기본값 = 생산시작일 D+3 · 생산종료일 D+7. 도매 납품은 +7영업일. 옛 요청서에 마감일이 비어 있으면 기본값으로 채워서 연다.
  //  확정형(프로모션·도매 대량)은 목표일을 비워 둔다 — 기본값이 그대로 저장되면 그 날짜에 자동 마감·합류가 돈다.
  const initPurpose: PrPurpose = initial?.purpose || defaultPurpose || "재고 보충";
  const [dueDate, setDueDate] = useState(initial ? (initial.due_date || defaultDueDate(initPurpose, initial.request_date) || "") : (defaultDueDate(initPurpose, todayIso()) || ""));
  // 생산시작일(118) — 입고 화면이 기본 요청서를 고르는 기간의 시작(제조사 요청 전용). 새 요청 기본 = D+3영업일.
  //  요청일부터 잡으면 요청 당일 기록된 무관한 입고가 새 요청서에 전량 잡힌다(2026-09-23 사고).
  const [prodStart, setProdStart] = useState(initial ? (initial.prod_start || "") : defaultProdStart(todayIso()));
  const datesTouched = useRef(false); // 사람이 날짜를 손댔으면 요청일·용도를 바꿔도 기본값을 다시 채우지 않는다
  const initialProdStart = initial?.prod_start || "";
  const [title, setTitle] = useState(initial?.title || "");
  // 용도(082) — 새 요청은 현재 탭 기준(제조사 탭=재고 보충 / 도매 탭=도매 납품), 수정은 기존 값.
  const [purpose, setPurpose] = useState<PrPurpose>(initial?.purpose || defaultPurpose || "재고 보충");
  // 확정형(도매 대량)이 어느 거래처·발주 몫인지(115). 발주는 상위가 넘겨줄 때만 찬다.
  const [companyId, setCompanyId] = useState(initial?.company_id || "");
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (purpose !== "도매 대량" || companies.length) return;
    (async () => {
      try {
        const j = await (await fetch("/api/b2b/companies?limit=500", { cache: "no-store" })).json();
        if (j.ok) setCompanies((j.companies || j.rows || []).map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })));
      } catch { /* 거래처 없이도 등록은 된다 */ }
    })();
  }, [purpose, companies.length]);
  const [memo, setMemo] = useState(initial?.memo || "");
  const [lines, setLines] = useState<NewLine[]>(() =>
    initial
      ? (initial.purpose === "재고 보충" ? byPriority(initial.items) : initial.items).map((it) => ({
          item_id: it.id, received: it.received_qty,
          product_id: it.product_id, sku: it.sku, name: it.name, spec: it.spec, unit: it.unit,
          stock: stockOf(it.product_id), requested_qty: String(it.requested_qty),
          // 자동 줄은 표식 memo 를 입력칸에 싣지 않는다(승격 시 요청서 비고·알림에 찍히지 않게) — 서버가 유지 시 표식을 다시 붙인다
          memo: it.requested_qty <= 0 && it.memo === UNREQUESTED_ITEM_MEMO ? "" : (it.memo || ""),
          priority: it.priority != null ? String(it.priority) : "",
          auto: it.requested_qty <= 0 && it.memo === UNREQUESTED_ITEM_MEMO,
        }))
      : (prefill ?? [])   // 재고 목록에서 넘어온 품목·권장수량 (없으면 빈 목록)
  );

  // 총중량 표(요청서 화면 아래쪽과 같은 표) — 수정 창에서만. 줄별 메모(177)를 여기서도 넣는다(요청서 화면에서도 고친다).
  //  품목의 중량 3단을 다 읽은 뒤에만 표를 그린다 — 읽기 전의 줄 묶음(문자열 폴백)은 요청서 화면과 달라 메모가 엉뚱한 줄에 붙는다.
  const memoCol = !!initial && initial.weight_memos !== undefined; // 칸이 아직 없는 DB(177 미적용)면 메모 열을 보이지 않는다
  const [weightMemos, setWeightMemos] = useState<Record<string, string>>(() => ({ ...(initial?.weight_memos || {}) }));
  const [prodWeights, setProdWeights] = useState<Map<string, ProdWeight>>(new Map());
  const lineIdsKey = isEdit ? [...new Set(lines.map((l) => l.product_id))].sort().join(",") : "";
  useEffect(() => {
    if (!lineIdsKey) return;
    const missing = lineIdsKey.split(",").filter((pid) => !prodWeights.has(pid));
    if (!missing.length) return;
    let off = false;
    (async () => {
      try {
        const j = await (await fetch("/api/production/weights", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: missing }) })).json();
        if (off || !j.ok) return;
        setProdWeights((prev) => {
          const next = new Map(prev);
          // 마스터에 없는 품목도 '읽었다'로 표시한다(빈 값 = 이름·규격에서 읽는다) — 안 그러면 표가 끝내 뜨지 않는다
          for (const pid of missing) next.set(pid, (j.weights?.[pid] as ProdWeight | undefined) ?? { attrs: "", ow: null, pw: null, sw: null });
          return next;
        });
      } catch { /* 표 없이도 수정은 된다 */ }
    })();
    return () => { off = true; };
  }, [lineIdsKey, prodWeights]);
  const weightsReady = isEdit && lines.length > 0 && lines.every((l) => prodWeights.has(l.product_id));
  const weightTable = useMemo(
    () => (weightsReady ? buildWeightTable(lines.map((l) => ({ product_id: l.product_id, name: l.name, spec: l.spec, requested_qty: Number(l.requested_qty) || 0 })), prodWeights) : null),
    [weightsReady, lines, prodWeights]);

  function addLine(p: Prod) {
    setLines((prev) => [...prev, { received: 0, product_id: p.product_id, sku: p.sku, name: p.name, spec: p.spec, unit: p.unit, stock: p.qty, requested_qty: "", memo: "" }]);
  }
  // 수정 창: 이 요청서 자신의 저장된 잔여(SKU 별) — 서버 입고 예정에서 자기 몫을 빼 '다른 요청서'만 남긴다
  const ownRawBySku = useMemo(() => {
    const m = new Map<string, number>();
    if (!initial || initial.purpose !== "재고 보충") return m;
    for (const it of initial.items) {
      const k = (it.sku || "").toUpperCase();
      if (k) m.set(k, r2((m.get(k) || 0) + Math.max(0, it.requested_qty - it.received_qty)));
    }
    return m;
  }, [initial]);
  // 수정 창(도매 납품): 이 요청서 자신의 잔여(SKU 별) — 도매 요청 잔여(R)에서 자기 몫을 빼 '다른 요청서'만 남긴다
  const ownWholeBySku = useMemo(() => {
    const m = new Map<string, number>();
    if (!initial || initial.purpose !== "도매 납품") return m;
    for (const it of initial.items) {
      const k = (it.sku || "").toUpperCase();
      if (k) m.set(k, r2((m.get(k) || 0) + Math.max(0, it.requested_qty - it.received_qty)));
    }
    return m;
  }, [initial]);
  // 품목별 입고 예정·권장(소매+도매). 수정 창은 서버 입고 예정에서 자기 잔여를 빼 '다른 요청서'만 남긴다.
  function planFor(sku: string) {
    const rr = recRetail.get(sku);
    const inb = rr ? r2(Math.max(0, rr.inbound - (ownRawBySku.get(sku) ?? 0))) : 0;
    const g = !rr ? 0 : rr.stock == null ? rr.demand : Math.max(0, rr.demand + rr.safety - rr.stock);
    const recommend = Math.max(0, r2(g + (recWhole.get(sku) ?? 0) - inb));
    return { inb, recommend };
  }
  function updateLine(i: number, patch: Partial<NewLine>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
    // 요청수량을 넣으면 '품목·수량 비어 있음' 오류를 지운다(E5 — 입력 수정 시 칸 오류 해제)
    if (patch.requested_qty !== undefined && Number(patch.requested_qty) > 0) setFormErr((x) => (x.lines ? { ...x, lines: undefined } : x));
  }
  function removeLine(i: number) { setLines((prev) => prev.filter((_, idx) => idx !== i)); }

  // 입고·배정 기록이 있는 요청서는 용도를 바꿀 수 없다(서버도 거부) — 탭을 잠근다
  const purposeLocked = isEdit && lines.some((l) => l.received > 0);
  // 시작일이 비면 요청일이 기간 시작이다(서버 규칙과 동일) — 요청일 > 종료일 역전도 막는다
  const startAfterEnd = purpose === "재고 보충" && !!dueDate && (prodStart || date) > dueDate;
  const valid = lines.some((l) => Number(l.requested_qty) > 0) && !!dueDate && !startAfterEnd;
  // 제출 때 비거나 어긋난 칸 — 창 맨 위 요약 + 칸 아래 한 줄(E5). 버튼은 늘 켜 두고 누르면 무엇이 비었는지 보여 준다(E6)
  const [formErr, setFormErr] = useState<{ lines?: string; due?: string }>({});

  function submit() {
    const errs: { lines?: string; due?: string } = {};
    if (!lines.some((l) => Number(l.requested_qty) > 0)) errs.lines = "생산 품목을 추가하고 요청수량을 입력하세요";
    if (!dueDate) errs.due = `${DUE_LABEL[purpose]}을(를) 입력하세요`;
    else if (startAfterEnd) errs.due = `${prodStart ? "생산시작일" : "요청일"}이 생산종료일보다 뒤입니다`;
    setFormErr(errs);
    if (!valid) return;
    // 제조사 요청서는 우선순위 순으로 보낸다(저장되는 줄 순서 = 우선순위 순). 다른 용도는 순번을 비운다.
    const items = (purpose === "재고 보충" ? byPriority(lines) : lines)
      // 자동 줄·입고 있는 줄은 수량 0 이어도 보낸다 — 자동 줄은 서버가 표식 그대로 유지하고, 실제 줄의 0 은 서버가 명확한 오류로 막는다
      .filter((l) => Number(l.requested_qty) > 0 || l.auto || l.received > 0)
      .map((l) => {
        const requested_qty = Math.round(Number(l.requested_qty) * 100) / 100; // 소수 둘째 자리 허용(104)
        return { id: l.item_id, product_id: l.product_id, requested_qty, memo: l.memo.trim() || undefined, priority: purpose === "재고 보충" ? toPriority(l.priority) : null };
      });
    onSubmit({
      title: title.trim() || (isEdit ? "" : undefined),
      purpose,
      requested_by: requestedBy.trim() || (isEdit ? "" : undefined),
      request_date: date,
      due_date: dueDate,
      // 생산시작일 — 제조사(재고 보충)만. 수정 시엔 바뀐 경우에만 보낸다(안 바뀌었는데 보내면 창 변경으로 오인해 전체 재매칭이 돈다)
      ...(purpose === "재고 보충" ? ((!isEdit || prodStart !== initialProdStart) ? { prod_start: prodStart || null } : {}) : (isEdit && initialProdStart ? { prod_start: null } : {})), // 확정형으로 바꾸면 숨은 시작일을 비운다(시작일 > 목표일 400 방지)
      company_id: purpose === "도매 대량" ? (companyId || null) : null,
      order_id: purpose === "도매 대량" ? (initial?.order_id || null) : null,
      memo: memo.trim() || (isEdit ? "" : undefined),
      // 총중량 표 메모(177) — 지금 표에 있는 줄의 메모만, 바뀌었을 때만 보낸다(안 바뀌었는데 보내면 수정 알림이 나간다)
      ...(() => {
        if (!memoCol || !weightTable) return {};
        const next = cleanWeightMemos(weightMemos, weightTable.rows.map((r) => r.key));
        const same = (a: Record<string, string>, b: Record<string, string>) => { const ka = Object.keys(a); return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]); };
        return same(next, initial?.weight_memos || {}) ? {} : { weight_memos: next };
      })(),
      items,
      ...(isEdit ? {} : { client_key: clientKey }),
    });
  }

  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" style={{ maxWidth: "min(1400px, 96vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="b2b-modal-head"><h2 className="b2b-modal-title">{isEdit ? `요청서 수정 ${initial?.req_no || ""}` : "새 생산 요청"}</h2><button className="b2b-modal-close" aria-label="닫기" onClick={onClose}>✕</button></div>
        <div className="b2b-modal-body">
          {/* 저장 오류는 창 안에도 — 페이지 위 배너는 창에 가려 보이지 않는다 */}
          {error && <div className="b2b-error" style={{ marginBottom: 12 }}>{error}</div>}
          {(formErr.lines || formErr.due) && (
            <div className="b2b-error" style={{ marginBottom: 12 }}>
              {formErr.lines && formErr.due ? <ul><li>{formErr.due}</li><li>{formErr.lines}</li></ul> : (formErr.due || formErr.lines)}
            </div>
          )}
          <div className="sm-row" style={{ gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <div className="sm-col" style={{ gap: 3 }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>요청</span>
              <div className="sm-tabs" style={{ margin: 0 }}>
                {PR_PURPOSES.map((pp) => (
                  <button key={pp} type="button" className={`sm-tab ${purpose === pp ? "is-active" : ""}`} disabled={purposeLocked && pp !== purpose} onClick={() => {
                    setPurpose(pp);
                    // 수정 창에서 확정형으로 바꾸면 옛 생산종료일이 행사 시작일로 남지 않게 비운다(사람이 넣게)
                    if (isEdit) { if (CONFIRMED_PURPOSES.includes(pp) && !CONFIRMED_PURPOSES.includes(purpose)) setDueDate(""); return; }
                    // 확정형은 늘 목표일을 비운다(사람이 행사 시작일·납품일을 넣는다) — 제조사 기본 종료일이 행사 시작일로 저장되면 그 날 자동 마감·합류가 돈다
                    if (CONFIRMED_PURPOSES.includes(pp)) { setDueDate(""); return; }
                    if (!datesTouched.current) { setDueDate(defaultDueDate(pp, date || todayIso()) || ""); setProdStart(defaultProdStart(date || todayIso())); }
                    else if (!dueDate) setDueDate(defaultDueDate(pp, date || todayIso()) || "");
                  }}>{PR_PURPOSE_LABEL[pp]}</button>
                ))}
              </div>
            </div>
            <label className="sm-col" style={{ gap: 3 }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>요청자(MD)</span>
              <input className="b2b-input" style={{ width: 160 }} value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)} />
            </label>
            <label className="sm-col" style={{ gap: 3 }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>요청일</span>
              <input type="date" className="b2b-input" style={{ width: 150 }} value={date} onChange={(e) => { const v = e.target.value; setDate(v); if (!isEdit && !datesTouched.current && DATE_OK.test(v)) { setDueDate(defaultDueDate(purpose, v) || ""); setProdStart(defaultProdStart(v)); } }} />
            </label>
            {purpose === "재고 보충" && (
              <label className="sm-col" style={{ gap: 3 }}>
                {/* 생산기간의 시작 — 이 날부터 생산종료일까지 기록된 입고가 이 요청서에 잡힌다(넘쳐도 초과로 기록) */}
                <span style={{ fontSize: 13, fontWeight: 500 }}>생산시작일</span>
                <input type="date" className="b2b-input" style={{ width: 150 }} value={prodStart} max={dueDate || undefined} onChange={(e) => { datesTouched.current = true; setProdStart(e.target.value); }} />
              </label>
            )}
            <label className="sm-col" style={{ gap: 3 }}>
              {/* 확정형은 마감이 아니라 그날 물건이 있어야 하는 날이다 — 라벨을 용도에 맞춘다(115) */}
              <span style={{ fontSize: 13, fontWeight: 500 }}>{DUE_LABEL[purpose]}</span>
              <input type="date" className="b2b-input" style={{ width: 150 }} value={dueDate} aria-invalid={formErr.due ? "true" : undefined} onChange={(e) => { datesTouched.current = true; setDueDate(e.target.value); if (formErr.due) setFormErr((x) => ({ ...x, due: undefined })); }} />
              {formErr.due && <span className="b2b-field-error">{formErr.due}</span>}
            </label>
            {startAfterEnd && <div className="b2b-error" style={{ flexBasis: "100%", margin: 0 }}>{prodStart ? "생산시작일" : "요청일"}이 생산종료일보다 뒤입니다 — 기간을 확인하세요.</div>}
            {purpose === "도매 대량" && (
              <label className="sm-col" style={{ gap: 3, minWidth: 200 }}>
                {/* 발주가 아직 없을 수 있다(영업이 구두로 확보한 당일 등록) — 그때는 거래처만 고른다 */}
                <span style={{ fontSize: 13, fontWeight: 500 }}>거래처</span>
                {/* 제목이 옛 거래처 이름(자동 제목) 그대로면 비워서 새 거래처 이름으로 다시 채워지게 한다 — 서버가 빈 제목을 거래처 이름으로 채운다 */}
                <select className="b2b-input" style={{ width: 200 }} value={companyId} onChange={(e) => { const prevName = companies.find((c) => c.id === companyId)?.name; if (prevName && title.trim() === prevName) setTitle(""); setCompanyId(e.target.value); }}>
                  <option value="">(미지정)</option>
                  {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            )}
            <label className="sm-col" style={{ gap: 3, flex: 1, minWidth: 180 }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>제목</span>
              <input className="b2b-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={purpose === "도매 대량" ? undefined : "3월 2주차 도매 생산"} />
            </label>
          </div>

          {/* 품목 추가 — 다른 검색창과 동일한 콤보박스(이름·SKU·규격 아무 글자나 검색, 한글 입력 기본) */}
          <div style={{ marginBottom: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 500 }}>생산 품목 추가</span>
            <div style={{ marginTop: 3 }}>
              <Combobox
                invalid={!!formErr.lines}
                value=""
                options={products
                  .filter((p) => !lines.some((l) => l.product_id === p.product_id))
                  .map((p) => ({ id: p.product_id, label: `${p.name}${p.spec ? ` — ${p.spec}` : ""}`, sub: p.sku ?? "" }))}
                onSelect={(o) => { const p = products.find((x) => x.product_id === o.id); if (p) addLine(p); }}
                placeholder="품목·SKU 검색"
                ariaLabel="생산 품목 추가"
                emptyText="일치하는 품목이 없습니다."
              />
              {formErr.lines && <div className="b2b-field-error">{formErr.lines}</div>}
            </div>
          </div>

          {!wholeReqOk && purpose === "도매 납품" && (
            <div className="sm-warn" style={{ marginBottom: 8 }}>&lsquo;도매 요청 잔여&rsquo;(열린 도매 요청서)를 불러오지 못했습니다. 권장이 실제보다 클 수 있습니다. <button type="button" className="b2b-link-btn" onClick={onReloadRec}>다시 불러오기</button></div>
          )}
          {!inbOk && purpose === "재고 보충" && (
            <div className="sm-warn" style={{ marginBottom: 8 }}>&lsquo;입고 예정&rsquo;(열린 요청서 잔여)을 불러오지 못했습니다. 권장이 실제보다 클 수 있습니다. <button type="button" className="b2b-link-btn" onClick={onReloadRec}>다시 불러오기</button></div>
          )}
          {!settingsOk && purpose === "재고 보충" && (
            <div className="sm-warn" style={{ marginBottom: 8 }}>행사 일정·안전재고 보정을 불러오지 못했습니다. 권장이 실제와 다를 수 있습니다. <button type="button" className="b2b-link-btn" onClick={onReloadRec}>다시 불러오기</button></div>
          )}
          {lines.length === 0 ? (
            <div className="b2b-empty" style={{ padding: 20 }}>추가한 품목이 없습니다.</div>
          ) : (
            // flexShrink 0 — 창 본문(flex 세로)이 넘치면 표가 한 줄 높이로 눌려 작은 스크롤 안에 갇힌다(추가한 품목이 안 보여 '선택이 안 된다'로 보이던 버그)
            <div className="b2b-table-wrap" style={{ flexShrink: 0 }}>
              <table className="b2b-table">
                {/* 권장 = 재고 목록 권장 열과 같은 합산식 — 제조사: max(0, ①원값+② − ⑤입고 예정), 도매: ② 도매 수식.
                    확정형(프로모션·도매 대량)은 수량을 사람이 아는 칸이라 권장 없음('-') */}
                {/* 첫 숫자 열(재고) 폭은 두 탭 모두 100 — 탭 전환 시 표가 흔들리지 않게 */}
                {/* 확정형(프로모션·도매 대량)은 입고 품목만 요청 — 재고·권장 열 없이 품목·요청수량·메모만 */}
                {CONFIRMED_PURPOSES.includes(purpose) ? (
                  <thead><tr><th>품목</th><th className="num" style={{ width: 110 }}>요청수량</th><th>메모</th><th style={{ width: 60 }}></th></tr></thead>
                ) : purpose === "도매 납품" ? (
                  <thead><tr><th>품목</th><th className="num" style={{ width: 100 }}>도매 재고</th><th className="num" style={{ width: 90 }}>권장</th><th className="num" style={{ width: 110 }}>요청수량</th><th>메모</th><th style={{ width: 60 }}></th></tr></thead>
                ) : (
                  <thead><tr><th className="num" style={{ width: 84 }} title="숫자 순번 — 1 이 가장 먼저 생산할 품목">우선순위</th><th>품목</th><th className="num" style={{ width: 100 }}>소매 재고</th><th className="num" style={{ width: 84 }} title={isEdit ? "다른 열린 제조사 요청서에서 아직 안 온 양(이 요청서 자신의 잔여는 뺀 값) — 권장은 이 양을 이미 뺀 값" : "시켜 두고 아직 안 온 양(열린 제조사 요청서 잔여) — 권장은 이 양을 이미 뺀 값"}>입고 예정</th><th className="num" style={{ width: 100 }}>도매 필요량</th><th className="num" style={{ width: 90 }}>권장</th><th className="num" style={{ width: 110 }}>요청수량</th><th>메모</th><th style={{ width: 60 }}></th></tr></thead>
                )}
                <tbody>
                  {lines.map((l, i) => {
                    const retail = retailQty.get(l.product_id) ?? null;
                    const need = wholesaleNeed.get(l.product_id) ?? 0;
                    const rk = (l.sku || "").toUpperCase();
                    // 제조사 권장 = max(0, ①원값 + ② − ⑤) — 입고 예정(⑤)을 합계에서 한 번만 뺀다(기획 14절 #8). 수정 창은 자기 잔여를 뺀 '다른 요청서' 기준(planFor).
                    const pl = planFor(rk);
                    const inb = pl.inb;
                    // 확정형(프로모션·도매 대량)은 목표 수량을 사람이 안다(행사 계획·선결제 발주서) — 수식 권장 없음('-')
                    const recommend = !recReady || CONFIRMED_PURPOSES.includes(purpose) ? null
                      // 도매 납품 = max(0, gross ② − 다른 열린 도매 요청 잔여). 자기 잔여는 0 바닥 전에 되돌린다(net + own 은 과대)
                      : purpose === "도매 납품" ? Math.max(0, r2((recWhole.get(rk) ?? 0) - Math.max(0, (recWholeReq.get(rk) ?? 0) - (ownWholeBySku.get(rk) ?? 0))))
                      : pl.recommend;
                    return (
                      <tr key={l.item_id || l.product_id}>
                        {purpose === "재고 보충" && (
                          <td className="num">
                            {/* 칸을 떠나면(또는 Enter) 줄이 우선순위 순으로 다시 놓인다 — 치는 도중에는 줄이 움직이지 않는다 */}
                            {l.auto && Number(l.requested_qty) <= 0 ? null : (
                              <input type="number" min={1} step={1} inputMode="numeric" className="b2b-input" style={{ width: 64, textAlign: "right" }} value={l.priority ?? ""} aria-label={`${l.name} 우선순위`}
                                onChange={(e) => updateLine(i, { priority: e.target.value })}
                                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                                onBlur={() => setLines((prev) => byPriority(prev))} />
                            )}
                          </td>
                        )}
                        <td style={{ overflow: "hidden", textOverflow: "ellipsis" }}><div style={{ fontWeight: 500 }}>{l.name}</div><div style={{ fontSize: 13, color: "var(--sm-text-light)" }}>{l.sku || ""}{l.spec ? ` · ${l.spec}` : ""}</div></td>
                        {CONFIRMED_PURPOSES.includes(purpose) ? null : purpose === "도매 납품" ? (
                          <>
                            <td className="num" style={{ color: "var(--sm-text-mid)" }}>{qty(l.stock)}</td>
                            <td className="num" style={{ fontWeight: 600, color: (recommend ?? 0) > 0 ? "var(--sm-dark)" : "var(--sm-text-light)" }}>{qty(recommend)}</td>
                          </>
                        ) : (
                          <>
                            <td className="num" style={{ color: "var(--sm-text-mid)" }}>{qty(retail)}</td>
                            <td className="num" style={{ color: inb > 0 ? "var(--sm-info)" : "var(--sm-text-light)" }}>{!recReady || !inbOk ? "-" : qty(inb)}</td>
                            <td className="num" style={{ color: need > 0 ? undefined : "var(--sm-text-mid)", fontWeight: need > 0 ? 700 : 400 }}>{qty(need)}</td>
                            <td className="num" style={{ fontWeight: 600, color: (recommend ?? 0) > 0 ? "var(--sm-dark)" : "var(--sm-text-light)" }}>{qty(recommend)}</td>
                          </>
                        )}
                        <td className="num"><input type="number" step={0.01} min={0} className="b2b-input" style={{ width: 100, textAlign: "right" }} value={l.auto && Number(l.requested_qty) <= 0 ? "" : l.requested_qty} onChange={(e) => updateLine(i, { requested_qty: e.target.value })} placeholder={l.auto ? "요청 없음" : "0"} title={l.auto ? "요청서에 없던 품목이 이 주간에 입고돼 자동으로 붙은 줄 — 수량을 넣으면 정식 요청 품목이 됩니다" : undefined} /></td>
                        <td>
                          {l.auto && Number(l.requested_qty) <= 0
                            ? <span className="b2b-status-pill" style={{ background: "var(--sm-bg-subtle)", color: "var(--sm-info)" }} title="요청서에 없던 품목의 입고 기록 자리 — 제조사 엑셀·이행률에는 들어가지 않습니다">요청서에 없음 (입고 {qty(l.received)})</span>
                            : <input className="b2b-input" value={l.memo} onChange={(e) => updateLine(i, { memo: e.target.value })} aria-label="품목 메모" />}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {l.received > 0 ? (
                            <span className="sm-faint" style={{ fontSize: 12, whiteSpace: "nowrap" }}>입고 {qty(l.received)}</span>
                          ) : (
                            <button className="b2b-link-btn" style={{ color: "var(--sm-danger)", whiteSpace: "nowrap" }} onClick={() => removeLine(i)}>삭제</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* 요청서 화면 아래쪽과 같은 표 — 품목·수량을 고치면 바로 다시 계산된다. 메모는 요청서 화면의 메모 칸에 찍힌다 */}
          {weightTable && weightTable.rows.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>상품명·옵션별 총중량 (kg)</span>
              <div className="b2b-table-wrap" style={{ flexShrink: 0, marginTop: 3 }}>
                <table className="b2b-table">
                  <thead><tr><th>상품명</th><th className="num" style={{ width: 110 }}>옵션중량</th><th className="num" style={{ width: 200 }}>총중량(kg)</th>{memoCol && <th>메모</th>}</tr></thead>
                  <tbody>
                    {weightTable.rows.map((w) => (
                      <tr key={w.key}>
                        <td>{w.base}</td>
                        <td className="num">{w.wLabel}</td>
                        <td className="num">{w.text}</td>
                        {memoCol && <td><input className="b2b-input" maxLength={WEIGHT_MEMO_MAX} value={weightMemos[w.key] || ""} onChange={(e) => setWeightMemos((prev) => ({ ...prev, [w.key]: e.target.value }))} aria-label={`${w.base} ${w.wLabel} 총중량 메모`} /></td>}
                      </tr>
                    ))}
                    <tr style={{ fontWeight: 600 }}><td>합계</td><td></td><td className="num">{weightTable.totalText}</td>{memoCol && <td></td>}</tr>
                  </tbody>
                </table>
              </div>
              {weightTable.unknown > 0 && <div className="sm-warn" style={{ marginTop: 8 }}>중량을 읽지 못한 품목 {weightTable.unknown}건은 합계에서 빠졌습니다.</div>}
            </div>
          )}

          <label className="sm-col" style={{ gap: 3, marginTop: 12 }}>
            <span style={{ fontSize: 13, fontWeight: 500 }}>요청 메모</span>
            <textarea className="b2b-input" style={{ minHeight: memo.split("\n").length > 3 ? 180 : 72 }} value={memo} onChange={(e) => setMemo(e.target.value)} />
          </label>
        </div>
        <div className="b2b-modal-foot">
          <button className="b2b-btn-secondary" onClick={onClose}>그만두기</button>
          <button className="b2b-btn-primary" disabled={busy} onClick={submit}>{isEdit ? "수정 저장" : "요청서 만들기"}</button>
        </div>
      </div>
    </div>
  );
}

// [입고 연결] — 이 제조사 요청서 품목의 '연결 안 된' 소매 입고를 골라 붙인다(원장은 그대로, 연결만 — S11).
//  '연결 안 함'으로 저장된 조기 납품, 연결 실패 줄, 대기 → 입고처리된 입고가 대상. 이미 다른 요청서에 붙은 입고는 서버가 막는다.
type LinkCand = { id: string; product_id: string; name: string; sku: string | null; qty: number; left: number; txn_date: string; partner: string | null; memo: string | null; order_no: string | null };
function LinkModal({ req, onClose, onLinked }: { req: ProductionRequest; onClose: () => void; onLinked: (r: ProductionRequest, text: string, warn: boolean) => void }) {
  const [cands, setCands] = useState<LinkCand[] | null>(null);
  const [from, setFrom] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  useEscClose(onClose, saving);
  useEffect(() => {
    (async () => {
      try {
        const j = await (await fetch(`/api/production/requests/${req.id}/link`, { cache: "no-store" })).json();
        if (!j.ok) throw new Error(j.error || "연결할 입고 목록을 불러오지 못했습니다. 창을 닫았다 다시 여세요.");
        setCands(j.candidates || []); setFrom(String(j.from || ""));
      } catch (e) { setErr(e instanceof Error ? e.message : "연결할 입고 목록을 불러오지 못했습니다. 창을 닫았다 다시 여세요."); setCands([]); }
    })();
  }, [req.id]);
  const toggle = (id: string) => setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const all = (cands ?? []).length > 0 && picked.size === (cands ?? []).length;
  async function save() {
    if (!picked.size) return;
    setSaving(true); setErr("");
    try {
      const j = await (await fetch(`/api/production/requests/${req.id}/link`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ inv_txn_ids: [...picked] }) })).json();
      if (!j.ok) throw new Error(j.error || "입고를 연결하지 못했습니다. 다시 누르세요.");
      const lines = (j.link?.lines || []) as { qty: number }[];
      const failed = (j.link?.failed || []) as { reason: string }[];
      const total = r2(lines.reduce((a, l) => a + (Number(l.qty) || 0), 0));
      const text = [
        `${req.req_no || "요청서"}에 입고 ${qtyText(lines.length, "건")}(${qty(total)})을 연결했습니다${j.link?.status === "완료" ? " — 전 품목 100%로 완료" : ""}.`,
        failed.length ? `연결 못 함 ${qtyText(failed.length, "건")}: ${[...new Set(failed.map((f) => f.reason))].join(", ")}.` : "",
      ].filter(Boolean).join(" ");
      onLinked(j.request, text, failed.length > 0);
    } catch (e) { setErr(e instanceof Error ? e.message : "입고를 연결하지 못했습니다. 다시 누르세요."); }
    setSaving(false);
  }
  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" style={{ maxWidth: 820 }} onClick={(e) => e.stopPropagation()}>
        <div className="b2b-modal-head"><h2 className="b2b-modal-title">입고 연결 {req.req_no || ""}</h2><button className="b2b-modal-close" aria-label="닫기" onClick={onClose} disabled={saving}>✕</button></div>
        <div className="b2b-modal-body">
          {err && <div className="b2b-error" style={{ marginBottom: 10 }}>{err}</div>}
          <p className="sm-faint" style={{ fontSize: 12, margin: "0 0 8px" }}>연결 안 된 소매 입고{from ? `(${from}부터)` : ""}</p>
          {cands === null ? <div className="b2b-loading">불러오는 중...</div>
            : cands.length === 0 ? <div className="b2b-empty">연결할 입고가 없습니다.</div>
            : (
              <div className="b2b-table-wrap" style={{ maxHeight: 420, overflow: "auto" }}>
                <table className="b2b-table is-clickable">
                  <thead><tr>
                    <th style={{ width: 36 }}><input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(cands.map((c) => c.id)))} aria-label="전체 선택" /></th>
                    <th className="b2b-col-date">거래일</th><th>품목</th><th className="num">수량</th><th>거래처·메모</th>
                  </tr></thead>
                  <tbody>
                    {cands.map((c) => (
                      <tr key={c.id} onClick={() => toggle(c.id)}>
                        <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={`${c.name} 선택`} /></td>
                        <td className="b2b-col-date" style={{ whiteSpace: "nowrap" }}>{dateShort(c.txn_date)}{c.order_no ? <span className="sm-faint" style={{ display: "block", fontSize: 12 }}>{c.order_no}</span> : null}</td>
                        <td><div style={{ fontWeight: 500 }}>{c.name}</div>{c.sku ? <div className="sm-faint" style={{ fontSize: 12 }}>{c.sku}</div> : null}</td>
                        <td className="num b2b-money">{qty(c.left)}{c.left < c.qty ? <span className="sm-faint" style={{ display: "block", fontSize: 12 }}>/ {qty(c.qty)}</span> : null}</td>
                        <td className="sm-faint" style={{ fontSize: 12 }}>{[c.partner, c.memo].filter(Boolean).join(", ") || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </div>
        <div className="b2b-modal-foot">
          <button className="b2b-btn-secondary" onClick={onClose} disabled={saving}>그만두기</button>
          <button className="b2b-btn-primary" onClick={save} disabled={saving || !picked.size}>{saving ? "연결 중..." : `${qtyText(picked.size, "건")} 연결`}</button>
        </div>
      </div>
    </div>
  );
}
