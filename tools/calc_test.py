"""엔빵 계산소 정산 엔진 테스트 — 브라우저(Playwright) 안에서 실제 app.js를 돌려 검증한다."""
import functools, http.server, os, socketserver, threading, json, random
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath('apps/nbbang-calc')
os.chdir(ROOT)

Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Quiet(socketserver.TCPServer):
    allow_reuse_address = True
httpd = Quiet(('127.0.0.1', 0), Handler)
PORT = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

CASES = []
def case(name, fn):
    CASES.append((name, fn))

def st(members, rounds, opts=None):
    return {
        'title': 't',
        'members': [{'id': m[0], 'name': m[1], 'noAlcohol': (len(m) > 2 and m[2])} for m in members],
        'rounds': rounds,
        'opts': opts or {'unit': 1, 'rounding': 'floor', 'transfer': 'min'},
    }

def rnd(rid, label, amount, payer, parts, **kw):
    d = {
        'id': rid, 'label': label, 'amount': amount, 'payerId': payer,
        'part': {p: True for p in parts},
        'alcoholOn': kw.get('alcoholOn', False),
        'alcoholMode': kw.get('alcoholMode', 'rate'),
        'alcoholValue': kw.get('alcoholValue', 0),
        'adj': kw.get('adj', {}),
    }
    return d

results = []
def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (('  → ' + detail) if detail else ''))

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={'width': 390, 'height': 844})
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto('http://127.0.0.1:%d/index.html' % PORT, wait_until='load')
    page.wait_for_timeout(400)

    def compute(s):
        return page.evaluate('s => window.Nbbang.compute(s)', s)

    # 1. 기본 예시
    d = compute(st(
        [('m1', '민수'), ('m2', '지혜'), ('m3', '준호', True), ('m4', '서연')],
        [rnd('r1', '1차', 120000, 'm1', ['m1', 'm2', 'm3', 'm4']),
         rnd('r2', '2차', 84000, 'm2', ['m1', 'm2', 'm3'], alcoholOn=True, alcoholMode='rate', alcoholValue=20)],
        {'unit': 100, 'rounding': 'floor', 'transfer': 'min'}))
    owed = {r['name']: r['owed'] for r in d['rows']}
    check('기본 총액 204,000', d['total'] == 204000, str(d['total']))
    check('기본 부담 민수 60,000', owed['민수'] == 60000, str(owed['민수']))
    check('기본 부담 준호 54,000(술 20% 할인)', owed['준호'] == 54000, str(owed['준호']))
    check('기본 부담 서연 30,000(2차 제외)', owed['서연'] == 30000, str(owed['서연']))
    tr = [(t['fromName'], t['toName'], t['amount']) for t in d['transfers']]
    check('기본 최소 이체 3건', len(tr) == 3, json.dumps(tr, ensure_ascii=False))
    check('기본 최소 이체 내용', tr == [('준호', '민수', 54000), ('서연', '민수', 6000), ('서연', '지혜', 24000)],
          json.dumps(tr, ensure_ascii=False))

    def evaluate_fn(name, src, expect):
        got = page.evaluate(src)
        check(name, got == expect, 'got=' + json.dumps(got, ensure_ascii=False) + ' want=' + json.dumps(expect, ensure_ascii=False))

    # 2. 100,000원 / 3명 / 1원 단위 → 33,333 · 33,333 · 33,334(결제자)
    evaluate_fn('1원 단위 3인 분할', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}],
          rounds:[{id:'r',label:'1차',amount:100000,payerId:'a',part:{a:1,b:1,c:1},adj:{}}],
          opts:{unit:1,rounding:'floor',transfer:'min'}};
        const r = window.Nbbang.compute(s); const o = {}; r.rows.forEach(x => o[x.name] = x.owed);
        return [o.A, o.B, o.C, r.rows.reduce((s,x)=>s+x.owed,0)];
      }""", [33334, 33333, 33333, 100000])

    # 3. 100원 단위 버림 → 33,300 × 3, 잔돈 100은 결제자
    evaluate_fn('100원 버림 잔돈 결제자', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}],
          rounds:[{id:'r',label:'1차',amount:100000,payerId:'a',part:{a:1,b:1,c:1},adj:{}}],
          opts:{unit:100,rounding:'floor',transfer:'min'}};
        const r = window.Nbbang.compute(s); const o = {}; r.rows.forEach(x => o[x.name] = x.owed);
        return [o.A, o.B, o.C, r.rounds[0].remainder];
      }""", [33400, 33300, 33300, 100])

    # 4. 반올림 100원 → 33,300·33,300·33,300 + 100 결제자
    evaluate_fn('100원 반올림', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}],
          rounds:[{id:'r',label:'1차',amount:99900,payerId:'a',part:{a:1,b:1,c:1},adj:{}}],
          opts:{unit:100,rounding:'round',transfer:'min'}};
        const r = window.Nbbang.compute(s); const o = {}; r.rows.forEach(x => o[x.name] = x.owed);
        return [o.A, o.B, o.C];
      }""", [33300, 33300, 33300])

    # 5. 술 고정액 할인 15,000원 (3명, 준호 비음주)
    evaluate_fn('술 고정액 할인', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C',noAlcohol:true}],
          rounds:[{id:'r',label:'2차',amount:90000,payerId:'a',part:{a:1,b:1,c:1},alcoholOn:true,alcoholMode:'fixed',alcoholValue:15000,adj:{}}],
          opts:{unit:1,rounding:'floor',transfer:'min'}};
        const r = window.Nbbang.compute(s); const o = {}; r.rows.forEach(x => o[x.name] = x.owed);
        return [o.A, o.B, o.C];
      }""", [37500, 37500, 15000])

    # 6. 전원 비음주 → 할인 미적용(공평 분할)
    evaluate_fn('전원 비음주 할인 미적용', """() => {
        const s = {title:'t',members:[{id:'a',name:'A',noAlcohol:true},{id:'b',name:'B',noAlcohol:true}],
          rounds:[{id:'r',label:'2차',amount:60000,payerId:'a',part:{a:1,b:1},alcoholOn:true,alcoholMode:'fixed',alcoholValue:10000,adj:{}}],
          opts:{unit:1,rounding:'floor',transfer:'min'}};
        const r = window.Nbbang.compute(s); const o = {}; r.rows.forEach(x => o[x.name] = x.owed);
        return [o.A, o.B, r.rounds[0].note];
      }""", [30000, 30000, '마시는 사람이 없어 술값 할인을 적용하지 않았습니다.'])

    # 7. 가중치 1:1:2
    evaluate_fn('가중치 1:1:2', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}],
          rounds:[{id:'r',label:'1차',amount:100000,payerId:'a',part:{a:1,b:1,c:1},
            adj:{c:{mode:'weight',value:2}}}],
          opts:{unit:1,rounding:'floor',transfer:'min'}};
        const r = window.Nbbang.compute(s); const o = {}; r.rows.forEach(x => o[x.name] = x.owed);
        return [o.A, o.B, o.C];
      }""", [25000, 25000, 50000])

    # 8. 고정 부담액 40,000
    evaluate_fn('고정 부담액', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}],
          rounds:[{id:'r',label:'1차',amount:100000,payerId:'a',part:{a:1,b:1,c:1},
            adj:{c:{mode:'fixed',value:40000}}}],
          opts:{unit:1,rounding:'floor',transfer:'min'}};
        const r = window.Nbbang.compute(s); const o = {}; r.rows.forEach(x => o[x.name] = x.owed);
        return [o.A, o.B, o.C];
      }""", [30000, 30000, 40000])

    # 9. 결제자가 참석자에 없는 경우(먼저 간 총무)
    evaluate_fn('결제자 미참석', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}],
          rounds:[{id:'r',label:'1차',amount:50000,payerId:'a',part:{b:1,c:1},adj:{}}],
          opts:{unit:1,rounding:'floor',transfer:'min'}};
        const r = window.Nbbang.compute(s); const o = {}; r.rows.forEach(x => o[x.owed>0||x.paid>0?x.name:'_'] = x.owed);
        return [o._ || 0, r.transfers.map(t => [t.fromName, t.toName, t.amount])];
      }""", [0, [['B', 'A', 25000], ['C', 'A', 25000]]])

    # 10. 결제자에게 그대로 모드
    evaluate_fn('결제자에게 그대로 모드', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}],
          rounds:[{id:'r1',label:'1차',amount:30000,payerId:'a',part:{a:1,b:1,c:1},adj:{}},
                  {id:'r2',label:'2차',amount:30000,payerId:'b',part:{a:1,b:1,c:1},adj:{}}],
          opts:{unit:1,rounding:'floor',transfer:'direct'}};
        const r = window.Nbbang.compute(s);
        return r.transfers.map(t => [t.fromName, t.toName, t.amount]);
      }""", [['B', 'A', 10000], ['C', 'A', 10000], ['A', 'B', 10000], ['C', 'B', 10000]])

    # 11. 금액 0 / 참석자 없음 경고
    evaluate_fn('참석자 없음 경고', """() => {
        const s = {title:'t',members:[{id:'a',name:'A'},{id:'b',name:'B'}],
          rounds:[{id:'r',label:'1차',amount:50000,payerId:'a',part:{},adj:{}}],
          opts:{unit:100,rounding:'floor',transfer:'min'}};
        const r = window.Nbbang.compute(s);
        return [r.total, r.warnings.length > 0, r.transfers.length];
      }""", [50000, True, 0])

    # 12. 퍼징: 모든 차수에서 부담 합계 = 결제 금액, 순액 합계 0, 음수 없음
    fuzz = page.evaluate("""() => {
        function rndInt(a, b) { return Math.floor(Math.random() * (b - a + 1)) + a; }
        let bad = [];
        for (let n = 0; n < 300; n++) {
          const nm = rndInt(2, 8);
          const members = [];
          for (let i = 0; i < nm; i++) members.push({ id: 'm' + i, name: 'P' + i, noAlcohol: Math.random() < 0.4 });
          const nr = rndInt(1, 4);
          const rounds = [];
          for (let i = 0; i < nr; i++) {
            const part = {};
            let any = false;
            members.forEach(m => { if (Math.random() < 0.75) { part[m.id] = true; any = true; } });
            if (!any) part[members[0].id] = true;
            const adj = {};
            members.forEach(m => {
              if (!part[m.id]) return;
              const r = Math.random();
              if (r < 0.12) adj[m.id] = { mode: 'weight', value: [0.5, 1, 1.5, 2, 3][rndInt(0, 4)] };
              else if (r < 0.22) adj[m.id] = { mode: 'fixed', value: rndInt(0, 50000) };
            });
            rounds.push({
              id: 'r' + i, label: (i + 1) + '차', amount: rndInt(0, 400000),
              payerId: members[rndInt(0, nm - 1)].id, part,
              alcoholOn: Math.random() < 0.5,
              alcoholMode: Math.random() < 0.5 ? 'rate' : 'fixed',
              alcoholValue: Math.random() < 0.5 ? rndInt(5, 40) : rndInt(0, 20000),
              adj
            });
          }
          const opts = {
            unit: [1, 10, 100][rndInt(0, 2)],
            rounding: Math.random() < 0.5 ? 'floor' : 'round',
            transfer: Math.random() < 0.5 ? 'min' : 'direct'
          };
          const r = window.Nbbang.compute({ title: 'x', members, rounds, opts });
          const shareSum = r.rounds.reduce((s, x) => {
            let t = 0; Object.keys(x.shares).forEach(k => t += x.shares[k]); return s + t;
          }, 0);
          const amountSum = r.rounds.reduce((s, x) => s + x.amount, 0);
          const netSum = r.rows.reduce((s, x) => s + x.net, 0);
          let neg = false; r.rows.forEach(x => { if (x.owed < 0 || x.net !== Math.round(x.net)) neg = true; });
          if (shareSum !== amountSum) bad.push({ k: 'shareSum', n, shareSum, amountSum });
          if (netSum !== 0) bad.push({ k: 'netSum', n, netSum });
          if (neg) bad.push({ k: 'neg', n });
          if (opts.transfer === 'min') {
            const trSum = r.transfers.reduce((s, x) => s + x.amount, 0);
            const owePos = r.rows.reduce((s, x) => s + Math.max(0, x.net), 0);
            if (trSum !== owePos) bad.push({ k: 'trSum', n, trSum, owePos });
            if (r.transfers.length > Math.max(0, nm - 1)) bad.push({ k: 'tooManyTransfers', n, c: r.transfers.length, nm });
          } else {
            let badTr = false;
            r.transfers.forEach(t => { if (!(t.amount > 0) || t.from === t.to) badTr = true; });
            if (badTr) bad.push({ k: 'badDirectTransfer', n });
          }
        }
        return bad.slice(0, 5);
      }""")
    check('퍼징 300회 불변식(부담합=결제액, 순액합=0, 음수/소수 없음, 이체합=받을돈합)', len(fuzz) == 0,
          json.dumps(fuzz, ensure_ascii=False)[:400])

    # 13. UI 반영: 기본 화면 숫자
    total_ui = page.inner_text('#outTotal')
    sticky = page.inner_text('#stickyTotal')
    check('화면 총액 204,000원', total_ui.replace(' ', '') == '204,000원', total_ui)
    check('하단바 총액 일치', sticky == total_ui, sticky + ' / ' + total_ui)
    check('이체 3건 표시', page.inner_text('#transferCount') == '3건', page.inner_text('#transferCount'))

    check('JS 오류 없음', len(errs) == 0, json.dumps(errs[:3], ensure_ascii=False))
    b.close()

httpd.shutdown()
fails = [r for r in results if not r[1]]
print('\n' + ('ALL PASS' if not fails else 'FAILED %d/%d' % (len(fails), len(results))))
raise SystemExit(0 if not fails else 1)
