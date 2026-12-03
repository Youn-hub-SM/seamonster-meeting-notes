#!/usr/bin/env node
// 화면 설명 글 점검 — docs/design-system.md '카피 규칙'(2026-12-03 대표: 설명이 아니라 UI·어포던스로).
//
// 같은 정리를 세 번 했다(2026-07 · 2026-09-29 · 2026-12-03). 글만 지우면 다음 작업이 다시 넣으므로,
// 다시 생기면 안 되는 네 가지를 화면 파일(app/**/*.tsx)에서 찾는다. 하나라도 있으면 자리를 적고 종료 코드 1.
//
//   1) 꺼진 버튼 옆 사유 글      className 의 b2b-btn-why, "~하면 켜집니다"
//   2) 설정 부품의 설명 칸       <SetCard … desc= / <SetRow … desc=
//   3) 라벨 옆 보조 글           className="opt", "(선택)"
//   4) 빈 상태 뒤의 지시 문장    empty 계열 클래스·emptyText 안의 "…없습니다. ~세요"
//
// 고치는 법은 문서의 '글로 하고 싶은 일 → 대신 쓰는 것' 표에 있다(버튼 숨김·[조건 지우기]·확인 창·입력칸 예시 등).
// 점검 밖: app/api · app/hr(급여 창) · app/factory(파도소리) · app/me(직원 링크). 주석 줄은 건너뛴다.
// 점검하지 않는 것: 툴팁(title)의 뜻풀이, 길어진 경고 — 이 둘은 사람이 읽고 판단한다.
//
// 쓰는 법: npm run check-ui-text            (app 전체)
//          node scripts/check-ui-text.mjs <폴더나 파일>…   (그 경로만, 제외 목록 없이)

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const ROOT = process.cwd();
const SKIP = ["app/api/", "app/hr/", "app/factory/", "app/me/"];
const args = process.argv.slice(2);
const explicit = args.length > 0;
const targets = explicit ? args : ["app"];

const rel = (p) => relative(ROOT, p).split(sep).join("/");

function walk(p, out) {
  let st;
  try { st = statSync(p); } catch { console.error(`경로를 찾지 못했습니다: ${p}`); process.exit(2); }
  if (st.isFile()) { if (p.endsWith(".tsx")) out.push(p); return; }
  for (const name of readdirSync(p)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const child = join(p, name);
    if (!explicit && SKIP.some((s) => (rel(child) + "/").startsWith(s))) continue;
    walk(child, out);
  }
}

// 주석을 지운 줄 목록(줄 수는 그대로). 블록 주석 /* … */ 과 {/* … */}, 줄 끝 // 주석을 뺀다.
//  주석 시작은 줄 처음·공백·여는 괄호 뒤의 것만 본다 — accept="image/*" 나 주소의 :// 를 주석으로 읽지 않게.
function stripComments(lines) {
  let inBlock = false;
  return lines.map((line) => {
    let s = line;
    if (inBlock) {
      const end = s.indexOf("*/");
      if (end < 0) return "";
      s = s.slice(end + 2).replace(/^\}/, "");
      inBlock = false;
    }
    s = s.replace(/(^|[\s(,;])\{?\/\*.*?\*\/\}?/g, "$1");
    const open = /(^|[\s(,;])\{?\/\*/.exec(s);
    if (open) { s = s.slice(0, open.index + open[1].length); inBlock = true; }
    if (s.trim().startsWith("//")) return "";
    return s.replace(/(^|\s)\/\/(?!\/).*$/, "$1");
  });
}

const LINE_RULES = [
  { key: "사유 글", re: /b2b-btn-why/ },
  { key: "사유 글", re: /(면|뒤에|후에|다음에) 켜집니다/ },
  { key: "보조 글", re: /className="opt"/ },
  { key: "(선택)", re: /\(선택\)/ },
];
// 한 글 덩어리(따옴표·태그·중괄호가 끼지 않은 구간) 안에서 "없습니다" 뒤에 "~세요"가 붙은 것
const INSTRUCT = /없습니다[^"'`<>{}]*세요/;
const EMPTY_START = /emptyText=|[\w-]*-empty(?!-action)\b/;

const found = [];
const files = [];
for (const t of targets) walk(resolve(ROOT, t), files);

for (const file of files) {
  const src = readFileSync(file, "utf8");
  const lines = src.split("\n").map((l) => l.replace(/\r$/, ""));
  const code = stripComments(lines);
  const seen = new Set(); // 같은 줄이 같은 규칙에 두 번 걸리지 않게
  const add = (i, key) => {
    if (seen.has(`${i}|${key}`)) return;
    seen.add(`${i}|${key}`);
    found.push({ file: rel(file), line: i + 1, key, text: lines[i].trim().slice(0, 110) });
  };

  code.forEach((c, i) => {
    if (!c) return;
    for (const r of LINE_RULES) if (r.re.test(c)) add(i, r.key);

    // 4) 빈 상태: 그 요소가 닫히거나 버튼 줄(.b2b-empty-action)이 나올 때까지만 본다(최대 5줄)
    const m = EMPTY_START.exec(c);
    if (m) {
      let block = c.slice(m.index);
      for (let k = 1; k <= 4 && !/<\/div>|\/>|b2b-empty-action/.test(block); k++) block += "\n" + (code[i + k] ?? "");
      block = block.split(/<\/div>|b2b-empty-action/)[0];
      if (INSTRUCT.test(block)) add(i, "빈 상태 지시");
    }
  });

  // 2) 설정 부품의 설명 칸 — 여는 태그가 여러 줄일 수 있어 태그 단위로 읽는다
  const tag = /<Set(?:Card|Row)\b/g;
  const all = code.join("\n");
  let hit;
  while ((hit = tag.exec(all))) {
    let depth = 0, end = hit.index;
    for (; end < all.length; end++) {
      const ch = all[end];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) break;
    }
    if (/\sdesc=/.test(all.slice(hit.index, end))) add(all.slice(0, hit.index).split("\n").length - 1, "설정 설명 칸");
  }
}

if (found.length === 0) {
  console.log(`화면 설명 글 점검: 0건 (파일 ${files.length}개)`);
  process.exit(0);
}
found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
for (const f of found) console.log(`${f.file}:${f.line}  [${f.key}]  ${f.text}`);
console.log(`\n화면 설명 글 점검: ${found.length}건 — docs/design-system.md '카피 규칙'의 표를 보고 글을 지우거나 UI 로 바꾼다.`);
process.exit(1);
