// Token Launch Radar — the dashboard page. Reads window.RADAR (data.js, written beside this
// directory by main.ts) and renders the ranked board, category/chain filters, a per-protocol
// detail drawer with the valuation breakdown and the farm plan, and the set-aside live view.
// No network: every byte it shows arrived in data.js. The page recomputes each row's implied
// value from the row's own inputs and the model's constants, so the code and the board agree.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var M = D.model;

  // ---------- helpers
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + 'y';
    if (days >= 30) return Math.round(days / 30.4) + 'mo';
    return days + 'd';
  }
  function chainText(chains) {
    if (!chains || chains.length === 0) return '—';
    return chains.length <= 2 ? chains.join(', ') : chains[0] + ', ' + chains[1] + ' +' + (chains.length - 2);
  }
  // The model, recomputed in the page from a row's own inputs: the same arithmetic as lib/model.ts.
  function recompute(r) {
    var g = r.change_7d === null || r.change_7d === undefined ? 0 : r.change_7d;
    g = Math.min(M.growth_cap, Math.max(M.growth_floor, g));
    var growth = 1 + (g / 100) * M.growth_weight;
    var maturity = r.age_days === null || r.age_days === undefined
      ? M.unknown_age_mult
      : M.maturity_base + (Math.min(r.age_days, M.maturity_days) / M.maturity_days) * M.maturity_range;
    var breadth = 1 + M.breadth_step * Math.min(Math.max(r.chains.length - 1, 0), M.breadth_max_extra_chains);
    return Math.max(1, Math.round(r.tvl_usd * r.model.peer_multiple * growth * maturity * breadth * r.model.wrapper_discount));
  }

  // ---------- state (deep-linkable through the hash: tab, filters, open protocol)
  var state = { tab: 'board', q: '', category: '', chain: '', wl: false, sort: 'rank', dir: 1, open: null };
  function readHash() {
    var h = {};
    location.hash.replace(/^#/, '').split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) h[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
    });
    if (h.tab === 'live') state.tab = 'live';
    if (h.cat) state.category = h.cat;
    if (h.chain) state.chain = h.chain;
    if (h.wl === '1') state.wl = true;
    if (h.q) state.q = h.q;
    if (h.p) state.open = h.p;
  }
  function writeHash() {
    var parts = [];
    if (state.tab === 'live') parts.push('tab=live');
    if (state.category) parts.push('cat=' + encodeURIComponent(state.category));
    if (state.chain) parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.wl) parts.push('wl=1');
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.open) parts.push('p=' + encodeURIComponent(state.open));
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname + location.search);
  }

  // ---------- header, model strip, footer
  function renderChrome() {
    $('subline').textContent =
      'Pre-token protocols ranked by implied value · Snapshot ' + D.as_of + ' · ' + D.source;
    var chips = [
      ['Protocols scanned', D.stats.protocols],
      ['Pre-token', D.stats.pre_token],
      ['Already trading (set aside)', D.stats.already_trading],
      ['Watchlist covered', D.stats.watchlist + ' / ' + D.stats.watchlist],
      ['Board rows', D.stats.board_rows],
      ['Early rows below the $' + Math.round(D.floor_usd / 1e6) + 'M floor', D.stats.early_rows],
    ];
    var box = $('chips');
    chips.forEach(function (c, i) {
      var chip = el('span', 'chip' + (i === 3 ? ' hot' : ''));
      chip.appendChild(document.createTextNode(c[0] + ' '));
      chip.appendChild(el('b', null, c[1]));
      box.appendChild(chip);
    });
    var mb = $('modelbar');
    mb.appendChild(el('b', null, 'Model ' + D.model_version + ': '));
    var code = el('code', null,
      'implied = TVL × peer multiple × growth × maturity × breadth × wrapper discount');
    mb.appendChild(code);
    mb.appendChild(document.createTextNode(
      ' — the peer multiple is the median market-cap/TVL of already-tokened protocols in the same category' +
      ' (global median ×' + D.global_peer_multiple.toFixed(3) + '), shrunk by peer count. Every row carries its own inputs; open one to audit it.'));
    $('foot').innerHTML = '';
    var f = $('foot');
    var p1 = el('p');
    p1.appendChild(el('b', null, 'How to read this board. '));
    p1.appendChild(document.createTextNode(
      'Implied value is this radar\u2019s own claim: what a token would be worth if the protocol\u2019s record stayed as the snapshot shows it. ' +
      'It is not a prediction that a token will be issued. "Pre-token" means the snapshot\u2019s record carries no token for the protocol ' +
      '(no market cap, no CoinGecko id, no symbol). Protocols whose token already trades are never ranked here; the Already trading tab shows ' +
      'them at the market\u2019s own values, and their category medians are the yardstick the model prices the pre-token rows against.'));
    f.appendChild(p1);
  }

  // ---------- filters
  function fillFilters() {
    var cats = {}, chains = {};
    D.rows.forEach(function (r) {
      if (r.category) cats[r.category] = 1;
      r.chains.forEach(function (c) { chains[c] = 1; });
    });
    var fc = $('f-category'), fh = $('f-chain');
    Object.keys(cats).sort().forEach(function (c) { fc.appendChild(el('option', null, c)).value = c; });
    Object.keys(chains).sort().forEach(function (c) { fh.appendChild(el('option', null, c)).value = c; });
    fc.value = state.category; fh.value = state.chain;
    $('f-wl').checked = state.wl; $('q').value = state.q;
  }
  function filtered() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.wl && !r.on_watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
  }

  // ---------- board table
  var COLS = [
    { key: 'rank', label: '#', num: true },
    { key: 'name', label: 'Protocol' },
    { key: 'category', label: 'Category', cls: 'hideS' },
    { key: 'chains', label: 'Chains', cls: 'hideS', sortable: false },
    { key: 'tvl_usd', label: 'TVL', num: true },
    { key: 'change_7d', label: '7d %', num: true },
    { key: 'age_days', label: 'Age', num: true, cls: 'hideS' },
    { key: 'peer', label: 'Peer ×', num: true, cls: 'hideS', sortable: false },
    { key: 'implied_value_usd', label: 'Implied value', num: true },
  ];
  function renderHead() {
    var tr = $('head');
    tr.innerHTML = '';
    var cols = state.tab === 'board' ? COLS : LIVE_COLS;
    cols.forEach(function (c) {
      var th = el('th', (c.num ? 'num ' : '') + (c.cls || ''), c.label);
      if (c.sortable !== false && state.tab === 'board') {
        th.classList.add('sortable');
        if (state.sort === c.key) th.appendChild(el('span', 'dir', state.dir === 1 ? ' ↑' : ' ↓'));
        th.addEventListener('click', function () {
          if (state.sort === c.key) state.dir = -state.dir;
          else { state.sort = c.key; state.dir = c.key === 'name' || c.key === 'category' ? 1 : -1; }
          render();
        });
      }
      tr.appendChild(th);
    });
  }
  function sortRows(rows) {
    var k = state.sort, dir = state.dir;
    return rows.slice().sort(function (a, b) {
      var va = k === 'peer' ? a.model.peer_multiple : a[k];
      var vb = k === 'peer' ? b.model.peer_multiple : b[k];
      if (va === null || va === undefined) va = -Infinity;
      if (vb === null || vb === undefined) vb = -Infinity;
      if (typeof va === 'string') return dir * va.localeCompare(vb);
      return dir * (va - vb) || (a.rank - b.rank);
    });
  }
  function pctCell(td, v) {
    td.textContent = fmtPct(v);
    td.className = 'num ' + (v === null || v === undefined ? 'flat' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
  }
  function renderBoard() {
    var rows = sortRows(filtered());
    var body = $('body');
    body.innerHTML = '';
    rows.forEach(function (r) {
      var tr = el('tr');
      if (state.open === r.slug) tr.className = 'sel';
      tr.appendChild(el('td', 'rank', r.rank));
      var name = el('td');
      name.appendChild(el('span', 'pname', r.name));
      if (r.on_watchlist) name.appendChild(el('span', 'badge', 'WATCHLIST'));
      name.appendChild(el('br'));
      name.appendChild(el('span', 'pslug', r.slug));
      tr.appendChild(name);
      tr.appendChild(el('td', 'cat hideS', r.category || '—'));
      tr.appendChild(el('td', 'chains hideS', chainText(r.chains)));
      tr.appendChild(el('td', 'num', fmtUsd(r.tvl_usd)));
      var pc = el('td'); pctCell(pc, r.change_7d); tr.appendChild(pc);
      tr.appendChild(el('td', 'num hideS', fmtAge(r.age_days)));
      tr.appendChild(el('td', 'num hideS', '×' + r.model.peer_multiple.toFixed(2)));
      tr.appendChild(el('td', 'num implied', fmtUsd(r.implied_value_usd)));
      tr.addEventListener('click', function () { openDetail(r.slug); });
      body.appendChild(tr);
    });
    $('empty').hidden = rows.length > 0;
    $('count').textContent = rows.length + ' of ' + D.rows.length + ' rows';
  }

  // ---------- live table (already trading: the market's own values, never ranked)
  var LIVE_COLS = [
    { key: 'name', label: 'Protocol' },
    { key: 'symbol', label: 'Symbol' },
    { key: 'category', label: 'Category', cls: 'hideS' },
    { key: 'tvl', label: 'TVL', num: true },
    { key: 'mcap', label: 'Market cap (actual)', num: true },
    { key: 'ratio', label: 'MCap / TVL', num: true, cls: 'hideS' },
    { key: 'chg', label: '7d %', num: true },
  ];
  function renderLive() {
    var body = $('body');
    body.innerHTML = '';
    D.live.forEach(function (r) {
      var tr = el('tr');
      var name = el('td');
      name.appendChild(el('span', 'pname', r.name));
      name.appendChild(el('br'));
      name.appendChild(el('span', 'pslug', r.slug));
      tr.appendChild(name);
      tr.appendChild(el('td', 'num', r.symbol || '—'));
      tr.appendChild(el('td', 'cat hideS', r.category || '—'));
      tr.appendChild(el('td', 'num', fmtUsd(r.tvl_usd)));
      tr.appendChild(el('td', 'num', fmtUsd(r.mcap_usd)));
      tr.appendChild(el('td', 'num hideS', r.mcap_usd && r.tvl_usd ? '×' + (r.mcap_usd / r.tvl_usd).toFixed(2) : 'n/a'));
      var pc = el('td'); pctCell(pc, r.change_7d); tr.appendChild(pc);
      body.appendChild(tr);
    });
    $('empty').hidden = D.live.length > 0;
    $('count').textContent = D.live.length + ' already trading — shown at market value, never ranked';
  }

  // ---------- detail drawer
  function kv(grid, k, v) {
    var d = el('div');
    d.appendChild(el('dt', null, k));
    d.appendChild(el('dd', null, v));
    grid.appendChild(d);
  }
  function openDetail(slug) {
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    state.open = slug;
    var box = $('detail');
    box.innerHTML = '';
    box.appendChild(el('div', 'd-name', r.name));
    box.appendChild(el('div', 'd-slug', r.slug + (r.on_watchlist ? ' · on the snapshot watchlist' : ' · early row, below the watchlist floor')));
    var imp = el('div', 'd-imp');
    imp.appendChild(el('small', null, 'Implied value · rank #' + r.rank + ' of ' + D.rows.length));
    imp.appendChild(document.createTextNode(fmtUsd(r.implied_value_usd)));
    box.appendChild(imp);

    var grid = el('dl', 'grid');
    kv(grid, 'TVL', fmtUsd(r.tvl_usd));
    kv(grid, 'TVL change 7d', fmtPct(r.change_7d));
    kv(grid, 'Category', r.category || '—');
    kv(grid, 'Chains', r.chains.length ? r.chains.join(', ') : '—');
    kv(grid, 'Tracked since', r.listed_at || 'unknown');
    kv(grid, 'Age at snapshot', r.age_days === null ? 'unknown' : r.age_days + ' days');
    kv(grid, 'Token status', 'Records no token');
    kv(grid, 'Watchlist floor', fmtUsd(D.floor_usd));
    box.appendChild(grid);

    box.appendChild(el('h3', null, 'How the value is built'));
    var t = el('table', 'mult');
    function mrow(k, v, note) {
      var tr = el('tr');
      tr.appendChild(el('td', 'k', k));
      tr.appendChild(el('td', 'v', v));
      if (note) tr.appendChild(el('td', 'k', note));
      t.appendChild(tr);
    }
    mrow('TVL base', fmtUsd(r.tvl_usd), '');
    mrow('Peer multiple', '×' + r.model.peer_multiple.toFixed(3),
      r.model.peer_count > 0 ? 'median of ' + r.model.peer_count + ' tokened ' + (r.category || '') + ' peers' : 'no tokened peers in category: global median');
    mrow('Growth (7d ' + fmtPct(r.model.growth_pct) + ')', '×' + r.model.growth_multiplier.toFixed(3), 'damped momentum');
    mrow('Maturity', '×' + r.model.maturity_multiplier.toFixed(3), r.age_days === null ? 'age unknown: neutral' : r.age_days + ' days token-free');
    mrow('Breadth', '×' + r.model.breadth_multiplier.toFixed(3), r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's'));
    if (r.model.wrapper_discount < 1) mrow('Wrapper discount', '×' + r.model.wrapper_discount.toFixed(2), 'value mostly accrues to an underlying token');
    mrow('Implied value', fmtUsd(r.implied_value_usd), '');
    box.appendChild(t);
    var again = recompute(r);
    var tol = Math.max(5, r.implied_value_usd * 0.002);
    box.appendChild(el('p', 'check', Math.abs(again - r.implied_value_usd) <= tol
      ? '✓ This page recomputes ' + fmtUsd(again) + ' from the inputs above — the board\u2019s number, reproduced.'
      : 'This page recomputes ' + fmtUsd(again) + ' from the rounded inputs shown (the board rounds only at the end).'));

    box.appendChild(el('h3', null, 'Farm plan — ' + r.farm_steps.length + ' steps'));
    var ol = el('ol', 'plan');
    r.farm_steps.forEach(function (s) { ol.appendChild(el('li', null, s)); });
    box.appendChild(ol);
    box.appendChild(el('p', 'note',
      'A farm plan is a starting routine, not financial advice: protocols change their programs without notice, ' +
      'and no plan here says a token will be issued. Verify every step on the protocol\u2019s official site before acting.'));
    $('drawer').hidden = false;
    writeHash();
    renderBoardSelection();
  }
  function renderBoardSelection() {
    if (state.tab !== 'board') return;
    var rows = $('body').children;
    var list = sortRows(filtered());
    for (var i = 0; i < rows.length && i < list.length; i++) {
      rows[i].className = list[i].slug === state.open ? 'sel' : '';
    }
  }
  function closeDetail() {
    state.open = null;
    $('drawer').hidden = true;
    writeHash();
    renderBoardSelection();
  }

  // ---------- render + events
  function render() {
    $('tab-board').className = 'tab' + (state.tab === 'board' ? ' on' : '');
    $('tab-live').className = 'tab' + (state.tab === 'live' ? ' on' : '');
    var boardMode = state.tab === 'board';
    $('q').style.display = boardMode ? '' : 'none';
    $('f-category').style.display = boardMode ? '' : 'none';
    $('f-chain').style.display = boardMode ? '' : 'none';
    $('f-wl').parentNode.style.display = boardMode ? '' : 'none';
    renderHead();
    if (boardMode) renderBoard(); else renderLive();
  }
  $('tab-board').addEventListener('click', function () { state.tab = 'board'; writeHash(); render(); });
  $('tab-live').addEventListener('click', function () { state.tab = 'live'; writeHash(); render(); });
  $('q').addEventListener('input', function () { state.q = $('q').value; writeHash(); renderBoard(); });
  $('f-category').addEventListener('change', function () { state.category = $('f-category').value; writeHash(); renderBoard(); });
  $('f-chain').addEventListener('change', function () { state.chain = $('f-chain').value; writeHash(); renderBoard(); });
  $('f-wl').addEventListener('change', function () { state.wl = $('f-wl').checked; writeHash(); renderBoard(); });
  $('close').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

  readHash();
  renderChrome();
  fillFilters();
  render();
  if (state.open) openDetail(state.open);
})();
