// 급여 창에서 막혔을 때 알리는 글 — 첫 줄은 할 일, 둘째 줄은 그것을 하는 곳(메뉴 > 고를 것 > 버튼).
//  2026-12-17 대표: "단순 알림이 아니라 어디서 뭘 해라라고 알려줘. '근무대장 확정 취소를 해주세요 / 설정 > 근무대장 > 취소' 이런 식".
//  화면(Btn 의 why·잠긴 칸의 토스트·경고 띠)과 서버(409 응답)가 같은 글을 쓴다. 메뉴·버튼 이름을 바꾸면 여기도 함께 고친다.
//  줄바꿈은 토스트·오류 띠가 그대로 보여 준다(hr.css). 표 칸처럼 한 줄뿐인 곳에는 oneLine() 으로 넣는다.
//  다른 화면이나 다른 버튼에서 풀어야 하는 것만 여기 둔다 — 같은 창의 칸을 고르라는 글("직원을 먼저 골라 주세요")은 그 화면에 그대로 둔다.

export const tell = (todo: string, ...where: string[]): string => `${todo}\n${where.filter(Boolean).join(" > ")}`;
export const oneLine = (text: string): string => text.replace(/\n/g, " — ");

// "2026-11" → "11월". 달을 모르는 곳(DB 가 거절한 문장을 바꿀 때)은 "그 달"
const monthWord = (month?: string): string => (month && /^\d{4}-\d{2}$/.test(month) ? `${Number(month.slice(5))}월` : "그 달");

export const HR_TELL = {
  // 근무대장을 확정해야 급여를 고치고 저장한다
  closeWork: (month?: string) => tell("근무대장 확정을 먼저 해 주세요", "근무대장", monthWord(month), "근무대장 확정"),
  // 확정한 달의 근무대장은 확정을 취소해야 고친다
  openWork: (month?: string) => tell("근무대장 확정을 먼저 취소해 주세요", "근무대장", monthWord(month), "확정 취소"),
  // 급여를 확정한 달은 급여 확정부터 취소한다(그 뒤에야 근무대장 확정을 취소할 수 있다)
  //  [급여] 메뉴는 이번 달·첫 사업장으로 열린다 — 달(과 사업장이 여럿이면 사업장)을 그 달로 바꿔야 [확정 취소]가 보인다.
  //  2026-12-17 대표 "급여 확정 취소는 못하는데?": 글만 보고 [급여]를 열면 다른 달이 떠 버튼이 없었다 → 달·사업장을 고르라고 적고, 화면에는 그 달로 바로 가는 [급여로]를 둔다.
  openPay: (month?: string, wpName = "") => tell("급여 확정을 먼저 취소해 주세요", "급여", `달을 ${monthWord(month)}로`, wpName && `사업장을 ${wpName}로`, "확정 취소"),
  openBoth: (month?: string, wpName = "") => `급여 확정과 근무대장 확정을 차례로 취소해 주세요\n${["급여", `달을 ${monthWord(month)}로`, wpName && `사업장을 ${wpName}로`, "확정 취소"].filter(Boolean).join(" > ")}\n근무대장 > ${monthWord(month)} > 확정 취소`,
  // 근무대장 확정을 막는 '입력 전'
  fillWork: (days: number, who = "") => tell(`시급제 직원의 근무 기록 ${days}일을 먼저 입력해 주세요${who ? `(${who})` : ""}`, "근무대장", "입력 전이 있는 직원", "날짜마다 입력", "변경 저장"),
  // 이체 파일·엑셀은 저장한 급여로 만든다
  savePay: (month?: string) => tell("급여를 먼저 저장해 주세요", "급여", monthWord(month), "변경 저장"),
  addWorkplace: tell("사업장을 먼저 등록해 주세요", "사업장", "사업장 등록"),
  addEmployee: tell("직원을 먼저 등록해 주세요", "인사대장", "직원 등록"),
  addRrn: tell("주민등록번호를 먼저 넣어 주세요", "인사대장", "직원", "정보 수정", "주민등록번호"),
};

// DB 함수가 거절하며 주는 문장(hr/003·010 에 적힌 그대로)을 같은 안내로 바꾼다 — 문장만 고치려고 마이그레이션을 내지 않는다.
//  모르는 문장은 그대로 돌려준다.
export function placed(message: string, month?: string): string {
  if (message.startsWith("확정된 급여입니다") || message.startsWith("급여가 확정된 달입니다")) return HR_TELL.openPay(month);
  if (message.startsWith("근무대장이 확정된 달입니다")) return HR_TELL.openWork(month);
  return message;
}
