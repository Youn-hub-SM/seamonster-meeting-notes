"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link"; // 사이드바 링크는 prefetch={false} — 보이는 메뉴 71개가 페이지마다 미리 요청되면 Vercel 호출이 그만큼 늘어난다(2026-10-28, docs/vercel-invocation-plan.md)
import { useRouter, usePathname } from "next/navigation";
import { NAV, sortByNavOrder, navLabelParts, navHrefActive, type NavTool, type NavMenuItem } from "./nav";
import Icon, { type IconName } from "./components/Icon";
import { countNewUpdates, markUpdatesSeen, readUpdatesSeenAt } from "./lib/updates-seen";

function itemActive(m: NavMenuItem, toolHref: string, pathname: string) {
  if (m.exact || m.href === toolHref) return pathname === m.href; // 인덱스·exact 메뉴는 정확히 일치할 때만
  return pathname === m.href || pathname.startsWith(m.href + "/");
}
// 툴 활성 판정. 메뉴가 있으면 '하위 메뉴에 해당할 때만' 활성 — /production/sku 같이 URL
//  접두어만 겹치는 독립 툴 때문에 부모(재고/생산 관리)까지 주황색으로 켜지던 버그 방지.
function toolActive(t: NavTool, pathname: string) {
  if (t.href === "/") return pathname === "/";
  const menu = t.menu || [];
  if (menu.length) return menu.some((m) => itemActive(m, t.href, pathname));
  if (t.exact) return pathname === t.href;
  return pathname === t.href || pathname.startsWith(t.href + "/");
}

const PEEK_OUT_MS = 180;   // 마우스가 잠깐 벗어난 것으로는 닫지 않는다

// 접기·펴기 단추의 겹화살표
function Chevrons({ dir }: { dir: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dir === "left" ? <><path d="m11 17-5-5 5-5" /><path d="m18 17-5-5 5-5" /></> : <><path d="m13 17 5-5-5-5" /><path d="m6 17 5-5-5-5" /></>}
    </svg>
  );
}

export default function AppSidebar({ open, collapsed, onToggleCollapse, onNavigate, onOpenSearch, updatesOpen, onToggleUpdates }: { open: boolean; collapsed?: boolean; onToggleCollapse?: () => void; onNavigate?: () => void; onOpenSearch?: () => void; updatesOpen?: boolean; onToggleUpdates?: () => void }) {
  const pathname = usePathname() || "/";
  // 전역 검색 버튼의 단축키 표기 — 맥은 Cmd. (렌더 뒤에 판정해 서버/클라이언트 첫 화면이 어긋나지 않게)
  const [macKeys, setMacKeys] = useState(false);
  useEffect(() => { setMacKeys(/Mac|iPhone|iPad/.test(navigator.userAgent)); }, []);
  const router = useRouter();
  const [userName, setUserName] = useState<string | null>(null);
  const [role, setRole] = useState<string>("internal");
  // 메뉴 접기(2026-12-18 대표: 급여 창과 같은 방식). 접으면 메뉴가 왼쪽 밖으로 들어가고 본문이 화면을 다 쓴다.
  //  화면 왼쪽 끝이나 왼쪽 위 단추에 마우스를 올리면 메뉴가 본문 위로 떠서 나오고(peek), 벗어나면 다시 들어간다. 모양은 globals.css.
  const [peek, setPeek] = useState(false);
  const outTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (outTimer.current) clearTimeout(outTimer.current); }, []);
  useEffect(() => { setPeek(false); }, [collapsed]);   // 접거나 펴는 순간에는 떠 있지 않다
  const peekIn = () => { if (outTimer.current) clearTimeout(outTimer.current); if (collapsed) setPeek(true); };
  const peekOut = () => { if (outTimer.current) clearTimeout(outTimer.current); outTimer.current = setTimeout(() => setPeek(false), PEEK_OUT_MS); };
  const [favorites, setFavorites] = useState<{ href: string; label: string }[]>([]);
  const [editFav, setEditFav] = useState(false);
  // 새 업데이트 수(D2) — 이 브라우저(localStorage) 기준. 경로가 바뀌거나 업데이트 노트 창을 여닫을 때마다 갱신. ('최근' 섹션은 2026-10-14 대표 결정으로 삭제)
  //  창을 열면 AppShell 이 '본 시각'을 지금으로 바꾼다 → 여기서 다시 세면 0. /updates 화면(주소로 직접 연 경우)도 같은 일을 한다.
  const [newUpdates, setNewUpdates] = useState(0);
  useEffect(() => {
    if (pathname === "/updates") markUpdatesSeen(); // 업데이트 노트에 들어오면 '본 시각' 갱신 → 배지 0
    setNewUpdates(countNewUpdates(readUpdatesSeenAt()));
  }, [pathname, updatesOpen]);
  // '베타 테스트 중' 접이식 분류는 2026-10-14 C6 으로 해체 — 베타 항목은 각 분류 안에 BETA 배지(nav.ts beta)로 표시.
  // 즐겨찾기 아코디언 — 기본 펼침, 상태는 사이드바 접기(sb_collapsed)와 같은 방식으로 기억
  const [favOpen, setFavOpen] = useState(true);
  useEffect(() => { try { setFavOpen(localStorage.getItem("sb_fav_open") !== "0"); } catch {} }, []);
  function toggleFavOpen() {
    setFavOpen((v) => {
      const next = !v;
      try { localStorage.setItem("sb_fav_open", next ? "1" : "0"); } catch {}
      return next;
    });
  }
  // 아코디언: 여러 개를 동시에 펼칠 수 있음(단일 열림 아님). 활성 툴은 자동으로 펼치되, 열어둔 다른 건 닫지 않음.
  const activeMenuHref = useMemo(() => {
    for (const cat of NAV) for (const t of cat.tools) if (t.menu?.length && toolActive(t, pathname)) return t.href;
    return null;
  }, [pathname]);
  const [openSet, setOpenSet] = useState<Set<string>>(new Set());
  const skipAutoOpen = useRef(false); // 즐겨찾기로 이동 시 활성 아코디언 자동펼침 억제
  const isToolOpen = (href: string) => openSet.has(href);
  // 클릭: 열려 있으면 닫고, 아니면 펼침(나머지는 그대로 유지). 하위 메뉴가 있는 줄을 누르면 이것만 한다 — 화면 이동 없음(2026-12-07 대표).
  const toggleTool = (href: string) => setOpenSet((s) => { const n = new Set(s); if (n.has(href)) n.delete(href); else n.add(href); return n; });
  // 현재 경로의 활성 툴은 자동으로 펼쳐 둠(다른 아코디언은 접지 않음). 단, 즐겨찾기로 이동했으면 억제.
  useEffect(() => {
    if (skipAutoOpen.current) { skipAutoOpen.current = false; return; }
    if (activeMenuHref) setOpenSet((s) => (s.has(activeMenuHref) ? s : new Set(s).add(activeMenuHref)));
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // 로그인 사용자(있으면) — 설정 메뉴 노출 + 푸터 표시용. /api/b2b/auth 는 미들웨어 예외라 어디서나 호출 가능.
  useEffect(() => {
    fetch("/api/b2b/auth", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => { setUserName(j?.ok ? j.name || null : null); setRole(j?.ok ? j.role || "internal" : "internal"); })
      .catch(() => {});
  }, [pathname]);

  const isAdmin = userName === "현석" || userName === "관리자";
  // 파도소리 계정은 /factory 만 접근 가능(미들웨어가 차단) — 사이드바도 그 툴만 남긴다.
  //  숨김은 보안이 아니라 표시 문제다. 되돌아오는 죽은 링크를 안 보여주기 위한 것.
  const isFactoryUser = role === "factory";

  // 즐겨찾기 항목 아이콘: href → 해당 툴(또는 상위 툴)의 실제 아이콘. (기존 대체)
  const iconForHref = useMemo(() => {
    const m = new Map<string, IconName>();
    for (const cat of NAV) for (const t of cat.tools) {
      m.set(t.href, t.icon);
      for (const sub of t.menu || []) if (!m.has(sub.href)) m.set(sub.href, t.icon);
    }
    return (href: string): IconName => m.get(href) || "home";
  }, []);

  // 즐겨찾기(아이디별) 로드 — 로그인 사용자 기준
  useEffect(() => {
    if (!userName) { setFavorites([]); setEditFav(false); return; }
    fetch("/api/b2b/favorites", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (j?.ok) setFavorites(j.favorites || []); }).catch(() => {});
  }, [userName]);

  // 표시 순서 = 실제 메뉴 순서(대분류 → 툴 → 하위 메뉴). 담은 순서는 저장만 하고 화면에선 항상 이 순서.
  const sortedFavorites = useMemo(() => sortByNavOrder(favorites), [favorites]);

  const isFav = (href: string) => favorites.some((f) => f.href === href);
  async function toggleFav(href: string, label: string) {
    const on = !isFav(href);
    setFavorites((prev) => (on ? [...prev, { href, label }] : prev.filter((f) => f.href !== href))); // 낙관적
    try {
      const j = await (await fetch("/api/b2b/favorites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ href, label, on }) })).json();
      if (j?.ok) setFavorites(j.favorites || []);
    } catch { /* 실패 시 다음 로드에서 정정 */ }
  }
  // 대상 크기 24px 이상(WCAG 2.5.8) — 모양은 .app-sb-favstar(globals.css)
  const FavToggle = ({ href, label }: { href: string; label: string }) => (
    <button type="button" className={`app-sb-favstar ${isFav(href) ? "is-on" : ""}`} aria-label={isFav(href) ? "즐겨찾기 해제" : "즐겨찾기 추가"} title={isFav(href) ? "즐겨찾기 해제" : "즐겨찾기 추가"}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleFav(href, label); }}>
      {isFav(href) ? "✕" : "＋"}
    </button>
  );
  const Beta = () => <span className="app-sb-beta">BETA</span>;

  async function handleLogout() {
    await fetch("/api/b2b/auth", { method: "DELETE" });
    router.push("/b2b/login");
    router.refresh();
  }

  function renderTool(t: NavTool) {
    // 업데이트 노트 줄은 화면으로 가지 않고 오른쪽 위 창을 여닫는다(2026-12-18, 급여 창의 [업데이트]와 같게) — 창이 열려 있는 동안 이 줄이 켜진다
    const opensUpdates = t.href === "/updates" && !!onToggleUpdates;
    const active = toolActive(t, pathname) || (opensUpdates && !!updatesOpen);
    const menu = (t.menu || []).filter((m) => !m.adminOnly || isAdmin);
    const hasMenu = menu.length > 0;
    const expanded = hasMenu && isToolOpen(t.href);
    return (
      <div key={t.href}>
        <div className={`app-sb-tool-row ${active ? "is-active" : ""}`}>
          {hasMenu ? (
            // 하위 메뉴가 있는 줄은 줄 전체가 펼침 버튼이다(2026-12-07 대표: "메인을 눌렀을 때 바로 제일 첫 화면이 아닌, 그냥 넓혀졌으면 좋겠어. 그 다음 클릭해서 원하는 하위 업무로").
            //  눌러도 화면은 바뀌지 않고 하위 메뉴만 펼쳐진다(다시 누르면 접힌다) — 이동은 하위 메뉴에서만. 화살표는 이 버튼 안의 표시다(따로 누르는 버튼이 아님).
            //  2026-08-28 의 '이름 = 대표 화면 이동'은 이 결정으로 없앴다. 모바일 서랍도 닫지 않는다(onNavigate 를 부르지 않는다 — 하위 메뉴를 골라야 하므로).
            <button type="button" className="app-sb-tool" aria-expanded={expanded} onClick={() => toggleTool(t.href)}>
              <span className="app-sb-emoji"><Icon name={t.icon} /></span>
              <span className="app-sb-tool-label">{t.label}</span>
              {t.beta && <Beta />}
              <span className={`app-sb-chev ${expanded ? "is-open" : ""}`} aria-hidden="true">
                <svg viewBox="0 0 16 16" width="11" height="11">
                  <path d="M5.5 3.5L10 8l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
          ) : /^https?:\/\//.test(t.href) ? (
            // 외부 링크(가이드 등)는 새 탭으로
            <a href={t.href} target="_blank" rel="noreferrer" className="app-sb-tool" onClick={onNavigate}>
              <span className="app-sb-emoji"><Icon name={t.icon} /></span>
              <span className="app-sb-tool-label">{t.label}</span>
              {t.beta && <Beta />}
              <span className="app-sb-ext" aria-hidden="true">↗</span>
            </a>
          ) : opensUpdates ? (
            // data-updates-opener = 창 밖을 눌러 닫는 처리에서 빼는 표시(이 버튼이 스스로 여닫는다 — UpdatesPanel)
            <button type="button" className="app-sb-tool" data-updates-opener aria-expanded={!!updatesOpen} onClick={onToggleUpdates}>
              <span className="app-sb-emoji"><Icon name={t.icon} /></span>
              <span className="app-sb-tool-label">{t.label}</span>
              {/* 새 업데이트 수(D2) — 0이면 없음. 창을 열면 사라진다 */}
              {newUpdates > 0 && <span className="app-sb-count" title={`새 업데이트 ${newUpdates}건`}>{newUpdates}</span>}
            </button>
          ) : (
            <Link prefetch={false} href={t.href} className="app-sb-tool" onClick={onNavigate}>
              <span className="app-sb-emoji"><Icon name={t.icon} /></span>
              <span className="app-sb-tool-label">{t.label}</span>
              {t.beta && <Beta />}
            </Link>
          )}
          {editFav && !hasMenu && <FavToggle href={t.href} label={t.label} />}
        </div>
        {expanded && (
          <div className="app-sb-menu">
            {menu.map((m) => editFav ? (
              <div key={m.href} className="app-sb-menu-row">
                <Link prefetch={false} href={m.href} className={`app-sb-menu-item ${itemActive(m, t.href, pathname) ? "is-active" : ""}`} onClick={onNavigate}>{m.label}{m.beta && <Beta />}</Link>
                <FavToggle href={m.href} label={`${m.label} (${t.label})`} />
              </div>
            ) : (
              <Link prefetch={false}
                key={m.href}
                href={m.href}
                className={`app-sb-menu-item ${itemActive(m, t.href, pathname) ? "is-active" : ""}`}
                onClick={onNavigate}
              >
                {m.label}{m.beta && <Beta />}
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
    {collapsed && onToggleCollapse && (
      // 접어 둔 동안 화면에 남는 것 둘 — 왼쪽 끝의 보이지 않는 띠(마우스를 올리면 메뉴가 나온다)와 왼쪽 위 [메뉴 펴기] 단추
      <>
        <div className="app-sb-edge no-print" onMouseEnter={peekIn} onMouseLeave={peekOut} />
        <button type="button" className="app-sb-open no-print" aria-label="메뉴 펴기" onMouseEnter={peekIn} onMouseLeave={peekOut} onClick={onToggleCollapse}><Chevrons dir="right" /></button>
      </>
    )}
    <aside
      className={`app-sidebar ${open ? "is-open" : ""} ${collapsed && peek ? "is-peek" : ""}`}
      onMouseEnter={peekIn}
      onMouseLeave={collapsed ? peekOut : undefined}
    >
      <div className="app-sb-head">
        {/* 이제 홈으로 가는 유일한 입구 — 파도소리 계정에게 '/' 는 막힌 경로라 자기 홈으로 보낸다 */}
        <Link prefetch={false} href={isFactoryUser ? "/factory" : "/"} className="app-sb-brand" onClick={onNavigate}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="씨몬스터" style={{ height: 22, width: "auto", display: "block" }} />
        </Link>
        {onToggleCollapse && (
          // 접기·펴기 — 겹화살표 단추. 접으면 메뉴 전체가 왼쪽 밖으로 들어간다(옛 40px 띠는 2026-12-18 없앴다)
          <button type="button" className="app-sb-collapse" aria-label={collapsed ? "메뉴 펴기" : "메뉴 접기"} aria-pressed={!!collapsed} onClick={onToggleCollapse}>
            <Chevrons dir={collapsed ? "right" : "left"} />
          </button>
        )}
      </div>

      <nav className="app-sb-nav">
        {/* 전역 검색 진입(2026-10-14 C5) — 로고 아래·즐겨찾기 위 한 줄.
            파도소리 계정은 검색 대상(메뉴·발주·거래처)이 전부 막힌 경로라 감춘다. */}
        {userName && !isFactoryUser && onOpenSearch && (
          <button type="button" className="sm-search-open" onClick={onOpenSearch} aria-label="전역 검색 열기" aria-keyshortcuts={macKeys ? "Meta+K" : "Control+K"}>
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
              <circle cx="6.8" cy="6.8" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M10.3 10.3L14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            <span className="sm-search-open-label">검색</span>
            <span className="sm-search-open-kbd" aria-hidden="true">{macKeys ? "Cmd K" : "Ctrl K"}</span>
          </button>
        )}
        {/* 홈 버튼은 없앴다 — 위 로고가 곧 홈 링크라 같은 곳으로 가는 버튼이 둘이었다.
            즐겨찾기는 파도소리 계정에겐 막힌 경로라 계속 감춘다. */}
        {/* 즐겨찾는 메뉴 (아이디별). 편집 모드에서만 담기(＋)/빼기(✕) 버튼이 나타남 */}
        {userName && !isFactoryUser && (
          <div className="app-sb-group app-sb-fav">
            <div className="app-sb-cat app-sb-cat-row">
              <button type="button" className="app-sb-cat-toggle" onClick={toggleFavOpen} aria-expanded={favOpen}>
                즐겨찾는 메뉴
              </button>
              <button type="button" className={`app-sb-fav-edit ${editFav ? "is-on" : ""}`} onClick={() => { setEditFav((v) => !v); if (!favOpen) toggleFavOpen(); }}>
                {editFav ? "완료" : "편집"}
              </button>
              <button
                type="button"
                className={`app-sb-chev ${favOpen ? "is-open" : ""}`}
                aria-label={favOpen ? "즐겨찾는 메뉴 접기" : "즐겨찾는 메뉴 펼치기"}
                aria-expanded={favOpen}
                onClick={toggleFavOpen}
              >
                <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                  <path d="M5.5 3.5L10 8l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
            {favOpen && sortedFavorites.map((f) => (
              <div key={f.href} className={`app-sb-tool-row ${navHrefActive(f.href, pathname) ? "is-active" : ""}`}>
                <Link prefetch={false} href={f.href} className="app-sb-tool" onClick={() => { skipAutoOpen.current = true; onNavigate?.(); }}>
                  <span className="app-sb-emoji"><Icon name={iconForHref(f.href)} /></span>
                  {(() => { const p = navLabelParts(f.href, f.label); return <span className="app-sb-tool-label">{p.main}{p.sub && <span className="app-sb-tool-sub">{p.sub}</span>}</span>; })()}
                </Link>
                {editFav && <FavToggle href={f.href} label={f.label} />}
              </div>
            ))}
          </div>
        )}

        {/* 카테고리 목록만 스크롤 — 브랜드·홈·즐겨찾기(위)와 로그아웃(아래)은 항상 보임 */}
        <div className="app-sb-scroll">
          {NAV.filter((cat) => !cat.adminOnly || isAdmin).map((cat) => {
            const tools = cat.tools
              .filter((t) => !t.adminOnly || isAdmin)
              .filter((t) => !isFactoryUser || t.href.startsWith("/factory"));
            if (tools.length === 0) return null;
            return (
              <div key={cat.label} className="app-sb-group">
                {cat.label ? (
                  <div className="app-sb-cat">{cat.label}</div>
                ) : null /* 라벨 없는 최상단 그룹(사용 가이드·업데이트 노트)은 제목 없이 툴만 */}
                {tools.map(renderTool)}
              </div>
            );
          })}
        </div>
      </nav>

      {userName && (
        <div className="app-sb-foot">
          <span className="app-sb-username">{userName}</span>
          <button type="button" className="app-sb-logout" onClick={handleLogout}>로그아웃</button>
        </div>
      )}
    </aside>
    </>
  );
}
