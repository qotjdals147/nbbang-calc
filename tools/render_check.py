"""엔빵 계산소 390×844 모바일 렌더·상호작용 검증 (Playwright)."""
import functools, http.server, os, socketserver, threading, json
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath('apps/nbbang-calc')
os.chdir(ROOT)
OUT = '/workspace/downloads'
os.makedirs(OUT, exist_ok=True)

Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Quiet(socketserver.TCPServer):
    allow_reuse_address = True
httpd = Quiet(('127.0.0.1', 0), Handler)
PORT = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

errors = []
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Mobile Safari/537.36')
    ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.on('console', lambda m: errors.append('console.' + m.type + ': ' + m.text) if m.type == 'error' else None)
    page.on('dialog', lambda d: d.accept())
    page.goto('http://127.0.0.1:%d/' % PORT, wait_until='load')
    page.wait_for_timeout(700)

    print('title:', page.title())
    print('bootError hidden:', page.eval_on_selector('#bootError', 'e => e.hidden'))
    print('total:', page.inner_text('#outTotal'), '| avg:', page.inner_text('#outAvg'), '|', page.inner_text('#outCount'))
    print('sticky:', page.inner_text('#stickyTotal'), '/', page.inner_text('#stickyHint'))
    print('people:', page.inner_text('#personBody').replace('\n', ' | '))
    print('transfers:', page.inner_text('#xferList').replace('\n', ' | '))
    print('round1 sum:', page.inner_text('[data-sum]'))
    print('scrollWidth/innerWidth:', page.evaluate('document.documentElement.scrollWidth'), page.evaluate('window.innerWidth'))

    # ── 2차 금액 변경: 84,000 → 90,000
    amt = page.query_selector_all('input[data-act="amount"]')[1]
    amt.fill('90000')
    page.wait_for_timeout(300)
    print('\n[2차 90,000] total', page.inner_text('#outTotal'), '| 준호', page.inner_text('#personBody'))

    # ── 서연을 2차 참석자로 추가 (늦참 아님 케이스)
    chip = page.query_selector_all('.round')[1].query_selector('.p-chip:has-text("서연")')
    chip.click()
    page.wait_for_timeout(300)
    print('[서연 2차 참석] total', page.inner_text('#outTotal'), '| 이체', page.inner_text('#transferCount'))

    # ── 술 할인을 고정액으로 바꾸기
    page.query_selector_all('.round')[1].query_selector('summary').click()
    page.wait_for_timeout(250)
    page.query_selector_all('.round')[1].query_selector('button[data-mode="fixed"]').click()
    page.wait_for_timeout(300)
    print('[술 할인 고정액]', page.inner_text('[data-sum="r2"]'))
    val = page.query_selector_all('.round')[1].query_selector('input[data-act="alcval"]')
    val.fill('12000')
    page.wait_for_timeout(300)
    print('[고정 12,000원]', page.inner_text('[data-sum="r2"]'), '| total', page.inner_text('#outTotal'))

    # ── 개별 조정: 서연 가중치 2배
    adj_btn = page.query_selector_all('.round')[1].query_selector('.adj[data-mid="m4"] button[data-mode="weight"]')
    if adj_btn:
        adj_btn.click()
        page.wait_for_timeout(250)
        adj_val = page.query_selector_all('.round')[1].query_selector('input[data-act="adjval"][data-mid="m4"]')
        adj_val.fill('2')
        page.wait_for_timeout(300)
        print('[서연 가중치 2]', page.inner_text('[data-sum="r2"]').replace('\n', ' '))

    # ── 100원 버림 유지 확인, 계좌 입력
    page.fill('#accBank', '카카오뱅크')
    page.fill('#accHolder', '민수')
    page.fill('#accNumber', '3333-01-1234567')
    page.wait_for_timeout(200)

    # ── 계좌번호 복사
    page.click('#copyAcc')
    page.wait_for_timeout(400)
    try:
        clip = page.evaluate('navigator.clipboard.readText()')
    except Exception as e:
        clip = 'ERR ' + str(e)
    print('계좌 복사 →', clip, '| toast:', page.inner_text('#toast'))

    # ── 정산 텍스트 복사
    page.click('#copyBtn')
    page.wait_for_timeout(500)
    try:
        text = page.evaluate('navigator.clipboard.readText()')
    except Exception as e:
        text = 'ERR ' + str(e)
    print('\n[정산 텍스트 복사]\n' + text)

    # ── 영수증 이미지 저장
    with page.expect_download(timeout=20000) as dl:
        page.click('#shareBtn')
    d = dl.value
    receipt = os.path.join(OUT, 'nbbang-calc-receipt-2026-12-15.png')
    d.save_as(receipt)
    print('\nreceipt:', receipt, os.path.getsize(receipt), 'bytes, suggested name:', d.suggested_filename)

    # ── localStorage 저장 확인
    print('storage keys:', page.evaluate('Object.keys(localStorage)'))
    saved = page.evaluate('localStorage.getItem("ap_nbbang_state_v1")')
    print('state saved bytes:', len(saved or ''))
    print('account saved:', page.evaluate('localStorage.getItem("ap_nbbang_account_v1")'))

    # ── 새로고침 후 유지
    page.reload(wait_until='load')
    page.wait_for_timeout(600)
    print('\n[reload] total', page.inner_text('#outTotal'), '| bank', page.input_value('#accBank'), '| me', page.input_value('#meetName'))

    # ── 레이아웃 감사: 잘린 글자·가로 넘침
    audit = page.evaluate("""() => {
      const out = { clipped: [], overflowX: [] };
      const W = document.documentElement.clientWidth;
      document.querySelectorAll('main *').forEach(el => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        if (r.right > W + 1 || r.left < -1) out.overflowX.push(el.tagName + '.' + el.className + ' ' + Math.round(r.left) + '~' + Math.round(r.right));
        if (el.children.length === 0 && el.textContent.trim()) {
          if (el.scrollWidth > el.clientWidth + 1 && cs.overflow !== 'visible') {
            out.clipped.push(el.tagName + '.' + el.className + ' :: ' + el.textContent.trim().slice(0, 24));
          }
        }
      });
      return out;
    }""")
    print('\nclipped:', json.dumps(audit['clipped'][:8], ensure_ascii=False))
    print('overflowX:', json.dumps(audit['overflowX'][:8], ensure_ascii=False))

    # ── 스크린샷
    page.evaluate('window.scrollTo(0,0)')
    page.wait_for_timeout(250)
    page.screenshot(path=os.path.join(OUT, 'nbbang-calc-mobile-2026-12-15.png'), full_page=True)
    print('full page height:', page.evaluate('document.documentElement.scrollHeight'))
    page.screenshot(path=os.path.join(OUT, 'nbbang-calc-mobile-2026-12-15-top.png'))
    # 결과 구간만
    page.query_selector('#result').scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'nbbang-calc-mobile-2026-12-15-result.png'))
    # 차수 구간
    page.query_selector('#sec-rounds').scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'nbbang-calc-mobile-2026-12-15-rounds.png'))

    # ── 초기화
    page.click('#resetBtn')
    page.wait_for_timeout(400)
    print('\n[reset] total', page.inner_text('#outTotal'), '| me', page.input_value('#meetName'), '| bank', page.input_value('#accBank'))

    # ── 데스크톱
    p2 = b.new_page(viewport={'width': 1280, 'height': 900})
    p2.goto('http://127.0.0.1:%d/' % PORT, wait_until='load')
    p2.wait_for_timeout(500)
    p2.screenshot(path=os.path.join(OUT, 'nbbang-calc-desktop-2026-12-15.png'), full_page=True)
    print('desktop scrollWidth', p2.evaluate('document.documentElement.scrollWidth'))

    # ── 정적 파일 200
    for path in ('/ads.txt', '/robots.txt', '/sitemap.xml', '/privacy/', '/terms/', '/og.png'):
        r = p2.request.get('http://127.0.0.1:%d' % PORT + path)
        print('static', path, r.status, r.headers.get('content-type', '')[:30])

    ctx.close(); b.close()

httpd.shutdown()
print('\nconsole/page errors:', json.dumps(errors[:8], ensure_ascii=False) if errors else 'none')
