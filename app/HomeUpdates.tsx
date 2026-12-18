"use client";

// 홈 '새 업데이트 N건'(2026-10-14 D2) — 사이드바 배지와 같은 계산(app/lib/updates-seen.ts). 0건이면 아무것도 안 그린다.
//  누르면 메뉴의 '업데이트 노트'와 같은 창이 뜬다(2026-12-18 — 화면 이동 없음, app/components/UpdatesPanel.tsx).
//  창을 열면(여기서든 메뉴에서든) 본 것이 되어 이 줄도 사라진다 — '본 시각'이 바뀌는 신호를 듣고 다시 센다.

import { useEffect, useState } from "react";
import { countNewUpdates, openUpdatesPanel, readUpdatesSeenAt, UPDATES_SEEN_EVENT } from "./lib/updates-seen";

export default function HomeUpdates() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const sync = () => setN(countNewUpdates(readUpdatesSeenAt()));
    sync();
    window.addEventListener(UPDATES_SEEN_EVENT, sync);
    return () => window.removeEventListener(UPDATES_SEEN_EVENT, sync);
  }, []);
  if (n <= 0) return null;
  return <button type="button" className="b2b-link-btn home-updates-link" data-updates-opener onClick={openUpdatesPanel}>새 업데이트 {n}건</button>;
}
