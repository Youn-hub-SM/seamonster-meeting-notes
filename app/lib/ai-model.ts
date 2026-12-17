import type Anthropic from "@anthropic-ai/sdk";
import { supabaseAdmin } from "./supabase";
import { MODELS, DEFAULT_MODEL, ModelKey } from "./config";
import { HOLD_AGENTS } from "./hold";

// AI 모델 설정 — b2b_settings(key-value) 테이블에 저장. 코드 수정·재배포 없이
// /b2b/settings/ai 화면에서 기능별로 바꿀 수 있음. (사업자등록증 OCR 은 정확도 위해 sonnet 고정, 별개)
//
//  · ai_model            : 공통 기본 모델(전역). 기능별 설정이 'inherit' 이면 이걸 따름.
//  · ai_model_<feature>  : 기능별 모델. 'inherit'(공통 따름·기본) 또는 특정 모델 키.

const MODEL_SETTING_KEY = "ai_model";

async function readModelKey(settingKey: string): Promise<string | null> {
  try {
    const sb = supabaseAdmin();
    const { data, error } = await sb.from("b2b_settings").select("value").eq("key", settingKey).maybeSingle();
    if (error || !data) return null;
    const v = data.value as { key?: string } | string | null;
    const key = typeof v === "string" ? v : v?.key;
    return key ?? null;
  } catch {
    return null;
  }
}

async function writeModelKey(settingKey: string, key: string): Promise<void> {
  const sb = supabaseAdmin();
  const { error } = await sb
    .from("b2b_settings")
    .upsert({ key: settingKey, value: { key }, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw error;
}

// ── 공통 기본(전역) 모델 ──
export async function getAiModelKey(): Promise<ModelKey> {
  const key = await readModelKey(MODEL_SETTING_KEY);
  return key && key in MODELS ? (key as ModelKey) : DEFAULT_MODEL;
}
export async function setAiModelKey(key: ModelKey): Promise<void> {
  await writeModelKey(MODEL_SETTING_KEY, key);
}
// 실제 모델 ID 문자열 (anthropic.messages.create 의 model 인자). 공통 기본.
export async function getCurrentModel(): Promise<string> {
  const key = await getAiModelKey();
  return MODELS[key] ?? MODELS.sonnet;
}

// ── 기능별 모델 ──
export type AiFeature = "cs" | "voc" | "report" | "daily_analyst" | "notice" | "agent"; // briefing(옛 06:30 브리핑)은 2026-10-20, production(재고 AI 조언·주간 초안)은 2026-11-08, meeting(회의 정리)은 2026-11-16 삭제
// inheritDefault: 기능 설정이 'inherit' 일 때 공통 기본 대신 쓰는 모델(정확도가 중요한 기능). 없으면 공통 기본을 따른다.
const AI_FEATURES_ALL: { key: AiFeature; label: string; desc: string; inheritDefault?: ModelKey }[] = [
  { key: "cs", label: "CS 코치", desc: "CS 응대 코칭·답변 초안" },
  { key: "voc", label: "VOC 인사이트", desc: "VOC 인사이트·설문 분석·제조사 리포트 (기본 fable — 2026-10-19)", inheritDefault: "fable" },
  { key: "report", label: "AI 비서", desc: "질문 → 조사(SQL·글 검색) → 근거 있는 답 (기본 fable — 2026-10-19). 보조 작업은 Opus 낮음 고정", inheritDefault: "fable" },
  { key: "daily_analyst", label: "종합 리포트(일일·주간·월간)", desc: "매출·광고 분석 에이전트 — 일일·주간·월간 공통 (기본 fable — 2026-10-19 대표 선택, 이전 opus)", inheritDefault: "fable" },
  { key: "notice", label: "공지 작성기", desc: "상황 항목 → 씨몬스터 톤 공지문 (기본 sonnet)", inheritDefault: "sonnet" },
  { key: "agent", label: "AI 에이전트", desc: "맡은 일을 조사해 보고서로 내는 에이전트 — 도매·소매 생산 요청서, 광고 카피 (기본 fable — 2026-11-11)", inheritDefault: "fable" },
];
// 운영에서 보류 중인 AI 에이전트(hold.ts)는 설정 화면의 기능 목록에서 뺀다(모델 조회 getFeatureModel 은 아래에서 전체 목록을 본다).
export const AI_FEATURES = AI_FEATURES_ALL.filter((f) => !(HOLD_AGENTS && f.key === "agent"));
const FEATURE_SETTING_KEY: Record<AiFeature, string> = {
  cs: "ai_model_cs", // 기존 CS 전용 키와 동일(하위호환)
  voc: "ai_model_voc",
  report: "ai_model_report",
  daily_analyst: "ai_model_daily_analyst",
  notice: "ai_model_notice",
  agent: "ai_model_agent",
};

// 기능별 설정값: 'inherit'(공통 따름·기본) 또는 특정 모델 키.
export async function getFeatureModelKey(f: AiFeature): Promise<ModelKey | "inherit"> {
  const key = await readModelKey(FEATURE_SETTING_KEY[f]);
  return key && key in MODELS ? (key as ModelKey) : "inherit";
}
export async function setFeatureModelKey(f: AiFeature, key: ModelKey | "inherit"): Promise<void> {
  await writeModelKey(FEATURE_SETTING_KEY[f], key);
}
// 기능이 실제로 쓸 모델 ID. 기능 설정이 있으면 그것, 없으면(inherit) 그 기능의 기본(inheritDefault) 또는 공통 기본.
export async function getFeatureModel(f: AiFeature): Promise<string> {
  const k = await getFeatureModelKey(f);
  if (k !== "inherit") return MODELS[k] ?? MODELS.sonnet;
  const def = AI_FEATURES_ALL.find((x) => x.key === f)?.inheritDefault;
  return def ? MODELS[def] : getCurrentModel();
}

// ── 생각 강도(effort) — 5.x 모델(Sonnet 5.5·Opus 5.5·Fable 5.2·Haiku 5.5)에만 보낸다 ──
//  5.x 는 답하기 전에 생각(adaptive thinking)을 하고, 생략하면 Sonnet·Fable 은 high, Opus·Haiku 는 medium 으로 돈다 — 기능마다 정한 강도로 돌게 늘 적어 보낸다.
//  Haiku 4.5 는 effort 를 받으면 400 이고, 4.x 로 되돌렸을 때도 요청이 종전과 같도록 그 밖의 모델엔 보내지 않는다.
export function effortParams(model: string, effort: "low" | "medium" | "high"): Pick<Anthropic.MessageCreateParamsNonStreaming, "output_config"> {
  return /^claude-(opus|sonnet|fable|haiku)-5/.test(model) ? { output_config: { effort } } : {};
}

// ── 긴 호출 — 스트리밍으로 받고, 끝까지 걸리는 시간은 여기서 끊는다(2026-12-17) ──
//  생각 강도 high 는 한 호출이 몇 분씩 걸린다. 한 번에 받는 방식(messages.create)은 그동안 연결에 아무것도 흐르지 않아 중간에 끊기기 쉽다.
//  SDK 의 timeout 은 응답이 시작될 때까지만 잰다(스트리밍은 곧바로 시작된다) — 전체 시간은 재지 않으므로 직접 끊는다.
//  시간을 넘기면 AiResponseError 로 올린다(호출부가 '조사는 여기까지' 또는 실패로 가른다).
export async function streamMessage(client: Anthropic, params: Anthropic.MessageCreateParamsNonStreaming, timeoutMs: number): Promise<Anthropic.Message> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await client.messages.stream(params, { timeout: timeoutMs, maxRetries: 0, signal: ac.signal }).finalMessage();
  } catch (e) {
    if (ac.signal.aborted) throw new AiResponseError(`AI 응답이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다.`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
// 스트리밍 도중에 온 과부하·서버 오류 — 상태 코드 없이 오류 종류만 온다. 호출 전체를 다시 해도 되는 곳(화면에 흘려보내지 않는 호출)에서만 재시도 판정에 쓴다.
export function streamOverloaded(e: unknown): boolean {
  const x = e as { status?: unknown; error?: unknown } | null;
  return !!x && typeof x === "object" && x.status == null && /overloaded_error|api_error|rate_limit_error/.test(JSON.stringify(x.error ?? ""));
}

// ── 응답 텍스트 읽기 — 블록 종류로 읽고, 거절·잘림을 먼저 가린다 ──
//  5.x 응답은 빈 thinking 블록으로 시작할 수 있어 content[0] 을 읽으면 빈 문자열이 된다.
//  안전 필터 거절(stop_reason 'refusal')과 출력 한도 잘림('max_tokens')은 조용히 빈/깨진 결과가 되지 않게 오류로 올린다.
export class AiResponseError extends Error {}
export function readText(resp: Anthropic.Message, opts?: { allowTruncated?: boolean }): string {
  if (resp.stop_reason === "refusal") {
    const cat = resp.stop_details?.category;
    throw new AiResponseError(`AI 안전 필터가 응답을 거절했습니다${cat ? `(${cat})` : ""} — 표현을 바꿔 다시 시도해 주세요.`);
  }
  if (resp.stop_reason === "max_tokens" && !opts?.allowTruncated) {
    throw new AiResponseError("AI 결과가 길어 중간에 잘렸습니다 — 범위를 나눠 다시 시도해 주세요.");
  }
  return resp.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("");
}

export const getCsModel = (): Promise<string> => getFeatureModel("cs");
