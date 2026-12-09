# 씨몬스터 내부도구 디자인 시스템

> 목적: **어떤 세션이 만들어도 같은 화면이 나오게 한다.** 사용자는 같은 의미를 같은 자리·같은 모양으로
> 만나는 익숙함을 느껴야 한다. UI(화면·컴포넌트·차트)를 만들거나 고치기 전에 이 문서를 먼저 읽는다(CLAUDE.md 규칙).
>
> 한 줄 요약: **색은 시맨틱 토큰, 간격은 4px 스케일, 컴포넌트는 결정표에서, 차트는 프리미티브에서,
> 같은 의미는 색 지도에서. 없으면 지어내지 말고 시스템에 추가한다.**

## 방향 (2026-11-08 unslop 점검으로 신설 — 모든 화면이 이 다섯 줄 안에서 결정된다)

- **제품**: 냉동 순살 생선을 파는 작은 팀이 하루 운영(발주·재고·고객 메시지·매출)을 보는 도구.
- **캐릭터**: 차분하고, 정확하고, 조금 따뜻하다. ('깔끔·모던·미니멀'은 어떤 템플릿이든 하는 말이라 쓰지 않는다)
- **세계**: 얼음 위의 생선과 종이 전표. 차갑고 흰 바탕, 따뜻한 손글씨 한 줄. 중립 램프는 흑백(그래파이트), 주황은 손이 닿는 한 곳에만.
- **모먼트**: 숫자. KPI 와 추세 차트가 화면에서 유일하게 풍부해지는 곳. 크롬(네비·버튼·표)은 조용하다.
- **현재 위치**: 연주황 바탕 하나로 표시한다(사이드바·탭·세그먼트). 주황 점 6px 은 2026-11-10 삭제 — 바탕으로 이미 활성이 보여 점은 군더더기(대표). 다시 넣지 않는다.

점검 기록: `docs/design-unslop-audit.md`(대표 결정 7건 전부 권장안).

토큰 단일 소스: **`app/globals.css` 의 `:root`**. 이 문서의 값과 코드가 다르면 **코드가 정답**이고,
그걸 발견한 세션이 이 문서를 고친다. (과거 이 문서의 낡은 값 #666/#999 가 코드 5곳에 박제된 적이 있다 —
문서가 틀리면 문서 자체가 이탈의 발원지가 된다.)

---

## 0. 4대 원칙

1. **하드코딩 금지.** 인라인 `style={{ color: "#c92a2a" }}` / `fontSize: 13` 대신 토큰(`var(--sm-danger)`)과 공용 클래스.
2. **공용 우선.** 만들기 전에 §1 결정표에서 찾는다. 표에 없으면 `grep -rn "필요한것" app/globals.css app/b2b/b2b.css` —
   클래스 정의는 이 두 파일뿐이다.
3. **없으면 시스템에 추가.** 새 색·간격은 `:root` 에 토큰으로. 전 도구 공용 컴포넌트는 `.sm-*` 로 `globals.css` 에
   (`.b2b-*` 신설 금지 — CLAUDE.md 4항. 페이지 전용이면 `.ma-*`·`.sales-*` 같은 접두사).
4. **없는 토큰을 지어내지 않는다.** `var(--sm-surface-2, #f7fafb)` 처럼 쓰면 grep 에 안 걸려 규칙을 지킨 듯 보이지만,
   그 이름이 `:root` 에 없으면 **폴백 hex 가 항상 렌더된다**(= 인라인 하드코딩). 폴백이 없으면 선언 자체가 무효가 되어
   색이 조용히 상속된다. 쓰기 전 확인: `grep -- "--sm-<이름>:" app/globals.css` — 매치 0이면 존재하지 않는 토큰이다.

---

## 1. 결정표 — 새 화면을 만들거나 고칠 때 여기서 찾는다

| 필요한 것 | 쓰는 것 | 주의 |
|---|---|---|
| 페이지 셸 | `.b2b-container` > `.b2b-page-head` > `h1.b2b-page-title` + `.b2b-page-actions` | 폭·여백은 layout 의 `.b2b-main` 이 담당. 부제(`p.b2b-page-subtitle`)는 기본 틀이 아니다 — 데이터(기준일·연결 계정·발주번호)나 집계 기준 한 줄일 때만 쓴다 |
| 제목 있는 섹션 | `.b2b-card` + `.b2b-card-head` > `span.b2b-card-title` | **`.b2b-card` 는 투명 플랫 래퍼(border:none)** — 시각적 카드가 아니다. §2-3 |
| 테두리 있는 카드 / KPI 타일 | `.b2b-stat-card` + `-label` + `-value` (+`-hint`) | 진짜 테두리·그림자는 이쪽 |
| 폼 섹션(흰 배경 박스) | `.b2b-form-section` + `-title` + `.b2b-form-foot` | |
| 탭·토글 (상태/기간/뷰 전환 전부) | `.sm-tabbar` 또는 `.sm-tabs` > `.sm-tab` + `.is-active` | 자체 Chip 금지. 활성 = 주황 채움 + 흰 글씨가 앱 표준. §5 스니펫 |
| 버튼 | `.b2b-btn-primary` / `-secondary` / `-danger` · `.b2b-link-btn` · `.b2b-icon-btn` | |
| 입력·폼 필드 | `.b2b-input` · `.b2b-field` + `.b2b-field-label` · `.b2b-combo` · `.b2b-checkbox` | |
| 표 | `.b2b-table-wrap` > `.b2b-table` | 모바일 카드 변환은 `data-label` |
| 오류 배너 | `.b2b-error` | |
| 성공 / 경고 배너 | `.sm-success` / `.sm-warn` | `.b2b-error` 와 형태가 같은 3형제(globals.css). `.prod-sku-ok` 는 SKU 생성기 전용 — 차용 금지 |
| 상태 배지 | `.b2b-status-pill` + 색은 §4 색 지도에서 | `.b2b-feed-pill` 은 네비 '최근 변경' 드롭다운 **트리거** — 배지 아님(기존 사용처는 점진 정리) |
| 빈 상태 / 로딩 | `.b2b-empty` / `.b2b-loading` | **서로 바꿔 쓰지 말 것** — 같은 회색·같은 패딩이라 화면에서 구분 불가 |
| 모달 | `.b2b-modal-backdrop` > `.b2b-modal` + `-head` / `-body` / `-foot` | |
| 통계 히어로(도넛+총계+지표) | `.b2b-card.sm-stat-hero` | 예: b2b/reports · voc/stats · voc/loss |
| 차트 | `app/components/charts.tsx` 프리미티브 | **자체 차트 금지** — §6 |
| 캘린더 | `prod-cal` / `b2b-cal` 세트 (노션풍) | |
| 본문·부제목 안 인라인 링크 | `.sm-link` (크기 상속) | 클래스 없는 `<a>` 는 리셋 때문에 본문과 같은 검정으로 렌더됨. `.change-link` 는 홈 업데이트 노트 전용(12.5px 고정) |
| 표 안 상태 변경 select | `.b2b-status-select` + 색은 색 지도에서 | `.b2b-input` 으로 흉내내지 말 것 |
| KPI 숫자 타일 | `.b2b-stat-card` + `-label` + `-value`(`b2b-money`) + `-hint` | 화면마다 자체 타일을 만들지 말 것 |
| iframe 도구 전체 높이 | `.sm-iframe-fill` | 모바일 상단바 높이까지 계산돼 있음 |
| VOC 미구현 메뉴 | `VocPlaceholder` 컴포넌트 | |
| 체크박스식 다중 필터 | `.b2b-checkfilter-row` | |
| 긴 화면의 섹션 이동 바(스크롤 고정) | `.sm-tabs > .sm-tab` + `is-active` = 지금 보는 섹션(IntersectionObserver) | /briefing `.brf-nav` 선례. 상단바(52px) 아래 `top: 52px`·`z-index` 40 미만 |

사이드바(전역): `.app-sb-*` — `app/globals.css`.

### 카피 규칙 — 설명은 글이 아니라 UI 로 푼다 (부제·카드 캡션·폼 도움말·모달·툴팁 전부)

**화면에 설명 글을 넣지 않는다(2026-12-03 대표: "설명이 아닌 UI·어포던스로. 불필요한 인터페이스가 있으면 사용성이 매우 떨어진다").**
"이 화면(기능)이 무엇을 하는지" 설명·사용법·절차·설득 문구·`(전체 N건)` 카운트·사이드바와 중복인 링크를
부제·카드 캡션·폼 도움말(`sm-faint`)·모달·툴팁 어디에도 쓰지 않는다.
같은 정리가 세 번 있었다(2026-07 68곳, 2026-09-29 약 420곳, 2026-12-03 약 320곳 — `docs/ui-text-cleanup-plan.md`).
글만 지우면 다음 작업이 같은 부품으로 다시 넣는다. 그래서 넣는 수단을 없앴다 — **아래 넷은 다시 만들지 않는다.**

- 꺼진 버튼 옆 사유 글(`.b2b-btn-why` — 삭제). "~하면 켜집니다", "~가 없어 ~할 수 없습니다"
- 설정 부품의 설명 칸(`SetCard`·`SetRow` 의 `desc` — 삭제, 넣으면 타입 검사에서 걸린다)
- 라벨 옆 보조 글과 "(선택)"(`<span class="opt">`)
- 빈 상태·"없습니다" 뒤의 지시 문장("~하세요")

**질문형 라벨도 금지** — "어디로 옮길까요?" 같은 말 거는 라벨 대신, 버튼·탭 글자로 뜻이 서면 라벨 없이, 안 서면 2~4자 명사 라벨.

안내 문구가 허용되는 경우는 **하나뿐**, 한 줄 이하:

- **집계·계산 기준** — 지우면 숫자를 잘못 읽는 것. 예: "발송일 기준, 발송완료 발주만", "매출총이익 = 총매출 − 상품원가 − 판매수수료 − 택배보냉비"

옛 둘째 허용("데이터 부작용 규칙" 한 줄)은 폐지했다. 모르면 실수하는 규칙은 글이 아니라 그 순간의 UI 로 푼다.

| 글로 하고 싶은 일 | 대신 쓰는 것 |
|---|---|
| "최소 N일", "오늘까지만" 같은 범위 안내 | 입력칸이 그 범위만 받게 막는다(`min`·`max`). 범위 밖 값을 직접 쳤을 때만 오류 한 줄 |
| "~하면 켜집니다", "~가 없어 ~할 수 없습니다" | 버튼을 끄거나 숨긴다. 이유는 그 자리의 빈 표·오류 띠가 이미 보여 준다 |
| "위 [OO]로 등록하세요" | 지운다. 버튼은 이미 그 자리에 있다 |
| "검색어를 지우세요" | [조건 지우기] 버튼 |
| "OO 화면에서 취소하세요" | 그 화면으로 가는 링크(`.sm-link` "OO 열기") |
| "바꾸면 ~도 함께 바뀝니다" | 저장할 때 확인 창(바뀌는 건수와 함께) |
| "0 = 상품 품절" 같은 입력 규칙 | 그 값을 넣은 줄에서 버튼 이름·표시가 바뀐다 |
| "(선택)" | 지운다. 꼭 넣어야 하는 칸에만 `*` |
| 입력 형식 설명 | 입력칸 안 예시(placeholder), 파일 종류 제한(`accept`) |
| "{닉네임} = 댓글 작성자 이름" | [닉네임 넣기] 버튼 |
| 색 뜻 풀이("빨강 = …") | 표·차트 위 작은 범례(`ChartLegend`) |
| 먼저 [미리보기]를 누르라는 안내 | 값을 바꾸면 미리보기가 스스로 다시 계산된다 |
| 설정 줄 밑 설명 | 라벨을 고친다. 값이 만드는 결과는 `stat`, 그 선택에서만 뜨는 경고는 `warn`, 위 스위치가 꺼져 안 쓰이는 줄은 `dim`(`app/b2b/settings/ui.tsx`) |
| 화면 안 사용 설명서 | 사용 가이드(`app/lib/guide-data.ts`)로 옮긴다 |

예외: **데이터**(거래처 상세의 사업자번호 등) · **그 상황에서만 뜨는 오류·경고**(발주 복제 직후, 실사 전 점검) ·
**확인 창 안의 결과 설명**("되돌릴 수 없습니다") · **인쇄물에 찍히는 글**.
조건부 경고가 길어지면 사실 한 문장만 남기고 다음 행동은 그 자리의 버튼·링크로 준다.
다운로드되는 엑셀 양식 안 설명문은 UI 가 아니므로 이 규칙 밖(맥락 없이 읽히므로 오히려 자세히).

**점검: `npm run check-ui-text`** — 화면 파일에서 위 넷(사유 글·설정 설명 칸·"(선택)"·빈 상태의 지시 문장)을 찾는다.
화면을 고친 커밋 전에 돌리고, 0건이 아니면 글을 지우거나 UI 로 바꾼 뒤 커밋한다(급여 창·파도소리·직원 링크는 점검 밖).

---

## 2. 함정 — 실제로 반복해서 빠진 것들 (2026-07 전수 점검에서 확인)

몰라서 생기는 이탈이다. 새 세션도 똑같이 빠지므로 UI 작업 전에 한 번 훑는다.

1. **문서·주석·기존 코드의 색 값을 믿지 말 것.** `:root` 가 정답. 낡은 값이 코드에 남아 선례처럼 보이는 경우가 있다.
2. **유령 토큰** — §0 원칙 4. `var(--없는토큰, #hex)` 32곳이 이걸로 생겼다.
3. **`.b2b-card` 에 `borderColor`** — `border:none` 이라 아무것도 그려지지 않는다. 8곳이 "강조 테두리가 있는 줄" 알았지만
   화면엔 없었다. 테두리가 필요하면 `.b2b-stat-card` / `.b2b-form-section`.
4. **SVG `<rect rx>`** — 네 모서리가 전부 둥글어진다. 막대 꼭대기만 둥글게는 charts.tsx 의 `barPath()` (이미 프리미티브가 처리).
5. **빈 상태를 `.b2b-loading` 으로 그리기** — 사용자가 "로딩 중인지 결과가 없는 건지" 구분 못 한다. 빈 상태는 `.b2b-empty`.
6. **성공/실패 분기에 문자열 스니핑** — `msg.startsWith("")` 는 항상 true(실제 버그였음). `{ ok, text }` 플래그로.
7. **캔버스(Chart.js)는 CSS 변수를 못 읽는다** — /subscription 은 `CSSV()` 로 런타임 해석. §6 예외.
8. **`document.write` 인쇄 팝업은 별도 문서** — globals.css 미로드, `var()` 불가(fulfill/scan). 리터럴 유지가 맞다.
9. **`app/globals.css`·`app/b2b/b2b.css` 는 전 서비스 공용 파일** — 고치기 전에 다른 세션에 알린다(CLAUDE.md 3-(b)).
10. **표를 `.b2b-table-wrap` 없이 두면 모바일에서 페이지 전체가 옆으로 밀린다** — th 가 nowrap 이라 4열 이상은
    콘텐츠 폭(347px)을 초과한다. 인쇄용 문서 페이지(결산·명세표·요청서)도 화면으로 먼저 보이므로 예외가 아니다
    (2026-07 실제로 7개 표가 이 상태였고, 운임 설정은 삭제 버튼이 화면 밖이라 조작 불가였다).
11. **`100vh` 는 iOS 에서 주소창만큼 어긋난다** — 새 코드는 `100dvh`(+ vh 폴백). 상단바 높이는 52px 하나뿐이다
    — 60px/64px 는 삭제된 옛 헤더의 잔재값이니 보이면 의심할 것.
12. **한 클래스를 `<button>` 과 `<a>` 가 같이 쓰면 `line-height` 를 반드시 명시** — 폼 컨트롤은 부모의 글꼴을
    물려받지 않아, `font-size` 만 맞추고 `line-height` 를 빼면 버튼 쪽만 줄 높이가 달라져 같은 목록인데 행 높이가
    어긋난다. 좌측 메뉴(`.app-sb-tool`)가 실제로 이 상태였다 — 하위메뉴 있는 항목은 `<button>`, 없는 항목은 `<a>`.
13. **상단바 높이 52px 는 두 곳에 적혀 있다** — `globals.css .app-topbar`(sticky, ≤900px) 와 `b2b.css .brf-nav / .brf-sec`(@media ≤900px, 그 아래 붙는 이동 바). 토큰이 없어 리터럴이다 — 한쪽을 바꾸면 `grep -n "52px"` 로 다른 쪽도.

---

## 2026-10-14 어포던스 1차 결정 (대표 확정) — 아래 §1·§3 과 어긋나면 이 절이 우선

근거·배경: `docs/ux-affordance-plan.md`.

**색 — 유채색 3개 + 회색만**
- 주황 `--sm-orange` #F15A30 = **로고·초점 링·캘린더 오늘 배지**에만(2026-11-08 unslop 점검으로 축소). **1차 버튼은 검정 채움 `--sm-black` + 흰 글자**(호버 `--sm-black-hover`), 활성 탭·현재 위치는 연주황 바탕 + 검정 글자(주황 점 없음 — 2026-11-10 삭제). 글자로 쓰는 주황은 `--sm-orange-text` #C8431C(4.9:1)뿐 — 호버 글자·필수 `*`. 링크·강조 숫자·아이콘·행 호버에 주황 금지. 옛 '주황 채움 + 흰 글자'(3.4:1)는 폐지.
- 빨강 `--sm-danger` = 오류·삭제·진짜 이상치(품절·재고 마이너스·실패). 초록 `--sm-success` = 완료·입금·발송완료.
- **노랑(`--sm-warning*`)·파랑(`--sm-info*`)은 폐지** — 토큰 이름은 lib 색 지도·배너 호환용으로 남겼고 값은 회색 세트(`text-mid / bg-subtle / border`)의 별칭이다. 대기·진행 중·일부·부족·정보·베타·AI 는 **회색 배지 + 글자**로만 구분한다. 색 지도를 고칠 때 danger·success 만 유채색이라는 전제로 판단할 것.
- 중립: `--sm-border` #E3E3E3(기본 경계) · `--sm-border-strong` #C9C9C9(입력·select·2차 버튼·칩 테두리) · `--sm-border-light` #EEEEEE(차트 격자·캘린더 칸). 12px 보조 글 색은 `--sm-text-mid`(`--sm-text-light` 는 15px 이상에서만).
- 호버는 `--sm-bg-subtle`, 선택된 행·켜진 칩·키보드로 고른 항목은 `--sm-orange-light` + 검정 글자(= 지금 다루는 것). `.sm-warn` 배너 = 회색 바탕 + 검정 글자 + 왼쪽 3px 검정 막대.

**글자 — Pretendard, 5단·3단·4값·3값**
- 크기 `--sm-fs-xs` 12(보조) · `base` 13(본문) · `lg` 15(카드 제목·강조) · `xl` 17(섹션 제목) · `2xl` 24(페이지 제목). KPI 값만 예외(24, 압축 21). 2026-10-14 대표 지시 두 번: 상위 2단 -2(21→19·28→26) 뒤 다시 전체 -2(12 만 유지) — 리터럴 15px/17px 등과 인라인 fontSize 300곳도 같이 내렸다. 1차 버튼은 14/700. `--sm-fs-sm`·`--sm-fs-md` 는 base 의 별칭 — 새 코드에서 쓰지 않는다.
- 굵기 **400 본문 · 500 라벨·버튼·탭·네비 · 600 제목·KPI·현재 위치. 700 이상 없음**(2026-11-08 unslop 점검 — 위계는 크기·색으로). 인라인 `fontWeight` 도 같은 세 값만.
- 줄 간격 `--sm-lh-body` 1.6 · `ui` 1.5(표·버튼·목록·배지) · `heading` 1.3 · `kpi` 1.2. 자간 `--sm-ls-heading` 0(2026-11-08: 24px 이하에 음수 자간 없음, 이름만 호환) · `--sm-ls-label` 0.02em(12px 분류 라벨), 본문 0. `text-transform: uppercase` 금지(SKU 는 데이터 그대로).
- `body` 는 `word-break: keep-all; overflow-wrap: anywhere`. 숫자는 `.num`·`.b2b-money`·`.b2b-stat-card-value`·`.b2b-status-pill` 에 `tabular-nums` 기본.
- 표: 머리글 12px/600 `--sm-text-mid` · 셀 15/400 · 행 패딩 12(≈44px). 밀집 표(`.inv-table` 등)만 자체 패딩.

**눌리는 것이 눌리게**
- 공용 `:focus-visible` 링(주황 2px, offset 2px)이 button·a·input·select·textarea·[role=button]·.sm-tab·summary 에 붙는다. 입력칸에 `outline:none` 을 쓰지 않는다. 입력칸(input·select·textarea)은 테두리와 겹치지 않게 `outline-offset: -1px` — 주황 한 줄로 보인다(2026-10-18 대표: 두 줄 불편).
- `.b2b-btn-primary` 검정 채움 + 흰 13px/500 · `.b2b-btn-secondary` 흰 + strong 테두리 · `.b2b-btn-danger` 흰 + 빨강 1px 테두리 + 빨강 글자(2차와 같은 틀). 버튼·입력 패딩 10/16·10/12(높이 40), 모서리 8. 화면당 1차 버튼 하나.
- `.sm-link`·`.b2b-link-btn` = 검정 + 밑줄(offset 2px), 호버 `--sm-orange-text`.
- `.b2b-status-select` = strong 테두리 + ▾ 화살표(공용이 `background-image !important` 로 지킴) — 배지(`.b2b-status-pill`)와 모양이 다르다. 인라인 `background` 단축을 써도 화살표는 남는다.
- 행 클릭이 있는 표만 `.b2b-table.is-clickable`(손 커서 + 회색 호버). 전역 `tbody tr { cursor:pointer }` 는 없다 — 빠뜨리면 눌리는데 손 커서가 없다.
- 아이콘 버튼은 `app/components/IconButton`(`label` 필수 = aria-label·title, 32×32). `.b2b-modal-close` 32×32 + `aria-label="닫기"`. 텍스트 버튼 최소 높이 24px.
- 사이드바 현재 위치 = 연주황 바탕 + 주황 700 글자(막대 없음 — 대표 결정, 1차에 넣었던 inset 막대·검정 글자는 되돌림). 접기 «/펼치기 » 버튼이 맨 위, 접힌 상태는 40px 띠에 » 버튼 하나(메뉴·아이콘·스크롤 없음) + 마우스 오버 임시 펼침. 베타 기능은 분류 안에 회색 'BETA' 배지(`beta: true`).
- 사이드바에서 하위 메뉴가 있는 줄은 줄 전체가 펼침 버튼이다(`button.app-sb-tool`, 2026-12-07 대표 결정). 누르면 하위 메뉴만 펼쳐지고 화면은 바뀌지 않는다 — 이동은 하위 메뉴에서만. 화살표는 그 버튼 안의 표시(따로 누르는 버튼이 아님). 2026-08-28 의 '이름 = 대표 화면 이동'을 대체한 결정이라 이름을 누르면 이동하게 되돌리지 않는다. 툴의 `href` 는 첫 하위 메뉴와 같은 주소로 둔다(그래야 사이드바로 못 가는 화면이 생기지 않는다).

**함정 추가**
- 별칭 토큰(`--sm-warning: var(--sm-text-mid)`)은 `scripts/sync-design-tokens.mjs` 가 실제 값으로 풀어 정적 HTML 에 옮긴다. 정적 HTML 에 `var(--sm-*)` 가 보이면 스크립트가 깨진 것.
- `/subscription` Chart.js 의 노랑·파랑 계열은 회색이 됐다 — 두 계열을 같이 그리는 차트는 선 모양·라벨로 갈라야 한다.

## 2026-10-14 어포던스 2차 결정 (대표 확정) — 피드백·홈·메뉴·표

**결과 알림 — `app/components/Feedback.tsx` 하나로(브라우저 alert/confirm 금지)**
- `useToast()`: `success(글)` 4초 · `error(글)` 7초(빨강 테두리) · `info(글)` 4초(누를 수 없는 버튼을 눌렀을 때의 안내 — 같은 글이 떠 있으면 쌓지 않는다) · `undo(글, 되돌리기 콜백)` 5초. 화면 아래 가운데 `.sm-toast-stack`, 최대 3개. 폼 안 오류는 계속 `.b2b-error` 배너, 토스트 오류는 배너 둘 곳이 없는 표 안 버튼 등에만.
- `useConfirm()`: `await confirm({ title: 무엇을, body: 결과, action: 동사형 버튼, danger?: false })` → boolean. 파괴적 행동(삭제·취소·마감·되돌릴 수 없는 적용·외부 발송)에만. 2차 버튼은 '그만두기', Esc·바깥 클릭 = 그만두기, 열릴 때 초점은 그만두기(엔터 연타 방지). 모양은 `.b2b-modal*` + `.sm-confirm`(본문 pre-line).
- 저위험 상태 변경(되돌림이 같은 API 한 번이고 알림·원장·재고 부수효과가 없는 것)은 확인창 없이 바로 반영 + 되돌리기 토스트. 원장(inventory_txns)·입고·마감·취소·돈이 움직이는 것은 되돌리기 금지 — 모달. `recordActivity` 가 Teams 알림을 보내는 상태 변경(발주 입금·계산서 select)도 되돌리기를 붙이지 않았다(알림이 두 번 간다).
- 긴 안내(차감 칸 안내 등)는 토스트가 아니라 목록 위 `.sm-warn` 배너 + [닫기].

**홈·메뉴**
- 홈 '오늘 할 일' 카드와 사이드바 '최근'은 베타 확인 뒤 대표 결정으로 삭제(2026-10-14) — 다시 제안하지 않는다. 홈 = 가이드 검색 + 즐겨찾기(없으면 바로가기) + 전체 메뉴.
- 홈 전체 메뉴 = 분류 구역(위 선 + `lg`/700 제목) 안에 툴 카드(`.home-map-tool`: 흰 바탕 + 경계 + 아이콘 + 이름 600, 아래 하위 메뉴 `base` 회색 세로 목록). 색 없음, 호버는 밑줄.
- 수량 배지 `.app-sb-count` = 회색 바탕 + 검정 12px/600(활성 행 위에선 흰 바탕) — 알림 수에 빨강·주황을 쓰지 않는다.
- 같은 주소는 NAV 한 곳에만(두 곳이면 활성 표시가 둘 켜진다) — '리포트' 분류 신설로 매출·VOC 메뉴에서 리포트 항목을 뺀 이유(채널별 이익은 대표 결정으로 매출 아래). '기타' 분류 없음, 회의 정리는 최상단 공통 그룹.

**표**
- 표 감싸개는 예외 없이 `.b2b-table-wrap`(문서·모달·펼침 행 안 표 포함). 열 6개 이하·행 30개 이하·입력칸 없는 목록/요약 표만 `is-responsive` + `td[data-label]`(버튼 칸은 `.actions`), 그 외는 가로 스크롤.
- 표 머리 고정 = `.b2b-table-wrap.is-sticky-head`(감싸개 overflow 를 풀어 붙임, 데스크톱 top 0, 900px 이하는 함정 10 우선으로 해제) — 1100px 안에 드는 긴 목록(7열 이하)에만. 넓은 표에 붙이면 페이지가 옆으로 밀린다.
- 호버에서만 나타나는 행 액션은 만들지 않는다(2026-10-14 전수 확인 결과 0건 — 유지).
- 표 머리글(열 이름)은 숫자 열(`th.num`)도 좌측 정렬, 값만 우측(2026-10-14 대표).
- 열이 많은 목록은 `.b2b-table.is-compact`(셀 8/10, 날짜 4px, 상태 select 92px) — 발주 목록이 쓴다. `.num` 열은 어디서나 `white-space: nowrap`(금액이 줄바꿈되면 읽을 수 없다).

## 2026-10-14 어포던스 3차 결정 (대표 확정) — 문구·폼·검색

**버튼 라벨 = 동사+목적어** — '확인'·'새로고침'·'엑셀'·'등록'·'수정' 같은 결과를 예측할 수 없는 라벨 금지. 표준: 다시 불러오기 · 엑셀 내려받기 · 양식 내려받기 · OO 등록 · 변경 저장 · OO 삭제 · 상세 보기 · 조건 지우기. 창을 그냥 닫는 2차 버튼은 '닫기', 입력을 중단하는 2차 버튼은 '그만두기'. 데이터 상태로서의 '취소'는 '취소 처리'·'기록 취소'·'이동 취소'. 라벨을 바꾸면 가이드·aria-label·확인 모달 action 도 같이.

**placeholder 는 입력 예시만** — 라벨 옆 보조 글(`<span class="opt">`)과 칸 밑 안내는 쓰지 않는다(2026-12-03). 형식은 입력칸 예시로, 제한은 입력칸 속성(`min`·`max`·`accept`·`maxLength`)으로 푼다. `.b2b-field-hint` 는 데이터와 조건부 결과(주문번호 확인 결과, 영문 제안)에만 쓴다. 검색칸은 '검색'·'품목·SKU 검색' 두 종류뿐, 검색 대상이 더 있으면 aria-label 에. 숫자칸 "0"·형식 예시(010-0000-0000)는 허용.

**폼 오류** — 빈 필수칸은 지시문("발송일을 입력하세요"), 규칙 위반은 서술문("2,000자 이하"). 제출 시 폼 맨 위 `.b2b-error`(여럿이면 `<ul><li>`) + 칸 아래 `.b2b-field-error` + 칸 `aria-invalid="true"`(Combobox 는 `invalid` prop). 폼 없는 한 줄 입력(필터·검색)만 토스트.

**비활성 버튼** — 로딩·진행 중 외에는 되도록 활성으로 두고 누르면 무엇이 비었는지 폼 오류로 보여 준다. 급여 창(`/hr`)은 2026-12-10 대표 지시로 한 걸음 더 갔다: 지금 누를 수 없는 버튼도 눌리고, 누르면 먼저 할 일을 토스트로 알린다(`app/hr/Btn.tsx` 의 `why` → `toast.info`, 모양은 꺼진 버튼 그대로 — "근무대장 확정을 먼저 해 주세요"). 처리 중(`busy`)만 진짜 `disabled` 다. 꺼진 버튼 옆에 사유 글을 쓰지 않는다(`.b2b-btn-why` 는 2026-12-03 삭제). 그 사람이 쓸 수 없는 버튼은 숨기고, 꺼진 이유는 그 자리의 빈 표·오류 띠가 보여 준다. 툴팁(`title`)에 사유·뜻풀이를 숨겨 두지도 않는다 — 글자가 있는 버튼에 `title` 을 달지 않고, 아이콘뿐인 버튼의 이름만 예외(`IconButton` 의 `label`).

**빈 상태는 한 문장** — `.b2b-empty` 안 "(무엇이) 없습니다" 한 문장. "~하세요" 같은 지시 문장을 붙이지 않고, 머리줄에 이미 있는 버튼을 되풀이하지 않는다(2026-12-03). 버튼(`.b2b-empty-action`)을 두는 경우는 둘뿐: 조건으로 걸러서 빈 경우의 [조건 지우기]("조건에 맞는 OO이 없습니다" + [조건 지우기]), 다음 동작이 다른 화면에 있을 때 그 화면을 여는 링크 하나. '아직'·'검색 결과 없음' 금지. 로딩(`.b2b-loading`)과 빈 상태를 섞지 않는다.

**전역 검색(명령 팔레트)** — `app/components/GlobalSearch.tsx`, Ctrl+K / 사이드바 `.sm-search-open`. `.b2b-modal-backdrop.sm-search-backdrop` > `.sm-search`(상단 12vh·640px) + `-input` / `-list` > `-group` > `-group-title`(12px/600 회색) + `-item`(`.is-active` = `--sm-orange-light` + 검정). 세 묶음 이동/가이드/데이터(`/api/search`, 각 5건). 검색은 보조 — 메뉴를 대신하지 않는다(기획 §1-1). 함정: 패널이 overflow hidden 이라 입력칸 초점 링은 `outline-offset: -2px`(outline:none 금지는 그대로). 가이드 매처는 `app/lib/guide-search.ts` 하나를 가이드 화면과 같이 쓴다.

## 2026-10-17 디자인 결정 (frontend-design 기획, 대표 확정 6건) — 면·모션·글

**면은 3단, 그림자는 떠 있는 면에만**
- ⓐ `.b2b-card` 투명 래퍼(선·그림자 없음) ⓑ 경계 카드(`.b2b-stat-card`·`.b2b-form-section`·홈 카드·그 밖의 흰 바탕 면) = 1px `--sm-border` + `--sm-radius`(8), 그림자 없음 ⓒ 떠 있는 면(모달·토스트·검색 패널·드롭다운·알림 팝오버·사이드바 호버 펼침) = `--sm-shadow-float` + `--sm-radius-card`(16). `--sm-shadow-card` 는 사용처 0 — 새 코드에서 쓰지 않는다(정적 HTML 동기 때문에 토큰은 남김). 12 는 버튼·토스트, 50 은 배지 전용. 그라데이션 금지(주간 카드 `.is-current` 도 단색).
- 호버는 바탕 한 단계(`--sm-bg-subtle`)만 — translateY 떠오름·그림자 전환·테두리 진해짐 금지. 선택됨은 `--sm-orange-light` 바탕으로 말한다.
- 모션은 셋뿐: 토스트 등장(`sm-toast-in`, 아래서 8px 0.15s)·펼침 화살표 회전·사이드바 접힘 폭. 카드·행·셀·입력칸에 `transition` 을 쓰지 않는다(버튼·탭의 0.15s 색 전환만 허용). 등장 애니메이션·펄스 금지, `prefers-reduced-motion` 에서 전부 꺼진다(globals.css 끝 블록, 스피너도 멈춤).
- 진행 표시(2026-12-07 대표: "아래 체크박스도 내가 체크해야할 것 처럼 보이기 때문에 부적절해 … 트렌디한 로딩 화면으로 심플간결하게"): 시스템이 차례로 도는 단계를 체크박스(`.b2b-checkbox`) 줄로 그리지 않는다 — 체크박스는 사람이 누르는 것에만 쓴다. 기준은 매출 업로드의 리포트 흐름(`app/sales/sales.css` `.sales-flow-*`·`.sales-done`): 지금 단계 한 줄 + 'n / 전체' + 칸 하나가 단계 하나인 막대 + 지난 시간(분:초), 끝난 일은 초록 원 표시 한 줄. 도는 칸의 흐르는 조각은 위 모션 결정의 예외(스피너와 같은 '살아 있음' 표시)이고 `prefers-reduced-motion` 에서는 멈춘다 — 그때는 지난 시간 숫자가 살아 있다는 표시를 맡는다(값이 바뀌는 것이라 그 설정과 무관).

**글 — 동사 체인·메타 문자열**
- 같은 동작은 흐름 내내 같은 이름: 버튼 '발주 등록' → 확인 창 action '발주 등록' → 토스트 "발주를 등록했습니다" → 가이드 [발주 등록]. 오류는 "OO을(를) 등록하지 못했습니다. <다음 행동>".
- 중점(·)은 뜻이 있을 때만: 품목 표기 '상품명 · 규격 ×수량'과 경로 '분류 › 툴 › 하위'. 라벨 두 개 붙이기('입금자명 · 금액')·날짜와 시각·메타 줄에는 쓰지 않는다. 즐겨찾기는 '메뉴 이름 + 12px 회색 툴 이름'(`navLabelParts`), 한 줄이 필요하면 '메뉴 (툴)'(`navLabelOf`).
- 버튼·링크 글자 끝의 '→'·'←' 금지(외부 링크 '↗' 만). 대문자 라벨은 상태 코드(BETA)·키 이름(Ctrl K)·형식(PDF·CSV)만 — AI 가 만든 글은 '초안'.
- 오류 문구는 다음 행동 한 토막으로 끝난다("…하지 못했습니다. [OO]를 다시 누르세요"). 오류 띠 안에 그 버튼·링크를 넣었으면 글로 되풀이하지 않는다(띠 안 [다시 불러오기]). 빈 상태는 한 문장으로 끝난다 — 지시 문장 금지(2026-12-03, 위 '빈 상태는 한 문장'). 사과·'잠시 후 다시' 금지.
- 숫자 값(`.b2b-stat-card-value`·`.num`)은 줄바꿈 금지 — body 의 `overflow-wrap: anywhere` 가 자릿수 중간을 꺾는다.

## 3. 토큰

### 색 — 시맨틱은 텍스트 / -bg / -border 3종 세트

배너·배지는 이 세트만 조합한다. (danger 만 3종이던 시절, 나머지는 테두리 색이 없어 화면마다 hex 를 지어냈다 — 세트에 구멍을 내지 말 것.)

| 의미 | 텍스트 | -bg | -border | 용도 |
|---|---|---|---|---|
| `--sm-danger` | #C92A2A | #FCE4E4 | #F5C6C6 | 오류·삭제·미입금 + **진짜 이상치**(재고 마이너스·품절). '부족'은 재고가 아직 있어 warning(2026-10-13 결정, `INV_WATCH_COLOR`). 정상 흐름(출고 등)에 쓰지 않는다 |
| `--sm-success` | #22863A | #E6FFED | #C6EDD3 | 완료·성공·입금완료 |
| `--sm-warning` | #B08800 | #FFF4E0 | #F0D9A8 | 대기·주의 |
| `--sm-info` | #1971C2 | #E0F0FF | #B8D6F2 | 정보·진행중·링크강조 |

브랜드: `--sm-orange` #F15A30 · `-hover` #D94E26 · `-light` rgba(241,90,48,.06) · `-border` rgba(241,90,48,.12)

중립: `--sm-black` #1A1A1A(본문) · `--sm-dark` #37352F(짙은 웜그레이) · `--sm-text-mid` #555(보조) ·
`--sm-text-light` #737373(muted — 메타·캡션 전용, 2026-11-08) · `--sm-text-faint` #C7C7C7(값 없음 "·" 플레이스홀더) · `--sm-white` ·
`--sm-bg` #FAFAFA(페이지) · `--sm-bg-warm` #FFF5F0 · `--sm-bg-subtle` #F7F8FA(표 헤더·합계행) ·
`--sm-border` #E3E3E3 · `--sm-border-light` #EEEEEE(차트 격자)

### 간격 (4px 베이스) / 타이포 / 반경 / 폰트

- 간격: `--sm-space-1~6` = 4 / 8 / 12 / 16 / 24 / 32 (`--sm-pad`=24 페이지 여백). 임의 px(5·7·13) 대신 이 단계로.
- 타이포: `--sm-fs-xs~2xl` = 12 / 13(본문, sm·md 는 base 별칭) / 15 / 17 / 24 — 2026-10-14 전체 축소 뒤 값. 위 '1차 결정' 절이 우선
  - 본문 기본 13px(2026-10-14 대표 지시로 전체 2px 축소). 12px 미만 금지는 유지.
  - **보조 정보는 12px** — 발주번호·SKU·날짜 힌트·배지(pill)·차트 축 라벨처럼 곁들이는 글. 12 미만은 어디에도 금지.
  - 예외: 인쇄물(거래명세표 statement, 인쇄 팝업 fulfill/scan, `@media print` 블록)과 파도소리(factory)는 종이 밀도 기준이라 기존 크기 유지.
- 반경: `--sm-radius`=8(컨트롤 전부: 입력·버튼·탭·상태 select) · `-btn`=8(별칭) · `-card`=16 · 배지·태그 6 · `-pill`=50 은 캘린더 날짜 원처럼 진짜 원형에만 / 그림자: `--sm-shadow-float`(떠 있는 면), `--sm-shadow-card` 는 미사용
- 폰트: `--sm-mono` (SKU·코드용 모노스페이스 스택)
- **주요 지표 예외(2026-11-16 대표 — 참고 화면의 분위기로)**: `/board` 와 정기배송 분석의 주요 지표용 보기(`html.board`)에서만 카드 = `--sm-radius-card`(16) + `--sm-border-light` 선 + `--sm-shadow-card` 그림자, 카드 안 여백 20, 바탕은 위쪽만 `--sm-bg-warm` 에서 `--sm-bg-subtle` 로 풀리는 빛. 숫자 줄은 흰 판 하나(`.bd-strip`) 위의 테두리 없는 타일(큰 숫자 + 작은 단위 · 증감 배지 `.bd-delta` · 면을 채운 `Sparkline fill`). 컨트롤 8·배지 6·검정 1차 버튼·연주황 현재 위치·글자 눈금은 그대로다. **다른 화면의 카드(8·그림자 없음)로 번지지 않게 한다** — 위 '면은 3단' 규칙은 나머지 화면에 그대로 적용.

### 유틸 클래스 (globals.css) — 반복 인라인 대체

`.sm-row` `.sm-row-wrap` `.sm-col` `.sm-between` (flex) · `.sm-muted`(--sm-text-mid) `.sm-faint`(--sm-text-light) ·
`.sm-nowrap` `.sm-ellipsis` · `.sm-gap-1~4`

---

## 4. 의미축 색 지도 — 같은 뜻은 항상 같은 색

정의는 lib 한 곳, **배지·표·차트가 전부 그 지도를 조회한다.** 화면에서 새로 선언하지 말 것.
(어기면 같은 "출고"가 배지는 파랑·숫자는 빨강, 같은 "개선완료"가 히어로는 초록·추세는 주황으로 갈린다 — 실제 있었던 일.)

| 축 | 지도 | 위치 |
|---|---|---|
| 재고 유형 (입고=success · 출고=info · 조정=warning) | `INV_TYPE_COLOR` | `app/lib/inventory.ts` |
| 재고 채널 (도매=orange · 소매=info) | `INV_CHANNEL_COLOR` | `app/lib/inventory.ts` |
| 발주 상태·생산·입금·세금계산서·발송 | `STATUS_COLORS` `PRODUCTION_COLORS` `PAYMENT_COLORS` `TAX_INVOICE_COLORS` `SHIPMENT_STATUS_COLORS` | `app/lib/b2b-orders.ts` |
| VOC 상태 (접수=info · 응대개선중=warning · 개선완료=success) | `VOC_STATUS_COLOR` | `app/lib/voc.ts` |
| VOC 귀책 (제조사=success · 물류=warning · 자사=danger · 고객=info · 미분류=text-light) | `VOC_FAULT_COLOR` | `app/lib/voc.ts` |
| 재고 주의 상태 (품절=danger · 부족=warning — 2026-10-13 대표 결정, 종합 리포트·KPI) | `INV_WATCH_COLOR` | `app/lib/inventory.ts` |
| 생산요청 상태 | `PR_STATUS_COLOR` | `app/lib/wholesale-production.ts` |

**categorical 예외** (서열 없는 구분용 — 의도적으로 토큰이 아님): `PIE_COLORS`(charts.tsx) ·
`COLORS`(production-promotions 캘린더 밴드) · `CH_COLOR`(crm 채널). 이 밖에 새 categorical 팔레트를 만들지 말 것.

**증감·이익 색 규칙**: 요약(KPI·배지)에서 좋은 값 = `--sm-success`, 나쁜 값 = `--sm-danger`.
빽빽한 표 안 금액은 중립(`--sm-dark`) — 표 전체가 초록이 되면 오히려 신호가 죽는다. 주황은 브랜드 강조지 시맨틱이 아니다.

**금액 표기**: 반올림·콤마는 `app/lib/format.ts` 의 `won()` 한 곳(접미사 "원"만 화면 로컬).
억/만 축약은 `moneyCompact`(charts.tsx) — 자체 축약 함수를 만들지 말 것.

---

## 5. 탭 스니펫 (`.sm-tab` — 전 도구 공용, globals.css)

상태·기간·뷰 전환 등 모든 토글이 이 하나다. `.sm-tab:disabled` 는 잠김(50% 흐림).

```tsx
<div className="sm-tabbar">
  {(["전체", ...STATUSES]).map((s) => (
    <button key={s} className={`sm-tab ${tab === s ? "is-active" : ""}`} onClick={() => setTab(s)}>
      {s}<span className="sm-tab-count">{counts[s]}</span>
    </button>
  ))}
  <input className="b2b-input sm-tab-search" placeholder="검색" />  {/* 우측 240px, 모바일 전체폭 */}
</div>
```

검색이 없으면 `.sm-tabbar` 대신 `.sm-tabs`.

---

## 6. 차트 — charts.tsx 프리미티브만 (`app/components/charts.tsx`)

| 프리미티브 | 용도 | 주요 prop |
|---|---|---|
| `Donut` | 도넛 + 중앙 총계 | `data` `colors` `size`(기본 132) `center` `centerSub` · `active` `onActive`(넘기면 마우스오버: 올린 조각 굵게·나머지 흐리게·가운데 글이 그 조각의 비중으로) |
| `PieCard` | 도넛 + 값·비율 범례 카드 (Donut 재사용) | `title` `data` `fmt` `colors` `size` |
| `TrendChart` | 단일 세로막대 추세 | `data` `fmtAxis` **`accent`(의미색)** |
| `StackedBar` | 누적 세로막대 (기간 x 카테고리) | `periods` `series` **`colors`(색 지도)** `fmtAxis` `unit` · `interactive`(올린 기간만 또렷하게 + 조각 값·합계 툴팁 카드) `fmtTip` |
| `ComboBarLine` | 누적막대 + 선, 좌우 2축 | `barColors` **`barFmt`**(금액이면 `moneyCompact`) `lineFmt` `lineColor`(기본 `CHART_LINE` 보라) |
| `BarList` | 가로 순위막대 카드 | `title` `caption` `accent` `fmt` `sub` `minPct` `sorted` |
| `LineChart` | 선 그래프(시계열) — 여러 선, 값 없는 구간은 끊김 | `periods` `series: {key, values, color, dashed?}[]`(dashed = 비교 기간 같은 참고 선) `fmtAxis` `fmtTip` `unit` `height` · `smooth`(부드러운 곡선 + 올린 점에 흰 테두리 + 툴팁이 옆에서 따라옴) `area`(첫 실선 아래를 옅게 채움) |
| `Sparkline` | 축·글자 없는 작은 추세선(스코어카드 안) | `values` `color` `height` `fill` · `smooth` · `labels` `fmt`(넘기면 마우스오버: 가까운 날에 점 + 값 툴팁) |
| `ChartTip` | 마우스오버 툴팁 카드(선·막대·콤보·추세선 공용) | `leftPct` `side`(짚은 자리의 옆) `glide` `above` — 차트 안에서만 쓴다 |
| `ChartLegend` | 범례 | `items: [라벨, 색][]` — 인라인 범례 재구현 금지 |
| 헬퍼 | `moneyCompact`(억/만 축약) · `niceCeil`(축 상한) · `smoothPath`(단조 곡선) · `PIE_COLORS` · `CHART_LINE` | |

규칙:
- **곡선·마우스오버의 기준(2026-11-25 대표: "곡선·마우스오버가 조금씩 다르다, 최상향으로")** — 주요 지표(`/board`)가 기준이다:
  선은 `smooth`(단조 곡선 — 값 위아래로 튀지 않는다), 마우스오버는 그 자리의 모든 값을 흰 툴팁 카드(`ChartTip`)로, 카드는 짚은 자리의 옆에(가리지 않게), 올린 것만 또렷하게.
  정기배송 분석 탭(Chart.js)도 같은 값으로 맞췄다(`applyChartDefaults`: monotone · index 마우스오버 · 흰 툴팁). 차트 안의 0.12초 흐려짐·따라옴은 아래 모션 결정의 예외로 둔다(`prefers-reduced-motion` 에서는 꺼진다).
  다른 화면은 예전 모양(직선·가운데 툴팁) 그대로다 — 새 prop 은 켜야 적용된다. 화면을 올릴 때는 이 prop 을 켠다(따로 만들지 않는다).
- **화면에서 자체 차트를 만들지 않는다.** 표현이 부족하면 프리미티브에 prop 을 추가한다.
  (accent·barFmt·sub·minPct 가 없던 시절 화면마다 자작 차트가 생겼고, 그게 그래프 불일치의 뿌리였다.)
- 의미축 데이터는 §4 색 지도를 `accent`/`colors` 로 전달. 지도 없는 분류만 `PIE_COLORS` 순환.
- 좌표계(높이 240·여백·막대폭·모서리 4)는 내부 `GEOM` 상수가 3종 막대에 공유된다 — 개별 화면에서 크기를 흉내내지 말 것.
- X축 라벨은 기간이 많으면 자동으로 솎아진다 — 화면에서 직접 그리지 말 것.

**예외 — `/subscription`** (`public/subscription-dashboard.html`): 코드베이스 유일의 Chart.js(CDN).
캔버스는 CSS 변수를 못 읽으므로 색은 `CSSV()`/`T{}` 로 **파일의 `:root` 에서 런타임 해석**한다 — JS 에 hex 하드코딩 금지.
규격(직선·점 2.4·모서리 4·격자색)은 `applyChartDefaults()` 가 공용 차트에 맞춘다.

---

## 7. 변경 전파 — 시스템을 바꾸면 어디가 따라오나

| 바꾸는 것 | 따라오는 곳 | 방법 |
|---|---|---|
| 색·간격·타이포 토큰 (`globals.css` `:root`) | React 전 화면 | 자동 (`var()` 참조) |
| 〃 | `public/` 정적 HTML 1개 (subscription-dashboard — utm-builder 는 2026-11-06 React 전환으로 삭제) | **`npm run sync-tokens`** — `npm run build` 가 먼저 실행하므로 배포는 항상 동기. dev 중엔 수동 실행 |
| 〃 | /subscription 의 Chart.js 색 | 파일 `:root` 를 런타임에 읽으므로 sync 만 되면 자동 |
| 컴포넌트 모양 (`.b2b-*` / `.sm-*`) | 전 화면 | 자동 (클래스) — 단 두 CSS 는 공용 파일(§2-9) |
| 차트 규격 (`GEOM`·프리미티브) | 통계 화면 전부 | 자동 |
| 의미색 (lib 색 지도) | 그 축을 그리는 배지·표·차트 | 자동 (지도 조회) |
| 따라오지 **않는** 곳 | fulfill/scan 인쇄 팝업(별도 문서) · categorical 팔레트(의도) | 수동 / 불변 |

동기화 스크립트: `scripts/sync-design-tokens.mjs` (`--check` = 검사만, 어긋나면 exit 1).
정적 도구를 새로 만들면 이 스크립트의 `TARGETS` 에 매핑을 등록한다.

---

## 8. 검증

- `npx tsc --noEmit` + `npm run build` — 단 **둘 다 색·클래스 오용은 못 잡는다**(토큰은 그냥 문자열이다).
- `public/` 정적 HTML 을 고쳤으면 인라인 스크립트 문법 검사:
  `node -e "const s=require('fs').readFileSync('public/파일.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1]; new (require('vm').Script)(s); console.log('OK')"`
- 색·레이아웃 변경은 화면으로 확인한다. dev 서버는 로그인 게이트가 있어 세션이 직접 못 보는 경우가 많다 —
  그때는 사용자에게 스크린샷 확인을 요청한다(실제로 막대 모서리 회귀를 사용자 스크린샷이 잡았다).

---

## 9. 레거시 별칭 (신규 사용 금지)

`.container` / `.page-title` / `.page-subtitle` / `.btn-*` 는 AI툴 5화면(홈·correct·cs·cs/manual·meeting)의 구 셸.
`.b2b-*` 와 동일 수치로 정렬돼 있다(2026-07 반응형 포함). **신규 화면은 `.b2b-*`.**

---

## 10. 2026-08-28 확정 결정(대표)

- **숫자·금액 열은 우측 정렬** — `.b2b-table .num` 이 right (구 표준 left 에서 변경). 화면에서 인라인 textAlign 을 새로 얹지 말 것.
- **'취소' 상태 색 = 중립 회색**(bg-subtle/text-mid) — 오류가 아닌 종결 상태. 발주·생산요청 색 지도 통일.
- **표 본문 폰트 기본 `base`(13px)** — 예외(밀도 필요)로 채널별 이익·배송일지·발송 통계 표만 12px 유지.
- **표 날짜는 `format.ts dateShort()`("MM-DD")** — 여러 해가 섞이는 이력 화면만 연도 포함 예외.
- **모달 Esc 닫기는 `use-esc.ts useEscClose(onClose)`** — 컴포넌트형 모달에 1줄. 화면별 자작 금지.
- **진행 문구 말줄임은 "..."(점 3개)** — "저장 중...", "불러오는 중...". "…" 문자 사용 금지.

---

**규칙 요약: 색은 시맨틱 토큰(3종 세트), 간격은 4px 스케일, 컴포넌트는 §1 결정표, 차트는 §6 프리미티브,
같은 뜻은 §4 색 지도. 없으면 지어내지 말고 시스템에 추가하고, 토큰을 바꿨으면 `npm run sync-tokens`.**
