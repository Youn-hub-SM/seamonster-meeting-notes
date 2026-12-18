"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useConfirm, useToast } from "@/app/components/Feedback";
import QrDesigner from "./QrDesigner";
import { qty, qtyText, dateShort, dateTime } from "@/app/lib/format";

type Link = { id: string; code: string; target_url: string; title: string | null; active: boolean; scan_count: number; created_by: string | null; created_at: string };
type Scan = { scanned_at: string; referer: string | null; user_agent: string | null; country: string | null };

// 브랜드링크/QR 전용 도메인. QR·표시 주소가 이 도메인 기준으로 생성됨(link.seamonster.kr/{코드}).
//  NEXT_PUBLIC_SHORT_BASE 환경변수로 재정의 가능.
const SHORT_BASE = (process.env.NEXT_PUBLIC_SHORT_BASE || "https://link.seamonster.kr").replace(/\/+$/, "");
const SHORT_HOST = SHORT_BASE.replace(/^https?:\/\//, "");

export default function QrPage() {
  const [links, setLinks] = useState<Link[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const confirmModal = useConfirm();
  const toast = useToast();
  const [tab, setTab] = useState<"brand" | "static">("brand");
  const [origin, setOrigin] = useState("");

  // 새 링크
  const [nTarget, setNTarget] = useState("");
  const [nTitle, setNTitle] = useState("");
  const [nCode, setNCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [targetErr, setTargetErr] = useState(""); // 연결할 주소 칸 오류

  const [edit, setEdit] = useState<Link | null>(null);
  const [qrFor, setQrFor] = useState<Link | null>(null);
  const [statsFor, setStatsFor] = useState<Link | null>(null);
  const [designer, setDesigner] = useState<{ data: string; name: string } | null>(null);

  // 정적 QR
  const [staticText, setStaticText] = useState("");

  useEffect(() => { setOrigin(window.location.origin); }, []);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const j = await (await fetch("/api/qr/links", { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error || "링크를 불러오지 못했습니다. 새로고침하세요");
      setLinks(j.links || []);
    } catch (e) { setError(e instanceof Error ? e.message : "링크를 불러오지 못했습니다. 새로고침하세요"); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const shortUrl = (code: string) => (SHORT_BASE ? `${SHORT_BASE}/${code}` : `${origin}/q/${code}`);
  const shortDisplay = (code: string) => (SHORT_HOST ? `${SHORT_HOST}/${code}` : `/q/${code}`);
  const qrSrc = (data: string, size = 200) => `/api/qr?data=${encodeURIComponent(data)}&size=${size}`;

  async function create() {
    if (!nTarget.trim()) { setTargetErr("연결할 주소를 입력하세요"); return; }
    setTargetErr("");
    setCreating(true); setError("");
    try {
      const j = await (await fetch("/api/qr/links", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target_url: nTarget, title: nTitle, code: nCode }) })).json();
      if (!j.ok) throw new Error(j.error || "브랜드링크를 만들지 못했습니다. 목적지 주소를 확인하세요");
      setNTarget(""); setNTitle(""); setNCode(""); load();
    } catch (e) { setError(e instanceof Error ? e.message : "브랜드링크를 만들지 못했습니다. 목적지 주소를 확인하세요"); }
    setCreating(false);
  }
  // 켜기/끄기 — 확인창 없이 바로 반영하고 되돌리기 토스트(같은 호출로 원래 값)
  async function toggleActive(l: Link, quiet = false) {
    setLinks((ls) => ls.map((x) => (x.id === l.id ? { ...x, active: !x.active } : x)));
    await fetch("/api/qr/links", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: l.id, active: !l.active }) });
    if (!quiet) toast.undo(l.active ? `"${l.title || l.code}" 링크를 껐습니다` : `"${l.title || l.code}" 링크를 켰습니다`, () => toggleActive({ ...l, active: !l.active }, true));
  }
  async function remove(l: Link) {
    if (!(await confirmModal({ title: `"${l.title || l.code}" 링크 삭제`, body: "인쇄한 QR도 더는 동작하지 않습니다. 되돌릴 수 없습니다.", action: "링크 삭제" }))) return;
    await fetch(`/api/qr/links?id=${l.id}`, { method: "DELETE" });
    load();
  }
  function copy(text: string) { navigator.clipboard?.writeText(text); }

  return (
    <div className="b2b-container">
      <header className="b2b-page-head">
        <div>
          <h1 className="b2b-page-title">QR코드 / 브랜드링크</h1>
        </div>
      </header>

      <div className="sm-tabs is-line">
        <button className={`sm-tab ${tab === "brand" ? "is-active" : ""}`} onClick={() => setTab("brand")}>브랜드링크</button>
        <button className={`sm-tab ${tab === "static" ? "is-active" : ""}`} onClick={() => setTab("static")}>정적 QR</button>
      </div>

      {error && <div className="b2b-error">{error}</div>}
      {targetErr && tab === "brand" && <div className="b2b-error">{targetErr}</div>}

      {tab === "brand" && (
        <>
          <section className="b2b-card" style={{ marginBottom: 16 }}>
            <div className="b2b-card-head"><span className="b2b-card-title">브랜드링크 만들기</span></div>
            <div className="sm-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="b2b-field" style={{ flex: 2, minWidth: 220 }}><span className="b2b-field-label">연결할 주소 (목적지)<span className="req">*</span></span>
                <input className="b2b-input" value={nTarget} onChange={(e) => setNTarget(e.target.value)} placeholder="예: https://seamonster.kr/event" aria-invalid={targetErr ? "true" : undefined} />
                {targetErr && <span className="b2b-field-error">{targetErr}</span>}</label>
              <label className="b2b-field" style={{ width: 190 }}><span className="b2b-field-label">원하는 링크 주소</span>
                <input className="b2b-input" value={nCode} onChange={(e) => setNCode(e.target.value)} placeholder="예: 여름세일" /></label>
              <label className="b2b-field" style={{ flex: 1, minWidth: 130 }}><span className="b2b-field-label">메모</span>
                <input className="b2b-input" value={nTitle} onChange={(e) => setNTitle(e.target.value)} placeholder="예: 6월 라방" /></label>
              <button className="b2b-btn-primary" onClick={create} disabled={creating} style={{ height: 40 }}>{creating ? "생성 중..." : "브랜드링크 만들기"}</button>
            </div>
            <p className="sm-faint" style={{ fontSize: 12, marginTop: 10 }}>
              만들어질 링크: <code style={{ color: "var(--sm-text-mid)" }}>{shortDisplay(nCode.trim() || "원하는주소")}</code>
            </p>
          </section>

          {loading ? <div className="b2b-loading">불러오는 중...</div> : links.length === 0 ? (
            <div className="b2b-empty">만든 링크가 없습니다.{error.includes("short_links") || error.includes("relation") ? " — supabase/migrations/038_qr_short_links.sql 를 먼저 적용하세요." : ""}</div>
          ) : (
            <div className="b2b-table-wrap is-sticky-head">
              <table className="b2b-table sm-list">
                <thead><tr><th></th><th>제목 / 짧은 주소</th><th>목적지</th><th className="num">스캔</th><th className="mid">상태</th><th className="mid"></th></tr></thead>
                <tbody>
                  {links.map((l) => (
                    <tr key={l.id} style={{ opacity: l.active ? 1 : 0.55 }}>
                      <td style={{ width: 48 }}><img src={qrSrc(shortUrl(l.code), 96)} alt="QR" width={40} height={40} style={{ cursor: "pointer", borderRadius: 4 }} onClick={() => setQrFor(l)} /></td>
                      <td>
                        <strong>{l.title || l.code}</strong>
                        <div className="sm-row" style={{ gap: 6, marginTop: 2 }}>
                          <code style={{ fontSize: 12, color: "var(--sm-text-mid)" }}>{shortDisplay(l.code)}</code>
                          <button className="b2b-link-btn" style={{ fontSize: 12 }} onClick={() => copy(shortUrl(l.code))}>주소 복사</button>
                        </div>
                      </td>
                      <td style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><a href={l.target_url} target="_blank" rel="noreferrer" className="sm-link" style={{ fontSize: 12 }}>{l.target_url}</a></td>
                      <td className="num b2b-money"><button className="b2b-link-btn" onClick={() => setStatsFor(l)} title="스캔 통계">{qty(l.scan_count)}</button></td>
                      <td className="mid"><label className="sm-row" style={{ gap: 5, fontSize: 12, cursor: "pointer", justifyContent: "center" }}><input type="checkbox" checked={l.active} onChange={() => toggleActive(l)} />{l.active ? "활성" : "비활성"}</label></td>
                      <td className="mid" style={{ whiteSpace: "nowrap" }}>
                        <button className="b2b-btn-secondary" style={{ padding: "3px 8px", fontSize: 12 }} onClick={() => setEdit(l)}>링크 수정</button>
                        <button className="b2b-link-btn" style={{ marginLeft: 8, color: "var(--sm-danger)" }} onClick={() => remove(l)}>삭제</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === "static" && (
        <section className="b2b-card">
          <div className="b2b-card-head"><span className="b2b-card-title">정적 QR 생성</span></div>
          <label className="b2b-field" style={{ maxWidth: 460 }}><span className="b2b-field-label">QR 에 담을 내용</span>
            <input className="b2b-input" value={staticText} onChange={(e) => setStaticText(e.target.value)} placeholder="예: https://seamonster.kr" /></label>
          {staticText.trim() && (
            <div className="sm-col" style={{ gap: 10, marginTop: 14, alignItems: "flex-start" }}>
              <img src={qrSrc(staticText.trim(), 240)} alt="QR" width={220} height={220} style={{ border: "1px solid var(--sm-border)", borderRadius: 8 }} />
              <div className="sm-row" style={{ gap: 8, flexWrap: "wrap" }}>
                <a className="b2b-btn-secondary" href={`/api/qr?data=${encodeURIComponent(staticText.trim())}&size=1024&download=1&format=png`}>PNG 내려받기</a>
                <a className="b2b-btn-secondary" href={`/api/qr?data=${encodeURIComponent(staticText.trim())}&download=1&format=svg`}>SVG 내려받기</a>
                <button className="b2b-btn-primary" onClick={() => setDesigner({ data: staticText.trim(), name: "static" })}>QR 디자인하기</button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* QR 크게 보기 + 다운로드 */}
      {qrFor && (
        <div className="b2b-modal-backdrop">
          <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <div className="b2b-modal-head"><h2 className="b2b-modal-title">{qrFor.title || qrFor.code}</h2><button className="b2b-modal-close" aria-label="닫기" onClick={() => setQrFor(null)}>✕</button></div>
            <div className="b2b-modal-body" style={{ textAlign: "center" }}>
              <img src={qrSrc(shortUrl(qrFor.code), 280)} alt="QR" width={260} height={260} style={{ border: "1px solid var(--sm-border)", borderRadius: 8 }} />
              <div className="sm-row" style={{ gap: 6, justifyContent: "center", marginTop: 10 }}>
                <code style={{ fontSize: 12 }}>{shortUrl(qrFor.code)}</code>
                <button className="b2b-link-btn" style={{ fontSize: 12 }} onClick={() => copy(shortUrl(qrFor.code))}>주소 복사</button>
              </div>
              <div className="sm-row" style={{ gap: 8, justifyContent: "center", marginTop: 12, flexWrap: "wrap" }}>
                <a className="b2b-btn-secondary" href={`/api/qr?data=${encodeURIComponent(shortUrl(qrFor.code))}&size=1024&download=1&format=png&name=${qrFor.code}`}>PNG 내려받기</a>
                <a className="b2b-btn-secondary" href={`/api/qr?data=${encodeURIComponent(shortUrl(qrFor.code))}&download=1&format=svg&name=${qrFor.code}`}>SVG 내려받기</a>
                <button className="b2b-btn-primary" onClick={() => setDesigner({ data: shortUrl(qrFor.code), name: qrFor.code })}>QR 디자인하기</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {edit && <EditModal link={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      {statsFor && <StatsModal link={statsFor} onClose={() => setStatsFor(null)} />}
      {designer && <QrDesigner data={designer.data} name={designer.name} onClose={() => setDesigner(null)} />}
    </div>
  );
}

function EditModal({ link, onClose, onSaved }: { link: Link; onClose: () => void; onSaved: () => void }) {
  const [target, setTarget] = useState(link.target_url);
  const [title, setTitle] = useState(link.title || "");
  const [code, setCode] = useState(link.code);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirmModal = useConfirm();
  async function save() {
    // 코드를 바꾸면 인쇄해 둔 QR이 끊긴다 — 라벨 옆 설명 대신, 바꿔서 저장할 때만 묻는다
    if (code.trim() !== link.code && !(await confirmModal({ title: "코드 변경", body: `코드를 바꾸면 인쇄한 QR과 이미 보낸 주소(${link.code})가 더는 동작하지 않습니다.`, action: "코드 바꾸기", danger: true }))) return;
    setSaving(true); setError("");
    try {
      const j = await (await fetch("/api/qr/links", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: link.id, target_url: target, title, code }) })).json();
      if (!j.ok) throw new Error(j.error || "링크를 저장하지 못했습니다. 목적지 주소를 확인하세요");
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "링크를 저장하지 못했습니다. 목적지 주소를 확인하세요"); }
    setSaving(false);
  }
  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <div className="b2b-modal-head"><h2 className="b2b-modal-title">링크 수정</h2><button className="b2b-modal-close" aria-label="닫기" onClick={onClose}>✕</button></div>
        <div className="b2b-modal-body">
          <div className="b2b-field"><label className="b2b-field-label">목적지 URL</label><input className="b2b-input" value={target} onChange={(e) => setTarget(e.target.value)} /></div>
          <div className="b2b-field"><label className="b2b-field-label">제목</label><input className="b2b-input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <div className="b2b-field"><label className="b2b-field-label">코드</label><input className="b2b-input" value={code} onChange={(e) => setCode(e.target.value)} /></div>
          {error && <div className="b2b-error" style={{ marginTop: 6 }}>{error}</div>}
        </div>
        <div className="b2b-modal-foot"><span /><div className="b2b-modal-foot-right"><button className="b2b-btn-secondary" onClick={onClose} disabled={saving}>그만두기</button><button className="b2b-btn-primary" onClick={save} disabled={saving}>{saving ? "저장 중..." : "링크 저장"}</button></div></div>
      </div>
    </div>
  );
}

type Bd = { label: string; count: number };
type StatsResp = { sampleSize: number; daily: { date: string; count: number }[]; hourly: { hour: number; count: number }[]; breakdowns: { device: Bd[]; os: Bd[]; browser: Bd[]; source: Bd[]; country: Bd[] }; recent: Scan[] };

function Bars({ title, rows }: { title: string; rows: Bd[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div>
      <div className="b2b-field-label" style={{ fontWeight: 600, marginBottom: 4 }}>{title}</div>
      {rows.length === 0 ? <span className="sm-faint" style={{ fontSize: 12 }}>-</span> : rows.map((r) => (
        <div key={r.label} className="sm-row" style={{ gap: 8, alignItems: "center", marginBottom: 2 }}>
          <span style={{ fontSize: 12, width: 76, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.label}>{r.label}</span>
          <span style={{ height: 10, background: "var(--sm-orange)", borderRadius: 3, width: `${(r.count / max) * 55 + 6}%`, minWidth: 6, display: "inline-block" }} />
          <span style={{ fontSize: 12 }}>{qty(r.count)}</span>
        </div>
      ))}
    </div>
  );
}

function StatsModal({ link, onClose }: { link: Link; onClose: () => void }) {
  const [data, setData] = useState<StatsResp | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    (async () => {
      try { const j = await (await fetch(`/api/qr/scans?link=${link.id}`, { cache: "no-store" })).json(); if (j.ok) setData(j as StatsResp); } catch { /* noop */ }
      setLoading(false);
    })();
  }, [link.id]);
  const dmax = useMemo(() => Math.max(1, ...(data?.daily || []).map((d) => d.count)), [data]);
  const hmax = useMemo(() => Math.max(1, ...(data?.hourly || []).map((h) => h.count)), [data]);
  return (
    <div className="b2b-modal-backdrop">
      <div className="b2b-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
        <div className="b2b-modal-head"><h2 className="b2b-modal-title">스캔 통계 — {link.title || link.code}</h2><button className="b2b-modal-close" aria-label="닫기" onClick={onClose}>✕</button></div>
        <div className="b2b-modal-body">
          <p style={{ marginBottom: 10 }}>누적 스캔 <strong style={{ color: "var(--sm-orange)" }}>{qty(link.scan_count)}</strong>회 {data && data.sampleSize < link.scan_count && <span className="sm-faint" style={{ fontSize: 12 }}>(아래 분석은 최근 {qtyText(data.sampleSize, "건")} 기준)</span>}</p>
          {loading ? <div className="b2b-loading">불러오는 중...</div> : !data || data.sampleSize === 0 ? <div className="sm-faint" style={{ fontSize: 13, padding: "10px 0" }}>스캔 기록이 없습니다.</div> : (
            <>
              {data.daily.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div className="b2b-field-label" style={{ fontWeight: 600 }}>일자별</div>
                  <div className="sm-col" style={{ gap: 3, marginTop: 4 }}>
                    {data.daily.slice(-14).map((d) => (
                      <div key={d.date} className="sm-row" style={{ gap: 8, alignItems: "center" }}>
                        <span className="sm-faint" style={{ fontSize: 12, width: 74 }}>{dateShort(d.date)}</span>
                        <span style={{ height: 12, background: "var(--sm-orange)", borderRadius: 3, width: `${(d.count / dmax) * 60 + 8}%`, minWidth: 8, display: "inline-block" }} />
                        <span style={{ fontSize: 12 }}>{qty(d.count)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 16, marginBottom: 14 }}>
                <Bars title="기기" rows={data.breakdowns.device} />
                <Bars title="OS" rows={data.breakdowns.os} />
                <Bars title="브라우저·앱" rows={data.breakdowns.browser} />
                <Bars title="유입 경로" rows={data.breakdowns.source} />
                <Bars title="국가" rows={data.breakdowns.country} />
              </div>

              <div className="b2b-field-label" style={{ fontWeight: 600, marginBottom: 4 }}>시간대(시)</div>
              <div className="sm-row" style={{ gap: 2, alignItems: "flex-end", height: 44, marginBottom: 14 }}>
                {data.hourly.map((h) => (
                  <div key={h.hour} title={`${h.hour}시 ${qtyText(h.count, "회")}`} style={{ flex: 1, height: `${(h.count / hmax) * 100}%`, minHeight: h.count ? 3 : 0, background: "var(--sm-info)", borderRadius: 2 }} />
                ))}
              </div>

              <div className="b2b-field-label" style={{ fontWeight: 600 }}>최근 스캔</div>
              <div className="b2b-table-wrap" style={{ maxHeight: 200, overflow: "auto", marginTop: 4 }}>
                <table className="b2b-table sm-list"><thead><tr><th className="mid">시각</th><th>국가</th><th>유입</th></tr></thead>
                  <tbody>{data.recent.slice(0, 100).map((s, i) => (
                    <tr key={i}><td className="mid" style={{ whiteSpace: "nowrap", fontSize: 12 }}>{dateTime(s.scanned_at)}</td><td>{s.country || "-"}</td><td style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12 }} className="sm-faint">{s.referer || "직접"}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
