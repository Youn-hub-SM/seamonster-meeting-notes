"use client";

// 업데이트 노트 창(2026-12-18, 급여 창의 [업데이트]와 같은 모양) — 메뉴의 '업데이트 노트'를 누르면 오른쪽 위에 뜬다.
//  열고 닫는 상태는 AppShell 이 쥔다(메뉴 줄과 홈의 '새 업데이트 N건'이 같은 창을 연다). 내용은 ChangelogFeed.
//  Esc 나 창 밖을 누르면 닫힌다. 여는 버튼(data-updates-opener)을 누른 것은 밖으로 치지 않는다 — 그 버튼이 스스로 닫는다.
//  모양은 globals.css .sm-upd*.

import { useEffect, useRef } from "react";
import ChangelogFeed from "./ChangelogFeed";

export default function UpdatesPanel({ open, seenAt, onClose }: { open: boolean; seenAt: number | null; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t || panelRef.current?.contains(t) || t.closest?.("[data-updates-opener]")) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div ref={panelRef} className="sm-upd no-print" role="dialog" aria-label="업데이트 노트">
      <div className="sm-upd-head">
        <strong>업데이트 노트</strong>
        <button type="button" className="sm-upd-close" aria-label="닫기" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
        </button>
      </div>
      <div className="sm-upd-body">
        <ChangelogFeed compact seenAt={seenAt} />
      </div>
    </div>
  );
}
