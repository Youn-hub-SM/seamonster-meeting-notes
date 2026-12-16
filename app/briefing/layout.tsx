// 종합 리포트 — 전역 좌측 사이드바(AppShell)가 네비 담당. 본문 여백·폭은 다른 화면과 같이 .b2b-main 이 담당(notice·guide 와 같은 래퍼).
//  이 래퍼가 없어 본문이 사이드바와 화면 맨 아래에 붙어 있었다(2026-12-16 대표: "마지막에 잘려서 뭔가 안 나온 듯한 모습").
export default function BriefingLayout({ children }: { children: React.ReactNode }) {
  return <div className="b2b-main">{children}</div>;
}
