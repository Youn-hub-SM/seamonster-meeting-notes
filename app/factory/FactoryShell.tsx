"use client";

// 파도소리(제조사) 전용 셸 — 씨몬스터 셸(AppShell)은 /factory 하위에서 빠지고(AppShell 참조)
// 이 셸이 별도 사이트처럼 감싼다(layout.tsx 가 감싸 부른다 — 제목·아이콘은 거기서). 모양은 급여·연차 창과 같다(2026-12-18).
// 로그인 화면(/factory/login)은 셸 없이 렌더한다.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon, { type IconName } from "@/app/components/Icon";
import { HOTKEYS, useFacHotkeys, useKbd } from "./hotkeys";
import "./factory.css";

// 메뉴는 하는 일의 묶음으로 나눈다(2026-12-18 대표: 급여·연차 창과 매우 동일하게 — 같은 사이트처럼).
//  묶음 이름이 없는 첫 묶음은 날마다 쓰는 화면(입고 및 출고·재고). 모양은 급여 창의 옆 메뉴와 같은 값(factory.css 머리말).
// 상품마스터는 파도소리 계정에게도 보인다(2026-10-20 대표 지시 — 전엔 관리자 전용).
//  /factory 구역 자체는 미들웨어가 파도소리 계정·관리자만 들인다.
type NavItem = { href: string; label: string; icon: IconName; exact?: boolean };
const NAV: { group: string; admin?: boolean; items: NavItem[] }[] = [
  { group: "", items: [
    { href: "/factory/trade", label: "입고 및 출고", icon: "pen" },   // 2026-11-27 대표 지시 — 업무도우미 '입고 및 출고'와 같은 틀, 메뉴 맨 위(같은 날 지시)
    { href: "/factory", label: "재고", icon: "box", exact: true },
  ] },
  { group: "기록", items: [
    { href: "/factory/history", label: "히스토리", icon: "receipt" },
    { href: "/factory/outdocs", label: "출고증", icon: "note" },   // 2026-12-09 대표 지시 — 출고증 검색(목록). 인쇄 화면은 /factory/outdoc
  ] },
  { group: "기준", items: [
    { href: "/factory/products", label: "상품마스터", icon: "fish" },
    { href: "/factory/partners", label: "거래처", icon: "handshake" },
  ] },
  // 계정(직원 계정 만들기)은 관리자에게만 — 서버(/api/factory/accounts)가 관리자 여부를 답한다
  //  예상(출고·생산 예상, 2026-11-20)도 관리자에게만 — 서버(/api/factory/forecast)도 관리자만 답한다
  { group: "관리자", admin: true, items: [
    { href: "/factory/forecast", label: "예상", icon: "trend" },
    { href: "/factory/accounts", label: "계정", icon: "user" },
  ] },
];

// 옆 메뉴 접기 — 급여·연차 창과 같은 동작(2026-12-18). 접으면 메뉴가 왼쪽 밖으로 들어가고 본문이 화면을 다 쓴다.
//  왼쪽 끝이나 왼쪽 위 단추에 마우스를 올리면 메뉴가 본문 위로 떠서 나오고, 벗어나면 다시 들어간다.
//  접었는지는 이 브라우저에만 적는다(localStorage). 좁은 화면(메뉴가 위 한 줄)에서는 접지 않는다(factory.css).
const FOLD_KEY = "fac_sb_folded";
const PEEK_OUT_MS = 180;   // 마우스가 잠깐 벗어난 것으로는 닫지 않는다

function Chevrons({ dir }: { dir: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dir === "left" ? <><path d="m11 17-5-5 5-5" /><path d="m18 17-5-5 5-5" /></> : <><path d="m13 17 5-5-5-5" /><path d="m6 17 5-5-5-5" /></>}
    </svg>
  );
}

export default function FactoryShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/factory";
  const [folded, setFolded] = useState(false);
  const [peek, setPeek] = useState(false);     // 접힌 채로 잠깐 나와 있는 중
  const [anim, setAnim] = useState(false);     // 처음 그릴 때는 움직임 없이 제자리에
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
    <div className={`fac-shell${folded ? " is-folded" : ""}${anim ? " is-anim" : ""}`}>
      {folded && (
        <>
          <div className="fac-sb-edge" onMouseEnter={peekIn} onMouseLeave={peekOut} />
          <button type="button" className="fac-sb-open" aria-label="메뉴 펴기" onMouseEnter={peekIn} onMouseLeave={peekOut} onClick={() => fold(false)}><Chevrons dir="right" /></button>
        </>
      )}
      <aside className={`fac-sb${folded && peek ? " is-peek" : ""}`} onMouseEnter={peekIn} onMouseLeave={folded ? peekOut : undefined}>
        <div className="fac-sb-head">
          <Link href="/factory" className="fac-brand">파도소리 재고관리</Link>
          <button type="button" className="fac-sb-fold" aria-label={folded ? "메뉴 펴기" : "메뉴 접기"} aria-pressed={folded} onClick={() => fold(!folded)}><Chevrons dir={folded ? "right" : "left"} /></button>
        </div>
        <nav className="fac-nav">
          {NAV.filter((g) => !g.admin || admin).map((g) => (
            <div key={g.group || "daily"} className="fac-nav-group">
              {g.group && <p className="fac-nav-label">{g.group}</p>}
              {g.items.map((m) => {
                const active = m.exact ? pathname === m.href : pathname.startsWith(m.href);
                return (
                  <Link key={m.href} href={m.href} className={`fac-nav-item ${active ? "is-active" : ""}`} aria-current={active ? "page" : undefined}>
                    <Icon name={m.icon} size={16} />
                    {m.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        {kbd && (
          <div className="fac-keys">
            <button type="button" className="fac-keys-btn" aria-expanded={keysOpen} onClick={(e) => { setKeysLeft((e.currentTarget.closest(".fac-sb")?.getBoundingClientRect().right ?? 216) + 8); setKeysOpen((v) => !v); }}>단축키</button>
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
