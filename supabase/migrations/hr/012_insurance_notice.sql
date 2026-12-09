-- hr/012 보험료 고지 기준 — 고용보험 월평균보수 · 장기요양 제외 · 직접 넣는 항목은 과세 (2026-12-09)
--
-- ■ 왜
--   2026년 10월 급여대장(실제 지급분)과 견줘 보니 세 가지가 달랐다.
--   ① 고용보험: 대장은 공단이 고지한 금액(월평균보수 × 요율)을 그대로 뗀다. 프로그램은 그달 과세 급여 × 요율이었다.
--   ② 장기요양: 외국인 근로자 가운데 장기요양 가입 제외를 신청한 사람은 건강보험만 낸다. 프로그램에는 그 구분이 없었다.
--   ③ 비과세: 대장은 매달 모든 지급액을 과세로 보고 소득세를 뗀다(비과세는 연말정산 때 한꺼번에 반영).
--      프로그램은 식대·자가운전보조금·보육수당을 비과세로 빼고 계산했다.
-- ■ 무엇을
--   ① hr.employees.employ_base — 고용보험 월평균보수(공단 고지). 보험 기준이 '공단 고지'이고 이 값이 있으면 이 값 × 요율로 계산한다.
--      비어 있으면(0) 지금처럼 그달 과세 급여로 계산한다 — 적용만 해서는 금액이 바뀌지 않는다.
--   ② hr.employees.ins_ltc — 장기요양 가입. false 면 건강보험만 뗀다. 기본값 true — 적용만 해서는 금액이 바뀌지 않는다.
--   ③ hr.pay_items — 지급 항목의 구분을 모두 '과세'로 한 번 바꾼다. 작성 중인 달의 소득세가 이 기준으로 다시 계산된다(확정한 달은 그대로).
--      한 번만 한다(이력 hr.audit_log 에 표시를 남긴다) — 뒤에 화면에서 비과세로 되돌린 항목을 다시 돌려도 건드리지 않는다.
-- ■ 미적용이면
--   직원 정보의 두 칸(고용보험 월평균보수·장기요양)은 비워 두면 저장되고, 값을 넣으면 'DB 준비 전(hr/012)'으로 거절된다.
--   급여 계산은 지금과 같다.
--
-- 이 번호열은 hr 스키마 밖을 건드리지 않는다. 적용: Supabase SQL Editor 에 이 파일 하나를 붙여넣고 Run. 멱등 — 재실행 안전. hr/011 다음.

alter table hr.employees add column if not exists employ_base integer not null default 0;
alter table hr.employees add column if not exists ins_ltc boolean not null default true;
comment on column hr.employees.employ_base is '고용보험 월평균보수(공단 고지). 0 = 그달 과세 급여로 계산';
comment on column hr.employees.ins_ltc is '장기요양 가입. false = 건강보험만(외국인 근로자의 장기요양 가입 제외 등)';

do $$
begin
  if not exists (select 1 from hr.audit_log where action = 'migration_012_items_taxable') then
    with changed as (
      update hr.pay_items set tax = 'taxable', updated_by = 'hr/012', updated_at = now()
       where kind = 'pay' and tax <> 'taxable'
      returning name
    )
    insert into hr.audit_log (actor, action, target_type, detail)
    select 'hr/012', 'migration_012_items_taxable', 'pay_items',
           jsonb_build_object('items', coalesce((select jsonb_agg(name order by name) from changed), '[]'::jsonb));
  end if;
end $$;

notify pgrst, 'reload schema';
