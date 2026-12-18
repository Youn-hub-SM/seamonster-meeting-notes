"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm, useToast } from "@/app/components/Feedback";
import IconButton from "@/app/components/IconButton";
import { qty, dateFull, dateTime } from "@/app/lib/format";

const NICK = "{닉네임}"; // 보낼 때 댓글 작성자 이름으로 바뀌는 자리

// 인스타 자동 DM — 특정 게시물에 댓글이 달리면(선택: 키워드) 그 작성자에게 1회 DM(Private Reply).
//  계정 3개 운영 · 규칙별 켜고 끄는 일정(start/end) · 브랜드링크(link.seamonster.kr)면 클릭수 자동 집계.

type Account = { igUserId: string; username: string; kind?: "ig" | "fb"; tokenMasked: string; updatedAt: string };
type AccountsRes = { ok: boolean; configured: { appSecret: boolean; metaSecret?: boolean; verifyToken: boolean }; webhookUrl: string; accounts: Account[]; error?: string };
type Rule = {
  id: string; ig_user_id: string; media_id: string; media_permalink: string; media_caption: string;
  keyword: string; message: string; link: string; active: boolean;
  start_at: string | null; end_at: string | null; created_at: string;
  sent: number; failed: number; clicks: number | null;
};
type Media = { id: string; caption: string; permalink: string; thumb: string; timestamp: string };
type Log = { id: string; ig_user_id: string; commenter_username: string; comment_text: string; status: string; error: string; created_at: string; rule_caption: string };

type RuleDraft = {
  id?: string; ig_user_id: string; media_id: string; media_permalink: string; media_caption: string;
  keyword: string; message: string; link: string; active: boolean; start_local: string; end_local: string;
};
const EMPTY_DRAFT: RuleDraft = { ig_user_id: "", media_id: "", media_permalink: "", media_caption: "", keyword: "", message: "", link: "", active: true, start_local: "", end_local: "" };

// KST 표시·입력 변환 — datetime-local(분 단위) ↔ ISO
const isoToLocal = (iso: string | null) => {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t + 9 * 3600e3).toISOString().slice(0, 16);
};
const localToIso = (local: string) => (local ? `${local}:00+09:00` : null);

export default function InstagramDmPage() {
  const [info, setInfo] = useState<AccountsRes | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const confirmModal = useConfirm();
  const toast = useToast();
  const [notice, setNotice] = useState("");

  const [tokenInput, setTokenInput] = useState("");
  const [idInput, setIdInput] = useState("");      // 토큰만으로 계정을 못 찾을 때만 묻는다
  const [needId, setNeedId] = useState(false);
  const [busy, setBusy] = useState(false);

  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [media, setMedia] = useState<Media[] | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fieldErr, setFieldErr] = useState<{ media?: string; message?: string }>({}); // 규칙 폼 칸별 검증 오류
  const msgRef = useRef<HTMLTextAreaElement>(null);
  // [닉네임 넣기] — 커서 자리에 {닉네임}을 넣는다(칸 밑 설명 대신)
  const insertNick = () => {
    if (!draft) return;
    const el = msgRef.current;
    const at = el?.selectionStart ?? draft.message.length;
    const end = el?.selectionEnd ?? at;
    setDraft({ ...draft, message: draft.message.slice(0, at) + NICK + draft.message.slice(end) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + NICK.length, at + NICK.length); });
  };

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [a, r, l] = await Promise.all([
        (await fetch("/api/instagram/accounts", { cache: "no-store" })).json(),
        (await fetch("/api/instagram/rules", { cache: "no-store" })).json(),
        (await fetch("/api/instagram/logs", { cache: "no-store" })).json(),
      ]);
      if (!a.ok) throw new Error(a.error || "계정을 불러오지 못했습니다. [다시 불러오기]를 누르세요");
      setInfo(a as AccountsRes);
      if (r.ok) setRules(r.rules || []); else if (!/does not exist|찾을 수 없|relation/i.test(r.error || "")) setError(r.error || "");
      if (l.ok) setLogs(l.logs || []);
    } catch (e) { setError(e instanceof Error ? e.message : "계정을 불러오지 못했습니다. [다시 불러오기]를 누르세요"); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const accName = useMemo(() => {
    const m = Object.fromEntries((info?.accounts || []).map((a) => [a.igUserId, a.username]));
    return (id: string) => m[id] || id;
  }, [info]);

  async function addToken() {
    if (!tokenInput.trim()) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const j = await (await fetch("/api/instagram/accounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: tokenInput.trim(), igUserId: idInput.trim() || undefined }) })).json();
      if (j.needAccountId) setNeedId(true);
      if (!j.ok) throw new Error(j.error);
      setNotice(`@${j.added} 계정을 연결했습니다 — [웹훅 구독]까지 눌러야 댓글 알림이 옵니다${j.skipped?.length ? ` (이미 연결된 @${j.skipped.join(", @")} 은 그대로 두었습니다)` : ""}`);
      setTokenInput(""); setIdInput(""); setNeedId(false);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "계정을 연결하지 못했습니다. 토큰을 확인하세요"); }
    setBusy(false);
  }
  async function subscribe(igUserId: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const j = await (await fetch("/api/instagram/accounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscribe: igUserId }) })).json();
      if (!j.ok) throw new Error(j.error);
      setNotice(`@${j.subscribed} 웹훅을 구독했습니다`);
    } catch (e) { setError(e instanceof Error ? e.message : "웹훅을 구독하지 못했습니다. 토큰 권한을 확인하세요"); }
    setBusy(false);
  }
  async function removeAccount(a: Account) {
    if (!(await confirmModal({ title: `@${a.username} 연결 해제`, body: "이 계정의 규칙은 남지만 DM 발송이 멈춥니다.", action: "연결 해제" }))) return;
    await fetch(`/api/instagram/accounts?id=${encodeURIComponent(a.igUserId)}`, { method: "DELETE" });
    load();
  }

  function openNew() {
    const first = info?.accounts[0]?.igUserId || "";
    setFieldErr({}); // 이전 규칙 창의 검증 오류가 새 창에 남지 않게(✕ 닫기는 지우지 않는다)
    setDraft({ ...EMPTY_DRAFT, ig_user_id: first });
    setMedia(null);
  }
  function openEdit(r: Rule) {
    setFieldErr({});
    setDraft({
      id: r.id, ig_user_id: r.ig_user_id, media_id: r.media_id, media_permalink: r.media_permalink, media_caption: r.media_caption,
      keyword: r.keyword, message: r.message, link: r.link, active: r.active,
      start_local: isoToLocal(r.start_at), end_local: isoToLocal(r.end_at),
    });
    setMedia(null);
  }
  async function loadMedia(igUserId: string) {
    if (!igUserId) return;
    setMediaLoading(true); setError("");
    try {
      const j = await (await fetch(`/api/instagram/media?account=${encodeURIComponent(igUserId)}`, { cache: "no-store" })).json();
      if (!j.ok) throw new Error(j.error);
      setMedia(j.media || []);
    } catch (e) { setError(e instanceof Error ? e.message : "게시물을 불러오지 못했습니다. 계정을 다시 고르세요"); }
    setMediaLoading(false);
  }
  async function saveRule() {
    if (!draft) return;
    const fe: { media?: string; message?: string } = {};
    if (!draft.media_id) fe.media = "게시물을 선택하세요";
    if (!draft.message.trim()) fe.message = "보낼 메시지를 입력하세요";
    setFieldErr(fe);
    if (fe.media || fe.message) return;
    setSaving(true); setError("");
    try {
      const body = {
        id: draft.id, ig_user_id: draft.ig_user_id, media_id: draft.media_id,
        media_permalink: draft.media_permalink, media_caption: draft.media_caption,
        keyword: draft.keyword, message: draft.message, link: draft.link, active: draft.active,
        start_at: localToIso(draft.start_local), end_at: localToIso(draft.end_local),
      };
      const j = await (await fetch("/api/instagram/rules", { method: draft.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      if (!j.ok) throw new Error(j.error);
      setDraft(null);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "규칙을 저장하지 못했습니다. 입력값을 확인하세요"); }
    setSaving(false);
  }
  // 켜기/끄기 — 확인창 없이 바로 반영하고 되돌리기 토스트(같은 호출로 원래 값)
  async function toggleRule(r: Rule, quiet = false) {
    const j = await (await fetch("/api/instagram/rules", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...r, active: !r.active }) })).json();
    if (!j.ok) return;
    setRules((prev) => prev.map((x) => (x.id === r.id ? { ...x, active: !r.active } : x)));
    if (!quiet) toast.undo(r.active ? "규칙을 껐습니다" : "규칙을 켰습니다", () => toggleRule({ ...r, active: !r.active }, true));
  }
  async function removeRule(r: Rule) {
    if (!(await confirmModal({ title: "규칙 삭제", body: `${r.media_caption || r.media_permalink} — 이 게시물의 자동 DM 규칙과 클릭 집계가 지워집니다.`, action: "규칙 삭제" }))) return;
    await fetch(`/api/instagram/rules?id=${encodeURIComponent(r.id)}`, { method: "DELETE" });
    load();
  }

  const ruleState = (r: Rule): { label: string; cls: string } => {
    if (!r.active) return { label: "꺼짐", cls: "is-off" };
    const now = Date.now();
    if (r.start_at && now < Date.parse(r.start_at)) return { label: "예약", cls: "is-wait" };
    if (r.end_at && now > Date.parse(r.end_at)) return { label: "종료", cls: "is-off" };
    return { label: "발송 중", cls: "is-on" };
  };

  return (
    <div className="b2b-container">
      <header className="b2b-page-head">
        <div>
          <h1 className="b2b-page-title">인스타 자동 DM</h1>
        </div>
        <div className="b2b-page-actions sm-row sm-gap-2">
          <button className="b2b-btn-primary" onClick={openNew} disabled={(info?.accounts.length || 0) === 0}>+ 규칙 추가</button>
          <button className="b2b-btn-secondary" onClick={load} disabled={loading}>{loading ? "..." : "다시 불러오기"}</button>
        </div>
      </header>

      {error && <div className="b2b-error">{error}</div>}
      {notice && <div className="ig-notice">{notice}</div>}

      {/* 연결 상태 */}
      <section className="b2b-card ig-setup">
        <div className="b2b-card-head"><span className="b2b-card-title">계정 연결</span></div>
        {info && (!(info.configured.appSecret || info.configured.metaSecret) || !info.configured.verifyToken) && (
          <p className="ig-warn">서버 연동 준비 중</p>
        )}
        {info && !info.configured.metaSecret && info.accounts.some((a) => a.kind === "fb") && (
          <p className="ig-warn">통합 로그인 계정의 댓글 알림을 받으려면 서버에 META_APP_SECRET 을 넣어야 합니다</p>
        )}
        <div className="ig-webhook-row">
          <span className="ig-webhook-label">웹훅 URL</span>
          <code className="ig-webhook-url">{info?.webhookUrl || "..."}</code>
          <button className="b2b-btn-secondary ig-btn-sm" onClick={() => { navigator.clipboard?.writeText(info?.webhookUrl || ""); setNotice("웹훅 URL을 복사했습니다"); }}>URL 복사</button>
        </div>
        <div className="ig-accounts">
          {(info?.accounts || []).map((a) => (
            <div key={a.igUserId} className="ig-account">
              <span className="ig-account-name">@{a.username}</span>
              <span className="sm-faint ig-account-meta">{a.tokenMasked} · {a.kind === "fb" ? `통합 로그인 · 만료 없음 · 연결 ${dateFull(a.updatedAt)}` : `토큰 ${dateFull(a.updatedAt)}`}</span>
              <button className="b2b-btn-secondary ig-btn-sm" onClick={() => subscribe(a.igUserId)} disabled={busy}>웹훅 구독</button>
              <IconButton label="연결 해제" onClick={() => removeAccount(a)}>✕</IconButton>
            </div>
          ))}
          {(info?.accounts.length || 0) === 0 && <p className="sm-faint">연결된 계정이 없습니다.</p>}
        </div>
        <div className="ig-token-row">
          <input className="b2b-input ig-token-input" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)}
            aria-label="인스타그램 액세스 토큰" placeholder="예: IGAA… 또는 EAA…" spellCheck={false} />
          {needId && (
            <input className="b2b-input ig-id-input" value={idInput} onChange={(e) => setIdInput(e.target.value)} inputMode="numeric"
              aria-label="인스타그램 계정 ID" placeholder="계정 ID 예: 1784…" spellCheck={false} />
          )}
          <button className="b2b-btn-secondary" onClick={addToken} disabled={busy || !tokenInput.trim()}>{busy ? "..." : "계정 연결"}</button>
        </div>
      </section>

      {/* 규칙 */}
      <section className="b2b-card ig-rules-card">
        <div className="b2b-card-head"><span className="b2b-card-title">규칙</span></div>
        {rules.length === 0 ? (
          <p className="sm-faint">규칙이 없습니다.</p>
        ) : (
          <div className="b2b-table-wrap">
            <table className="b2b-table sm-list">
              <thead><tr>
                <th className="mid">상태</th><th>계정</th><th className="ig-col-media">게시물</th><th>키워드</th><th className="ig-col-sched mid">일정</th>
                <th className="num">발송</th><th className="num">클릭</th><th className="ig-col-actions"></th>
              </tr></thead>
              <tbody>
                {rules.map((r) => {
                  const st = ruleState(r);
                  return (
                    <tr key={r.id}>
                      <td className="mid"><span className={`ig-state ${st.cls}`}>{st.label}</span></td>
                      <td className="ig-cell-nowrap">@{accName(r.ig_user_id)}</td>
                      <td className="ig-col-media">
                        {r.media_permalink
                          ? <a href={r.media_permalink} target="_blank" rel="noreferrer" className="ig-media-link">{r.media_caption || r.media_id}</a>
                          : (r.media_caption || r.media_id)}
                      </td>
                      <td>{r.keyword || <span className="sm-faint">모든 댓글</span>}</td>
                      <td className="ig-col-sched mid">
                        {r.start_at || r.end_at
                          ? <span className="ig-sched">{r.start_at ? dateTime(r.start_at) : "즉시"} ~ {r.end_at ? dateTime(r.end_at) : "계속"}</span>
                          : <span className="sm-faint">상시</span>}
                      </td>
                      <td className="num b2b-money">{qty(r.sent)}{r.failed > 0 && <span className="ig-failed">+{qty(r.failed)}실패</span>}</td>
                      <td className="num b2b-money">{r.clicks == null ? <span className="sm-faint" title="브랜드링크(link.seamonster.kr)를 쓰면 클릭이 집계됩니다">-</span> : qty(r.clicks)}</td>
                      <td className="actions ig-cell-nowrap">
                        <button className="b2b-btn-secondary ig-btn-sm" onClick={() => toggleRule(r)}>{r.active ? "끄기" : "켜기"}</button>
                        <button className="b2b-btn-secondary ig-btn-sm" onClick={() => openEdit(r)}>규칙 편집</button>
                        <IconButton label="삭제" onClick={() => removeRule(r)}>✕</IconButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 발송 로그 */}
      <section className="b2b-card">
        <div className="b2b-card-head"><span className="b2b-card-title">최근 발송</span><span className="sm-faint ig-head-note">최근 100건</span></div>
        {logs.length === 0 ? <p className="sm-faint">발송 기록이 없습니다.</p> : (
          <div className="b2b-table-wrap is-sticky-head">
            <table className="b2b-table sm-list">
              <thead><tr><th className="mid">시각</th><th>계정</th><th>게시물</th><th>댓글 작성자</th><th className="ig-col-media">댓글</th><th className="mid">상태</th></tr></thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="ig-cell-nowrap mid">{dateTime(l.created_at)}</td>
                    <td className="ig-cell-nowrap">@{accName(l.ig_user_id)}</td>
                    <td className="ig-col-media">{l.rule_caption}</td>
                    <td className="ig-cell-nowrap">@{l.commenter_username}</td>
                    <td className="ig-col-media sm-faint">{l.comment_text}</td>
                    <td className="mid">{l.status === "sent" ? <span className="ig-state is-on">발송</span> : l.status === "pending" ? <span className="ig-state">대기</span> : <span className="ig-state is-fail" title={l.error}>실패</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 규칙 편집 모달 */}
      {draft && (
        <div className="b2b-modal-backdrop">
          <div className="b2b-modal ig-modal" onClick={(e) => e.stopPropagation()}>
            <div className="b2b-modal-head">
              <h2 className="b2b-modal-title">{draft.id ? "규칙 수정" : "새 규칙"}</h2>
              <button className="b2b-modal-close" aria-label="닫기" onClick={() => setDraft(null)}>✕</button>
            </div>
            <div className="b2b-modal-body">
              {(() => {
                const msgs = [fieldErr.media, fieldErr.message].filter(Boolean) as string[];
                if (!msgs.length && !error) return null;
                return <div className="b2b-error">{msgs.length > 1 ? <ul>{msgs.map((m) => <li key={m}>{m}</li>)}</ul> : (msgs[0] || error)}</div>;
              })()}
              <div className="b2b-field-row">
                <label className="b2b-field"><span className="b2b-field-label">계정</span>
                  <select className="b2b-select" value={draft.ig_user_id} onChange={(e) => { setDraft({ ...draft, ig_user_id: e.target.value, media_id: "", media_caption: "", media_permalink: "" }); setMedia(null); }}>
                    {(info?.accounts || []).map((a) => <option key={a.igUserId} value={a.igUserId}>@{a.username}</option>)}
                  </select></label>
                <div className="b2b-field ig-media-load">
                  <span className="b2b-field-label">게시물<span className="req">*</span></span>
                  <button type="button" className="b2b-btn-secondary" onClick={() => loadMedia(draft.ig_user_id)} disabled={mediaLoading || !draft.ig_user_id}>
                    {mediaLoading ? "불러오는 중..." : media ? "다시 불러오기" : "최근 게시물 불러오기"}
                  </button>
                  {fieldErr.media && !draft.media_id && <span className="b2b-field-error">{fieldErr.media}</span>}
                </div>
              </div>

              {draft.media_id && (
                <p className="ig-picked">선택됨: {draft.media_caption || draft.media_id} {draft.media_permalink && <a href={draft.media_permalink} target="_blank" rel="noreferrer">열기 ↗</a>}</p>
              )}
              {media && (
                <div className="ig-media-grid">
                  {media.map((m) => (
                    <button type="button" key={m.id} className={`ig-media-item${draft.media_id === m.id ? " is-picked" : ""}`}
                      onClick={() => setDraft({ ...draft, media_id: m.id, media_caption: m.caption, media_permalink: m.permalink })}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {m.thumb ? <img src={m.thumb} alt="" className="ig-media-thumb" /> : <span className="ig-media-thumb ig-media-noimg" />}
                      <span className="ig-media-cap">{m.caption || m.id}</span>
                    </button>
                  ))}
                  {media.length === 0 && <p className="sm-faint">게시물이 없습니다.</p>}
                </div>
              )}

              <label className="b2b-field"><span className="b2b-field-label">키워드</span>
                <input className="b2b-input" value={draft.keyword} onChange={(e) => setDraft({ ...draft, keyword: e.target.value })} placeholder="예: 신청, 참여" /></label>
              <div className="b2b-field">
                <div className="sm-between" style={{ alignItems: "baseline" }}>
                  <label className="b2b-field-label" htmlFor="ig-message">보낼 메시지<span className="req">*</span></label>
                  <button type="button" className="b2b-link-btn" style={{ fontSize: 12 }} onClick={insertNick}>닉네임 넣기</button>
                </div>
                <textarea id="ig-message" ref={msgRef} className="b2b-textarea" rows={4} value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })}
                  placeholder={"예: {닉네임}님, 참여 감사합니다! 이벤트 안내는 여기서 확인하세요 → https://link.seamonster.kr/이벤트"} aria-invalid={fieldErr.message ? "true" : undefined} />
                {fieldErr.message && <span className="b2b-field-error">{fieldErr.message}</span>}
              </div>
              <label className="b2b-field"><span className="b2b-field-label">링크 (클릭 집계용)</span>
                <input className="b2b-input" value={draft.link} onChange={(e) => setDraft({ ...draft, link: e.target.value })} placeholder="예: https://link.seamonster.kr/이벤트" spellCheck={false} /></label>

              <div className="b2b-field-row">
                <label className="b2b-field"><span className="b2b-field-label">켜는 시각 (비우면 즉시)</span>
                  <input type="datetime-local" className="b2b-input" value={draft.start_local} onChange={(e) => setDraft({ ...draft, start_local: e.target.value })} /></label>
                <label className="b2b-field"><span className="b2b-field-label">끄는 시각 (비우면 계속)</span>
                  <input type="datetime-local" className="b2b-input" value={draft.end_local} onChange={(e) => setDraft({ ...draft, end_local: e.target.value })} /></label>
              </div>
              <label className="sm-row sm-gap-2 ig-active-check">
                <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> 규칙 활성
              </label>
            </div>
            <div className="b2b-modal-foot">
              <div />
              <div className="b2b-modal-foot-right">
                <button className="b2b-btn-secondary" onClick={() => { setFieldErr({}); setDraft(null); }}>그만두기</button>
                <button className="b2b-btn-primary" onClick={saveRule} disabled={saving}>{saving ? "저장 중..." : "규칙 저장"}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
