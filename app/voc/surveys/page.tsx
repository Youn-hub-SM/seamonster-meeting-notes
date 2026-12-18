"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useConfirm } from "@/app/components/Feedback";
import Link from "next/link";
import type { SurveyResponse } from "@/app/lib/surveys";
import { matchKoQuery } from "@/app/lib/hangul";

type View = "목록" | "분석";
type Insight = {
  summary: string; sentiment: string;
  highlights: { point: string; detail: string }[];
  improvements: { point: string; detail: string }[];
  quotes: string[];
};

export default function VocSurveysPage() {
  const [rows, setRows] = useState<SurveyResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const confirmModal = useConfirm();
  const [view, setView] = useState<View>("목록");
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<SurveyResponse | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [insight, setInsight] = useState<Insight | null>(null);

  const [loadFailed, setLoadFailed] = useState(false); // 목록을 못 불러온 오류에만 [다시 불러오기] 를 붙인다
  const load = useCallback(async () => {
    setLoading(true); setError(""); setLoadFailed(false);
    try {
      const j = await (await fetch("/api/voc/surveys", { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error || "설문 응답을 불러오지 못했습니다.");
      setRows(j.rows || []);
    } catch (e) { setError(e instanceof Error ? e.message : "설문 응답을 불러오지 못했습니다."); setLoadFailed(true); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const q = search.trim();
    if (!q) return rows;
    return rows.filter((r) => matchKoQuery(`${r.summary || ""} ${r.respondent || ""} ${r.form_name || ""}`, q));
  }, [rows, search]);

  // 질문별 답변 분포(쉼표·줄바꿈으로 복수응답 분리해 집계)
  const questions = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, Map<string, number>>();
    for (const r of rows) for (const a of r.answers || []) {
      const label = a.label || "(질문 없음)";
      if (!map.has(label)) { map.set(label, new Map()); order.push(label); }
      const m = map.get(label)!;
      const tokens = String(a.value || "").split(/[,\n]/).map((t) => t.trim()).filter(Boolean);
      for (const t of (tokens.length ? tokens : ["(무응답)"])) m.set(t, (m.get(t) || 0) + 1);
    }
    return order.map((label) => ({ label, dist: [...map.get(label)!.entries()].sort((a, b) => b[1] - a[1]) }));
  }, [rows]);

  async function runAi() {
    setAiLoading(true); setError("");
    try {
      const res = await fetch("/api/voc/surveys/insights", { method: "POST" });
      const j = await res.json();
      if (!res.ok || !j.ok) throw new Error(j.error || "응답을 분석하지 못했습니다. [분석 실행]을 다시 누르세요");
      setInsight(j.insight);
    } catch (e) { setError(e instanceof Error ? e.message : "응답을 분석하지 못했습니다. [분석 실행]을 다시 누르세요"); }
    setAiLoading(false);
  }

  async function remove(r: SurveyResponse) {
    if (!(await confirmModal({ title: "설문 응답 삭제", body: "이 응답이 지워집니다. 되돌릴 수 없습니다.", action: "응답 삭제" }))) return;
    try {
      const res = await fetch(`/api/voc/surveys?id=${encodeURIComponent(r.id)}`, { method: "DELETE" });
      const j = await res.json();
      if (!res.ok || !j.ok) throw new Error(j.error || "응답을 삭제하지 못했습니다. 새로고침한 뒤 다시 하세요");
      setDetail(null); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "응답을 삭제하지 못했습니다. 새로고침한 뒤 다시 하세요"); }
  }

  return (
    <div className="b2b-container">
      <header className="b2b-page-head">
        <div>
          <h1 className="b2b-page-title">설문 응답 수집</h1>
        </div>
      </header>

      {error && (
        <div className="b2b-error">
          {error}{(error.includes("survey") || error.includes("relation")) ? " — supabase/migrations/025_survey_responses.sql 를 먼저 적용하세요." : ""}
          {loadFailed && <> <button type="button" className="b2b-link-btn" onClick={load} disabled={loading}>다시 불러오기</button></>}
        </div>
      )}

      <div className="sm-tabbar is-line">
        {(["목록", "분석"] as View[]).map((v) => (
          <button key={v} className={`sm-tab ${view === v ? "is-active" : ""}`} onClick={() => setView(v)}>{v}</button>
        ))}
      </div>
      {view === "목록" && (
        <div className="sm-filters">
          <input className="b2b-input sm-filters-end" placeholder="검색" aria-label="응답 검색" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}

      {loading ? (
        <div className="b2b-loading">불러오는 중...</div>
      ) : rows.length === 0 ? (
        <div className="b2b-empty">
          수집된 응답이 없습니다.
          <div className="b2b-empty-action"><Link href="/b2b/settings?s=connect" className="b2b-btn-secondary">연동 설정 열기</Link></div>
        </div>
      ) : view === "목록" ? (
        <div className="b2b-table-wrap is-sticky-head">
          <table className="b2b-table sm-list is-clickable">
            <thead><tr><th className="mid">제출일</th><th>응답자</th><th>폼</th><th>응답 요약</th><th className="num">사진</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} onClick={() => setDetail(r)}>
                  <td className="mid" style={{ whiteSpace: "nowrap" }}>{(r.submitted_at || r.created_at)?.slice(0, 10)}</td>
                  <td>{r.respondent || "-"}</td>
                  <td>{r.form_name || r.form_id || "-"}</td>
                  <td style={{ maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.summary || "-"}</td>
                  <td className="num">{r.photos?.length || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {/* 요약 초안 */}
          <section className="b2b-card">
            <div className="b2b-card-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="b2b-card-title">요약 초안</span>
              <button className="b2b-btn-primary" onClick={runAi} disabled={aiLoading} style={{ padding: "6px 14px" }}>{aiLoading ? "분석 중..." : insight ? "다시 분석" : "분석 실행"}</button>
            </div>
            {insight && (
              <div className="sm-col" style={{ gap: 12 }}>
                <p style={{ fontSize: 13, lineHeight: 1.7 }}>{insight.summary} {insight.sentiment && <span className="sm-faint">· {insight.sentiment}</span>}</p>
                <div className="b2b-dash-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
                  <div><div className="b2b-field-label" style={{ marginBottom: 6 }}>만족 요인</div><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7, fontSize: 13 }}>{(insight.highlights || []).map((h, i) => <li key={i}><strong>{h.point}</strong> — {h.detail}</li>)}</ul></div>
                  <div><div className="b2b-field-label" style={{ marginBottom: 6 }}>개선점</div><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7, fontSize: 13 }}>{(insight.improvements || []).map((h, i) => <li key={i}><strong>{h.point}</strong> — {h.detail}</li>)}</ul></div>
                </div>
                {insight.quotes?.length > 0 && (
                  <div><div className="b2b-field-label" style={{ marginBottom: 6 }}>인용</div>
                    <div className="sm-col" style={{ gap: 6 }}>{insight.quotes.map((q, i) => <div key={i} style={{ fontSize: 13, padding: "8px 12px", background: "var(--sm-bg-subtle)", borderRadius: 8, borderLeft: "3px solid var(--sm-orange)" }}>“{q}”</div>)}</div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 질문별 분포 */}
          <div className="b2b-dash-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14, marginTop: 14 }}>
            {questions.map((q) => {
              const max = Math.max(...q.dist.map((d) => d[1]), 1);
              return (
                <section key={q.label} className="b2b-card">
                  <div className="b2b-card-head"><span className="b2b-card-title" style={{ fontSize: 13 }}>{q.label}</span></div>
                  <div className="sm-col" style={{ gap: 7 }}>
                    {q.dist.slice(0, 12).map(([val, n]) => (
                      <div key={val} className="sm-col" style={{ gap: 3 }}>
                        <div className="sm-between" style={{ fontSize: 13, gap: 8 }}>
                          <span className="sm-ellipsis" style={{ maxWidth: "78%" }}>{val}</span>
                          <span style={{ whiteSpace: "nowrap" }}><strong>{n}</strong> <span className="sm-faint">{Math.round((n / rows.length) * 100)}%</span></span>
                        </div>
                        <div style={{ height: 6, borderRadius: 4, background: "var(--sm-bg-subtle)", overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.round((n / max) * 100)}%`, background: "var(--sm-orange)", borderRadius: 4 }} /></div>
                      </div>
                    ))}
                    {q.dist.length > 12 && <span className="sm-faint" style={{ fontSize: 12 }}>외 {q.dist.length - 12}종</span>}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}

      {detail && (
        <div className="b2b-modal-backdrop">
          <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 620 }}>
            <div className="b2b-modal-head">
              <span className="b2b-modal-title">설문 응답 <span className="sm-faint" style={{ fontWeight: 400 }}>{(detail.submitted_at || detail.created_at)?.slice(0, 10)}</span></span>
              <button className="b2b-modal-close" aria-label="닫기" onClick={() => setDetail(null)}>✕</button>
            </div>
            <div className="b2b-modal-body">
              <div className="sm-faint" style={{ fontSize: 12, marginBottom: 10 }}>{detail.form_name || detail.form_id || "설문"} · 응답자 {detail.respondent || "미상"}</div>
              <div style={{ border: "1px solid var(--sm-border)", borderRadius: 8, overflow: "hidden" }}>
                {(detail.answers || []).map((a, i) => (
                  <div key={i} style={{ display: "flex", borderBottom: "1px solid var(--sm-border)" }}>
                    <div style={{ width: 150, flexShrink: 0, padding: "8px 10px", background: "var(--sm-bg-subtle)", fontWeight: 600, fontSize: 13 }}>{a.label || "-"}</div>
                    <div style={{ flex: 1, padding: "8px 10px", fontSize: 13, whiteSpace: "pre-wrap" }}>{a.value || "-"}</div>
                  </div>
                ))}
              </div>
              {detail.photos?.length > 0 && (
                <div className="sm-col" style={{ gap: 8, marginTop: 12 }}>
                  <span className="b2b-field-label">첨부 사진</span>
                  <div className="sm-row-wrap" style={{ gap: 8 }}>
                    {detail.photos.map((url, i) => (
                      <a key={i} href={url} target="_blank" rel="noreferrer"><img src={url} alt="첨부" style={{ width: 90, height: 90, objectFit: "cover", borderRadius: 8, border: "1px solid var(--sm-border)" }} /></a>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="b2b-modal-foot">
              <button className="b2b-btn-danger" onClick={() => remove(detail)}>삭제</button>
              <div className="b2b-modal-foot-right"><button className="b2b-btn-secondary" onClick={() => setDetail(null)}>닫기</button></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
