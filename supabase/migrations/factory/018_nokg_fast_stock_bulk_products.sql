-- factory/018 중량 없는 기록 · 재고 화면 빠르게 · 품목 한꺼번에 (2026-12-17 재고장 이관 준비)
-- ■ 중량 없는 기록: 엑셀 재고장에서 박스 중량 칸이 빈 줄은 추정하지 않고 빈 채로 옮긴다(대표: "추측하지 말고 그냥 빈 데이터가 낫다").
--   그런 기록은 kg·box_kg 가 비고 boxes(박스 수)만 있다. 재고 합(Σkg)에는 들지 않고, 로트 뷰의 nokg_boxes 로 따로 센다.
--   나중에 중량을 알게 되면 set_lot_box_kg 로 그 로트의 빈 기록에 중량을 넣는다(kg = 박스 수 × 박스 중량) — 그 뒤로는 보통 로트다.
-- ■ stock_lots 뷰: nokg_boxes(중량 없는 박스 잔량)·last_txn_date(마지막 기록일) 열이 늘어난다.
--   열이 바뀌어 drop 뒤 다시 만든다 — SQL Editor 가 '파괴적 작업' 확인 창을 띄우면 확인한다(데이터 삭제 아님).
-- ■ stock_live(): 재고 화면이 한 번에 읽는 함수. 재고관리 사용 품목의, 잔량이 있거나 최근(기본 90일)에 움직인 로트만 —
--   입고 때 적은 거래처·테잎색·적요와 태그를 로트마다 묶어 준다. 과거 기록 수만 건이 들어와도 화면이 읽는 양은 그대로다.
--   stock_product_totals 뷰: 품목별 누적 입고·출고·조정과 최신 입고일(재고관리 사용 품목만).
-- ■ 품목 한꺼번에: import_products(없는 품목만 만들고 번호를 돌려준다)·set_products_tracked(재고관리 사용/사용안함을 여러 품목에).
--   한 번에 많이 바꾸면 품목 변경 이력이 히스토리를 덮으므로, import_products 와 21개 이상을 바꾸는 set_products_tracked 는 이력을 남기지 않는다.
-- ■ import_stock_txns: 017 과 같고 중량 없는 줄(kg 없음 + 박스 수)을 받는다.
-- ■ 적용 전에도 화면은 돈다(옛 방식으로 읽는다). 멱등 — 재실행 안전. public 은 건드리지 않는다.
--
-- 적용: 이 파일의 **내용 전체**를 Supabase Dashboard > SQL Editor 새 쿼리 창에 붙여넣고 Run(선택 영역 없이). 017 을 먼저 적용해야 한다.

-- ── 중량 없는 기록 — kg 를 비울 수 있게 ──
alter table factory.stock_txns alter column kg drop not null;
alter table factory.stock_txns drop constraint if exists factory_stock_txns_kg_sign;
alter table factory.stock_txns add constraint factory_stock_txns_kg_sign check (
  (kg is not null and kg <> 0 and ((type = '입고' and kg > 0) or (type = '출고' and kg < 0) or type = '조정'))
  or (kg is null and box_kg is null and boxes is not null and boxes <> 0
      and ((type = '입고' and boxes > 0) or (type = '출고' and boxes < 0) or type = '조정'))
);
comment on column factory.stock_txns.kg is '수량(kg, 부호 있음: 입고 +, 출고 −, 조정 ±). 재고 = Σkg. 비어 있으면 중량을 모르는 기록 — 그때는 boxes(박스 수)가 수량이다(018)';

-- ── 로트 잔량 뷰 — 011 과 같고 nokg_boxes·last_txn_date 가 늘었다 ──
drop view if exists factory.stock_lots;
create view factory.stock_lots as
with t as (
  -- mk·bk = 제조일자·박스 중량이 빈 로트도 한 묶음으로 잇기 위한 열쇠(빈 값끼리는 = 로 못 잇는다)
  select *, coalesce(mfg_date, date '0001-01-01') as mk, coalesce(box_kg, -1) as bk
  from factory.stock_txns where cancelled_at is null
), agg as (
  select
    product_id, mfg_date, box_kg, storage, mk, bk,
    coalesce(sum(kg), 0) as kg,
    coalesce(sum(kg) filter (where type = '입고' and kind is distinct from '이동'), 0) as in_kg,
    coalesce(-sum(kg) filter (where type = '출고' and kind is distinct from '이동'), 0) as out_kg,
    coalesce(sum(kg) filter (where type = '조정'), 0) as adj_kg,
    min(txn_date) filter (where type = '입고') as first_in_date,
    max(txn_date) filter (where type = '입고') as last_in_date,
    min(txn_date) as first_txn_date,
    coalesce(sum(boxes) filter (where kg is null), 0)::integer as nokg_boxes,
    max(txn_date) as last_txn_date
  from t
  group by product_id, mfg_date, box_kg, storage, mk, bk
), ins as (
  select product_id, mk, bk, storage, txn_date, sum(kg) as k
  from t where type = '입고' and kg is not null
  group by product_id, mk, bk, storage, txn_date
), cum as (
  select ins.*, sum(k) over (partition by product_id, mk, bk, storage order by txn_date desc) as c
  from ins
), live as (
  -- 남은 재고가 어느 입고분부터인지: 최근 입고부터 거슬러 더해 잔량을 채우는 가장 이른 입고일
  select a.product_id, a.mk, a.bk, a.storage, min(x.txn_date) as live_in_date
  from agg a
  join cum x on x.product_id = a.product_id and x.mk = a.mk and x.bk = a.bk and x.storage = a.storage
  where a.kg > 0 and x.c - x.k < a.kg
  group by a.product_id, a.mk, a.bk, a.storage
)
select a.product_id, a.mfg_date, a.box_kg, a.storage, a.kg, a.in_kg, a.out_kg, a.adj_kg,
  a.first_in_date, a.last_in_date, a.first_txn_date, a.nokg_boxes, a.last_txn_date, l.live_in_date
from agg a
left join live l on l.product_id = a.product_id and l.mk = a.mk and l.bk = a.bk and l.storage = a.storage;
grant all on factory.stock_lots to service_role;
comment on view factory.stock_lots is '로트(품목 × 제조일자 × 박스 중량 × 입고지) 잔량. kg = 현재 kg, nokg_boxes = 중량을 모르는 박스 잔량(018), last_txn_date = 마지막 기록일';

-- ── 품목별 누적 — 재고 화면의 누적 입고·출고·조정·최신 입고일(재고관리 사용 품목만, 창고 사이 이동 제외) ──
create or replace view factory.stock_product_totals as
select
  t.product_id,
  coalesce(sum(t.kg) filter (where t.type = '입고' and t.kind is distinct from '이동'), 0) as in_kg,
  coalesce(-sum(t.kg) filter (where t.type = '출고' and t.kind is distinct from '이동'), 0) as out_kg,
  coalesce(sum(t.kg) filter (where t.type = '조정'), 0) as adj_kg,
  max(t.txn_date) filter (where t.type = '입고') as last_in_date
from factory.stock_txns t
join factory.products p on p.id = t.product_id and p.stock_tracked
where t.cancelled_at is null
group by t.product_id;
grant all on factory.stock_product_totals to service_role;
comment on view factory.stock_product_totals is '품목별 누적 입고·출고·조정 kg 와 최신 입고일(재고관리 사용 품목, 취소·이동 제외)';

-- ── 재고 화면이 읽는 로트 — 잔량이 있거나 최근에 움직인 로트만, 입고 때 적은 값과 태그를 묶어서 ──
create or replace function factory.stock_live(p_recent_days integer default 90)
returns table (
  product_id uuid, mfg_date date, box_kg numeric, storage text,
  kg numeric, in_kg numeric, out_kg numeric, adj_kg numeric,
  first_in_date date, last_in_date date, first_txn_date date, live_in_date date,
  nokg_boxes integer, last_txn_date date,
  partners text[], tape_colors text[], notes text[], tags text[]
)
language sql
stable
set search_path = factory, pg_temp
as $$
  select l.product_id, l.mfg_date, l.box_kg, l.storage,
    l.kg, l.in_kg, l.out_kg, l.adj_kg,
    l.first_in_date, l.last_in_date, l.first_txn_date, l.live_in_date,
    l.nokg_boxes, l.last_txn_date,
    array(select q.v from (
      select btrim(t.partner) as v, max(t.created_at) as m from factory.stock_txns t
       where t.product_id = l.product_id and t.mfg_date is not distinct from l.mfg_date and t.box_kg is not distinct from l.box_kg
         and t.storage = l.storage and t.cancelled_at is null and t.type = '입고' and btrim(coalesce(t.partner, '')) <> ''
       group by 1) q order by q.m desc) as partners,
    array(select q.v from (
      select btrim(t.tape_color) as v, max(t.created_at) as m from factory.stock_txns t
       where t.product_id = l.product_id and t.mfg_date is not distinct from l.mfg_date and t.box_kg is not distinct from l.box_kg
         and t.storage = l.storage and t.cancelled_at is null and t.type = '입고' and btrim(coalesce(t.tape_color, '')) <> ''
       group by 1) q order by q.m desc) as tape_colors,
    array(select q.v from (
      select btrim(t.lot_note) as v, max(t.created_at) as m from factory.stock_txns t
       where t.product_id = l.product_id and t.mfg_date is not distinct from l.mfg_date and t.box_kg is not distinct from l.box_kg
         and t.storage = l.storage and t.cancelled_at is null and t.type = '입고' and btrim(coalesce(t.lot_note, '')) <> ''
       group by 1) q order by q.m desc) as notes,
    array(select q.v from (
      select btrim(t.tag) as v, max(t.created_at) as m from factory.stock_txns t
       where t.product_id = l.product_id and t.mfg_date is not distinct from l.mfg_date and t.box_kg is not distinct from l.box_kg
         and t.storage = l.storage and t.cancelled_at is null and btrim(coalesce(t.tag, '')) <> ''
       group by 1) q order by q.m desc) as tags
  from factory.stock_lots l
  join factory.products p on p.id = l.product_id and p.stock_tracked
  where l.kg <> 0 or l.nokg_boxes <> 0 or l.last_txn_date >= current_date - coalesce(p_recent_days, 90);
$$;
revoke execute on function factory.stock_live(integer) from public;
grant execute on function factory.stock_live(integer) to service_role;

-- ── 로트에 박스 중량 넣기 — 그 로트의 중량 없는 기록 전부에 kg = 박스 수 × 박스 중량. 바뀐 줄 수를 돌려준다 ──
create or replace function factory.set_lot_box_kg(p_product uuid, p_mfg date, p_storage text, p_box_kg numeric)
returns integer
language plpgsql
set search_path = factory, pg_temp
as $$
declare
  v_storage text := coalesce(nullif(trim(p_storage), ''), '구평');
  v_kg numeric := round(p_box_kg, 2);
  v_n integer;
begin
  if v_kg is null or v_kg <= 0 then raise exception '박스 중량을 0보다 크게 입력하세요.' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('factory.stock:' || p_product::text, 0));
  update factory.stock_txns t set box_kg = v_kg, kg = t.boxes * v_kg
   where t.product_id = p_product and t.mfg_date is not distinct from p_mfg and t.storage = v_storage
     and t.kg is null and t.box_kg is null and t.boxes is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function factory.set_lot_box_kg(uuid, date, text, numeric) from public;
grant execute on function factory.set_lot_box_kg(uuid, date, text, numeric) to service_role;

-- ── 품목 변경 이력 — 016 과 같고, 한꺼번에 바꾸는 함수가 켠 표시(factory.quiet_products)가 있으면 남기지 않는다 ──
create or replace function factory.log_product_change()
returns trigger
language plpgsql
set search_path = factory, pg_temp
as $$
begin
  if coalesce(current_setting('factory.quiet_products', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    insert into factory.product_changes (product_id, sku, name, field, new_value, changed_by)
    values (new.id, new.sku, new.name, '등록',
      nullif(concat_ws(' · ',
        case when new.spec is not null then '규격 ' || new.spec end,
        case when new.cost is not null then '원가 ' || to_char(new.cost, 'FM999,999,999,999') || '원' end,
        case when new.price is not null then '판매가 ' || to_char(new.price, 'FM999,999,999,999') || '원' end), ''),
      new.created_by);
    return new;
  end if;
  insert into factory.product_changes (product_id, sku, name, field, old_value, new_value, changed_by)
  select new.id, new.sku, new.name, v.f, v.o, v.n, new.updated_by
  from (values
    ('sku', old.sku, new.sku),
    ('name', old.name, new.name),
    ('spec', old.spec, new.spec),
    ('origin', old.origin, new.origin),
    ('note', old.note, new.note),
    ('cost', old.cost::text, new.cost::text),
    ('price', old.price::text, new.price::text),
    ('stock_tracked', case when old.stock_tracked then '사용' else '사용안함' end, case when new.stock_tracked then '사용' else '사용안함' end),
    ('box_kg', trim_scale(old.box_kg)::text, trim_scale(new.box_kg)::text)
  ) as v(f, o, n)
  where v.o is distinct from v.n;
  return new;
end;
$$;

-- ── 같은 품목 판정 열쇠 — 화면 코드(app/lib/factory.ts productKey)와 같은 규칙: 품목명·규격·원산지, 공백 정리·대소문자 무시 ──
create or replace function factory.product_key(p_name text, p_spec text, p_origin text)
returns text
language sql
immutable
as $$
  select lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'))) || '|' ||
         lower(btrim(regexp_replace(coalesce(p_spec, ''), '\s+', ' ', 'g'))) || '|' ||
         lower(btrim(regexp_replace(coalesce(p_origin, ''), '\s+', ' ', 'g')));
$$;
revoke execute on function factory.product_key(text, text, text) from public;
grant execute on function factory.product_key(text, text, text) to service_role;

-- ── 품목 한꺼번에 넣기 — 없는 품목(품목명·규격·원산지 기준)만 만든다. 보낸 순서대로 번호(id)를 돌려준다 ──
-- p_rows: [{name, spec, origin, stock_tracked}]. SKU 는 PD-0001… 다음 번호로 자동. 변경 이력은 남기지 않는다.
create or replace function factory.import_products(p_rows jsonb, p_actor text)
returns table (idx integer, id uuid, created boolean)
language plpgsql
set search_path = factory, pg_temp
as $$
#variable_conflict use_column
declare
  v_max integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('factory.products.import', 0));
  perform set_config('factory.quiet_products', '1', true);
  select coalesce(max(substring(p.sku from '^PD-([0-9]+)$')::integer), 0) into v_max
    from factory.products p where p.sku ~ '^PD-[0-9]{1,8}$';

  return query
  with src as (
    select (o.ord - 1)::integer as idx, btrim(regexp_replace(x.name, '\s+', ' ', 'g')) as name,
      nullif(btrim(coalesce(x.spec, '')), '') as spec, nullif(btrim(coalesce(x.origin, '')), '') as origin,
      coalesce(x.stock_tracked, true) as stock_tracked, factory.product_key(x.name, x.spec, x.origin) as k
    from jsonb_array_elements(p_rows) with ordinality as o(e, ord),
      lateral jsonb_to_record(o.e) as x(name text, spec text, origin text, stock_tracked boolean)
    where btrim(coalesce(x.name, '')) <> ''
  ), have as (
    select distinct on (factory.product_key(p.name, p.spec, p.origin))
      factory.product_key(p.name, p.spec, p.origin) as k, p.id as pid
    from factory.products p
    order by factory.product_key(p.name, p.spec, p.origin), p.created_at, p.id
  ), fresh as (
    select distinct on (s.k) s.k, s.name, s.spec, s.origin, s.stock_tracked
    from src s where not exists (select 1 from have h where h.k = s.k)
    order by s.k, s.idx
  ), numbered as (
    select f.*, v_max + row_number() over (order by f.k) as no from fresh f
  ), ins as (
    insert into factory.products (sku, name, spec, origin, stock_tracked, created_by, updated_by)
    select 'PD-' || case when n.no < 10000 then lpad(n.no::text, 4, '0') else n.no::text end, n.name, n.spec, n.origin, n.stock_tracked, p_actor, p_actor
    from numbered n
    returning products.id as pid, factory.product_key(products.name, products.spec, products.origin) as k
  )
  select s.idx, coalesce(h.pid, i.pid), (h.pid is null)
  from src s left join have h on h.k = s.k left join ins i on i.k = s.k
  order by s.idx;
end;
$$;
revoke execute on function factory.import_products(jsonb, text) from public;
grant execute on function factory.import_products(jsonb, text) to service_role;

-- ── 재고관리 사용/사용안함을 여러 품목에 — p_ids 가 비면(null) 전체. 바뀐 품목 수를 돌려준다 ──
-- 20개까지는 품목마다 변경 이력을 남기고, 그보다 많으면 남기지 않는다(히스토리가 그 줄로 덮인다).
create or replace function factory.set_products_tracked(p_ids uuid[], p_tracked boolean, p_actor text)
returns integer
language plpgsql
set search_path = factory, pg_temp
as $$
declare
  v_n integer;
begin
  if p_tracked is null then raise exception '사용 여부가 없습니다.' using errcode = 'P0001'; end if;
  select count(*) into v_n from factory.products p
   where p.stock_tracked is distinct from p_tracked and (p_ids is null or p.id = any(p_ids));
  if v_n = 0 then return 0; end if;
  if v_n > 20 then perform set_config('factory.quiet_products', '1', true); end if;
  update factory.products p set stock_tracked = p_tracked, updated_at = now(), updated_by = p_actor
   where p.stock_tracked is distinct from p_tracked and (p_ids is null or p.id = any(p_ids));
  get diagnostics v_n = row_count;
  perform set_config('factory.quiet_products', '', true);
  return v_n;
end;
$$;
revoke execute on function factory.set_products_tracked(uuid[], boolean, text) from public;
grant execute on function factory.set_products_tracked(uuid[], boolean, text) to service_role;

-- ── 옮긴 기록 넣기 — 017 과 같고 중량 없는 줄(kg 없음 + 박스 수)을 받는다 ──
create or replace function factory.import_stock_txns(p_rows jsonb, p_source text, p_batch uuid, p_actor text)
returns integer
language plpgsql
set search_path = factory, pg_temp
as $$
declare
  v_n integer;
begin
  if coalesce(trim(p_source), '') = '' then raise exception '출처가 없습니다.' using errcode = 'P0001'; end if;
  if p_batch is null then raise exception '묶음 번호가 없습니다.' using errcode = 'P0001'; end if;
  if exists (select 1 from factory.stock_txns where batch_id = p_batch) then return 0; end if;

  insert into factory.stock_txns (batch_id, product_id, txn_date, type, mfg_date, kg, box_kg, boxes, partner, memo, tape_color,
    kind, storage, lot_note, tag, source, created_by)
  select p_batch, x.product_id, x.txn_date, x.type, x.mfg_date, x.kg, case when x.kg is null then null else x.box_kg end, x.boxes,
    nullif(trim(x.partner), ''), nullif(trim(x.memo), ''),
    nullif(trim(x.tape_color), ''), nullif(trim(x.kind), ''), coalesce(nullif(trim(x.storage), ''), '구평'), nullif(trim(x.lot_note), ''),
    nullif(trim(x.tag), ''), trim(p_source), p_actor
  from jsonb_to_recordset(p_rows) as x(
    product_id uuid, txn_date date, type text, mfg_date date, kg numeric, box_kg numeric, boxes integer,
    partner text, memo text, tape_color text, kind text, storage text, lot_note text, tag text)
  where (x.kg is not null and x.kg <> 0) or (x.kg is null and x.boxes is not null and x.boxes <> 0);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function factory.import_stock_txns(jsonb, text, uuid, text) from public;
grant execute on function factory.import_stock_txns(jsonb, text, uuid, text) to service_role;

notify pgrst, 'reload schema';

-- 확인: ready 가 3 이면 뷰의 새 열 2개와 stock_live 함수가 생겼다
select
  (select count(*) from information_schema.columns
    where table_schema = 'factory' and table_name = 'stock_lots' and column_name in ('nokg_boxes', 'last_txn_date'))
  + (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'factory' and p.proname = 'stock_live') as ready;
