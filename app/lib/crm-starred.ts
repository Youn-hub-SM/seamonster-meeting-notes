import { getKv, setKv } from "./b2b-settings";

// CRM 즐겨찾기(주목 메시지) — 팀 전체가 같은 목록을 본다(2026-11-30 대표 결정). 서버 전용.
//  b2b_settings KV 한 칸에 메시지 id 목록으로 둔다(CRM 선택지와 같은 방식 — 마이그레이션 없음).
//  지워진 메시지의 id 가 남아 있어도 해가 없다(화면·리포트가 지금 있는 메시지와 맞는 것만 쓴다).

const KEY = "crm_starred";
const MAX = 200;
const ID_RE = /^[0-9a-f-]{36}$/i;

export async function getStarred(): Promise<string[]> {
  const raw = await getKv(KEY);
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? [...new Set(v.map((x) => String(x)).filter((x) => ID_RE.test(x)))].slice(0, MAX) : [];
  } catch { return []; }
}

/** 별 하나를 켜거나 끈다. 방금 읽은 목록에 더하거나 빼서 다시 쓴다(두 사람이 같은 순간에 누르면 나중 것이 남는다 — 목록이라 다시 누르면 된다). */
export async function setStarred(id: string, on: boolean): Promise<string[]> {
  if (!ID_RE.test(id)) throw new Error("메시지 id 가 올바르지 않습니다.");
  const cur = await getStarred();
  const next = on ? [...cur.filter((x) => x !== id), id].slice(-MAX) : cur.filter((x) => x !== id);
  await setKv(KEY, JSON.stringify(next));
  return next;
}
