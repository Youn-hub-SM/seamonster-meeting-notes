// 일일 종합 리포트 메일(2026-12-11 대표 결정: 일일 매출 리포트와 합친 한 통 — docs/report-merge-plan.md, 견본 docs/report-merge-mockup.html).
//  보기 자료(report-daily.ts buildDailyView)를 받아 HTML 을 그린다. 숫자·순서는 보기 자료가 정하고 이 파일은 모양만 맡는다.
//  메일에서 되는 것만 쓴다: 표 배치·인라인 스타일·기기 기본 글꼴. 스크립트·SVG·웹폰트·flex·grid 없음.
//  모양은 업무도우미 디자인 기준(app/globals.css :root, docs/design-system.md) — 메일은 var() 를 못 써 값을 그대로 적는다.
//   · 색: 흑백 중립 + 빨강(나쁜 값) · 초록(좋은 값) · 주황(매출 추이의 어제 막대 한 곳). 광고에는 판정 색을 쓰지 않는다
//   · 글자: 12 보조 · 13 본문 · 15 카드 제목 · 17 분야 제목 · 24 큰 숫자(휴대폰 21). 굵기 400·500·600. 모서리: 카드·단추 8, 배지 6, 막대 4
//   · 표 머리글은 왼쪽, 값은 오른쪽. 합계 줄은 옅은 회색 바탕
//  목차 이동은 PC 폭에서만(2026-12-11 대표 — 아웃룩 모바일은 메일 안 이동이 엉뚱한 곳에 선다). 휴대폰 폭에서는 머리의 @media 가 단추(.pc)를 숨기고 글자(.mo)를 보인다.
//  지메일은 약 102KB 를 넘는 메일을 자른다 — 95KB 를 넘으면 캠페인 상위 10 → 이번달 누적 Top 10 빼기 → 광고 14일 흐름 빼기 순으로 줄인다.
//  상품명·캠페인명·AI 글은 전부 esc 를 거친다(메일에 넣는 글은 데이터다).
import { buildDailyView, isCellObj, segs, plain, AREA_ID, type DailyFacts, type DailyView, type Rich, type Seg, type Cell, type Table, type Tiles, type Bars, type Block, type Card, type Tone, type ViewOpts } from "./report-daily";

const K = { ink: "#1A1A1A", sub: "#555555", faint: "#C7C7C7", line: "#E3E3E3", strong: "#C9C9C9", hair: "#EEEEEE", page: "#FAFAFA", subtle: "#F7F8FA", up: "#22863A", upBg: "#E6FFED", dn: "#C92A2A", dnBg: "#FCE4E4", orange: "#F15A30" };
const FONT = "'Pretendard Variable',Pretendard,-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
const SEG_COLOR = { up: K.up, dn: K.dn, sub: K.sub, faint: K.faint, red: K.dn } as const;
const TONE: Record<Tone, [string, string]> = { up: [K.up, K.upBg], dn: [K.dn, K.dnBg], n: [K.sub, K.subtle] };
export const DAILY_MAIL_MAX_BYTES = 95_000;
const WEB = "https://meeting-notes-beryl.vercel.app/briefing";

// ── 글자 ──
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const escSp = (s: string) => esc(s).replace(/ {2}/g, "&nbsp; "); // 순위와 이름 사이의 두 칸
function seg(s: Seg): string {
  if (typeof s === "string") return escSp(s);
  const t = escSp(s.t);
  const color = s.c ? `color:${SEG_COLOR[s.c]}` : "";
  if (s.s) return `<small${color ? ` style="${color}"` : ""}>${s.b ? `<b>${t}</b>` : t}</small>`;
  if (s.b) return `<b${color ? ` style="${color}"` : ""}>${t}</b>`;
  return color ? `<span style="${color}">${t}</span>` : t;
}
const rich = (r: Rich): string => segs(r).map(seg).join("");
const blank = (r: Rich | undefined) => !r || !plain(r).trim();
const small = (r: Rich): string => (blank(r) ? "<small>&nbsp;</small>" : segs(r).every((s) => typeof s !== "string" && s.s) ? rich(r) : `<small>${rich(r)}</small>`);
const badge = (text: string, t: Tone = "n") => `<span style="display:inline-block;padding:3px 8px;border-radius:6px;background:${TONE[t][1]};color:${TONE[t][0]};font-size:12px;font-weight:500;line-height:1.5;white-space:nowrap">${esc(text)}</span>`;

// ── 누를 수 있는 것: 업무도우미 2차 버튼 모양(흰 바탕 + 진한 테두리 + 모서리 8) ──
type BtnOpt = { pc?: boolean; block?: boolean; sm?: boolean };
const btn = (href: string, label: string, o: BtnOpt = {}) => `<a${o.pc ? ' class="pc"' : ""} href="${esc(href)}" style="display:${o.block ? "block" : "inline-block"};padding:${o.sm ? "2px 8px" : "5px 12px"};border:1px solid ${K.strong};border-radius:8px;background:#FFFFFF;color:${K.ink};font-size:${o.sm ? 12 : 13}px;font-weight:500;line-height:1.5;text-decoration:none;white-space:nowrap">${esc(label)}</a>`;
const moText = (label: string, o: BtnOpt, show: boolean) => `<span${show ? "" : ` class="mo${o.block ? "" : " moi"}"`} style="${show ? `display:${o.block ? "block" : "inline-block"}` : "display:none;mso-hide:all"};${o.sm ? `padding:3px 8px;border-radius:6px;background:${K.subtle};color:${K.sub};font-size:12px;font-weight:500;line-height:1.5;white-space:nowrap` : "font-weight:600"}">${esc(label)}</span>`;
// 메일 안 이동 단추 — PC 에서는 단추, 휴대폰 폭에서는 같은 자리에 누르지 않는 글자. 갈 곳이 없으면(id 없음) 어디서나 글자.
const jump = (id: string | null, label: string, o: BtnOpt = {}) => (id ? btn(`#${id}`, label, { ...o, pc: true }) + moText(label, o, false) : moText(label, o, true));

// ── 부품 ──
const T = (style = "") => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"${style ? ` style="${style}"` : ""}>`;
const PAD_T = "4px 10px 8px", PAD_B = "8px 12px"; // 줄 있는 표 / 막대 표
function card(title: string, sub: string, body: string, pad: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid ${K.line};border-radius:8px">`
    + (title ? `<tr><td style="padding:12px 16px;border-bottom:1px solid ${K.line};font-size:15px;font-weight:600;line-height:1.3;color:${K.ink}">${esc(title)}${sub ? ` <span style="font-size:12px;font-weight:400;color:${K.sub}">&nbsp;${esc(sub)}</span>` : ""}</td></tr>` : "")
    + `<tr><td style="padding:${pad}">${body}</td></tr></table>`;
}
const barDiv = (html: string, w: number) => { const p = Math.max(0, Math.min(100, Math.round(w))); return `<div style="padding:4px 8px;border-radius:4px;background-image:linear-gradient(90deg,${K.hair} ${p}%,transparent ${p}%)">${html}</div>`; };
const plainDiv = (html: string) => `<div style="padding:4px 8px">${html}</div>`;
function cellHtml(c: Cell, first: boolean, inBarTable: boolean): string {
  if (!isCellObj(c)) { const h = rich(c); return first && inBarTable ? plainDiv(h) : h; }
  const h = rich(c.v) + (c.sub !== undefined ? `<br>${small(c.sub)}` : "");
  if (first && inBarTable) return c.bar != null ? barDiv(h, c.bar) : plainDiv(h);
  return h;
}
// 첫 칸만 왼쪽 정렬·줄바꿈, 나머지 칸은 오른쪽 정렬·한 줄. 머리글은 전부 왼쪽. 스타일은 표와 줄에만 둔다(메일 크기).
//  막대 표(bar)는 칸 여백 4, 그 밖은 줄 있는 표(칸 여백은 머리의 .t 규칙 8/6, 규칙이 지워지는 메일 앱에서는 5).
function tableHtml(t: Table): string {
  const bar = !!t.bar, lines = !bar;
  const first = `<td align="left" style="white-space:normal">`;
  const tr = (cells: string[], style: string, align = "right") => `<tr align="${align}" valign="top"${style ? ` style="${style}"` : ""}>${cells.map((v, j) => (j ? "<td>" : first) + v + "</td>").join("")}</tr>`;
  const rowStyle = (i: number) => [lines && (t.heads || i) ? `border-top:1px solid ${K.line}` : "", (t.total ?? []).includes(i) ? `background:${K.subtle}` : ""].filter(Boolean).join(";");
  const hs = t.heads ? t.heads.map((h, j) => (bar && j === 0 ? `<div style="padding:0 8px">${esc(h)}</div>` : esc(h))) : null;
  return `<table${bar ? "" : ' class="t"'} width="100%" cellpadding="${bar ? 4 : 5}" cellspacing="0" style="border-collapse:collapse;font-size:13px;line-height:1.5;color:${K.ink};white-space:nowrap;font-variant-numeric:tabular-nums">`
    + (hs ? tr(hs, `font-size:12px;font-weight:500;color:${K.sub}`, "left") : "")
    + t.rows.map((r, i) => tr(r.map((c, j) => cellHtml(c, j === 0, bar)), rowStyle(i))).join("") + "</table>";
}
// 큰 숫자 칸: 이름 12/500 → 값 24/600 → 증감 배지 + 기준(12)
function tilesHtml(t: Tiles): string {
  const w = Math.floor(100 / t.per);
  let h = T();
  for (let i = 0; i < t.list.length; i += t.per) {
    const row = t.list.slice(i, i + t.per);
    h += '<tr valign="top">' + row.map((x, j) => `<td class="kt" width="${w}%" style="padding:16px;${j ? `border-left:1px solid ${K.line};` : ""}${i ? `border-top:1px solid ${K.line};` : ""}"><div style="font-size:12px;font-weight:500;color:${K.sub}">${esc(x.k)}</div><div class="kv" style="font-size:24px;font-weight:600;line-height:1.2;margin-top:8px;white-space:nowrap${x.red ? `;color:${K.dn}` : ""}">${esc(x.v)}</div>${x.d || x.s ? `<div style="font-size:12px;line-height:1.5;color:${K.sub};margin-top:8px">${x.d ? `${badge(x.d.t, x.d.tone)} ` : ""}${x.s && x.s.trim() ? esc(x.s) : "&nbsp;"}</div>` : ""}</td>`).join("")
      + (row.length < t.per ? `<td colspan="${t.per - row.length}" style="border-left:1px solid ${K.line};${i ? `border-top:1px solid ${K.line};` : ""}">&nbsp;</td>` : "") + "</tr>";
  }
  return h + "</table>";
}
// 막대 추이: 표 칸의 높이로 그린다. 어제(마지막) 막대만 색을 준다 — 큰 추세는 주황, 작은 흐름은 짙은 회색. 값 글자는 마지막과 가장 큰 막대에만.
function barsHtml(b: Bars): string {
  const H = b.small ? 40 : 100, sp = b.small ? 2 : 4, on = b.small ? K.sub : K.orange;
  const vals = b.vals.map((v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0));
  const pos = vals.filter((v) => v > 0);
  const max = Math.max(0, ...vals), min = b.small && pos.length ? Math.min(...pos) * 0.85 : 0; // 작은 흐름은 바닥을 올려 오르내림이 보이게
  const last = vals.length - 1, maxAt = vals.indexOf(max);
  const fmt = (v: number) => (b.fmt === "x2" ? v.toFixed(2) : Math.round(v).toLocaleString("en-US"));
  const top = vals.map((v, i) => {
    const h = v <= 0 ? 2 : max <= min ? H : Math.max(2, Math.round(((v - min) / (max - min)) * H)), hi = i === last;
    const lab = hi || (i === maxAt && max > 0) ? `<div style="font-size:12px;line-height:18px;text-align:center;white-space:nowrap;color:${hi ? K.ink : K.sub}${hi ? ";font-weight:600" : ""}">${b.vals[i] == null ? "-" : fmt(v)}</div>` : "";
    return `<td>${lab}<table width="100%" cellpadding="0" cellspacing="0"><tr><td height="${h}" bgcolor="${hi ? on : K.line}" style="font-size:0;line-height:0">&nbsp;</td></tr></table></td>`;
  }).join("");
  const labs = b.labs ? `<table width="100%" cellpadding="0" cellspacing="${sp}" style="table-layout:fixed;border-top:1px solid ${K.line};font-size:12px;line-height:1.5;color:${K.sub};text-align:center;white-space:nowrap"><tr>${b.labs.map((l, i) => `<td>${i === last ? `<b style="color:${K.ink}">${esc(l)}</b>` : l ? esc(l) : "&nbsp;"}</td>`).join("")}</tr></table>` : "";
  const cap = b.cap ? `<div style="font-size:12px;line-height:1.5;color:${K.sub};padding:8px 6px 4px">${esc(b.cap.name)} <b style="color:${K.ink}">${esc(b.cap.state)}</b>${esc(b.cap.rest ?? "")}</div>` : "";
  return `${cap}<div style="padding-right:12px"><table width="100%" cellpadding="0" cellspacing="${sp}" style="table-layout:fixed"><tr valign="bottom">${top}</tr></table>${labs}</div>`;
}
function blockHtml(b: Block): string {
  if (b.k === "table") return tableHtml(b);
  if (b.k === "tiles") return tilesHtml(b);
  if (b.k === "bars") return barsHtml(b);
  if (b.k === "split") return `<div style="font-size:13px;line-height:1.5;color:${K.ink};padding:8px 6px">${rich(b.text)}</div><div style="padding:0 6px 8px"><table width="100%" cellpadding="0" cellspacing="0"><tr><td width="${b.a}%" height="8" bgcolor="${K.strong}" style="font-size:0;line-height:0">&nbsp;</td><td width="${b.b}%" height="8" bgcolor="${K.sub}" style="font-size:0;line-height:0">&nbsp;</td></tr></table></div>`;
  return `<div style="font-size:12px;line-height:1.6;color:${K.sub};padding:8px 6px">${b.lines.map(esc).join("<br>")}</div>`;
}
function cardHtml(c: Card): string {
  const only = c.blocks.length === 1 ? c.blocks[0] : null;
  const pad = only?.k === "tiles" ? "0" : only?.k === "table" && only.bar ? PAD_B : PAD_T;
  return card(c.title, c.sub ?? "", c.blocks.map(blockHtml).join(""), pad);
}

// ── 줄 배치 ── 카드 사이 12, 분야 사이 32(4px 눈금)
//  이동 표적은 여백 줄의 맨 위에 둔다(name 과 id 둘 다 — 지메일·옛 아웃룩은 name 만 읽는다).
const SIDE = 12; // 바깥 좌우 여백 — 좁은 휴대폰 메일 화면에서 메일이 축소되지 않게 작게
const target = (id: string, h: number) => `<tr><td height="${h}" valign="top" style="font-size:0;line-height:0"><a name="${id}" id="${id}"></a>&nbsp;</td></tr>`;
const full = (html: string, id?: string) => (id ? target(id, 6) : "") + `<tr><td style="padding:${id ? 0 : 6}px ${SIDE}px 6px">${html}</td></tr>`;
const half = (html: string) => `<div style="display:inline-block;vertical-align:top;min-width:50%;max-width:100%;width:calc((480px - 100%) * 480)">${T()}<tr><td style="padding:6px">${html}</td></tr></table></div>`;
const pair = (a: string, b: string) => `<tr><td style="padding:0 ${SIDE - 6}px;font-size:0;text-align:left"><!--[if mso]><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="50%" valign="top"><![endif]-->${half(a)}<!--[if mso]></td><td width="50%" valign="top"><![endif]-->${half(b)}<!--[if mso]></td></tr></table><![endif]--></td></tr>`;
const sec = (id: string, title: string, line: string, toTop: boolean) => target(id, 26) + `<tr><td style="padding:0 ${SIDE}px 6px">${T()}<tr><td style="font-size:17px;font-weight:600;line-height:1.3;color:${K.ink}">${esc(title)}</td>${toTop ? `<td align="right">${btn("#top", "목차 보기", { sm: true, pc: true })}</td>` : ""}</tr></table><div style="font-size:13px;line-height:1.6;color:${K.ink};margin-top:8px">${esc(line)}</div></td></tr>`;

const CSS = `b{font-weight:600}small{font-size:12px;color:${K.sub}}.t td{padding:8px 6px}@media (max-width:600px){.pc{display:none!important}.mo{display:block!important}.moi{display:inline-block!important}.kv{font-size:21px!important}.kt{padding:12px 10px!important}.tn{width:96px!important}}`;

function renderHtml(v: DailyView, o: { title: string; noAi: boolean; note?: string }): string {
  const rows: string[] = [];
  const ids = new Set(v.sections.map((s) => s.id));
  // 머리 줄
  rows.push(`<tr><td style="padding:24px ${SIDE}px 4px">${T()}<tr><td style="font-size:15px;font-weight:600;color:${K.ink}">씨몬스터 <span style="font-weight:400;color:${K.sub}">일일 종합 리포트</span></td><td align="right" style="font-size:13px;color:${K.sub};white-space:nowrap">${esc(v.dateLabel)}</td></tr></table></td></tr>`);
  // 결론
  rows.push(`<tr><td style="padding:8px ${SIDE}px 6px;font-size:17px;line-height:1.5;font-weight:600;color:${K.ink}">${esc(v.summary)}</td></tr>`);
  // 목차 — PC 에서는 이름이 단추(그 분야로 이동), 휴대폰에서는 이름만
  const hasToc = v.toc.length > 1;
  if (hasToc) rows.push(full(card("목차", "", T(`border-collapse:collapse;font-size:13px;line-height:1.5;color:${K.ink}`) + v.toc.map((t, i) => `<tr${i ? ` style="border-top:1px solid ${K.line}"` : ""}><td class="tn" width="124" style="padding:8px 12px 8px 0">${jump(t.id, t.name, { block: true })}</td><td style="padding:8px 0">${rich(t.line)}</td></tr>`).join("") + "</table>", "4px 16px"), "top"));
  // 핵심 숫자 + 최근 14일
  if (v.kpis.length) {
    const per = v.kpis.length >= 3 ? 3 : v.kpis.length;
    const trend = v.trend ? `<div style="padding:16px 12px 12px;border-top:1px solid ${K.line}"><div style="font-size:12px;font-weight:500;color:${K.sub};margin:0 4px 8px">${esc(v.trend.title ?? "")}</div>${barsHtml(v.trend)}</div>` : "";
    rows.push(full(card("", "", tilesHtml({ k: "tiles", per, list: v.kpis }) + trend, "0")));
  }
  // 오늘 확인할 것
  if (v.todo.length) rows.push(full(card("오늘 확인할 것", `${v.todo.length}건`, T(`border-collapse:collapse;font-size:13px;line-height:1.6;color:${K.ink}`) + v.todo.map((t, i) => {
    const id = t.area ? AREA_ID[t.area] : undefined;
    return `<tr valign="top"${i ? ` style="border-top:1px solid ${K.line}"` : ""}><td width="20" style="padding:10px 0;color:${K.sub}">${i + 1}</td><td width="64" style="padding:8px 0">${t.area ? jump(id && ids.has(id) ? id : null, t.area, { sm: true }) : "&nbsp;"}</td><td style="padding:10px 0">${esc(t.text)}${t.why.length ? `<br><small>${t.why.map(esc).join("<br>")}</small>` : ""}</td></tr>`;
  }).join("") + "</table>", "4px 16px"), "todo"));
  // 변화와 원인
  if (v.why.length) rows.push(full(card("변화와 원인", "", T(`border-collapse:collapse;font-size:13px;line-height:1.6;color:${K.ink}`) + v.why.map((w, i) =>
    `<tr valign="top"${i ? ` style="border-top:1px solid ${K.line}"` : ""}><td style="padding:12px 0"><b>${esc(w.head)}</b>${w.base ? ` <span style="color:${K.sub}">(${esc(w.base)})</span>` : ""}${w.tag ? `<div style="margin-top:4px">${badge(w.tag, w.tag === "확인됨" ? "up" : "n")}</div>` : ""}${w.ev.length ? `<ul style="margin:4px 0 0;padding:0 0 0 18px;color:${K.sub}">${w.ev.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}</td><td align="right" style="padding:12px 0 12px 12px;white-space:nowrap">${w.pct != null ? badge(`${w.pct > 0 ? "+" : ""}${w.pct.toFixed(1)}%`, Math.abs(w.pct) < 3 ? "n" : w.pct > 0 ? "up" : "dn") : "&nbsp;"}</td></tr>`).join("") + "</table>", "0 16px"), "why"));
  // 분야
  for (const s of v.sections) {
    rows.push(sec(s.id, s.title, s.lead, hasToc));
    for (const r of s.rows) rows.push(Array.isArray(r) ? pair(cardHtml(r[0]), cardHtml(r[1])) : full(cardHtml(r)));
  }
  // 꼬리
  const credit = [
    o.noAi ? "AI 분석 없이 숫자와 표만 담았습니다." : "숫자는 코드가 계산했고 글은 그 숫자를 바탕으로 AI가 썼습니다.",
    "재고는 리포트를 만든 시각 기준입니다.", ...(o.note ? [o.note] : []),
  ];
  rows.push(`<tr><td style="padding:24px ${SIDE}px 40px;font-size:12px;line-height:1.6;color:${K.sub}">${btn(`${WEB}?period=daily&date=${v.date}`, "업무도우미에서 열기 ↗")}<div style="margin-top:12px">${credit.map(esc).join("<br>")}</div></td></tr>`);

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>${esc(o.title)}</title>
<style>${CSS}</style>
<!--[if mso]><style>td,div,a,b,small,li{font-family:'Malgun Gothic',sans-serif}</style><![endif]-->
</head>
<body style="margin:0;padding:0;background:${K.page}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${K.page}" style="background:${K.page}"><tr><td align="center" style="padding:0">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;font-family:${FONT};font-size:13px;line-height:1.5;color:${K.ink};word-break:keep-all;overflow-wrap:anywhere">
${rows.join("\n")}
</table>
</td></tr></table>
</body>
</html>
`;
}

export type DailyEmailStage = "full" | "campaign-top10" | "no-month-top" | "no-ad-trend";
export type DailyEmail = { subject: string; html: string; text: string; bytes: number; stage: DailyEmailStage };
/** 일일 종합 리포트 메일. facts = 저장된 사실(layout merged-1), md = 화면용 글(report_md — 맨 위 세 구역의 AI 글을 여기서 읽는다, text 본문으로도 쓴다). */
export function buildDailyEmail(p: { title: string; facts: DailyFacts; md: string }): DailyEmail {
  const noAi = !!p.facts.no_ai;
  const aiMd = noAi ? null : p.md; // 분석 없이 만든 리포트의 요약 줄은 코드가 쓴 것 — AI 글로 읽지 않는다
  const moved = "업무도우미 종합 리포트에서 볼 수 있습니다.";
  const stages: { stage: DailyEmailStage; opts: ViewOpts; note?: string }[] = [
    { stage: "full", opts: {} },
    { stage: "campaign-top10", opts: { campLimit: 10 } },
    { stage: "no-month-top", opts: { campLimit: 10, noMonthTop: true }, note: `이번달 누적 상위 상품은 ${moved}` },
    { stage: "no-ad-trend", opts: { campLimit: 10, noMonthTop: true, noAdTrend: true }, note: `이번달 누적 상위 상품과 광고 14일 흐름은 ${moved}` },
  ];
  let pick: { stage: DailyEmailStage; html: string; bytes: number } | null = null;
  for (const s of stages) {
    const html = renderHtml(buildDailyView(p.facts, aiMd, s.opts), { title: p.title, noAi, note: s.note });
    pick = { stage: s.stage, html, bytes: Buffer.byteLength(html, "utf8") };
    if (pick.bytes <= DAILY_MAIL_MAX_BYTES) break;
  }
  const text = [p.title, "", p.md.replace(/\*\*/g, "")].join("\n");
  return { subject: p.title, html: pick!.html, text, bytes: pick!.bytes, stage: pick!.stage };
}
