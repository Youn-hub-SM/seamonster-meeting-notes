"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { GUIDE, GUIDE_UPDATED, type GuideEntry } from "@/app/lib/guide-data";
import { matchesGuideEntry as matches } from "@/app/lib/guide-search";

// 사용 가이드 — 전 기능의 사용 단계. 검색은 메뉴명·설명·단계·검색어 전체를 훑는다.
//  데이터는 app/lib/guide-data.ts 하나 — 기능이 바뀌면 그 커밋에서 같이 고친다(CLAUDE.md 규칙).
//  배치(2026-12-18, 급여 창의 사용 가이드와 같은 모양): 왼쪽 = 찾기와 목차, 오른쪽 = 고른 글 한 편.
//  한 번에 한 편만 보여 눈이 갈 곳이 하나다. 모양은 app/guide/guide.css(.gd-*).
//  ?q= 는 홈 '가이드 검색'(2026-10-14 D4)·전역 검색(Ctrl+K)이 넘기는 검색어 — 검색칸 초기값으로 쓴다(useSearchParams 는 Suspense 경계 필요, 로그인 화면과 같은 구조).
//  이 화면에 있는 채로 전역 검색에서 다른 가이드를 고르면 ?q= 만 바뀌므로, 검색어를 key 로 삼아 화면을 새로 연다.
//  매처(초성·영문자판)는 app/lib/guide-search.ts — 전역 검색 '가이드' 묶음과 같은 규칙을 쓴다.

export default function GuidePage() {
  return (
    <Suspense fallback={<div className="b2b-loading">불러오는 중...</div>}>
      <GuideByQuery />
    </Suspense>
  );
}

function GuideByQuery() {
  const initial = useSearchParams().get("q") || "";
  return <GuideInner key={initial} initial={initial} />;
}

type Flat = { id: string; category: string; tool: string; e: GuideEntry };
const idOf = (category: string, tool: string, label: string) => `${category}::${tool}::${label}`;

// 글 속의 [버튼 이름]을 눈에 걸리는 조각으로 — 읽지 않고 훑어도 누를 곳이 보인다
function Line({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]+\])/g);
  return <>{parts.map((p, i) => (p.startsWith("[") && p.endsWith("]") ? <b key={i} className="gd-key">{p.slice(1, -1)}</b> : p))}</>;
}

function GuideInner({ initial }: { initial: string }) {
  const [q, setQ] = useState(initial);
  const query = q.trim(); // 소문자화는 공용 매처가 한다 — 미리 낮추면 시프트 자모(ㄲㅆ)를 잃는다
  const [picked, setPicked] = useState("");

  const view = useMemo(() => {
    if (!query) return GUIDE;
    return GUIDE.map((cat) => ({
      ...cat,
      tools: cat.tools
        .map((t) => ({ ...t, entries: t.entries.filter((e) => matches(e, query)) }))
        .filter((t) => t.entries.length > 0),
    })).filter((cat) => cat.tools.length > 0);
  }, [query]);

  // 보이는 글을 한 줄로 — 고른 글, 앞·뒤 글을 여기서 찾는다
  const flat = useMemo<Flat[]>(
    () => view.flatMap((cat) => cat.tools.flatMap((t) => t.entries.map((e) => ({ id: idOf(cat.category, t.tool, e.label), category: cat.category, tool: t.tool, e })))),
    [view]
  );
  const at = Math.max(0, flat.findIndex((x) => x.id === picked)); // 고른 글이 검색에서 빠지면 첫 글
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
    <div className="b2b-container gd-root">
      <header className="b2b-page-head">
        <div>
          <h1 className="b2b-page-title">사용 가이드</h1>
          <p className="b2b-page-subtitle">마지막 갱신 {GUIDE_UPDATED}</p>
        </div>
      </header>

      <div className="gd-cols">
        <nav className="gd-toc" aria-label="가이드 목차" ref={tocRef}>
          <input type="search" className="b2b-input" placeholder="검색" aria-label="가이드 검색" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          {query && <p className="gd-count">{flat.length === 0 ? "결과 없음" : `${flat.length}개 항목`}</p>}
          {view.map((cat) => (
            <div key={cat.category} className="gd-tocgroup">
              <p>{cat.category}</p>
              {cat.tools.map((t) => {
                // 글이 여럿인 도구는 도구 이름을 한 줄 두고 그 아래로 들여 쓴다. 글이 하나면 그 글만
                const many = t.entries.length > 1;
                return [
                  many ? <p key={`${t.tool}::tool`} className="gd-toctool">{t.tool}</p> : null,
                  ...t.entries.map((e) => {
                    const id = idOf(cat.category, t.tool, e.label);
                    const on = cur?.id === id;
                    return (
                      <button key={id} type="button" className={`${many ? "is-sub" : ""}${on ? " is-active" : ""}`} aria-current={on ? "true" : undefined} onClick={() => open(id)}>
                        {e.label}
                      </button>
                    );
                  }),
                ];
              })}
            </div>
          ))}
        </nav>

        {cur && (
          <article className="gd-doc" key={cur.id}>
            <p className="gd-crumb">{cur.tool === cur.e.label ? cur.category : `${cur.category} · ${cur.tool}`}</p>
            <h2>{cur.e.label}</h2>
            <p className="gd-what">{cur.e.what}</p>
            <ol className="gd-steps">{cur.e.steps.map((s, i) => <li key={i}><Line text={s} /></li>)}</ol>
            {(cur.e.tips || []).length > 0 && (
              <aside className="gd-note">
                <strong>주의할 것</strong>
                <ul>{cur.e.tips!.map((t, i) => <li key={i}><Line text={t} /></li>)}</ul>
              </aside>
            )}
            <Link href={cur.e.href} prefetch={false} className="b2b-btn-secondary gd-go">화면 열기</Link>
            {(prev || next) && (
              <div className="gd-pager">
                {prev ? <button type="button" onClick={() => open(prev.id)}><span>이전</span>{prev.e.label}</button> : <span />}
                {next ? <button type="button" className="is-next" onClick={() => open(next.id)}><span>다음</span>{next.e.label}</button> : <span />}
              </div>
            )}
          </article>
        )}
      </div>
    </div>
  );
}
