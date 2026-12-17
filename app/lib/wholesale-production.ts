// 도매 재고 생산 요청 — 공용 타입·상수(클라이언트/서버 공용, DB 코드 없음).
//  MD가 요청서 작성 → 생산담당자가 실제 생산량을 '입고 처리'(부분/초과/수정) → 도매 재고 반영.

export const PR_STATUSES = ["요청", "진행중", "완료", "취소"] as const;
export type PrStatus = (typeof PR_STATUSES)[number];

// 입고 1건(증거)
export interface PrReceipt {
  id: string;
  item_id: string;
  qty: number;              // 실제 입고 수량(부호 허용: 수정입고 시 음수)
  receipt_date: string;
  memo: string | null;
  received_by: string | null;
  created_at: string;
  inv_txn_id?: string | null; // 연결된 재고 원장 — 있으면 원장 주인은 입고 및 출고·재고 이동(여기선 연결 해제만, S11)
}

// 요청 품목(라인) + 입고 집계
export interface PrItem {
  id: string;
  product_id: string;
  sku: string | null;
  name: string;
  spec: string | null;
  unit: string;
  requested_qty: number;
  received_qty: number;     // Σ receipts.qty — 프로모션은 소매 합류(음수 연결)를 뺀 순확보
  released_qty?: number;    // 프로모션: 마감·취소로 소매에 넘어간 자기 몫(음수 연결 합의 절댓값) — 표시용
  memo: string | null;
  priority?: number | null; // 172 — 생산 우선순위(숫자 순번, 1 이 가장 먼저). 제조사 요청서에서 사람이 넣는다. 미적용·미입력이면 없음
  receipts: PrReceipt[];
}

/** 우선순위 입력값 → 1~9999 정수. 비었거나 숫자가 아니면 null(순번 없음). 화면·서버 공용. */
export function toPriority(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 9999 ? n : null;
}

/** 우선순위 순으로 정렬한 사본 — 순번 없는 줄은 뒤, '[요청서에 없음]' 자동 줄은 맨 뒤. 같은 순번은 원래 순서 유지. */
export function byPriority<T extends { priority?: number | string | null; requested_qty?: number | string; memo?: string | null; auto?: boolean }>(items: T[]): T[] {
  const rank = (it: T): number => {
    if ((Number(it.requested_qty) || 0) <= 0 && (it.auto || it.memo === UNREQUESTED_ITEM_MEMO)) return Number.MAX_SAFE_INTEGER;
    return toPriority(it.priority) ?? Number.MAX_SAFE_INTEGER - 1;
  };
  return items.map((it, i) => ({ it, i, r: rank(it) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.it);
}

// 요청서(헤더) + 라인
export const PR_PURPOSES = ["재고 보충", "도매 납품", "프로모션", "도매 대량"] as const;
export type PrPurpose = (typeof PR_PURPOSES)[number];
// 화면 표시는 요청 대상 기준 제조사/도매 (DB 저장값·082 체크 제약은 기존 문자열 유지)
export const PR_PURPOSE_LABEL: Record<PrPurpose, string> = { "재고 보충": "제조사", "도매 납품": "도매", "프로모션": "프로모션", "도매 대량": "도매 대량" };

/** 문자열 → 용도. 모르는 값은 '재고 보충'(제조사) — 옛 데이터·미적용 환경 폴백. */
export function toPrPurpose(v: unknown): PrPurpose {
  const s = typeof v === "string" ? v.trim() : "";
  return (PR_PURPOSES as readonly string[]).includes(s) ? (s as PrPurpose) : "재고 보충";
}
/** 확정형 — 사람이 목표일과 수량을 알고 등록하는 용도. 이행 = 소매에서 그 칸으로 이동 + 배정. */
export const CONFIRMED_PURPOSES: readonly PrPurpose[] = ["프로모션", "도매 대량"];
/** 제조사 생산 대상(= 확정형도 도매 납품도 아닌 것). '도매 납품이 아니면 제조사' 식 분기를 대체한다. */
export function isFactoryPurpose(p: unknown): boolean { return toPrPurpose(p) === "재고 보충"; }
/** 그 용도가 확보하는 재고 칸. 재고 보충은 소매로 입고되므로 이동 대상이 아니다. */
export const PURPOSE_CHANNEL: Partial<Record<PrPurpose, string>> = { "도매 납품": "도매", "프로모션": "프로모션", "도매 대량": "도매 대량" };

/** 용도 한 줄 설명 — 요청서 상세·알림 본문용. */
/** 용도별 목표일(생산마감일 칸)의 뜻 — 확정형은 마감이 아니라 그날 물건이 있어야 하는 날이다. */
export const DUE_LABEL: Record<PrPurpose, string> = {
  "재고 보충": "생산종료일",
  "도매 납품": "생산마감일",
  "프로모션": "행사 시작일",
  "도매 대량": "출고(납품) 예정일",
};
export const PURPOSE_NOTE: Record<PrPurpose, string> = {
  "재고 보충": "제조사 생산 요청 — 입고로 이행",
  "도매 납품": "도매 보충 — 소매→도매 이동으로 이행",
  "프로모션": "행사 확보 — 소매→프로모션 이동으로 이행",
  "도매 대량": "선결제 대량 발주 확보 — 소매→도매 대량 이동으로 이행",
};
export interface ProductionRequest {
  id: string;
  req_no: string | null;
  title: string | null;
  purpose: PrPurpose;           // 생산 용도(082·113·115). 미적용 환경은 기본 재고 보충
  order_id?: string | null;     // 115 — 확정형(도매 대량)이 어느 발주 몫인지. 발주가 지워져도 요청서는 남는다
  company_id?: string | null;   // 115 — 발주가 아직 시스템에 없을 때(구두 확보 당일) 거래처만
  company_name?: string | null; // 조인 표시용(저장 안 함)
  requested_by: string | null;
  request_date: string;
  due_date: string | null;      // 생산종료일=마감(기본 요청일+7영업일, 급발주 시 수정 가능)
  prod_start?: string | null;  // 생산시작일(118) — 입고 자동 매칭 창의 시작(없으면 신청일 폴백). 제조사(재고 보충) 전용
  status: PrStatus;
  assignee: string | null;      // 생산 담당자(변경 가능)
  memo: string | null;
  weight_memos?: Record<string, string>; // 177 — 총중량 표의 줄별 메모(키 = "상품명|옵션중량"). 미적용 환경은 없음
  created_by: string | null;
  created_at: string;
  updated_at: string;
  items: PrItem[];
  // 진행 집계(목록용)
  total_requested: number;
  total_received: number;
  total_released?: number;      // 프로모션: 소매로 합류한 자기 몫 합(표시용)
  promo_released_at?: string | null; // 136 — 프로모션 마감·취소의 소매 합류 완료 시각. 닫혔는데 null = 합류 미확인(미적용이면 undefined)
}

// 요청서에 없던 품목이 그 주간에 입고됐을 때 자동으로 생기는 품목 줄의 메모(요청수량 0) — 2026-09-18 대표 확정.
//  입고 매칭(production-allocate)이 만들고, 화면·합계는 이 줄을 '요청서에 없음'으로 구분한다(제조사에 넘기는 요청서 화면에는 싣지 않는다).
export const UNREQUESTED_ITEM_MEMO = "[요청서에 없음]";

// 라인 진행 상태 판정 — 표시 색/라벨용.
export type PrLineState = "미입고" | "부분" | "완료" | "초과" | "요청서에 없음";
export function lineState(requested: number, received: number): PrLineState {
  if (requested <= 0 && received > 0) return "요청서에 없음"; // 요청 없이 입고만 있는 자동 줄
  if (received <= 0) return "미입고";
  if (received < requested) return "부분";
  if (received > requested) return "초과";
  return "완료";
}

export const PR_LINE_COLOR: Record<PrLineState, string> = {
  미입고: "var(--sm-text-light)",
  부분: "var(--sm-warning)",
  완료: "var(--sm-success)",
  초과: "var(--sm-danger)",
  "요청서에 없음": "var(--sm-info)",
};

// 요청서의 라인 입고 상황으로 '완료 제안' 여부(모든 라인 requested 이상).
export function allLinesFilled(items: Pick<PrItem, "requested_qty" | "received_qty">[]): boolean {
  return items.length > 0 && items.every((it) => it.received_qty >= it.requested_qty);
}
