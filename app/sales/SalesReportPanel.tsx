"use client";

import { useEffect, useRef, useState } from "react";

type Report = {
  ok: boolean; error?: string;
  report_type?: "daily" | "weekly"; base_date?: string; is_sunday?: boolean;
  period_start?: string; period_end?: string;
  subject?: string; html?: string; text?: string;
};

// 매출 리포트 패널 — 리포트 페이지(수동)와 업로드 후 인라인(자동) 양쪽에서 재사용.
//  autoGenerate: 마운트 시 최신일 기준 일일 매출 리포트를 자동 생성(업로드 직후용).
//  autoSend: 자동 생성이 끝나면 기본 받는 사람에게 바로 발송(2026-12-03 — 업로드 화면의 '자동 생성·발송'). 실패하면 화면에 남아 [메일 발송]으로 다시 보낸다.
//  onSent: 메일 발송 성공 시 호출(리포트 종류) — 업로드 화면이 일일 매출 리포트 발송 뒤 종합 리포트 안내 창을 띄운다.
export default function SalesReportPanel({ autoGenerate = false, autoSend = false, onSent }: { autoGenerate?: boolean; autoSend?: boolean; onSent?: (type: "daily" | "weekly") => void }) {
  const [mode, setMode] = useState<"daily" | "weekly">("daily");
  const [base, setBase] = useState("");
  const [maxDate, setMaxDate] = useState("");
  const [rpt, setRpt] = useState<Report | null>(null);
  const [busy, setBusy] = useState<"" | "gen" | "send">("");
  const [recipients, setRecipients] = useState("");
  const [sent, setSent] = useState<string[] | null>(null);
  const [err, setErr] = useState("");
  const [ready, setReady] = useState(false);
  const autoRan = useRef(false); // 자동 생성·발송은 한 번만

  useEffect(() => {
    fetch("/api/sales/bounds").then((r) => r.json()).then((j) => {
      if (j?.ok && j.max_date) { setMaxDate(j.max_date); setBase(j.max_date); }
    }).catch(() => {}).finally(() => setReady(true));
  }, []);

  // 최신일 확보되면 1회 자동 생성(업로드 직후 인라인용)
  useEffect(() => {
    if (!autoGenerate || !ready || !base || autoRan.current) return;
    autoRan.current = true;
    generate().then((r) => { if (autoSend && r) send(r); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoGenerate, ready, base]);

  async function generate(m: "daily" | "weekly" = mode, b: string = base): Promise<Report | null> {
    setBusy("gen"); setErr(""); setRpt(null); setSent(null);
    try {
      const q = b ? `?base=${b}` : "";
      const r = await fetch(`/api/sales/report/${m}${q}`);
      const j: Report = await r.json();
      if (!j.ok) { setErr(j.error || "리포트를 만들지 못했습니다. [미리보기 생성]을 다시 누르세요."); return null; }
      setRpt(j); return j;
    } catch (e) { setErr((e as Error).message); return null; }
    finally { setBusy(""); }
  }

  async function send(target: Report | null = rpt) {
    const rpt = target;
    if (!rpt?.ok) return;
    setBusy("send"); setErr(""); setSent(null);
    try {
      const list = recipients.split(",").map((s) => s.trim()).filter(Boolean);
      const r = await fetch("/api/sales/report/send", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          report_type: rpt.report_type, base_date: rpt.base_date,
          subject: rpt.subject, text: rpt.text, html: rpt.html,
          period_start: rpt.period_start, period_end: rpt.period_end,
          recipients: list,
        }),
      });
      const j = await r.json();
      if (!j.ok) setErr(j.error || "메일을 발송하지 못했습니다. [메일 발송]을 다시 누르세요.");
      else { setSent(j.sent_to); onSent?.(rpt.report_type === "weekly" ? "weekly" : "daily"); }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(""); }
  }

  function switchMode(m: "daily" | "weekly") { setMode(m); setRpt(null); setSent(null); if (base) generate(m, base); }

  return (
    <>
      <section className="b2b-card">
        <div className="sm-tabs" style={{ marginBottom: 12 }}>
          <button className={`sm-tab ${mode === "daily" ? "is-active" : ""}`} onClick={() => switchMode("daily")} disabled={busy !== ""}>일일 매출 리포트</button>
          <button className={`sm-tab ${mode === "weekly" ? "is-active" : ""}`} onClick={() => switchMode("weekly")} disabled={busy !== ""}>주간 매출 리포트</button>
        </div>
        <div className="sm-row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <label className="sm-faint" style={{ fontSize: 13 }}>기준일</label>
          <input type="date" value={base} max={maxDate || undefined} onChange={(e) => setBase(e.target.value)} className="b2b-input" style={{ width: 170 }} />
          <button className="b2b-btn-primary" onClick={() => generate()} disabled={busy !== ""}>{busy === "gen" ? "생성 중..." : "미리보기 생성"}</button>
        </div>
        <p className="sm-faint" style={{ fontSize: 12, marginTop: 8 }}>
          {mode === "daily" ? "일요일 기준일은 금~일 합산" : "기준일이 속한 주(월~일) 합산"}. 데이터 최신일 {maxDate || "-"}
        </p>
      </section>

      {err && <p style={{ color: "var(--sm-danger)", marginTop: 12, whiteSpace: "pre-wrap" }}>{err}</p>}

      {sent && (
        <section className="b2b-card" style={{ marginTop: 12 }}>
          <div className="b2b-card-head"><span className="b2b-card-title" style={{ color: "var(--sm-success)" }}>메일을 발송했습니다 ✓</span></div>
          <p style={{ fontSize: 13 }}>수신: {sent.join(", ")}</p>
        </section>
      )}

      {rpt?.ok && (
        <section className="b2b-card" style={{ marginTop: 12 }}>
          <div className="b2b-card-head"><span className="b2b-card-title">{rpt.subject}</span></div>
          {rpt.html ? (
            <iframe title="리포트 미리보기" srcDoc={rpt.html} style={{ width: "100%", height: 640, border: "1px solid var(--sm-border)", borderRadius: 8, background: "var(--sm-white)" }} />
          ) : (
            <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.7, background: "var(--sm-bg-subtle)", padding: 16, borderRadius: 8, border: "1px solid var(--sm-border)", fontFamily: "inherit" }}>{rpt.text}</pre>
          )}
          <div style={{ marginTop: 14, borderTop: "1px solid var(--sm-border)", paddingTop: 14 }}>
            <label className="sm-faint" style={{ fontSize: 13, display: "block", marginBottom: 6 }}>수신자</label>
            <div className="sm-row" style={{ gap: 10, flexWrap: "wrap" }}>
              <input value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="ceo@seamonster.kr, sales@seamonster.kr" className="b2b-input" style={{ flex: 1, minWidth: 240 }} />
              <button className="b2b-btn-primary" onClick={() => send()} disabled={busy !== ""}>{busy === "send" ? "발송 중..." : "메일 발송"}</button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
