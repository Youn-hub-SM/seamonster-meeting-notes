"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import AppSidebar from "./AppSidebar";
import { FeedbackProvider } from "./components/Feedback";
import GlobalSearch from "./components/GlobalSearch";
import UpdatesPanel from "./components/UpdatesPanel";
import { markUpdatesSeen, readUpdatesSeenAt, UPDATES_OPEN_EVENT } from "./lib/updates-seen";
import { pageTitleOf } from "./nav";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const [open, setOpen] = useState(false);          // 모바일 드로어 열림
  const [searchOpen, setSearchOpen] = useState(false); // 전역 검색(Ctrl+K) 열림 — 로그인·역할 확인은 GlobalSearch 가 한다
  const [collapsed, setCollapsed] = useState(false); // PC 에서 메뉴 접기(메뉴가 왼쪽 밖으로 들어간다 — AppSidebar·globals.css)
  const [desktop, setDesktop] = useState(true);      // 접기는 데스크톱에서만 적용
  const [anim, setAnim] = useState(false);           // 처음 그릴 때는 움직임 없이 제자리에(접어 둔 메뉴가 열렸다 닫히는 것처럼 보이지 않게)

  // 탭 제목 = 지금 화면 이름(여러 탭을 띄워도 구분되게). Next 가 화면 이동 뒤 루트 제목을 늦게 다시 넣으면
  //  덮어쓰이므로, 제목이 바뀔 때마다 다시 맞춘다(같으면 아무것도 안 해 무한 반복 없음).
  useEffect(() => {
    // 급여·연차 창(/hr)의 탭 제목은 그 창의 셸(app/hr/HrShell.tsx)이 정한다 — 여기서 업무도우미 이름으로 덮어쓰지 않는다
    if (pathname === "/hr" || pathname.startsWith("/hr/")) return;
    // 직원 확인 링크(/me)도 제 화면이 탭 제목을 정한다(app/me/[token]/page.tsx)
    if (pathname.startsWith("/me/")) return;
    const want = pageTitleOf(pathname);
    const apply = () => { if (document.title !== want) document.title = want; };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => mo.disconnect();
  }, [pathname]);

  // 접힘 상태 복원 + 데스크톱 여부 추적(모바일에선 접기 무시 → 드로어 그대로)
  useEffect(() => {
    try { setCollapsed(localStorage.getItem("sb_collapsed") === "1"); } catch {}
    const mq = window.matchMedia("(min-width: 901px)");
    const sync = () => setDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    const id = window.setTimeout(() => setAnim(true), 60);
    return () => { mq.removeEventListener("change", sync); window.clearTimeout(id); };
  }, []);

  function toggleCollapse() {
    setCollapsed((c) => {
      const next = !c;
      try { localStorage.setItem("sb_collapsed", next ? "1" : "0"); } catch {}
      return next;
    });
  }

  // 업데이트 노트 창(2026-12-18) — 메뉴의 '업데이트 노트'와 홈의 '새 업데이트 N건'이 같은 창을 연다(app/components/UpdatesPanel.tsx).
  //  여는 순간의 '마지막으로 본 시각'을 잡아 두고(창 안의 '새 글' 표시 기준) 본 시각을 지금으로 바꾼다 → 메뉴의 숫자가 사라진다.
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [updatesSeenAt, setUpdatesSeenAt] = useState<number | null>(null);
  const openUpdates = useCallback(() => {
    setUpdatesSeenAt(readUpdatesSeenAt());
    markUpdatesSeen();
    setOpen(false); // 모바일 서랍은 닫는다 — 창이 그 위에 뜬다
    setUpdatesOpen(true);
  }, []);
  const closeUpdates = useCallback(() => setUpdatesOpen(false), []);
  useEffect(() => {
    window.addEventListener(UPDATES_OPEN_EVENT, openUpdates);
    return () => window.removeEventListener(UPDATES_OPEN_EVENT, openUpdates);
  }, [openUpdates]);
  useEffect(() => { setUpdatesOpen(false); }, [pathname]); // 화면을 옮기면 닫는다

  // 로그인 페이지는 사이드바 없이 전체 화면
  if (pathname === "/b2b/login") return <>{children}</>;
  // 파도소리(/factory)는 별도 사이트처럼 자체 셸을 쓴다 — app/factory/layout.tsx
  if (pathname.startsWith("/factory")) return <>{children}</>;
  // 급여·연차(/hr)는 로그인부터 따로인 별도 창 — app/hr/layout.tsx. 업무도우미 메뉴·검색을 그리지 않는다
  if (pathname === "/hr" || pathname.startsWith("/hr/")) return <>{children}</>;
  // 직원 확인 링크(/me)는 로그인 없이 직원이 여는 화면 — 업무도우미 메뉴·검색을 그리지 않는다
  if (pathname.startsWith("/me/")) return <>{children}</>;
  // 주요 지표(/board)는 메뉴 없이 숫자만 있는 독립 화면 — app/board/layout.tsx
  if (pathname === "/board" || pathname.startsWith("/board/")) return <>{children}</>;

  const isCollapsed = collapsed && desktop;

  return (
    <FeedbackProvider>
    <div className={`app-shell${isCollapsed ? " is-collapsed" : ""}${anim ? " is-anim" : ""}`}>
      <AppSidebar open={open} collapsed={isCollapsed} onToggleCollapse={toggleCollapse} onNavigate={() => setOpen(false)} onOpenSearch={() => { setOpen(false); setSearchOpen(true); }} updatesOpen={updatesOpen} onToggleUpdates={updatesOpen ? closeUpdates : openUpdates} />
      {open && <div className="app-sb-backdrop" onClick={() => setOpen(false)} />}
      <UpdatesPanel open={updatesOpen} seenAt={updatesSeenAt} onClose={closeUpdates} />
      {/* 전역 검색(2026-10-14 C5) — 로그인 화면·파도소리 셸은 위 분기에서 이미 빠졌고, 비로그인·파도소리 계정은 컴포넌트 안에서 스스로 꺼진다 */}
      <GlobalSearch open={searchOpen} onOpen={() => setSearchOpen(true)} onClose={() => setSearchOpen(false)} />
      <div className="app-main">
        <div className="app-topbar">
          <button type="button" className="app-sb-toggle" onClick={() => setOpen(true)} aria-label="메뉴" aria-expanded={open}>☰</button>
          <Link href="/" className="app-topbar-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="씨몬스터" style={{ height: 18, width: "auto", display: "block" }} />
          </Link>
        </div>
        {children}
      </div>
    </div>
    </FeedbackProvider>
  );
}
