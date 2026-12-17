"use client";

// 사용 가이드 — 급여·연차 창을 쓰는 순서. 내용은 app/hr/guide-data.ts 한 곳에 있다.
//  업무도우미의 사용 가이드와 따로다(이 창은 그쪽 메뉴·검색·가이드에 올리지 않는다).
//  배치(2026-12-18 대표: 탈리의 도움말처럼): 왼쪽 = 찾기와 목차, 오른쪽 = 고른 글 한 편.
//  한 번에 한 편만 보여 눈이 갈 곳이 하나다. 인쇄할 때는 모든 글을 순서대로 편다.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { HR_GUIDE, HR_GUIDE_UPDATED, type HrGuideEntry } from "../guide-data";

const hit = (e: HrGuideEntry, q: string) =>
  [e.label, e.what, ...e.steps, ...(e.tips || []), ...(e.keywords || [])].some((t) => t.toLowerCase().includes(q));

const idOf = (group: string, label: string) => `${group}::${label}`;

// 글 속의 [버튼 이름]을 눈에 걸리는 조각으로 — 읽지 않고 훑어도 누를 곳이 보인다
function Line({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]+\])/g);
  return <>{parts.map((p, i) => (p.startsWith("[") && p.endsWith("]") ? <b key={i} className="hr-guide-key">{p.slice(1, -1)}</b> : p))}</>;
}

function Entry({ e }: { e: HrGuideEntry }) {
  return (
    <>
      <ol className="hr-guide-steps">{e.steps.map((s, i) => <li key={i}><Line text={s} /></li>)}</ol>
      {(e.tips || []).length > 0 && (
        <aside className="hr-guide-note">
          <strong>주의할 것</strong>
          <ul>{e.tips!.map((t, i) => <li key={i}><Line text={t} /></li>)}</ul>
        </aside>
      )}
    </>
  );
}

export default function HrGuidePage() {
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const [picked, setPicked] = useState("");

  const view = useMemo(() => {
    if (!query) return HR_GUIDE;
    return HR_GUIDE.map((g) => ({ ...g, entries: g.entries.filter((e) => hit(e, query)) })).filter((g) => g.entries.length > 0);
  }, [query]);
  // 보이는 글을 한 줄로 — 고른 글, 앞·뒤 글을 여기서 찾는다
  const flat = useMemo(() => view.flatMap((g) => g.entries.map((e) => ({ id: idOf(g.group, e.label), group: g.group, e }))), [view]);
  const at = Math.max(0, flat.findIndex((x) => x.id === picked));   // 고른 글이 검색에서 빠지면 첫 글
  const cur = flat[at];
  const prev = at > 0 ? flat[at - 1] : null;
  const next = at < flat.length - 1 ? flat[at + 1] : null;

  // [이전]·[다음]으로 넘겨도 목차에서 지금 글이 보이게 — 목차 안에서만 민다
  const tocRef = useRef<HTMLElement>(null);
  const curId = cur?.id;
  useEffect(() => {
    const toc = tocRef.current, on = toc?.querySelector<HTMLElement>(".is-active");
    if (!toc || !on) return;
    const t = on.getBoundingClientRect().top - toc.getBoundingClientRect().top + toc.scrollTop, pad = 48;
    if (t < toc.scrollTop + pad) toc.scrollTop = Math.max(0, t - pad);
    else if (t + on.offsetHeight > toc.scrollTop + toc.clientHeight - pad) toc.scrollTop = t + on.offsetHeight - toc.clientHeight + pad;
  }, [curId]);

  function open(id: string) {
    setPicked(id);
    window.scrollTo({ top: 0 });
  }

  return (
    <div className="b2b-container hr-guide">
      {/* 인쇄는 A4 세로, 모든 글을 편 채로 */}
      <style>{`@media print { @page { size: A4 portrait; margin: 14mm; } }`}</style>

      <header className="b2b-page-head">
        <div>
          <h1 className="b2b-page-title">사용 가이드</h1>
          <p className="b2b-page-subtitle">마지막 갱신 {HR_GUIDE_UPDATED}</p>
        </div>
        <div className="b2b-page-actions hr-noprint">
          <button type="button" className="b2b-btn-secondary" onClick={() => window.print()}>가이드 인쇄</button>
        </div>
      </header>

      <div className="hr-guide-cols hr-screen-only">
        <nav className="hr-guide-toc" aria-label="가이드 목차" ref={tocRef}>
          <input type="search" className="b2b-input" placeholder="검색" aria-label="가이드 검색" value={q} onChange={(e) => setQ(e.target.value)} />
          {query && <p className="hr-guide-count">{flat.length === 0 ? "결과 없음" : `${flat.length}개 항목`}</p>}
          {view.map((g) => (
            <div key={g.group} className="hr-guide-tocgroup">
              <p>{g.group}</p>
              {g.entries.map((e) => {
                const id = idOf(g.group, e.label);
                const on = cur?.id === id;
                return <button key={id} type="button" className={on ? "is-active" : ""} aria-current={on ? "true" : undefined} onClick={() => open(id)}>{e.label}</button>;
              })}
            </div>
          ))}
        </nav>

        {cur && (
          <article className="hr-guide-doc" key={cur.id}>
            <p className="hr-guide-crumb">{cur.group}</p>
            <h2>{cur.e.label}</h2>
            <Entry e={cur.e} />
            {cur.e.href && <Link href={cur.e.href} prefetch={false} className="b2b-btn-secondary hr-guide-go">화면 열기</Link>}
            {(prev || next) && (
              <div className="hr-guide-pager">
                {prev ? <button type="button" onClick={() => open(prev.id)}><span>이전</span>{prev.e.label}</button> : <span />}
                {next ? <button type="button" className="is-next" onClick={() => open(next.id)}><span>다음</span>{next.e.label}</button> : <span />}
              </div>
            )}
          </article>
        )}
      </div>

      {/* 인쇄용 — 모든 글을 묶음 순서대로 */}
      <div className="hr-print-only hr-guide-print">
        {HR_GUIDE.map((g) => (
          <section key={g.group}>
            <h2>{g.group}</h2>
            {g.entries.map((e) => (
              <div key={e.label} className="hr-guide-printitem">
                <h3>{e.label}</h3>
                <Entry e={e} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
