"use client";

// 파도소리(제조사) 전용 셸 — 씨몬스터 셸(AppShell)은 /factory 하위에서 빠지고(AppShell 참조)
// 이 셸이 별도 사이트처럼 파도소리 브랜드(파랑·흰 배경)로 감싼다(layout.tsx 가 감싸 부른다 — 제목·아이콘은 거기서).
// 로그인 화면(/factory/login)은 셸 없이 렌더한다.

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon from "@/app/components/Icon";
import { HOTKEYS, useFacHotkeys, useKbd } from "./hotkeys";
import "./factory.css";

// 상품마스터는 파도소리 계정에게도 보인다(2026-10-20 대표 지시 — 전엔 관리자 전용).
//  /factory 구역 자체는 미들웨어가 파도소리 계정·관리자만 들인다.
const NAV = [
  { href: "/factory/trade", label: "입고 및 출고", icon: "pen" as const },   // 2026-11-27 대표 지시 — 업무도우미 '입고 및 출고'와 같은 틀, 메뉴 맨 위(같은 날 지시)
  { href: "/factory", label: "재고", icon: "box" as const, exact: true },
  { href: "/factory/history", label: "히스토리", icon: "receipt" as const },
  { href: "/factory/outdocs", label: "출고증", icon: "note" as const },   // 2026-12-09 대표 지시 — 출고증 검색(목록). 인쇄 화면은 /factory/outdoc
  { href: "/factory/products", label: "상품마스터", icon: "fish" as const },
  { href: "/factory/partners", label: "거래처", icon: "handshake" as const },
];
// 계정(직원 계정 만들기)은 관리자에게만 — 서버(/api/factory/accounts)가 관리자 여부를 답한다
//  예상(출고·생산 예상, 2026-11-20)도 관리자에게만 — 서버(/api/factory/forecast)도 관리자만 답한다
const ADMIN_NAV = [
  { href: "/factory/forecast", label: "예상", icon: "trend" as const, exact: false },
  { href: "/factory/accounts", label: "계정", icon: "user" as const, exact: false },
];

export default function FactoryShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/factory";
  const [admin, setAdmin] = useState(false);
  const [who, setWho] = useState("");   // 로그인한 사람 이름 — 로그아웃 옆에 보인다(2026-12-09 대표 지시)
  // 단축키(2026-12-17 대표 지시) — 이 창 전체가 여기서 한 번 듣는다. 설명 창은 키보드를 쓰는 화면에서만 보인다
  const [keysOpen, setKeysOpen] = useState(false);
  const [keysLeft, setKeysLeft] = useState(0);   // 설명 창은 메뉴 오른쪽 바깥에 뜬다(메뉴가 스크롤 상자라 안에 두면 잘린다)
  const kbd = useKbd();
  useFacHotkeys();
  useEffect(() => {
    if (!keysOpen) return;
    const close = (e: Event) => { if (!(e.target instanceof Element) || !e.target.closest(".fac-keys")) setKeysOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setKeysOpen(false); };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [keysOpen]);

  useEffect(() => { document.title = "파도소리 재고관리"; }, []);
  useEffect(() => {
    if (pathname === "/factory/login") return;
    fetch("/api/factory/me", { cache: "no-store" })
      .then((r) => r.json()).then((j) => { setAdmin(!!j.admin); setWho(j.name || ""); })
      .catch(() => { setAdmin(false); });
  }, [pathname]);

  if (pathname === "/factory/login") return <>{children}</>;

  async function logout() {
    await fetch("/api/b2b/auth", { method: "DELETE" });
    window.location.href = "/factory/login";
  }

  return (
    <div className="fac-theme fac-shell">
      <aside className="fac-sb">
        <Link href="/factory" className="fac-brand">
          파도소리
          <small>재고관리</small>
        </Link>
        <nav style={{ display: "flex", flexDirection: "inherit", gap: "inherit" } as React.CSSProperties}>
          {[...NAV, ...(admin ? ADMIN_NAV : [])].map((m) => {
            const active = m.exact ? pathname === m.href : pathname.startsWith(m.href);
            return (
              <Link key={m.href} href={m.href} className={`fac-nav-item ${active ? "is-active" : ""}`}>
                <Icon name={m.icon} />
                {m.label}
              </Link>
            );
          })}
        </nav>
        {kbd && (
          <div className="fac-keys">
            <button type="button" className="fac-keys-btn" aria-expanded={keysOpen} onClick={(e) => { setKeysLeft((e.currentTarget.closest(".fac-sb")?.getBoundingClientRect().right ?? 208) + 8); setKeysOpen((v) => !v); }}>단축키</button>
            {keysOpen && (
              <dl className="fac-keys-pop" style={{ left: keysLeft }}>
                {HOTKEYS.map((h) => (
                  <div key={h.label}>
                    <dt>{h.label}</dt>
                    <dd>{h.keys.map((combo) => <span key={combo.join("+")}>{combo.map((x) => <kbd key={x}>{x}</kbd>)}</span>)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        )}
        {/* 씨몬스터 도구로 링크는 뺐다(2026-10-20 대표 지시). 이름은 2026-12-09 다시 — 누구로 들어와 있는지 로그아웃 옆에 보인다. */}
        <div className="fac-sb-foot">
          {who && <span className="fac-sb-user">{who}</span>}
          <button type="button" onClick={logout}>로그아웃</button>
        </div>
      </aside>
      <main className="fac-main">{children}</main>
    </div>
  );
}
