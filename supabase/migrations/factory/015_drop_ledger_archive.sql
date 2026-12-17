-- 파도소리 — 옛 재고장 보관 표(014)를 걷는다 (2026-12-11 대표 재지시)
--
-- 대표: "과거 재고장의 역할을 지금 pdsr.kr 이 한다. 예전 엑셀 형태를 유지할 필요가 없고,
--        과거 재고장이 아니라 과거의 '기록'이 포함돼야 한다 — 데이터를 이어가야 하니까."
-- → 엑셀 시트를 그대로 넣어 두는 보관 표는 쓰지 않는다. 과거는 입고·출고·조정 기록으로 바꿔 원장(stock_txns)에 넣는다(별도 작업).
-- 014 가 만든 것만 지운다. 지금 재고·기록(stock_txns)과 다른 표는 건드리지 않는다. 여러 번 돌려도 된다.

drop view if exists factory.ledger_outs;
drop function if exists factory.replace_ledger_sheet(jsonb, jsonb, text);
drop table if exists factory.ledger_rows;
drop table if exists factory.ledger_sheets;

notify pgrst, 'reload schema';
