"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Sparkline, TrendChart, moneyCompact } from "@/app/components/charts";
import { isCellObj, segs, plain, pctText, toneOf, AREA_ID, type DailyView, type Rich, type Seg, type Cell, type Table, type Tile, type Bars, type Block, type Card, type Tone } from "@/app/lib/report-daily";
import { KPI_TONE_COLOR, type KpiTone, type SalesTrendChart } from "@/app/lib/report-kpi";
import { qtyText } from "@/app/lib/format";

// 일일 종합 리포트 화면(2026-12-16 대표: "업무도우미에서도 메일과 유사하게 가독성 좋은 UI로").
//  메일(app/lib/report-daily-email.ts)과 같은 보기 자료(report-daily.ts buildDailyView — GET /api/analyst 가 daily_view 로 넘긴다)를 그린다.
//  구성·순서·숫자는 메일과 같다: 결론 한 줄 → 목차(분야별 한 줄) → 큰 숫자 칸 + 최근 14일 → 오늘 확인할 것 → 변화와 원인 → 분야(매출·상품·광고·재고·CRM·정기배송).
//  메일과 다른 것은 화면이라서 되는 것뿐: 맨 위 이동 바, 목차·[분야] 꼬리표를 누르면 그 분야로, 그래프는 공용 차트(TrendChart·Sparkline),
//  메일에 다 싣지 못하는 자세한 표(광고 추이 구간별·캠페인 전체 — 부모가 adMore 로 넘긴다)는 광고 분야 끝에 접어 둔다.
//  모양은 디자인 기준(docs/design-system.md): 경계 카드 8·그림자 없음, 큰 숫자 칸은 공용 .b2b-stat-card, 표는 공용 .b2b-table, 배지는 .b2b-status-pill.
//  색: 좋은 값 초록·나쁜 값 빨강·그 밖은 회색. 광고에는 판정 색이 없다(보기 자료가 색을 주지 않는다). 주황은 추이의 어제 막대 한 곳.
//  스타일은 app/briefing/briefing.css(.brf-* 가운데 이 화면이 새로 쓰는 것) — 옛 .brf-* 는 app/b2b/b2b.css.

const TONE: Record<Tone, KpiTone> = { up: "success", dn: "danger", n: "neutral" };
// 추이 그래프의 세로 눈금 — 만 원 단위 숫자만('5,000만'은 눈금 자리(44px)를 넘어 앞 글자가 잘린다). 단위는 카드 제목 옆에 적는다.
const axisMan = (n: number) => Math.round(n / 1e4).toLocaleString("en-US");
const Badge = ({ text, tone = "n" }: { text: string; tone?: Tone }) => (
  <span className="b2b-status-pill" style={{ background: KPI_TONE_COLOR[TONE[tone]].bg, color: KPI_TONE_COLOR[TONE[tone]].fg }}>{text}</span>
);

// ── 글 조각(색·굵기·작은 글자) ──
const SEG_COLOR: Record<string, string> = { up: "brf-c-up", dn: "brf-c-dn", red: "brf-c-dn", sub: "brf-c-sub", faint: "brf-c-faint" };
function seg(s: Seg, k: number): ReactNode {
  if (typeof s === "string") return s;
  const cls = [s.c ? SEG_COLOR[s.c] : "", s.b ? "brf-b" : "", s.s ? "brf-s" : ""].filter(Boolean).join(" ");
  return <span key={k} className={cls || undefined}>{s.t}</span>;
}
const rich = (r: Rich): ReactNode => segs(r).map(seg);
const blank = (r: Rich | undefined) => !r || !plain(r).trim();

// ── 표 ── 첫 칸(이름)은 왼쪽·줄바꿈, 나머지는 오른쪽. 막대 표(bar)는 이름 뒤에 값의 크기를 옅은 막대로 깐다.
//  값 칸: 숫자는 한 줄로 지키고, 글이 든 칸(상품 이름·품목코드처럼 12자를 넘는 값)은 띄어쓰기에서 줄을 바꾼다 —
//  전부 한 줄로 묶으면 긴 이름 하나가 표를 카드보다 넓혀 카드 안에 가로 스크롤이 생긴다(2026-12-16 대표: "스크롤에 끊겨").
//  띄어쓰기 없이 15자를 넘는 덩어리(캠페인 이름·코드)가 있으면 글자 사이에서도 꺾는다. 값 아래 작은 줄도 같은 규칙(14자까지는 한 줄).
const wrapKind = (r: Rich, keep: number): string => {
  const s = plain(r).trim();
  return s.length <= keep ? "" : /\S{15,}/.test(s) ? " is-text is-long" : " is-text";
};
const valueClass = (c: Cell): string => `num${wrapKind(isCellObj(c) ? c.v : (c as Rich), 12)}`;
function CellView({ c, first, bar }: { c: Cell; first: boolean; bar: boolean }) {
  const obj = isCellObj(c) ? c : null;
  const body = obj ? <>{rich(obj.v)}{obj.sub !== undefined && <div className={`brf-s${first ? "" : wrapKind(obj.sub, 14)}`}>{blank(obj.sub) ? " " : rich(obj.sub)}</div>}</> : <>{rich(c as Rich)}</>;
  if (!(first && bar)) return body;
  const w = obj?.bar != null ? Math.max(0, Math.min(100, Math.round(obj.bar))) : null;
  return <div className="brf-barcell" style={w != null ? ({ "--brf-w": `${w}%` } as CSSProperties) : undefined}>{body}</div>;
}
function TableView({ t }: { t: Table }) {
  const bar = !!t.bar;
  return (
    <div className="b2b-table-wrap">
      <table className={`b2b-table brf-t${bar ? " is-bar" : ""}`}>
        {t.heads && <thead><tr>{t.heads.map((h, j) => <th key={j} className={j ? "num" : undefined}>{h}</th>)}</tr></thead>}
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i} className={t.total?.includes(i) ? "is-total" : undefined}>
              {r.map((c, j) => <td key={j} className={j ? valueClass(c) : undefined}><CellView c={c} first={j === 0} bar={bar} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── 큰 숫자 칸 ── 이름 → 값 → 증감 배지 + 비교 기준
function TilesView({ list, per }: { list: Tile[]; per: number }) {
  return (
    <div className={`brf-tiles is-${per >= 3 ? 3 : 2}`}>
      {list.map((x) => (
        <div key={x.k} className="b2b-stat-card">
          <div className="b2b-stat-card-label">{x.k}</div>
          <div className={`b2b-stat-card-value b2b-money${x.red ? " is-danger" : ""}`}>{x.v}</div>
          {(x.d || (x.s && x.s.trim())) && (
            <div className="brf-kpi-delta">{x.d && <Badge text={x.d.t} tone={x.d.tone} />}{x.s && x.s.trim() ? <span>{x.s}</span> : null}</div>
          )}
        </div>
      ))}
    </div>
  );
}

// ── 작은 흐름(광고 ROAS 14일) ── 이름·방향 한 줄 + 추세선(올리면 그 날 값)
function FlowView({ b }: { b: Bars }) {
  const fmt = (v: number) => (b.fmt === "x2" ? v.toFixed(2) : Math.round(v).toLocaleString("en-US"));
  const last = [...b.vals].reverse().find((v): v is number => typeof v === "number" && Number.isFinite(v));
  return (
    <div className="brf-flow">
      {b.cap && (
        <div className="brf-flow-cap">
          <span>{b.cap.name} <span className="brf-flow-state">{b.cap.state}</span>{b.cap.rest ?? ""}</span>
          {last != null && <span className="brf-flow-state">{fmt(last)}</span>}
        </div>
      )}
      <Sparkline values={b.vals} height={40} smooth fmt={fmt} />
    </div>
  );
}

function BlockView({ b }: { b: Block }) {
  if (b.k === "table") return <TableView t={b} />;
  if (b.k === "tiles") return <TilesView list={b.list} per={b.per} />;
  if (b.k === "bars") return <FlowView b={b} />;
  if (b.k === "split") {
    return (
      <div className="brf-split">
        <div>{rich(b.text)}</div>
        <div className="brf-split-bar"><span style={{ width: `${b.a}%` }} /><span style={{ width: `${b.b}%` }} /></div>
      </div>
    );
  }
  return <div className="brf-note">{b.lines.map((l, i) => <div key={i}>{l}</div>)}</div>;
}
// 제목 없이 큰 숫자 칸·작은 글만 든 카드는 테두리 없이 그 내용만(칸마다 이미 테두리가 있다)
function CardView({ c }: { c: Card }) {
  const only = c.blocks.length === 1 ? c.blocks[0] : null;
  if (!c.title && only && (only.k === "tiles" || only.k === "note")) return <BlockView b={only} />;
  return (
    <div className="brf-card">
      {c.title && <div className="brf-card-head"><span className="brf-card-title">{c.title}</span>{c.sub && <span className="brf-card-sub">{c.sub}</span>}</div>}
      <div className="brf-card-body">{c.blocks.map((b, i) => <BlockView key={i} b={b} />)}</div>
    </div>
  );
}

// ── 위에 붙는 이동 바 ── 지금 보는 구역 표시(active)는 이 부품 안에만 둔다 — 리포트 본문에 두면 구역이 바뀔 때마다
//  표·그래프 전체를 다시 그려 스크롤이 걸린다.
//  켜는 규칙(2026-12-16 대표: "정기배송 버튼 활성화가 안 돼"): 기준선(이동 바 바로 아래)을 지난 마지막 구역을 켠다.
//   · 끝 쪽 구역은 짧아서 기준선까지 못 올라온다 — 마지막 한 화면을 내리는 동안 기준선을 화면 아래 끝까지 내려, 끝까지 내리면 마지막 구역이 켜진다.
//   · 눌러서 간 구역(이동 바·목차·분야 배지 모두 go 를 거친다)은 다시 스크롤할 때까지 그 버튼을 켜 둔다.
//   · 좁은 화면에서는 켜진 버튼이 이동 바 안에 보이게 옆으로 민다.
type NavItem = { id: string; label: string; count: number };
const GO = "brf-go";
const go = (id: string) => {
  window.dispatchEvent(new CustomEvent(GO, { detail: id }));
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
};
function NavBar({ items }: { items: NavItem[] }) {
  const [active, setActive] = useState(items[0]?.id ?? "");
  const bar = useRef<HTMLDivElement>(null);
  const key = items.map((n) => n.id).join(",");
  useEffect(() => {
    const ids = key.split(",");
    let held: { y: number | null } | null = null;   // 눌러서 가는 중(y 없음) · 도착해 멈춘 자리(y)
    let timer = 0;
    const settle = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { if (held) held.y = window.scrollY; }, 160); };
    const read = () => {
      const vh = window.innerHeight, base = (bar.current?.getBoundingClientRect().bottom ?? 0) + 16;
      const left = Math.max(0, document.documentElement.scrollHeight - vh - window.scrollY);   // 끝까지 남은 거리
      const span = Math.min(vh - base, window.scrollY + left);
      const line = span > 0 && left < span ? base + (vh - base) * (1 - left / span) : base;
      let cur = ids[0];
      for (const id of ids) { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top <= line) cur = id; }
      setActive(cur);
    };
    const onScroll = () => {
      if (held) {
        if (held.y == null) { settle(); return; }
        if (Math.abs(window.scrollY - held.y) <= 2) return;
        held = null;
      }
      read();
    };
    const onGo = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (!ids.includes(id)) return;
      held = { y: null };
      setActive(id);
      settle();
    };
    const free = () => { held = null; };   // 휠·손가락·키보드로 직접 움직이면 바로 풀고 위치대로 켠다
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    window.addEventListener("wheel", free, { passive: true });
    window.addEventListener("touchmove", free, { passive: true });
    window.addEventListener("keydown", free);
    window.addEventListener(GO, onGo);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("wheel", free);
      window.removeEventListener("touchmove", free);
      window.removeEventListener("keydown", free);
      window.removeEventListener(GO, onGo);
    };
  }, [key]);
  useEffect(() => {
    const el = bar.current, btn = el?.querySelector<HTMLElement>(".sm-tab.is-active");
    if (!el || !btn) return;
    const l = btn.offsetLeft - 8, r = btn.offsetLeft + btn.offsetWidth + 8;
    if (l < el.scrollLeft) el.scrollLeft = Math.max(0, l);
    else if (r > el.scrollLeft + el.clientWidth) el.scrollLeft = r - el.clientWidth;
  }, [active]);
  return (
    <div ref={bar} className="sm-tabs brf-nav">
      {items.map((n) => (
        <button key={n.id} type="button" className={`sm-tab ${active === n.id ? "is-active" : ""}`} onClick={() => go(n.id)}>
          {n.label}{n.count > 0 && <span className="sm-tab-count">{n.count}</span>}
        </button>
      ))}
    </div>
  );
}

export type DailyReportProps = {
  view: DailyView;
  salesChart: SalesTrendChart | null;   // 최근 14일 소매 매출(report.kpi.charts.sales)
  adMore?: ReactNode;                   // 메일에 없는 자세한 표·그래프(광고 추이·캠페인 전체) — 광고 분야 끝에 접어 둔다
  adMoreLabel?: string;
  invBasis?: string[];                  // 재고 집계 기준 줄(지우면 숫자를 잘못 읽는다)
};
export default function DailyReport({ view, salesChart, adMore, adMoreLabel, invBasis }: DailyReportProps) {
  const sectionIds = useMemo(() => new Set(view.sections.map((s) => s.id)), [view]);
  const nav = useMemo(() => [
    { id: "brf-d-top", label: "요약", count: 0 },
    ...(view.todo.length ? [{ id: "brf-d-todo", label: "확인", count: view.todo.length }] : []),
    ...(view.why.length ? [{ id: "brf-d-why", label: "변화", count: 0 }] : []),
    ...view.sections.map((s) => ({ id: `brf-d-${s.id}`, label: s.title, count: 0 })),
  ], [view]);
  const chartData = useMemo(() => (salesChart ? salesChart.data.map((d) => ({ ...d, tip: `${d.label} · ${moneyCompact(d.value)}` })) : []), [salesChart]);

  return (
    <div>
      {nav.length > 2 && <NavBar items={nav} />}
      <div className="brf-d">
        <div className="brf-stack">
          <p id="brf-d-top" className="brf-d-sum brf-anchor">{view.summary}</p>

          {view.toc.length > 1 && (
            <div className="brf-card">
              <div className="brf-card-head"><span className="brf-card-title">목차</span></div>
              <div>
                {view.toc.map((t) => (
                  <button key={t.id} type="button" className="brf-toc-row" onClick={() => go(`brf-d-${t.id}`)}>
                    <span className="brf-b">{t.name}</span>
                    <span>{rich(t.line)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {view.kpis.length > 0 && <TilesView list={view.kpis} per={view.kpis.length >= 3 ? 3 : 2} />}
          {salesChart && (
            <div className="brf-card">
              <div className="brf-card-head"><span className="brf-card-title">{salesChart.title}</span><span className="brf-card-sub">만 원</span></div>
              {/* 넓은 자리와 좁은 자리(휴대폰 폭)의 그림을 둘 다 두고 리포트 폭으로 하나만 보인다(briefing.css) — 좁은 자리에서 그래프가 카드 안에서 옆으로 밀리지 않게 */}
              <div className="brf-card-body brf-chart-body">
                <div className="brf-chart-wide"><TrendChart data={chartData} fmtAxis={axisMan} accent="var(--sm-orange)" lastOnly /></div>
                <div className="brf-chart-narrow"><TrendChart data={chartData} fmtAxis={axisMan} accent="var(--sm-orange)" lastOnly compact /></div>
              </div>
            </div>
          )}

          {view.todo.length > 0 && (
            <section id="brf-d-todo" className="brf-card brf-anchor">
              <div className="brf-card-head"><span className="brf-card-title">오늘 확인할 것</span><span className="brf-card-sub">{qtyText(view.todo.length, "건")}</span></div>
              <ol className="brf-rows">
                {view.todo.map((t, i) => {
                  const id = t.area ? AREA_ID[t.area] : undefined;
                  return (
                    <li key={i} className="brf-row">
                      <span className="brf-row-n">{i + 1}</span>
                      <span className="brf-row-tag">
                        {t.area && (id && sectionIds.has(id)
                          ? <button type="button" className="b2b-status-pill brf-pill-btn" style={{ background: KPI_TONE_COLOR.info.bg, color: KPI_TONE_COLOR.info.fg }} onClick={() => go(`brf-d-${id}`)}>{t.area}</button>
                          : <Badge text={t.area} />)}
                      </span>
                      <div className="brf-row-main">{t.text}{t.why.map((w, j) => <div key={j} className="brf-s">{w}</div>)}</div>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {view.why.length > 0 && (
            <section id="brf-d-why" className="brf-card brf-anchor">
              <div className="brf-card-head"><span className="brf-card-title">변화와 원인</span></div>
              <ul className="brf-rows">
                {view.why.map((w, i) => (
                  <li key={i} className="brf-row">
                    <div className="brf-row-main">
                      <span className="brf-b">{w.head}</span>{w.base && <span className="brf-c-sub"> ({w.base})</span>}
                      {w.tag && <div className="brf-row-badge"><Badge text={w.tag} tone={w.tag === "확인됨" ? "up" : "n"} /></div>}
                      {w.ev.length > 0 && <ul className="brf-ev">{w.ev.map((e, j) => <li key={j}>{e}</li>)}</ul>}
                    </div>
                    {w.pct != null && <span className="brf-row-side"><Badge text={pctText(w.pct)} tone={toneOf(w.pct)} /></span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {view.sections.map((s) => (
          <section key={s.id} id={`brf-d-${s.id}`} className="brf-area brf-anchor">
            <h2 className="brf-area-title">{s.title}</h2>
            {s.lead && <p className="brf-lead">{s.lead}</p>}
            <div className="brf-stack">
              {s.rows.map((r, i) => (Array.isArray(r) ? <div key={i} className="brf-pair"><CardView c={r[0]} /><CardView c={r[1]} /></div> : <CardView key={i} c={r} />))}
              {s.id === "stock" && invBasis && invBasis.length > 0 && <div className="brf-note">{invBasis.map((l, i) => <div key={i}>{l}</div>)}</div>}
              {s.id === "ads" && adMore ? (
                <details className="brf-fold brf-more">
                  <summary>{adMoreLabel}</summary>
                  {adMore}
                </details>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
