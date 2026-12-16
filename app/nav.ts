// 좌측 사이드바 네비 구성 — 분류(카테고리) → 툴 → 툴 메뉴(하위 페이지).
//  분류·소속은 여기 배열만 고치면 바로 반영됨.

import type { IconName } from "./components/Icon";
import { isHeldHref } from "./lib/hold";

// beta: 사이드바·홈 사이트맵에 회색 'BETA' 글자 배지(2026-10-14 C6 — '베타 테스트 중' 분류 해체, 상태는 배지로).
export type NavMenuItem = { href: string; label: string; adminOnly?: boolean; exact?: boolean; beta?: true }; // exact: 정확히 일치할 때만 활성(다른 독립 툴이 이 경로 아래에 있을 때)
// icon: 같은 분류 안에서 겹치지 않게(2026-10-14 C2) — Icon.tsx 에 있는 키만.
export type NavTool = { href: string; label: string; icon: IconName; adminOnly?: boolean; exact?: boolean; beta?: true; menu?: NavMenuItem[] }; // exact: 하위 메뉴 없는 툴이 자기 주소일 때만 활성(아래 주소의 다른 화면에서 켜지지 않게)
export type NavCategory = { label: string; adminOnly?: boolean; tools: NavTool[] };


const NAV_ALL: NavCategory[] = [
  {
    // 라벨 없는 최상단 그룹 — 사용 가이드·업데이트 노트(대표 지시 2026-08-24). 사이드바는 빈 라벨을 그리지 않는다.
    label: "",
    tools: [
      { href: "/guide", label: "사용 가이드", icon: "book" },
      { href: "/updates", label: "업데이트 노트", icon: "note" },
      { href: "https://seamonster2016.sharepoint.com/sites/manual", label: "씨몬스터 매뉴얼", icon: "link" }, // 2026-10-26 GitBook → SharePoint 매뉴얼 사이트로 이전
      { href: "/report", label: "AI 비서", icon: "bars" }, // 2026-10-20 대표: 리포트 분류에서 빼 최상단으로(주소·저장 리포트 그대로)
      { href: "/agents", label: "AI 에이전트", icon: "pen" }, // 2026-11-11 대표: 에이전트별로 보고서가 쌓이는 화면(첫 에이전트 = 도매 생산 요청서). 에이전트·버전 목록은 app/lib/agents/registry.ts
    ],
  },
  {
    label: "세일즈",
    tools: [
      {
        href: "/b2b/orders", label: "B2B", icon: "handshake",
        menu: [
          { href: "/b2b/orders", label: "발주" },
          { href: "/b2b/companies", label: "업체 주소록" },
          { href: "/b2b/reports", label: "매출 집계" },
          { href: "/b2b/payments", label: "입금 확인" },
          { href: "/b2b/history", label: "B2B 변경 기록" },
        ],
      },
      {
        href: "/b2b/products", label: "상품 마스터", icon: "fish",
        menu: [
          { href: "/b2b/products", label: "상품 목록" },
          { href: "/b2b/products/history", label: "상품 변경 기록" },
          { href: "/inventory/bundles", label: "묶음 상품" },
          { href: "/production/sku", label: "SKU 생성" },
          { href: "/sales/listings", label: "채널 재고 조정" }, // 네이버·쿠팡·공식몰에 등록된 판매 재고를 SKU 로 찾아 바꾸는 화면(구 'SKU로 재고 조정')
        ],
      },
      {
        href: "/fulfill", label: "온라인 발주", icon: "truck",
        menu: [
          { href: "/fulfill", label: "발주처리" },
          { href: "/fulfill/scan/upload", label: "송장 업로드" },
          { href: "/fulfill/scan", label: "송장 스캔" },
          { href: "/fulfill/locations", label: "창고 위치" },
          { href: "/fulfill/customers", label: "지켜봐야 할 고객" },
          { href: "/fulfill/log", label: "배송일지" },
          { href: "/fulfill/cancel", label: "취소·반품" },
          { href: "/fulfill/stats", label: "발송 통계" },
        ],
      },
      {
        href: "/sales/upload", label: "매출", icon: "bars", // 대시보드·주문 검색 제거(2026-09-17) — 매출 홈=업로드
        menu: [
          // 리포트는 2026-10-14 C3 로 '리포트' 분류로(한 주소가 두 곳에 있으면 활성 표시가 둘 켜지므로 여기선 뺀다). 채널별 이익은 대표 결정으로 여기 남는다
          { href: "/sales/upload", label: "데이터 업로드" },
          { href: "/sales/profit", label: "채널별 이익" }, // 2026-10-14 대표 결정: 리포트 분류가 아니라 매출 아래
          { href: "/sales/history", label: "매출 변경 기록" },
        ],
      },
      { href: "/coupon", label: "쿠폰 요청서", icon: "ticket" },
      // '정기배송 분석' 메뉴는 2026-11-18 삭제(대표: "주요 지표에서도 볼 수 있기 때문") — 리포트 › 주요 지표의 [정기배송 분석] 탭으로 본다
    ],
  },
  {
    label: "생산·재고",
    tools: [
      // 2026-07-28 재편: 구매 및 판매를 상단으로, 생산/재고를 각각 묶고 나머지는 독립 메뉴.
      //  2026-08-28 정리: 생산 보드·제조사 요청서·재고 부족 알림 페이지 삭제(재도입 시 새로 구현).
      { href: "/inventory/trade", label: "입고 및 출고", icon: "box" },
      {
        // 2026-09-28: 생산 관리 + 재고 관리를 '생산 및 재고' 하나로(대표 지시). 생산 일정 화면은 미사용이라 2026-10-14 대표 결정으로 삭제.
        href: "/production/request", label: "생산 및 재고", icon: "factory",
        menu: [
          { href: "/production/request", label: "생산 요청" },
          { href: "/inventory/quote", label: "월간매입 결산" },
          { href: "/inventory", label: "재고 목록", exact: true }, // /inventory/* 에 다른 하위 메뉴가 있어 정확히 일치할 때만
          { href: "/inventory/adjust", label: "재고 조정" },
          { href: "/inventory/move", label: "재고 이동" },
          { href: "/inventory/asof", label: "날짜별 재고" },
        ],
      },
      { href: "/inventory/reconcile", label: "재고 대사", icon: "receipt" }, // 구매·판매·재고 확인(대사)
      { href: "/inventory/ledger-check", label: "원장 점검", icon: "book" }, // 2026-10-11 대표 결정 D4d — 주 1회 장부 이상 확인(읽기 전용)
      { href: "/inventory/activity", label: "재고 변경 기록", icon: "note" },
      // 파도소리 재고는 업무도우미 메뉴에서 뺐다(2026-10-20 대표 지시) — 전용 주소 pdsr.kr 로만 들어간다.
    ],
  },
  {
    label: "마케팅",
    tools: [
      { href: "/utm", label: "UTM 만들기", icon: "link" },
      { href: "/qr", label: "QR코드/브랜드링크", icon: "qrcode" },
      { href: "/detail", label: "상세페이지 전송", icon: "note" }, // 2026-11-03 공식몰 상세설명 소스 전송(160) · 11-12 베타 표시 뗌
      {
        href: "/naver-ad", label: "광고", icon: "trend",
        menu: [
          { href: "/naver-ad", label: "네이버 광고" },
          { href: "/meta-ad", label: "메타 광고" },
        ],
      },
      { href: "/crm", label: "CRM 메시지맵", icon: "megaphone" },
      { href: "/audience", label: "오디언스 추출", icon: "user", beta: true }, // 베타 표시 = 정기배송 고객 탭이 실데이터 확인 전(2026-11-13 대표 지시). 2026-11-13 조건으로 고객을 찾아 이름·전화번호를 엑셀로(발송은 사람이 따로) — 검색·추출 기록이 화면에 남는다
      { href: "/form-sms", label: "신청자 문자", icon: "chat", beta: true }, // 2026-11-14 탈리 폼 신청자에게 매일 정한 시각 또는 즉시 문자(솔라피) — 재피어·구글시트 흐름 대체. 실제 발송 확인 전이라 BETA
      { href: "/instagram", label: "인스타 자동 DM", icon: "chat" },
    ],
  },
  {
    label: "CS",
    tools: [
      // 2026-10-22 대표: CS 코치·공지 작성기 화면은 AI 비서가 대신(cs_coach·write_notice 도구) — 메뉴에서 빼고 /cs·/notice 는 비서로 넘긴다.
      //  2026-10-27 응대 매뉴얼 화면도 폐기 — 응대 기준·보상·공지 말투는 셰어포인트 매뉴얼의 '[비서]' 페이지가 단일 기준(비서가 매 대화에 읽는다).
      {
        href: "/voc", label: "VOC 관리", icon: "megaphone",
        menu: [
          // 월간 VOC 리포트는 2026-10-14 C3 로 '리포트' 분류로(중복 활성 방지로 여기선 뺌)
          { href: "/voc", label: "VOC 처리" },
          { href: "/voc/stats", label: "통계" },
          { href: "/voc/reports", label: "개선요청서" },
          { href: "/voc/surveys", label: "설문응답(Tally)" }, // 2026-10-14 대표 결정: 베타 떼고 VOC 관리 아래
        ],
      },
    ],
  },
  {
    // 2026-10-14 C3(대표 확정): 세 분류에 흩어져 있던 리포트 다섯 개를 한 분류로. '기타' 분류는 해체.
    //  각 주소는 여기에만 둔다 — 원래 자리(매출·VOC 메뉴)에도 두면 활성 표시가 둘 켜진다.
    label: "리포트",
    tools: [
      { href: "/briefing", label: "종합 리포트", icon: "bulb" }, // 2026-09-30 모두 열람, 일일·주간·월간 탭(매출 업로드 뒤 담당자가 생성·발송)
      // '매출 리포트' 메뉴는 2026-12-16 숨김(대표: "기능은 살려두고 … 원할 때 생성할 수 있도록 … 숨겨줘") — 일일은 종합 리포트 한 통에 합쳐졌다.
      //  화면(/sales/report)과 기능은 그대로다. 여는 길 = 사용 가이드 '매출 리포트' 항목의 [화면 열기]. 탭 제목은 아래 TITLE_EXTRA.
      { href: "/board", label: "주요 지표", icon: "bars", beta: true }, // 2026-11-15 메뉴 없는 독립 화면(AppShell 이 /board 에서 셸을 뺀다) — 요약·매출·광고·유입·정기배송 네 쪽의 루커식 보고서(기간·필터·스코어카드·선 그래프·표), 하루 한 번 계산. 운영 실데이터 확인 전이라 BETA
      { href: "/voc/manufacturer", label: "월간 VOC 리포트", icon: "megaphone" },
    ],
  },
  {
    label: "관리자",
    adminOnly: true, // 관리자·현석에게만 노출
    tools: [
      { href: "/b2b/users", label: "계정 관리", icon: "user" },
      // 2026-10-21 설정 한 화면 — 업무별 칸(발주·생산·재고·온라인 발주·매출·리포트·AI·연결)은 화면 안 왼쪽 메뉴. 옛 하위 주소는 이 화면으로 넘어온다
      { href: "/b2b/settings", label: "설정", icon: "gear" },
      // dev 브랜치 고정 미리보기 주소 — push 때마다 최신 베타로 갱신된다(주소 불변). 2026-10-14 C6: 베타 분류 해체로 관리자 분류로 이동
      { href: "https://meeting-notes-git-dev-younhyunshuk-5999s-projects.vercel.app", label: "베타 버전", icon: "link" },
    ],
  },
];
// 운영에서 보류 중인 화면(app/lib/hold.ts)은 메뉴에서 뺀다 — 사이드바·홈 전체 메뉴·검색·탭 제목이 모두 이 NAV 를 본다.
export const NAV: NavCategory[] = NAV_ALL.map((c) => ({ ...c, tools: c.tools.filter((t) => !isHeldHref(t.href)) })).filter((c) => c.tools.length > 0);

// ── 즐겨찾기 표시 — 담을 때 저장한 이름 대신 지금 메뉴 이름으로(메뉴 개편 뒤 옛 이름이 남지 않게), 활성 판정도 메뉴와 같은 규칙 ──
//  하위 메뉴 없는 툴 = 툴 이름, 하위 메뉴 = 메뉴 이름 + 작은 글자로 툴 이름(2026-10-17 디자인 1차 A2 — '툴 · 메뉴' 중점 결합을 없앰). 같은 href 는 먼저 나온 자리.
const NAV_META: Map<string, { main: string; sub: string | null; exact: boolean }> = (() => {
  const m = new Map<string, { main: string; sub: string | null; exact: boolean }>();
  for (const cat of NAV) for (const t of cat.tools) {
    if (!t.menu?.length) { if (!m.has(t.href)) m.set(t.href, { main: t.label, sub: null, exact: !!t.exact }); continue; }
    for (const sub of t.menu) if (!m.has(sub.href)) m.set(sub.href, { main: sub.label, sub: sub.href === t.href && sub.label === t.label ? null : t.label, exact: !!sub.exact || sub.href === t.href });
  }
  return m;
})();
// 표시용 두 토막 — main(메뉴 이름) + sub(상위 툴 이름, 없으면 null). 화면은 main 을 크게, sub 를 12px 회색으로.
export const navLabelParts = (href: string, fallback: string): { main: string; sub: string | null } => {
  const x = NAV_META.get(href);
  return x ? { main: x.main, sub: x.sub } : { main: fallback.replace(/^.* · /, ""), sub: fallback.includes(" · ") ? fallback.split(" · ")[0] : null };
};
// 한 줄 이름(검색·제목용) — sub 가 있으면 '메뉴 (툴)'
export const navLabelOf = (href: string, fallback: string): string => { const p = navLabelParts(href, fallback); return p.sub ? `${p.main} (${p.sub})` : p.main; };

// ── 브라우저 탭 제목(2026-10-08 대표 지시 — 탭을 여러 개 띄우면 전부 같은 이름이라 헷갈림) ──
//  '메뉴 · 툴 | 업무도우미' 순 — 좁은 탭엔 앞부분만 보이므로 구분되는 이름을 앞에 둔다. 메뉴 이름은 NAV 그대로.
//  NAV 에 없는 화면(상세·작성·로그인·파도소리)은 아래 표. 주소는 정확히 일치 → 가장 긴 상위 주소 순으로 찾는다.
const TITLE_SUFFIX = " | 업무도우미";
const TITLE_EXTRA: { re: RegExp; title: string }[] = [
  { re: /^\/b2b\/orders\/new$/, title: "새 발주 · B2B" },
  { re: /^\/b2b\/orders\/(statement|[^/]+\/statement)$/, title: "거래명세표 · B2B" },
  { re: /^\/b2b\/orders\/[^/]+$/, title: "발주 상세 · B2B" },
  { re: /^\/b2b\/companies\/[^/]+$/, title: "업체 상세 · B2B" },
  { re: /^\/inventory\/trade\/new$/, title: "입고/출고 기록" },
  { re: /^\/meta-ad\/settings$/, title: "판정 기준 설정 · 메타 광고" },
  { re: /^\/sales\/report$/, title: "매출 리포트" }, // 2026-12-16 메뉴에서 숨긴 화면 — 제목은 종전대로
  { re: /^\/b2b\/login$/, title: "로그인" },
  { re: /^\/factory\/login$/, title: "로그인 · 파도소리" },
  { re: /^\/factory$/, title: "재고 · 파도소리" },
  { re: /^\/factory\/history$/, title: "히스토리 · 파도소리" },
  { re: /^\/factory\/products$/, title: "상품마스터 · 파도소리" },
  { re: /^\/factory\/settings$/, title: "알림 설정 · 파도소리" },
];
const TITLE_META: { href: string; title: string; exact: boolean }[] = (() => {
  const out: { href: string; title: string; exact: boolean }[] = [];
  const seen = new Set<string>();
  const add = (href: string, title: string, exact: boolean) => { if (!href.startsWith("/") || seen.has(href)) return; seen.add(href); out.push({ href, title, exact }); };
  for (const cat of NAV) for (const t of cat.tools) {
    for (const sub of t.menu || []) add(sub.href, sub.label === t.label ? t.label : `${sub.label} · ${t.label}`, !!sub.exact);
    add(t.href, t.label, !!t.exact);
  }
  return out;
})();
export function pageTitleOf(pathname: string): string {
  const p = (pathname || "/").replace(/\/+$/, "") || "/";
  if (p === "/") return "업무도우미";
  const extra = TITLE_EXTRA.find((x) => x.re.test(p));
  if (extra) return extra.title.includes("파도소리") ? extra.title : extra.title + TITLE_SUFFIX; // 파도소리는 별도 사이트
  const exact = TITLE_META.find((m) => m.href === p);
  if (exact) return exact.title + TITLE_SUFFIX;
  const parent = TITLE_META.filter((m) => !m.exact && p.startsWith(m.href + "/")).sort((a, b) => b.href.length - a.href.length)[0];
  return parent ? parent.title + TITLE_SUFFIX : "씨몬스터 업무 도우미";
}
export function navHrefActive(href: string, pathname: string): boolean {
  if (NAV_META.get(href)?.exact) return pathname === href;
  return pathname === href || pathname.startsWith(href + "/");
}

// ── 즐겨찾기 정렬 — 담은 순서가 아니라 실제 메뉴 순서(분류 → 툴 → 하위 메뉴)로 ──
//  NAV 를 위에서부터 순회한 등장 순서를 href 별 인덱스로 만든다. 같은 href 가 툴과
//  하위 메뉴에 모두 나오면(예: /inventory) 먼저 나온 자리를 쓴다. NAV 에 없는 href
//  (삭제된 메뉴의 옛 즐겨찾기)는 맨 뒤로 보내되 담은 순서를 유지한다.
const NAV_ORDER: Map<string, number> = (() => {
  const m = new Map<string, number>();
  let i = 0;
  for (const cat of NAV) for (const t of cat.tools) {
    if (!m.has(t.href)) m.set(t.href, i++);
    for (const sub of t.menu || []) if (!m.has(sub.href)) m.set(sub.href, i++);
  }
  return m;
})();

export function sortByNavOrder<T extends { href: string }>(list: T[]): T[] {
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ai = NAV_ORDER.get(a.item.href) ?? Number.POSITIVE_INFINITY;
      const bi = NAV_ORDER.get(b.item.href) ?? Number.POSITIVE_INFINITY;
      return ai !== bi ? ai - bi : a.idx - b.idx; // 미등록 href 끼리는 담은 순서 유지
    })
    .map((x) => x.item);
}
