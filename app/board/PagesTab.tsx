"use client";

// 주요 지표 [페이지] 탭(2026-12-07) — 디자이너가 만든 페이지 하나하나의 결과를 본다: 방문 → 장바구니·바로구매 → 주문서 → 결제 완료.
//  첫 화면은 묶음(상품 페이지 · 랜딩 페이지 · 정기배송)마다의 대시보드 — 단계 타일·흐름 그림·단계 사이 전환율의 날짜별 추이(2026-12-07 대표: 데이터라이즈의 퍼널 화면처럼, 등수는 빼고).
//  그 아래 목록에서 줄을 누르면 그 페이지의 흐름·스크롤·누른 자리·보인 구역·들어온 곳이 열리고, 다른 페이지와 나란히 놓고 견줄 수 있다.
//  숫자는 /api/board/pages(app/lib/board-pages.ts)가 GA4 에서 고른 기간 통째로 받는다. 주소 ?tab=pages&p=<페이지>&vs=<비교할 페이지> 로 같은 화면을 다시 연다.
import { useEffect, useMemo, useRef, useState } from "react";
import { LineChart, FunnelChart, Donut, PIE_COLORS } from "@/app/components/charts";
import { pctChange } from "@/app/lib/board-types";
import { GROUPS, FLOW_STEPS, SUB_STEPS, SCROLL_EVENTS, AREA_NAMES, OPT_STEP, versionBase, stepName, goalNames, tallyNames, itemStep, type PageGroup, type PageRow, type PageList, type PageDetail, type PageAction, type SubFlow, type GroupDash, type PageGoal, type GoalStep } from "@/app/lib/board-pages-types";

const SITE = "https://seamonster.kr";
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
const n0 = (n: number) => Math.round(n).toLocaleString();
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : "-");
const barW = (a: number, b: number) => `${b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0}%`;
// 직전 같은 길이 기간 대비 — 수는 %, 비율은 %p. 늘면 좋은 숫자만 쓴다(page.tsx 의 증감 표시와 같은 모양)
const Delta = ({ v, unit, flat }: { v: number | null; unit: "%" | "%p"; flat: number }) => {
  if (v == null) return <span className="bd-delta is-flat">-</span>;
  const r = Math.round(v * 10) / 10;
  return <span className={`bd-delta is-${Math.abs(r) < flat ? "flat" : r > 0 ? "good" : "bad"}`}>{`${r > 0 ? "▲" : r < 0 ? "▼" : ""} ${Math.abs(r)}${unit}`.trim()}</span>;
};
const NumDelta = ({ cur, prev }: { cur: number; prev: number | null | undefined }) => <Delta v={pctChange(cur, prev ?? null)} unit="%" flat={1} />;
const rateOf = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
const RateDelta = ({ cur, prev }: { cur: [number, number]; prev: [number, number] | null }) => {
  const c = rateOf(cur[0], cur[1]), p = prev ? rateOf(prev[0], prev[1]) : null;
  return <Delta v={c != null && p != null ? c - p : null} unit="%p" flat={0.05} />;
};
const DEVICE: Record<string, string> = { mobile: "모바일", desktop: "PC", tablet: "태블릿", "smart tv": "TV" };

// 서버에서 한 번 받는다 — 주소가 바뀌거나 다시 계산(nonce)이면 다시. nonce 가 바뀌어 다시 받을 때는 그날 받아 둔 답을 쓰지 않게 한다
function useRes<T>(url: string | null, field: "list" | "detail" | "sub", nonce: number) {
  const [st, setSt] = useState<{ url: string; data: T | null; error: string }>({ url: "", data: null, error: "" });
  const seen = useRef(nonce);
  useEffect(() => {
    if (!url) return;
    const force = seen.current !== nonce;
    seen.current = nonce;
    const ac = new AbortController();
    setSt({ url, data: null, error: "" });
    (async () => {
      try {
        const r = await fetch(`${url}${force ? "&force=1" : ""}`, { cache: "no-store", signal: ac.signal });
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Record<string, unknown>;
        if (!r.ok || !j.ok || !j[field]) throw new Error(j.error || "페이지 숫자를 불러오지 못했습니다");
        setSt({ url, data: j[field] as T, error: "" });
      } catch (e) {
        if (ac.signal.aborted) return;
        setSt({ url, data: null, error: e instanceof Error ? e.message : "페이지 숫자를 불러오지 못했습니다" });
      }
    })();
    return () => ac.abort();
  }, [url, field, nonce]);
  const cur = st.url === url ? st : { data: null, error: "" };
  return { data: cur.data, error: cur.error, loading: !!url && !cur.data && !cur.error };
}

function Card({ title, right, wide, w, children }: { title: string; right?: React.ReactNode; wide?: boolean; w?: 3 | 4 | 6 | 12; children: React.ReactNode }) {
  return (
    <section className={["bd-card", w ? `bd-c${w}` : "", wide ? "is-wide" : ""].filter(Boolean).join(" ")}>
      <div className="bd-card-head"><span className="bd-card-title">{title}</span>{right}</div>
      {children}
    </section>
  );
}
const Bar = ({ value, max, children }: { value: number; max: number; children: React.ReactNode }) => (
  <span className="bd-cellbar"><i style={{ width: barW(value, max) }} /><span>{children}</span></span>
);
const Empty = () => <div className="b2b-empty">기록이 없습니다.</div>;

// 흐름표 — 단계마다 사용자 수(막대), 첫 단계 대비, 앞 단계 대비
//  extra = 흐름 밖에서 센 숫자 한 줄(정기배송의 카페24 신청 건수) — 첫 단계 대비만 보인다
function FlowTable({ names, steps, prev, lastUnit = "명", extra }: { names: readonly string[]; steps: number[]; prev?: number[] | null; lastUnit?: string; extra?: { name: string; value: number; unit: string } | null }) {
  return (
    <div className="b2b-table-wrap bd-table-wrap">
      <table className="b2b-table is-compact">
        <thead><tr><th>단계</th><th className="bd-w45">사용자</th><th className="num">{names[0]} 대비</th><th className="num">앞 단계 대비</th>{prev && <th className="num">직전 대비</th>}</tr></thead>
        <tbody>
          {names.map((name, i) => (
            <tr key={name}>
              <td>{name}</td>
              <td><Bar value={steps[i] || 0} max={steps[0] || 0}>{n0(steps[i] || 0)}{i === names.length - 1 ? lastUnit : "명"}</Bar></td>
              <td className="num">{pct(steps[i] || 0, steps[0] || 0)}</td>
              <td className="num">{i === 0 ? "" : pct(steps[i] || 0, steps[i - 1] || 0)}</td>
              {prev && <td className="num"><NumDelta cur={steps[i] || 0} prev={prev[i]} /></td>}
            </tr>
          ))}
          {extra && (
            <tr>
              <td>{extra.name}</td>
              <td><Bar value={extra.value} max={steps[0] || 0}>{n0(extra.value)}{extra.unit}</Bar></td>
              <td className="num">{pct(extra.value, steps[0] || 0)}</td>
              <td />
              {prev && <td />}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ── 목록 ──
//  전환 기준을 따로 정한 페이지는 단계가 다르다(방문 → (중간) → 전환) — 가운데 두 칸은 비우고, 끝 칸에 전환 수와 그 기준의 이름을 둔다
//  칸은 묶음마다 다르다 — 상품: 방문 · 구매 창·옵션 선택 · 장바구니·바로구매 · 주문서 · 전환, 정기배송: 옵션 칸 없이,
//  랜딩: 방문 · 핵심 행동 · 목표(2026-12-07 피드백: 랜딩은 페이지마다 목표가 다르다 — 방문 → 핵심 행동 → 목표 3칸).
//  가운데 칸의 key 는 's:<단계 이름>' — 그 줄의 단계 이름(names)에서 찾는다. 'mid' = 그 줄의 둘째 단계(단계가 셋 이상일 때).
type SortKey = string;
const stepCols = (names: readonly string[]): [SortKey, string][] => names.map((n) => [`s:${n}`, n]);
const sortsOf = (group: PageGroup): [SortKey, string][] => [
  ["visit", FLOW_STEPS[0]], ["delta", "직전 대비"],
  ...(group === "landing" ? ([["mid", "핵심 행동"]] as [SortKey, string][]) : stepCols([...(group === "product" ? [OPT_STEP] : []), FLOW_STEPS[1], FLOW_STEPS[2]])),
  ["done", group === "landing" ? "목표" : "전환"], ["rate", "전환율"],
];
const lastOf = (s: number[]) => s[s.length - 1] || 0;
const rowNames = (r: PageRow) => r.names ?? goalNames(r.goal);
const stepAt = (r: PageRow, name: string) => { const i = rowNames(r).indexOf(name); return r.steps && i > 0 && i < r.steps.length - 1 ? r.steps[i] : null; };
const midOf = (r: PageRow) => (r.steps && r.steps.length >= 3 ? { value: r.steps[1], name: rowNames(r)[1] } : null);
const sortVal = (r: PageRow, k: SortKey) => {
  const s = r.steps;
  if (k === "delta") return pctChange(r.sessions, r.prevSessions ?? null) ?? -Infinity;
  if (!s) return k === "visit" ? r.sessions : -1;
  if (k === "mid") return midOf(r)?.value ?? -1;
  if (k.startsWith("s:")) return stepAt(r, k.slice(2)) ?? -1;
  return k === "visit" ? s[0] : k === "done" ? lastOf(s) : s[0] > 0 ? lastOf(s) / s[0] : 0;
};
function PageTable({ rows, group, onOpen }: { rows: PageRow[]; group: PageGroup; onOpen: (key: string) => void }) {
  const SORTS = sortsOf(group);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "visit", desc: true });
  const sorted = [...rows].sort((a, b) => (sortVal(a, sort.key) - sortVal(b, sort.key)) * (sort.desc ? -1 : 1));
  const maxRate = Math.max(0.0001, ...rows.map((r) => sortVal(r, "rate")));
  if (!rows.length) return <Empty />;
  return (
    <div className="b2b-table-wrap bd-table-wrap bd-pg-list">
      <table className="b2b-table is-compact is-clickable">
        <thead>
          <tr>
            <th className="bd-w30">페이지</th>
            {SORTS.map(([k, label]) => (
              <th key={k} className={k === "rate" ? undefined : "num"} aria-sort={sort.key === k ? (sort.desc ? "descending" : "ascending") : undefined}>
                <button type="button" className="bd-th-btn" onClick={() => setSort((s) => ({ key: k, desc: s.key === k ? !s.desc : true }))}>
                  {label}<span className="bd-th-arrow">{sort.key === k ? (sort.desc ? "▼" : "▲") : ""}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const s = r.steps, names = rowNames(r), mid = midOf(r);
            return (
              <tr key={r.key} onClick={() => onOpen(r.key)}>
                <td>
                  <button type="button" className="bd-pg-open" onClick={(e) => { e.stopPropagation(); onOpen(r.key); }}>{r.name}</button>
                  {r.name !== r.path && <span className="bd-pg-sub bd-path" title={r.path}>{r.path}</span>}
                </td>
                <td className="num">{s ? `${n0(s[0])}명` : "-"}</td>
                <td className="num"><NumDelta cur={r.sessions} prev={r.prevSessions} /></td>
                {SORTS.filter(([k]) => k === "mid" || k.startsWith("s:")).map(([k]) => {
                  if (k === "mid") return <td key={k} className="num">{mid ? `${n0(mid.value)}명` : "-"}{mid && <span className="bd-pg-sub">{mid.name}</span>}</td>;
                  const v = stepAt(r, k.slice(2));
                  return <td key={k} className="num">{v != null ? `${n0(v)}명` : "-"}</td>;
                })}
                <td className="num">{s ? `${n0(lastOf(s))}${r.byTally ? "건" : "명"}` : "-"}<span className="bd-pg-sub">{names[names.length - 1]}</span></td>
                <td>{s ? <Bar value={sortVal(r, "rate")} max={maxRate}>{pct(lastOf(s), s[0])}</Bar> : "-"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── 묶음 대시보드 ── 위: 단계 타일 + 흐름 그림. 아래: 단계 사이 전환율과 그 날짜별 추이(단계마다 카드 하나)
const rate = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
function GroupBoard({ d }: { d: GroupDash }) {
  const labels = d.days.map(md);
  const names = d.names ?? [...FLOW_STEPS], p = d.prev ?? null;
  // 전환율 카드는 단계 수 - 1 장 — 3장은 셋씩, 4장은 넷씩, 5장은 다섯씩 한 줄에
  const n = names.length, four = n === 5, five = n >= 6;
  const cards = names.slice(1).map((name, k) => {
    const i = k + 1;
    return (
      <Card key={name} w={five ? undefined : four ? 3 : 4} title={`${names[i - 1]} → ${name}`} right={<span className="bd-pg-rateset"><RateDelta cur={[d.steps[i] || 0, d.steps[i - 1] || 0]} prev={p ? [p[i] || 0, p[i - 1] || 0] : null} /><span className="bd-pg-rate">{pct(d.steps[i] || 0, d.steps[i - 1] || 0)}</span></span>}>
        <LineChart smooth area width={five ? 264 : four ? 330 : 440} height={210} periods={labels} unit="%" yMax={100} fmtTip={(v) => v.toFixed(1)} series={[{ key: "전환율", values: d.days.map((_, x) => { const v = rate(d.daily[i]?.[x] ?? 0, d.daily[i - 1]?.[x] ?? 0); return v == null ? null : Math.min(100, v); }), color: PIE_COLORS[0] }]} />
      </Card>
    );
  });
  return (
    <>
      <section className="bd-card bd-c12">
        <div className={`bd-strip ${five ? "bd-pg-strip6" : four ? "bd-pg-strip5" : "bd-pg-strip4"}`}>
          {names.map((name, i) => (
            <div key={name} className="bd-score">
              <div className="bd-score-label">{i + 1}. {name}</div>
              <div className="bd-score-value">{pct(d.steps[i] || 0, d.steps[0] || 0)}</div>
              <div className="bd-score-sub"><NumDelta cur={d.steps[i] || 0} prev={p?.[i]} /><span>{n0(d.steps[i] || 0)}명</span></div>
            </div>
          ))}
        </div>
        <FunnelChart steps={names.map((label, i) => ({ label, value: d.steps[i] || 0 }))} />
      </section>
      {five ? <div className="bd-c12 bd-pg-rates5">{cards}</div> : cards}
    </>
  );
}

// ── 페이지 하나 ──
function ActionTable({ head, rows, total, withCount, byLabel }: { head: string; rows: PageAction[]; total: number; withCount?: boolean; byLabel?: boolean }) {
  // 보인 구역의 이름이 번호로 시작하면(01_hero …) 페이지에 놓인 순서대로, 아니면 많이 본 순서대로
  const list = byLabel && rows.length > 0 && rows.filter((r) => /^\d/.test(r.label)).length * 2 >= rows.length
    ? [...rows].sort((a, b) => a.area.localeCompare(b.area) || a.label.localeCompare(b.label, "ko", { numeric: true }))
    : rows;
  const max = Math.max(1, ...rows.map((r) => r.sessions));
  if (!rows.length) return <Empty />;
  return (
    <div className="b2b-table-wrap bd-table-wrap">
      <table className="b2b-table is-compact">
        <thead><tr><th className="bd-w45">{head}</th><th>방문</th><th className="num">비율</th>{withCount && <th className="num">횟수</th>}</tr></thead>
        <tbody>
          {list.map((r) => (
            <tr key={`${r.area}|${r.label}`}>
              <td>{AREA_NAMES[r.area] || r.area}{r.label && <span className="bd-pg-sub">{r.label}</span>}</td>
              <td><Bar value={r.sessions} max={max}>{n0(r.sessions)}</Bar></td>
              <td className="num">{pct(r.sessions, total)}</td>
              {withCount && <td className="num">{n0(r.count)}회</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
// 전환 기준 — 이 페이지가 무엇을 하게 하려는 페이지인가. 결제 완료(기본)나 이 페이지에서 누른 자리 중 하나를 고른다(팀 공용, 고르면 바로 저장).
//  자리를 고르면 중간 단계와, 나란히 볼 탈리 폼(제출 건수)을 더 고를 수 있다.
//  전환 기준에는 '상품 결제'도 있다(이 페이지를 본 사람 중 그 상품을 산 사람) — 상품은 목록에 오른 상품 페이지에서 고른다. 이때 탈리 폼은 쓰지 않는다.
const optVal = (g: GoalStep) => `${g.area}\u0001${g.label}`;
type Item = { id: string; name: string };
const ITEM = "item:";
function GoalBar({ pageKey, goal, clicks, items, onSaved }: { pageKey: string; goal: PageGoal | null; clicks: PageAction[]; items: Item[]; onSaved: () => void }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [forms, setForms] = useState<{ id: string; name: string }[] | null>(null);
  const on = !!goal;
  useEffect(() => {
    if (!on) return;
    let live = true;
    fetch("/api/voc/tally/forms", { cache: "no-store" }).then((r) => r.json()).then((j: { ok?: boolean; forms?: { id: string; name: string }[] }) => { if (live) setForms(j.ok && j.forms ? j.forms : []); }).catch(() => { if (live) setForms([]); });
    return () => { live = false; };
  }, [on]);
  const opts: GoalStep[] = [];
  for (const g of [...(goal ? [...(goal.item ? [] : [goal]), ...(goal.mid ? [goal.mid] : [])] : []), ...clicks]) if (!opts.some((o) => optVal(o) === optVal(g))) opts.push({ area: g.area, label: g.label });
  const pick = (v: string) => opts.find((o) => optVal(o) === v) ?? null;
  const itemList = [...(goal?.item && !items.some((x) => x.id === goal.item?.id) ? [goal.item] : []), ...items];
  const pickGoal = (v: string) => {
    if (v.startsWith(ITEM)) { const it = itemList.find((x) => x.id === v.slice(ITEM.length)); return it ? save({ area: "purchase", label: it.id, item: it, mid: goal?.mid ?? null, tally: null }) : undefined; }
    const g = pick(v);
    return save(g ? { ...g, mid: goal?.mid && optVal(goal.mid) !== optVal(g) ? goal.mid : null, tally: goal?.item ? null : goal?.tally ?? null, item: null } : null);
  };
  const formList = [...(goal?.tally && !(forms ?? []).some((f) => f.id === goal.tally?.id) ? [goal.tally] : []), ...(forms ?? [])];
  const save = async (next: PageGoal | null) => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/board/pages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: pageKey, goal: next }) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || !j.ok) throw new Error(j.error || "전환 기준을 저장하지 못했습니다");
      onSaved();
    } catch (e) { setErr(e instanceof Error ? e.message : "전환 기준을 저장하지 못했습니다"); setBusy(false); }
  };
  return (
    <div className="bd-pg-goal is-wide">
      <label className="bd-pg-field"><span>전환 기준</span>
        <select className="b2b-select bd-pg-select" disabled={busy} value={goal ? (goal.item ? `${ITEM}${goal.item.id}` : optVal(goal)) : ""} onChange={(e) => { pickGoal(e.target.value); }}>
          <option value="">{FLOW_STEPS[3]}</option>
          {opts.length > 0 && <optgroup label="누른 자리">{opts.map((o) => <option key={optVal(o)} value={optVal(o)}>{stepName(o)}</option>)}</optgroup>}
          {itemList.length > 0 && <optgroup label="상품 결제">{itemList.map((x) => <option key={x.id} value={`${ITEM}${x.id}`}>{itemStep(x.name)}</option>)}</optgroup>}
        </select>
      </label>
      {goal && (
        <label className="bd-pg-field"><span>중간 단계</span>
          <select className="b2b-select bd-pg-select" disabled={busy} value={goal.mid ? optVal(goal.mid) : ""} onChange={(e) => save({ ...goal, mid: pick(e.target.value) })}>
            <option value="">없음</option>
            {opts.filter((o) => goal.item || optVal(o) !== optVal(goal)).map((o) => <option key={optVal(o)} value={optVal(o)}>{stepName(o)}</option>)}
          </select>
        </label>
      )}
      {goal && !goal.item && (
        <label className="bd-pg-field"><span>탈리 폼</span>
          <select className="b2b-select bd-pg-select" disabled={busy || !forms} value={goal.tally?.id ?? ""} onChange={(e) => save({ ...goal, tally: formList.find((f) => f.id === e.target.value) ?? null })}>
            <option value="">없음</option>
            {formList.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
      )}
      {err && <div className="b2b-error">{err}</div>}
    </div>
  );
}
function PagePanel({ row, pageKey, from, to, nonce, half, items, onGoal }: { row: PageRow | null; pageKey: string; from: string; to: string; nonce: number; half: boolean; items: Item[]; onGoal: () => void }) {
  const res = useRes<PageDetail>(`/api/board/pages?from=${from}&to=${to}&key=${encodeURIComponent(pageKey)}`, "detail", nonce);
  const [dev, setDev] = useState<number | null>(null);
  const d = res.data;
  const name = row?.name ?? pageKey, path = row?.path ?? (pageKey.startsWith("/") ? pageKey : "");
  const devices: [string, number][] = (d?.devices ?? []).map((x) => [DEVICE[x.name] || x.name, x.sessions]);
  const srcMax = Math.max(1, ...(d?.sources ?? []).map((s) => s.sessions));
  const names = d?.names ?? (d?.byTally && d.goal ? tallyNames(d.goal) : goalNames(d?.goal));
  const devNames = d?.byTally ? goalNames(d.goal) : names;   // 기기별 흐름의 마지막 칸은 탈리가 아니라 버튼 클릭이다
  const devRate = (st: number[]) => (st[0] > 0 ? (st[st.length - 1] || 0) / st[0] : 0);
  const devMax = Math.max(0.0001, ...(d?.byDevice ?? []).map((x) => devRate(x.steps)));
  return (
    <div className={`bd-pg-col${half ? " is-half" : ""}`}>
      <h2 className="bd-section bd-pg-title">
        <span className="bd-pg-name">{name}</span>
        {path && <a className="bd-pg-link" href={`${SITE}${path}`} target="_blank" rel="noreferrer">{path}</a>}
      </h2>
      {res.error ? <div className="b2b-error is-wide">{res.error}</div>
        : !d ? <div className="b2b-loading is-wide">불러오는 중...</div>
        : <>
          <GoalBar pageKey={pageKey} goal={d.goal ?? null} clicks={d.clicks} items={items} onSaved={onGoal} />
          <Card title="흐름" wide right={d.tally && "ok" in d.tally ? <span className="b2b-error">{d.tally.error}</span> : undefined}>
            <FlowTable names={names} steps={d.steps} prev={d.prev?.steps} lastUnit={d.byTally ? "건" : "명"} />
          </Card>
          <Card title="기기별 흐름" wide>
            {d.byDevice?.length ? (
              <div className="b2b-table-wrap bd-table-wrap">
                <table className="b2b-table is-compact">
                  <thead><tr><th>기기</th>{devNames.map((n) => <th key={n} className="num">{n}</th>)}<th className="bd-w30">전환율</th></tr></thead>
                  <tbody>
                    {d.byDevice.map((x) => (
                      <tr key={x.name}>
                        <td>{DEVICE[x.name] || x.name}</td>
                        {devNames.map((n, i) => <td key={n} className="num">{n0(x.steps[i] || 0)}명</td>)}
                        <td><Bar value={devRate(x.steps)} max={devMax}>{pct(x.steps[x.steps.length - 1] || 0, x.steps[0] || 0)}</Bar></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty />}
          </Card>
          <Card title="날짜별 방문" right={d.prev ? <NumDelta cur={d.sessions} prev={d.prev.sessions} /> : undefined}>
            <LineChart smooth area periods={d.days.map(md)} unit="회" series={[{ key: "방문", values: d.daily, color: PIE_COLORS[0] }]} />
          </Card>
          <Card title="기기">
            {devices.length ? (
              <div className="bd-donut">
                <Donut data={devices} colors={PIE_COLORS} size={148} center={n0(d.sessions)} centerSub="방문" active={dev} onActive={setDev} />
                <div className="bd-donut-legend" onMouseLeave={() => setDev(null)}>
                  {devices.map(([nm, v], i) => (
                    <div key={nm} className={`sm-between bd-donut-row${dev != null && dev !== i ? " is-dim" : ""}`} onMouseEnter={() => setDev(i)}>
                      <span className="sm-row bd-donut-name"><span className="sm-stat-hero-dot" style={{ background: PIE_COLORS[i] }} /><span className="sm-ellipsis">{nm}</span></span>
                      <span className="num">{n0(v)} · {pct(v, d.sessions)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : <Empty />}
          </Card>
          <Card title="스크롤">
            <div className="b2b-table-wrap bd-table-wrap">
              <table className="b2b-table is-compact">
                <thead><tr><th>깊이</th><th className="bd-w45">방문</th><th className="num">비율</th></tr></thead>
                <tbody>
                  {SCROLL_EVENTS.map(([label], i) => (
                    <tr key={label}><td>{label}</td><td><Bar value={d.scroll[i] || 0} max={d.sessions}>{n0(d.scroll[i] || 0)}</Bar></td><td className="num">{pct(d.scroll[i] || 0, d.sessions)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="들어온 곳">
            {d.sources.length ? (
              <div className="b2b-table-wrap bd-table-wrap">
                <table className="b2b-table is-compact">
                  <thead><tr><th className="bd-w45">소스 / 매체</th><th>방문</th><th className="num">비율</th></tr></thead>
                  <tbody>
                    {d.sources.map((s) => (
                      <tr key={s.name}><td><span className="bd-path" title={s.name}>{s.name}</span></td><td><Bar value={s.sessions} max={srcMax}>{n0(s.sessions)}</Bar></td><td className="num">{pct(s.sessions, d.sessions)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty />}
          </Card>
          <Card title="누른 자리"><ActionTable head="자리" rows={d.clicks} total={d.sessions} withCount /></Card>
          <Card title="보인 구역"><ActionTable head="구역" rows={d.views} total={d.sessions} byLabel /></Card>
        </>}
    </div>
  );
}

// ── 정기배송 전체 흐름 ──
//  GA 의 '결제 완료'는 정기 주문과 일반 주문을 가르지 못한다 — 카페24 에 실제로 들어온 신청 건수를 나란히 둔다(2026-12-07 대표: 나란히)
const SIGNUP = "카페24 신청";
function SubView({ from, to, nonce }: { from: string; to: string; nonce: number }) {
  const res = useRes<SubFlow>(`/api/board/pages?from=${from}&to=${to}&key=sub`, "sub", nonce);
  const s = res.data;
  if (res.error) return <div className="b2b-error bd-c12">{res.error}</div>;
  if (!s) return <div className="b2b-loading bd-c12">불러오는 중...</div>;
  const signups = "ok" in s.signups ? null : s.signups, cohorts = Array.isArray(s.cohorts) ? s.cohorts : null;
  const signTotal = signups ? signups.daily.reduce((a, b) => a + b, 0) : null;
  const refTotal = s.refs.reduce((a, r) => a + r.views, 0), refMax = Math.max(1, ...s.refs.map((r) => r.views));
  const tiles: [string, string][] = [
    [SUB_STEPS[0], `${n0(s.steps[0] || 0)}명`],
    ["정기배송 신청", signTotal == null ? "-" : `${n0(signTotal)}건`],
    ["장바구니 배너 클릭", `${n0(s.banner.count)}회`],
  ];
  return (
    <>
      <section className="bd-card bd-strip bd-pg-strip bd-c12">
        {tiles.map(([label, value]) => (
          <div key={label} className="bd-score"><div className="bd-score-label">{label}</div><div className="bd-score-value">{value}</div></div>
        ))}
      </section>
      <Card title="흐름" w={6}><FlowTable names={SUB_STEPS} steps={s.steps} prev={s.prevSteps} extra={signTotal == null ? null : { name: SIGNUP, value: signTotal, unit: "건" }} /></Card>
      <Card title="들어온 곳" w={6}>
        {s.refs.length ? (
          <div className="b2b-table-wrap bd-table-wrap">
            <table className="b2b-table is-compact">
              <thead><tr><th className="bd-w45">직전 화면</th><th>조회</th><th className="num">비율</th></tr></thead>
              <tbody>{s.refs.map((r) => <tr key={r.name}><td>{r.name}</td><td><Bar value={r.views} max={refMax}>{n0(r.views)}</Bar></td><td className="num">{pct(r.views, refTotal)}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <Empty />}
      </Card>
      <Card title="날짜별 신청" w={6}>
        {signups ? <LineChart smooth area periods={signups.days.map(md)} unit="건" series={[{ key: "신청", values: signups.daily, color: PIE_COLORS[0] }]} />
          : <div className="b2b-error">{"ok" in s.signups ? s.signups.error : ""}</div>}
      </Card>
      <Card title="신청한 달별 유지" w={6}>
        {!cohorts ? <div className="b2b-error">{"ok" in s.cohorts ? s.cohorts.error : ""}</div>
          : !cohorts.length ? <Empty />
          : (
            <div className="b2b-table-wrap bd-table-wrap">
              <table className="b2b-table is-compact">
                <thead><tr><th>신청한 달</th><th className="num">신청</th><th className="num">결제 2회 이상</th><th className="num">결제 3회 이상</th><th>3회 이상 비율</th><th className="num">이용중</th></tr></thead>
                <tbody>
                  {cohorts.map((c) => (
                    <tr key={c.month}>
                      <td>{c.month}</td><td className="num">{n0(c.n)}건</td><td className="num">{n0(c.r2)}건</td><td className="num">{n0(c.r3)}건</td>
                      <td><Bar value={c.r3} max={c.n}>{pct(c.r3, c.n)}</Bar></td><td className="num">{n0(c.active)}건</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </>
  );
}

// ── 탭 ──
export default function PagesTab({ from, to, nonce }: { from: string; to: string; nonce: number }) {
  const [sel, setSel] = useState<string | null>(null);   // 연 페이지(sub = 정기배송 전체 흐름)
  const [cmp, setCmp] = useState<string | null>(null);   // 나란히 놓고 견줄 페이지
  const [group, setGroup] = useState<PageGroup>("product");   // 첫 화면에서 보는 묶음(상품 페이지 · 랜딩 페이지 · 정기배송)
  // [다시 계산] — 보고 있는 것만 다시 받는다(목록을 보고 있으면 목록, 페이지를 열었으면 그 페이지)
  const [listN, setListN] = useState(0), [openN, setOpenN] = useState(0);
  const prevN = useRef(nonce);
  useEffect(() => {
    if (prevN.current === nonce) return;
    prevN.current = nonce;
    if (sel) setOpenN((x) => x + 1); else setListN((x) => x + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce]);
  // 주소와 맞춘다 — 연 페이지를 그대로 다시 열 수 있게
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("p")) { setSel(q.get("p")); setCmp(q.get("vs")); }
    const g = q.get("g");
    if (g === "landing" || g === "sub") setGroup(g);
    return () => window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const q = new URLSearchParams({ tab: "pages", ...(sel ? { p: sel } : group !== "product" ? { g: group } : {}), ...(sel && cmp ? { vs: cmp } : {}) });
    window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
  }, [sel, cmp, group]);

  const list = useRes<PageList>(`/api/board/pages?from=${from}&to=${to}`, "list", listN);
  const rows = useMemo(() => list.data?.rows ?? [], [list.data]);
  const byKey = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows]);
  // 전환 기준의 '상품 결제'에서 고를 상품 — 목록에 오른 상품 페이지(상품번호가 주소에 든 것)
  const items = useMemo(() => rows.filter((r) => r.key.startsWith("p:")).map((r) => ({ id: r.key.slice(2), name: r.name })), [rows]);
  const open = (key: string) => {
    // 같은 페이지의 다른 버전이 있으면 처음부터 나란히 놓는다(pick-roast ↔ pick-roast-v2)
    const twin = key === "sub" ? null : rows.find((r) => r.key !== key && versionBase(r.key) === versionBase(key));
    setSel(key); setCmp(twin?.key ?? null);
    window.scrollTo({ top: 0 });
  };

  // 전환 기준을 바꾸면 그 페이지와 목록(묶음 흐름에서 빠지거나 다시 든다)을 다시 받는다
  const goalSaved = () => { setOpenN((x) => x + 1); setListN((x) => x + 1); };
  if (sel) {
    const others = rows.filter((r) => r.key !== sel);
    return (
      <>
        <div className="bd-pg-head bd-c12">
          <button type="button" className="b2b-btn-secondary" onClick={() => { setSel(null); setCmp(null); }}>목록</button>
          {sel === "sub" ? <span className="bd-pg-name">정기배송 전체 흐름</span> : (
            <select className="b2b-select bd-pg-select" aria-label="비교할 페이지" value={cmp ?? ""} onChange={(e) => setCmp(e.target.value || null)}>
              <option value="">비교할 페이지</option>
              {GROUPS.map(([g, label]) => {
                const opts = others.filter((r) => r.group === g);
                return opts.length ? <optgroup key={g} label={label}>{opts.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</optgroup> : null;
              })}
            </select>
          )}
        </div>
        {sel === "sub" ? <SubView from={from} to={to} nonce={openN} /> : (
          <>
            <PagePanel key={sel} row={byKey.get(sel) ?? null} pageKey={sel} from={from} to={to} nonce={openN} half={!!cmp} items={items} onGoal={goalSaved} />
            {cmp && <PagePanel key={cmp} row={byKey.get(cmp) ?? null} pageKey={cmp} from={from} to={to} nonce={openN} half items={items} onGoal={goalSaved} />}
          </>
        )}
      </>
    );
  }
  const dash = group === "sub" ? null : list.data?.dash?.[group] ?? null;
  const signN = list.data?.subSignups ?? null;
  return (
    <>
      <div className="sm-tabs bd-c12">
        {GROUPS.map(([g, label]) => <button key={g} type="button" className={`sm-tab ${group === g ? "is-active" : ""}`} onClick={() => setGroup(g)}>{label}</button>)}
      </div>
      {list.error ? <div className="b2b-error bd-c12">{list.error}</div>
        : !list.data ? <div className="b2b-loading bd-c12">페이지별 흐름을 계산하는 중...</div>
        : <>
          {dash && <GroupBoard d={dash} />}
          {group === "sub" && list.data.sub && (
            <Card w={12} title="정기배송 전체 흐름" right={<button type="button" className="b2b-btn-secondary" onClick={() => open("sub")}>유입·신청·유지 보기</button>}>
              <div className={`bd-strip ${signN == null ? "bd-pg-strip4" : "bd-pg-strip5"}`}>
                {SUB_STEPS.map((name, i) => (
                  <div key={name} className="bd-score">
                    <div className="bd-score-label">{i + 1}. {name}</div>
                    <div className="bd-score-value">{pct(list.data?.sub?.[i] ?? 0, list.data?.sub?.[0] ?? 0)}</div>
                    <div className="bd-score-sub"><NumDelta cur={list.data?.sub?.[i] ?? 0} prev={list.data?.subPrev?.[i]} /><span>{n0(list.data?.sub?.[i] ?? 0)}명</span></div>
                  </div>
                ))}
                {signN != null && (
                  <div className="bd-score">
                    <div className="bd-score-label">{SIGNUP}</div>
                    <div className="bd-score-value">{n0(signN)}<span className="bd-score-unit">건</span></div>
                    <div className="bd-score-sub"><NumDelta cur={signN} prev={list.data?.subSignupsPrev} /></div>
                  </div>
                )}
              </div>
              <FunnelChart steps={SUB_STEPS.map((label, i) => ({ label, value: list.data?.sub?.[i] ?? 0 }))} />
            </Card>
          )}
          <Card w={12} title="페이지별"><PageTable key={group} group={group} rows={rows.filter((r) => r.group === group)} onOpen={open} /></Card>
        </>}
    </>
  );
}
