"use client";

// 급여·연차 창 전용 셸 — 업무도우미 셸(AppShell)은 /hr 아래에서 빠지고(AppShell 참조) 이 셸이 감싼다.
// 로그인부터 따로다: 쿠키 hr_auth, 로그인 화면 /hr/login. 업무도우미로 가는 링크·이름·로고를 두지 않는다.

import { useEffect, useState } from "react";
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

export default function HrShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/hr";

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
      <div className="hr-shell">
        <aside className="hr-sb">
          <Link href="/hr" className="hr-brand">파도소리 HR</Link>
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
