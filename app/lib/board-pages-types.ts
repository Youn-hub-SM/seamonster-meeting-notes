// 주요 지표 [페이지] 탭(2026-12-07) — 화면과 서버가 함께 쓰는 꼴과 주소 규칙. 계산은 app/lib/board-pages.ts.
//  대표 2026-12-07(디자인 회의 실행안): "디자이너 관점에서 '내가 만든 페이지의 결과가 어떨까?'를 해결할 수 있는 대시보드", "페이지 링크별로 클릭해서 볼 수 있으면".
//  페이지는 화면에서 등록하지 않는다 — GA4 에 방문이 잡힌 주소를 아래 규칙으로 묶어 목록을 만든다(새 페이지는 방문이 생기면 저절로 나온다).

export type PageGroup = "product" | "landing" | "sub";
export const GROUPS: [PageGroup, string][] = [["product", "상품 페이지"], ["landing", "랜딩 페이지"], ["sub", "정기배송"]];
/** 페이지 하나 = 같은 화면으로 보는 주소 묶음. key = `p:<상품번호>` 또는 다듬은 주소. path = 열어 볼 대표 주소 */
export type PageRef = { key: string; group: PageGroup; name: string; path: string };

// 흐름 단계(사용자 수) — 그 페이지를 본 사람이 같은 기간 안에 그 뒤로 어디까지 갔는가. 둘째 단계는 장바구니에 담았거나 바로 주문서로 간 사람.
export const FLOW_STEPS = ["방문", "장바구니·바로구매", "주문서", "결제 완료"] as const;
// 상품 페이지 묶음의 흐름은 앞에 '사이트 방문'이 하나 더 붙는다(2026-12-07 대표: 사이트에 온 사람 중 상품을 본 사람부터)
export const PRODUCT_DASH_STEPS = ["사이트 방문", "상품 조회", "장바구니·바로구매", "주문서", "결제 완료"] as const;
export const SUB_STEPS = ["정기배송 랜딩", "세트·골라담기", "주문서", "결제 완료"] as const;
export const SCROLL_EVENTS: [label: string, event: string][] = [["25%", "manualScrollDepth_25%"], ["50%", "manualScrollDepth_50%"], ["75%", "manualScrollDepth_75%"], ["95%", "manualScrollDepth_95%"]];

// 목록에 넣지 않는 주소 — 디자인한 '페이지'가 아니라 쇼핑몰 기능 화면(로그인·주문·마이쇼핑·게시판·목록 등)
const SKIP_RE = /^\/(member|protected|order|myshop|article|board|coupon|category|api|exec|admin|front|link|calendar|supply|shopinfo|intro|search|popup|surl|guide|password)(\/|$)/;
const PRODUCT_SYS_RE = /^\/product\/(list|search|detail|recent|recent_view_product|compare|image_zoom|project)[^/]*\.html$/;
const PRODUCT_RE = /^\/product\/([^/]+)\/(\d{1,6})(\/|$)/;

/** GA4 주소 하나 → 어느 페이지인가. null = 목록에 넣지 않는 주소 */
export function pageOf(raw: string): PageRef | null {
  let p = String(raw || "").split(/[?&#]/)[0];
  try { p = decodeURIComponent(p); } catch { /* 이미 풀린 주소 */ }
  p = p.replace(/^\/skin-skin\d+(?=\/)/, "");                 // 스킨 번호가 붙은 주소는 같은 페이지로 본다
  if (!p.startsWith("/") || /\s/.test(p)) return null;
  p = p.replace(/\/index\.html$/, "/");
  if (p.length > 1) p = p.replace(/\/+$/, "");
  if (p === "/" || p === "") return { key: "/", group: "landing", name: "메인", path: "/" };
  const m = PRODUCT_RE.exec(p);
  if (m) return { key: `p:${m[2]}`, group: "product", name: m[1].replace(/-/g, " "), path: `/product/${m[1]}/${m[2]}/` };
  if (SKIP_RE.test(p) || PRODUCT_SYS_RE.test(p)) return null;
  if (p.length > 200) return null;
  if (p.startsWith("/product/")) return { key: p, group: "product", name: p, path: p };
  if (p.startsWith("/subscript")) return { key: p, group: "sub", name: p, path: p };
  return { key: p, group: "landing", name: p, path: p };
}

export const PAGE_KEY_RE = /^(p:\d{1,6}|\/[^\s?#&]{0,200})$/;
export const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 그 페이지의 주소 전체에 맞는 정규식(GA4 전체 일치·대소문자 무시) — 스킨 번호가 붙은 주소와 끝의 '/'·index.html 까지 */
export function pageRegex(key: string): string {
  const skin = "(/skin-skin[0-9]+)?";
  if (key.startsWith("p:")) return `${skin}/product/[^/]+/${key.slice(2)}(/.*)?`;
  if (key === "/") return `${skin}/(index\\.html)?`;
  return `${skin}${escRe(key)}(/|/index\\.html)?`;
}
/** 버전 짝 — 이름 끝의 -v2·-v3 을 뗀 것이 같으면 같은 페이지의 다른 버전이다(pick-roast ↔ pick-roast-v2) */
export const versionBase = (key: string) => key.replace(/-v\d+(?=(\.html)?$)/, "");

// 전환 기준(2026-12-07 대표: 신청형 랜딩은 결제가 아니라 신청이 목표 — 페이지마다 화면에서 고른다, 누구나).
//  기준을 정한 페이지의 흐름 = 방문 → (중간 단계) → 전환. 단계는 그 페이지에서 누른 자리(sm_click 의 자리·이름). 정하지 않은 페이지는 결제 완료까지의 FLOW_STEPS.
//  tally = 나란히 보여 줄 탈리 폼(제출 건수 — 사람 수가 아니라 흐름 단계로는 못 쓴다). 저장은 b2b_settings kv `board_pages_goals`(팀 공용).
export type GoalStep = { area: string; label: string };
export type PageGoal = GoalStep & { mid?: GoalStep | null; tally?: { id: string; name: string } | null };

export type PFail = { ok: false; error: string };
//  goal 이 있으면 steps 는 그 기준의 단계(방문 → (중간) → 전환) — 길이가 2 나 3 이다
export type PageRow = PageRef & { sessions: number; prevSessions?: number; steps: number[] | null; goal?: PageGoal; byTally?: boolean };   // byTally = 마지막 칸이 탈리 제출 건수   // steps = FLOW_STEPS 순서의 사용자 수(null = 흐름을 받지 못함)
// 묶음 대시보드 — 그 묶음의 페이지 가운데 어느 하나라도 본 사람의 흐름(FLOW_STEPS 순서)과 날짜별 단계 사용자(daily[단계][날짜])
//  names = 단계 이름(없으면 FLOW_STEPS), prev = 직전 같은 길이 기간의 단계별 사용자(null = 받지 못함)
export type GroupDash = { steps: number[]; days: string[]; daily: number[][]; names?: string[]; prev?: number[] | null };
export type PageList = { from: string; to: string; builtAt: string; minSessions: number; rows: PageRow[]; sub: number[] | null; subPrev?: number[] | null; prevFrom?: string; prevTo?: string; truncated: boolean; dash?: { product: GroupDash | null; landing: GroupDash | null } };

export type PageAction = { area: string; label: string; sessions: number; count: number };
export type PageDetail = {
  key: string; from: string; to: string; builtAt: string;
  steps: number[];                              // FLOW_STEPS 순서의 사용자 수
  sessions: number;                             // 그 페이지에서 무엇이든 일어난 방문(세션) — 아래 비율의 분모
  days: string[]; daily: number[];              // 날짜별 방문(세션)
  scroll: number[];                             // SCROLL_EVENTS 순서의 방문(세션)
  clicks: PageAction[];                         // 누른 자리(sm_click)
  views: PageAction[];                          // 화면에 보인 구역(sm_view)
  sources: { name: string; sessions: number }[];
  devices: { name: string; sessions: number }[];
  prev?: { from: string; to: string; steps: number[] | null; sessions: number | null };   // 직전 같은 길이 기간
  byDevice?: { name: string; steps: number[] }[];                                          // 기기별 흐름(steps 와 같은 단계의 사용자 수)
  goal?: PageGoal | null;                                                                  // 이 페이지의 전환 기준(없으면 결제 완료)
  tally?: { count: number; truncated: boolean } | PFail | null;                            // 전환 기준에 붙인 탈리 폼의 그 기간 제출 건수(한국 날짜)
  byTally?: boolean;                                                                       // steps 의 마지막 칸이 탈리 제출 건수다(기기별 흐름은 그대로 버튼 클릭)
};
// 누른 자리의 이름 — 표와 단계 이름이 함께 쓴다
export const stepName = (s: GoalStep) => `${AREA_NAMES[s.area] || s.area}${s.label ? ` · ${s.label}` : ""}`;
export const TALLY_STEP = "탈리 제출";
/** 탈리 제출 건수를 전환으로 쓰는 흐름의 단계 이름 — 방문 → (중간) → 탈리 제출 */
export const tallyNames = (g: PageGoal): string[] => [FLOW_STEPS[0], ...(g.mid ? [stepName(g.mid)] : []), TALLY_STEP];
export const goalNames = (g: PageGoal | null | undefined): string[] => (g ? [FLOW_STEPS[0], ...(g.mid ? [stepName(g.mid)] : []), stepName(g)] : [...FLOW_STEPS]);
// 정기배송 전체 흐름 — 랜딩(/subscript)에서 신청까지와 그 뒤의 유지
export type SubFlow = {
  from: string; to: string; builtAt: string;
  steps: number[];                                                     // SUB_STEPS 순서의 사용자 수
  refs: { name: string; views: number }[];                             // 랜딩에 들어오기 직전 화면(조회 수)
  banner: { sessions: number; count: number };                         // 장바구니의 정기배송 배너 클릭
  signups: { days: string[]; daily: number[] } | PFail;                // 카페24 정기배송 신청(신청일)
  cohorts: { month: string; n: number; r2: number; r3: number; active: number }[] | PFail;   // 신청한 달별 — 결제 2회 이상·3회 이상·지금 이용중
};

// 누른 자리·보인 구역의 이름 — 스킨이 보내는 sm_area 값. 여기 없는 값은 그대로 보인다.
export const AREA_NAMES: Record<string, string> = {
  detail_buy_sheet: "구매하기 버튼", detail_cta: "구매 유도 버튼", detail_option: "옵션 선택", detail_addon_group: "추가 구성 펼치기", detail_addon_add: "추가 구성 담기",
  detail_acc: "접힌 정보 펼치기", detail_tab: "탭", detail_coupon_open: "쿠폰 창 열기", detail_coupon_download: "쿠폰 받기", detail_review_link: "후기로 이동",
  detail_member_deal: "회원 혜택", detail_faq: "자주 묻는 질문", detail_banner: "배너", detail_sibling_add: "함께 담기", detail_sibling_cart: "함께 담아 장바구니",
  detail_section: "상세 구역", detail_coupon_view: "쿠폰 안내", detail_member_deal_view: "회원 혜택 안내", detail_member_join_view: "회원 가입 안내", detail_option_alert: "옵션 선택 알림",
  review_more: "후기 더 보기", review_photo_open: "후기 사진 열기", review_photo_grid: "후기 사진 모아 보기", review_photo_more: "후기 사진 더 보기", review_photo_more_load: "후기 사진 더 불러오기", review_expand: "후기 펼치기", review_rating_filter: "별점으로 거르기", review_photo_only: "사진 후기만",
  gnb_menu: "햄버거 메뉴", gnb_buy: "위쪽 구매하기", gnb_tile: "메뉴 타일", gnb_drawer_tab: "메뉴 탭", gnb_drawer_link: "메뉴 링크", gnb_drawer_quick: "메뉴 바로가기", gnb_drawer_auth: "메뉴 로그인",
  main_product_card: "상품 카드", main_faq: "자주 묻는 질문", hero_banner_1: "큰 배너 1", hero_banner_2: "큰 배너 2", hero_banner_3: "큰 배너 3", buy_tile: "구매 타일", mobile_buy: "빠른 구매 버튼", mobile_recipe: "레시피 버튼", footer_buy: "아래쪽 구매하기", search: "검색", brand_story: "브랜드 이야기",
  lp_section: "구역", lp_cart: "담기", lp_product: "상품 누르기", lp_coupon_banner: "쿠폰 배너", lp_cta: "구매 유도 버튼", lp_step: "단계",
  baby_section: "구역", baby_cta: "구매 유도 버튼", baby_option: "옵션 선택", baby_cart: "담기", diet_section: "구역", diet_cta: "신청 유도 버튼", diet_step: "단계", diet_apply: "신청",
  sub_section: "구역", sub_card: "세트 카드", subscribe: "정기배송 배너", basket_cta: "주문하기 버튼", order_cta: "결제하기 버튼",
};
