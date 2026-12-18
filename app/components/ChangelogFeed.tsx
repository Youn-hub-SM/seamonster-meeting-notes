"use client";

// 업데이트 노트 목록 — 메뉴에서 여는 창(UpdatesPanel)과 /updates 화면이 같이 쓴다. 데이터는 app/lib/changelog.ts.
//  모양(2026-12-18, 급여 창의 [업데이트]와 같게): 상자 없이 날짜 → 제목 → 내용. 모양은 globals.css .change-*.
//  메뉴로 좁히기: 화면에서는 조각(.sm-tab), 좁은 창(compact)에서는 고르는 칸 하나.
//  '새 글' = seenAt(이 브라우저에서 마지막으로 본 시각) 뒤의 날짜. 주지 않으면 최근 7일(app/lib/updates-seen.ts 와 같은 규칙).

import { useMemo, useState } from "react";
import { CHANGELOG, changeMenu, MENU_ORDER } from "@/app/lib/changelog";
import { isNewUpdate } from "@/app/lib/updates-seen";

const TAG_STYLE: Record<string, { bg: string; color: string }> = {
  신규: { bg: "var(--sm-success-bg)", color: "var(--sm-success)" },
  개선: { bg: "var(--sm-orange-light)", color: "var(--sm-orange-hover)" },
  수정: { bg: "var(--sm-warning-bg)", color: "var(--sm-warning)" },
};

function dateText(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  return `${y}년 ${m}월 ${day}일`;
}

export default function ChangelogFeed({ compact = false, seenAt = null }: { compact?: boolean; seenAt?: number | null }) {
  const [menu, setMenu] = useState("전체");
  const now = Date.now();

  // 메뉴별 건수 + 등장 메뉴 — nav 순서대로
  const { menus, counts } = useMemo(() => {
    const c = new Map<string, number>();
    for (const e of CHANGELOG) c.set(changeMenu(e.tool), (c.get(changeMenu(e.tool)) || 0) + 1);
    const present = [...c.keys()];
    const ordered = MENU_ORDER.filter((m) => c.has(m)).concat(present.filter((m) => !MENU_ORDER.includes(m)));
    return { menus: ordered, counts: c };
  }, []);

  const filtered = useMemo(() => (menu === "전체" ? CHANGELOG : CHANGELOG.filter((c) => changeMenu(c.tool) === menu)), [menu]);

  // 날짜별 묶기 (필터 적용 후, CHANGELOG 는 최신순)
  const groups = useMemo(() => {
    const gs: { date: string; items: typeof CHANGELOG }[] = [];
    const byDate = new Map<string, number>();
    for (const c of filtered) {
      let gi = byDate.get(c.date);
      if (gi === undefined) { gi = gs.length; byDate.set(c.date, gi); gs.push({ date: c.date, items: [] }); }
      gs[gi].items.push(c);
    }
    return gs;
  }, [filtered]);

  return (
    <>
      {compact ? (
        <select className="b2b-input change-menu" aria-label="메뉴" value={menu} onChange={(e) => setMenu(e.target.value)}>
          <option value="전체">전체 {CHANGELOG.length}</option>
          {menus.map((m) => <option key={m} value={m}>{m} {counts.get(m) || 0}</option>)}
        </select>
      ) : (
        <div className="sm-tabs" style={{ flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
          <button className={`sm-tab ${menu === "전체" ? "is-active" : ""}`} onClick={() => setMenu("전체")}>전체<span className="sm-tab-count">{CHANGELOG.length}</span></button>
          {menus.map((m) => (
            <button key={m} className={`sm-tab ${menu === m ? "is-active" : ""}`} onClick={() => setMenu(m)}>{m}<span className="sm-tab-count">{counts.get(m) || 0}</span></button>
          ))}
        </div>
      )}

      <div className="changelog-list">
        {groups.length === 0 ? (
          <div className="b2b-empty">해당 메뉴의 업데이트가 없습니다.</div>
        ) : groups.map((g) => (
          <section key={g.date} className="change-day">
            <p className="change-day-head">
              {dateText(g.date)}
              {isNewUpdate(g.date, seenAt, now) && <span className="change-new">새 글</span>}
            </p>
            {g.items.map((c, i) => {
              const tag = TAG_STYLE[c.tag] ?? TAG_STYLE["개선"];
              return (
                <article key={i} className="change-row">
                  <h3 className="change-row-title">{c.title}</h3>
                  <p className="change-row-meta">
                    <span className="change-tag" style={{ background: tag.bg, color: tag.color }}>{c.tag}</span>
                    <span className="change-tool">{c.tool}</span>
                  </p>
                  <p className="change-desc">{c.desc}</p>
                </article>
              );
            })}
          </section>
        ))}
      </div>
    </>
  );
}
