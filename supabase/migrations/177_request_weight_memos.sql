-- 177: 생산 요청서 총중량 표의 줄별 메모 (2026-12-10 대표 지시 — "원물별 총량 옆에도 메모를 남길 수 있게, 요청서 [수정]에서 기입")
--
-- 요청서 엑셀 아래쪽 '상품명·옵션별 총중량' 표의 줄마다 메모를 남긴다. 요청서 수정 창에서 넣고, 엑셀의 메모 칸에 찍힌다.
-- 표시에만 쓴다 — 입고 연결·재고·권장 계산은 이 값을 보지 않는다.
-- 이 SQL 을 적용하기 전에는 수정 창의 총중량 표에 메모 칸이 보이지 않고, 다른 기능은 그대로 동작한다.
--
-- 확인: select count(*) from public.production_requests where weight_memos <> '{}'::jsonb;
-- 적용: Supabase Dashboard > SQL Editor 에 붙여넣고 Run. 멱등 — 재실행 안전.

alter table public.production_requests
  add column if not exists weight_memos jsonb not null default '{}'::jsonb;

comment on column public.production_requests.weight_memos is '총중량 표의 줄별 메모 — {"상품명|옵션중량": "메모"} 꼴(예: {"삼치순살|100g": "원물 확보됨"}). 요청서 수정 창에서 사람이 넣고 제조사용 엑셀의 메모 칸에 찍힌다. 비어 있으면 {}';
