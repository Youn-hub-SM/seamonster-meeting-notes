// 생산 요청서의 '상품명·옵션별 총중량' 표 — 요청서 화면(/production/request/[id]/sheet)과 요청서 수정 창이 같은 계산을 쓴다(2026-12-10, 12-17 엑셀 요청서를 화면으로 바꿈).
//  순수 함수만 둔다(서버·화면 공용). 품목의 중량 3단·속성은 부르는 쪽이 읽어 넘긴다.
//  표의 줄마다 메모를 남길 수 있다(177 — production_requests.weight_memos, 키 = "상품명|옵션중량").

// 소포장 단위 판정 — 총중량 표를 '단위중량 × 팩 수'로 집계하기 위한 분해(대표 확정, 2026-08-25).
//  같은 소포장이면 낱개 상품과 묶음 상품을 한 줄로 합쳐야 제조사가 몇 팩을 만들지 바로 안다.
//   예) 삼치순살 100g ×900 + 삼치순살 1kg(100g*10) ×150 → 100g 팩 2400개 = 240kg (한 줄)
//  규칙(우선순위) — 표기된 값만 쓰고 없는 값은 지어내지 않는다:
//   1. 옵션중량이 있는 경우 = 곱셈형 "100g*10"·"500g×2" → 옵션중량 100g × 팩 10개.
//      이름에 총량(1kg)이 함께 있어도 곱셈형(소포장)이 이긴다.
//   2. 속성이 '벌크'면 규격/이름의 "5x2"(단위 없는 곱셈)를 kg 로 읽어 5kg 팩 2개.
//   3. 옵션중량이 없는 경우 = 단일 토큰("200g"·"1.5kg") → 그 포장중량 × 요청수량(팩 1개).
//   4. 아무 표기도 없으면 계산하지 않는다(합계에서 빼고 각주로 알린다) — 추정값은 넣지 않는다.
type UnitSpec = { grams: number | null; packs: number; label: string };
const unitLabel = (g: number) => (g >= 1000 ? `${+(g / 1000).toFixed(2)}kg` : `${+g.toFixed(0)}g`);
function parseUnit(isBulk: boolean, ...sources: (string | null | undefined)[]): UnitSpec {
  // 1) 단위 명시 곱셈형 — 묶음 상품의 실제 소포장. "1kg(100g*10)"에서 100g×10 을 집는다.
  for (const src of sources) {
    if (!src) continue;
    const m = src.match(/(\d+(?:\.\d+)?)\s*(kg|g)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    if (m) {
      const v = parseFloat(m[1]) * (m[2].toLowerCase() === "kg" ? 1000 : 1);
      const n = parseFloat(m[3]);
      if (v > 0 && n > 0) return { grams: v, packs: n, label: unitLabel(v) };
    }
  }
  // 2) 벌크 — 단위 없는 곱셈("5x2")은 kg 관례
  if (isBulk) {
    for (const src of sources) {
      if (!src) continue;
      const b = src.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
      if (b) {
        const kg = parseFloat(b[1]);
        const n = parseFloat(b[2]);
        if (kg > 0 && n > 0) return { grams: kg * 1000, packs: n, label: unitLabel(kg * 1000) };
      }
    }
    // 벌크인데 포장 표기가 없으면 아래 단일 토큰 규칙으로 내려간다(그것도 없으면 계산 불가).
  }
  // 3) 단일 중량 토큰 — 옵션중량이 없는 상품의 포장중량
  for (const src of sources) {
    if (!src) continue;
    const ms = [...src.matchAll(/(\d+(?:\.\d+)?)\s*(kg|g)(?!\s*[x×*])/gi)];
    if (ms.length) {
      const m = ms[ms.length - 1];
      const v = parseFloat(m[1]) * (m[2].toLowerCase() === "kg" ? 1000 : 1);
      if (v > 0) return { grams: v, packs: 1, label: unitLabel(v) };
    }
  }
  return { grams: null, packs: 1, label: "-" };
}
// 상품마스터 중량 3단(098)이 있으면 그 값을 우선 사용(대표 확정, 2026-08-28):
//  옵션중량=조각 1개(표 '옵션중량' 칸 표시용), 포장중량=소포장 1개(집계 단위), SKU중량=판매 단위 1개.
//  집계 단위 = 포장중량(없으면 조각 1개=소포장 1개로 보고 옵션중량), 팩 수 = SKU중량÷집계 단위
//  (SKU중량 없으면 문자열의 곱셈형, 그것도 없으면 1). 마스터에 아무 값도 없으면 문자열 파싱(parseUnit) 폴백.
export type ProdWeight = { attrs: string; ow: number | null; pw: number | null; sw: number | null };
function resolveUnit(p: ProdWeight | undefined, isBulk: boolean, ...sources: (string | null | undefined)[]): UnitSpec {
  const unit = p?.pw || p?.ow || null;
  if (unit) {
    const packs = p?.sw ? Math.max(1, Math.round(p.sw / unit)) : parseUnit(isBulk, ...sources).packs;
    return { grams: unit, packs, label: unitLabel(p?.ow || unit) };
  }
  return parseUnit(isBulk, ...sources);
}
// 중량·곱셈 토큰을 걷어낸 상품명 — 총중량 표의 '상품명' 축. "참돔순살(100g)"→"참돔순살", "대구순살 5x2"→"대구순살"
function baseName(name: string): string {
  const s = name
    .replace(/\(\s*\d+(?:\.\d+)?\s*(?:kg|g)?\s*[x×*]\s*\d+(?:\.\d+)?\s*\)/gi, "")
    .replace(/\d+(?:\.\d+)?\s*(?:kg|g)?\s*[x×*]\s*\d+(?:\.\d+)?/gi, "")
    .replace(/\(\s*\d+(?:\.\d+)?\s*(?:kg|g)\s*\)/gi, "")
    .replace(/\d+(?:\.\d+)?\s*(?:kg|g)/gi, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ").trim();
  return s || name;
}

// 총중량 칸: "110 + 30(벌크) = 140" — 한쪽만 있으면 그 값만
const fmtKg = (kg: number) => String(+kg.toFixed(1));
function cellText(normal: number, bulk: number): string {
  const parts: string[] = [];
  if (normal > 0) parts.push(fmtKg(normal));
  if (bulk > 0) parts.push(`${fmtKg(bulk)}(벌크)`);
  if (!parts.length) return "-";
  return parts.length === 2 ? `${parts.join(" + ")} = ${fmtKg(normal + bulk)}` : parts[0];
}

export type WeightLine = { product_id: string; name: string; spec: string | null; requested_qty: number };
export type WeightRow = { key: string; base: string; wLabel: string; text: string };
export type WeightTable = { rows: WeightRow[]; totalText: string; unknown: number };

// 묶음 기준: 상품명 + 옵션중량(조각당) 두 축. 벌크(속성)는 줄을 나누지 않고 같은 줄에서 일반·벌크·합계(kg)로 표시한다.
//  줄 순서 = 상품명 가나다순, 같은 상품명 안에서는 조각 중량 오름차순. unknown = 중량을 읽지 못해 합계에서 빠진 품목 수.
export function buildWeightTable(lines: WeightLine[], weights: Map<string, ProdWeight>): WeightTable {
  const groups = new Map<string, { base: string; sortG: number; wLabel: string; normalKg: number; bulkKg: number }>();
  let unknown = 0;
  for (const it of lines) {
    const qty = Number(it.requested_qty) || 0;
    if (qty <= 0) continue;
    const pinfo = weights.get(String(it.product_id));
    const isBulk = (pinfo?.attrs || "").includes("벌크");
    const { grams, packs, label: wLabel } = resolveUnit(pinfo, isBulk, it.spec, it.name);
    if (grams == null) { unknown++; continue; }
    // 상품명 축 — 벌크도 같은 줄에 합치므로 이름의 '벌크' 표기는 걷어낸다
    const base = baseName(it.name).replace(/\(?\s*벌크\s*\)?/g, "").replace(/\s{2,}/g, " ").trim() || baseName(it.name);
    const key = `${base}|${wLabel}`;
    const g = groups.get(key) || { base, sortG: pinfo?.ow || grams, wLabel, normalKg: 0, bulkKg: 0 };
    const kg = (grams * qty * packs) / 1000;
    if (isBulk) g.bulkKg += kg; else g.normalKg += kg;
    groups.set(key, g);
  }
  let sumNormal = 0, sumBulk = 0;
  const rows = [...groups.entries()]
    .sort(([, a], [, b]) => a.base.localeCompare(b.base, "ko") || a.sortG - b.sortG)
    .map(([key, g]) => {
      sumNormal += g.normalKg; sumBulk += g.bulkKg;
      return { key, base: g.base, wLabel: g.wLabel, text: cellText(g.normalKg, g.bulkKg) };
    });
  return { rows, totalText: cellText(sumNormal, sumBulk), unknown };
}

// 저장 전 정리 — 표에 지금 있는 줄의 메모만 남긴다(품목이 빠져 사라진 줄의 메모는 버린다). 빈 메모는 싣지 않는다.
export const WEIGHT_MEMO_MAX = 200;
export function cleanWeightMemos(input: unknown, keys?: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  const allow = keys ? new Set(keys) : null;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = String(k).slice(0, 160);
    const text = String(v ?? "").trim().slice(0, WEIGHT_MEMO_MAX);
    if (!key || !text) continue;
    if (allow && !allow.has(key)) continue;
    out[key] = text;
    if (Object.keys(out).length >= 300) break;
  }
  return out;
}
