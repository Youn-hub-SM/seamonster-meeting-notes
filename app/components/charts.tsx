"use client";

import { useId, useState } from "react";
import { moneyCompact } from "../lib/format";

// 내부도구 공용 차트 프리미티브 — 도넛 / 세로막대 추세 / 분포 도넛카드 / 가로바 리스트.
// 디자인시스템: 카테고리 구분 색은 토큰이 아닌 전용 팔레트(PIE_COLORS) 예외. 레이아웃은 .b2b-card / .sm-* 사용.

// 카테고리 구분용 팔레트(차트 전용)
export const PIE_COLORS = ["#F15A30", "#1971C2", "#22863A", "#B08800", "#C92A2A", "#7C3AED", "#0EA5A4", "#E8590C", "#6B7280", "#DB2777"];
// 콤보차트 선 기본색 — 막대(브랜드·시맨틱)와 구분되는 보라. PIE_COLORS 와 같은 값이지만
// 순환 인덱스가 아니라 고정 역할색이므로 별도 상수로 둔다.
export const CHART_LINE = PIE_COLORS[5];

// 세로막대 3종(TrendChart/StackedBar/ComboBarLine)이 공유하는 좌표계.
// 나란히 놓였을 때 같은 차트로 보이도록 높이·여백·막대 모양을 한 곳에서 정한다.
const GEOM = { W: 760, H: 240, padL: 44, padT: 12, padB: 28, rx: 4, barMax: 46, barRatio: 0.55 };
const AXIS_FS = { y: 12, x: 12 };
// X축 라벨 솎음 — 슬롯이 좁으면 겹치므로 일정 간격만 그린다.
const labelStep = (n: number) => Math.ceil(n / 14);
const showLabel = (i: number, n: number) => n <= 14 || i % labelStep(n) === 0;
// 막대 꼭대기만 둥근 path — 막대 3종의 공통 언어.
//  <rect rx> 는 네 모서리가 다 둥글어져서 쓸 수 없다(누적 막대에서 조각 사이가 벌어지고,
//  단일 막대에서도 축에 닿는 바닥이 둥글어진다). 바닥은 각지게, 위만 둥글게.
function barPath(x: number, y: number, w: number, h: number, r = GEOM.rx): string {
  const rr = Math.max(0, Math.min(r, h, w / 2));
  return `M${x},${y + h} L${x},${y + rr} Q${x},${y} ${x + rr},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h} Z`;
}

// 부드러운 곡선(2026-11-25, 주요 지표) — 단조 3차 보간(Fritsch–Carlson). 모든 점을 지나되 값 위아래로 튀지 않는다
//  (0 아래로 내려가거나 봉우리를 넘어서지 않는다 — 흔한 스플라인은 급한 변화 옆에서 없는 값을 그린다).
//  정기배송 분석 탭(Chart.js)의 cubicInterpolationMode: "monotone" 과 같은 방식이라 두 곳의 곡선이 같게 보인다.
export function smoothPath(pts: [number, number][]): string {
  const n = pts.length;
  const f = (v: number) => Math.round(v * 100) / 100;
  if (!n) return "";
  if (n < 3) return `M${pts.map((q) => `${f(q[0])},${f(q[1])}`).join(" L")}`;
  const h: number[] = [], m: number[] = [], t: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) { h.push(pts[i + 1][0] - pts[i][0] || 1); m.push((pts[i + 1][1] - pts[i][1]) / h[i]); }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (h[i - 1] + h[i])) / ((2 * h[i] + h[i - 1]) / m[i - 1] + (h[i] + 2 * h[i - 1]) / m[i]);
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    d += ` C${f(x0 + h[i] / 3)},${f(y0 + (t[i] * h[i]) / 3)} ${f(x1 - h[i] / 3)},${f(y1 - (t[i + 1] * h[i]) / 3)} ${f(x1)},${f(y1)}`;
  }
  return d;
}
// 값 없는 구간(null)에서 끊은 점 묶음 — 선 그래프·작은 추세선이 같이 쓴다
function runsOf(vals: (number | null)[], x: (i: number) => number, y: (v: number) => number): [number, number][][] {
  const out: [number, number][][] = []; let run: [number, number][] = [];
  vals.forEach((v, i) => { if (v == null) { if (run.length) out.push(run); run = []; } else run.push([x(i), y(v)]); });
  if (run.length) out.push(run);
  return out;
}
const polyPath = (pts: [number, number][]) => `M${pts.map((q) => `${q[0]},${q[1]}`).join(" L")}`;

// 마우스오버 툴팁 — 선·막대·콤보·작은 추세선이 같은 흰 카드를 쓴다(모양을 한 곳에서 정한다).
//  glide = 옆 칸으로 옮길 때 툴팁이 미끄러지듯 따라온다(주요 지표). above = 그래프 위쪽에 띄운다(작은 추세선).
//  side = 짚은 자리의 옆에 둔다(right = 오른쪽, left = 왼쪽) — 가운데에 얹으면 보고 있는 막대·점을 가린다. 없으면 가운데.
const HOVER_FADE = "opacity .12s ease-out";
export function ChartTip({ leftPct, glide, above, side, children }: { leftPct: number; glide?: boolean; above?: boolean; side?: "left" | "right"; children: React.ReactNode }) {
  return (
    <div style={{ position: "absolute", left: `${leftPct}%`, ...(above ? { bottom: "100%", marginBottom: 4 } : { top: 6 }), transform: side === "right" ? "translateX(14px)" : side === "left" ? "translateX(calc(-100% - 14px))" : "translateX(-50%)", background: "var(--sm-white)", border: "1px solid var(--sm-border)", borderRadius: 8, padding: "7px 10px", fontSize: 12, lineHeight: 1.55, boxShadow: "0 4px 14px rgba(0,0,0,0.13)", pointerEvents: "none", whiteSpace: "nowrap", zIndex: 5, transition: glide ? "left .12s ease-out, transform .12s ease-out" : undefined }}>
      {children}
    </div>
  );
}
const TipDot = ({ color }: { color: string }) => <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: color, marginRight: 6, verticalAlign: "baseline" }} />;

// 차트 범례 — .sm-chart-legend(b2b.css). 화면마다 인라인으로 재구현하지 말 것.
export function ChartLegend({ items, style }: { items: [string, string][]; style?: React.CSSProperties }) {
  return (
    <div className="sm-chart-legend" style={style}>
      {items.map(([label, color]) => (
        <span key={label}><i style={{ background: color }} />{label}</span>
      ))}
    </div>
  );
}

// 축 눈금용 — 보기 좋은 상한값(1/2/5 ×10ⁿ)
export function niceCeil(n: number): number {
  if (n <= 5) return 5;
  const p = Math.pow(10, Math.floor(Math.log10(n)));
  const r = n / p;
  const m = r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10;
  return m * p;
}

// 금액 축약(억/만) — 차트 축 라벨용. 정의는 app/lib/format.ts(서버 팀즈 카드도 같은 표기) — 여기서 다시 내보내 화면 import 경로는 그대로.
export { moneyCompact };

// 도넛(중앙 총계). colors 미지정 시 PIE_COLORS 순환.
//  onActive 를 넘기면 마우스오버가 켜진다: 올린 조각은 굵게·나머지는 흐리게, 가운데 글이 그 조각의 비중과 이름으로 바뀐다.
//  active 는 밖(범례 줄)에서도 정할 수 있게 부모가 들고 있다.
export function Donut({ data, colors, size = 132, center, centerSub, active = null, onActive }: { data: [string, number][]; colors?: string[]; size?: number; center: string; centerSub?: string; active?: number | null; onActive?: (i: number | null) => void }) {
  const total = data.reduce((s, [, n]) => s + n, 0);
  const R = 42, W = 18, cx = 60, cy = 60, C = 2 * Math.PI * R;
  let off = 0;
  const on = onActive && active != null && total > 0 && data[active] && data[active][1] > 0 ? active : null;
  const shownCenter = on != null ? `${(Math.round((data[on][1] / total) * 1000) / 10).toFixed(1)}%` : center;
  const shownSub = on != null ? (data[on][0].length > 8 ? `${data[on][0].slice(0, 7)}…` : data[on][0]) : centerSub;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} style={{ flexShrink: 0 }} onMouseLeave={onActive ? () => onActive(null) : undefined}>
      <circle cx={cx} cy={cy} r={R} fill="none" stroke="var(--sm-bg-subtle)" strokeWidth={W} />
      {total > 0 && data.map(([label, n], i) => {
        if (n <= 0) return null;
        const len = (n / total) * C;
        const seg = (
          <circle key={i} cx={cx} cy={cy} r={R} fill="none" stroke={colors ? colors[i] : PIE_COLORS[i % PIE_COLORS.length]}
            strokeWidth={on === i ? W + 4 : W} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off}
            opacity={on == null || on === i ? 1 : 0.35} style={onActive ? { transition: `${HOVER_FADE}, stroke-width .12s ease-out` } : undefined}
            onMouseEnter={onActive ? () => onActive(i) : undefined}
            transform={`rotate(-90 ${cx} ${cy})`}>{!onActive && <title>{`${label} ${Math.round((n / total) * 100)}%`}</title>}</circle>
        );
        off += len;
        return seg;
      })}
      <text x={cx} y={cy - 1} textAnchor="middle" fontSize="20" fontWeight="800" fill="var(--sm-black)" style={{ pointerEvents: "none" }}>{shownCenter}</text>
      {shownSub && <text x={cx} y={cy + 15} textAnchor="middle" fontSize="12" fill="var(--sm-text-light)" style={{ pointerEvents: "none" }}>{shownSub}</text>}
    </svg>
  );
}

// 세로 막대 추세 — 가로 그리드선 + Y축 눈금 + X축 라벨. tip 은 막대 호버 텍스트.
//  accent 미지정 시 브랜드 주황. 의미축(입고=success/출고=info 등)이 있는 데이터는
//  반드시 그 색을 넘길 것 — 안 그러면 같은 화면의 표·배지와 색이 어긋난다.
//  lastOnly = 마지막 막대만 accent, 나머지는 중립 회색(종합 리포트 일일 화면 — 어제 하루를 지난 날들과 견준다). 안 넘기면 종전대로 전부 accent.
//  compact = 좁은 자리(휴대폰 폭 카드)용 — 그림 폭을 절반으로 잡아 글자 크기를 지키고, 최소 폭·가로 스크롤 없이 자리에 맞춘다.
//   X축 이름은 마지막 막대부터 거꾸로 7개 안팎만. 안 넘기면 종전대로(최소 폭 480, 좁으면 옆으로 민다).
export function TrendChart({ data, fmtAxis, accent, lastOnly, compact }: { data: { label: string; value: number; tip?: string }[]; fmtAxis?: (n: number) => string; accent?: string; lastOnly?: boolean; compact?: boolean }) {
  if (!data.length) return <div className="sm-faint" style={{ fontSize: 13, padding: "8px 2px" }}>데이터 없음</div>;
  const fmt = fmtAxis || ((n: number) => n.toLocaleString());
  const top = niceCeil(Math.max(...data.map((d) => d.value), 1));
  const { padL, padT, padB, barMax, barRatio } = GEOM, padR = 10;
  const W = compact ? GEOM.W / 2 : GEOM.W, H = compact ? 200 : GEOM.H;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const slot = plotW / data.length, bw = Math.min(barMax, slot * barRatio);
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => top * f);
  const every = Math.max(1, Math.ceil(data.length / 7));
  const labelOn = (i: number) => (compact ? (data.length - 1 - i) % every === 0 : showLabel(i, data.length));
  return (
    <div style={compact ? undefined : { overflowX: "auto" }}>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" style={{ display: "block", minWidth: compact ? undefined : 480 }}>
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--sm-border-light)" strokeWidth="1" />
          <text x={padL - 6} y={y(t) + 3.5} textAnchor="end" fontSize={AXIS_FS.y} fill="var(--sm-text-light)">{fmt(Math.round(t))}</text>
        </g>
      ))}
      {data.map((d, i) => {
        const cx = padL + slot * i + slot / 2;
        const yy = y(d.value);
        return (
          <g key={i}>
            <path d={barPath(cx - bw / 2, yy, bw, Math.max(0, padT + plotH - yy))} fill={lastOnly && i < data.length - 1 ? "var(--sm-border)" : accent || "var(--sm-orange)"}>
              <title>{d.tip || `${d.label} · ${fmt(d.value)}`}</title>
            </path>
            {labelOn(i) && <text x={cx} y={H - 9} textAnchor="middle" fontSize={AXIS_FS.x} fill="var(--sm-text-mid)">{d.label}</text>}
          </g>
        );
      })}
    </svg>
    </div>
  );
}

// 누적 세로막대 — 기간(X축) × 카테고리(누적 세그먼트). 유형별 시계열 변화용.
//  series[i].values 는 periods 와 같은 길이. 세그먼트 호버 시 "기간 · 유형 N건".
//  interactive = 마우스를 올린 기간의 막대만 또렷하게 하고, 그 기간의 조각 값과 합계를 툴팁 카드로 보인다(선 그래프와 같은 카드).
export function StackedBar({ periods, series, colors, fmtAxis, unit = "건", interactive, fmtTip }: {
  periods: string[];
  series: { key: string; values: number[] }[];
  colors?: string[];
  fmtAxis?: (n: number) => string;
  unit?: string; // 세그먼트 툴팁 값 단위(건/원 등)
  interactive?: boolean;
  fmtTip?: (n: number) => string; // 툴팁 값 표기(기본 천 단위 쉼표)
}) {
  const [hi, setHi] = useState<number | null>(null);
  if (!periods.length || !series.length) return <div className="sm-faint" style={{ fontSize: 13, padding: "8px 2px" }}>데이터 없음</div>;
  const fmt = fmtAxis || ((n: number) => n.toLocaleString());
  const totals = periods.map((_, i) => series.reduce((s, ser) => s + (ser.values[i] || 0), 0));
  const top = niceCeil(Math.max(...totals, 1));
  const { W, H, padL, padT, padB, barMax, barRatio } = GEOM, padR = 10;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const slot = plotW / periods.length, bw = Math.min(barMax, slot * barRatio);
  const hOf = (v: number) => (v / top) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => top * f);
  const col = (i: number) => (colors ? colors[i % colors.length] : PIE_COLORS[i % PIE_COLORS.length]);
  const tipFmt = fmtTip || ((n: number) => n.toLocaleString());
  const at = interactive && hi != null && hi < periods.length ? hi : null;
  return (
    <div style={{ position: "relative", overflowX: "auto" }} onMouseLeave={interactive ? () => setHi(null) : undefined}>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" style={{ display: "block", minWidth: 480 }}>
      {ticks.map((t, i) => {
        const yy = padT + plotH - hOf(t);
        return (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={yy} y2={yy} stroke="var(--sm-border-light)" strokeWidth="1" />
            <text x={padL - 6} y={yy + 3.5} textAnchor="end" fontSize={AXIS_FS.y} fill="var(--sm-text-light)">{fmt(Math.round(t))}</text>
          </g>
        );
      })}
      {periods.map((p, i) => {
        const cx = padL + slot * i + slot / 2;
        let acc = 0;
        const segs = series.map((ser, si) => {
          const v = ser.values[i] || 0;
          if (v <= 0) return null;
          const h = hOf(v);
          const yTop = padT + plotH - hOf(acc) - h;
          acc += v;
          return { si, yTop, h, key: ser.key, v };
        }).filter(Boolean) as { si: number; yTop: number; h: number; key: string; v: number }[];
        return (
          <g key={i} opacity={at == null || at === i ? 1 : 0.45} style={interactive ? { transition: HOVER_FADE } : undefined}>
            {segs.map((s, n) => {
              // 맨 위 조각만 꼭대기를 둥글게 — 막대 하나가 통으로 둥근 것처럼 보인다.
              const t = interactive ? null : <title>{`${p} · ${s.key} ${s.v.toLocaleString()}${unit}`}</title>;
              return n === segs.length - 1
                ? <path key={s.si} d={barPath(cx - bw / 2, s.yTop, bw, s.h)} fill={col(s.si)}>{t}</path>
                : <rect key={s.si} x={cx - bw / 2} y={s.yTop} width={bw} height={s.h} fill={col(s.si)}>{t}</rect>;
            })}
            {showLabel(i, periods.length) && <text x={cx} y={H - 9} textAnchor="middle" fontSize={AXIS_FS.x} fill="var(--sm-text-mid)">{p}</text>}
          </g>
        );
      })}
      {interactive && periods.map((_, i) => <rect key={i} x={padL + slot * i} y={padT} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHi(i)} />)}
    </svg>
    {at != null && (
      <ChartTip leftPct={((padL + slot * at + slot / 2) / W) * 100} side={padL + slot * at + slot / 2 < W / 2 ? "right" : "left"} glide>
        <div style={{ fontWeight: 600, marginBottom: 2 }}>{periods[at]}</div>
        {series.map((ser, si) => ((ser.values[at] || 0) > 0 ? <div key={ser.key}><TipDot color={col(si)} />{ser.key} <strong>{tipFmt(ser.values[at] || 0)}{unit}</strong></div> : null))}
        {series.length > 1 && <div style={{ borderTop: "1px solid var(--sm-border)", marginTop: 3, paddingTop: 3 }}>합계 <strong>{tipFmt(totals[at])}{unit}</strong></div>}
      </ChartTip>
    )}
    </div>
  );
}

// 막대(왼쪽 축, 누적) + 선(오른쪽 축) 콤보 — 발송량(막대) + 운임(선). 마우스오버 시 인터랙티브 툴팁.
export function ComboBarLine({ periods, barSeries, barColors, lineValues, lineLabel = "운임", lineFmt = moneyCompact, barFmt, barUnit = "건", lineColor = CHART_LINE, lineUnit = "원" }: {
  periods: string[];
  barSeries: { key: string; values: number[] }[]; // 누적 막대(왼쪽 축)
  barColors: string[];
  lineValues: (number | null)[];                   // 선(오른쪽 축) — null 이면 그 구간은 선을 끊는다(값 없음)
  lineLabel?: string;
  lineFmt?: (n: number) => string;
  barFmt?: (n: number) => string;                  // 왼쪽 축 포맷(금액이면 moneyCompact)
  barUnit?: string;
  lineColor?: string;
  lineUnit?: string;                               // 선 툴팁 값 뒤 단위(기본 '원' — ROAS 처럼 단위가 다르면 넘긴다)
}) {
  const [hi, setHi] = useState<number | null>(null);
  if (!periods.length) return <div className="sm-faint" style={{ fontSize: 13, padding: "8px 2px" }}>데이터 없음</div>;
  const bFmt = barFmt || ((n: number) => n.toLocaleString());
  const totals = periods.map((_, i) => barSeries.reduce((s, ser) => s + (ser.values[i] || 0), 0));
  const topL = niceCeil(Math.max(...totals, 1));
  const topR = niceCeil(Math.max(...lineValues.map((v) => v ?? 0), 1));
  const { W, H, padL, padT, padB, barMax, barRatio } = GEOM, padR = 56;  // 오른쪽 축 자리
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const slot = plotW / periods.length, bw = Math.min(barMax, slot * barRatio);
  const yL = (v: number) => padT + plotH - (v / topL) * plotH;
  const yR = (v: number) => padT + plotH - (v / topR) * plotH;
  const cx = (i: number) => padL + slot * i + slot / 2;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const labelEvery = Math.ceil(periods.length / 14);
  // 선은 값이 있는 구간끼리만 잇는다(null 에서 끊김)
  const lineSegs: string[] = [];
  let seg: string[] = [];
  periods.forEach((_, i) => { const v = lineValues[i]; if (v == null) { if (seg.length) lineSegs.push(seg.join(" ")); seg = []; } else seg.push(`${cx(i)},${yR(v)}`); });
  if (seg.length) lineSegs.push(seg.join(" "));
  const clamp = (v: number, lo: number, hex: number) => Math.max(lo, Math.min(hex, v));
  const hex = 92, lo = 8;
  return (
    <div style={{ position: "relative", overflowX: "auto" }} onMouseLeave={() => setHi(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" style={{ display: "block", minWidth: 480 }}>
        {ticks.map((f, i) => {
          const yy = yL(topL * f);
          return (
            <g key={i}>
              <line x1={padL} x2={W - padR} y1={yy} y2={yy} stroke="var(--sm-border-light)" strokeWidth="1" />
              <text x={padL - 6} y={yy + 3.5} textAnchor="end" fontSize={AXIS_FS.y} fill="var(--sm-text-light)">{bFmt(Math.round(topL * f))}</text>
              <text x={W - padR + 6} y={yR(topR * f) + 3.5} textAnchor="start" fontSize={AXIS_FS.y} fill={lineColor}>{lineFmt(Math.round(topR * f))}</text>
            </g>
          );
        })}
        {periods.map((_, i) => {
          let acc = 0;
          return (
            <g key={i}>
              {barSeries.map((ser, si) => {
                const v = ser.values[i] || 0; if (v <= 0) return null;
                const h = (v / topL) * plotH; const yTop = padT + plotH - (acc / topL) * plotH - h; acc += v;
                const isTop = !barSeries.slice(si + 1).some((s2) => (s2.values[i] || 0) > 0);  // 맨 위 조각만 꼭대기 둥글게
                const fill = barColors[si % barColors.length], op = hi === null || hi === i ? 1 : 0.45;
                return isTop
                  ? <path key={si} d={barPath(cx(i) - bw / 2, yTop, bw, h)} fill={fill} opacity={op} />
                  : <rect key={si} x={cx(i) - bw / 2} y={yTop} width={bw} height={h} fill={fill} opacity={op} />;
              })}
            </g>
          );
        })}
        {lineSegs.map((pts, k) => <polyline key={k} points={pts} fill="none" stroke={lineColor} strokeWidth="2" strokeLinejoin="round" />)}
        {periods.map((_, i) => (lineValues[i] == null ? null : <circle key={i} cx={cx(i)} cy={yR(lineValues[i] as number)} r={hi === i ? 4 : 2.4} fill={lineColor} />))}
        {periods.map((p, i) => (i % labelEvery === 0 || periods.length <= 14) ? <text key={i} x={cx(i)} y={H - 9} textAnchor="middle" fontSize="12" fill="var(--sm-text-mid)">{p}</text> : null)}
        {periods.map((_, i) => <rect key={i} x={padL + slot * i} y={padT} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHi(i)} />)}
      </svg>
      {hi != null && (
        <ChartTip leftPct={clamp((cx(hi) / W) * 100, lo, hex)}>
          <div style={{ fontWeight: 600, marginBottom: 2 }}>{periods[hi]}</div>
          {barSeries.map((ser, si) => <div key={si}><span style={{ color: barColors[si % barColors.length] }}>●</span> {ser.key} <strong>{(ser.values[hi] || 0).toLocaleString()}{barUnit}</strong></div>)}
          <div style={{ borderTop: "1px solid var(--sm-border)", marginTop: 3, paddingTop: 3 }}>합계 <strong>{totals[hi].toLocaleString()}{barUnit}</strong></div>
          <div style={{ color: lineColor, fontWeight: 600 }}>{lineLabel} {lineValues[hi] == null ? "-" : `${lineFmt(lineValues[hi] as number)}${lineUnit}`}</div>
        </ChartTip>
      )}
    </div>
  );
}

// 선 그래프(시계열) — 여러 선, 값 없는 구간(null)은 끊는다. dashed = 비교 기간처럼 '참고' 선.
//  막대 3종과 같은 좌표계(GEOM)·격자·X축 솎음. 마우스오버 시 그 시점의 모든 선 값을 보여 준다.
//  smooth = 부드러운 곡선(smoothPath) + 마우스오버 때 점에 흰 테두리·툴팁이 미끄러지듯 따라옴. 점은 14칸 이하일 때만 늘 보인다.
//  area = 첫 실선 아래를 그 색으로 옅게 채운다(위에서 아래로 옅어짐).
export function LineChart({ periods, series, fmtAxis, fmtTip, unit = "", height, width, yMax, smooth, area }: {
  periods: string[];
  series: { key: string; values: (number | null)[]; color: string; dashed?: boolean }[];
  fmtAxis?: (n: number) => string;
  fmtTip?: (n: number) => string;
  unit?: string;
  height?: number;                 // viewBox 높이(기본 GEOM.H) — 낮은 카드에 넣을 때만
  width?: number;                  // viewBox 폭(기본 GEOM.W) — 좁은 카드(한 줄에 셋)에 넣을 때만. 주면 카드 폭에 맞춰 줄어들고 가로 스크롤이 생기지 않는다
  yMax?: number;                   // 세로축 최댓값 고정(만점이 정해진 점수 등) — 없으면 값에 맞춰 올림
  smooth?: boolean;
  area?: boolean;
}) {
  const [hi, setHi] = useState<number | null>(null);
  const gradId = `lc-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  if (!periods.length || !series.length) return <div className="sm-faint" style={{ fontSize: 13, padding: "8px 2px" }}>데이터 없음</div>;
  const fmt = fmtAxis || ((n: number) => n.toLocaleString());
  const tip = fmtTip || ((n: number) => n.toLocaleString());
  const { padL, padT, padB } = GEOM, W = width || GEOM.W, H = height || GEOM.H, padR = 14;
  const top = yMax && yMax > 0 ? yMax : niceCeil(Math.max(...series.flatMap((s) => s.values.map((v) => v ?? 0)), 1));
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const n = periods.length;
  const xStep = width ? Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 56)))) : 0;   // 좁은 차트는 가로축 이름을 폭에 맞춰 솎는다
  const xLabel = (i: number) => (xStep ? i % xStep === 0 : showLabel(i, n));
  const cx = (i: number) => (n === 1 ? padL + plotW / 2 : padL + (plotW * i) / (n - 1));
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => top * f);
  const pathOf = smooth ? smoothPath : polyPath;
  const clamp = (v: number, lo: number, up: number) => Math.max(lo, Math.min(up, v));
  const slot = n > 1 ? plotW / (n - 1) : plotW;
  const at = hi != null && hi < n ? hi : null;   // 기간을 바꿔 칸 수가 줄면 남아 있던 자리는 버린다
  const dotMax = smooth ? 14 : 31;                // 늘 보이는 점 — 곡선에서는 점이 많으면 선이 울퉁불퉁해 보인다
  const main = area ? series.find((s) => !s.dashed) : undefined;
  const base = padT + plotH;
  return (
    <div style={{ position: "relative", overflowX: width ? "visible" : "auto" }} onMouseLeave={() => setHi(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" style={{ display: "block", minWidth: width ? 0 : 480 }}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--sm-border-light)" strokeWidth="1" />
            <text x={padL - 6} y={y(t) + 3.5} textAnchor="end" fontSize={AXIS_FS.y} fill="var(--sm-text-light)">{fmt(Math.round(t))}</text>
          </g>
        ))}
        {main && (
          <>
            <defs><linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={main.color} stopOpacity="0.16" /><stop offset="1" stopColor={main.color} stopOpacity="0" /></linearGradient></defs>
            {runsOf(main.values, cx, y).filter((r) => r.length > 1).map((r, k) => <path key={k} d={`${pathOf(r)} L${r[r.length - 1][0]},${base} L${r[0][0]},${base} Z`} fill={`url(#${gradId})`} stroke="none" />)}
          </>
        )}
        {at != null && <line x1={cx(at)} x2={cx(at)} y1={padT} y2={base} stroke="var(--sm-border-strong)" strokeWidth="1" />}
        {series.map((s) => runsOf(s.values, cx, y).map((r, k) => (
          <path key={`${s.key}-${k}`} d={pathOf(r)} fill="none" stroke={s.color} strokeWidth={s.dashed ? 1.5 : 2} strokeDasharray={s.dashed ? "4 4" : undefined} strokeLinejoin="round" strokeLinecap="round" opacity={s.dashed ? 0.7 : 1} />
        )))}
        {n <= dotMax && series.filter((s) => !s.dashed).map((s) => s.values.map((v, i) => (v == null || (smooth && at === i) ? null : <circle key={`${s.key}-${i}`} cx={cx(i)} cy={y(v)} r={at === i ? 4 : 2.4} fill={s.color} />)))}
        {at != null && (smooth || n > dotMax) && series.map((s) => (s.values[at] == null ? null : <circle key={s.key} cx={cx(at)} cy={y(s.values[at] as number)} r={smooth ? 4.5 : 4} fill={s.color} stroke={smooth ? "var(--sm-white)" : undefined} strokeWidth={smooth ? 2 : undefined} />))}
        {periods.map((p, i) => (xLabel(i) ? <text key={i} x={cx(i)} y={H - 9} textAnchor={i === 0 ? "start" : "middle"} fontSize={AXIS_FS.x} fill="var(--sm-text-mid)">{p}</text> : null))}
        {periods.map((_, i) => <rect key={i} x={cx(i) - slot / 2} y={padT} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHi(i)} />)}
      </svg>
      {at != null && (
        <ChartTip leftPct={smooth ? (cx(at) / W) * 100 : clamp((cx(at) / W) * 100, 10, 88)} side={smooth ? (cx(at) < W / 2 ? "right" : "left") : undefined} glide={smooth}>
          <div style={{ fontWeight: 600, marginBottom: 2 }}>{periods[at]}</div>
          {series.map((s) => <div key={s.key}>{smooth ? <TipDot color={s.color} /> : <><span style={{ color: s.color }}>●</span>{" "}</>}{s.key} <strong>{s.values[at] == null ? "-" : `${tip(s.values[at] as number)}${unit}`}</strong></div>)}
        </ChartTip>
      )}
    </div>
  );
}

// 작은 추세선(스코어카드 안) — 축·격자·글자 없음. 값이 2개 미만이면 그리지 않는다.
// fill = 선 아래를 같은 색으로 옅게 채운다(주요 지표 숫자 줄). smooth = 부드러운 곡선.
// labels(값마다의 날짜 이름)나 fmt 를 넘기면 마우스오버가 켜진다: 가장 가까운 날에 점이 찍히고 그 날의 값이 위쪽 툴팁으로 뜬다.
export function Sparkline({ values, color = "var(--sm-text-mid)", height = 32, fill = false, smooth, labels, fmt }: { values: (number | null)[]; color?: string; height?: number; fill?: boolean; smooth?: boolean; labels?: string[]; fmt?: (n: number) => string }) {
  const [hi, setHi] = useState<number | null>(null);
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (pts.length < 2) return null;
  const W = 120, H = 32, pad = 2;
  const max = Math.max(...pts.map((p) => p[1])), min = Math.min(...pts.map((p) => p[1]));
  const span = max - min || 1, n = values.length;
  const x = (i: number) => pad + ((W - pad * 2) * i) / (n - 1);
  const y = (v: number) => pad + (H - pad * 2) * (1 - (v - min) / span);
  const pathOf = smooth ? smoothPath : polyPath;
  const runs = runsOf(values, x, y);
  const svg = (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={height} preserveAspectRatio="none" style={{ display: "block" }} aria-hidden="true">
      {fill && runs.filter((r) => r.length > 1).map((r, k) => <path key={k} d={`${pathOf(r)} L${r[r.length - 1][0]},${H} L${r[0][0]},${H} Z`} fill={color} opacity="0.1" stroke="none" />)}
      {runs.map((r, k) => <path key={k} d={pathOf(r)} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
  if (!labels && !fmt) return svg;
  // 그림은 가로로 늘어나므로(preserveAspectRatio none) 점은 SVG 안이 아니라 그 위에 얹는다 — 안에 그리면 타원이 된다
  const at = hi != null && hi < n && values[hi] != null ? hi : null;
  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / (box.width || 1)) * W;
    let best = pts[0][0], gap = Infinity;
    for (const [i] of pts) { const g = Math.abs(x(i) - px); if (g < gap) { gap = g; best = i; } }
    setHi(best);
  };
  return (
    <div style={{ position: "relative" }} onMouseMove={onMove} onMouseLeave={() => setHi(null)}>
      {svg}
      {at != null && (
        <>
          <span style={{ position: "absolute", left: `${(x(at) / W) * 100}%`, top: `${(y(values[at] as number) / H) * 100}%`, width: 9, height: 9, marginLeft: -4.5, marginTop: -4.5, borderRadius: "50%", background: color, border: "2px solid var(--sm-white)", boxSizing: "border-box", pointerEvents: "none" }} />
          <ChartTip leftPct={Math.max(18, Math.min(82, (x(at) / W) * 100))} glide above>
            {labels?.[at] ? <span style={{ color: "var(--sm-text-mid)" }}>{labels[at]} · </span> : null}<strong>{fmt ? fmt(values[at] as number) : (values[at] as number).toLocaleString()}</strong>
          </ChartTip>
        </>
      )}
    </div>
  );
}

// 분포 도넛 카드(도넛 + 값·비율 범례 행). 도넛 자체는 Donut 재사용 — 지오메트리·중앙표기가 한 벌이다.
//  colors 미지정 시 PIE_COLORS 순환. 의미축(상태·귀책 등)은 그 색 지도를 넘길 것.
export function PieCard({ title, data, fmt, colors, size = 132 }: {
  title: string;
  data: [string, number][];
  fmt?: (n: number) => string;
  colors?: string[];
  size?: number;
}) {
  const total = data.reduce((s, [, n]) => s + n, 0);
  const col = (i: number) => (colors ? colors[i % colors.length] : PIE_COLORS[i % PIE_COLORS.length]);
  return (
    <section className="b2b-card">
      <div className="b2b-card-head"><span className="b2b-card-title">{title}</span></div>
      {total === 0 ? (
        <div className="sm-faint" style={{ padding: "8px 2px", fontSize: 13 }}>데이터 없음</div>
      ) : (
        <div className="sm-row-wrap" style={{ gap: 16, alignItems: "center" }}>
          <Donut data={data} colors={colors} size={size} center={fmt ? fmt(total) : String(total)} />
          <div className="sm-col" style={{ gap: 5, minWidth: 150 }}>
            {data.map(([label, n], i) => (
              <div key={i} className="sm-between" style={{ fontSize: 13, gap: 8 }}>
                <span className="sm-row" style={{ gap: 6, minWidth: 0 }}>
                  <span className="sm-stat-hero-dot" style={{ background: col(i) }} />
                  <span className="sm-ellipsis">{label}</span>
                </span>
                <span style={{ whiteSpace: "nowrap" }}><strong>{fmt ? fmt(n) : n}</strong> <span className="sm-faint">{Math.round((n / total) * 100)}%</span></span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

// 가로 막대 리스트(순위형). sub 는 항목 아래 보조 설명, minPct 는 값이 0에 가까워도
//  막대가 보이게 하는 최소 폭(%). sorted 는 값 내림차순 정렬.
export function BarList({ title, caption, data, accent, fmt, sub, minPct = 0, sorted, empty }: {
  title: string;
  caption?: React.ReactNode;      // 제목 아래 한 줄 설명
  data: [string, number][];
  accent?: string;
  fmt?: (n: number) => string;
  sub?: (label: string, n: number) => React.ReactNode;
  minPct?: number;
  sorted?: boolean;
  empty?: string;
}) {
  const rows = sorted ? [...data].sort((a, b) => b[1] - a[1]) : data;
  const max = rows.length ? Math.max(...rows.map((d) => d[1]), 1) : 1;
  return (
    <section className="b2b-card">
      <div className="b2b-card-head"><span className="b2b-card-title">{title}</span></div>
      {caption && <div className="sm-faint" style={{ fontSize: 12, marginBottom: 12 }}>{caption}</div>}
      {rows.length === 0 ? (
        <div className="sm-faint" style={{ padding: "8px 2px", fontSize: 13 }}>{empty || "데이터 없음"}</div>
      ) : (
        <div className="sm-col" style={{ gap: 8 }}>
          {rows.map(([label, n]) => {
            const pct = Math.max(minPct, Math.round((n / max) * 100));
            return (
              <div key={label} className="sm-col" style={{ gap: 3 }}>
                <div className="sm-between" style={{ fontSize: 13 }}>
                  <span className="sm-ellipsis" style={{ maxWidth: "75%" }}>{label}</span>
                  <strong>{fmt ? fmt(n) : n}</strong>
                </div>
                <div style={{ height: 7, borderRadius: 4, background: "var(--sm-bg-subtle)", overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${pct}%`, background: accent || "var(--sm-orange)", borderRadius: 4, transition: "width .35s ease" }} />
                </div>
                {sub && <div className="sm-faint" style={{ fontSize: 12, lineHeight: 1.5 }}>{sub(label, n)}</div>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// 단계 흐름(2026-12-07, 주요 지표 [페이지]) — 단계마다 점 하나(첫 단계 대비 %), 점 사이를 완만한 곡선으로 잇고 아래를 옅게 채운다.
//  점 위에 비율과 값을 적는다. 세로축은 0~100%. (대표 2026-12-07: 각진 칸·굵은 선 대신 부드럽게)
//  width = 그림을 그리는 좌표의 가로 폭(높이·글자 크기는 그대로) — 카드 폭에 맞춰 늘어나므로 넓게 줄수록 화면에서는 작게 보인다.
//   기본 1013 = 예전 폭(760)의 75% 크기(대표 2026-12-11: "조금 더 작게, 75% 정도").
export function FunnelChart({ steps, unit = "명", color = PIE_COLORS[0], width = 1013 }: { steps: { label: string; value: number }[]; unit?: string; color?: string; width?: number }) {
  const gradId = `fc-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  if (!steps.length) return <div className="sm-faint" style={{ fontSize: 13, padding: "8px 2px" }}>데이터 없음</div>;
  const { padL, padB } = GEOM, W = width, H = 260, padT = 46, padR = 14;
  const plotW = W - padL - padR, plotH = H - padT - padB, base = padT + plotH;
  const n = steps.length, colW = plotW / n;
  const first = steps[0].value;
  const pct = steps.map((s) => (first > 0 ? Math.max(0, Math.min(100, (s.value / first) * 100)) : 0));
  const cx = (i: number) => padL + colW * (i + 0.5);
  const y = (p: number) => padT + plotH - (p / 100) * plotH;
  // 첫 점 앞과 끝 점 뒤는 평평하게, 점 사이는 양끝이 수평인 곡선
  let line = `M${padL},${y(pct[0])} L${cx(0)},${y(pct[0])}`;
  for (let i = 1; i < n; i++) { const mx = (cx(i - 1) + cx(i)) / 2; line += ` C${mx},${y(pct[i - 1])} ${mx},${y(pct[i])} ${cx(i)},${y(pct[i])}`; }
  line += ` L${W - padR},${y(pct[n - 1])}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" style={{ display: "block" }}>
      <defs><linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.2" /><stop offset="1" stopColor={color} stopOpacity="0.02" /></linearGradient></defs>
      {[0, 50, 100].map((t) => (
        <g key={t}>
          <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--sm-border-light)" strokeWidth="1" />
          <text x={padL - 6} y={y(t) + 3.5} textAnchor="end" fontSize={AXIS_FS.y} fill="var(--sm-text-light)">{t}%</text>
        </g>
      ))}
      <path d={`${line} L${W - padR},${base} L${padL},${base} Z`} fill={`url(#${gradId})`} stroke="none" />
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {steps.map((s, i) => (
        <g key={i}>
          <circle cx={cx(i)} cy={y(pct[i])} r="4" fill={color} stroke="var(--sm-white)" strokeWidth="2" />
          <text x={cx(i)} y={y(pct[i]) - 26} textAnchor="middle" fontSize="13" fontWeight="600" fill="var(--sm-black)">{pct[i].toFixed(1)}%</text>
          <text x={cx(i)} y={y(pct[i]) - 11} textAnchor="middle" fontSize="12" fill="var(--sm-text-mid)">{Math.round(s.value).toLocaleString()}{unit}</text>
          <text x={cx(i)} y={H - 9} textAnchor="middle" fontSize={AXIS_FS.x} fill="var(--sm-text-mid)">{s.label}</text>
        </g>
      ))}
    </svg>
  );
}
