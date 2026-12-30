# 엔빵 계산소 (nbbang-calc)

앱팩(AppFac) 실용 웹앱. 모임에서 **차수별(1차·2차·3차)로 결제한 금액**을 그 자리에 있던 사람 기준으로
나누고, **술 안 마신 사람 할인·사람별 가중치·고정 부담액·100원 단위 절삭**을 반영해
**누가 누구에게 얼마를 보낼지 최소 이체**로 정리하는 모임 정산 도구.

- 라이브(예정): https://nbbang-calc.pages.dev/
- 호스팅: Cloudflare Pages (앱팩 공용 계정 `c65ecfe8b05ecf42274bc883750e1a9c`, 프로젝트 `nbbang-calc`)
- GitHub: https://github.com/qotjdals147/nbbang-calc
- 애드센스: 성민 님 본인 계정 `ca-pub-1889583966867923` (스크립트 + 슬롯 2개 + `ads.txt`)
- 앱팩 포탈: https://appfac.pages.dev/ (이 작업에서는 포탈을 건드리지 않음)

## 파일

| 파일 | 설명 |
|---|---|
| `index.html` | 화면·SEO·OG·JSON-LD(WebApplication/Breadcrumb/FAQ)·광고 슬롯 2개 |
| `styles.css` | 모바일 우선(390px), 고대비 카드형. 외부 웹폰트 없이 시스템 폰트 |
| `app.js` | 정산 엔진 + UI + 영수증 텍스트/Canvas PNG. 엔진은 `window.Nbbang`으로 노출 |
| `guide/` | 모임 정산 가이드 (사용 순서, 상황별 예시 7가지, 금액 단위·잔액 처리, 이체 방식, 총무 체크리스트) |
| `faq/` | 자주 묻는 질문 14문항 (FAQPage JSON-LD) |
| `about/` | 서비스 소개·계산 원리·개인정보 처리(브라우저 로컬) 안내 |
| `privacy/`, `terms/` | 개인정보처리방침·이용약관 (운영자 표기: 앱팩 사업자 정보) |
| `ads.txt`, `robots.txt`, `sitemap.xml`, `og.png` | 애드센스·SEO 세트 |
| `tools/calc_test.py` | 정산 엔진 테스트(Playwright로 브라우저 안에서 실행) + 퍼징 300회 |
| `tools/render_check.py` | 390×844 렌더·상호작용·영수증 PNG·복사·새로고침 유지 검증 |
| `tools/make_og.py` | `og.png` 생성 |
| `tools/insert_beacon.py` | Cloudflare Web Analytics 비콘 삽입(토큰 발급 후) |

## 정산 스펙

1. **차수별 참석자**: 차수마다 참석자를 따로 체크한다. 늦참자는 앞 차수에서 빠지고, 먼저 간 사람은 뒤 차수에서 빠진다.
   결제자가 그 차수 참석자에 없어도 된다(먼저 가서 계산만 하고 온 경우) — 낸 돈은 인정되고 부담은 0이다.
2. **사람별 조정**: 참석자마다 `자동(가중치 1)` / `가중치(0.5·1·2…)` / `고정액(원)` 중 하나.
   고정액을 먼저 빼고 남은 금액을 가중치 비율로 나눈다.
3. **술 안 마신 사람 할인**: 사람 목록의 `술 X` 표시가 대상. 차수마다 켜고 끈다.
   - 비율(%): 비음주자 가중치를 `1 − 비율`로 낮춘다. 예) 84,000원·3명·20% → 마신 사람 30,000원, 비음주자 24,000원
   - 고정 금액: 비음주자 몫에서 그 금액을 빼고, 뺀 금액을 마신 사람들이 자기 몫 비율로 나눠 낸다.
   - 마시는 사람이 없으면 할인을 적용하지 않고 균등 분할한다.
4. **금액 단위**: 1원 / 10원 / 100원, 끝자리 처리는 버림·반올림. 차수마다 1/n 금액을 단위에 맞추고,
   남거나 모자란 잔돈은 **그 차수의 결제자 몫**에 넣는다. 그래서 차수 부담 합계는 항상 실제 결제 금액과 같다.
5. **이체 방식**
   - `최소 이체`(기본): 사람별 순액(낸 돈 − 부담)만 남기고 큰 금액끼리 상계 → 이체 건수 최소
   - `결제자에게 그대로`: 차수마다 참석자가 그 차수 결제자에게 보내고, 같은 (보내는 사람 → 받는 사람)은 합산
6. **검증된 불변식**(퍼징 300회): 모든 차수에서 `Σ부담 = 결제 금액`, `Σ순액 = 0`, 음수·소수 없음,
   최소 이체 모드에서 `Σ이체 = 받을 돈 합계` 이고 이체 건수 ≤ 인원 − 1.

## 검증

```bash
python3 apps/nbbang-calc/tools/calc_test.py                # 엔진 테스트 (ALL PASS 기준)
LD_LIBRARY_PATH=/workspace/lib/usr/lib/x86_64-linux-gnu \
  python3 apps/nbbang-calc/tools/render_check.py           # 390px 렌더·상호작용·영수증 PNG
```

- `calc_test.py`: 기본 예시(204,000원·이체 3건)·1원/100원 단위·잔돈 결제자·술 비율/고정액 할인·전원 비음주·
  가중치·고정액·결제자 미참석·결제자별 모드·참석자 없음 경고 + 퍼징 300회 → **ALL PASS (21/21)**
- `render_check.py`: 390×844에서 2차 금액 변경·참석자 추가·할인 방식 전환·개별 가중치·계좌 복사·정산 텍스트 복사·
  영수증 PNG 저장·localStorage 유지(새로고침)·초기화·가로 오버플로 0·JS 오류 0
- 스크린샷: `downloads/nbbang-calc-mobile-2026-12-15.png`(전체), `-top`, `-rounds`, `-result`,
  `downloads/nbbang-calc-receipt-2026-12-15.png`(영수증 이미지), `downloads/nbbang-calc-desktop-2026-12-15.png`

## 배포

zip에는 `index.html`, `styles.css`, `app.js`, `ads.txt`, `robots.txt`, `sitemap.xml`, `og.png`,
`guide/index.html`, `faq/index.html`, `about/index.html`, `privacy/index.html`, `terms/index.html`만 넣는다(`tools/`·README 제외).

```bash
cd apps/nbbang-calc
zip -r ../../downloads/nbbang-calc-2026-12-30.zip index.html styles.css app.js ads.txt robots.txt \
  sitemap.xml og.png google40c25099bad94a85.html guide/index.html faq/index.html about/index.html privacy/index.html terms/index.html
```

- 최초: Cloudflare 대시보드 → Workers & Pages → `pages/new/upload`(레거시 Pages 흐름) → zip 업로드 → Deploy site
- 갱신: 프로젝트 → **Create deployment** → zip 업로드 → Save and deploy
- Web Analytics: 사이트 등록(JS Snippet) → 토큰을 `tools/insert_beacon.py <토큰>`으로 `index.html`에 넣고 다시 zip 업로드
- 애드센스: `comsensei147@gmail.com` / `pub-1889583966867923`에 사이트 추가 → 코드 스니펫으로 소유권 확인 → 검토 요청
  (이번 4종은 일괄 처리)

## 원칙

- **무료·로그인 없음·서버 전송 없음.** 입력값은 브라우저 localStorage에만 저장한다.
- `localStorage` 키: `ap_nbbang_state_v1`(모임·사람·차수·옵션), `ap_nbbang_account_v1`(은행·계좌·예금주)
- 예시 인물은 `민수·지혜·준호·서연`만 쓴다. 실명(성민·현우 등)을 화면·소스·메타에 넣지 않는다.
- 운영자 표기는 앱팩 사업자 정보만 쓰고, 개인 식별 정보(실명·개인 메일·휴대폰·주소)를 넣지 않는다.
- 390px에서 입력·결과가 한눈에 들어오게: 고대비 카드, 큰 숫자, 결제자·참석자를 화면에서 구분.
