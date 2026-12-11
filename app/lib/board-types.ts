// 주요 지표(/board) — 서버가 저장하는 묶음의 모양과, 화면이 그 묶음에서 기간·필터 값을 꺼내는 계산.
//  서버 전용 모듈을 불러오지 않는다(화면이 그대로 import).
//  묶음은 '날마다 한 칸' 배열(days 와 같은 길이, 과거 → 기준일)로 들고, 고른 기간과 그 직전 같은 길이 기간은 화면이 잘라 더한다.
//  비율(객단가·ROAS·전환율)은 날마다의 비율을 평균하지 않고 기간 합계끼리 나눈다.

export const BOARD_DAYS = 180;           // 기간 선택 범위(직전 기간 비교까지 이 안에서)
export const BOARD_VERSION = 2;

export type Fail = { ok: false; error: string };
export type NewRepeat = { total: number; newCust: number; repeatCust: number };
export type Nullable = (number | null)[];   // null = 그날 값을 아직 받지 못함

export type BoardSales = {
  ok: true;
  channels: { name: string; rev: number[]; orders: number[] }[];   // 180일 매출이 큰 순. 합계는 화면이 고른 채널로 더한다
};
export type BoardMeta = { ok: true; spend: number[]; value: number[]; purchases: number[]; impressions: number[]; clicks: number[] }; // clicks = 링크 클릭
export type BoardNaver = {
  ok: true;
  cost: Nullable; impressions: Nullable; clicks: Nullable;   // VAT 포함 광고비. null = 아직 받지 못한 날(다음 계산 때 이어 받는다)
  purchaseSales: number[]; purchases: number[];              // 구매 전환(장바구니 제외)
  purchaseOk: boolean;                                       // false = 최근 7일 구매 전환을 다 받지 못함(ROAS 미확정)
};
export type BoardGa = { ok: true; channels: { name: string; sessions: number[]; purchases: number[] }[]; truncated: boolean };
export type BoardSub = {
  ok: true; asOf: string;
  active: Nullable; pause: Nullable;                         // 그날 스냅샷이 없으면 null
  newCnt: number[]; cancelCnt: number[];                     // 신청 단위 상태 변화(관측일 기준)
  subRev: number[];                                          // 정기배송 결제 주문 매출
};
export type BoardVoc = { ok: true; counts: number[] };

export type BoardSnapshot = {
  v: typeof BOARD_VERSION;
  base: string;            // 기준일 = 매출이 들어온 마지막 날(어제까지)
  builtAt: string;         // 계산 시각(ISO)
  builtDay: string;        // 계산한 날(KST)
  salesFp: string;         // 매출 지문 — 달라지면 다시 계산
  days: string[];          // YYYY-MM-DD × BOARD_DAYS
  sales: BoardSales | Fail;
  meta: BoardMeta | Fail | null;    // null = 연결 안 됨
  naver: BoardNaver | Fail | null;
  ga: BoardGa | Fail | null;
  sub: BoardSub | Fail;
  voc: BoardVoc | Fail;
};

// 기간 상세(/api/board/detail) — 날마다 더할 수 없는 값(고유 고객 수)과 상품별 표
export type BoardProduct = { code: string; name: string; rev: number; qty: number; orders: number; prevRev: number };
export type BoardDetail = { from: string; to: string; products: BoardProduct[]; cust: { cur: NewRepeat; prev: NewRepeat } | null };

// ── 화면 계산 ──
export const shiftDay = (ymd: string, days: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400e3) + 1;

/** 고른 기간의 배열 구간(i0~i1, 양끝 포함)과 직전 같은 길이 구간. 직전 구간이 묶음 밖이면 prev = null */
export type Span = { i0: number; i1: number; n: number; prev: { i0: number; i1: number } | null };
export function spanOf(days: string[], from: string, to: string): Span | null {
  const lo = days[0], hi = days[days.length - 1];
  const f = from < lo ? lo : from, t = to > hi ? hi : to;
  if (f > t) return null;
  const i0 = daysBetween(lo, f) - 1, i1 = daysBetween(lo, t) - 1, n = i1 - i0 + 1;
  return { i0, i1, n, prev: i0 - n >= 0 ? { i0: i0 - n, i1: i0 - 1 } : null };
}
export const sumOf = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (Number(x) || 0), 0);
export const cut = <T,>(xs: T[], i0: number, i1: number): T[] => xs.slice(i0, i1 + 1);
/** 기간 합계와 직전 기간 합계(직전이 없으면 prev = null) */
export function spanSum(xs: (number | null)[], sp: Span): { cur: number; prev: number | null } {
  return { cur: sumOf(cut(xs, sp.i0, sp.i1)), prev: sp.prev ? sumOf(cut(xs, sp.prev.i0, sp.prev.i1)) : null };
}
/** 여러 배열을 날마다 더한다 */
export function addSeries(list: (number | null)[][], len: number): number[] {
  const out = new Array<number>(len).fill(0);
  for (const xs of list) for (let i = 0; i < len; i++) out[i] += Number(xs[i]) || 0;
  return out;
}
/** 증감률(%) — 비교 값이 없거나 0 이하면 null */
export const pctChange = (cur: number | null, prev: number | null): number | null => (cur != null && prev != null && prev > 0 ? ((cur - prev) / prev) * 100 : null);
export const ratio = (a: number | null, b: number | null): number | null => (a != null && b != null && b > 0 ? a / b : null);
/** 스냅샷 배열에서 i 이하의 마지막 값(그날 값이 없으면 그 전 날) */
export function lastKnown(xs: Nullable, i: number): number | null {
  for (let k = Math.min(i, xs.length - 1); k >= 0; k--) if (xs[k] != null) return xs[k] as number;
  return null;
}

// ── 주제 보고서(2026-11-16) ── 주제 하나(예: 체험단)의 구매·광고 효율·페이지 전환·재구매를 한 화면에서 본다.
//  주제는 화면에서 만들지 않는다 — 대표와 같이 정한 정확한 대상을 아래 TOPICS 에 적는다(2026-11-16 대표: "자동 불러오기보다 같이 세팅").
//  말로 넓게 찾으면 섞인다: '체험단'이 든 상품이 172 말고도 셋(139·181·176) 있고, 172 는 이름이 한 번 바뀌었다.
//  주제는 두 가지다(2026-11-16): 상품 주문이 전환인 주제(productLike)와, 탈리 폼 신청이 전환인 주제(forms — 상품 주문·고객 집계를 하지 않는다).
export const TOPIC_VERSION = 20;
export type TopicDef = {
  id: string; name: string;
  basis: string;                      // 화면 위 집계 기준 줄에 보이는 대상 설명
  // 탈리 폼 ID(신청·결과). result null = 결과 폼이 아직 정해지지 않음. result.textNames = 의견 목록에 보여 줄 주관식 문항(submit.textNames 와 같은 꼴)
  //  apply.earlier = 예전에 쓰던 신청 폼 ID — 그 폼의 제출도 신청으로 함께 센다(같은 번호는 한 사람, 처음 신청한 날 기준)
  //  result.earlier = 예전에 쓰던 결과 폼 ID — 그 폼에 낸 것은 신청자와 전화번호가 같을 때만 결과로 센다(같은 번호는 한 사람, 처음 낸 날 기준)
  forms?: { apply: { id: string; label: string; earlier?: string[] }; result: { id: string; label: string; earlier?: string[]; textNames?: [match: string, name: string][] } | null };
  // 상품 주문형 주제의 결과 제출 탈리 폼(산 뒤 미션을 마치고 내는 폼) — 산 고객과 전화번호로 잇는다. label = 화면의 '평가(…)' 구역 제목에 쓰는 폼 이름.
  //  scaleMax = 폼 안 설문 척도 문항의 만점(있으면 문항별 평균 점수를 보여 준다), scaleNames = [문항 제목에 든 구절, 화면에 쓸 짧은 이름]
  //  textNames = 의견 목록에 보여 줄 주관식 문항 [문항 제목에 든 구절, 화면에 쓸 짧은 이름] — 여기 적은 문항의 답만 묶음에 담는다(이름·연락처 문항은 적지 않는다)
  //  legacy = 보정값(2026-11-18 대표: "임시로 매칭 후 보정값을 넣어주면") — 제출 폼에 연락처가 없던 예전 방식 제출을 한 번 손으로 대조한 결과.
  //   줄 = [그 상품을 처음 산 날, 이은 사람, 그중 재구매, 재재구매, 재구매 매출]. asOf 날짜 기준으로 굳은 값이다(그 뒤의 재구매는 자동으로 늘지 않는다).
  submit?: { id: string; label: string; scaleMax?: number; scaleNames?: [match: string, name: string][]; textNames?: [match: string, name: string][];
    legacy?: { asOf: string; rows: [day: string, done: number, rep1: number, rep2: number, rev: number][] } };
  people?: { name: string; day: string };   // 그 상품을 처음 산 고객을 부르는 말과 그날을 부르는 말(없으면 '처음 산 고객'·'처음 산') — 이유식 체험단은 '참여자'·'참여한'
  productLike: string[];              // 주문 상품명에 든 구절(그중 하나라도) — 그 상품만 잡히게 충분히 길게. 폼 신청형은 빈 배열
  landing: { label: string; paths: string[]; scroll: [label: string, event: string][] } | null;   // 랜딩 페이지 주소(정확히)와 스크롤 깊이 이벤트
  gaItemNames: string[];              // GA4 상품명(정확히) — 주문서 진입 수
  metaCampaignLike: string[];         // 메타 캠페인 이름에 든 말
};
export const TOPICS: TopicDef[] = [
  {
    // 이유식 체험단 = 공식몰 상품번호 172(이유식 생선 체험단). 페이지 seamonster.kr/baby, 메타 '이유식 체험단' 캠페인. 네이버 광고 없음.
    //  2026-11-16 이름을 '체험단' → '이유식 체험단'으로(대표 — 다이어트 챌린지와 나란히 놓이므로).
    //  결과 제출 폼 J9Lpyz(form.seamonster.kr/baby-submit, 2026-11-16 대표) = 이유식 기록 2건을 남긴 참여자가 내는 폼(휴대폰 번호·기록 링크 2개·선택 설문).
    //  선택 설문 = 1~8점 척도 8문항('설문 참여하고 소중한 의견 남기기'를 고른 사람만 답한다). 2026-11-17 대표: "설문 평균 점수 추이도 넣어줘".
    //  주관식 의견 = 참여 소감(모든 제출) + 설문의 아쉬운 점·다음 제품 희망. 2026-11-17 대표: "댓글창처럼 평점 우측에 쭉 스크롤되게".
    id: "trial", name: "이유식 체험단",
    basis: "공식몰 상품번호 172 주문 · 페이지 /baby · 탈리 제출 폼 · 메타 '이유식 체험단' 캠페인",
    people: { name: "참여자", day: "참여한" },   // 2026-11-18 대표: "처음 산 고객보다는 참여자라고 하자"
    submit: { id: "J9Lpyz", label: "제출 폼", scaleMax: 8,
      scaleNames: [["배송 상태", "배송 상태"], ["지퍼백 포장", "지퍼백 포장"], ["조리 과정", "조리 과정"], ["조리 후 식감", "조리 후 식감"], ["조리 후 향", "조리 후 향"], ["가격 대비", "가격 대비 만족도"], ["아이의 반응", "아이의 반응"], ["다시 활용", "다시 쓸 의향"]],
      textNames: [["참여 소감", "참여 소감"], ["아쉬운 점", "아쉬운 점"], ["다음 이유식용 제품", "다음 제품 희망"]],
      // 예전 방식 제출(연락처 칸이 없던 2026-03~08 의 54건)을 2026-11-18 에 한 번 대조한 결과(기준일 11-17). 그때 쓴 대조 코드는 지웠다 — 보정값만 남긴다.
      //  1차: 예전 신청 폼 xXZ9gG(이름·연락처)의 이름과 맞춰 주문 기록을 찾은 22명(재구매 19·재재구매 3).
      //  2차: 신청 폼에 이름이 없는 32건을 '그 상품을 산 주문자 이름'과 맞춰 24명(재구매 19·재재구매 5). 같은 이름의 구매자가 여럿인 4건·이름이 없는 2건은 잇지 않았고, 2건은 이미 센 사람.
      //  합 46명 — 재구매 추적의 사람 수에만 더한다(미션 완료 수는 제출 건수라 보정이 필요 없다). 다시 맞추려면 같은 방식으로 한 번 더 대조해 이 줄들을 바꾼다.
      legacy: { asOf: "2026-11-17", rows: [
        ["2026-03-30", 1, 0, 0, 0], ["2026-04-07", 3, 2, 0, 34170], ["2026-04-08", 2, 2, 0, 33170], ["2026-04-09", 2, 2, 0, 31400], ["2026-04-14", 2, 2, 0, 39050],
        ["2026-04-18", 1, 1, 1, 61900], ["2026-04-23", 1, 0, 0, 0], ["2026-04-30", 2, 2, 0, 55690], ["2026-05-06", 1, 1, 0, 15900], ["2026-05-07", 1, 1, 1, 42690],
        ["2026-05-08", 1, 1, 0, 22140], ["2026-05-11", 1, 1, 0, 15400], ["2026-05-12", 1, 1, 0, 15400], ["2026-05-13", 1, 1, 0, 36600], ["2026-05-16", 1, 1, 0, 70250],
        ["2026-07-07", 1, 1, 1, 103620],
        ["2026-06-02", 1, 0, 0, 0], ["2026-06-03", 1, 1, 0, 17460], ["2026-06-15", 1, 0, 0, 0], ["2026-06-24", 1, 1, 1, 74850], ["2026-06-29", 1, 1, 0, 81410],
        ["2026-07-06", 1, 1, 1, 51650], ["2026-07-08", 1, 1, 0, 22350], ["2026-07-09", 1, 1, 0, 19750], ["2026-07-10", 1, 1, 0, 22850], ["2026-07-18", 1, 1, 0, 29900],
        ["2026-07-23", 1, 1, 0, 16220], ["2026-07-26", 3, 3, 2, 89190], ["2026-07-28", 1, 1, 0, 69690], ["2026-08-10", 1, 0, 0, 0], ["2026-08-13", 1, 1, 0, 22850],
        ["2026-08-14", 1, 1, 0, 14900], ["2026-08-15", 2, 1, 0, 15400], ["2026-08-18", 1, 1, 1, 99650], ["2026-08-22", 1, 1, 0, 17450], ["2026-08-24", 1, 0, 0, 0],
        ["2026-08-25", 1, 1, 0, 22850],
      ] } },
    productLike: ["이유식 생선 체험단 패키지", "첫 생선일기 전용 패키지"],   // 172 의 지금 이름과 예전 이름
    landing: { label: "/baby", paths: ["/baby", "/baby/", "/baby/index.html"], scroll: [["25% 스크롤", "manualScrollDepth_25%"], ["50% 스크롤", "manualScrollDepth_50%"], ["75% 스크롤", "manualScrollDepth_75%"], ["95% 스크롤", "manualScrollDepth_95%"]] },
    gaItemNames: ["씨몬스터 이유식 생선 체험단 패키지", "우리 아이 첫 생선일기 전용 패키지"],
    metaCampaignLike: ["이유식 체험단"],
  },
  {
    // 다이어트 챌린지(2026-11-16 대표) = seamonster.kr/diet 에서 탈리 폼으로 신청 → 미션을 마치면 탈리 폼으로 결과 제출. 주로 메타 '다이어트 챌린지' 캠페인으로 들어온다.
    //  신청 폼 ArKkkW 는 /diet 페이지에 박혀 있는 폼이다. 결과 폼 q4r7Dd 는 미션을 마친 사람이 내는 '챌린지 인증' 폼이다(후기 링크 2개·연락처).
    //  상품이 정해져 있지 않다(선정된 뒤 원하는 제품을 산다) — 구매는 '신청한 사람이 신청한 날부터 산 주문'으로 본다(전화번호 → 고객 키).
    //  재구매·재재구매 = 미션을 마친(인증 폼을 낸) 사람이 인증한 다음 날부터 한 주문이 1번 이상·2번 이상(2026-11-17 대표: 적립금 환급이라 재재구매부터가 제대로 된 지표).
    id: "diet", name: "다이어트 챌린지",
    //  이전 신청 폼 eqJlke(2026-12-11 대표: 인증 폼을 낸 43명이 지금 폼 신청자와 이어지지 않았다 — "이전 폼을 제출했던 고객 같다", "폼 아이디 eqJlke") — 그 폼의 신청자도 함께 센다.
    //  이전 인증 폼 NpLl1b(2026-12-11 대표: "인증 폼이 예전에는 여기도 있었어. 여기 폼에서도 인증된 번호가 동일한 게 있다면 성공으로 보자") — 그 폼에 낸 것은 번호가 신청자와 같을 때만 인증으로 센다.
    //   그 폼에는 연락처 칸이 없다(성함·게시물 링크 2개·소감 2개 — 2026-12-11 서버 기록: 104건 모두 번호 없음). 그래서 지금은 이어지는 제출이 없다.
    basis: "페이지 /diet · 탈리 신청 폼·인증 폼(이전에 쓰던 폼 포함) · 메타 '다이어트 챌린지' 캠페인",
    forms: { apply: { id: "ArKkkW", label: "챌린지 신청", earlier: ["eqJlke"] }, result: { id: "q4r7Dd", label: "인증 폼", earlier: ["NpLl1b"], textNames: [["참여 소감", "참여 소감"]] } },   // 인증 폼은 한 사람이 한 번 제출, 연락처 칸으로 신청과 잇는다(2026-11-16 대표)
    productLike: [],
    landing: { label: "/diet", paths: ["/diet", "/diet/", "/diet/index.html"], scroll: [["25% 스크롤", "manualScrollDepth_25%"], ["50% 스크롤", "manualScrollDepth_50%"], ["75% 스크롤", "manualScrollDepth_75%"], ["95% 스크롤", "manualScrollDepth_95%"]] },
    gaItemNames: [],
    metaCampaignLike: ["다이어트 챌린지"],
  },
];

export type TopicSales = {
  ok: true;
  channels: { name: string; rev: number[]; orders: number[]; qty: number[] }[];        // 날짜 × 채널(주문 건수는 주문 1건 키)
  items: { name: string; channel: string; rev: number[]; orders: number[]; qty: number[] }[]; // 날짜 × 채널 × '주문 상품명 / 옵션'
};
// 고객 — 그 상품을 '처음 산 날'로 센다(한 고객은 하루에만 들어가므로 기간으로 더해도 겹치지 않는다)
//  재구매 = 처음 산 다음 날부터 기준일까지 주제 밖의 상품을 주문한 것. 주문 1번 이상 = 재구매, 2번 이상 = 재재구매(주문 1건 키로 센다).
//  total = 180일 밖까지 포함한 전체 기간 합계(2026-11-17 대표: "재구매 추적은 전체로").
export type TopicCust = {
  ok: true;
  first: number[];     // 그날 처음 산 고객 수
  fresh: number[];     // 그중 씨몬스터 첫 주문이 그날인 고객(신규)
  rep1: number[];      // 그중 재구매한 고객(그 뒤 주문 1번 이상)
  rep2: number[];      // 그중 재재구매한 고객(그 뒤 주문 2번 이상)
  repRev: number[];    // 그 뒤 다른 상품 구매 매출
  total: { first: number; rep1: number; rep2: number };
  after: { name: string; customers: number[]; rev: number[] }[];   // 그 뒤에 산 상품(처음 산 날 기준 배열) — 고객 수가 많은 15개
};
// 랜딩 페이지(GA4) — 단계는 세션 수(그 페이지에서 그 이벤트가 있었던 방문), 주문서 진입은 그 상품의 결제 시작 수량
export type TopicGa = {
  ok: true;
  visits: number[];                                   // 페이지를 본 방문
  scroll: { label: string; sessions: number[] }[];    // 스크롤 깊이 단계
  checkout: number[];                                 // 주문서 진입(GA4 상품 결제 시작)
  sources: { name: string; sessions: number[] }[];    // 소스/매체 + 기타
  truncated: boolean;
};
export type TopicMeta = {
  ok: true;
  ads: { id: string; campaign: string; adset: string; name: string; spend: number[]; impressions: number[]; clicks: number[]; purchases: number[]; value: number[] }[];
  campaignOnly: boolean;   // true = 광고 단위로 받지 못해 캠페인 단위로 받음
};
// 탈리 폼(신청·결과) — 날짜는 제출 시각의 한국 날짜. 사람은 전화번호로 센다(번호를 못 찾은 제출은 1건을 1명으로 — 구매·결과와 잇지 못한다).
//  묶음에는 건수와 주관식 의견 글만 담는다(이름·전화번호·링크는 계산할 때만 쓰고 저장하지 않는다).
//  날짜 칸은 180일 안, total 은 그 밖까지 포함한 전체 기간 합계.
export type TopicForms = {
  ok: true;
  // 전화번호가 없는 신청 제출은 신청으로 치지 않는다(2026-12-11 대표) — apply 에도 people 에도 들어가지 않는다.
  apply: number[];              // 그날 신청 제출 건수(전화번호를 읽은 제출만)
  people: number[];             // 그날 처음 신청한 사람(전화번호 하나가 한 사람)
  result: number[] | null;      // 그날 결과 제출 건수(null = 결과 폼이 정해지지 않음)
  done: number[];               // 신청일 기준 — 그날 처음 신청한 사람 중 지금까지 결과를 낸 사람(미션 완료)
  resultPeople: number[] | null; // 그날 처음 결과를 낸 사람 수(전화번호로 한 사람은 한 번, 번호 없는 제출은 1건을 1명으로) — 숫자 줄의 '미션 완료'
  // 주문(모든 채널) — 신청일 기준. people·rev = 신청한 날부터 기준일까지 주문이 있는 사람과 그 매출.
  //  주문은 신청한 번호로 만든 고객 키로 찾는다 — 주문 파일에서 앞자리 0 이 빠졌거나 82 가 붙은 꼴의 키도 같은 사람으로 본다(2026-12-11).
  //  doneBuy = 그 구매자 가운데 결과를 낸 사람(퍼널의 '완료자' — 2026-12-11 대표: 신청자 → 구매자 → 완료자 → 재구매 → 재재구매, 앞 단계 대비).
  //   done(신청한 사람 중 결과를 낸 사람)에서 doneBuy 를 뺀 수 = 결과는 냈는데 그 번호의 주문을 찾지 못한 사람.
  //  rep1·rep2·repRev = 미션을 마친 사람 중 결과를 낸 다음 날부터 주문이 1번 이상(재구매)·2번 이상(재재구매)인 사람과 그 매출.
  //   주문이 있어야 세므로 rep2 ⊆ rep1 ⊆ doneBuy ⊆ people(구매자) 이다 — 앞 단계가 뒤 단계를 품는다.
  buy: { ok: true; people: number[]; rev: number[]; doneBuy: number[]; rep1: number[]; rep2: number[]; repRev: number[]; total: { buy: number; doneBuy: number; rep1: number; rep2: number } } | Fail;
  total: { people: number; done: number };
  opinions: { day: string; score: number | null; parts: [name: string, text: string][] }[];   // 결과 폼의 주관식 의견(최근 것부터) — 180일 안의 제출
  resultUnmatched: number;      // 결과 제출 중 신청한 사람과 잇지 못한 건수
  truncated: boolean;           // 제출이 많아 일부만 받음
};
// 결과 제출 폼(상품 주문형 주제) — 날짜는 제출 시각의 한국 날짜. **제출 = 미션 완료**(2026-11-18 대표: "미션완료는 그냥 제출폼 수량으로") — 완료 수는 제출 건수(count·total.subs) 그대로 센다.
//  구매와 잇는 것(done·rep1·rep2 — 전화번호 → 고객 키로 그 상품을 처음 산 날에)은 재구매 추적에만 쓴다. 번호가 달라 못 이은 제출도 성공이다.
//  묶음에는 건수·점수와 주관식 의견 글만 담는다(이름·전화번호·링크는 담지 않는다).
export type TopicSubmit = {
  ok: true;
  count: number[];      // 그날 결과 제출 건수
  done: number[];       // 처음 산 날 기준 — 그날 처음 산 고객 중 지금까지 결과를 낸 사람(미션 완료)
  rep1: number[];       // 그중 재구매한 사람(처음 산 다음 날부터 주제 밖 상품 주문 1번 이상)
  rep2: number[];       // 그중 재재구매한 사람(2번 이상)
  repRev: number[];     // 그 재구매 매출
  total: { subs: number; done: number; rep1: number; rep2: number };   // 180일 밖까지 포함한 전체 기간 합계(subs = 제출 건수, done = 그중 구매와 이어진 사람)
  unmatched: number;    // 전화번호는 읽었지만 그 상품을 산 기록을 찾지 못한 제출 건수(180일 안)
  noPhone: number;      // 전화번호를 읽지 못한 제출 건수(180일 안) — 구매와 이을 수 없다
  truncated: boolean;   // 제출이 많아 일부만 받음
  survey: { label: string; sum: number[]; n: number[] }[];   // 설문 척도 문항(폼의 순서대로) — 그날 제출의 점수 합과 응답 수. 평균은 화면이 기간 합계끼리 나눈다
  surveyAnswered: number[];   // 그날 설문 척도 문항에 하나라도 답한 제출 건수
  // 주관식 의견 — 제출 하나가 한 줄(최근 것부터, TOPIC_OPINION_MAX 건까지). score = 그 제출의 척도 평균(설문에 답하지 않았으면 null)
  opinions: { day: string; score: number | null; parts: [name: string, text: string][] }[];
};
export const TOPIC_OPINION_MAX = 300;
export type TopicSnapshot = {
  v: typeof TOPIC_VERSION;
  id: string; cond: string;          // cond = 계산에 쓴 정의(달라지면 다시 계산)
  base: string; builtAt: string; builtDay: string;
  days: string[];
  sales: TopicSales | Fail | null;   // null = 폼 신청형 주제(상품 주문을 세지 않는다)
  cust: TopicCust | Fail | null;
  ga: TopicGa | Fail | null;         // null = 정의에 없음 또는 연결 안 됨
  meta: TopicMeta | Fail | null;
  forms: TopicForms | Fail | null;   // null = 상품 주문형 주제
  submit: TopicSubmit | Fail | null; // null = 결과 제출 폼이 없는 주제
};
