// 총중량 표(production-weight.ts)가 쓰는 품목 속성·중량 3단 — 서버 전용 로더. 요청서 화면과 수정 창이 부르는 API(/api/production/weights)가 쓴다.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProdWeight } from "./production-weight";

const numOrNull = (v: unknown) => (v == null || !(Number(v) > 0) ? null : Number(v));

// '벌크' 판정(attrs) + 마스터 중량 우선 계산용. 조회 실패는 문자열 파싱 폴백이 되도록 빈 값으로 돌려준다(표가 죽지 않게).
export async function loadProdWeights(sb: SupabaseClient, ids: string[]): Promise<Map<string, ProdWeight>> {
  const map = new Map<string, ProdWeight>();
  const uniq = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 100) {
    const part = uniq.slice(i, i + 100);
    try {
      const { data, error } = await sb.from("products").select("id, attrs, option_weight_g, pack_weight_g, sku_weight_g").in("id", part);
      if (error) throw error;
      type Row = { id: string; attrs: string | null; option_weight_g: number | null; pack_weight_g: number | null; sku_weight_g: number | null };
      for (const p of (data || []) as Row[]) map.set(String(p.id), { attrs: String(p.attrs || ""), ow: numOrNull(p.option_weight_g), pw: numOrNull(p.pack_weight_g), sw: numOrNull(p.sku_weight_g) });
    } catch {
      // 098 미적용 환경 — 속성만 조회(중량은 문자열 파싱)
      try {
        const { data } = await sb.from("products").select("id, attrs").in("id", part);
        for (const p of (data || []) as { id: string; attrs: string | null }[]) map.set(String(p.id), { attrs: String(p.attrs || ""), ow: null, pw: null, sw: null });
      } catch { /* attrs 미적용 환경 등 — 비벌크·문자열 파싱 취급 */ }
    }
  }
  return map;
}
