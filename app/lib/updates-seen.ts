// 업데이트 노트 '새 항목' 수 — 사이드바 배지와 홈의 '새 업데이트 N건'이 같은 계산을 쓴다(2026-10-14 D2).
//  기준 = 이 브라우저에서 마지막으로 업데이트 노트를 본 시각(localStorage updates_seen_at — 메뉴에서 창을 열거나 /updates 에 들어갈 때 갱신).
//  한 번도 본 적이 없으면 최근 7일. 항목 날짜는 일 단위라, 본 날짜보다 뒤(다음 날부터)인 항목만 새 것으로 센다.
import { CHANGELOG } from "./changelog";

export const UPDATES_SEEN_KEY = "updates_seen_at";

const kstDate = (ms: number) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

export function readUpdatesSeenAt(): number | null {
  try {
    const v = localStorage.getItem(UPDATES_SEEN_KEY);
    const n = v ? Date.parse(v) : NaN;
    return Number.isFinite(n) ? n : null;
  } catch { return null; }
}

// '본 시각'을 지금으로 — 바꾼 뒤 신호를 보내 화면에 떠 있는 숫자(홈의 '새 업데이트 N건')가 다시 세게 한다
export const UPDATES_SEEN_EVENT = "sm:updates-seen";
export function markUpdatesSeen(): void {
  try { localStorage.setItem(UPDATES_SEEN_KEY, new Date().toISOString()); } catch {}
  try { window.dispatchEvent(new Event(UPDATES_SEEN_EVENT)); } catch {}
}

// 그 날짜의 항목이 '새 것'인가 — 배지 수와 목록의 '새 글' 표시가 같은 규칙을 쓴다. seenAt 이 없으면 최근 7일(오늘 포함)
export function isNewUpdate(date: string, seenAt: number | null, now = Date.now()): boolean {
  const since = seenAt != null ? kstDate(seenAt) : kstDate(now - 7 * 86400e3);
  return (seenAt != null ? date > since : date >= since) && date <= kstDate(now);
}

export function countNewUpdates(seenAt: number | null, now = Date.now()): number {
  return CHANGELOG.filter((e) => isNewUpdate(e.date, seenAt, now)).length;
}

// 업데이트 노트 창 열기(2026-12-18) — 창은 메뉴의 '업데이트 노트'가 연다(AppShell 이 상태를 쥔다).
//  메뉴 밖(홈의 '새 업데이트 N건')에서 같은 창을 열 때는 이 신호를 보낸다
export const UPDATES_OPEN_EVENT = "sm:updates-open";
export function openUpdatesPanel(): void {
  try { window.dispatchEvent(new Event(UPDATES_OPEN_EVENT)); } catch {}
}
