-- 파도소리 — 옛 재고장(엑셀) 보관 표 (2026-12-11 대표 지시: 6년치 재고장을 pdsr.kr 에서 과거까지 보고, 뒤에 만들 분석 도구가 읽게 한다)
--
-- 엑셀 재고장은 '한 시트 = 한 주, 한 줄 = 로트'다. 그 모습 그대로 넣어 두는 읽기 전용 보관 표이고
-- 지금 재고(stock_txns)와는 이어지지 않는다 — 여기 넣어도 재고 화면·입출고 기록은 그대로다.
-- 넣는 길: 파도소리 > 재고 현황 > [과거 재고장 올리기] (관리자). 같은 이름의 시트를 다시 올리면 그 시트만 바뀐다.
--
-- 되돌리기: drop view factory.ledger_outs; drop function factory.replace_ledger_sheet(jsonb, jsonb, text);
--           drop table factory.ledger_rows; drop table factory.ledger_sheets;

create table if not exists factory.ledger_sheets (
  id uuid primary key default gen_random_uuid(),
  sheet_name text not null,                         -- 엑셀 시트 이름(앞뒤 공백 뺌)
  fam text not null,                                -- 구평 · 외부 · 씨몬 · 급식 · 수출 · 기타
  week_start date,                                  -- 그 주 월요일(이름에 날짜가 없는 시트는 비움)
  layout text not null default '표준' check (layout in ('표준', '원본')),   -- 원본 = 양식이 달라 칸 그대로 둔 시트
  row_count integer not null default 0,
  total_open numeric(14,2),                         -- 전수량 합(박스)
  total_cur numeric(14,2),                          -- 현재 수량 합(박스)
  raw jsonb,                                        -- layout = 원본: 칸 그대로(줄의 배열)
  loaded_by text,
  loaded_at timestamptz not null default now()
);
create unique index if not exists factory_ledger_sheets_name_uq on factory.ledger_sheets (sheet_name);
create index if not exists factory_ledger_sheets_week_idx on factory.ledger_sheets (fam, week_start desc);

create table if not exists factory.ledger_rows (
  id bigint generated always as identity primary key,
  sheet_id uuid not null references factory.ledger_sheets(id) on delete cascade,
  line integer not null,                            -- 엑셀 줄 번호
  name text not null default '',                    -- 품명
  note text,                                        -- 적요
  spec text,                                        -- 규격
  tape text,                                        -- 테잎색
  origin text,                                      -- 원산지(적힌 그대로 — 국·러·미·중·원 약어 포함)
  first_qty numeric(14,2),                          -- 최초 입고수량(누적 입고, 박스)
  wh text,                                          -- 창고
  box_kg numeric(10,3),                             -- 박스당 중량(빈 줄 있음)
  unit text,                                        -- 단위(거의 B)
  open_qty numeric(14,2),                           -- 전수량
  cur_qty numeric(14,2),                            -- 현재 수량
  cum_qty numeric(14,2),                            -- 누계(2023년부터 안 씀)
  lot_date date,                                    -- 날짜(입고일)
  date_raw text,                                    -- 날짜 칸에 적힌 그대로
  loc text,                                         -- 보관위치
  extra text,                                       -- 끝 칸 메모(추가 입고 내역)
  outs jsonb not null default '[]'::jsonb           -- 그 주 출고: [{d: 날짜, day: 적힌 일, q: 박스, to: 출고처}]
);
create index if not exists factory_ledger_rows_sheet_idx on factory.ledger_rows (sheet_id, line);
create index if not exists factory_ledger_rows_name_idx on factory.ledger_rows (name);

-- 출고를 한 줄씩 — 분석용(읽기 전용)
create or replace view factory.ledger_outs as
select r.id as row_id, r.sheet_id, s.fam, s.week_start, r.name, r.note, r.spec, r.origin, r.wh, r.box_kg,
  nullif(o->>'d', '')::date as out_date,
  (o->>'q')::numeric as qty,
  o->>'to' as dest
from factory.ledger_rows r
join factory.ledger_sheets s on s.id = r.sheet_id
cross join lateral jsonb_array_elements(r.outs) as o;

-- 시트 한 장을 통째로 바꿔 넣는다(같은 이름이 있으면 지우고 다시) — 한 트랜잭션이라 반쯤 들어간 시트가 남지 않는다.
create or replace function factory.replace_ledger_sheet(p_sheet jsonb, p_rows jsonb, p_actor text)
returns uuid
language plpgsql
set search_path = factory, pg_temp
as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_sheet->>'sheet_name', ''));
  v_layout text := coalesce(nullif(p_sheet->>'layout', ''), '표준');
begin
  if v_name = '' then raise exception '시트 이름이 없습니다.' using errcode = 'P0001'; end if;
  delete from factory.ledger_sheets where sheet_name = v_name;
  insert into factory.ledger_sheets (sheet_name, fam, week_start, layout, raw, loaded_by)
  values (v_name, coalesce(nullif(p_sheet->>'fam', ''), '기타'), nullif(p_sheet->>'week_start', '')::date, v_layout,
    case when v_layout = '원본' then p_sheet->'raw' end, p_actor)
  returning id into v_id;

  insert into factory.ledger_rows (sheet_id, line, name, note, spec, tape, origin, first_qty, wh, box_kg, unit, open_qty, cur_qty, cum_qty, lot_date, date_raw, loc, extra, outs)
  select v_id, x.line, coalesce(x.name, ''), nullif(x.note, ''), nullif(x.spec, ''), nullif(x.tape, ''), nullif(x.origin, ''), x.first_qty, nullif(x.wh, ''), x.box_kg, nullif(x.unit, ''),
    x.open_qty, x.cur_qty, x.cum_qty, x.lot_date, nullif(x.date_raw, ''), nullif(x.loc, ''), nullif(x.extra, ''), coalesce(x.outs, '[]'::jsonb)
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as x(
    line integer, name text, note text, spec text, tape text, origin text, first_qty numeric, wh text, box_kg numeric, unit text,
    open_qty numeric, cur_qty numeric, cum_qty numeric, lot_date date, date_raw text, loc text, extra text, outs jsonb);

  update factory.ledger_sheets s set
    row_count = (select count(*) from factory.ledger_rows r where r.sheet_id = v_id),
    total_open = (select sum(r.open_qty) from factory.ledger_rows r where r.sheet_id = v_id),
    total_cur = (select sum(r.cur_qty) from factory.ledger_rows r where r.sheet_id = v_id)
  where s.id = v_id;
  return v_id;
end;
$$;

alter table factory.ledger_sheets enable row level security;
alter table factory.ledger_rows enable row level security;

grant all on factory.ledger_sheets to service_role;
grant all on factory.ledger_rows to service_role;
grant select on factory.ledger_outs to service_role;
grant execute on function factory.replace_ledger_sheet(jsonb, jsonb, text) to service_role;

notify pgrst, 'reload schema';
