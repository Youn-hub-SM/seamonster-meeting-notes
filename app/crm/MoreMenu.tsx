"use client";

// 머리줄의 [더보기] 묶음(2026-12-03) — 가끔 쓰는 버튼을 한 칸에 접어 둔다. 머리줄에는 가장 자주 쓰는 버튼만 남긴다.
//  바깥을 누르거나 Esc 를 누르거나 항목을 고르면 닫힌다. 모양은 crm.css 의 .crm-more-*.
import { useEffect, useRef, useState } from "react";

export type MoreItem = { label: string; onClick?: () => void; href?: string };

export default function MoreMenu({ items }: { items: MoreItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (!items.length) return null;
  return (
    <div className="crm-more" ref={box}>
      <button type="button" className="b2b-btn-secondary" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>더보기</button>
      {open && (
        <div className="crm-more-list" role="menu">
          {items.map((it) => it.href ? (
            <a key={it.label} role="menuitem" className="crm-more-item" href={it.href} onClick={() => setOpen(false)}>{it.label}</a>
          ) : (
            <button key={it.label} type="button" role="menuitem" className="crm-more-item" onClick={() => { setOpen(false); it.onClick?.(); }}>{it.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
