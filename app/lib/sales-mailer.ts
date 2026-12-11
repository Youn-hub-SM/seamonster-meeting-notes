// 매출 리포트 메일 발송 — nodemailer(SMTP). 서버 전용. 호출: /api/sales/report/send(일일·주간 매출 리포트) ·
//  analyst.ts sendReport(종합 리포트, 2026-10-13 — opts.timeoutMs 로 상한을 건다).
import nodemailer from "nodemailer";

export function defaultRecipients(): string[] {
  return (process.env.SALES_MAIL_TO || "").split(",").map((s) => s.trim()).filter(Boolean);
}

// 베타(미리보기)·로컬에서 보내는 리포트 메일은 시험 주소 한 곳으로만 간다(2026-12-11 대표: "테스트 하려거든 … 로 보내").
//  환경변수 REPORT_TEST_MAIL_TO 에 주소를 두면 받는 사람 목록을 그 주소 하나로 바꾸고 제목 앞에 [베타]를 붙인다.
//  운영(VERCEL_ENV=production)에서는 값이 있어도 무시한다 — 실수로 운영에 등록돼도 팀 메일이 끊기지 않게.
//  이 파일의 sendSalesMail 을 거치는 메일 전부(일일·주간 매출 리포트, 종합 리포트)에 적용된다.
export function testMailTo(): string {
  return process.env.VERCEL_ENV === "production" ? "" : (process.env.REPORT_TEST_MAIL_TO || "").trim();
}
/** 실제로 메일이 가는 주소 — 시험 주소가 있으면 그 하나, 없으면 받은 목록 그대로. */
export function actualRecipients(to: string[]): string[] {
  const t = testMailTo();
  return t && to.length ? [t] : to;
}

// opts.timeoutMs: SMTP 연결·인사·소켓 대기 상한(ms). 없으면 nodemailer 기본값 그대로(매출 리포트 발송은 종전과 같다).
export async function sendSalesMail(m: { subject: string; text: string; html?: string; to: string[] }, opts?: { timeoutMs?: number }): Promise<string> {
  const host = process.env.SALES_SMTP_HOST, port = Number(process.env.SALES_SMTP_PORT || 587);
  const user = process.env.SALES_SMTP_USER, pass = process.env.SALES_SMTP_PASSWORD;
  if (!host || !user || !pass) throw new Error("SALES_SMTP_HOST/USER/PASSWORD 환경변수가 설정되어 있지 않습니다.");
  if (!m.to.length) throw new Error("수신자가 없습니다.");
  const t = opts?.timeoutMs;
  const transport = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass }, ...(t ? { connectionTimeout: t, greetingTimeout: t, socketTimeout: t } : {}) });
  const test = !!testMailTo();
  const info = await transport.sendMail({ from: user, to: actualRecipients(m.to).join(", "), subject: test ? `[베타] ${m.subject}` : m.subject, text: m.text, html: m.html });
  return info.messageId;
}
