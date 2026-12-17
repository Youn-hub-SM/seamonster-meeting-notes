"use client";

// 급여 창의 버튼 — 지금 누를 수 없을 때도 눌리고, 무엇을 먼저 해야 하는지 토스트로 알린다(2026-12-10 대표: "버튼이 눌러지지 않을 땐 토스트 안내").
//  why  = 지금 누를 수 없는 까닭. 비어 있으면 보통 버튼이다. 문장은 먼저 할 일("근무대장 확정을 먼저 해 주세요")이나 없는 것("바뀐 내용이 없습니다").
//         여럿이면 먼저 풀어야 하는 것부터: why={(gate && "…") || (rows.length === 0 && "…")}
//         다른 화면이나 다른 버튼에서 풀어야 하면 어디서 누르는지를 둘째 줄에 적는다 — app/lib/hr-tell.ts 의 글을 쓴다
//         (2026-12-17 대표: "단순 알림이 아니라 어디서 뭘 해라라고 알려줘").
//  busy = 처리·불러오는 중. 곧 풀리므로 진짜 disabled 로 두고 토스트를 띄우지 않는다.
//  모양은 꺼진 버튼과 같다(hr.css .hr-btn-off). disabled 대신 aria-disabled 를 쓴다 — disabled 인 버튼은 눌러도 아무 일이 일어나지 않는다.

import type { ButtonHTMLAttributes } from "react";
import { useToast } from "@/app/components/Feedback";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled" | "type"> & { why?: string | false | null; busy?: boolean };

export default function Btn({ why, busy, onClick, className, children, ...rest }: Props) {
  const toast = useToast();
  const blocked = !busy && !!why;
  return (
    <button type="button" {...rest} className={blocked ? `${className || ""} hr-btn-off` : className} disabled={busy}
      aria-disabled={blocked || undefined} onClick={blocked ? () => toast.info(why) : onClick}>
      {children}
    </button>
  );
}
