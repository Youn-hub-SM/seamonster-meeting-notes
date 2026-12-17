// 급여 창 [업데이트]의 짧은 영상 만들기 — scenes.html 의 가짜 자료 장면을 한 장씩 찍어 움직이는 WebP 로 묶는다.
//  실제 급여 창은 찍지 않는다(직원 이름·급여가 보인다). 장면은 scenes.html 에 손으로 만든다.
//  준비: 프로젝트 밖 임시 폴더에서 `npm i puppeteer-core` (프로젝트 의존성에 넣지 않는다). 브라우저는 이 PC 의 Edge.
//  실행: PPTR_FROM=<그 임시 폴더> node scripts/hr-update-clips/record.mjs . app/hr/updates [장면 이름...]
//  결과: app/hr/updates/<장면>.webp — updates-data.ts 에서 import 해 그 글의 clip 으로 단다. 함께 나오는 -first/-mid/-last.png 는 확인용(커밋하지 않는다).
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";

const [proj, outDir, ...only] = process.argv.slice(2);
const sharp = createRequire(path.resolve(proj, "package.json"))("sharp");
const here = path.dirname(fileURLToPath(import.meta.url));
const pptr = createRequire(path.resolve(process.env.PPTR_FROM || here, "package.json"))("puppeteer-core");
const puppeteer = pptr.default || pptr;
const FPS = 8, W = 600, H = 340, SCALE = 1.5;
// 장면이 통째로 바뀌는 영상은 손실 압축이 앞 장면의 옅은 바탕을 잔상으로 남긴다(2026-12-18 layout) — 그런 장면은 CLIP_LOSSLESS=1 로 찍는다
const LOSSLESS = process.env.CLIP_LOSSLESS === "1";

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true, args: ["--lang=ko-KR", "--allow-file-access-from-files", "--force-prefers-reduced-motion=0"],
});
const page = await browser.newPage();
// 창은 넓게 열어 PC 배치(768px 넘는 화면)로 그리고, 무대(W×H)만 잘라 찍는다
await page.setViewport({ width: 1200, height: H, deviceScaleFactor: SCALE });
await page.goto(pathToFileURL(path.join(here, "scenes.html")).href, { waitUntil: "networkidle0" });
await page.evaluate(() => document.fonts.ready);

const scenes = await page.evaluate(() => Object.fromEntries(Object.entries(window.SCENES).map(([k, v]) => [k, v.len])));
fs.mkdirSync(outDir, { recursive: true });
for (const [name, len] of Object.entries(scenes)) {
  if (only.length && !only.includes(name)) continue;
  const frames = [];
  const n = Math.round(len * FPS);
  for (let i = 0; i < n; i++) {
    await page.evaluate((nm, t) => window.setFrame(nm, t), name, i / FPS);
    frames.push(await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: W, height: H } }));
  }
  const out = path.join(outDir, `${name}.webp`);
  // 마지막 장면은 조금 더 머문다
  const delay = frames.map((_, i) => (i === frames.length - 1 ? 1400 : 1000 / FPS));
  await sharp(frames, { join: { animated: true } }).webp(LOSSLESS ? { lossless: true, effort: 6, loop: 0, delay } : { quality: 72, effort: 6, loop: 0, delay }).toFile(out);
  fs.writeFileSync(path.join(outDir, `${name}-first.png`), frames[0]);
  fs.writeFileSync(path.join(outDir, `${name}-mid.png`), frames[Math.round(n * 0.55)]);
  fs.writeFileSync(path.join(outDir, `${name}-last.png`), frames[n - 1]);
  console.log(name, n, "frames", Math.round(fs.statSync(out).size / 1024) + "KB");
}
await browser.close();
