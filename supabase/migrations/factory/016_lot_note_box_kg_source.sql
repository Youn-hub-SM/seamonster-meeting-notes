-- factory/016 적요 칸 · 품목 기본 박스 중량 · 재고장 이관 표시 (2026-12-11 대표: "과거 재고장의 역할을 지금 pdsr.kr 이 한다 — 권장대로 진행")
-- ■ stock_txns.lot_note: 적요(입고 줄마다 적는 선택 칸 — 등급·가공 상태·용도). 로트 구분에는 쓰지 않는다.
--   post_stock_txns 가 받아 저장한다(013 과 같고 열 하나만 추가). 적용 전에는 화면이 보내도 옛 함수가 그 값을 버린다.
-- ■ products.box_kg: 품목의 기본 박스 중량(kg). 입고 창이 박스 중량 칸을 이 값으로 채운다(고칠 수 있다). 로트·재고 계산에는 쓰지 않는다.
--   바꾼 값은 품목 변경 이력(log_product_change)에 남는다.
-- ■ stock_txns.source: 이 기록이 어디서 왔는지. 비어 있으면 화면에서 적은 기록, '재고장' = 엑셀 재고장에서 옮긴 과거 기록.
--   import_stock_txns: 옮긴 기록을 한 묶음씩 그대로 넣는다(잔량 검사 없이 — 과거 사실을 옮기는 것이라 그 주의 재고장 수량이 기준이다).
--   같은 묶음 번호를 다시 보내면 넣지 않는다. 되돌리기: delete from factory.stock_txns where source = '재고장';
-- ■ 적용 전에도 화면은 돈다(적요·기본 박스 중량 칸만 저장되지 않는다). 멱등 — 재실행 안전. public 은 건드리지 않는다.
--
-- 적용: 이 파일의 **내용 전체**를 Supabase Dashboard > SQL Editor 새 쿼리 창에 붙여넣고 Run(선택 영역 없이). 013 을 먼저 적용해야 한다.

alter table factory.stock_txns add column if not exists lot_note text;
comment on column factory.stock_txns.lot_note is '적요(입고 때 적는 선택 칸 — 등급·가공 상태·용도). 로트 구분에는 쓰지 않는다';
alter table factory.stock_txns add column if not exists source text;
comment on column factory.stock_txns.source is '기록의 출처. 비어 있으면 화면에서 적은 기록, 재고장 = 엑셀 재고장에서 옮긴 과거 기록';
create index if not exists factory_stock_txns_source_idx on factory.stock_txns (source) where source is not null;

alter table factory.products add column if not exists box_kg numeric(10,3);
comment on column factory.products.box_kg is '기본 박스 중량(kg). 입고 창이 박스 중량 칸을 이 값으로 채운다. 재고 계산에는 쓰지 않는다';

-- ── 품목 변경 이력 — 006 과 같고 기본 박스 중량(box_kg) 변경도 남긴다 ──
create or replace function factory.log_product_change()
returns trigger
language plpgsql
set search_path = factory, pg_temp
as $$
begin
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

-- ── 기록 저장 — 013 과 같고 적요(lot_note)만 더 받는다 ──
create or replace function factory.post_stock_txns(p_rows jsonb, p_actor text, p_batch uuid)
returns setof factory.stock_txns
language plpgsql
set search_path = factory, pg_temp
as $$
declare
  v_batch uuid := coalesce(p_batch, gen_random_uuid());
  r record;
  v_bal numeric;
  v_kg numeric;
  v_target numeric;
  v_delta numeric;
  v_name text;
  v_storage text;
  v_kind text;
  v_out factory.stock_txns;
begin
  perform pg_advisory_xact_lock(hashtextextended('factory.stock:' || s.pid, 0))
    from (select distinct (e->>'product_id')::uuid::text as pid from jsonb_array_elements(p_rows) e order by 1) s;

  if exists (select 1 from factory.stock_txns where batch_id = v_batch) then
    return query select * from factory.stock_txns where batch_id = v_batch order by created_at;
    return;
  end if;

  for r in
    select * from jsonb_to_recordset(p_rows) as x(
      product_id uuid, type text, txn_date date, mfg_date date,
      kg numeric, box_kg numeric, boxes integer, target_kg numeric, target integer, partner text, memo text, tape_color text,
      kind text, storage text, unit_price numeric, move_id uuid, vessel text, lot_note text)
  loop
    v_storage := coalesce(nullif(trim(r.storage), ''), '구평');
    v_kind := nullif(trim(r.kind), '');
    select coalesce(sum(t.kg), 0) into v_bal from factory.stock_txns t
      where t.product_id = r.product_id and t.mfg_date is not distinct from r.mfg_date
        and t.box_kg is not distinct from r.box_kg and t.storage = v_storage and t.cancelled_at is null;
    select p.name into v_name from factory.products p where p.id = r.product_id;
    v_kg := coalesce(r.kg, case when r.boxes is not null and r.box_kg is not null then abs(r.boxes) * r.box_kg end);

    if r.type = '입고' then
      if coalesce(v_kg, 0) <= 0 then raise exception '입고 kg 을 입력하세요.' using errcode = 'P0001'; end if;
      if v_kind is not null and v_kind not in ('매입', '생산', '반품', '이동') then raise exception '구분이 올바르지 않습니다: %', v_kind using errcode = 'P0001'; end if;
      v_delta := v_kg;
    elsif r.type = '출고' then
      if coalesce(v_kg, 0) <= 0 then raise exception '출고 kg 을 입력하세요.' using errcode = 'P0001'; end if;
      if v_kind is not null and v_kind not in ('매출', '현장투입', '이동') then raise exception '구분이 올바르지 않습니다: %', v_kind using errcode = 'P0001'; end if;
      if v_bal < v_kg then
        raise exception '%', format('%s (제조 %s%s%s) 재고 %skg보다 많이 출고할 수 없습니다.',
          v_name, coalesce(to_char(r.mfg_date, 'YYYY-MM-DD'), '미상'),
          case when r.box_kg is not null then ' · ' || trim_scale(r.box_kg) || 'kg박스' else '' end,
          case when v_storage <> '구평' then ' · ' || v_storage else '' end, trim_scale(v_bal))
          using errcode = 'P0001';
      end if;
      v_delta := -v_kg;
    elsif r.type = '조정' then
      v_kind := null;
      v_target := coalesce(r.target_kg, case when r.target is not null and r.box_kg is not null then r.target * r.box_kg end);
      if v_target is null or v_target < 0 then raise exception '실사 kg 을 0 이상으로 입력하세요.' using errcode = 'P0001'; end if;
      v_delta := v_target - v_bal;
      if v_delta = 0 then continue; end if;
    else
      raise exception '유형이 올바르지 않습니다: %', r.type using errcode = 'P0001';
    end if;

    insert into factory.stock_txns (batch_id, product_id, txn_date, type, mfg_date, kg, box_kg, boxes, target_kg, partner, memo, tape_color,
      kind, storage, unit_price, move_id, vessel, lot_note, created_by)
    values (v_batch, r.product_id, r.txn_date, r.type, r.mfg_date, v_delta, r.box_kg,
      case when r.boxes is null then null when r.type = '출고' then -abs(r.boxes) when r.type = '입고' then abs(r.boxes) else r.boxes end,
      case when r.type = '조정' then v_target end, r.partner, r.memo, nullif(trim(r.tape_color), ''),
      v_kind, v_storage, case when r.type = '조정' then null else r.unit_price end, case when v_kind = '이동' then r.move_id end,
      case when r.type = '입고' then nullif(trim(r.vessel), '') end,
      case when r.type = '입고' then nullif(trim(r.lot_note), '') end, p_actor)
    returning * into v_out;
    return next v_out;
  end loop;
  return;
end;
$$;

revoke execute on function factory.post_stock_txns(jsonb, text, uuid) from public;
grant execute on function factory.post_stock_txns(jsonb, text, uuid) to service_role;

-- ── 옮긴 기록 넣기 — 한 묶음(p_batch)을 그대로 넣는다. kg 은 부호 있는 값(입고 +, 출고 −, 조정 ±) ──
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
    kind, storage, lot_note, source, created_by)
  select p_batch, x.product_id, x.txn_date, x.type, x.mfg_date, x.kg, x.box_kg, x.boxes, nullif(trim(x.partner), ''), nullif(trim(x.memo), ''),
    nullif(trim(x.tape_color), ''), nullif(trim(x.kind), ''), coalesce(nullif(trim(x.storage), ''), '구평'), nullif(trim(x.lot_note), ''), trim(p_source), p_actor
  from jsonb_to_recordset(p_rows) as x(
    product_id uuid, txn_date date, type text, mfg_date date, kg numeric, box_kg numeric, boxes integer,
    partner text, memo text, tape_color text, kind text, storage text, lot_note text)
  where x.kg is not null and x.kg <> 0;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke execute on function factory.import_stock_txns(jsonb, text, uuid, text) from public;
grant execute on function factory.import_stock_txns(jsonb, text, uuid, text) to service_role;

notify pgrst, 'reload schema';

-- 확인: 3 이면 열 세 개가 다 생겼다
select count(*) as created from information_schema.columns
 where table_schema = 'factory' and ((table_name = 'stock_txns' and column_name in ('lot_note', 'source')) or (table_name = 'products' and column_name = 'box_kg'));
