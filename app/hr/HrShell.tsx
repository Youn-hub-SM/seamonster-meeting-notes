"use client";

// 급여·연차 창 전용 셸 — 업무도우미 셸(AppShell)은 /hr 아래에서 빠지고(AppShell 참조) 이 셸이 감싼다.
// 로그인부터 따로다: 쿠키 hr_auth, 로그인 화면 /hr/login. 업무도우미로 가는 링크·이름·로고를 두지 않는다.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon, { type IconName } from "@/app/components/Icon";
import { FeedbackProvider } from "@/app/components/Feedback";
import HrUpdates from "./HrUpdates";
import "./hr.css";

const TITLE = "급여·연차";

type NavItem = { href: string; label: string; icon: IconName; match: (p: string) => boolean };
const under = (base: string) => (p: string) => p.startsWith(base);

// 메뉴는 하는 일의 묶음으로 나눈다(2026-12-18 대표: 탈리의 옆 메뉴처럼 — 눈이 한 번에 훑게).
//  묶음 이름이 없는 첫 묶음은 한눈에 보는 화면(홈·통계). [업데이트]는 '도움말' 묶음의 [사용 가이드] 아래에 붙는다.
const NAV: { group: string; items: NavItem[] }[] = [
  { group: "", items: [
    { href: "/hr", label: "홈", icon: "home", match: (p) => p === "/hr" },
    { href: "/hr/stats", label: "통계", icon: "trend", match: under("/hr/stats") },
  ] },
  { group: "매달 하는 일", items: [
    { href: "/hr/work", label: "근무대장", icon: "note", match: under("/hr/work") },
    { href: "/hr/pay", label: "급여", icon: "receipt", match: under("/hr/pay") },
    { href: "/hr/tax", label: "원천세", icon: "tag", match: under("/hr/tax") },
  ] },
  { group: "직원", items: [
    { href: "/hr/employees", label: "인사대장", icon: "user", match: under("/hr/employees") },
    { href: "/hr/leave", label: "연차", icon: "ticket", match: under("/hr/leave") },
    { href: "/hr/severance", label: "퇴직금", icon: "handshake", match: under("/hr/severance") },
    { href: "/hr/docs", label: "증명서·계약서", icon: "pen", match: under("/hr/docs") },
  ] },
  { group: "기준", items: [
    { href: "/hr/rates", label: "요율", icon: "bars", match: under("/hr/rates") },
    { href: "/hr/settings", label: "사업장", icon: "gear", match: under("/hr/settings") },
  ] },
  { group: "도움말", items: [
    { href: "/hr/guide", label: "사용 가이드", icon: "book", match: under("/hr/guide") },
  ] },
];

// 옆 메뉴 접기(2026-12-18 대표: "사이드바 좌측으로 넣는 기능 … 접었을 땐, 마우스 오버 시 나와야함").
//  접으면 메뉴가 왼쪽 밖으로 들어가고 본문이 화면을 다 쓴다. 왼쪽 끝이나 왼쪽 위 단추에 마우스를 올리면 메뉴가 본문 위로 떠서 나오고, 벗어나면 다시 들어간다.
//  접었는지는 이 브라우저에만 적는다(localStorage) — DB·서버를 쓰지 않는다. 좁은 화면(메뉴가 위 한 줄)에서는 접지 않는다(hr.css).
const FOLD_KEY = "hr_sb_folded";
const PEEK_OUT_MS = 180;   // 마우스가 잠깐 벗어난 것으로는 닫지 않는다

function Chevrons({ dir }: { dir: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dir === "left" ? <><path d="m11 17-5-5 5-5" /><path d="m18 17-5-5 5-5" /></> : <><path d="m13 17 5-5-5-5" /><path d="m6 17 5-5-5-5" /></>}
    </svg>
  );
}

export default function HrShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/hr";

  const [folded, setFolded] = useState(false);
  const [peek, setPeek] = useState(false);     // 접힌 채로 잠깐 나와 있는 중
  const [anim, setAnim] = useState(false);     // 처음 그릴 때는 움직임 없이 제자리에(접어 둔 메뉴가 열렸다 닫히는 것처럼 보이지 않게)
  const outTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    try { if (window.localStorage.getItem(FOLD_KEY) === "1") setFolded(true); } catch { /* 읽지 못하면 펴 둔다 */ }
    const id = window.setTimeout(() => setAnim(true), 60);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => () => { if (outTimer.current) clearTimeout(outTimer.current); }, []);
  const fold = (on: boolean) => {
    setFolded(on); setPeek(false);
    try { window.localStorage.setItem(FOLD_KEY, on ? "1" : "0"); } catch { /* 적지 못해도 이번 화면에서는 접힌다 */ }
  };
  const peekIn = () => { if (outTimer.current) clearTimeout(outTimer.current); if (folded) setPeek(true); };
  const peekOut = () => { if (outTimer.current) clearTimeout(outTimer.current); outTimer.current = setTimeout(() => setPeek(false), PEEK_OUT_MS); };

  // 탭 제목 — 화면 이동 뒤 Next 가 루트 제목(업무도우미 이름)을 늦게 다시 넣는 경우가 있어, 바뀔 때마다 되돌린다
  //  (같으면 아무것도 하지 않아 무한 반복이 없다). 로그인 화면에서도 돈다.
  useEffect(() => {
    const apply = () => { if (document.title !== TITLE) document.title = TITLE; };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => mo.disconnect();
  }, [pathname]);

  // 로그인한 이름(로그아웃 옆에 보인다) — 쿠키는 화면에서 읽을 수 없어 서버에 한 번 묻는다. 못 받아도 화면은 그대로 돈다.
  const onLogin = pathname === "/hr/login";
  const [who, setWho] = useState("");
  useEffect(() => {
    if (onLogin) return;
    let alive = true;
    fetch("/api/hr/auth").then((r) => (r.ok ? r.json() : null)).then((j) => { if (alive && j && typeof j.name === "string") setWho(j.name); }).catch(() => {});
    return () => { alive = false; };
  }, [onLogin]);

  if (onLogin) return <>{children}</>;

  async function logout() {
    await fetch("/api/hr/auth", { method: "DELETE" }).catch(() => {});
    window.location.href = "/hr/login";
  }

  return (
    <FeedbackProvider>
      <div className={`hr-shell${folded ? " is-folded" : ""}${anim ? " is-anim" : ""}`}>
        {folded && (
          <>
            <div className="hr-sb-edge hr-noprint" onMouseEnter={peekIn} onMouseLeave={peekOut} />
            <button type="button" className="hr-sb-open hr-noprint" aria-label="메뉴 펴기" onMouseEnter={peekIn} onMouseLeave={peekOut} onClick={() => fold(false)}><Chevrons dir="right" /></button>
          </>
        )}
        <aside className={`hr-sb${folded && peek ? " is-peek" : ""}`} onMouseEnter={peekIn} onMouseLeave={folded ? peekOut : undefined}>
          <div className="hr-sb-head">
            <Link href="/hr" className="hr-brand">파도소리 HR</Link>
            <button type="button" className="hr-sb-fold" aria-label={folded ? "메뉴 펴기" : "메뉴 접기"} aria-pressed={folded} onClick={() => fold(!folded)}><Chevrons dir={folded ? "right" : "left"} /></button>
          </div>
          <nav className="hr-nav">
            {NAV.map((g, gi) => (
              <div key={g.group || "home"} className="hr-nav-group">
                {g.group && <p className="hr-nav-label">{g.group}</p>}
                {g.items.map((m) => (
                  <Link key={m.href} href={m.href} prefetch={false} className={`hr-nav-item ${m.match(pathname) ? "is-active" : ""}`} aria-current={m.match(pathname) ? "page" : undefined}>
                    <Icon name={m.icon} size={16} />
                    {m.label}
                  </Link>
                ))}
                {gi === NAV.length - 1 && <HrUpdates />}
              </div>
            ))}
          </nav>
          <div className="hr-sb-foot">
            {who && <span className="hr-sb-who" title={who}>{who}</span>}
            <button type="button" onClick={logout}>로그아웃</button>
          </div>
        </aside>
        <main className="hr-main">{children}</main>
      </div>
    </FeedbackProvider>
  );
}
