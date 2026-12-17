"use client";

// 급여·연차 창의 [업데이트] — 왼쪽 메뉴의 버튼과, 누르면 오른쪽 위에 뜨는 창.
//  내용은 updates-data.ts 에만 있다. '안 읽음'은 이 브라우저에만 적는다(localStorage) — DB·서버를 쓰지 않는다.

import { useEffect, useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { HR_UPDATES } from "./updates-data";

const SEEN_KEY = "hr_updates_seen";

function readSeen(): Set<string> {
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function dateText(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  return `${y}년 ${m}월 ${day}일`;
}

export default function HrUpdates() {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<Set<string> | null>(null);   // null = 아직 읽지 못함(서버 그림과 같게 0으로 둔다)
  const [fresh, setFresh] = useState<Set<string>>(new Set());   // 이번에 창을 열었을 때 처음 본 글 — 창 안에서 '새 글'로 표시
  const panelRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { setSeen(readSeen()); }, []);

  const unread = seen ? HR_UPDATES.filter((u) => !seen.has(u.id)).length : 0;

  function show() {
    const before = seen ?? readSeen();
    setFresh(new Set(HR_UPDATES.filter((u) => !before.has(u.id)).map((u) => u.id)));
    const all = new Set(HR_UPDATES.map((u) => u.id));
    setSeen(all);
    try { window.localStorage.setItem(SEEN_KEY, JSON.stringify([...all])); } catch { /* 저장을 못 해도 창은 열린다 */ }
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`hr-nav-item hr-upd-btn ${open ? "is-active" : ""} ${unread > 0 ? "has-new" : ""}`}
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <Icon name="megaphone" size={16} />
        업데이트
        {unread > 0 && <span className="hr-upd-dot" role="img" aria-label={`새 글 ${unread}건`} />}
      </button>
      {open && (
        <div ref={panelRef} className="hr-upd" role="dialog" aria-label="업데이트">
          <div className="hr-upd-head">
            <strong>업데이트</strong>
            <button type="button" className="hr-upd-close" aria-label="닫기" onClick={() => setOpen(false)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
            </button>
          </div>
          <div className="hr-upd-body">
            {HR_UPDATES.map((u) => (
              <article key={u.id} className="hr-upd-entry">
                <p className="hr-upd-date">
                  {dateText(u.date)}
                  {fresh.has(u.id) && <span className="hr-upd-new">새 글</span>}
                </p>
                <h3>{u.title}</h3>
                {u.clip && <img className="hr-upd-clip" src={u.clip.src} width={u.clip.width} height={u.clip.height} alt={u.clipAlt || ""} loading="lazy" />}
                <ul>
                  {u.items.map((t, i) => <li key={i}>{t}</li>)}
                </ul>
              </article>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
