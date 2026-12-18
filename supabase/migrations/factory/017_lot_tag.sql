-- factory/017 태그 칸 (2026-12-17 대표: "급식 씨몬 수출은 태그로 넣기로 하자")
-- ■ stock_txns.tag: 로트에 붙는 꼬리표(급식·씨몬·수출). 엑셀 재고장의 급식·씨몬·수출 시트가 하던 일을 대신한다.
--   창고(입고지)도 로트 구분도 아니다 — 같은 로트(품목 × 제조일자 × 박스 중량 × 입고지)는 한 줄로 남고 꼬리표만 붙는다.
--   고를 수 있는 값은 화면 코드(app/lib/factory.ts LOT_TAGS)가 정한다. DB 는 적힌 글자를 그대로 둔다.
-- ■ post_stock_txns: 016 과 같고 tag 를 더 받는다. 입고 줄은 적은 태그를, 태그를 적지 않은 줄(출고·조정 포함)은
--   그 로트에 이미 붙은 태그를 따라간다 — 히스토리에서 태그로 걸러 흐름을 볼 수 있다.
-- ■ set_lot_tag: 이미 있는 로트의 태그를 바꾸거나 뗀다(그 로트의 취소 안 된 기록 전부). 수량은 건드리지 않는다.
-- ■ import_stock_txns: 016 과 같고 tag 를 더 받는다(재고장에서 옮기는 과거 기록).
-- ■ 적용 전에도 화면은 돈다(태그 칸이 보이지 않을 뿐). 멱등 — 재실행 안전. public 은 건드리지 않는다.
--
-- 적용: 이 파일의 **내용 전체**를 Supabase Dashboard > SQL Editor 새 쿼리 창에 붙여넣고 Run(선택 영역 없이). 016 을 먼저 적용해야 한다.

alter table factory.stock_txns add column if not exists tag text;
comment on column factory.stock_txns.tag is '로트 꼬리표(급식·씨몬·수출 — 엑셀 재고장의 급식·씨몬·수출 시트). 비어 있으면 일반 재고. 창고·로트 구분에는 쓰지 않는다';
create index if not exists factory_stock_txns_tag_idx on factory.stock_txns (tag) where tag is not null;

-- ── 기록 저장 — 016 과 같고 태그(tag)만 더 받는다 ──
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
  v_tag text;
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
      kind text, storage text, unit_price numeric, move_id uuid, vessel text, lot_note text, tag text)
  loop
    v_storage := coalesce(nullif(trim(r.storage), ''), '구평');
    v_kind := nullif(trim(r.kind), '');
    select coalesce(sum(t.kg), 0) into v_bal from factory.stock_txns t
      where t.product_id = r.product_id and t.mfg_date is not distinct from r.mfg_date
        and t.box_kg is not distinct from r.box_kg and t.storage = v_storage and t.cancelled_at is null;
    select p.name into v_name from factory.products p where p.id = r.product_id;
    v_kg := coalesce(r.kg, case when r.boxes is not null and r.box_kg is not null then abs(r.boxes) * r.box_kg end);

    -- 태그 — 적은 값이 먼저, 없으면 그 로트에 가장 최근에 붙은 태그
    v_tag := nullif(trim(r.tag), '');
    if v_tag is null then
      select t.tag into v_tag from factory.stock_txns t
        where t.product_id = r.product_id and t.mfg_date is not distinct from r.mfg_date
          and t.box_kg is not distinct from r.box_kg and t.storage = v_storage and t.cancelled_at is null and t.tag is not null
        order by t.created_at desc limit 1;
    end if;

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
      kind, storage, unit_price, move_id, vessel, lot_note, tag, created_by)
    values (v_batch, r.product_id, r.txn_date, r.type, r.mfg_date, v_delta, r.box_kg,
      case when r.boxes is null then null when r.type = '출고' then -abs(r.boxes) when r.type = '입고' then abs(r.boxes) else r.boxes end,
      case when r.type = '조정' then v_target end, r.partner, r.memo, nullif(trim(r.tape_color), ''),
      v_kind, v_storage, case when r.type = '조정' then null else r.unit_price end, case when v_kind = '이동' then r.move_id end,
      case when r.type = '입고' then nullif(trim(r.vessel), '') end,
      case when r.type = '입고' then nullif(trim(r.lot_note), '') end, v_tag, p_actor)
    returning * into v_out;
    return next v_out;
  end loop;
  return;
end;
$$;

revoke execute on function factory.post_stock_txns(jsonb, text, uuid) from public;
grant execute on function factory.post_stock_txns(jsonb, text, uuid) to service_role;

-- ── 로트 태그 바꾸기 — 그 로트의 취소 안 된 기록 전부에 같은 태그를 붙인다(p_tag 가 비면 뗀다). 바뀐 줄 수를 돌려준다 ──
create or replace function factory.set_lot_tag(p_product uuid, p_mfg date, p_box_kg numeric, p_storage text, p_tag text)
returns integer
language plpgsql
set search_path = factory, pg_temp
as $$
declare
  v_storage text := coalesce(nullif(trim(p_storage), ''), '구평');
  v_tag text := nullif(trim(p_tag), '');
  v_n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('factory.stock:' || p_product::text, 0));
  update factory.stock_txns t set tag = v_tag
   where t.product_id = p_product and t.mfg_date is not distinct from p_mfg
     and t.box_kg is not distinct from p_box_kg and t.storage = v_storage and t.cancelled_at is null
     and t.tag is distinct from v_tag;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke execute on function factory.set_lot_tag(uuid, date, numeric, text, text) from public;
grant execute on function factory.set_lot_tag(uuid, date, numeric, text, text) to service_role;

-- ── 옮긴 기록 넣기 — 016 과 같고 태그(tag)만 더 받는다 ──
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
  select p_batch, x.product_id, x.txn_date, x.type, x.mfg_date, x.kg, x.box_kg, x.boxes, nullif(trim(x.partner), ''), nullif(trim(x.memo), ''),
    nullif(trim(x.tape_color), ''), nullif(trim(x.kind), ''), coalesce(nullif(trim(x.storage), ''), '구평'), nullif(trim(x.lot_note), ''),
    nullif(trim(x.tag), ''), trim(p_source), p_actor
  from jsonb_to_recordset(p_rows) as x(
    product_id uuid, txn_date date, type text, mfg_date date, kg numeric, box_kg numeric, boxes integer,
    partner text, memo text, tape_color text, kind text, storage text, lot_note text, tag text)
  where x.kg is not null and x.kg <> 0;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke execute on function factory.import_stock_txns(jsonb, text, uuid, text) from public;
grant execute on function factory.import_stock_txns(jsonb, text, uuid, text) to service_role;

notify pgrst, 'reload schema';

-- 확인: 1 이면 열이 생겼다
select count(*) as created from information_schema.columns
 where table_schema = 'factory' and table_name = 'stock_txns' and column_name = 'tag';
