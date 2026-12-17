"use client";

// 급여·연차 창의 업데이트 알림 — 고친 날이 바뀌면 왼쪽 위 이름 옆에 파란 점과 "업데이트" 가 작게 붙는다(날짜는 보이지 않는다). 누르면 사라진다.
//  날짜는 updates-data.ts 에만 있다. '봤음'은 이 브라우저에만 적는다(localStorage) — DB·서버를 쓰지 않는다.

import { useEffect, useState } from "react";
import { HR_UPDATED_ON } from "./updates-data";

const SEEN_KEY = "hr_updated_seen";

export default function HrUpdates() {
  const [show, setShow] = useState(false);   // 서버 그림과 같게 처음엔 숨긴다

  useEffect(() => {
    try { setShow(window.localStorage.getItem(SEEN_KEY) !== HR_UPDATED_ON); } catch { setShow(true); }
  }, []);

  if (!show) return null;

  function close() {
    setShow(false);
    try { window.localStorage.setItem(SEEN_KEY, HR_UPDATED_ON); } catch { /* 저장을 못 하면 다음에 다시 뜬다 */ }
  }

  const [, m, d] = HR_UPDATED_ON.split("-");
  return (
    <button type="button" className="hr-upd-tip" aria-label={`${Number(m)}월 ${Number(d)}일 업데이트`} onClick={close}>
      업데이트
    </button>
  );
}
