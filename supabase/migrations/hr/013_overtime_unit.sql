-- hr/013 연장 단위 — 세콤 기록에서 퇴근 뒤 남은 시간을 연장으로 넣을 때 끊는 단위(분) (2026-12-17)
--
-- ■ 왜
--   2026-12-17 대표: "연장 수당이 0.5시간 단위로만 돼. 이 건 나중에 문제가 될 수 있으니, 설정하는 칸을 따로 만들어줘."
--   지금까지는 퇴근 뒤 남은 날을 '확인할 줄'로만 띄우고, 연장으로 넣으려면 퇴근 시각을 손으로 고쳤다(단위가 없었다).
-- ■ 무엇을
--   hr.punch_settings.overtime_unit — 연장을 끊는 단위(분). 기본 30 = 0.5시간 단위(47분 남음 → 30분, 65분 → 60분). 1 = 찍힌 대로.
--   세콤 기록 넣기의 확인할 줄에서 [연장 …]을 누르면 퇴근 시각이 '정해진 퇴근 + 단위로 끊은 연장'으로 들어간다.
--   남아 있었다고 저절로 연장이 되지는 않는다 — 기본 처리는 지금처럼 정해진 퇴근 시각이다.
-- ■ 미적용이면
--   연장 단위는 30분으로 돈다(화면의 [연장 …]도 30분 단위로 나온다). 단위를 30분이 아닌 값으로 저장하면 'DB 준비 전(hr/013)'으로 거절된다.
--   이미 넣은 근무대장과 급여는 달라지지 않는다.
--
-- 이 번호열은 hr 스키마 밖을 건드리지 않는다. 적용: Supabase SQL Editor 에 이 파일 하나를 붙여넣고 Run. 멱등 — 재실행 안전. hr/012 다음.

alter table hr.punch_settings add column if not exists overtime_unit integer not null default 30;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'punch_settings_overtime_unit_check' and conrelid = 'hr.punch_settings'::regclass) then
    alter table hr.punch_settings add constraint punch_settings_overtime_unit_check check (overtime_unit between 1 and 120);
  end if;
end $$;
comment on column hr.punch_settings.overtime_unit is '연장을 끊는 단위(분). 30 = 0.5시간 단위, 1 = 찍힌 대로';

notify pgrst, 'reload schema';
