import "../b2b/b2b.css";
import "./sales.css"; // 매출 화면 전용(.sales-*) — 업로드 화면의 완료 줄·리포트 진행 표시

// 매출 — 전역 사이드바(AppShell)가 네비 담당. 스타일 로드 + 본문 래퍼만.
export default function SalesLayout({ children }: { children: React.ReactNode }) {
  return <div className="b2b-main">{children}</div>;
}
