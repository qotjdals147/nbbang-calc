(function () {
  'use strict';

  /* ───────── 저장 키 ───────── */
  var STORE_KEY = 'ap_nbbang_state_v1';
  var ACCOUNT_KEY = 'ap_nbbang_account_v1';
  var MAX_MEMBERS = 12;
  var MAX_ROUNDS = 6;

  /* ───────── 도우미 ───────── */
  function el(id) { return document.getElementById(id); }
  function digits(v) { return String(v == null ? '' : v).replace(/[^\d]/g, ''); }
  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[^\d.]/g, '')); return isFinite(n) ? n : 0; }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function comma(n) { return Math.round(n).toLocaleString('ko-KR'); }
  function won(n) { return comma(n) + '원'; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid(p) { return p + Math.random().toString(36).slice(2, 7) + Date.now().toString(36).slice(-3); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayDot() { return today().replace(/-/g, '.'); }

  /* ───────── 기본값 ───────── */
  function defaultState() {
    return {
      title: '12월 정기 모임',
      members: [
        { id: 'm1', name: '민수', noAlcohol: false },
        { id: 'm2', name: '지혜', noAlcohol: false },
        { id: 'm3', name: '준호', noAlcohol: true },
        { id: 'm4', name: '서연', noAlcohol: false }
      ],
      rounds: [
        {
          id: 'r1', label: '1차', amount: 120000, payerId: 'm1',
          part: { m1: true, m2: true, m3: true, m4: true },
          alcoholOn: false, alcoholMode: 'rate', alcoholValue: 20, adj: {}
        },
        {
          id: 'r2', label: '2차', amount: 84000, payerId: 'm2',
          part: { m1: true, m2: true, m3: true },
          alcoholOn: true, alcoholMode: 'rate', alcoholValue: 20, adj: {}
        }
      ],
      opts: { unit: 100, rounding: 'floor', transfer: 'min' }
    };
  }

  var state = defaultState();

  /* ═══════════════════════════════════════
     정산 엔진
     ═══════════════════════════════════════ */

  // 한 차수의 1인 부담액 계산
  function computeRound(round, members, opts) {
    opts = opts || {};
    var unit = opts.unit || 1;
    var amount = Math.max(0, Math.round(+round.amount || 0));
    var out = {
      id: round.id, label: round.label || '차수', amount: amount,
      payerId: round.payerId, payerName: '',
      participants: [], shares: {}, remainder: 0, warnings: [], note: ''
    };
    var byId = {};
    members.forEach(function (m) { byId[m.id] = m; });
    out.payerName = byId[round.payerId] ? byId[round.payerId].name : '';

    var parts = members.filter(function (m) { return !!(round.part && round.part[m.id]); });
    out.participants = parts.map(function (m) { return m.id; });
    if (amount <= 0) return out;
    if (!parts.length) { out.warnings.push('참석자를 한 명 이상 체크해 주세요.'); return out; }

    var shares = {}, fixed = {}, weight = {};
    parts.forEach(function (m) { shares[m.id] = 0; });

    // 1) 고정 부담액 / 가중치
    parts.forEach(function (m) {
      var a = (round.adj && round.adj[m.id]) || null;
      var mode = a && a.mode ? a.mode : 'auto';
      if (mode === 'fixed') {
        fixed[m.id] = clamp(Math.round(+a.value || 0), 0, amount);
      } else {
        var w = mode === 'weight' ? (+a.value || 0) : 1;
        weight[m.id] = w > 0 ? w : 0;
      }
    });
    var fixedSum = 0;
    Object.keys(fixed).forEach(function (k) { fixedSum += fixed[k]; });
    if (fixedSum > amount) {
      var sc = amount / fixedSum;
      fixedSum = 0;
      Object.keys(fixed).forEach(function (k) { fixed[k] = Math.floor(fixed[k] * sc); fixedSum += fixed[k]; });
    }
    var pool = parts.filter(function (m) { return !(m.id in fixed); });
    var rest = amount - fixedSum;

    // 2) 술 안 마신 사람 할인
    var alcOn = !!round.alcoholOn;
    var alcMode = round.alcoholMode === 'fixed' ? 'fixed' : 'rate';
    var alcVal = Math.max(0, +round.alcoholValue || 0);
    var poolW = {}, wSum = 0;

    pool.forEach(function (m) {
      var w = weight[m.id];
      if (alcOn && alcMode === 'rate' && m.noAlcohol) w = w * (1 - Math.min(100, alcVal) / 100);
      poolW[m.id] = w;
      wSum += w;
    });
    if (pool.length && wSum <= 0) {
      pool.forEach(function (m) { poolW[m.id] = 1; });
      wSum = pool.length;
    }
    pool.forEach(function (m) { shares[m.id] = wSum > 0 ? rest * poolW[m.id] / wSum : 0; });

    if (alcOn && alcMode === 'fixed' && alcVal > 0 && pool.length) {
      var disc = 0, discounts = {};
      pool.forEach(function (m) {
        if (!m.noAlcohol) return;
        var d = Math.min(shares[m.id], alcVal);
        if (d > 0) { discounts[m.id] = d; disc += d; }
      });
      var drinkers = pool.filter(function (m) { return !m.noAlcohol; });
      var dSum = 0;
      drinkers.forEach(function (m) { dSum += shares[m.id]; });
      if (disc > 0 && dSum > 0) {
        pool.forEach(function (m) { if (discounts[m.id]) shares[m.id] -= discounts[m.id]; });
        var before = {};
        drinkers.forEach(function (m) { before[m.id] = shares[m.id]; });
        drinkers.forEach(function (m) { shares[m.id] += disc * before[m.id] / dSum; });
        out.note = '비음주자 ' + won(alcVal) + '씩 할인';
      } else if (disc > 0) {
        out.note = '마시는 사람이 없어 술값 할인을 적용하지 않았습니다.';
      }
    } else if (alcOn && alcMode === 'rate' && alcVal > 0 && pool.length) {
      out.note = '비음주자 ' + alcVal + '% 할인';
    }

    // 3) 고정 부담액 더하기
    Object.keys(fixed).forEach(function (k) { shares[k] = fixed[k]; });

    // 4) 단위 맞추기 (잔돈은 결제자)
    var rounded = {}, sum = 0;
    out.participants.forEach(function (id) {
      var v = shares[id];
      var r = unit === 1 ? Math.round(v) : (opts.rounding === 'round' ? Math.round(v / unit) * unit : Math.floor(v / unit) * unit);
      if (r < 0) r = 0;
      rounded[id] = r;
      sum += r;
    });
    var diff = amount - sum;
    if (diff !== 0) {
      var target = out.participants.indexOf(round.payerId) >= 0 ? round.payerId : null;
      if (!target) {
        target = out.participants.slice().sort(function (a, b) { return shares[b] - shares[a]; })[0];
      }
      var cur = rounded[target] + diff;
      if (cur >= 0) {
        rounded[target] = cur;
      } else {
        // 결제자 몫이 모자라면 가장 큰 사람에게 남은 금액을 넘긴다
        var left = -cur;
        rounded[target] = 0;
        var rest2 = out.participants.filter(function (id) { return id !== target; })
          .sort(function (a, b) { return rounded[b] - rounded[a]; });
        for (var i = 0; i < rest2.length && left > 0; i++) {
          var take = Math.min(left, rounded[rest2[i]]);
          rounded[rest2[i]] -= take;
          left -= take;
        }
      }
      out.remainder = diff;
    }
    out.shares = rounded;
    return out;
  }

  // 최소 이체: 순액만 남겨 상계
  function minTransfers(rows) {
    var debt = [], cred = [];
    rows.forEach(function (r) {
      if (r.net > 0) cred.push({ id: r.id, name: r.name, amt: r.net });
      else if (r.net < 0) debt.push({ id: r.id, name: r.name, amt: -r.net });
    });
    var byAmt = function (a, b) { return b.amt - a.amt || String(a.name).localeCompare(String(b.name)); };
    debt.sort(byAmt); cred.sort(byAmt);
    var out = [], i = 0, j = 0, guard = 0;
    while (i < debt.length && j < cred.length && guard++ < 500) {
      var d = debt[i], c = cred[j];
      var v = Math.min(d.amt, c.amt);
      if (v > 0) out.push({ from: d.id, fromName: d.name, to: c.id, toName: c.name, amount: v });
      d.amt -= v; c.amt -= v;
      if (d.amt <= 0) i++;
      if (c.amt <= 0) j++;
    }
    return out;
  }

  // 차수별 결제자에게 그대로
  function directTransfers(rounds) {
    var map = {}, order = [];
    rounds.forEach(function (r) {
      if (!r.amount) return;
      Object.keys(r.shares).forEach(function (id) {
        if (id === r.payerId) return;
        var amt = r.shares[id];
        if (!amt || amt <= 0) return;
        var key = id + '>' + r.payerId;
        if (!map[key]) {
          map[key] = { from: id, fromName: nameOf(id), to: r.payerId, toName: r.payerName, amount: 0 };
          order.push(key);
        }
        map[key].amount += amt;
      });
    });
    return order.map(function (k) { return map[k]; }).sort(function (a, b) { return b.amount - a.amount; });
  }
  var NAME_MAP = {};
  function nameOf(id) { return NAME_MAP[id] || id; }

  function compute(st, opts) {
    st = st || state;
    var o = (opts || st.opts || {});
    var members = st.members || [];
    NAME_MAP = {};
    members.forEach(function (m) { NAME_MAP[m.id] = m.name; });

    var rounds = (st.rounds || []).map(function (r) { return computeRound(r, members, o); });
    var rows = members.map(function (m) {
      return { id: m.id, name: m.name, noAlcohol: !!m.noAlcohol, owed: 0, paid: 0, net: 0, perRound: {} };
    });
    var rowById = {};
    rows.forEach(function (r) { rowById[r.id] = r; });

    var total = 0;
    rounds.forEach(function (r) {
      total += r.amount;
      if (rowById[r.payerId]) rowById[r.payerId].paid += r.amount;
      Object.keys(r.shares).forEach(function (id) {
        if (!rowById[id]) return;
        rowById[id].owed += r.shares[id];
        rowById[id].perRound[r.id] = r.shares[id];
      });
    });
    var netSum = 0;
    rows.forEach(function (r) { r.net = r.paid - r.owed; netSum += r.net; });
    // 반올림 등으로 1원 남으면 가장 많이 받을 사람에게 붙여 0으로 맞춘다
    if (netSum !== 0) {
      var fix = rows.slice().sort(function (a, b) { return b.net - a.net; })[0];
      if (fix) { fix.net -= netSum; fix.owed += netSum; }
      netSum = 0;
    }

    var participantsCount = rows.filter(function (r) { return r.owed > 0 || r.paid > 0; }).length;
    var transfers = o.transfer === 'direct' ? directTransfers(rounds) : minTransfers(rows);
    transfers = transfers.filter(function (t) { return t.amount > 0; });

    var warnings = [];
    rounds.forEach(function (r) {
      r.warnings.forEach(function (w) { warnings.push(r.label + ': ' + w); });
    });

    return {
      rounds: rounds,
      rows: rows,
      total: total,
      count: participantsCount,
      avg: rows.length ? total / rows.length : 0,
      transfers: transfers,
      warnings: warnings,
      opts: o
    };
  }

  /* ═══════════════════════════════════════
     상태 저장/불러오기
     ═══════════════════════════════════════ */
  var account = { bank: '', holder: '', number: '' };

  function saveState() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
  }
  function saveAccount() {
    try { localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account)); } catch (e) {}
  }
  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (s && s.members && s.members.length && s.rounds) state = normalize(s);
      }
    } catch (e) {}
    try {
      var a = JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null');
      if (a && typeof a === 'object') account = { bank: a.bank || '', holder: a.holder || '', number: a.number || '' };
    } catch (e) {}
  }
  function normalize(s) {
    var st = defaultState();
    st.title = typeof s.title === 'string' ? s.title : '';
    st.members = (s.members || []).slice(0, MAX_MEMBERS).map(function (m, i) {
      return { id: String(m.id || uid('m')), name: String(m.name == null ? '이름' + (i + 1) : m.name).slice(0, 12), noAlcohol: !!m.noAlcohol };
    });
    if (!st.members.length) st.members = defaultState().members;
    var ids = {};
    st.members.forEach(function (m) { ids[m.id] = true; });
    st.rounds = (s.rounds || []).slice(0, MAX_ROUNDS).map(function (r, i) {
      var part = {};
      Object.keys(r.part || {}).forEach(function (k) { if (ids[k]) part[k] = !!r.part[k]; });
      var adj = {};
      Object.keys(r.adj || {}).forEach(function (k) {
        if (!ids[k]) return;
        var a = r.adj[k] || {};
        adj[k] = { mode: a.mode === 'fixed' || a.mode === 'weight' ? a.mode : 'auto', value: +a.value || 0 };
      });
      return {
        id: String(r.id || uid('r')),
        label: String(r.label == null ? (i + 1) + '차' : r.label).slice(0, 6),
        amount: Math.max(0, Math.round(+r.amount || 0)),
        payerId: ids[r.payerId] ? r.payerId : st.members[0].id,
        part: part,
        alcoholOn: !!r.alcoholOn,
        alcoholMode: r.alcoholMode === 'fixed' ? 'fixed' : 'rate',
        alcoholValue: Math.max(0, +r.alcoholValue || 0),
        adj: adj
      };
    });
    st.opts = {
      unit: [1, 10, 100].indexOf(+((s.opts || {}).unit)) >= 0 ? +s.opts.unit : 100,
      rounding: (s.opts || {}).rounding === 'round' ? 'round' : 'floor',
      transfer: (s.opts || {}).transfer === 'direct' ? 'direct' : 'min'
    };
    return st;
  }

  /* ═══════════════════════════════════════
     렌더
     ═══════════════════════════════════════ */
  function memberOptions(sel) {
    return state.members.map(function (m) {
      return '<option value="' + esc(m.id) + '"' + (m.id === sel ? ' selected' : '') + '>' + esc(m.name || '이름 없음') + '</option>';
    }).join('');
  }

  function renderMembers() {
    var box = el('memList');
    box.innerHTML = state.members.map(function (m) {
      return '' +
        '<div class="mem" data-id="' + esc(m.id) + '">' +
          '<input class="mem-name" type="text" maxlength="12" value="' + esc(m.name) + '" aria-label="이름" autocomplete="off">' +
          '<button class="drink' + (m.noAlcohol ? ' on' : '') + '" type="button" aria-pressed="' + (m.noAlcohol ? 'true' : 'false') + '" title="술 안 마심">' + (m.noAlcohol ? '🚫 술 X' : '🍶 술 O') + '</button>' +
          '<button class="del" type="button" aria-label="' + esc(m.name) + ' 삭제">✕</button>' +
        '</div>';
    }).join('');
    el('addMember').disabled = state.members.length >= MAX_MEMBERS;
    el('addMember').textContent = state.members.length >= MAX_MEMBERS ? '사람은 ' + MAX_MEMBERS + '명까지' : '+ 사람 추가';
  }

  function adjValueText(a) {
    if (!a) return '';
    if (a.mode === 'fixed') return String(a.value || '');
    if (a.mode === 'weight') return String(a.value || '');
    return '';
  }

  function renderRound(round) {
    var idx = state.rounds.indexOf(round);
    var opt = memberOptions(round.payerId);
    var chips = state.members.map(function (m) {
      var on = !!(round.part && round.part[m.id]);
      return '<label class="p-chip' + (on ? ' on' : '') + '">' +
        '<input type="checkbox" data-act="part" data-rid="' + esc(round.id) + '" data-mid="' + esc(m.id) + '"' + (on ? ' checked' : '') + '>' +
        '<span class="nm">' + esc(m.name || '이름') + '</span></label>';
    }).join('');

    var adjRows = state.members.filter(function (m) { return round.part && round.part[m.id]; }).map(function (m) {
      var a = (round.adj && round.adj[m.id]) || { mode: 'auto', value: 1 };
      var mode = a.mode || 'auto';
      var val = mode === 'fixed' ? (a.value || '') : (mode === 'weight' ? (a.value || 1) : '');
      return '<div class="adj" data-mid="' + esc(m.id) + '">' +
          '<span class="adj-name">' + esc(m.name || '이름') + '</span>' +
          '<div class="seg mini" role="group" aria-label="' + esc(m.name) + ' 부담 방식">' +
            '<button type="button" data-act="adjmode" data-rid="' + esc(round.id) + '" data-mid="' + esc(m.id) + '" data-mode="auto" class="' + (mode === 'auto' ? 'on' : '') + '">자동</button>' +
            '<button type="button" data-act="adjmode" data-rid="' + esc(round.id) + '" data-mid="' + esc(m.id) + '" data-mode="weight" class="' + (mode === 'weight' ? 'on' : '') + '">가중치</button>' +
            '<button type="button" data-act="adjmode" data-rid="' + esc(round.id) + '" data-mid="' + esc(m.id) + '" data-mode="fixed" class="' + (mode === 'fixed' ? 'on' : '') + '">고정액</button>' +
          '</div>' +
          '<input class="adj-val" type="text" inputmode="decimal" data-act="adjval" data-rid="' + esc(round.id) + '" data-mid="' + esc(m.id) + '" value="' + esc(val) + '" placeholder="' + (mode === 'fixed' ? '원' : mode === 'weight' ? '1' : '—') + '"' + (mode === 'auto' ? ' disabled' : '') + ' aria-label="' + esc(m.name) + ' ' + (mode === 'fixed' ? '고정 부담액' : '가중치') + '">' +
        '</div>';
    }).join('');

    var alcOn = !!round.alcoholOn;
    var alcMode = round.alcoholMode === 'fixed' ? 'fixed' : 'rate';
    var mark = alcOn ? (alcMode === 'fixed' ? '음주 할인 ' + comma(round.alcoholValue) + '원' : '음주 할인 ' + round.alcoholValue + '%') : '';
    var nAdj = Object.keys(round.adj || {}).filter(function (k) { return round.adj[k] && round.adj[k].mode !== 'auto'; }).length;
    if (nAdj && !mark) mark = '개별 조정 ' + nAdj + '명';
    else if (nAdj) mark += ' · 개별 ' + nAdj + '명';

    return '' +
      '<div class="round' + ((round.alcoholOn || nAdj) ? ' hot' : '') + '" data-rid="' + esc(round.id) + '">' +
        '<div class="round-head">' +
          '<input class="round-label" type="text" maxlength="6" value="' + esc(round.label) + '" data-act="label" aria-label="' + (idx + 1) + '번째 차수 이름" autocomplete="off">' +
          '<div class="iw round-amt"><input type="text" inputmode="numeric" value="' + (round.amount ? comma(round.amount) : '') + '" placeholder="0" data-act="amount" aria-label="' + esc(round.label) + ' 결제 금액"><span class="unit">원</span></div>' +
          '<button class="round-del" type="button" data-act="delround" aria-label="' + esc(round.label) + ' 삭제">✕</button>' +
        '</div>' +
        '<div class="quick">' +
          '<button class="qbtn" type="button" data-act="addamt" data-v="10000">+1만</button>' +
          '<button class="qbtn" type="button" data-act="addamt" data-v="50000">+5만</button>' +
          '<button class="qbtn" type="button" data-act="addamt" data-v="100000">+10만</button>' +
          '<button class="qbtn" type="button" data-act="clramt">지우기</button>' +
        '</div>' +
        '<div class="row-line">' +
          '<span class="row-name">결제자</span>' +
          '<select data-act="payer" aria-label="' + esc(round.label) + ' 결제한 사람">' + opt + '</select>' +
        '</div>' +
        '<div class="part-wrap">' +
          '<span class="part-label">이 자리에 있던 사람</span>' +
          '<div class="part-grid">' + chips + '</div>' +
        '</div>' +
        '<details class="fold" data-fold="' + esc(round.id) + '">' +
          '<summary>술값·부담 차등 <span class="fold-mark">' + esc(mark) + '</span></summary>' +
          '<div class="fold-body">' +
            '<label class="check"><input type="checkbox" data-act="alcon"' + (alcOn ? ' checked' : '') + '> 술 안 마신 사람 할인</label>' +
            '<div class="field" style="margin-top:12px">' +
              '<div class="seg" role="group" aria-label="할인 방식">' +
                '<button type="button" data-act="alcmode" data-mode="rate" class="' + (alcMode === 'rate' ? 'on' : '') + '">비율 %</button>' +
                '<button type="button" data-act="alcmode" data-mode="fixed" class="' + (alcMode === 'fixed' ? 'on' : '') + '">고정 금액</button>' +
              '</div>' +
            '</div>' +
            '<div class="field">' +
              '<label>' + (alcMode === 'fixed' ? '비음주자 1인당 할인액' : '비음주자 할인 비율') + '</label>' +
              '<div class="iw"><input type="text" inputmode="numeric" data-act="alcval" value="' + (round.alcoholValue || '') + '" placeholder="' + (alcMode === 'fixed' ? '예: 10000' : '예: 20') + '"><span class="unit">' + (alcMode === 'fixed' ? '원' : '%') + '</span></div>' +
            '</div>' +
            '<p class="note">' + (alcMode === 'fixed'
              ? '비음주자 몫에서 이 금액을 빼고, 남은 금액을 마신 사람들이 나눠 냅니다.'
              : '비음주자 몫을 이 비율만큼 줄이고, 줄어든 금액을 마신 사람들이 나눠 냅니다.') + ' 사람 목록의 <b>술 X</b> 표시가 대상입니다.</p>' +
            (adjRows ? '<p class="adj-list-title">사람별 부담 조정 (기본은 자동)</p><div class="adj-list">' + adjRows + '</div>' : '') +
          '</div>' +
        '</details>' +
        '<p class="round-sum" data-sum="' + esc(round.id) + '">—</p>' +
      '</div>';
  }

  function renderRounds() {
    el('roundList').innerHTML = state.rounds.map(renderRound).join('');
    el('addRound').disabled = state.rounds.length >= MAX_ROUNDS;
    el('addRound').textContent = state.rounds.length >= MAX_ROUNDS ? '차수는 ' + MAX_ROUNDS + '개까지' : '+ 차수 추가';
    // 접힌 상태 복원
    Array.prototype.forEach.call(document.querySelectorAll('details.fold[data-fold]'), function (d) {
      if (openFolds[d.getAttribute('data-fold')]) d.open = true;
    });
  }
  var openFolds = {};
  function rememberFolds() {
    openFolds = {};
    Array.prototype.forEach.call(document.querySelectorAll('details.fold[data-fold]'), function (d) {
      if (d.open) openFolds[d.getAttribute('data-fold')] = true;
    });
  }

  var lastResult = null;

  function renderResults() {
    rememberFolds();
    var res = compute(state);
    lastResult = res;

    el('outTotal').textContent = won(res.total);
    el('outCount').textContent = res.count + '명 참여 · ' + state.rounds.length + '개 차수';
    el('outAvg').textContent = res.count ? won(Math.round(res.total / res.count)) : '0원';
    el('stickyTotal').textContent = won(res.total);
    el('stickyHint').textContent = res.transfers.length ? '이체 ' + res.transfers.length + '건' : '정산 완료';

    // 사람별 표
    var body = el('personBody');
    if (!res.rows.length) {
      body.innerHTML = '<tr><td colspan="4">사람을 추가해 주세요.</td></tr>';
    } else {
      body.innerHTML = res.rows.map(function (r) {
        var cls = r.net > 0 ? 'plus' : (r.net < 0 ? 'minus' : 'zero');
        var sign = r.net > 0 ? '+' : (r.net < 0 ? '−' : '');
        var label = r.net > 0 ? '받을 돈' : (r.net < 0 ? '보낼 돈' : '맞음');
        return '<tr>' +
          '<td>' + esc(r.name || '이름') + (r.noAlcohol ? '<span class="sub">술 X</span>' : '') + '</td>' +
          '<td>' + comma(r.owed) + '</td>' +
          '<td>' + comma(r.paid) + '</td>' +
          '<td class="' + cls + '">' + sign + comma(Math.abs(r.net)) + '<span class="sub">' + label + '</span></td>' +
        '</tr>';
      }).join('');
    }

    // 차수 요약
    var lines = res.rounds.map(function (r) {
      if (!r.amount) return '<b>' + esc(r.label) + '</b> 금액 없음';
      var n = r.participants.length;
      var per = n ? Math.round(r.amount / n) : 0;
      return '<b>' + esc(r.label) + '</b> ' + comma(r.amount) + '원 · ' + n + '명 · 1인 약 ' + comma(per) + '원' +
        (r.payerName ? ' (결제 ' + esc(r.payerName) + ')' : '');
    });
    el('roundNote').innerHTML = lines.length ? lines.join('<br>') : '차수를 추가해 주세요.';

    // 이체 목록
    var list = el('xferList');
    list.innerHTML = res.transfers.map(function (t, i) {
      return '<div class="xfer">' +
        '<span class="who">' + esc(t.fromName) + '<span class="arrow">→</span>' + esc(t.toName) + '</span>' +
        '<span class="amt">' + won(t.amount) + '</span>' +
        '<button class="cp" type="button" data-cp="' + i + '">복사</button>' +
      '</div>';
    }).join('');
    el('transferCount').textContent = res.transfers.length ? res.transfers.length + '건' : '';
    el('xferEmpty').hidden = res.transfers.length > 0;
    el('xferNote').hidden = res.transfers.length === 0;

    // 세그먼트 상태
    syncSeg();
    // 각 차수 요약
    res.rounds.forEach(function (r) {
      var box = document.querySelector('[data-sum="' + r.id + '"]');
      if (!box) return;
      var n = r.participants.length;
      if (!r.amount) {
        box.className = 'round-sum';
        box.innerHTML = '금액을 넣으면 바로 계산됩니다.';
        return;
      }
      if (!n) {
        box.className = 'round-sum warn';
        box.textContent = '참석자를 한 명 이상 체크해 주세요.';
        return;
      }
      box.className = 'round-sum';
      var vals = r.participants.map(function (id) { return r.shares[id] || 0; });
      var mx = Math.max.apply(null, vals), mn = Math.min.apply(null, vals);
      var txt = '<b>' + esc(r.label) + '</b> ' + comma(r.amount) + '원 · ' + n + '명';
      if (mx === mn) txt += ' · 1인 <b>' + won(mx) + '</b>';
      else txt += ' · ' + won(mn) + ' ~ <b>' + won(mx) + '</b>' + (r.note ? ' (' + esc(r.note) + ')' : '');
      if (r.remainder) txt += '<br>' + won(Math.abs(r.remainder)) + '은 ' + (r.remainder > 0 ? '남아' : '모자라') + ' 결제자 몫에 넣었습니다.';
      box.innerHTML = txt;
    });
  }

  function syncSeg() {
    Array.prototype.forEach.call(el('segUnit').children, function (b) {
      b.classList.toggle('on', +b.getAttribute('data-unit') === state.opts.unit);
    });
    Array.prototype.forEach.call(el('segRounding').children, function (b) {
      b.classList.toggle('on', b.getAttribute('data-rounding') === state.opts.rounding);
    });
    Array.prototype.forEach.call(el('segTransfer').children, function (b) {
      b.classList.toggle('on', b.getAttribute('data-transfer') === state.opts.transfer);
    });
    el('segRounding').style.opacity = state.opts.unit === 1 ? '.45' : '1';
    el('roundingNote').style.opacity = state.opts.unit === 1 ? '.6' : '1';
  }

  function renderAll() {
    el('meetName').value = state.title || '';
    el('accBank').value = account.bank || '';
    el('accHolder').value = account.holder || '';
    el('accNumber').value = account.number || '';
    renderMembers();
    renderRounds();
    renderResults();
  }

  /* ═══════════════════════════════════════
     이벤트
     ═══════════════════════════════════════ */
  function findRound(id) {
    for (var i = 0; i < state.rounds.length; i++) if (state.rounds[i].id === id) return state.rounds[i];
    return null;
  }
  function roundOfNode(node) {
    var box = node.closest ? node.closest('.round') : null;
    if (!box) return null;
    return findRound(box.getAttribute('data-rid'));
  }

  function toast(msg) {
    var t = el('toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('on'); }, 1900);
  }

  function normAmountInput(input) {
    var d = digits(input.value);
    var n = d ? parseInt(d, 10) : 0;
    input.value = n ? comma(n) : '';
    return n;
  }

  // 사람 목록
  el('memList').addEventListener('input', function (e) {
    var t = e.target;
    if (!t.classList.contains('mem-name')) return;
    var row = t.closest('.mem');
    var m = state.members.filter(function (x) { return x.id === row.getAttribute('data-id'); })[0];
    if (!m) return;
    m.name = t.value.slice(0, 12);
    // 결제자 select와 참석자 칩 이름 갱신
    var sel = document.querySelectorAll('select[data-act="payer"]');
    Array.prototype.forEach.call(sel, function (s) {
      var opts = s.options;
      for (var i = 0; i < opts.length; i++) {
        if (opts[i].value === m.id) opts[i].textContent = m.name || '이름 없음';
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll('.p-chip input[data-mid="' + m.id + '"]'), function (cb) {
      var nm = cb.parentNode.querySelector('.nm');
      if (nm) nm.textContent = m.name || '이름';
    });
    Array.prototype.forEach.call(document.querySelectorAll('.adj[data-mid="' + m.id + '"] .adj-name'), function (sp) {
      sp.textContent = m.name || '이름';
    });
    saveState();
    renderResults();
  });
  el('memList').addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    var row = t.closest('.mem');
    var id = row.getAttribute('data-id');
    if (t.classList.contains('drink')) {
      var m = state.members.filter(function (x) { return x.id === id; })[0];
      m.noAlcohol = !m.noAlcohol;
      t.classList.toggle('on', m.noAlcohol);
      t.setAttribute('aria-pressed', m.noAlcohol ? 'true' : 'false');
      t.textContent = m.noAlcohol ? '🚫 술 X' : '🍶 술 O';
      saveState();
      renderResults();
    } else if (t.classList.contains('del')) {
      if (state.members.length <= 2) { toast('두 명 이상은 있어야 정산할 수 있습니다.'); return; }
      state.members = state.members.filter(function (x) { return x.id !== id; });
      state.rounds.forEach(function (r) {
        delete r.part[id];
        delete r.adj[id];
        if (r.payerId === id) r.payerId = state.members[0].id;
      });
      saveState();
      renderAll();
    }
  });
  el('addMember').addEventListener('click', function () {
    if (state.members.length >= MAX_MEMBERS) return;
    var n = state.members.length + 1;
    var id = uid('m');
    state.members.push({ id: id, name: '이름' + n, noAlcohol: false });
    state.rounds.forEach(function (r) { r.part[id] = true; });
    saveState();
    renderAll();
    var inputs = document.querySelectorAll('.mem-name');
    var last = inputs[inputs.length - 1];
    if (last) { last.focus(); last.select(); }
  });

  el('addRound').addEventListener('click', function () {
    if (state.rounds.length >= MAX_ROUNDS) return;
    var id = uid('r');
    var part = {};
    state.members.forEach(function (m) { part[m.id] = true; });
    state.rounds.push({
      id: id,
      label: (state.rounds.length + 1) + '차',
      amount: 0,
      payerId: state.members[0].id,
      part: part,
      alcoholOn: false,
      alcoholMode: 'rate',
      alcoholValue: 20,
      adj: {}
    });
    saveState();
    renderRounds();
    renderResults();
    var node = document.querySelector('.round[data-rid="' + id + '"]');
    if (node) {
      node.scrollIntoView({ block: 'center' });
      var inp = node.querySelector('input[data-act="amount"]');
      if (inp) inp.focus();
    }
  });

  // 모임 이름 / 계좌
  el('meetName').addEventListener('input', function (e) {
    state.title = e.target.value.slice(0, 30);
    saveState();
  });
  ['accBank', 'accHolder'].forEach(function (k) {
    el(k).addEventListener('input', function (e) {
      account[k === 'accBank' ? 'bank' : 'holder'] = e.target.value.slice(0, 16);
      saveAccount();
    });
  });
  el('accNumber').addEventListener('input', function (e) {
    var v = e.target.value.replace(/[^\d-]/g, '').slice(0, 24);
    e.target.value = v;
    account.number = v;
    saveAccount();
  });

  // 차수
  el('roundList').addEventListener('input', function (e) {
    var t = e.target, act = t.getAttribute('data-act');
    var r = roundOfNode(t);
    if (!r) return;
    if (act === 'amount') {
      r.amount = normAmountInput(t);
      saveState();
      renderResults();
    } else if (act === 'label') {
      r.label = t.value.slice(0, 6);
      saveState();
    } else if (act === 'alcval') {
      r.alcoholValue = Math.min(100000, Math.max(0, parseInt(digits(t.value) || '0', 10)));
      saveState();
      renderResults();
    } else if (act === 'adjval') {
      var mid = t.getAttribute('data-mid');
      var a = (r.adj[mid] = r.adj[mid] || { mode: 'auto', value: 1 });
      var v = parseFloat(String(t.value).replace(/[^\d.]/g, ''));
      a.value = isFinite(v) ? v : 0;
      saveState();
      renderResults();
    }
  });
  el('roundList').addEventListener('change', function (e) {
    var t = e.target;
    if (t.getAttribute('data-act') === 'alcon') {
      var r = roundOfNode(t);
      r.alcoholOn = t.checked;
      saveState();
      renderResults();
      var sum = document.querySelector('[data-sum="' + r.id + '"]');
      var fold = document.querySelector('details.fold[data-fold="' + r.id + '"]');
      if (fold) {
        var mk = fold.querySelector('.fold-mark');
        if (mk) mk.textContent = r.alcoholOn ? (r.alcoholMode === 'fixed' ? '음주 할인 ' + comma(r.alcoholValue) + '원' : '음주 할인 ' + r.alcoholValue + '%') : markText(r);
      }
      if (sum) sum.classList.toggle('hot', r.alcoholOn);
    } else if (t.getAttribute('data-act') === 'payer') {
      var r2 = roundOfNode(t);
      r2.payerId = t.value;
      saveState();
      renderResults();
    }
  });
  el('roundList').addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    var act = t.getAttribute('data-act');
    if (act === 'delround') {
      var r = roundOfNode(t);
      if (state.rounds.length <= 1) { toast('차수는 하나 이상 있어야 합니다.'); return; }
      state.rounds = state.rounds.filter(function (x) { return x !== r; });
      saveState();
      renderAll();
      return;
    }
    if (act === 'addamt') {
      var r3 = roundOfNode(t);
      r3.amount = Math.min(100000000, (+r3.amount || 0) + (+t.getAttribute('data-v') || 0));
      var inp = t.closest('.round').querySelector('input[data-act="amount"]');
      inp.value = comma(r3.amount);
      saveState();
      renderResults();
      return;
    }
    if (act === 'clramt') {
      var r4 = roundOfNode(t);
      r4.amount = 0;
      var inp4 = t.closest('.round').querySelector('input[data-act="amount"]');
      inp4.value = '';
      saveState();
      renderResults();
      return;
    }
    if (act === 'alcmode') {
      var r5 = roundOfNode(t);
      r5.alcoholMode = t.getAttribute('data-mode');
      r5.alcoholValue = r5.alcoholMode === 'fixed' ? 10000 : 20;
      saveState();
      rerenderRound(r5);
      renderResults();
      return;
    }
    if (act === 'adjmode') {
      var r6 = roundOfNode(t);
      var mid = t.getAttribute('data-mid');
      var mode = t.getAttribute('data-mode');
      var a = (r6.adj[mid] = r6.adj[mid] || { mode: 'auto', value: 1 });
      a.mode = mode;
      if (mode === 'fixed') { a.value = Math.round((r6.amount || 0) / Math.max(1, Object.keys(r6.part || {}).length)); }
      else if (mode === 'weight') { a.value = a.value || 1; }
      else { a.value = 1; }
      saveState();
      rerenderRound(r6);
      renderResults();
      return;
    }
  });
  // 참석자 체크
  el('roundList').addEventListener('change', function (e) {
    var t = e.target;
    if (t.getAttribute('data-act') !== 'part') return;
    var r = roundOfNode(t);
    var mid = t.getAttribute('data-mid');
    r.part[mid] = t.checked;
    if (!t.checked && r.adj[mid] && r.adj[mid].mode === 'auto') delete r.adj[mid];
    saveState();
    rerenderRound(r);
    renderResults();
  });

  function markText(r) {
    var nAdj = Object.keys(r.adj || {}).filter(function (k) { return r.adj[k] && r.adj[k].mode !== 'auto'; }).length;
    var parts = [];
    if (r.alcoholOn) parts.push(r.alcoholMode === 'fixed' ? '음주 할인 ' + comma(r.alcoholValue) + '원' : '음주 할인 ' + r.alcoholValue + '%');
    if (nAdj) parts.push('개별 ' + nAdj + '명');
    return parts.join(' · ');
  }

  function rerenderRound(round) {
    var node = document.querySelector('.round[data-rid="' + round.id + '"]');
    if (!node) { renderRounds(); return; }
    rememberFolds();
    var tmp = document.createElement('div');
    tmp.innerHTML = renderRound(round);
    var fresh = tmp.firstElementChild;
    var fd = fresh.querySelector('details.fold');
    if (fd && openFolds[round.id]) fd.open = true;
    // 입력 중이던 금액은 유지
    node.parentNode.replaceChild(fresh, node);
    el('addRound').disabled = state.rounds.length >= MAX_ROUNDS;
  }

  function rerenderMemberDependent() {
    // 참석자 칩·결제자 select만 새로(포커스 유지 위해 전체 재렌더는 하지 않음)
    state.rounds.forEach(function (r) {
      var node = document.querySelector('.round[data-rid="' + r.id + '"]');
      if (!node) return;
      var sel = node.querySelector('select[data-act="payer"]');
      var keep = sel.value;
      sel.innerHTML = memberOptions(r.payerId || keep);
      Array.prototype.forEach.call(node.querySelectorAll('.p-chip'), function (chip) {
        var cb = chip.querySelector('input');
        var mid = cb.getAttribute('data-mid');
        var m = state.members.filter(function (x) { return x.id === mid; })[0];
        if (!m) { chip.remove(); return; }
        chip.querySelector('.nm').textContent = m.name || '이름';
      });
    });
  }

  // 정산 방식
  el('segUnit').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.opts.unit = +b.getAttribute('data-unit');
    saveState();
    renderResults();
  });
  el('segRounding').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.opts.rounding = b.getAttribute('data-rounding');
    saveState();
    renderResults();
  });
  el('segTransfer').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.opts.transfer = b.getAttribute('data-transfer');
    el('transferNote').innerHTML = state.opts.transfer === 'min'
      ? '주고받을 돈을 상계해 <b>이체 횟수를 가장 적게</b> 만듭니다.'
      : '차수마다 <b>그 차수의 결제자에게</b> 보냅니다. 사람은 늘지만 설명하기 쉽습니다.';
    saveState();
    renderResults();
  });

  // 복사
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function copyText(text, okMsg) {
    return new Promise(function (resolve) {
      var done = function (ok) {
        toast(ok ? okMsg : '복사하지 못했습니다. 길게 눌러 직접 복사해 주세요.');
        resolve(ok);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
      } else {
        done(fallbackCopy(text));
      }
    });
  }

  el('copyAcc').addEventListener('click', function () {
    var v = (account.number || '').trim();
    if (!v) { toast('계좌번호를 먼저 입력해 주세요.'); return; }
    copyText(v, '계좌번호를 복사했습니다.');
  });

  el('xferList').addEventListener('click', function (e) {
    var b = e.target.closest('button.cp');
    if (!b) return;
    var i = +b.getAttribute('data-cp');
    var t = lastResult && lastResult.transfers[i];
    if (!t) return;
    copyText(t.fromName + ' → ' + t.toName + ' ' + won(t.amount), '한 줄을 복사했습니다.');
  });

  /* ───────── 텍스트 영수증 ───────── */
  function receiptText(res) {
    res = res || compute(state);
    var lines = [];
    lines.push('[엔빵 계산소] ' + (state.title || '모임 정산'));
    lines.push(todayDot() + ' · ' + res.count + '명 · 총 ' + won(res.total));
    var roundLine = res.rounds.filter(function (r) { return r.amount; })
      .map(function (r) { return r.label + ' ' + comma(r.amount) + '원'; }).join(' · ');
    if (roundLine) lines.push(roundLine);
    lines.push('');
    lines.push('■ 부담');
    res.rows.forEach(function (r) {
      var s = r.name + ' ' + won(r.owed);
      if (r.paid) s += ' (결제 ' + won(r.paid) + ')';
      if (r.owed <= 0 && r.paid <= 0) s += ' (참석 없음)';
      lines.push(s);
    });
    lines.push('');
    lines.push('■ 보낼 돈');
    if (res.transfers.length) {
      res.transfers.forEach(function (t) { lines.push(t.fromName + ' → ' + t.toName + ' ' + won(t.amount)); });
    } else {
      lines.push('보낼 돈 없음');
    }
    if (account.number) {
      lines.push('');
      lines.push([account.bank, account.number].filter(Boolean).join(' ') + (account.holder ? ' (' + account.holder + ')' : ''));
    }
    lines.push('');
    lines.push('- 엔빵 계산소 · appfac.pages.dev');
    return lines.join('\n');
  }

  el('copyBtn').addEventListener('click', function () {
    copyText(receiptText(), '정산 내용을 복사했습니다. 카톡에 붙여 넣으세요.');
  });

  el('resetBtn').addEventListener('click', function () {
    if (!window.confirm('입력한 내용을 모두 지우고 예시로 되돌릴까요?')) return;
    state = defaultState();
    account = { bank: '', holder: '', number: '' };
    try { localStorage.removeItem(STORE_KEY); localStorage.removeItem(ACCOUNT_KEY); } catch (e) {}
    renderAll();
    toast('처음 상태로 돌아왔습니다.');
  });

  /* ───────── 영수증 이미지 (Canvas PNG) ───────── */
  var FONT = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Sans KR", sans-serif';
  var C = {
    accent: '#0f766e', accentDark: '#0a5a54', ink: '#0b1220', sub: '#42505f',
    muted: '#77808c', line: '#dfe4ea', soft: '#f2f7f6', paper: '#ffffff', gold: '#b45309', red: '#a13b3b'
  };

  function wrapText(ctx, text, maxW) {
    var words = String(text).split(''), out = [], cur = '';
    for (var i = 0; i < words.length; i++) {
      var t = cur + words[i];
      if (ctx.measureText(t).width > maxW && cur) { out.push(cur); cur = words[i]; }
      else cur = t;
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  }

  function buildReceiptCanvas(res) {
    var W = 720, P = 44, scale = 2;
    var mctx = document.createElement('canvas').getContext('2d');
    var ops = [];
    var y = 0;

    function push(o) { ops.push(o); }

    // 측정용 폰트 설정
    function font(size, weight) { mctx.font = (weight || 700) + ' ' + size + 'px ' + FONT; }

    y = P;
    push({ t: 'text', x: P, y: y + 16, size: 15, weight: 800, color: C.accent, text: '엔빵 계산소 · 정산 영수증' });
    y += 26;

    font(30, 900);
    var titleLines = wrapText(mctx, state.title || '모임 정산', W - P * 2).slice(0, 2);
    titleLines.forEach(function (ln) {
      push({ t: 'text', x: P, y: y + 30, size: 30, weight: 900, color: C.ink, text: ln });
      y += 40;
    });
    y += 2;
    push({ t: 'text', x: P, y: y + 14, size: 15, weight: 700, color: C.muted, text: todayDot() + ' · ' + res.count + '명 참여 · ' + res.rounds.length + '개 차수' });
    y += 26;

    // 총액 박스
    var boxH = 118;
    push({ t: 'rect', x: P, y: y, w: W - P * 2, h: boxH, r: 18, color: C.accent });
    push({ t: 'text', x: P + 24, y: y + 32, size: 14, weight: 700, color: '#c9e9e3', text: '정산 총액' });
    push({ t: 'text', x: P + 24, y: y + 78, size: 40, weight: 900, color: '#ffffff', text: won(res.total) });
    push({ t: 'text', x: W - P - 24, y: y + 78, size: 17, weight: 800, color: '#e6f6f2', align: 'right', text: '1인 평균 ' + won(res.count ? Math.round(res.total / res.count) : 0) });
    y += boxH + 20;

    // 차수 요약
    var roundLine = res.rounds.filter(function (r) { return r.amount; })
      .map(function (r) { return r.label + ' ' + comma(r.amount) + '원'; }).join('  ·  ');
    if (roundLine) {
      font(15, 700);
      var rl = wrapText(mctx, roundLine, W - P * 2).slice(0, 2);
      rl.forEach(function (ln) {
        push({ t: 'text', x: P, y: y + 14, size: 15, weight: 700, color: C.sub, text: ln });
        y += 22;
      });
      y += 6;
    }

    // 표
    y += 10;
    push({ t: 'text', x: P, y: y + 14, size: 14, weight: 800, color: C.ink, text: '사람별 정산' });
    push({ t: 'line', x1: P, y1: y + 26, x2: W - P, y2: y + 26, color: C.line, width: 1.5 });
    y += 44;
    var colX = [P, W - P - 210, W - P - 110, W - P];
    push({ t: 'text', x: colX[0], y: y, size: 13, weight: 800, color: C.muted, text: '이름' });
    push({ t: 'text', x: colX[1], y: y, size: 13, weight: 800, color: C.muted, align: 'right', text: '부담' });
    push({ t: 'text', x: colX[2], y: y, size: 13, weight: 800, color: C.muted, align: 'right', text: '결제' });
    push({ t: 'text', x: colX[3], y: y, size: 13, weight: 800, color: C.muted, align: 'right', text: '차액' });
    y += 12;
    push({ t: 'line', x1: P, y1: y, x2: W - P, y2: y, color: C.line, width: 1 });
    y += 26;
    res.rows.forEach(function (r) {
      var nm = r.name || '이름';
      font(17, 800);
      var nameW = W - P * 2 - 230;
      while (mctx.measureText(nm).width > nameW && nm.length > 2) nm = nm.slice(0, -2) + '…';
      push({ t: 'text', x: colX[0], y: y, size: 17, weight: 800, color: C.ink, text: nm + (r.noAlcohol ? ' (술 X)' : '') });
      push({ t: 'text', x: colX[1], y: y, size: 17, weight: 700, color: C.sub, align: 'right', text: comma(r.owed) });
      push({ t: 'text', x: colX[2], y: y, size: 17, weight: 700, color: C.sub, align: 'right', text: r.paid ? comma(r.paid) : '-' });
      var netTxt = r.net === 0 ? '0' : (r.net > 0 ? '+' : '−') + comma(Math.abs(r.net));
      push({ t: 'text', x: colX[3], y: y, size: 17, weight: 900, color: r.net > 0 ? C.accentDark : (r.net < 0 ? C.red : C.muted), align: 'right', text: netTxt });
      y += 34;
      push({ t: 'line', x1: P, y1: y - 10, x2: W - P, y2: y - 10, color: '#eef1f5', width: 1 });
    });

    // 보낼 돈
    y += 16;
    push({ t: 'text', x: P, y: y + 14, size: 14, weight: 800, color: C.ink, text: '보낼 돈' });
    y += 26;
    if (!res.transfers.length) {
      push({ t: 'text', x: P, y: y + 16, size: 16, weight: 700, color: C.muted, text: '보낼 돈이 없습니다.' });
      y += 30;
    } else {
      res.transfers.forEach(function (t) {
        push({ t: 'rect', x: P, y: y + 2, w: W - P * 2, h: 44, r: 12, color: C.soft });
        push({ t: 'text', x: P + 16, y: y + 30, size: 17, weight: 800, color: C.ink, text: t.fromName + '  →  ' + t.toName });
        push({ t: 'text', x: W - P - 16, y: y + 30, size: 18, weight: 900, color: C.accentDark, align: 'right', text: won(t.amount) });
        y += 52;
      });
    }

    // 계좌
    if (account.number) {
      y += 6;
      var accLine = [account.bank, account.number].filter(Boolean).join(' ');
      push({ t: 'rect', x: P, y: y, w: W - P * 2, h: account.holder ? 88 : 64, r: 12, color: '#fbfcfd', stroke: C.line });
      push({ t: 'text', x: P + 16, y: y + 28, size: 13, weight: 800, color: C.muted, text: '받는 계좌' });
      push({ t: 'text', x: P + 16, y: y + 52, size: 18, weight: 900, color: C.ink, text: accLine });
      if (account.holder) push({ t: 'text', x: P + 16, y: y + 76, size: 14, weight: 700, color: C.sub, text: '예금주 ' + account.holder });
      y += (account.holder ? 88 : 64) + 10;
    }

    // 꼬리말
    y += 20;
    push({ t: 'line', x1: P, y1: y, x2: W - P, y2: y, color: C.line, width: 1 });
    y += 24;
    push({ t: 'text', x: P, y: y, size: 13, weight: 700, color: C.muted, text: '엔빵 계산소 · 모임 회비 정산 · appfac.pages.dev' });
    push({ t: 'text', x: W - P, y: y, size: 13, weight: 700, color: C.muted, align: 'right', text: todayDot() });
    y += P;

    var canvas = document.createElement('canvas');
    canvas.width = W * scale;
    canvas.height = Math.ceil(y) * scale;
    var ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = C.paper;
    ctx.fillRect(0, 0, W, y);
    ctx.textBaseline = 'alphabetic';

    ops.forEach(function (o) {
      if (o.t === 'rect') {
        ctx.beginPath();
        var r = o.r || 0;
        var x = o.x, yy = o.y, w = o.w, h = o.h;
        if (ctx.roundRect) { ctx.roundRect(x, yy, w, h, r); }
        else {
          ctx.moveTo(x + r, yy); ctx.lineTo(x + w - r, yy); ctx.quadraticCurveTo(x + w, yy, x + w, yy + r);
          ctx.lineTo(x + w, yy + h - r); ctx.quadraticCurveTo(x + w, yy + h, x + w - r, yy + h);
          ctx.lineTo(x + r, yy + h); ctx.quadraticCurveTo(x, yy + h, x, yy + h - r);
          ctx.lineTo(x, yy + r); ctx.quadraticCurveTo(x, yy, x + r, yy);
        }
        ctx.closePath();
        ctx.fillStyle = o.color;
        ctx.fill();
        if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = 1; ctx.stroke(); }
      } else if (o.t === 'line') {
        ctx.beginPath();
        ctx.moveTo(o.x1, o.y1);
        ctx.lineTo(o.x2, o.y2);
        ctx.strokeStyle = o.color;
        ctx.lineWidth = o.width || 1;
        ctx.stroke();
      } else if (o.t === 'text') {
        ctx.font = (o.weight || 700) + ' ' + o.size + 'px ' + FONT;
        ctx.fillStyle = o.color || C.ink;
        ctx.textAlign = o.align || 'left';
        ctx.fillText(o.text, o.x, o.y);
        ctx.textAlign = 'left';
      }
    });
    return canvas;
  }

  function fileName() {
    var d = new Date();
    return 'nbbang-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.png';
  }

  el('shareBtn').addEventListener('click', function () {
    var res = compute(state);
    if (!res.total) { toast('금액을 먼저 입력해 주세요.'); return; }
    var canvas = buildReceiptCanvas(res);
    if (!canvas.toBlob) { toast('이 브라우저에서는 이미지 저장을 지원하지 않습니다.'); return; }
    canvas.toBlob(function (blob) {
      if (!blob) { toast('이미지를 만들지 못했습니다.'); return; }
      var name = fileName();
      var file = null;
      try { file = new File([blob], name, { type: 'image/png' }); } catch (e) {}
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: state.title || '엔빵 정산', text: receiptText(res) })
          .catch(function () { downloadBlob(blob, name); });
      } else {
        downloadBlob(blob, name);
      }
    }, 'image/png');
  });

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
    toast('정산 영수증 이미지를 저장했습니다.');
  }

  /* ───────── 시작 ───────── */
  load();
  renderAll();
  el('transferNote').innerHTML = state.opts.transfer === 'min'
    ? '주고받을 돈을 상계해 <b>이체 횟수를 가장 적게</b> 만듭니다.'
    : '차수마다 <b>그 차수의 결제자에게</b> 보냅니다. 사람은 늘지만 설명하기 쉽습니다.';

  // 테스트·디버그용 노출
  window.Nbbang = {
    compute: compute,
    computeRound: computeRound,
    defaults: defaultState,
    normalize: normalize,
    receiptText: function (st) { var keep = state; state = st || state; var t = receiptText(compute(state)); state = keep; return t; },
    getState: function () { return clone(state); },
    setState: function (s) { state = normalize(s); saveState(); renderAll(); },
    buildReceiptCanvas: buildReceiptCanvas
  };
})();
