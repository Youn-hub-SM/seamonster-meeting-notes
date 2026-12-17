import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin, extractErrorMsg } from "@/app/lib/supabase";
import { loadRequests, formatRequestDetail } from "@/app/lib/wholesale-production-db";
import { PR_STATUSES, UNREQUESTED_ITEM_MEMO, toPrPurpose, toPriority, isFactoryPurpose, CONFIRMED_PURPOSES, type PrStatus, type PrPurpose } from "@/app/lib/wholesale-production";
import { logProductionRequestStatusChanged, logProductionRequestUpdated, logProductionRequestDeleted } from "@/app/lib/b2b-activity";
import { verifySession, resolveUserName } from "@/app/lib/b2b-auth";
import { getRequestFullness } from "@/app/lib/production-allocate";
import { companyTitle } from "@/app/lib/production-request-create";
import { requireLogin } from "@/app/lib/require-login";
import { cleanWeightMemos } from "@/app/lib/production-weight";
import { releasePromotionOnClose, markPromoReleased, promoReleasedQty, backfillReleaseReceipts, claimPromoRelease, promoClaimFilter, PROMO_RELEASE_CLAIM_MS, type PromoRelease } from "@/app/lib/promotion-close";

export const dynamic = "force-dynamic";
// 프로모션 마감·취소는 상태 저장 뒤 합류 계산(페이징 조회 여러 번)·품목별 이동·알림까지 한 요청에서 돈다 —
//  기본 제한에 끊기면 '닫혔는데 확보분은 프로모션 칸' 이 남는다(S3). 끊겨도 promo_released_at(136)이 비어 '합류 미확인'으로 뜬다.
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 합류가 끝까지 가지 못했으면(조회 실패·일부 실패) 클레임을 만료된 시각으로 돌려 바로 [합류 다시 실행]이 되게 한다 — 비우지 않는다.
//  시작 시각(136)이 남아 있어야 '이 버전이 합류를 시작했는데 끝나지 않음'과 '이전 버전이 마감(시작 기록 없음, 아래 promo_legacy)'이 구분된다.
//  내 클레임일 때만. 칸 미적용이면 조용히 넘어간다.
async function expirePromoClaim(sb: ReturnType<typeof supabaseAdmin>, id: string, startedAt: string): Promise<void> {
  const past = new Date(Date.now() - PROMO_RELEASE_CLAIM_MS - 1000).toISOString();
  const { error } = await sb.from("production_requests").update({ promo_release_started_at: past })
    .eq("id", id).eq("promo_release_started_at", startedAt);
  if (error && !/promo_release_started_at/i.test(error.message)) console.warn("[production/requests] 합류 클레임 만료 실패", error.message);
}
const PROMO_LEGACY_MSG = "합류 시작 기록이 없는 요청서입니다(이전 버전에서 마감) — 합류는 그 마감 때 실행됐습니다. 다시 실행하면 마감 뒤 배정 없이 프로모션 칸에 옮겨 둔 재고까지 소매로 넘어갑니다.";
const PROMO_LEGACY_CONFIRM = "합류 시작 기록이 없는 요청서입니다(이전 버전에서 마감). 합류는 그 마감 때 실행됐고, 다시 실행하면 마감 뒤 배정 없이 프로모션 칸에 옮겨 둔 재고까지 소매로 넘어갑니다.\n\n합류 완료로 표시만 할까요? 프로모션 칸에 이 요청서 재고가 남아 있으면 [재고 이동]에서 직접 옮기세요.";

// GET — 요청서 단건(품목·입고 이력 포함)
export async function GET(req: NextRequest, { params }: Ctx) {
  const login = await requireLogin(req);
  if (login.res) return login.res;
  try {
    const { id } = await params;
    const [row] = await loadRequests(supabaseAdmin(), { id });
    if (!row) return NextResponse.json({ ok: false, error: "요청서를 찾을 수 없습니다." }, { status: 404 });
    return NextResponse.json({ ok: true, request: row });
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "조회 실패") }, { status: 500 });
  }
}

// PATCH { status?, title?, requested_by?, request_date?, due_date?, memo?, items?, expect_status? } — 헤더·품목 수정(상태 변경 포함)
//  items: [{ id?, product_id, requested_qty, memo? }] — 전체 교체 방식.
//  단, 입고 기록이 있는 품목은 뺄 수 없다(items FK cascade 가 입고 증거까지 지워 재고 정합이 깨짐).
//  expect_status: 클라이언트가 본 상태. 지금 상태와 다르면 409(오래된 목록의 [확인]이 그사이 자동 완료·취소된 요청서를 되살리는 것 방지).
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const login = await requireLogin(req);
  if (login.res) return login.res;
  try {
    const { id } = await params;
    const b = (await req.json()) as Record<string, unknown>;

    // [합류 다시 실행] — 닫힌 프로모션 요청서의 소매 합류가 끝나지 않았을 때(promo_released_at 비어 있음 = 합류 미확인) 합류만 다시 돌린다.
    //  합류는 '지금 풀 − 다른 열린 요청서 몫' 기준이라 다시 돌려도 이미 옮긴 것을 또 옮기지 않는다. 상태는 바꾸지 않는다.
    //  단 원래 마감이 아직 합류 중이거나 두 사람이 함께 누르면 같은 풀을 두 번 옮기므로 실행 클레임(136)을 먼저 잡는다(S2).
    //  시작 시각(136)이 비어 있는 닫힌 요청서 = 이전 버전이 마감한 것(이 버전의 마감은 늘 시작 시각을 남기고, 끝나면 완료 표시를 채운다).
    //  합류는 그때 이미 돌았으므로 다시 돌리지 않는다 — 다시 돌리면 마감 뒤 배정 없이('기타') 옮겨 둔 재고까지 소매로 넘어간다.
    //  409 code 'promo_legacy' + 확인 문구, mark_released=true 면 합류 완료 표시만 채운다(재고는 그대로, S12 수동).
    if (b.action === "promo_release") {
      const sb0 = supabaseAdmin();
      type Head = { id: string; req_no: string | null; status: string; purpose: string | null; promo_released_at: string | null; promo_release_started_at?: string | null };
      const readHead = (cols: string) => sb0.from("production_requests").select(cols).eq("id", id).maybeSingle();
      let hr = await readHead("id, req_no, status, purpose, promo_released_at, promo_release_started_at");
      if (hr.error && /promo_release_started_at/i.test(hr.error.message) && !/promo_released_at/i.test(hr.error.message))
        hr = await readHead("id, req_no, status, purpose, promo_released_at"); // 시작 시각 칸만 미적용 — 종전 동작(구분 없이 다시 실행)
      const he0 = hr.error;
      const h = hr.data as unknown as Head | null;
      if (he0) {
        if (/promo_released_at/i.test(he0.message)) return NextResponse.json({ ok: false, error: "migration 136 을 먼저 적용하세요." }, { status: 400 });
        throw he0;
      }
      if (!h) return NextResponse.json({ ok: false, error: "요청서를 찾을 수 없습니다." }, { status: 404 });
      if (toPrPurpose(h.purpose) !== "프로모션" || (h.status !== "완료" && h.status !== "취소"))
        return NextResponse.json({ ok: false, error: "마감·취소된 프로모션 요청서만 합류를 다시 실행할 수 있습니다." }, { status: 400 });
      if (h.promo_released_at) return NextResponse.json({ ok: false, error: "이미 합류가 끝난 요청서입니다 — 새로고침하세요." }, { status: 409 });
      if (h.promo_release_started_at === null) {
        if (b.mark_released !== true) return NextResponse.json({ ok: false, code: "promo_legacy", error: PROMO_LEGACY_MSG, confirm: PROMO_LEGACY_CONFIRM }, { status: 409 });
        const { data: mk, error: me } = await sb0.from("production_requests").update({ promo_released_at: new Date().toISOString() })
          .eq("id", id).in("status", ["완료", "취소"]).is("promo_released_at", null).is("promo_release_started_at", null).select("id");
        if (me) throw me;
        if (!(mk ?? []).length) return NextResponse.json({ ok: false, error: "그사이 상태가 바뀌었습니다 — 새로고침 후 다시 확인하세요." }, { status: 409 });
        const [rowM] = await loadRequests(sb0, { id });
        return NextResponse.json({ ok: true, request: rowM, marked: true });
      }
      const startedAt = new Date().toISOString();
      const claim = await claimPromoRelease(sb0, id, startedAt); // 'unsupported' = 시작 시각 칸 미적용 — 클레임 없이 종전 동작
      if (claim === "busy") return NextResponse.json({ ok: false, error: "합류가 진행 중입니다 — 1분 뒤 새로고침하세요." }, { status: 409 });
      const tk = req.cookies.get("b2b_auth")?.value;
      const who0 = (await verifySession(tk)) || resolveUserName(tk);
      const rel = await releasePromotionOnClose(sb0, id, String(h.req_no || ""), who0, h.status === "취소" ? "취소" : "마감");
      if (!rel.error && !rel.failed.length) await markPromoReleased(sb0, id);
      else if (claim === "ok") await expirePromoClaim(sb0, id, startedAt);
      const [row0] = await loadRequests(sb0, { id });
      return NextResponse.json({ ok: true, request: row0, promo_release: rel });
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (b.status !== undefined) {
      const s = String(b.status) as PrStatus;
      if (!PR_STATUSES.includes(s)) return NextResponse.json({ ok: false, error: "상태값이 올바르지 않습니다." }, { status: 400 });
      patch.status = s;
    }
    if (b.title !== undefined) patch.title = String(b.title || "").trim() || null;
    // 용도(082·113·115) — 모르는 값은 재고 보충. 아래 미적용 경고에서 다시 쓰려고 지역 변수로 잡아 둔다.
    const nextPurpose: PrPurpose | null = b.purpose !== undefined ? toPrPurpose(b.purpose) : null;
    if (nextPurpose) patch.purpose = nextPurpose;
    if (b.requested_by !== undefined) patch.requested_by = String(b.requested_by || "").trim() || null;
    if (b.assignee !== undefined) patch.assignee = String(b.assignee || "").trim() || null;
    if (b.memo !== undefined) patch.memo = String(b.memo || "").trim() || null;
    // 총중량 표의 줄별 메모(177) — 수정 창이 지금 표에 있는 줄만 추려 통째로 보낸다(전체 교체)
    if (b.weight_memos !== undefined) patch.weight_memos = cleanWeightMemos(b.weight_memos);
    if (b.request_date !== undefined && DATE_RE.test(String(b.request_date))) patch.request_date = String(b.request_date);
    if (b.due_date !== undefined) {
      // 생산종료일(마감)은 필수(일정·보드가 마감일 기준) — 빈값·형식 오류는 거부, 해제 불가.
      if (!DATE_RE.test(String(b.due_date))) return NextResponse.json({ ok: false, error: "생산종료일을 입력하세요." }, { status: 400 });
      patch.due_date = String(b.due_date);
    }
    // 생산시작일(118) — 입고 자동 매칭 창의 시작. 빈값 = 해제(신청일 폴백).
    if (b.prod_start !== undefined) patch.prod_start = DATE_RE.test(String(b.prod_start)) ? String(b.prod_start) : null;
    // 거래처·발주(115) — 도매 대량이 어느 선결제 발주 몫인지. UUID 아니면 해제(null). POST 와 같은 규칙.
    if (b.company_id !== undefined) patch.company_id = UUID_RE.test(String(b.company_id || "")) ? String(b.company_id) : null;
    if (b.order_id !== undefined) patch.order_id = UUID_RE.test(String(b.order_id || "")) ? String(b.order_id) : null;

    const sb = supabaseAdmin();

    // 창 키가 하나라도 오면 현재 값을 미리 읽어 시작>종료 역전을 저장 전에 차단(POST 와 동일 가드 —
    //  역전 기간이면 입고 화면의 기본 요청서 선택이 영영 안 잡힌다).
    //  컬럼 미적용(071/082/118) 환경은 에러에 보이는 컬럼만 빼고 재시도.
    //  title·requested_by·memo·company_id·order_id 도 같이 읽어 '값이 실제로 바뀐 키'만 수정 알림 대상으로 삼는다(아래 contentKeys).
    type WinCur = { request_date?: string | null; due_date?: string | null; prod_start?: string | null; purpose?: string | null; title?: string | null; requested_by?: string | null; memo?: string | null; company_id?: string | null; order_id?: string | null };
    let curWin: WinCur | null = null;
    const winKeyIn = b.request_date !== undefined || b.due_date !== undefined || b.prod_start !== undefined || b.purpose !== undefined;
    if (winKeyIn || ["title", "requested_by", "memo", "company_id", "order_id"].some((k) => b[k] !== undefined)) {
      const cols = ["request_date", "due_date", "prod_start", "purpose", "title", "requested_by", "memo", "company_id", "order_id"];
      for (let guard = 0; guard < 6; guard++) {
        const r = await sb.from("production_requests").select(cols.join(", ")).eq("id", id).maybeSingle();
        if (!r.error) { curWin = (r.data as WinCur) ?? {}; break; }
        const miss = cols.find((c) => new RegExp(c, "i").test(r.error!.message));
        // 컬럼 누락이 아닌 오류(일시 장애)는 중단 — curWin 없이 진행하면 용도 가드가 '재고 보충'으로 오판해 멀쩡한 저장을 거부한다
        if (!miss) throw r.error;
        if (cols.length <= 1) break;
        cols.splice(cols.indexOf(miss), 1);
      }
    }
    if (winKeyIn) {
      // 시작일이 비면 제조사 요청서는 요청일이 창의 시작(open 라우트와 같은 규칙) — 요청일 > 종료일 역전도 막는다.
      const effReq = patch.request_date !== undefined ? String(patch.request_date) : (curWin?.request_date ?? null);
      const effPurpose = nextPurpose ?? toPrPurpose(curWin?.purpose);
      const setStart = patch.prod_start !== undefined ? (patch.prod_start as string | null) : (curWin?.prod_start ?? null);
      const effStart = setStart || (isFactoryPurpose(effPurpose) ? effReq : null);
      const effDue = patch.due_date !== undefined ? (patch.due_date as string) : (curWin?.due_date ?? null);
      if (effStart && effDue && String(effStart) > String(effDue))
        return NextResponse.json({ ok: false, error: `${setStart ? "생산시작일" : "요청일"}이 생산종료일보다 뒤입니다 — 기간을 확인하세요.` }, { status: 400 });
    }
    // 용도 변경 가드 — 입고 연결·이동 배정(production_receipts)이 있으면 용도를 바꿀 수 없다.
    //  바꾸면 다른 칸에 들어간 기존 기록이 새 용도의 이행으로 그대로 합산된다(행사 칸 0 인데 100% 등).
    if (nextPurpose && nextPurpose !== toPrPurpose(curWin?.purpose)) {
      const { count: rcCnt, error: rcE } = await sb.from("production_receipts").select("id", { count: "exact", head: true }).eq("request_id", id);
      if (rcE) throw rcE;
      if ((rcCnt ?? 0) > 0) return NextResponse.json({ ok: false, error: "입고·배정 기록이 있는 요청서는 용도를 바꿀 수 없습니다 — 입고·배정을 먼저 취소하거나 새 요청서를 만드세요." }, { status: 400 });
    }
    // 도매 대량 요청서 제목이 비면 거래처 이름으로(생성과 같은 규칙) — 제목·거래처·용도를 건드리는 수정에서만 본다.
    if (b.title !== undefined || b.company_id !== undefined || nextPurpose) {
      const effPurpose = nextPurpose ?? toPrPurpose(curWin?.purpose);
      const effTitle = patch.title !== undefined ? patch.title : (curWin?.title ?? null);
      const effCompany = patch.company_id !== undefined ? patch.company_id : (curWin?.company_id ?? null);
      if (effPurpose === "도매 대량" && !effTitle) {
        const name = await companyTitle(sb, effCompany);
        if (name) patch.title = name;
      }
    }

    // 현재 상태·요청번호·용도 — 품목 교체 전제조건·expect_status 대조·변경기록·알림·프로모션 마감 합류에 공용(한 번만 읽는다).
    let curRes = await sb.from("production_requests").select("status, req_no, purpose").eq("id", id).maybeSingle();
    if (curRes.error && /purpose/i.test(curRes.error.message)) curRes = await sb.from("production_requests").select("status, req_no").eq("id", id).maybeSingle(); // 082 미적용
    const { data: cur, error: cErr } = curRes;
    if (cErr) throw cErr;
    if (!cur) return NextResponse.json({ ok: false, error: "요청서를 찾을 수 없습니다." }, { status: 404 });
    const prevStatus = String((cur as { status?: string }).status || "");
    const reqNo = (cur as { req_no?: string }).req_no ?? "";
    const effPurposeNow = nextPurpose ?? toPrPurpose((cur as { purpose?: string | null }).purpose);
    // 프로모션 '마감'·'취소'(열림 → 완료·취소) = 남은 확보분을 소매로 합류(2026-10-06 대표 결정 — 날짜 기반 자동 합류 폐지,
    //  행사 무산 취소도 옛 크론처럼 소매로). 열린 상태에서만 전환되게 걸어(아래 runUpdate) 두 번 눌러도 합류는 한 번.
    const closingPromo = effPurposeNow === "프로모션" && (patch.status === "완료" || patch.status === "취소") && (prevStatus === "요청" || prevStatus === "진행중");
    if (b.expect_status !== undefined && prevStatus !== String(b.expect_status))
      return NextResponse.json({ ok: false, error: `그사이 상태가 '${prevStatus}'(으)로 바뀌었습니다 — 새로고침 후 다시 확인하세요.` }, { status: 409 });
    // 136 — 합류가 실패 없이 끝나면 아래에서 채운다(끊기면 비어 있어 '합류 미확인'). 시작 시각 = 실행 클레임([합류 다시 실행]과 겹치지 않게)
    const releaseStartedAt = new Date().toISOString();
    if (closingPromo) { patch.promo_released_at = null; patch.promo_release_started_at = releaseStartedAt; }
    if (patch.status === "취소") patch.client_key = null; // 136 — 취소한 요청서(주간 초안 포함)의 재시도 키를 비워 같은 키로 다시 만들 수 있게

    // 프로모션 '다시 열기'(완료·취소 → 열림) — 마감·취소 때 소매로 넘어간 확보분은 돌아오지 않는다(S11 가드).
    //  모르고 다시 열면 '확보돼 있다'고 믿고 행사일을 맞는다. 넘어간 양이 있으면 확인(confirm_reopen)을 받는다.
    const reopeningPromo = effPurposeNow === "프로모션" && (prevStatus === "완료" || prevStatus === "취소") && (patch.status === "요청" || patch.status === "진행중");
    if (reopeningPromo && b.confirm_reopen !== true) {
      const released = await promoReleasedQty(sb, id, reqNo);
      if (released === null) return NextResponse.json({ ok: false, error: "소매로 넘어간 확보분을 확인하지 못했습니다 — 잠시 뒤 다시 시도하세요." }, { status: 503 });
      if (released > 0)
        return NextResponse.json({
          ok: false, need_confirm: "reopen_promo", released,
          error: `이 요청서의 확보분 ${released.toLocaleString()}개는 이미 소매로 넘어갔습니다 — 다시 열어도 프로모션 칸으로 돌아오지 않고, 이행은 그만큼 뺀 값으로 보입니다. 되돌리려면 다시 연 뒤 [재고 이동] 최근 내역에서 그 합류 이동을 취소하거나, 소매 → 프로모션으로 다시 옮겨 이 요청서에 배정하세요.`,
        }, { status: 409 });
    }

    // 품목 교체 준비 — 헤더 갱신 전에 검증까지 끝낸다(절반만 반영되는 것 방지).
    type ItemIn = { id?: string; product_id: string; requested_qty: number; memo?: string; priority?: number | null };
    let itemsIn: ItemIn[] | null = null;
    // 우선순위(172) — 화면이 그 칸을 보냈을 때만 쓴다(배포 전에 열어 둔 수정 창의 저장이 순번을 지우지 않게)
    let prioritySent = false;
    let toDelete: string[] = [];
    let curItemIds = new Set<string>();
    let autoIds = new Set<string>(); // '[요청서에 없음]' 자동 줄 id
    if (b.items !== undefined) {
      if (!Array.isArray(b.items)) return NextResponse.json({ ok: false, error: "items 형식이 올바르지 않습니다." }, { status: 400 });
      // 그사이 완료·취소된 요청서에 품목 추가·증량 차단(오래된 수정 창) — 같은 요청이 다시 열기(요청·진행중)를 겸하면 허용
      const reopening = patch.status === "요청" || patch.status === "진행중";
      if ((prevStatus === "완료" || prevStatus === "취소") && !reopening)
        return NextResponse.json({ ok: false, error: `그사이 ${prevStatus}된 요청서입니다 — 새로고침 후 필요하면 '다시 열기'를 먼저 하세요.` }, { status: 409 });
      const { data: curItems, error: ciErr } = await sb.from("production_request_items").select("id, requested_qty, memo").eq("request_id", id);
      if (ciErr) throw ciErr;
      curItemIds = new Set((curItems ?? []).map((i) => i.id as string));
      // '[요청서에 없음]' 자동 줄(요청수량 0·memo 표식) = 입고 매칭이 만든 시스템 줄. 수정 저장이 이 줄을 지우거나 훼손하지 않게
      //  ① 클라이언트가 안 보내도(수정 창을 연 뒤 다른 사용자의 입고로 생김) 입고가 있으면 조용히 유지
      //  ② 보내면 수량 0·표식·정렬 고정(클라이언트 memo 무시) ③ 양수 수량을 넣으면 정식 요청 줄로 승격(표식 제거).
      //  입고 있는 '실제' 줄의 0 은 종전대로 거부 — 품목을 빼려면 그 입고를 먼저 취소한다.
      autoIds = new Set((curItems ?? []).filter((i) => (Number(i.requested_qty) || 0) <= 0 && i.memo === UNREQUESTED_ITEM_MEMO).map((i) => i.id as string));
      const withReceipts = new Set<string>();
      if (curItemIds.size) {
        const { data: rc, error: rcErr0 } = await sb.from("production_receipts").select("item_id").in("item_id", [...curItemIds]).limit(5000);
        if (rcErr0) throw rcErr0;
        for (const r of rc ?? []) withReceipts.add(r.item_id as string);
      }
      prioritySent = (b.items as unknown[]).some((it) => !!it && typeof it === "object" && "priority" in (it as object));
      const rawIn = (b.items as ItemIn[])
        .map((it) => ({ id: it.id ? String(it.id) : undefined, product_id: String(it.product_id || ""), requested_qty: Math.round((Number(it.requested_qty) || 0) * 100) / 100, memo: String(it.memo || "").trim() || undefined, priority: toPriority(it.priority) })); // 소수 둘째 자리 허용(104)
      if (rawIn.some((it) => it.id && curItemIds.has(it.id) && !autoIds.has(it.id) && withReceipts.has(it.id) && it.requested_qty <= 0)) {
        return NextResponse.json({ ok: false, error: "입고 기록이 있는 품목은 수량을 0으로 할 수 없습니다. 품목을 빼려면 그 입고를 먼저 취소하세요." }, { status: 400 });
      }
      itemsIn = rawIn.filter((it) => it.product_id && (it.requested_qty > 0 || (it.id && autoIds.has(it.id))));
      if (!itemsIn.some((it) => it.requested_qty > 0)) return NextResponse.json({ ok: false, error: "요청 수량이 있는 품목이 최소 1개 필요합니다." }, { status: 400 });
      const keepIds = new Set(itemsIn.filter((it) => it.id && curItemIds.has(it.id)).map((it) => it.id!));
      // 입고가 붙은 자동 줄은 안 보내도 유지(①). 입고 없는 자동 줄은 지운다(빈 줄 정리)
      toDelete = [...curItemIds].filter((iid) => !keepIds.has(iid) && !(autoIds.has(iid) && withReceipts.has(iid)));
      if (toDelete.length > 0) {
        const { data: rc, error: rcErr } = await sb.from("production_receipts").select("item_id").in("item_id", toDelete).limit(1);
        if (rcErr) throw rcErr;
        if ((rc ?? []).length > 0) {
          return NextResponse.json({ ok: false, error: "입고 기록이 있는 품목은 뺄 수 없습니다. 해당 품목의 입고를 먼저 취소하세요." }, { status: 400 });
        }
      }
    }

    // 헤더 갱신 — expect_status 가 오면 그 상태일 때만 쓴다(읽기→쓰기 사이의 전환도 못 끼어들게). 0건이면 409.
    const runUpdate = () => {
      let q = sb.from("production_requests").update(patch).eq("id", id);
      if (b.expect_status !== undefined) q = q.eq("status", String(b.expect_status));
      if (closingPromo) q = q.in("status", ["요청", "진행중"]);
      // 직전 마감의 합류가 아직 도는 중(마감 → 곧바로 다시 열기 → 다시 마감)이면 같은 풀을 두 번 옮긴다 — 70초 안이면 0건 → 409
      if (closingPromo && "promo_release_started_at" in patch) q = q.or(promoClaimFilter(Date.parse(releaseStartedAt)));
      return q.select("id");
    };
    let { data: updRows, error } = await runUpdate();
    for (let guard = 0; error && guard < 3; guard++) {
      const col = ["promo_released_at", "promo_release_started_at", "client_key"].find((c) => c in patch && new RegExp(c, "i").test(error!.message));
      if (!col) break;
      delete patch[col]; // 136 미적용 환경 폴백 — 합류 미확인 표시·재시도 키 없이 종전 동작
      ({ data: updRows, error } = await runUpdate());
    }
    if (error && nextPurpose && CONFIRMED_PURPOSES.includes(nextPurpose) && /purpose/i.test(error.message))
      return NextResponse.json({ ok: false, error: `${nextPurpose} 용도가 아직 없습니다 — migration ${nextPurpose === "프로모션" ? "113" : "115"} 을 먼저 적용하세요.` }, { status: 500 });
    if (error && "purpose" in patch && /purpose/i.test(error.message)) {
      delete patch.purpose; // 082 미적용 환경 폴백
      ({ data: updRows, error } = await runUpdate());
    }
    if (error && "due_date" in patch && /due_date/i.test(error.message)) {
      delete patch.due_date; // 071 미적용 환경 폴백
      ({ data: updRows, error } = await runUpdate());
    }
    if (error && "prod_start" in patch && /prod_start/i.test(error.message)) {
      delete patch.prod_start; // 118 미적용 환경 폴백 — 창 시작은 신청일
      ({ data: updRows, error } = await runUpdate());
    }
    if (error && "weight_memos" in patch && /weight_memos/i.test(error.message)) {
      delete patch.weight_memos; // 177 미적용 환경 폴백 — 화면은 그 칸이 없으면 메모 칸을 보이지 않는다(열어 둔 옛 창의 저장만 여기로 온다)
      ({ data: updRows, error } = await runUpdate());
    }
    for (const col of ["company_id", "order_id"]) {
      if (error && col in patch && new RegExp(col, "i").test(error.message)) {
        delete patch[col]; // 115 미적용 환경 폴백
        ({ data: updRows, error } = await runUpdate());
      }
    }
    if (error) throw error;
    if ((b.expect_status !== undefined || closingPromo) && !(updRows ?? []).length)
      return NextResponse.json({ ok: false, error: closingPromo ? "그사이 상태가 바뀌었거나 직전 합류가 아직 진행 중입니다 — 1분 뒤 새로고침 후 다시 확인하세요." : "그사이 상태가 바뀌었습니다 — 새로고침 후 다시 확인하세요." }, { status: 409 });

    // 품목 교체 실행 — 수정 → 추가 → 삭제 순(검증은 위에서 완료)
    if (itemsIn) {
      let sort = 0;
      // 우선순위는 제조사 요청서만 갖는다(다른 용도로 바꾸면 비운다). 172 미적용 환경이면 그 컬럼만 빼고 다시 쓴다.
      let usePriority = prioritySent;
      const pri = (it: ItemIn): Record<string, unknown> => (usePriority ? { priority: effPurposeNow === "재고 보충" ? (it.priority ?? null) : null } : {});
      const writeItem = async (it: ItemIn, run: (extra: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>) => {
        let { error: we } = await run(pri(it));
        if (we && usePriority && /priority/i.test(we.message)) { usePriority = false; ({ error: we } = await run({})); }
        if (we) throw we;
      };
      for (const it of itemsIn) {
        if (it.id && curItemIds.has(it.id)) {
          if (autoIds.has(it.id) && it.requested_qty <= 0) {
            // 자동 줄 유지(②) — 표식·정렬 고정, 정렬 번호는 소비하지 않는다
            const { error: ue0 } = await sb.from("production_request_items").update({ requested_qty: 0, memo: UNREQUESTED_ITEM_MEMO, sort: 9000 }).eq("id", it.id).eq("request_id", id);
            if (ue0) throw ue0;
            continue;
          }
          // 자동 줄에 양수 수량을 넣으면 정식 요청 줄로 승격(③) — 표식은 제조사 요청서 비고·알림에 찍히지 않게 걷어낸다
          const memo = it.memo ? (it.memo.replace(UNREQUESTED_ITEM_MEMO, "").trim() || null) : null;
          const itemId = it.id, sortNow = sort;
          await writeItem(it, (extra) => sb.from("production_request_items").update({ requested_qty: it.requested_qty, memo, sort: sortNow, ...extra }).eq("id", itemId).eq("request_id", id));
        } else {
          const sortNow = sort;
          await writeItem(it, (extra) => sb.from("production_request_items").insert({ request_id: id, product_id: it.product_id, requested_qty: it.requested_qty, memo: it.memo ?? null, sort: sortNow, ...extra }));
        }
        sort++;
      }
      if (toDelete.length > 0) {
        const { error: de } = await sb.from("production_request_items").delete().in("id", toDelete);
        if (de) throw de;
      }
    }
    // 변경기록·알림. 작업자(누가 바꿨는지)를 함께 전달. 게시물 본문에 수정 후 전체 구성·이행률 첨부.
    const token = req.cookies.get("b2b_auth")?.value;
    const who = (await verifySession(token)) || resolveUserName(token);
    // 프로모션 마감 합류 — 실패해도 마감은 유지하고 화면에 알린다(직접 옮기기 안내)
    let promoRelease: PromoRelease | undefined;
    if (closingPromo) {
      promoRelease = await releasePromotionOnClose(sb, id, reqNo, who, patch.status === "취소" ? "취소" : "마감");
      if (!promoRelease.error && !promoRelease.failed.length) await markPromoReleased(sb, id);
      else if ("promo_release_started_at" in patch) await expirePromoClaim(sb, id, releaseStartedAt); // 바로 [합류 다시 실행] 가능하게(시작 기록은 남김)
    }
    // 다시 연 프로모션 — 옛 마감(음수 연결 정리 전)의 합류분을 이행에서 빼 순확보로 맞춘다. 실패해도 다시 열기는 유지(경고만).
    let reopenWarn: string | undefined;
    if (reopeningPromo && !(await backfillReleaseReceipts(sb, id, reqNo)).ok)
      reopenWarn = "다시 열었지만 예전 소매 합류분을 이행에서 빼지 못했습니다 — 이행 수치가 실제 확보분보다 클 수 있습니다.";
    let detailNow: string | undefined;
    try { const [dr] = await loadRequests(sb, { id }); if (dr) detailNow = formatRequestDetail(dr); } catch { /* 상세 없이 발송 */ }
    if (patch.status !== undefined && prevStatus && prevStatus !== patch.status) {
      const rel = promoRelease
        ? promoRelease.error ? `소매 합류 실패(${promoRelease.error}) — '재고 이동'에서 프로모션 → 소매로 직접 옮기세요`
          : promoRelease.moved.length ? `소매로 합류: ${promoRelease.moved.map((m) => `${m.name} ×${m.qty.toLocaleString()}`).join(", ")}${promoRelease.failed.length ? ` · 실패: ${promoRelease.failed.join(", ")}` : ""}`
          : "소매로 옮길 프로모션 재고 없음"
        : "";
      await logProductionRequestStatusChanged(reqNo, prevStatus, String(patch.status), who, [rel, detailNow].filter(Boolean).join("\n\n") || undefined);
    }
    // 품목 교체로 전 품목이 100% 이상이 됐으면 자동 완료 — 입고·배정과 같은 규칙(100% 일 때만).
    //  recheck 'complete' 는 미달이면 요청→진행중도 바꾸므로 여기선 이행 판독만 직접 쓴다. 실패해도 수정을 막지 않는다.
    //  프로모션은 제외 — 완료는 사람의 '마감'뿐(마감 = 소매 합류. 배정 100% 로 닫히면 합류할 길이 없다).
    if (itemsIn && effPurposeNow !== "프로모션" && (patch.status === undefined || patch.status === "요청" || patch.status === "진행중")) {
      try {
        const f = await getRequestFullness(sb, id);
        if (f?.full && (f.status === "요청" || f.status === "진행중")) {
          const { data: flipped } = await sb.from("production_requests")
            .update({ status: "완료", updated_at: new Date().toISOString() })
            .eq("id", id).in("status", ["요청", "진행중"]).select("id");
          if (flipped?.length) {
            const pctv = f.requested > 0 ? Math.round((f.received / f.requested) * 100) : 0;
            await logProductionRequestStatusChanged(f.req_no, f.status, "완료", "요청서 수정 — 이행 100%", `이행 ${f.received.toLocaleString()}/${f.requested.toLocaleString()} (${pctv}%)`);
          }
        }
      } catch { /* 자동 마감 실패는 수정을 막지 않는다 — 목록의 마감 안내가 폴백 */ }
    }
    // 상태 외의 실질 수정(품목 교체·마감일·수량 등) → 수정 알림(설정 체크리스트로 제어).
    //  담당자 지정([확인])·상태만 바뀐 건 제외, 값이 그대로인 키도 제외 — 아니면 [확인] 한 번에 알림 2건.
    //  상태 변경이 함께 쓰는 시스템 칸(재시도 키·합류 표시, 136)도 수정이 아니다 — [취소]·[마감] 한 번에 알림 2건이 된다.
    const SYSTEM_KEYS = new Set(["updated_at", "status", "assignee", "client_key", "promo_released_at", "promo_release_started_at"]);
    const norm = (k: string, v: unknown) => (k === "purpose" ? toPrPurpose(v) : (v === undefined || v === null || v === "" ? null : String(v)));
    const contentKeys = Object.keys(patch).filter((k) => !SYSTEM_KEYS.has(k)
      && (!curWin || !(k in curWin) || norm(k, patch[k]) !== norm(k, (curWin as Record<string, unknown>)[k])));
    if (itemsIn !== null || contentKeys.length > 0) {
      await logProductionRequestUpdated(reqNo, who, detailNow);
    }
    const [row] = await loadRequests(sb, { id });
    return NextResponse.json({ ok: true, request: row, ...(promoRelease ? { promo_release: promoRelease } : {}), ...(reopenWarn ? { warning: reopenWarn } : {}) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "수정 실패") }, { status: 500 });
  }
}

// DELETE — 요청서 삭제. 입고 기록이 있으면 거부(재고 정합성 보호) → '취소'로 기록 보존.
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const login = await requireLogin(_req);
  if (login.res) return login.res;
  try {
    const { id } = await params;
    const sb = supabaseAdmin();
    const { count, error: ce } = await sb.from("production_receipts").select("id", { count: "exact", head: true }).eq("request_id", id);
    if (ce) throw ce;
    if ((count ?? 0) > 0) return NextResponse.json({ ok: false, error: "입고 기록이 있어 삭제할 수 없습니다. 입고를 먼저 취소하거나 요청서를 '취소' 처리하세요." }, { status: 400 });
    const { data: head } = await sb.from("production_requests").select("req_no, title").eq("id", id).maybeSingle(); // 삭제 알림용(삭제 전에 확보)
    let deletedDetail: string | undefined; // 무엇이 지워졌는지 게시물 본문에 남긴다(삭제 후엔 복구 불가한 정보)
    try { const [dr] = await loadRequests(sb, { id }); if (dr) deletedDetail = formatRequestDetail(dr); } catch { /* 상세 없이 발송 */ }
    const { error } = await sb.from("production_requests").delete().eq("id", id);
    if (error) throw error;
    const token = _req.cookies.get("b2b_auth")?.value;
    const who = (await verifySession(token)) || resolveUserName(token);
    await logProductionRequestDeleted((head as { req_no?: string } | null)?.req_no || "", (head as { title?: string } | null)?.title || "", who, deletedDetail);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ ok: false, error: extractErrorMsg(err, "삭제 실패") }, { status: 500 });
  }
}
