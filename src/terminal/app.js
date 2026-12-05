/**
 * TK Pro Terminal — app.js
 * Shell of the terminal: multi-chart grid (1–16 charts), toolbars, symbol search,
 * interval / chart-type pickers, indicator & template dialogs, compare, analysis
 * overlays, drawing tools, sync & window linking, layouts, settings, notifications
 * and the hand-off of paper / replay trades to the journal (Supabase).
 * Side panels (watchlist, alerts, DOM, portfolio, tester, screener…) live in panels.js.
 */
(function () {
  'use strict';
  const K = window.TKCore, I = window.TKInd, F = window.TKFeed, CH = window.TKChart;

  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { console.warn('[terminal] storage', e); return false; } }
  };
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LAYOUTS = { 1: 'g1', '2h': 'g2h', '2v': 'g2v', 3: 'g3', 4: 'g4', 6: 'g6', 8: 'g8', 9: 'g9', 12: 'g12', 16: 'g16' };
  const LAYOUT_N = k => parseInt(k, 10);
  const INTERVALS = ['1s', '5s', '15s', '30s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1D', '3D', '1W', '1M', '100T', '500T', '1000T'];
  const QUICK = ['1m', '5m', '15m', '1h', '4h', '1D'];
  const DEFAULT_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'TONUSDT', 'TRXUSDT', 'DOTUSDT', 'LTCUSDT', 'BCHUSDT', 'NEARUSDT', 'APTUSDT'];
  const TOOLS = [['cursor', '⌖'], ['trend', '╱'], ['ray', '↗'], ['hline', '━'], ['hray', '⟶'], ['vline', '┃'], ['rect', '▭'], ['fib', 'ƒ'], ['text', 'T'], ['long', '⇡'], ['short', '⇣']];
  const DRAW_COLORS = ['#c9a96e', '#7fa7e8', '#8cc49a', '#d98a8a', '#b39ddb', '#e8e3dc'];
  const STATE_KEY = new URLSearchParams(location.search).has('popout') ? 'tkt_state_popout' : 'tkt_state';

  class App {
    constructor() {
      const jl = LS.get('tk_lang', null) || (() => { try { return localStorage.getItem('tk_lang'); } catch (_) { return null; } })();
      this.lang = LS.get('tkt_lang', null) || ({ ru: 'ru', uk: 'ru', en: 'en', cs: 'en' }[jl] || 'ru');
      this.settings = Object.assign({ webhookFmt: 'text', sound: true, browser: false, bars: 3000, replayCapital: 10000, replayRiskPct: 1, replaySlPct: 1, paperBalance: 10000, paperFee: 0.04, journalSync: true, riskGate: true, riskPct: 1, dayLossPct: 3, maxPositions: 3 }, LS.get('tkt_settings', {}));
      this.drawingsStore = LS.get('tkt_drawings', {});
      this.tool = 'cursor'; this.magnet = false; this.drawColor = DRAW_COLORS[0]; this.rr = 2;
      this.panes = []; this.active = null; this.maximized = null;
      const st = LS.get(STATE_KEY, null) || {};
      this.layout = LAYOUTS[st.layout] ? st.layout : '1';
      this.paneStates = Array.isArray(st.panes) && st.panes.length ? st.panes : [{ symbol: 'BTCUSDT', interval: '15m', indicators: [{ id: 'ema', params: { src: 'close', len: 21 } }, { id: 'rsi', params: { src: 'close', len: 14 } }] }];
      const sync = st.sync || {};
      this.syncSymbol = !!sync.symbol; this.syncInterval = !!sync.interval; this.syncCrosshair = sync.crosshair !== false; this.syncScroll = !!sync.scroll;
      this.linkGroup = new URLSearchParams(location.search).get('popout') || st.linkGroup || '';
      this.ui = Object.assign({ side: 'watchlist', dock: 'tester', dockOpen: true, sideOpen: true }, st.ui || {});
      this.activeIndex = st.active || 0;
      const hash = location.hash.replace('#', '');
      if (['forecast', 'official', 'options', 'rates', 'metals', 'stocks', 'autobot', 'tester', 'screener', 'trades', 'alertlog', 'calendar', 'news'].includes(hash)) { this.ui.dock = hash; this.ui.dockOpen = true; }
      if (['watchlist', 'alerts', 'dom', 'portfolio'].includes(hash)) { this.ui.side = hash; this.ui.sideOpen = true; }
      // phone layout shows one view at a time: chart, analysis panels (dock) or lists (side)
      this.mv = ['forecast', 'official', 'options', 'rates', 'metals', 'stocks', 'autobot', 'tester', 'screener', 'trades', 'alertlog', 'calendar', 'news'].includes(hash) ? 'dock' : ['watchlist', 'alerts', 'dom', 'portfolio'].includes(hash) ? 'side' : 'chart';
      this.winId = Math.random().toString(36).slice(2);
    }
    t(k) { const d = window.TK_I18N; return (d[this.lang] && d[this.lang][k]) || d.ru[k] || d.en[k] || k; }

    init() {
      document.documentElement.lang = this.lang;
      // terminal.html?symbol=XAUUSDT.P opens that symbol on the active chart (links from the courses)
      const qsym = new URLSearchParams(location.search).get('symbol');
      if (qsym && /^[A-Z0-9]{2,20}(\.P)?$/i.test(qsym) && this.paneStates[this.activeIndex]) this.paneStates[this.activeIndex].symbol = qsym.toUpperCase();
      this.buildChrome();
      this.applyLayout(this.layout, true);
      F.startHub('spot');
      if (this.paneStates.some(s => /\.P\b/i.test(s.symbol || ''))) F.startHub('futures');
      try { this.bc = new BroadcastChannel('tk-terminal'); this.bc.onmessage = e => this.onBroadcast(e.data); } catch (_) { this.bc = null; }
      document.addEventListener('keydown', e => this.onKey(e));
      window.addEventListener('beforeunload', () => this.persist(true));
      F.streams.spot.listeners.add(s => this.netStatus(s));
      if (window.TKPanels) this.panels = new window.TKPanels(this);
      if (window.TKCommand) this.cmd = new window.TKCommand.CommandLine(this);
      if (window.TKGuide) this.guide = new window.TKGuide(this);
      this.applyI18n();
      this.applyUi();
    }

    /* ---------- chrome ---------- */
    buildChrome() {
      const t = k => this.t(k);
      $('#tkIntervals').innerHTML = QUICK.map(iv => '<button type="button" data-iv="' + iv + '">' + iv.replace('h', 'H') + '</button>').join('') +
        '<select id="tkIvMore" title="' + t('interval') + '"><option value="">⋯</option>' + INTERVALS.map(iv => '<option value="' + iv + '">' + iv + '</option>').join('') + '</select>' +
        '<input id="tkIvCustom" placeholder="7m" title="' + esc(t('custom_iv')) + '" maxlength="7">';
      $('#tkIntervals').addEventListener('click', e => { const b = e.target.closest('[data-iv]'); if (b) this.setInterval(b.dataset.iv); });
      $('#tkIvMore').addEventListener('change', e => { if (e.target.value) this.setInterval(e.target.value); e.target.value = ''; });
      $('#tkIvCustom').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.value.trim()) { this.setInterval(e.target.value.trim()); e.target.value = ''; e.target.blur(); } });
      $('#tkType').innerHTML = CH.TYPE_LIST.map(tp => '<option value="' + tp + '">' + esc(t('type_' + tp)) + '</option>').join('');
      $('#tkType').addEventListener('change', e => this.setType(e.target.value));
      $('#tkTypeOpts').addEventListener('click', () => this.typeOptionsDialog());
      $('#tkSymbol').addEventListener('click', () => this.openSymbolSearch(this.active));
      $('#tkIndicators').addEventListener('click', () => this.indicatorsDialog());
      $('#tkCompare').addEventListener('click', () => this.compareDialog());
      $('#tkAnalysis').addEventListener('click', e => this.analysisMenu(e.currentTarget));
      $('#tkReplay').addEventListener('click', () => this.toggleReplay());
      $('#tkAlert').addEventListener('click', () => this.panels && this.panels.alertDialog());
      $('#tkLayout').innerHTML = Object.keys(LAYOUTS).sort((a, b) => LAYOUT_N(a) - LAYOUT_N(b) || a.localeCompare(b)).map(k => '<option value="' + k + '">' + ({ '2h': '2 ⇆', '2v': '2 ⇅' }[k] || k) + ' ⊞</option>').join('');
      $('#tkLayout').addEventListener('change', e => this.applyLayout(e.target.value));
      $('#tkSync').addEventListener('click', e => this.syncMenu(e.currentTarget));
      $('#tkLayouts').addEventListener('click', () => this.layoutsDialog());
      $('#tkShot').addEventListener('click', e => this.shotMenu(e.currentTarget));
      // the toolbar scrolls sideways when it does not fit: the mouse wheel scrolls it, the edge fades
      const bar = document.querySelector('.tk-top');
      bar.addEventListener('wheel', e => { if (bar.scrollWidth > bar.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.target.closest('select')) { bar.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
      $('#tkCSV').addEventListener('click', () => { if (!this.active || !this.active.display) return; const r = this.active.exportCSV(); this.download(r.name, r.csv, 'text/csv'); });
      $('#tkPopout').addEventListener('click', () => this.popout());
      $('#tkFull').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); });
      $('#tkSettings').addEventListener('click', () => this.settingsDialog());
      $('#tkLang').value = this.lang;
      $('#tkLang').addEventListener('change', e => { LS.set('tkt_lang', e.target.value); this.persist(true); location.reload(); });
      $('#tkSideToggle').addEventListener('click', () => { if (this.isPhone()) { this.setMv(this.mv === 'side' ? 'chart' : 'side'); return; } this.ui.sideOpen = !this.ui.sideOpen; this.applyUi(); });
      document.querySelectorAll('[data-mv]').forEach(b => b.addEventListener('click', () => this.setMv(b.dataset.mv)));
      // toolbar on phones scrolls sideways: fade the edge while more buttons are hidden
      const top = document.querySelector('.tk-top'), more = () => top.classList.toggle('more', top.scrollLeft + top.clientWidth < top.scrollWidth - 4);
      top.addEventListener('scroll', more, { passive: true }); window.addEventListener('resize', more); setTimeout(more, 300);
      this.setMv(this.mv, true);
      // drawing toolbar
      const tools = $('#tkTools');
      tools.innerHTML = TOOLS.map(([k, ic]) => '<button type="button" data-tool="' + k + '" title="' + esc(t('tool_' + k)) + '">' + ic + '</button>').join('') +
        '<span class="sep"></span><button type="button" id="tkMagnet" title="' + esc(t('magnet')) + '">⊙</button>' +
        '<button type="button" id="tkColor" title="' + esc(t('color')) + '"><span class="sw"></span></button>' +
        '<button type="button" id="tkRR" title="' + esc(t('rr')) + '">2R</button>' +
        '<button type="button" id="tkDelSel" title="' + esc(t('delete_selected')) + '">⌫</button>' +
        '<button type="button" id="tkClearDraw" title="' + esc(t('clear_drawings')) + '">🗑</button>';
      tools.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.tool) this.setTool(b.dataset.tool);
        else if (b.id === 'tkMagnet') { this.magnet = !this.magnet; b.classList.toggle('on', this.magnet); }
        else if (b.id === 'tkColor') { this.drawColor = DRAW_COLORS[(DRAW_COLORS.indexOf(this.drawColor) + 1) % DRAW_COLORS.length]; this.paintColor(); }
        else if (b.id === 'tkRR') { this.rr = { 1: 1.5, 1.5: 2, 2: 3, 3: 4, 4: 1 }[this.rr] || 2; b.textContent = this.rr + 'R'; }
        else if (b.id === 'tkDelSel') { if (this.active) this.active.deleteSelected(); }
        else if (b.id === 'tkClearDraw') { if (this.active && confirm(this.t('clear_drawings') + '?')) { this.active.clearDrawings(); this.toast(this.t('drawings_cleared')); } }
      });
      this.paintColor();
      this.setTool('cursor');
      // side & dock tabs
      document.querySelectorAll('[data-side-tab]').forEach(b => b.addEventListener('click', () => { this.ui.side = b.dataset.sideTab; this.ui.sideOpen = true; this.applyUi(); }));
      document.querySelectorAll('[data-dock-tab]').forEach(b => b.addEventListener('click', () => { this.ui.dock = b.dataset.dockTab; this.ui.dockOpen = true; this.applyUi(); if (this.isPhone() && this.mv !== 'dock') this.setMv('dock'); }));
      $('#tkDockToggle').addEventListener('click', () => { this.ui.dockOpen = !this.ui.dockOpen; this.applyUi(); });
      this.applyUi();
    }
    applyI18n() {
      document.querySelectorAll('[data-t]').forEach(el => { el.textContent = this.t(el.dataset.t); });
      document.querySelectorAll('[data-tt]').forEach(el => { el.title = this.t(el.dataset.tt); el.setAttribute('aria-label', this.t(el.dataset.tt)); });
    }
    paintColor() { const sw = $('#tkColor .sw'); if (sw) sw.style.background = this.drawColor; }
    applyUi() {
      document.querySelectorAll('[data-side-tab]').forEach(b => b.classList.toggle('on', b.dataset.sideTab === this.ui.side));
      document.querySelectorAll('[data-side-panel]').forEach(p => { p.hidden = p.dataset.sidePanel !== this.ui.side; });
      document.querySelectorAll('[data-dock-tab]').forEach(b => b.classList.toggle('on', b.dataset.dockTab === this.ui.dock));
      document.querySelectorAll('[data-dock-panel]').forEach(p => { p.hidden = p.dataset.dockPanel !== this.ui.dock; });
      document.body.classList.toggle('dock-closed', !this.ui.dockOpen);
      document.body.classList.toggle('side-closed', !this.ui.sideOpen);
      if (this.panels) this.panels.onTab(this.ui.side, this.ui.dock);
      if (this.guide) this.guide.update();
      this.persist();
    }

    /* ---------- layout ---------- */
    applyLayout(key, initial) {
      this.layout = key;
      $('#tkLayout').value = key;
      const grid = $('#tkGrid');
      grid.className = 'tk-grid ' + LAYOUTS[key];
      const n = LAYOUT_N(key);
      if (!initial) this.paneStates = this.panes.map(p => p.serialize());
      while (this.panes.length > n) this.panes.pop().destroy();
      for (let i = this.panes.length; i < n; i++) {
        const used = new Set(this.panes.map(p => p.state.symbol));
        const st = this.paneStates[i] || { symbol: DEFAULT_SYMBOLS.find(s => !used.has(s)) || 'BTCUSDT', interval: (this.active && this.active.state.interval) || '15m' };
        if (!st.bars) st.bars = this.settings.bars;
        st.indicators = (st.indicators || []).map(ind => Object.assign({ uid: CH.newUid(), params: {} }, ind, { params: Object.assign(I.defaults(I.byId[ind.id] || { inputs: [] }), ind.params || {}) })).filter(ind => I.byId[ind.id]);
        const pane = new CH.ChartPane(grid, this, st);
        this.panes.push(pane);
        pane.load();
      }
      this.setActive(this.panes[Math.min(this.activeIndex, this.panes.length - 1)] || this.panes[0]);
      this.maximized = null; grid.classList.remove('has-max');
      this.persist();
    }
    setActive(pane) {
      if (!pane || this.active === pane) { if (pane) this.refreshToolbar(); return; }
      if (this.active) this.active.root.classList.remove('active');
      this.active = pane; pane.root.classList.add('active');
      this.activeIndex = this.panes.indexOf(pane);
      pane.setToolMode(this.tool);
      this.refreshToolbar();
      if (this.panels) this.panels.onActive(pane);
    }
    refreshToolbar() {
      const p = this.active; if (!p) return;
      $('#tkSymbol').textContent = p.ds ? p.ds.key : p.state.symbol;
      $('#tkType').value = p.state.type;
      document.querySelectorAll('#tkIntervals [data-iv]').forEach(b => b.classList.toggle('on', b.dataset.iv.toLowerCase() === String(p.state.interval).toLowerCase()));
      $('#tkReplay').classList.toggle('on', p.replay.active);
      document.title = (p.ds ? p.ds.key : p.state.symbol) + ' · ' + this.t('title');
    }
    toggleMaximize(pane) {
      const grid = $('#tkGrid');
      if (this.maximized === pane) { this.maximized = null; grid.classList.remove('has-max'); pane.root.classList.remove('max'); }
      else { if (this.maximized) this.maximized.root.classList.remove('max'); this.maximized = pane; grid.classList.add('has-max'); pane.root.classList.add('max'); }
    }
    onPaneLoaded(pane) { if (pane === this.active) this.refreshToolbar(); if (pane.ds && pane.ds.market === 'futures') F.startHub('futures'); if (this.panels) this.panels.onPaneLoaded(pane); }
    onPaneTick(pane) { if (this.panels && pane === this.active) this.panels.onActiveTick(pane); }

    isPhone() { return window.matchMedia('(max-width: 900px)').matches; }
    setMv(mv, initial) {
      this.mv = mv;
      document.body.dataset.mv = mv;
      document.querySelectorAll('[data-mv]').forEach(b => b.classList.toggle('on', b.dataset.mv === mv));
      if (mv === 'dock' && !this.ui.dockOpen) { this.ui.dockOpen = true; if (!initial) this.applyUi(); }
      if (!initial) {
        window.scrollTo(0, 0);
        if (mv === 'dock' && this.panels) this.panels.onTab(this.ui.side, this.ui.dock);
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); // charts re-measure after being shown
      }
    }

    /* ---------- symbol / interval / type ---------- */
    setSymbol(sym, pane, fromBroadcast) {
      pane = pane || this.active; if (!pane || !sym) return;
      const raw = String(sym).trim();
      const targets = this.syncSymbol && pane.state.link ? this.panes.filter(p => p.state.link) : [pane];
      for (const p of targets) { p.state.symbol = raw; p.selected = null; p.load(); }
      if (!fromBroadcast && this.isPhone() && this.mv !== 'chart') this.setMv('chart');
      if (!fromBroadcast && this.bc && this.linkGroup) this.bc.postMessage({ type: 'symbol', group: this.linkGroup, symbol: raw, from: this.winId });
      this.refreshToolbar(); this.persist();
    }
    setInterval(iv) {
      const pane = this.active; if (!pane) return;
      try { K.parseInterval(iv, /\.P\b/i.test(pane.state.symbol) ? 'futures' : 'spot'); }
      catch (e) { this.toast(this.t('err_' + e.message)); return; }
      const targets = this.syncInterval && pane.state.link ? this.panes.filter(p => p.state.link) : [pane];
      for (const p of targets) { p.state.interval = iv; p.load(); }
      this.refreshToolbar(); this.persist();
    }
    setType(type) {
      const p = this.active; if (!p) return;
      p.state.type = type;
      if (p.ds && p.ds.bars.length) { p.buildMain(); p.render(true); p.rebuildIndicators(); p.chart.timeScale().scrollToRealTime(); }
      p.root.querySelector('.tk-pane-iv').textContent = (p.ds ? p.ds.iv.label : p.state.interval) + ' · ' + this.t('type_' + type);
      this.persist();
    }
    typeOptionsDialog() {
      const p = this.active; if (!p) return;
      const o = p.state.typeOpts || {};
      const body = '<label>' + this.t('box_size') + '<input type="number" step="any" min="0" name="box" value="' + esc(o.box || '') + '"></label>' +
        '<label>' + this.t('reversal') + '<input type="number" min="1" max="10" name="reversal" value="' + esc(o.reversal || 3) + '"></label>' +
        '<label>' + this.t('lb_lines') + '<input type="number" min="1" max="10" name="lines" value="' + esc(o.lines || 3) + '"></label>' +
        '<label>' + this.t('kagi_rev') + '<input type="number" step="any" min="0.01" name="kagi" value="' + esc(o.kagi || 1) + '"></label>';
      this.modal(this.t('chart_type') + ' — ' + this.t('type_' + p.state.type), body, [[this.t('save'), f => { p.state.typeOpts = { box: +f.box.value || null, reversal: +f.reversal.value || 3, lines: +f.lines.value || 3, kagi: +f.kagi.value || 1, kagiPct: true }; this.setType(p.state.type); return true; }]]);
    }
    openSymbolSearch(pane) {
      pane = pane || this.active; if (!pane) return;
      this.setActive(pane);
      const box = this.modal(this.t('symbol'), '<div class="tk-seg" data-mk><button type="button" data-m="spot" class="on">' + this.t('market_spot') + '</button><button type="button" data-m="futures">' + this.t('market_futures') + '</button>' + (window.TKStocks ? '<button type="button" data-m="stocks">🇺🇸 ' + this.t('tab_stocks') + '</button>' : '') + '</div>' +
        '<input name="q" autocomplete="off" placeholder="BTCUSDT · ETHUSDT.P · BTCUSDT/ETHUSDT" value="' + esc(pane.state.symbol) + '"><p class="tk-hint">' + esc(this.t('formula_hint')) + '</p><div class="tk-symlist"></div>', []);
      const input = box.querySelector('[name=q]'), list = box.querySelector('.tk-symlist');
      const stocks = this.panels && this.panels.stocks, ST = window.TKStocks;
      let market = stocks && ST.isStockKey(pane.state.symbol, stocks.symbols) ? 'stocks' : /\.P\b/i.test(pane.state.symbol) ? 'futures' : 'spot';
      const hubOf = m => (m === 'stocks' ? 'futures' : m);
      F.startHub(hubOf(market));
      const draw = () => {
        box.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', b.dataset.m === market));
        const q = input.value.trim().toUpperCase().replace(/\.P$/, '');
        const only = market === 'stocks' ? new Set(stocks ? stocks.symbols : []) : null;
        const name = r => (only && ST.NAMES[ST.baseOf(r.symbol)] || '').toUpperCase();
        const rows = [...F.hub[hubOf(market)].values()].filter(r => (!only || only.has(r.symbol)) && (!q || K.isFormula(q) || r.symbol.includes(q) || (only && name(r).includes(q)))).sort((a, b) => (b.symbol === q) - (a.symbol === q) || b.quoteVolume - a.quoteVolume).slice(0, 80);
        list.innerHTML = (K.isFormula(q) ? '<button type="button" data-s="' + esc(input.value.trim()) + '"><b>ƒ ' + esc(input.value.trim()) + '</b><span>spread</span></button>' : '') +
          rows.map(r => '<button type="button" data-s="' + esc(market !== 'spot' ? r.symbol + '.P' : r.symbol) + '"><b>' + esc(r.symbol) + (market !== 'spot' ? '<small>.P</small>' : '') + (only && ST.NAMES[ST.baseOf(r.symbol)] ? ' <small class="muted">' + esc(ST.NAMES[ST.baseOf(r.symbol)]) + '</small>' : '') + '</b><span>' + K.fmtPrice(r.last) + '</span><i class="' + (r.changePct >= 0 ? 'up' : 'down') + '">' + K.fmtPct(r.changePct) + '</i><em>' + K.fmtCompact(r.quoteVolume) + '</em></button>').join('');
      };
      box.querySelector('[data-mk]').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; market = b.dataset.m; F.startHub(hubOf(market)); if (market === 'stocks' && stocks && !stocks.symbols.length) stocks.refresh().then(draw); draw(); setTimeout(draw, 1500); });
      input.addEventListener('input', draw);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { const v = input.value.trim(); if (v) { this.closeModal(); this.setSymbol(market !== 'spot' && !/\.P\b/i.test(v) && !K.isFormula(v) ? (market === 'stocks' && !/USDT$/i.test(v) ? v + 'USDT' : v) + '.P' : v, pane); } } });
      list.addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (b) { this.closeModal(); this.setSymbol(b.dataset.s, pane); } });
      draw(); setTimeout(draw, 1200);
      input.select(); input.focus();
    }

    /* ---------- indicators ---------- */
    indicatorsDialog() {
      const p = this.active; if (!p) return;
      const groups = [['Trend / overlays', d => d.overlay], ['Oscillators', d => !d.overlay && !['obv', 'cmf', 'vol', 'delta', 'cvd', 'mfi'].includes(d.id) && !d.script], ['Volume', d => ['obv', 'cmf', 'vol', 'delta', 'cvd', 'mfi'].includes(d.id)], ['Custom', d => d.script]];
      const body = '<input name="q" placeholder="' + esc(this.t('search')) + '" autocomplete="off"><div class="tk-cols"><div class="tk-indlist"></div><div><h4>' + this.t('on_chart') + '</h4><div class="tk-onchart"></div><h4>' + this.t('templates') + '</h4><div class="tk-templates"></div></div></div>';
      const box = this.modal(this.t('indicators'), body, [], 'wide');
      const draw = () => {
        const q = box.querySelector('[name=q]').value.trim().toLowerCase();
        box.querySelector('.tk-indlist').innerHTML = groups.map(([g, f]) => {
          const items = I.REGISTRY.filter(f).filter(d => !q || d.name.toLowerCase().includes(q) || d.id.includes(q));
          return items.length ? '<h4>' + g + '</h4>' + items.map(d => '<button type="button" data-add="' + d.id + '">' + esc(d.name) + '</button>').join('') : '';
        }).join('');
        box.querySelector('.tk-onchart').innerHTML = p.state.indicators.map(ind => '<div class="tk-row"><span>' + esc(I.byId[ind.id].name) + (ind.tf ? ' [' + esc(ind.tf) + ']' : '') + '</span><button type="button" data-edit="' + ind.uid + '">⚙</button><button type="button" data-rm="' + ind.uid + '">✕</button></div>').join('') || '<p class="tk-hint">—</p>';
        const tpl = LS.get('tkt_templates', {});
        box.querySelector('.tk-templates').innerHTML = Object.keys(tpl).map(n => '<div class="tk-row"><span>' + esc(n) + ' <small>(' + tpl[n].length + ')</small></span><button type="button" data-tpl="' + esc(n) + '">' + this.t('apply') + '</button><button type="button" data-tpl-rm="' + esc(n) + '">✕</button></div>').join('') + '<button type="button" data-tpl-save>' + this.t('save_template') + '</button>';
      };
      box.addEventListener('input', draw);
      box.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.add) { const ind = p.addIndicator(b.dataset.add); if (ind && I.byId[ind.id].script) { this.closeModal(); this.indicatorSettings(p, ind.uid); return; } }
        else if (b.dataset.edit) { this.closeModal(); this.indicatorSettings(p, b.dataset.edit); return; }
        else if (b.dataset.rm) p.removeIndicator(b.dataset.rm);
        else if (b.dataset.tpl) { const set = LS.get('tkt_templates', {})[b.dataset.tpl] || []; p.state.indicators = set.map(x => Object.assign({}, x, { uid: CH.newUid() })); p.rebuildIndicators(); p.reloadAux(); this.persist(); }
        else if (b.dataset.tplRm != null && b.hasAttribute('data-tpl-rm')) { const tpl = LS.get('tkt_templates', {}); delete tpl[b.dataset.tplRm]; LS.set('tkt_templates', tpl); }
        else if (b.hasAttribute('data-tpl-save')) { const n = prompt(this.t('template_name'), ''); if (n) { const tpl = LS.get('tkt_templates', {}); tpl[n.slice(0, 60)] = p.state.indicators.map(i => ({ id: i.id, params: i.params, tf: i.tf, hidden: false, colors: i.colors })); LS.set('tkt_templates', tpl); this.toast(this.t('saved')); } }
        else return;
        draw();
      });
      draw();
      box.querySelector('[name=q]').focus();
    }
    indicatorSettings(p, uid) {
      const ind = p.state.indicators.find(i => i.uid === uid); if (!ind) return;
      const def = I.byId[ind.id];
      const sources = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume'].map(s => ({ value: s, label: s })).concat(p.indicatorSources(uid));
      let body = '';
      for (const inp of def.inputs) {
        const v = ind.params[inp.k];
        if (inp.t === 'source') body += '<label>' + this.t('source') + ' (' + inp.k + ')<select name="p_' + inp.k + '">' + sources.map(s => '<option value="' + esc(s.value) + '"' + (s.value === v ? ' selected' : '') + '>' + esc(s.label) + '</option>').join('') + '</select></label>';
        else if (inp.t === 'select') body += '<label>' + inp.k + '<select name="p_' + inp.k + '">' + inp.o.map(o => '<option' + (o === v ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select></label>';
        else if (inp.t === 'code') body += '<label>TKScript<textarea name="p_' + inp.k + '" rows="9" spellcheck="false">' + esc(v) + '</textarea></label><details><summary>' + this.t('script_help') + '</summary><p class="tk-hint mono">' + esc(I.SCRIPT_HELP) + '</p></details>';
        else body += '<label>' + inp.k + '<input type="number" step="' + (inp.t === 'int' ? 1 : 'any') + '" name="p_' + inp.k + '" value="' + esc(v) + '"></label>';
      }
      body += '<label>' + this.t('timeframe_mtf') + '<select name="tf"><option value="">' + this.t('same_tf') + '</option>' + ['5m', '15m', '1h', '4h', '1D', '1W'].map(tf => '<option' + (tf === ind.tf ? ' selected' : '') + '>' + tf + '</option>').join('') + '</select></label>';
      if (!def.script) body += '<div class="tk-colors">' + def.outputs.map(o => '<label>' + o.k + '<input type="color" name="c_' + o.k + '" value="' + ((ind.colors && ind.colors[o.k]) || o.c) + '"></label>').join('') + '</div>';
      body += '<p class="tk-err" hidden></p>';
      this.modal(def.name, body, [[this.t('save'), f => {
        const params = {};
        for (const inp of def.inputs) { const el = f['p_' + inp.k]; params[inp.k] = inp.t === 'int' || inp.t === 'float' ? +el.value : el.value; }
        if (def.script) {
          try { I.runScript(params.code, I.context(p.display ? p.display.bars.slice(-300) : [])); }
          catch (e) { const er = f.closest('.tk-modal-box').querySelector('.tk-err'); er.hidden = false; er.textContent = e.message; return false; }
        }
        const colors = {}; if (!def.script) for (const o of def.outputs) colors[o.k] = f['c_' + o.k].value;
        p.updateIndicator(uid, { params, tf: f.tf.value, colors });
        return true;
      }]], def.script ? 'wide' : '');
    }
    compareDialog() {
      const p = this.active; if (!p) return;
      const body = '<p class="tk-hint">' + this.t('compare_hint') + '</p><div class="tk-row"><input name="sym" placeholder="ETHUSDT"><button type="button" data-addc>' + this.t('compare_add') + '</button></div><div class="tk-clist"></div>';
      const box = this.modal(this.t('compare'), body, []);
      const draw = () => { box.querySelector('.tk-clist').innerHTML = (p.state.compare || []).map(s => '<div class="tk-row"><span>' + esc(s) + '</span><button type="button" data-rmc="' + esc(s) + '">✕</button></div>').join(''); };
      const add = () => { const v = K.parseSymbol(box.querySelector('[name=sym]').value).key; if (!v || (p.state.compare || []).includes(v) || (p.state.compare || []).length >= 5) return; p.state.compare = (p.state.compare || []).concat(v); p.loadCompare(); this.persist(); box.querySelector('[name=sym]').value = ''; draw(); };
      box.querySelector('[data-addc]').addEventListener('click', add);
      box.querySelector('[name=sym]').addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
      box.addEventListener('click', e => { const b = e.target.closest('[data-rmc]'); if (b) { p.state.compare = p.state.compare.filter(s => s !== b.dataset.rmc); p.loadCompare(); this.persist(); draw(); } });
      draw();
    }
    analysisMenu(anchor) {
      const p = this.active; if (!p) return;
      const ov = p.state.overlays;
      const chk = (k, label) => '<label class="tk-chk"><input type="checkbox" data-ov="' + k + '"' + (ov[k] ? ' checked' : '') + '> ' + esc(this.t(label)) + '</label>';
      const html = chk('volume', 'ov_volume') + chk('vp', 'ov_vp') + '<label class="tk-sub">' + this.t('ov_vp_rows') + ' <input type="number" min="8" max="120" data-vprows value="' + (ov.vpRows || 24) + '"></label>' +
        chk('tpo', 'ov_tpo') + chk('footprint', 'ov_footprint') + chk('candles', 'ov_candles') + chk('patterns', 'ov_patterns') + chk('autofib', 'ov_autofib') + chk('levels', 'ov_levels') + '<label class="tk-sub">' + this.t('ov_levels_n') + ' <input type="number" min="1" max="10" data-levelsn value="' + (ov.levelsN || 4) + '"></label>' +
        '<p class="tk-hint">' + esc(this.t('heuristic_note')) + '</p><h4>' + this.t('scale') + '</h4><div class="tk-seg">' + ['normal', 'log', 'percent', 'indexed'].map(s => '<button type="button" data-scale="' + s + '"' + (p.state.scale === s ? ' class="on"' : '') + '>' + this.t('scale_' + s) + '</button>').join('') + '</div>';
      const pop = this.popover(anchor, html);
      pop.addEventListener('change', e => {
        if (e.target.dataset.ov) p.setOverlay(e.target.dataset.ov, e.target.checked);
        if (e.target.hasAttribute('data-levelsn')) { ov.levelsN = Math.max(1, Math.min(10, +e.target.value || 4)); p.refreshAnalysis(); this.persist(); }
        if (e.target.hasAttribute('data-vprows')) { ov.vpRows = Math.max(8, Math.min(120, +e.target.value || 24)); p.vpKey = null; p.overlay.refresh(); this.persist(); }
      });
      pop.addEventListener('click', e => { const b = e.target.closest('[data-scale]'); if (!b) return; p.state.scale = b.dataset.scale; p.applyScale(); pop.querySelectorAll('[data-scale]').forEach(x => x.classList.toggle('on', x === b)); this.persist(); });
    }
    syncMenu(anchor) {
      const chk = (k, label) => '<label class="tk-chk"><input type="checkbox" data-sync="' + k + '"' + (this[k] ? ' checked' : '') + '> ' + esc(this.t(label)) + '</label>';
      const html = chk('syncSymbol', 'sync_symbol') + chk('syncInterval', 'sync_interval') + chk('syncCrosshair', 'sync_crosshair') + chk('syncScroll', 'sync_scroll') +
        '<h4>' + this.t('link_group') + '</h4><div class="tk-seg">' + [['', this.t('none')], ['red', '●'], ['green', '●'], ['blue', '●'], ['gold', '●']].map(([g, l]) => '<button type="button" data-group="' + g + '" class="grp-' + (g || 'none') + (this.linkGroup === g ? ' on' : '') + '">' + l + '</button>').join('') + '</div><p class="tk-hint">' + esc(this.t('popout_note')) + '</p>';
      const pop = this.popover(anchor, html);
      pop.addEventListener('change', e => { const k = e.target.dataset.sync; if (k) { this[k] = e.target.checked; this.persist(); } });
      pop.addEventListener('click', e => { const b = e.target.closest('[data-group]'); if (!b) return; this.linkGroup = b.dataset.group; pop.querySelectorAll('[data-group]').forEach(x => x.classList.toggle('on', x === b)); $('#tkSync').dataset.group = this.linkGroup; this.persist(); });
    }

    /* ---------- crosshair / scroll sync, window linking ---------- */
    broadcastCrosshair(from, t) { for (const p of this.panes) if (p !== from && p.state.link) p.showCrosshairAt(t); }
    syncTimeRange(from) {
      const r = from.chart.timeScale().getVisibleRange(); if (!r) return;
      this.syncingScroll = true;
      for (const p of this.panes) if (p !== from && p.state.link && p.display && !p.display.synthetic) { try { p.chart.timeScale().setVisibleRange(r); } catch (_) { /* outside data */ } }
      setTimeout(() => { this.syncingScroll = false; }, 50);
    }
    onBroadcast(msg) {
      if (!msg || msg.from === this.winId) return;
      if (msg.type === 'symbol' && this.linkGroup && msg.group === this.linkGroup) this.setSymbol(msg.symbol, this.active, true);
    }
    popout() {
      const g = this.linkGroup || 'red';
      if (!this.linkGroup) { this.linkGroup = g; $('#tkSync').dataset.group = g; this.persist(); }
      window.open(location.pathname + '?popout=' + encodeURIComponent(g), '_blank', 'width=1280,height=820');
    }

    /* ---------- drawing tools ---------- */
    setTool(tool) {
      this.tool = tool;
      document.querySelectorAll('#tkTools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
      for (const p of this.panes) { if (p !== this.active && tool !== 'cursor') p.setToolMode('cursor'); }
      if (this.active) this.active.setToolMode(tool);
    }
    drawingDone() { this.setTool('cursor'); }
    getDrawings(key) { return (this.drawingsStore[key] || []).slice(); }
    saveDrawings(key, list) { this.drawingsStore[key] = list; LS.set('tkt_drawings', this.drawingsStore); for (const p of this.panes) if (p.key === key) p.overlay.refresh(); }

    /* ---------- replay ---------- */
    toggleReplay() {
      const p = this.active; if (!p || !p.ds || !p.ds.bars.length) return;
      if (p.replay.active) p.exitReplay(); else p.pickReplayStart();
      this.refreshToolbar();
    }
    onReplayTrade(pane) { if (this.panels) this.panels.renderTrades(); }

    /* ---------- keyboard ---------- */
    onKey(e) {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName);
      if (e.key === 'Escape') { if (!$('#tkModal').hidden) this.closeModal(); else if (!$('#tkPop').hidden) this.closePopover(); else this.setTool('cursor'); return; }
      if (typing) return;
      const p = this.active;
      if ((e.key === 'Delete' || e.key === 'Backspace') && p && p.deleteSelected()) { e.preventDefault(); return; }
      if (p && p.replay.active) {
        if (e.key === ' ') { e.preventDefault(); p.replayPlay(); return; }
        if (e.key === 'ArrowRight' && e.shiftKey) { e.preventDefault(); p.replayStep(1); return; }
      }
      if (e.altKey) {
        const map = { t: 'trend', h: 'hline', v: 'vline', f: 'fib', r: null, a: null, i: null };
        const k = e.key.toLowerCase();
        if (k === 'r') { e.preventDefault(); this.toggleReplay(); }
        else if (k === 's') { e.preventDefault(); this.screenshot('save'); }
        else if (k === 'a') { e.preventDefault(); if (this.panels) this.panels.alertDialog(); }
        else if (k === 'i') { e.preventDefault(); this.indicatorsDialog(); }
        else if (map[k]) { e.preventDefault(); this.setTool(map[k]); }
        return;
      }
      if (/^[a-z0-9]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && p) { this.openSymbolSearch(p); const q = $('#tkModal [name=q]'); if (q) { q.value = e.key.toUpperCase(); q.dispatchEvent(new Event('input')); } e.preventDefault(); }
    }

    /* ---------- layouts & persistence ---------- */
    snapshot() {
      return { layout: this.layout, panes: this.panes.map(p => p.serialize()), active: this.activeIndex, sync: { symbol: this.syncSymbol, interval: this.syncInterval, crosshair: this.syncCrosshair, scroll: this.syncScroll }, linkGroup: this.linkGroup, ui: this.ui };
    }
    persist(now) {
      clearTimeout(this.persistT);
      const run = () => { if (this.panes.length) LS.set(STATE_KEY, this.snapshot()); };
      if (now) run(); else this.persistT = setTimeout(run, 400);
    }
    layoutsDialog() {
      const box = this.modal(this.t('layouts'), '<div class="tk-row"><input name="n" placeholder="' + esc(this.t('layout_name')) + '"><button type="button" data-save>' + this.t('save') + '</button></div><h4>' + this.t('saved_layouts') + '</h4><div class="tk-llist"></div><div class="tk-row"><button type="button" data-exp>' + this.t('export') + ' JSON</button><button type="button" data-imp>' + this.t('import') + ' JSON</button></div>', []);
      const draw = () => {
        const all = LS.get('tkt_layouts', {});
        box.querySelector('.tk-llist').innerHTML = Object.keys(all).sort().map(n => '<div class="tk-row"><span>' + esc(n) + ' <small>' + esc(all[n].panes.map(x => x.symbol).slice(0, 4).join(', ')) + '</small></span><button type="button" data-load="' + esc(n) + '">' + this.t('load') + '</button><button type="button" data-del="' + esc(n) + '">✕</button></div>').join('') || '<p class="tk-hint">—</p>';
      };
      box.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        const all = LS.get('tkt_layouts', {});
        if (b.hasAttribute('data-save')) { const n = box.querySelector('[name=n]').value.trim().slice(0, 60); if (!n) return; all[n] = Object.assign(this.snapshot(), { drawings: this.drawingsStore }); LS.set('tkt_layouts', all); this.toast(this.t('saved')); }
        else if (b.dataset.load) { const s = all[b.dataset.load]; if (s) { this.loadSnapshot(s); this.closeModal(); return; } }
        else if (b.dataset.del) { delete all[b.dataset.del]; LS.set('tkt_layouts', all); }
        else if (b.hasAttribute('data-exp')) this.download('tk-terminal-layouts.json', JSON.stringify(all, null, 1), 'application/json');
        else if (b.hasAttribute('data-imp')) this.pickFile('.json', txt => { const obj = JSON.parse(txt); if (obj && typeof obj === 'object') { LS.set('tkt_layouts', Object.assign(LS.get('tkt_layouts', {}), obj)); draw(); } });
        draw();
      });
      draw();
    }
    loadSnapshot(s) {
      while (this.panes.length) this.panes.pop().destroy();
      this.active = null;
      if (s.drawings) { this.drawingsStore = Object.assign(this.drawingsStore, s.drawings); LS.set('tkt_drawings', this.drawingsStore); }
      this.paneStates = s.panes || [];
      this.activeIndex = s.active || 0;
      const sy = s.sync || {}; this.syncSymbol = !!sy.symbol; this.syncInterval = !!sy.interval; this.syncCrosshair = sy.crosshair !== false; this.syncScroll = !!sy.scroll;
      this.applyLayout(LAYOUTS[s.layout] ? s.layout : '1', true);
    }

    /* ---------- settings ---------- */
    settingsDialog() {
      const s = this.settings;
      const body = '<h4>' + this.t('al_webhook') + '</h4><label>' + this.t('st_webhook') + '<input name="webhookUrl" type="url" value="' + esc(s.webhookUrl || '') + '" placeholder="https://…/webhook/…"></label>' +
        '<label>' + this.t('st_webhook_fmt') + '<select name="webhookFmt"><option value="text"' + (s.webhookFmt !== 'json' ? ' selected' : '') + '>' + this.t('st_text') + '</option><option value="json"' + (s.webhookFmt === 'json' ? ' selected' : '') + '>' + this.t('st_json') + '</option></select></label>' +
        '<h4>Telegram</h4><label>' + this.t('st_tg_token') + '<input name="tgToken" type="password" autocomplete="off" value="' + esc(s.tgToken || '') + '"></label><label>' + this.t('st_tg_chat') + '<input name="tgChat" value="' + esc(s.tgChat || '') + '"></label><p class="tk-hint">' + this.t('st_secret_note') + '</p>' +
        '<div class="tk-row"><button type="button" data-test>' + this.t('test') + '</button></div>' +
        '<label class="tk-chk"><input type="checkbox" name="sound"' + (s.sound ? ' checked' : '') + '> ' + this.t('st_sound') + '</label><label class="tk-chk"><input type="checkbox" name="browser"' + (s.browser ? ' checked' : '') + '> ' + this.t('st_browser') + '</label>' +
        '<label>' + this.t('st_bars') + '<select name="bars">' + [1000, 3000, 5000, 10000, 20000, 40000].map(n => '<option' + (n === +s.bars ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
        '<label>' + this.t('st_replay') + '<span class="tk-row"><input name="replayCapital" type="number" value="' + s.replayCapital + '"><input name="replayRiskPct" type="number" step="any" value="' + s.replayRiskPct + '"><input name="replaySlPct" type="number" step="any" value="' + s.replaySlPct + '"></span></label>' +
        '<label>' + this.t('st_paper') + '<span class="tk-row"><input name="paperBalance" type="number" value="' + s.paperBalance + '"><input name="paperFee" type="number" step="any" value="' + s.paperFee + '"></span></label>' +
        '<label>' + this.t('st_risk') + '<span class="tk-row"><input name="riskPct" type="number" step="0.1" min="0.1" value="' + s.riskPct + '"><input name="dayLossPct" type="number" step="0.5" min="0.5" value="' + s.dayLossPct + '"><input name="maxPositions" type="number" min="1" value="' + s.maxPositions + '"></span></label>' +
        '<label class="tk-chk"><input type="checkbox" name="riskGate"' + (s.riskGate !== false ? ' checked' : '') + '> ' + this.t('st_riskgate') + '</label>' +
        '<label class="tk-chk"><input type="checkbox" name="journalSync"' + (s.journalSync !== false ? ' checked' : '') + '> ' + this.t('st_jsync') + '</label>' +
        '<h4>' + this.t('st_data') + '</h4><div class="tk-row"><button type="button" data-exp>' + this.t('st_export_all') + '</button><button type="button" data-imp>' + this.t('st_import_all') + '</button><button type="button" data-reset class="danger">' + this.t('st_reset') + '</button></div><p class="tk-hint">' + this.t('data_note') + '</p>';
      const read = f => ({ webhookUrl: f.webhookUrl.value.trim(), webhookFmt: f.webhookFmt.value, tgToken: f.tgToken.value.trim(), tgChat: f.tgChat.value.trim(), sound: f.sound.checked, browser: f.browser.checked, bars: +f.bars.value, replayCapital: +f.replayCapital.value || 10000, replayRiskPct: +f.replayRiskPct.value || 1, replaySlPct: +f.replaySlPct.value || 1, paperBalance: +f.paperBalance.value || 10000, paperFee: Math.max(0, +f.paperFee.value), journalSync: f.journalSync.checked, riskGate: f.riskGate.checked, riskPct: Math.max(0.1, +f.riskPct.value || 1), dayLossPct: Math.max(0.5, +f.dayLossPct.value || 3), maxPositions: Math.max(1, Math.round(+f.maxPositions.value || 3)) });
      const box = this.modal(this.t('settings'), body, [[this.t('save'), f => {
        Object.assign(this.settings, read(f));
        if (this.settings.webhookUrl && !/^https:\/\//i.test(this.settings.webhookUrl)) this.settings.webhookUrl = '';
        if (this.settings.browser && 'Notification' in window && Notification.permission !== 'granted') Notification.requestPermission().then(r => { if (r !== 'granted') this.toast(this.t('notif_denied')); });
        LS.set('tkt_settings', this.settings);
        if (this.settings.journalSync && this.panels && this.panels.jsyncAllOpen) this.panels.jsyncAllOpen();
        this.toast(this.t('saved'));
        return true;
      }]]);
      box.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.hasAttribute('data-test')) { const f = box.querySelector('form'); const tmp = Object.assign({}, this.settings, read(f)); this.notify({ title: 'TK Terminal test', text: 'Test alert · ' + new Date().toLocaleTimeString(), symbol: 'TEST', price: 0 }, { popup: true, sound: true, browser: tmp.browser, webhook: !!tmp.webhookUrl, telegram: !!tmp.tgToken }, tmp); this.toast(this.t('test_sent')); }
        else if (b.hasAttribute('data-exp')) { const dump = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('tkt_')) dump[k] = localStorage.getItem(k); } this.download('tk-terminal-backup.json', JSON.stringify(dump), 'application/json'); }
        else if (b.hasAttribute('data-imp')) this.pickFile('.json', txt => { const d = JSON.parse(txt); for (const k of Object.keys(d)) if (k.startsWith('tkt_') && typeof d[k] === 'string') localStorage.setItem(k, d[k]); location.reload(); });
        else if (b.hasAttribute('data-reset')) { if (confirm(this.t('reset_confirm'))) { for (const k of Object.keys(localStorage)) if (k.startsWith('tkt_')) localStorage.removeItem(k); location.reload(); } }
      });
    }

    /* ---------- notifications ---------- */
    beep() {
      try {
        const ac = this.ac || (this.ac = new (window.AudioContext || window.webkitAudioContext)());
        [0, 0.18].forEach((d, k) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = k ? 1046 : 784; g.gain.setValueAtTime(0.0001, ac.currentTime + d); g.gain.exponentialRampToValueAtTime(0.18, ac.currentTime + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + d + 0.16); o.connect(g).connect(ac.destination); o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.18); });
      } catch (_) { /* audio blocked until first click */ }
    }
    /** Deliver an alert through every enabled channel. msg: {title, text, symbol, price, ...}. */
    notify(msg, ch, settings) {
      const s = settings || this.settings;
      if (ch.popup !== false) this.toast('⏰ ' + msg.title + ' — ' + msg.text, 'alert', 9000);
      if (ch.sound && s.sound) this.beep();
      if (ch.browser && s.browser && 'Notification' in window && Notification.permission === 'granted') { try { new Notification(msg.title, { body: msg.text, tag: 'tk-' + msg.title }); } catch (_) { /* some mobiles */ } }
      if (ch.webhook && s.webhookUrl && /^https:\/\//i.test(s.webhookUrl)) {
        const payload = JSON.stringify(Object.assign({ source: 'tk-pro-terminal', sentAt: new Date().toISOString() }, msg));
        const json = s.webhookFmt === 'json';
        fetch(s.webhookUrl, json ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload } : { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body: payload }).catch(e => this.toast('Webhook: ' + e.message, 'err'));
      }
      if (ch.telegram && s.tgToken && s.tgChat && /^\d+:[\w-]+$/.test(s.tgToken)) {
        const body = new URLSearchParams({ chat_id: s.tgChat, text: '⏰ ' + msg.title + '\n' + msg.text, disable_web_page_preview: 'true' });
        fetch('https://api.telegram.org/bot' + s.tgToken + '/sendMessage', { method: 'POST', mode: 'no-cors', body }).catch(e => this.toast('Telegram: ' + e.message, 'err'));
      }
    }
    toast(text, kind, ms) {
      const box = $('#tkToasts'), el = document.createElement('div');
      el.className = 'tk-toast ' + (kind || '');
      el.textContent = text;
      el.addEventListener('click', () => el.remove());
      box.appendChild(el);
      while (box.children.length > 5) box.firstChild.remove();
      setTimeout(() => el.remove(), ms || 4200);
    }
    netStatus(s) { const el = $('#tkNet'); if (el) { el.className = 'tk-net ' + s; el.title = 'Binance WebSocket: ' + s; } }

    /* ---------- journal hand-off ---------- */
    /**
     * trades: [{symbol, side:'buy'|'sell', entry, exit, qty, entryTime(sec), exitTime(sec), sl, tp, pnl, fees, reason, strategy, timeframe}]
     * Saves to Supabase when signed in to the journal, otherwise downloads JSON for the journal's "Import JSON".
     */
    async sendToJournal(trades, opts) {
      opts = opts || {};
      if (!trades.length) { this.toast(this.t('journal_none')); return; }
      const tfMap = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1D': 'D1', '1d': 'D1' };
      let shot = null;
      if (opts.pane && opts.pane.chart) { try { shot = opts.pane.screenshot().toDataURL('image/jpeg', 0.82); } catch (_) { shot = null; } }
      const list = trades.map(t => ({
        id: 'tkt-' + Math.random().toString(36).slice(2) + Date.now().toString(36),
        ticker: String(t.symbol || '').replace(/\.P$/, ''), date: new Date((t.exitTime || t.entryTime) * 1000).toISOString().slice(0, 10),
        side: t.side === 'sell' ? 'Short' : 'Long', status: 'closed', deposit: String(opts.deposit || ''), entry: String(t.entry), exit: String(t.exit), volume: String(+(+t.qty).toPrecision(8)),
        emotion: '', entryReason: opts.entryReason || '', exitReason: t.reason || '', notes: opts.notes || '', broker: 'Binance', accountLabel: opts.account || 'Paper',
        strategy: t.strategy || opts.strategy || '', setup: '', timeframe: tfMap[t.timeframe] || '', session: '', stopLoss: t.sl ? String(t.sl) : '', takeProfit: t.tp ? String(t.tp) : '',
        plannedRiskPct: '', plannedRR: '', fees: t.fees ? String(+(+t.fees).toFixed(6)) : '', tags: ['tk-terminal', opts.tag || 'paper'], source: 'tk-terminal',
        openedAt: new Date(t.entryTime * 1000).toISOString(), closedAt: new Date((t.exitTime || t.entryTime) * 1000).toISOString(), screenshots: shot ? [shot] : []
      }));
      try {
        const cloud = window.TradingCloud;
        if (cloud && cloud.pushTrades && await cloud.session()) {
          await cloud.pushTrades(list);
          this.toast(this.t('sent_journal') + ': ' + list.length, 'ok', 6000);
          return true;
        }
      } catch (e) { this.toast('Supabase: ' + e.message, 'err', 7000); }
      this.toast(this.t('journal_login'), '', 8000);
      this.download('tk-terminal-trades-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(list.map(x => Object.assign({}, x, { screenshots: [] })), null, 1), 'application/json');
      return false;
    }
    replayToJournal(pane) {
      const tr = pane.replay.trades.map(x => ({ symbol: pane.ds.key, side: x.side, entry: x.entry, exit: x.exit, qty: x.qty, entryTime: x.entryTime, exitTime: x.exitTime, sl: x.sl, tp: x.tp, reason: 'replay ' + x.reason, timeframe: pane.state.interval, strategy: 'Bar Replay' }));
      this.sendToJournal(tr, { pane, tag: 'replay', account: 'Replay', deposit: this.settings.replayCapital });
    }

    /* ---------- generic UI helpers ---------- */
    modal(title, html, buttons, size) {
      const m = $('#tkModal');
      m.hidden = false;
      m.innerHTML = '<form class="tk-modal-box ' + (size || '') + '" novalidate><header><h3>' + esc(title) + '</h3><button type="button" class="x" data-close aria-label="' + esc(this.t('close')) + '">✕</button></header><div class="tk-modal-body">' + html + '</div><footer></footer></form>';
      const form = m.querySelector('form'), foot = m.querySelector('footer');
      (buttons || []).forEach(([label, fn], k) => {
        const b = document.createElement('button'); b.type = k === 0 ? 'submit' : 'button'; b.textContent = label; b.className = k === 0 ? 'primary' : '';
        b.addEventListener('click', ev => { ev.preventDefault(); if (fn(form) !== false) this.closeModal(); });
        foot.appendChild(b);
      });
      form.addEventListener('submit', e => e.preventDefault());
      m.querySelector('[data-close]').addEventListener('click', () => this.closeModal());
      m.onclick = e => { if (e.target === m) this.closeModal(); };
      return form;
    }
    closeModal() { const m = $('#tkModal'); m.hidden = true; m.innerHTML = ''; }
    popover(anchor, html) {
      this.closePopover();
      const old = $('#tkPop'), pop = old.cloneNode(false);
      old.replaceWith(pop);
      pop.innerHTML = html; pop.hidden = false;
      const r = anchor.getBoundingClientRect();
      pop.style.top = Math.round(r.bottom + 6) + 'px';
      pop.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.left))) + 'px';
      setTimeout(() => { this.popClose = e => { if (!pop.contains(e.target) && !anchor.contains(e.target)) this.closePopover(); }; document.addEventListener('pointerdown', this.popClose); }, 0);
      return pop;
    }
    closePopover() { const pop = $('#tkPop'); pop.hidden = true; pop.innerHTML = ''; if (this.popClose) document.removeEventListener('pointerdown', this.popClose); }
    download(name, text, type) {
      const blob = text instanceof Blob ? text : new Blob([text], { type: type || 'text/plain' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    pickFile(accept, fn) {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept;
      inp.onchange = async () => { const f = inp.files[0]; if (!f) return; try { fn(await f.text()); } catch (e) { this.toast(e.message, 'err'); } };
      inp.click();
    }
    /**
     * Chart screenshot with a header like TradingView's: symbol, timeframe, chart type, exchange,
     * date and time, last OHLC and change, active indicators; a small footer with the source.
     */
    composeShot(p) {
      const chartCanvas = p.screenshot(), el = p.root.querySelector('.tk-chart');
      const k = el && el.clientWidth ? chartCanvas.width / el.clientWidth : (window.devicePixelRatio || 1);
      const th = window.TKChart.theme(), W = chartCanvas.width, head = Math.round(50 * k), foot = Math.round(22 * k);
      const out = document.createElement('canvas'); out.width = W; out.height = chartCanvas.height + head + foot;
      const ctx = out.getContext('2d');
      ctx.fillStyle = th.bg; ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(chartCanvas, 0, head);
      ctx.fillStyle = th.border; ctx.fillRect(0, head - Math.max(1, k), W, Math.max(1, k)); ctx.fillRect(0, head + chartCanvas.height, W, Math.max(1, k));
      const bars = p.display && p.display.bars ? p.display.bars : [], b = bars[bars.length - 1], prev = bars[bars.length - 2];
      const key = p.ds ? p.ds.key : (p.state.symbol || ''), iv = p.ds && p.ds.iv ? p.ds.iv.label : p.state.interval;
      const market = /\.P$/.test(key) ? 'Binance USDⓈ-M' : K.isFormula && K.isFormula(key) ? this.t('spread') || 'Spread' : 'Binance Spot';
      const now = new Date(), stamp = now.toLocaleDateString(this.lang === 'en' ? 'en-GB' : 'ru-RU') + ' ' + now.toLocaleTimeString(this.lang === 'en' ? 'en-GB' : 'ru-RU', { hour: '2-digit', minute: '2-digit' });
      const font = (size, weight) => (weight || 400) + ' ' + Math.round(size * k) + 'px "JetBrains Mono", "Space Grotesk", monospace';
      let x = Math.round(12 * k); const y1 = Math.round(20 * k), y2 = Math.round(40 * k);
      ctx.textBaseline = 'alphabetic';
      ctx.font = font(15, 700); ctx.fillStyle = th.accent; ctx.fillText(key, x, y1); x += ctx.measureText(key).width + 10 * k;
      ctx.font = font(12, 500); ctx.fillStyle = th.text;
      const meta = iv + ' · ' + this.t('type_' + p.state.type) + ' · ' + market;
      ctx.fillText(meta, x, y1);
      ctx.textAlign = 'right'; ctx.fillText(stamp, W - 12 * k, y1); ctx.textAlign = 'left';
      if (b && b.open != null) {
        const chg = prev ? (b.close / prev.close - 1) * 100 : 0, f = v => K.fmtPrice(v);
        let xx = Math.round(12 * k);
        for (const [label, val, col] of [['O', f(b.open)], ['H', f(b.high)], ['L', f(b.low)], ['C', f(b.close)], ['', (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%', chg >= 0 ? th.up : th.down]]) {
          ctx.font = font(11.5, 400); ctx.fillStyle = th.text; if (label) { ctx.fillText(label, xx, y2); xx += ctx.measureText(label).width + 3 * k; }
          ctx.font = font(11.5, 600); ctx.fillStyle = col || (b.close >= b.open ? th.up : th.down); ctx.fillText(val, xx, y2); xx += ctx.measureText(val).width + 10 * k;
        }
        const inds = (p.state.indicators || []).filter(i => !i.hidden).map(i => { const d = window.TKInd && window.TKInd.byId[i.id]; return d ? d.name + (i.params && i.params.len ? ' ' + i.params.len : '') : ''; }).filter(Boolean).slice(0, 6).join(' · ');
        if (inds) { ctx.font = font(11, 400); ctx.fillStyle = th.text; ctx.fillText(inds, xx + 6 * k, y2); }
      }
      ctx.font = font(10, 400); ctx.fillStyle = th.text; ctx.globalAlpha = 0.7;
      ctx.fillText('TK Pro Terminal · Binance market data · TradingView Lightweight Charts™', 12 * k, head + chartCanvas.height + 15 * k);
      ctx.globalAlpha = 1;
      return out;
    }
    shotName(p) { return (p.ds ? p.ds.key : 'chart').replace(/[^\w.-]+/g, '_') + '_' + (p.ds && p.ds.iv ? p.ds.iv.label : '') + '_' + (d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '_' + String(d.getHours()).padStart(2, '0') + '-' + String(d.getMinutes()).padStart(2, '0'))(new Date()) + '.png'; } // local time, like the image header
    screenshot(mode, pane) {
      const p = pane || this.active; if (!p || !p.chart) return;
      let c; try { c = this.composeShot(p); } catch (e) { c = p.screenshot(); }
      if (mode === 'copy') {
        if (!navigator.clipboard || !window.ClipboardItem) { this.toast(this.t('shot_no_clip'), 'err'); return; }
        navigator.clipboard.write([new ClipboardItem({ 'image/png': new Promise(res => c.toBlob(res, 'image/png')) })]).then(() => this.toast(this.t('shot_copied')), () => this.toast(this.t('shot_no_clip'), 'err'));
      } else if (mode === 'open') {
        c.toBlob(bl => { const url = URL.createObjectURL(bl); const w = window.open(url, '_blank', 'noopener'); if (!w) this.download(this.shotName(p), bl, 'image/png'); setTimeout(() => URL.revokeObjectURL(url), 60000); }, 'image/png');
      } else c.toBlob(bl => { this.download(this.shotName(p), bl, 'image/png'); this.toast(this.t('shot_saved')); }, 'image/png');
    }
    shotMenu(anchor, pane) {
      const html = '<div class="tk-shot-menu"><button type="button" data-shot="save">⬇ ' + esc(this.t('shot_save')) + ' <small>Alt+S</small></button><button type="button" data-shot="copy">⧉ ' + esc(this.t('shot_copy')) + '</button><button type="button" data-shot="open">↗ ' + esc(this.t('shot_open')) + '</button></div>';
      const pop = this.popover(anchor, html);
      pop.addEventListener('click', e => { const b = e.target.closest('[data-shot]'); if (!b) return; this.closePopover(); this.screenshot(b.dataset.shot, pane); });
    }
  }

  window.TKApp = App;
  window.TKStore = LS;
  window.TKEsc = esc;
  document.addEventListener('DOMContentLoaded', () => {
    if (!window.LightweightCharts) { document.body.insertAdjacentHTML('afterbegin', '<p class="tk-fatal">Lightweight Charts did not load. Check the connection and reload.</p>'); return; }
    const app = new App();
    window.tkTerminal = app;
    app.init();
  });
})();
