import { setKv } from "./b2b-settings";
import { supabaseAdmin } from "./supabase";

// 월간 매입 결산의 면세 기타·과세 기타 — 달마다 따로, 팀 전체가 같은 값을 본다(2026-12-01 대표). 서버 전용.
//  전에는 브라우저 한 칸(월 구분 없음)에 기억해 한 달에 넣은 금액이 다른 달에도 따라왔다.
//  b2b_settings KV 에 달마다 한 칸('quote_etc:YYYY-MM')으로 둔다 — 달끼리 서로 덮어쓰지 않는다. 마이그레이션 없음.
//  임대료는 매달 같은 값이라 여기 두지 않는다(화면이 브라우저에 기억).

export type QuoteEtc = { etc: number; tax_etc: number };

const key = (month: string) => `quote_etc:${month}`;
const amount = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };

/** 그 달에 저장된 값. 넣은 적이 없으면 null(0 을 넣은 것과 구분한다 — 확정본 값으로 채울지 정할 때 쓴다). */
export async function getQuoteEtc(month: string): Promise<QuoteEtc | null> {
  // getKv 는 읽기 오류를 빈 값으로 삼킨다 — 여기서는 '넣은 적 없음(0원)'으로 읽혀 결산 금액이 달라지므로 직접 읽고 오류는 던진다.
  const { data, error } = await supabaseAdmin().from("b2b_settings").select("value").eq("key", key(month)).maybeSingle();
  if (error) throw error;
  const val = data?.value as { v?: string } | string | null | undefined;
  const raw = typeof val === "string" ? val : val?.v;
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    return { etc: amount(v?.etc), tax_etc: amount(v?.tax_etc) };
  } catch { return null; }
}

export async function setQuoteEtc(month: string, v: { etc: unknown; tax_etc: unknown }): Promise<QuoteEtc> {
  const next = { etc: amount(v.etc), tax_etc: amount(v.tax_etc) };
  await setKv(key(month), JSON.stringify(next));
  return next;
}
