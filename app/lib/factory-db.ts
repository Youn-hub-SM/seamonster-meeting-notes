// 파도소리 재고 — 서버 전용 DB 접근. 화면에서 import 하지 말 것(서비스 키가 번들에 실린다).

import type { NextRequest } from "next/server";
import { supabaseAdmin } from "./supabase";
import { verifySession, resolveUserName, isAdminName } from "./b2b-auth";
import { EMPTY_COMPANY, type FactoryCompany } from "./factory-partners";
import { DEFAULT_STORAGE, isDefaultStorage } from "./factory";

// factory 스키마 전용 핸들. **파도소리 라우트는 supabaseAdmin() 대신 반드시 이걸 쓴다.**
//  public(매출·고객·재고)에 실수로 손이 닿지 않게 하는 앱 레이어 경계다 — 이 핸들로는
//  factory 스키마의 테이블만 조회된다.
//  사전 조건: Dashboard > Settings > API > Exposed schemas 에 factory 추가(migration factory/001 주석 참조).
export function factoryDb() {
  return supabaseAdmin().schema("factory");
}

// 품목 읽기 — PostgREST 한도(1000행)를 넘어도 잘리지 않게 페이지로 읽는다(재고장 이관 뒤로 품목이 수천 개다).
//  품목 표를 통째로 읽는 곳은 from("products").select() 대신 이걸 쓴다. order "name" = 화면 순서(품목명 → SKU), 기본은 id 순.
export async function readProducts<T>(cols = "*", opt: { tracked?: boolean; order?: "name" } = {}): Promise<T[]> {
  const out: T[] = [];
  for (let at = 0; ; at += 1000) {
    let q = factoryDb().from("products").select(cols);
    if (opt.tracked != null) q = q.eq("stock_tracked", opt.tracked);
    const { data, error } = await (opt.order === "name" ? q.order("name").order("sku") : q.order("id")).range(at, at + 999);
    if (error) throw error;
    out.push(...((data || []) as unknown as T[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function factoryActor(req: NextRequest): Promise<string | null> {
  const token = req.cookies.get("b2b_auth")?.value;
  return (await verifySession(token)) || resolveUserName(token);
}

// 품목 등록·수정(설정)은 관리자만 — 미들웨어는 파도소리 계정도 /api/factory/* 를 통과시키므로 라우트에서 막는다.
export async function factoryWho(req: NextRequest): Promise<{ name: string | null; admin: boolean }> {
  const name = await factoryActor(req);
  return { name, admin: !!name && isAdminName(name) };
}

// migration factory/005 미적용 — 새 테이블·뷰·함수가 없다는 오류
export function isPending005(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err ?? "");
  return /(products|stock_txns|stock_lots|product_changes|post_stock_txns|cancel_stock_txn|delete_product)/.test(m)
    && /(does not exist|schema cache|Could not find)/i.test(m);
}
export const PENDING_005 = "DB 준비 전입니다 — supabase/migrations/factory/005_products_stock_ledger.sql 을 적용하세요.";

// migration factory/006(products.spec) 미적용 — 규격 칸이 없다는 오류. 호출부는 spec 을 빼고 한 번 더 시도한다(코드베이스 공통 폴백 패턴).
export function isMissingSpec(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err ?? "");
  return /spec/.test(m) && /(column|schema cache|Could not find)/i.test(m);
}
// migration factory/007(kg 기준) 미적용 — 로트 뷰에 kg 열이 없거나 저장 함수가 kg 을 모른다
export function isPending007(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err ?? "");
  return /(stock_lots|stock_txns|target_kg|\bkg\b)/.test(m) && /(column|schema cache|Could not find|does not exist)/i.test(m);
}
export const PENDING_007 = "DB 준비 전입니다 — supabase/migrations/factory/007_kg_basis.sql 을 적용하세요.";
// migration factory/010(예상 화면의 흐름 표·함수) 미적용
export function isPending010(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err ?? "");
  return /(flows|flow_overview|flow_item|commit_flows)/.test(m) && /(does not exist|schema cache|Could not find)/i.test(m);
}
export const PENDING_010 = "DB 준비 전입니다 — supabase/migrations/factory/010_flows.sql 을 적용하세요.";
// migration factory/012(거래처 목록·출고 번호·본선명) 미적용
export function isPending012(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err ?? "");
  return /(partners|out_docs|issue_out_doc|vessel)/.test(m) && /(does not exist|schema cache|Could not find|column)/i.test(m);
}
export const PENDING_012 = "DB 준비 전입니다 — supabase/migrations/factory/012_partners_docs.sql 을 적용하세요.";

// 회사 정보(출고증에 찍힌다) — b2b_settings kv. 못 읽으면 빈 값
export const FACTORY_COMPANY_KEY = "factory_company";
export async function readFactoryCompany(): Promise<FactoryCompany> {
  const out = { ...EMPTY_COMPANY };
  try {
    const { data } = await supabaseAdmin().from("b2b_settings").select("value").eq("key", FACTORY_COMPANY_KEY).maybeSingle();
    const v = (data?.value ?? {}) as Partial<FactoryCompany>;
    for (const k of Object.keys(out) as (keyof FactoryCompany)[]) if (typeof v[k] === "string") out[k] = v[k] as string;
  } catch { /* 빈 값 */ }
  return out;
}
// 입고지 목록(011) — b2b_settings kv 'factory_storages'. 기본 입고지(구평)는 늘 맨 앞에 있고 지울 수 없다.
//  kv 가 아직 없으면 구평·외부(2026-11-27 대표 지시) — 한 번이라도 저장하면 그 목록이 전부다(외부를 빼면 빠진 채로 남는다).
export const FACTORY_STORAGE_KEY = "factory_storages";
export const MAX_FACTORY_STORAGES = 40;
const INITIAL_STORAGES = [DEFAULT_STORAGE, "외부"];
export async function readFactoryStorages(): Promise<string[]> {
  try {
    const { data } = await supabaseAdmin().from("b2b_settings").select("value").eq("key", FACTORY_STORAGE_KEY).maybeSingle();
    if (!data) return [...INITIAL_STORAGES];
    const v = Array.isArray(data.value) ? (data.value as unknown[]).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : [];
    return [DEFAULT_STORAGE, ...v.filter((x) => !isDefaultStorage(x))].slice(0, MAX_FACTORY_STORAGES);
  } catch {
    return [...INITIAL_STORAGES];
  }
}
// migration factory/016(품목 기본 박스 중량 products.box_kg) 미적용 — 호출부는 box_kg 를 빼고 한 번 더 시도한다
export function isMissingBoxKg(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err ?? "");
  return /box_kg/.test(m) && /products|schema cache|Could not find/i.test(m) && /(column|schema cache|Could not find)/i.test(m);
}
export const PENDING_016_HINT = "기본 박스 중량은 supabase/migrations/factory/016_lot_note_box_kg_source.sql 적용 뒤 저장됩니다.";
export const PENDING_006_HINT ="규격은 supabase/migrations/factory/006_products_spec.sql 적용 뒤 저장됩니다.";

// 품목 입력 정리 — 순수 함수라 공용 파일(factory.ts)에 있다. 기존 import 경로 유지용 재수출.
export { parseProductInput, histValue, MASTER_FIELDS, PRICE_FIELDS, type ProductPatch } from "./factory";
