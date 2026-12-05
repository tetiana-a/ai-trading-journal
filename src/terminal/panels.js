/**
 * TK Pro Terminal — panels.js
 * Side panels: watchlists (flags, import/export), alerts (engine + builder),
 * order book / tape with a paper-trading account, portfolios.
 * Dock: strategy tester (deep backtest, bar magnifier), crypto screener,
 * economic calendar & news widgets, alert log, replay / paper trades.
 */
(function () {
  'use strict';
  const K = window.TKCore, I = window.TKInd, A = window.TKAnalysis, F = window.TKFeed, LS = window.TKStore, esc = window.TKEsc, LW = window.LightweightCharts;
  const $ = (s, r) => (r || document).querySelector(s);
  const FLAGS = ['', '#e06c6c', '#e8a35c', '#e3d26f', '#7cc48a', '#6f9fe0', '#b38be0', '#e88fbd'];
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const num = v => (Number.isFinite(+v) ? +v : NaN);
  const fmtTime = s => { const d = new Date(s * 1000); return d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };

  class Panels {
    constructor(app) {
      this.app = app; this.t = k => app.t(k);
      this.wl = LS.get('tkt_watchlists', null) || { active: 'main', lists: [{ id: 'main', name: 'Crypto', items: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'TONUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'BTCUSDT.P', 'ETHUSDT.P'].map(k => ({ key: k, flag: 0 })) }] };
      // gold & metals list for everyone, once (new installs and existing watchlists)
      if (window.TKMetals && !this.wl.lists.some(l => l.id === 'metals') && !LS.get('tkt_wl_metals_added', false)) {
        this.wl.lists.push({ id: 'metals', name: app.lang === 'en' ? 'Gold & metals' : 'Золото и металлы', items: window.TKMetals.WATCHLIST.map(k => ({ key: k, flag: 0 })) });
        LS.set('tkt_watchlists', this.wl); LS.set('tkt_wl_metals_added', true);
      }
      // US stocks list for everyone, once
      if (window.TKStocks && !this.wl.lists.some(l => l.id === 'us-stocks') && !LS.get('tkt_wl_stocks_added', false)) {
        this.wl.lists.push({ id: 'us-stocks', name: app.lang === 'en' ? 'US stocks' : 'Акции США', items: window.TKStocks.WATCHLIST.map(k => ({ key: k, flag: 0 })) });
        LS.set('tkt_watchlists', this.wl); LS.set('tkt_wl_stocks_added', true);
      }
      this.metals = window.TKMetals ? new window.TKMetals.MetalsPanel(this) : null;
      this.stocks = window.TKStocks ? new window.TKStocks.StocksPanel(this) : null;
      this.bot = window.TKBot ? new window.TKBot.BotPanel(this) : null;
      if (this.stocks) setInterval(() => { if (this.app.ui.dock === 'stocks' && this.app.ui.dockOpen && !document.hidden) this.stocks.tick(); }, 3000);
      this.official = window.TKNews ? new window.TKNews.OfficialPanel(this) : null;
      this.options = window.TKOptions ? new window.TKOptions.OptionsPanel(this) : null;
      this.rates = window.TKRates ? new window.TKRates.RatesPanel(this) : null;
      if (this.metals) setInterval(() => { if (this.app.ui.dock === 'metals' && this.app.ui.dockOpen && !document.hidden) this.metals.tick(); }, 5000);
      this.wlSort = { col: null, dir: -1 }; this.wlFlag = 0;
      this.alerts = LS.get('tkt_alerts', []);
      this.alertLog = LS.get('tkt_alertlog', []);
      this.paper = LS.get('tkt_paper', null) || this.freshPaper();
      this.initJournalSync();
      this.pf = LS.get('tkt_portfolios', null) || { active: 'p1', list: [{ id: 'p1', name: 'Main', tx: [] }] };
      this.feeds = new Map(); this.alertMem = new Map(); this.wlCooldown = new Map(); this.samples = new Map();
      this.ticket = { side: 'buy', type: 'market', usdt: 100, lev: 1, price: '', sl: '', tp: '', risk: this.app.settings.riskPct || 1 };
      this.sc = Object.assign({ market: 'spot', quote: 'USDT', minVol: 1000000, chgMin: '', chgMax: '', q: '', refresh: 10, tf: '1h', top: 50, sort: 'quoteVolume', dir: -1 }, LS.get('tkt_screener', {}));
      this.tech = new Map();
      this.bt = Object.assign({ preset: 'ma_cross', code: A.STRATEGIES.ma_cross.code, direction: 'both', capital: 10000, sizePct: 100, commission: 0.04, slippage: 0.01, sl: 0, tp: 0, intrabar: 'pessimistic', deep: 5000, show: true }, LS.get('tkt_tester', {}));
      F.hubListeners.add((market, rows) => this.onHub(market, rows));
      for (const k of this.allMarketsInUse()) F.startHub(k);
      this.fc = { tf: '1h', data: {}, key: null, auto: true };
      setInterval(() => { if (this.app.ui.dock === 'forecast' && this.app.ui.dockOpen && this.fc.auto && !document.hidden) this.loadForecast(true); }, 60000);
      this.renderWatchlist(); this.renderAlerts(); this.renderPortfolio(); this.renderDom(); this.renderTester(); this.renderScreener(); this.renderLog(); this.renderTrades();
      this.rebuildAlerts();
      setInterval(() => this.checkExpiry(), 30000);
      setInterval(() => { if (this.app.ui.side === 'watchlist' && this.wlDirty) this.drawWatchRows(); if (this.app.ui.side === 'dom' && this.paperDirty) this.drawPaper(); if (this.app.ui.side === 'portfolio' && this.pfDirty) this.drawPortfolioRows(); }, 1000);
    }
    allMarketsInUse() {
      const keys = [].concat(...this.wl.lists.map(l => l.items.map(i => i.key)), this.alerts.map(a => a.symbol || ''), Object.keys(this.paper.positions));
      const m = new Set(['spot']);
      keys.forEach(k => { if (/\.P$/.test(k)) m.add('futures'); });
      return m;
    }
    onTab(side, dock) {
      if (side === 'dom') this.startDom();
      else this.stopDom();
      if (dock === 'calendar' || dock === 'news') this.loadWidget(dock);
      if (dock === 'screener') { F.startHub(this.scMkt()); this.drawScreener(); }
      if (dock === 'forecast') this.loadForecast();
      if (dock === 'metals' && this.metals) this.metals.load();
      if (dock === 'stocks' && this.stocks) this.stocks.load();
      if (dock === 'autobot' && this.bot) this.bot.load();
      if (dock === 'official' && this.official) this.official.load();
      if (dock === 'options' && this.options) this.options.load();
      if (dock === 'rates' && this.rates) this.rates.load();
    }
    onActive(pane) { if (this.app.ui.side === 'dom') this.startDom(); this.renderTrades(); if (this.app.ui.dock === 'forecast') this.loadForecast(); if (this.official) this.official.draw(); if (this.options && this.options.isVisible() && !this.options.cur) this.options.load(); }
    onPaneLoaded(pane) { if (pane === this.app.active) { if (this.app.ui.side === 'dom') this.startDom(); this.renderTrades(); if (this.app.ui.dock === 'forecast') this.loadForecast(); if (this.official) this.official.draw(); } }
    onActiveTick() { /* order book has its own stream */ }

    /* ================= ticker hub fan-out ================= */
    onHub(market, rows) {
      this.wlDirty = true; this.pfDirty = true;
      this.paperTick(market);
      if (rows) this.evalPriceAlerts(market, rows);
      if (this.app.ui.dock === 'screener' && this.scMkt() === market) {
        const now = Date.now();
        if (!this.scLast || now - this.scLast >= (this.sc.refresh || 10) * 1000) { this.scLast = now; this.drawScreener(); }
      }
    }

    /* ================= WATCHLIST ================= */
    get list() { return this.wl.lists.find(l => l.id === this.wl.active) || this.wl.lists[0]; }
    saveWl() { LS.set('tkt_watchlists', this.wl); }
    renderWatchlist() {
      const root = $('[data-side-panel="watchlist"]'), t = this.t;
      root.innerHTML = '<div class="tk-ph"><select data-wl-sel>' + this.wl.lists.map(l => '<option value="' + l.id + '"' + (l.id === this.wl.active ? ' selected' : '') + '>' + esc(l.name) + ' (' + l.items.length + ')</option>').join('') + '</select>' +
        '<button type="button" data-wl-menu title="⋯">⋯</button></div>' +
        '<div class="tk-ph"><input data-wl-add placeholder="' + esc(t('wl_add')) + ' (Enter)"><span class="tk-flags">' + FLAGS.map((c, k) => '<button type="button" data-wl-flt="' + k + '" title="' + esc(t('wl_flag_filter')) + '" class="' + (this.wlFlag === k ? 'on' : '') + '" style="--f:' + (c || 'transparent') + '">' + (k ? '' : '∗') + '</button>').join('') + '</span></div>' +
        '<table class="tk-table tk-wl"><thead><tr><th></th><th data-s="key">' + t('symbol') + '</th><th data-s="last">' + t('last') + '</th><th data-s="chg">' + t('chg') + '</th><th data-s="vol">' + t('vol') + '</th><th></th></tr></thead><tbody></tbody></table>';
      root.querySelector('[data-wl-sel]').onchange = e => { this.wl.active = e.target.value; this.saveWl(); this.renderWatchlist(); };
      root.querySelector('[data-wl-menu]').onclick = e => this.wlMenu(e.currentTarget);
      root.querySelector('[data-wl-add]').onkeydown = e => {
        if (e.key !== 'Enter') return;
        for (const part of e.target.value.split(/[\s,;]+/).filter(Boolean)) {
          const key = K.isFormula(part) ? part.toUpperCase() : K.parseSymbol(part).key;
          if (key && !this.list.items.some(i => i.key === key) && this.list.items.length < 1000) this.list.items.push({ key, flag: 0 });
          if (/\.P$/.test(key)) F.startHub('futures');
        }
        e.target.value = ''; this.saveWl(); this.renderWatchlist();
      };
      root.querySelector('.tk-flags').onclick = e => { const b = e.target.closest('[data-wl-flt]'); if (b) { this.wlFlag = +b.dataset.wlFlt; this.renderWatchlist(); } };
      root.querySelector('thead').onclick = e => { const th = e.target.closest('[data-s]'); if (!th) return; const c = th.dataset.s; this.wlSort = { col: c, dir: this.wlSort.col === c ? -this.wlSort.dir : -1 }; this.drawWatchRows(); };
      root.querySelector('tbody').onclick = e => {
        const tr = e.target.closest('tr[data-k]'); if (!tr) return;
        const item = this.list.items.find(i => i.key === tr.dataset.k);
        if (e.target.closest('[data-flag]')) { item.flag = (item.flag + 1) % FLAGS.length; this.saveWl(); this.drawWatchRows(); return; }
        if (e.target.closest('[data-rm]')) { this.list.items = this.list.items.filter(i => i !== item); this.saveWl(); this.renderWatchlist(); return; }
        this.app.setSymbol(item.key);
      };
      this.drawWatchRows();
    }
    rowFor(key) {
      if (K.isFormula(key)) return null;
      const s = K.parseSymbol(key);
      return F.hub[s.market].get(s.symbol) || null;
    }
    drawWatchRows() {
      this.wlDirty = false;
      const body = $('[data-side-panel="watchlist"] tbody'); if (!body) return;
      let items = this.list.items.filter(i => !this.wlFlag || i.flag === this.wlFlag);
      const val = (i, c) => { const r = this.rowFor(i.key); if (c === 'key') return i.key; if (!r) return -Infinity; return c === 'last' ? r.last : c === 'chg' ? r.changePct : r.quoteVolume; };
      if (this.wlSort.col) items = items.slice().sort((a, b) => { const x = val(a, this.wlSort.col), y = val(b, this.wlSort.col); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * this.wlSort.dir; });
      const act = this.app.active && this.app.active.ds ? this.app.active.ds.key : '';
      body.innerHTML = items.map(i => {
        const r = this.rowFor(i.key);
        const dir = r && r.prev != null ? (r.last > r.prev ? 'tick-up' : r.last < r.prev ? 'tick-dn' : '') : '';
        return '<tr data-k="' + esc(i.key) + '" class="' + (i.key === act ? 'cur ' : '') + dir + '"><td><button type="button" data-flag class="flag" style="--f:' + (FLAGS[i.flag] || 'transparent') + '"></button></td><td class="sym">' + esc(i.key.replace(/\.P$/, '')) + (/\.P$/.test(i.key) ? '<small>.P</small>' : '') + '</td>' +
          '<td class="num">' + (r ? K.fmtPrice(r.last) : '…') + '</td><td class="num ' + (r && r.changePct >= 0 ? 'up' : 'down') + '">' + (r ? K.fmtPct(r.changePct) : '') + '</td><td class="num muted">' + (r ? K.fmtCompact(r.quoteVolume) : '') + '</td><td><button type="button" data-rm class="rm" title="' + esc(this.t('remove')) + '">✕</button></td></tr>';
      }).join('');
    }
    wlMenu(anchor) {
      const t = this.t;
      const pop = this.app.popover(anchor, ['wl_new', 'wl_rename', 'wl_delete', 'wl_import', 'wl_export'].map(k => '<button type="button" class="tk-mi" data-a="' + k + '">' + esc(t(k)) + '</button>').join(''));
      pop.onclick = e => {
        const a = e.target.closest('[data-a]'); if (!a) return;
        this.app.closePopover();
        const act = a.dataset.a;
        if (act === 'wl_new') { const n = prompt(t('wl_name'), ''); if (n) { const id = uid(); this.wl.lists.push({ id, name: n.slice(0, 40), items: [] }); this.wl.active = id; } }
        else if (act === 'wl_rename') { const n = prompt(t('wl_name'), this.list.name); if (n) this.list.name = n.slice(0, 40); }
        else if (act === 'wl_delete') { if (this.wl.lists.length > 1 && confirm(t('wl_delete') + ' «' + this.list.name + '»?')) { this.wl.lists = this.wl.lists.filter(l => l !== this.list); this.wl.active = this.wl.lists[0].id; } }
        else if (act === 'wl_import') {
          this.app.pickFile('.txt,.csv', txt => {
            const keys = txt.split(/[\s,;]+/).map(s => s.trim()).filter(s => s && !s.startsWith('###') && !/^(symbol|ticker)$/i.test(s)).map(s => K.parseSymbol(s.replace(/^[A-Z]+:/i, m => (/^BINANCE:$/i.test(m) ? '' : m))).key).filter(k => /^[A-Z0-9]{3,30}(\.P)?$/.test(k));
            for (const key of keys) if (!this.list.items.some(i => i.key === key) && this.list.items.length < 1000) this.list.items.push({ key, flag: 0 });
            this.saveWl(); this.renderWatchlist();
          });
          return;
        } else if (act === 'wl_export') {
          const groups = new Map();
          for (const i of this.list.items) { const g = i.flag ? 'FLAG ' + i.flag : this.list.name; if (!groups.has(g)) groups.set(g, []); groups.get(g).push('BINANCE:' + i.key); }
          this.app.download(this.list.name.replace(/\W+/g, '_') + '.txt', [...groups].map(([g, arr]) => '###' + g + ',' + arr.join(',')).join(','), 'text/plain');
          return;
        }
        this.saveWl(); this.renderWatchlist();
      };
    }

    /* ================= ALERTS ================= */
    saveAlerts() { LS.set('tkt_alerts', this.alerts); this.rebuildAlerts(); this.renderAlerts(); }
    renderAlerts() {
      const root = $('[data-side-panel="alerts"]'), t = this.t;
      const status = a => '<i class="st st-' + a.status + '">' + t(a.status === 'active' ? 'active' : a.status) + '</i>';
      const desc = a => a.type === 'wl' ? '⟨' + esc((this.wl.lists.find(l => l.id === a.wl.listId) || {}).name || '?') + '⟩ ' + esc(t({ up: 'al_wl_chg_up', down: 'al_wl_chg_dn', move: 'al_wl_move' }[a.wl.mode]).replace('X', a.wl.x).replace('N', a.wl.n)) :
        esc(a.symbol) + ' · ' + esc(a.interval || '') + ' · ' + a.conds.map(c => this.operandLabel(c.l) + ' ' + t('op_' + c.op) + ' ' + this.operandLabel(c.r)).join(' & ');
      root.innerHTML = '<div class="tk-ph"><button type="button" class="primary" data-al-new>+ ' + t('al_new') + '</button></div><p class="tk-hint">' + esc(t('al_open_note')) + '</p>' +
        (this.alerts.length ? this.alerts.map(a => '<div class="tk-alert" data-id="' + a.id + '"><div><b>' + esc(a.name || a.symbol || 'Alert') + '</b> ' + status(a) + '</div><div class="muted">' + desc(a) + '</div><div class="muted">' + (a.expires ? '⌛ ' + new Date(a.expires).toLocaleString() : '∞') + ' · ' + (a.fires || 0) + '×</div>' +
          '<div class="tk-alert-act"><button type="button" data-al="toggle">' + (a.status === 'active' ? '❚❚' : '▶') + '</button><button type="button" data-al="edit">⚙</button><button type="button" data-al="del">✕</button></div></div>').join('') : '<p class="tk-hint">' + t('al_none') + '</p>');
      root.querySelector('[data-al-new]').onclick = () => this.alertDialog();
      root.onclick = e => {
        const b = e.target.closest('[data-al]'); if (!b) return;
        const a = this.alerts.find(x => x.id === b.closest('[data-id]').dataset.id); if (!a) return;
        if (b.dataset.al === 'toggle') { a.status = a.status === 'active' ? 'paused' : 'active'; if (a.status === 'active' && a.expires && a.expires < Date.now()) a.expires = null; this.alertMem.delete(a.id); }
        else if (b.dataset.al === 'edit') { this.alertDialog(a); return; }
        else if (b.dataset.al === 'del') this.alerts = this.alerts.filter(x => x !== a);
        this.saveAlerts();
      };
    }
    operandLabel(o) {
      if (!o) return '?';
      if (o.t === 'price') return this.t('operand_price');
      if (o.t === 'value') return K.fmtPrice(o.v);
      const def = I.byId[o.ind.id];
      return (def ? def.name : o.ind.id) + '(' + Object.values(o.ind.params || {}).filter(v => typeof v !== 'string' || v.length < 8).join(',') + ')' + (o.ind.out && def && def.outputs.length > 1 ? '.' + o.ind.out : '');
    }
    /** Alert builder. Pre-fills the active chart's symbol and price. */
    alertDialog(edit, preset) {
      const t = this.t, app = this.app, p = app.active;
      const price = p && p.display && p.display.bars.length ? (p.display.bars[p.display.bars.length - 1].close || 0) : 0;
      const a = edit ? JSON.parse(JSON.stringify(edit)) : {
        id: uid(), type: 'cond', name: '', symbol: p && p.ds ? p.ds.key : 'BTCUSDT', interval: p ? p.state.interval : '15m',
        conds: [{ l: { t: 'price' }, op: 'crossUp', r: { t: 'value', v: +K.fmtPrice(price).replace(/,/g, '') || price } }], trigger: 'once', expires: null,
        message: '{{ticker}} {{close}} — {{name}}', ch: { popup: true, sound: true, browser: true, webhook: !!app.settings.webhookUrl, telegram: !!app.settings.tgToken },
        wl: { listId: this.wl.active, mode: 'up', x: 5, n: 15 }, status: 'active', fires: 0, created: Date.now()
      };
      if (!edit && preset) Object.assign(a, preset);
      const indOptions = I.REGISTRY.filter(d => !d.script).map(d => '<option value="' + d.id + '">' + esc(d.name) + '</option>').join('');
      const operand = (o, side, k) => {
        const typeSel = '<select data-o="t" data-side="' + side + '" data-k="' + k + '">' + ['price', 'value', 'ind'].map(x => '<option value="' + x + '"' + (o.t === x ? ' selected' : '') + '>' + t('operand_' + x) + '</option>').join('') + '</select>';
        let extra = '';
        if (o.t === 'value') extra = '<input type="number" step="any" data-o="v" data-side="' + side + '" data-k="' + k + '" value="' + esc(o.v) + '">';
        if (o.t === 'ind') {
          const def = I.byId[o.ind.id] || I.byId.ema;
          extra = '<select data-o="ind" data-side="' + side + '" data-k="' + k + '">' + indOptions.replace('value="' + def.id + '"', 'value="' + def.id + '" selected') + '</select>' +
            (def.outputs.length > 1 ? '<select data-o="out" data-side="' + side + '" data-k="' + k + '">' + def.outputs.map(x => '<option' + (x.k === o.ind.out ? ' selected' : '') + '>' + x.k + '</option>').join('') + '</select>' : '') +
            def.inputs.filter(i => i.t === 'int' || i.t === 'float').map(i => '<input type="number" step="any" title="' + i.k + '" data-o="param" data-p="' + i.k + '" data-side="' + side + '" data-k="' + k + '" value="' + esc(o.ind.params[i.k] != null ? o.ind.params[i.k] : i.d) + '" class="sm">').join('');
        }
        return '<span class="tk-operand">' + typeSel + extra + '</span>';
      };
      const draw = () => {
        const isWl = a.type === 'wl';
        form.querySelector('.tk-modal-body').innerHTML =
          '<div class="tk-seg">' + [['cond', 'al_type_cond'], ['wl', 'al_type_wl']].map(([v, l]) => '<button type="button" data-type="' + v + '" class="' + (a.type === v ? 'on' : '') + '">' + t(l) + '</button>').join('') + '</div>' +
          '<label>' + t('al_name') + '<input name="name" value="' + esc(a.name) + '"></label>' +
          (isWl ? '<label>' + t('al_wl_list') + '<select name="wlList">' + this.wl.lists.map(l => '<option value="' + l.id + '"' + (l.id === a.wl.listId ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select></label>' +
            '<label>' + t('al_wl_mode') + '<select name="wlMode">' + [['up', 'al_wl_chg_up'], ['down', 'al_wl_chg_dn'], ['move', 'al_wl_move']].map(([v, l]) => '<option value="' + v + '"' + (a.wl.mode === v ? ' selected' : '') + '>' + t(l) + '</option>').join('') + '</select></label>' +
            '<div class="tk-row"><label>' + t('al_wl_x') + '<input name="wlX" type="number" step="any" value="' + a.wl.x + '"></label><label>' + t('al_wl_n') + '<input name="wlN" type="number" value="' + a.wl.n + '"></label></div>'
            : '<div class="tk-row"><label>' + t('symbol') + '<input name="symbol" value="' + esc(a.symbol) + '"></label><label>' + t('interval') + '<input name="interval" value="' + esc(a.interval) + '"></label></div>' +
            '<h4>' + t('al_conditions') + '</h4>' + a.conds.map((c, k) => '<div class="tk-cond">' + operand(c.l, 'l', k) + '<select data-op="' + k + '">' + ['crossUp', 'crossDown', 'cross', 'gt', 'lt'].map(op => '<option value="' + op + '"' + (c.op === op ? ' selected' : '') + '>' + t('op_' + op) + '</option>').join('') + '</select>' + operand(c.r, 'r', k) + (a.conds.length > 1 ? '<button type="button" data-rmc="' + k + '">✕</button>' : '') + '</div>').join('') +
            (a.conds.length < 5 ? '<button type="button" data-addc>' + t('al_add_cond') + '</button>' : '')) +
          '<div class="tk-row"><label>' + t('al_trigger') + '<select name="trigger">' + [['once', 'al_once'], ['bar', 'al_bar'], ['every', 'al_every']].map(([v, l]) => '<option value="' + v + '"' + (a.trigger === v ? ' selected' : '') + '>' + t(l) + '</option>').join('') + '</select></label>' +
          '<label>' + t('al_expire') + '<input name="expires" type="datetime-local" value="' + (a.expires ? new Date(a.expires - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '') + '" title="' + esc(t('al_never')) + '"></label></div>' +
          '<label>' + t('al_message') + '<input name="message" value="' + esc(a.message) + '"></label>' +
          '<h4>' + t('al_notify') + '</h4><div class="tk-row wrap">' + ['popup', 'sound', 'browser', 'webhook', 'telegram'].map(c => '<label class="tk-chk"><input type="checkbox" name="ch_' + c + '"' + (a.ch[c] ? ' checked' : '') + '> ' + t('al_' + c) + '</label>').join('') + '</div><p class="tk-hint">' + esc(t('al_open_note')) + '</p><p class="tk-err" hidden></p>';
      };
      const readBasics = () => {
        const f = form;
        a.name = f.name.value.trim().slice(0, 80);
        if (f.symbol) { a.symbol = K.isFormula(f.symbol.value) ? f.symbol.value.trim().toUpperCase() : K.parseSymbol(f.symbol.value).key; a.interval = f.interval.value.trim() || '15m'; }
        if (f.wlList) a.wl = { listId: f.wlList.value, mode: f.wlMode.value, x: Math.abs(num(f.wlX.value)) || 5, n: Math.max(1, Math.min(240, num(f.wlN.value) || 15)) };
        a.trigger = f.trigger.value;
        a.expires = f.expires.value ? new Date(f.expires.value).getTime() : null;
        a.message = f.message.value.slice(0, 500);
        for (const c of ['popup', 'sound', 'browser', 'webhook', 'telegram']) a.ch[c] = f['ch_' + c].checked;
      };
      const form = app.modal(edit ? t('edit') : t('al_new'), '', [[t('save'), () => {
        readBasics();
        const err = form.querySelector('.tk-err');
        if (a.type === 'cond') {
          try { if (!K.isFormula(a.symbol)) K.parseInterval(a.interval, /\.P$/.test(a.symbol) ? 'futures' : 'spot'); }
          catch (e) { err.hidden = false; err.textContent = app.t('err_' + e.message); return false; }
          if (a.conds.some(c => c.l.t === 'value' && c.r.t === 'value')) { err.hidden = false; err.textContent = '⚠ ' + t('operand_value') + ' / ' + t('operand_value'); return false; }
        }
        if (a.ch.browser && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
        if (a.ch.browser && !app.settings.browser) { app.settings.browser = true; LS.set('tkt_settings', app.settings); }
        a.status = 'active'; this.alertMem.delete(a.id);
        const i = this.alerts.findIndex(x => x.id === a.id);
        if (i >= 0) this.alerts[i] = a; else this.alerts.push(a);
        if (/\.P$/.test(a.symbol || '')) F.startHub('futures');
        this.saveAlerts(); app.toast(t('al_saved'));
        return true;
      }]], 'wide');
      draw();
      form.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b || b.closest('footer') || b.dataset.close != null) return;
        if (b.dataset.type) { readBasics(); a.type = b.dataset.type; draw(); }
        else if (b.hasAttribute('data-addc')) { readBasics(); a.conds.push({ l: { t: 'ind', ind: { id: 'rsi', params: { src: 'close', len: 14 }, out: 'v' } }, op: 'crossUp', r: { t: 'value', v: 30 } }); draw(); }
        else if (b.dataset.rmc != null) { readBasics(); a.conds.splice(+b.dataset.rmc, 1); draw(); }
      });
      form.addEventListener('change', e => {
        const el = e.target;
        if (el.dataset.op != null) { a.conds[+el.dataset.op].op = el.value; return; }
        if (!el.dataset.o) return;
        const c = a.conds[+el.dataset.k], side = el.dataset.side, o = c[side];
        if (el.dataset.o === 't') { readBasics(); c[side] = el.value === 'value' ? { t: 'value', v: price } : el.value === 'ind' ? { t: 'ind', ind: { id: 'ema', params: I.defaults(I.byId.ema), out: 'v' } } : { t: 'price' }; draw(); }
        else if (el.dataset.o === 'v') o.v = num(el.value);
        else if (el.dataset.o === 'ind') { readBasics(); o.ind = { id: el.value, params: I.defaults(I.byId[el.value]), out: I.byId[el.value].outputs[0].k }; draw(); }
        else if (el.dataset.o === 'out') o.ind.out = el.value;
        else if (el.dataset.o === 'param') o.ind.params[el.dataset.p] = num(el.value);
      });
    }
    /** Price-only alerts ride the ticker hub; anything with an indicator gets its own candle feed. */
    isPriceOnly(a) { return a.type === 'cond' && !K.isFormula(a.symbol) && a.conds.every(c => c.l.t !== 'ind' && c.r.t !== 'ind'); }
    rebuildAlerts() {
      const need = new Map();
      for (const a of this.alerts) {
        if (a.status !== 'active' || a.type !== 'cond' || this.isPriceOnly(a)) continue;
        const key = a.symbol + '|' + a.interval;
        if (!need.has(key)) need.set(key, []);
        need.get(key).push(a.id);
      }
      for (const [key, f] of this.feeds) if (!need.has(key)) { if (f.ds) f.ds.stop(); this.feeds.delete(key); }
      for (const [key, ids] of need) {
        if (this.feeds.has(key)) { this.feeds.get(key).ids = ids; continue; }
        const [symbol, interval] = key.split('|');
        const f = { ids, ds: null };
        this.feeds.set(key, f);
        try {
          const ds = new F.DataSource({ symbol, interval });
          ds.load(700).then(() => { if (this.feeds.get(key) !== f) return; f.ds = ds; ds.start(() => this.evalFeed(f)); this.evalFeed(f); }).catch(e => this.log({ name: 'feed', symbol, text: e.message }));
        } catch (e) { this.log({ name: 'feed', symbol, text: e.message }); }
      }
    }
    operandSeries(o, bars, cache) {
      if (o.t === 'price') return { cur: bars[bars.length - 1].close, prev: bars[bars.length - 2] ? bars[bars.length - 2].close : NaN };
      if (o.t === 'value') return { cur: +o.v, prev: +o.v };
      const key = JSON.stringify(o.ind);
      if (!cache[key]) { const out = I.compute(o.ind.id, bars, o.ind.params); cache[key] = out[o.ind.out] || out[Object.keys(out)[0]]; }
      const s = cache[key];
      return { cur: s[s.length - 1], prev: s[s.length - 2] };
    }
    test(op, L0, L1, R0, R1) {
      if (![L1, R1].every(Number.isFinite)) return false;
      if (op === 'gt') return L1 > R1;
      if (op === 'lt') return L1 < R1;
      if (![L0, R0].every(Number.isFinite)) return false;
      const up = L0 <= R0 && L1 > R1, dn = L0 >= R0 && L1 < R1;
      return op === 'crossUp' ? up : op === 'crossDown' ? dn : up || dn;
    }
    evalFeed(f) {
      const bars = f.ds && f.ds.bars;
      if (!bars || bars.length < 3) return;
      const cache = {}, barTime = bars[bars.length - 1].time;
      for (const id of f.ids) {
        const a = this.alerts.find(x => x.id === id);
        if (!a || a.status !== 'active') continue;
        const mem = this.alertMem.get(a.id) || {};
        let all = true;
        const next = {};
        a.conds.forEach((c, k) => {
          const L = this.operandSeries(c.l, bars, cache), R = this.operandSeries(c.r, bars, cache);
          const L0 = mem['l' + k] != null ? mem['l' + k] : L.prev, R0 = mem['r' + k] != null ? mem['r' + k] : R.prev;
          if (!this.test(c.op, L0, L.cur, R0, R.cur)) all = false;
          next['l' + k] = L.cur; next['r' + k] = R.cur;
        });
        next.bar = mem.bar;
        this.alertMem.set(a.id, next);
        if (all) this.fire(a, bars[bars.length - 1].close, barTime, next);
      }
    }
    evalPriceAlerts(market, rows) {
      const map = new Map(rows.map(r => [r.symbol, r]));
      for (const a of this.alerts) {
        if (a.status !== 'active') continue;
        if (a.type === 'wl') { this.evalWatchAlert(a, market, map); continue; }
        if (!this.isPriceOnly(a)) continue;
        const s = K.parseSymbol(a.symbol);
        if (s.market !== market) continue;
        const r = map.get(s.symbol); if (!r) continue;
        const mem = this.alertMem.get(a.id) || {};
        const prevPrice = mem.p != null ? mem.p : r.prev;
        const ok = a.conds.every(c => {
          const val = (o, cur) => (o.t === 'price' ? cur : +o.v);
          return this.test(c.op, val(c.l, prevPrice), val(c.l, r.last), val(c.r, prevPrice), val(c.r, r.last));
        });
        const iv = (() => { try { return K.parseInterval(a.interval, s.market); } catch (_) { return null; } })();
        const barTime = iv && iv.kind === 'time' ? K.bucketStart(Math.floor(Date.now() / 1000), iv) : Math.floor(Date.now() / 60000);
        const next = { p: r.last, bar: mem.bar };
        this.alertMem.set(a.id, next);
        if (ok) this.fire(a, r.last, barTime, next);
      }
    }
    evalWatchAlert(a, market, map) {
      const list = this.wl.lists.find(l => l.id === a.wl.listId); if (!list) return;
      const now = Date.now();
      for (const it of list.items) {
        const s = K.parseSymbol(it.key);
        if (s.market !== market) continue;
        const r = map.get(s.symbol); if (!r) continue;
        let hit = false, info = '';
        if (a.wl.mode === 'up' && r.changePct >= a.wl.x) { hit = true; info = K.fmtPct(r.changePct) + ' 24h'; }
        else if (a.wl.mode === 'down' && r.changePct <= -a.wl.x) { hit = true; info = K.fmtPct(r.changePct) + ' 24h'; }
        else if (a.wl.mode === 'move') {
          const key = it.key; let arr = this.samples.get(key);
          if (!arr) { arr = []; this.samples.set(key, arr); }
          if (!arr.length || now - arr[arr.length - 1][0] >= 10000) arr.push([now, r.last]);
          while (arr.length && now - arr[0][0] > a.wl.n * 60000) arr.shift();
          const base = arr[0] ? arr[0][1] : r.last, ch = (r.last / base - 1) * 100;
          if (arr.length > 2 && Math.abs(ch) >= a.wl.x) { hit = true; info = K.fmtPct(ch) + ' / ' + a.wl.n + 'm'; }
        }
        if (!hit) continue;
        const ck = a.id + ':' + it.key, cool = a.wl.mode === 'move' ? a.wl.n * 60000 : 6 * 3600000;
        if (now - (this.wlCooldown.get(ck) || 0) < cool) continue;
        this.wlCooldown.set(ck, now);
        if (a.wl.mode === 'move') this.samples.set(it.key, []);
        this.fire(a, r.last, Math.floor(now / 1000), {}, it.key, info);
        if (a.status !== 'active') return;
      }
    }
    fire(a, price, barTime, mem, symbolOverride, info) {
      const now = Date.now();
      if (a.trigger === 'bar' && mem.bar === barTime) return;
      if (a.trigger === 'every' && a.lastFired && now - a.lastFired < 5000) return;
      mem.bar = barTime;
      a.lastFired = now; a.fires = (a.fires || 0) + 1;
      if (a.trigger === 'once') a.status = 'fired';
      const sym = symbolOverride || a.symbol;
      const text = (a.message || '{{ticker}} {{close}}').replace(/\{\{ticker\}\}/g, sym).replace(/\{\{close\}\}/g, K.fmtPrice(price)).replace(/\{\{interval\}\}/g, a.interval || '').replace(/\{\{time\}\}/g, new Date().toLocaleString()).replace(/\{\{name\}\}/g, a.name || '') + (info ? ' · ' + info : '');
      this.app.notify({ title: (a.name || this.t('al_fired')) + ' · ' + sym, text, symbol: sym, price, interval: a.interval, alertId: a.id, conditions: a.type === 'cond' ? a.conds.map(c => this.operandLabel(c.l) + ' ' + c.op + ' ' + this.operandLabel(c.r)) : [a.wl.mode + ' ' + a.wl.x] }, a.ch);
      this.log({ name: a.name || this.t('al_fired'), symbol: sym, price, text });
      LS.set('tkt_alerts', this.alerts);
      if (a.status !== 'active') this.rebuildAlerts();
      this.renderAlerts();
    }
    checkExpiry() {
      let changed = false;
      for (const a of this.alerts) if (a.status === 'active' && a.expires && a.expires < Date.now()) { a.status = 'expired'; changed = true; this.log({ name: a.name || 'Alert', symbol: a.symbol, text: this.t('expired') }); }
      if (changed) this.saveAlerts();
    }
    log(e) {
      this.alertLog.unshift(Object.assign({ ts: Date.now() }, e));
      this.alertLog = this.alertLog.slice(0, 300);
      LS.set('tkt_alertlog', this.alertLog);
      this.renderLog();
    }
    renderLog() {
      const root = $('[data-dock-panel="alertlog"]');
      root.innerHTML = '<div class="tk-ph"><button type="button" data-clear>' + this.t('clear') + '</button></div>' + (this.alertLog.length ? '<table class="tk-table"><tbody>' + this.alertLog.map(e => '<tr><td class="muted">' + new Date(e.ts).toLocaleString() + '</td><td><b>' + esc(e.name) + '</b></td><td>' + esc(e.symbol || '') + '</td><td class="num">' + (e.price != null ? K.fmtPrice(e.price) : '') + '</td><td>' + esc(e.text || '') + '</td></tr>').join('') + '</tbody></table>' : '<p class="tk-hint">' + this.t('log_empty') + '</p>');
      root.querySelector('[data-clear]').onclick = () => { this.alertLog = []; LS.set('tkt_alertlog', []); this.renderLog(); };
    }

    /* ================= DOM + PAPER TRADING ================= */
    freshPaper() { return { balance: +(this.app.settings.paperBalance || 10000), positions: {}, orders: [], history: [] }; }
    savePaper() { LS.set('tkt_paper', this.paper); this.paperDirty = true; }
    domKey() { const p = this.app.active; return p && p.ds && !p.ds.formula ? p.ds.key : 'BTCUSDT'; }
    renderDom() {
      const root = $('[data-side-panel="dom"]'), t = this.t;
      root.innerHTML = '<div class="tk-domhead"><b data-dom-sym></b><span data-dom-spread class="muted"></span></div><div class="tk-dom"><div class="tk-book" data-book></div><div class="tk-tape" data-tape></div></div>' +
        '<div class="tk-ticket"><div class="tk-seg">' + ['buy', 'sell'].map(s => '<button type="button" data-tk-side="' + s + '" class="' + s + (this.ticket.side === s ? ' on' : '') + '">' + t(s) + '</button>').join('') + '</div>' +
        '<div class="tk-seg">' + [['market', 'market_order'], ['limit', 'limit_order']].map(([v, l]) => '<button type="button" data-tk-type="' + v + '" class="' + (this.ticket.type === v ? 'on' : '') + '">' + t(l) + '</button>').join('') + '</div>' +
        '<div class="tk-row"><label>' + t('qty_usdt') + '<input type="number" step="any" min="1" data-tk="usdt" value="' + this.ticket.usdt + '"></label><label>' + t('leverage') + '<input type="number" min="1" max="125" data-tk="lev" value="' + this.ticket.lev + '"></label></div>' +
        '<div class="tk-row"><label>' + t('price') + '<input type="number" step="any" data-tk="price" value="' + esc(this.ticket.price) + '"' + (this.ticket.type === 'market' ? ' disabled' : '') + '></label><label>' + t('sl') + '<input type="number" step="any" data-tk="sl" value="' + esc(this.ticket.sl) + '"></label><label>' + t('tp') + '<input type="number" step="any" data-tk="tp" value="' + esc(this.ticket.tp) + '"></label></div>' +
        '<div class="tk-row tk-sizerow"><label>' + t('rg_risk_pct') + '<input type="number" step="0.1" min="0.1" data-tk="risk" value="' + esc(this.ticket.risk) + '"></label><button type="button" data-size title="' + esc(t('rg_size_tip')) + '">📏 ' + t('rg_size') + '</button></div><div class="tk-gate" data-gate></div>' +
        '<button type="button" class="primary ' + this.ticket.side + '" data-place>' + t('place') + '</button><p class="tk-hint">' + t('paper_note') + '</p></div><div data-paper></div>';
      root.onclick = e => {
        const b = e.target.closest('button,[data-px]'); if (!b) return;
        if (b.dataset.tkSide) { this.ticket.side = b.dataset.tkSide; this.renderDom(); this.startDom(true); }
        else if (b.dataset.tkType) { this.ticket.type = b.dataset.tkType; this.renderDom(); this.startDom(true); }
        else if (b.dataset.px) { this.ticket.type = 'limit'; this.ticket.price = b.dataset.px; this.renderDom(); this.startDom(true); }
        else if (b.hasAttribute('data-place')) this.placeOrder();
        else if (b.hasAttribute('data-size')) this.sizeByRisk();
        else if (b.dataset.closePos) this.closePosition(b.dataset.closePos, NaN, 'manual');
        else if (b.dataset.cancel) { this.paper.orders = this.paper.orders.filter(o => o.id !== b.dataset.cancel); this.savePaper(); this.drawPaper(); }
        else if (b.hasAttribute('data-reset-paper')) { if (confirm(t('reset_paper') + '?')) { Object.keys(this.paper.positions).forEach(k => this.closePosition(k, NaN, 'reset')); this.paper = this.freshPaper(); this.savePaper(); this.drawPaper(); this.renderTrades(); } }
        else if (b.hasAttribute('data-jsync')) this.jsyncClick();
      };
      root.oninput = e => { const k = e.target.dataset.tk; if (k) { this.ticket[k] = e.target.value; this.drawGate(); } };
      this.drawPaper();
      this.drawGate();
    }
    startDom(force) {
      const key = this.domKey();
      if (this.domSub && this.domSub.key === key && !force) return;
      this.stopDom();
      const s = K.parseSymbol(key);
      F.startHub(s.market);
      const root = $('[data-side-panel="dom"]');
      if (!root.querySelector('[data-book]')) this.renderDom();
      root.querySelector('[data-dom-sym]').textContent = key;
      const tape = [];
      let bookT = 0;
      const u1 = F.onDepth(s.market, s.symbol, d => { const now = performance.now(); if (now - bookT < 250) return; bookT = now; this.drawBook(d); });
      const u2 = F.onAggTrade(s.market, s.symbol, tr => { tape.unshift(tr); if (tape.length > 10) tape.pop(); clearTimeout(this.tapeT); this.tapeT = setTimeout(() => this.drawTape(tape), 200); });
      this.domSub = { key, stop: () => { u1(); u2(); } };
    }
    stopDom() { if (this.domSub) { this.domSub.stop(); this.domSub = null; } }
    drawBook(d) {
      const el = $('[data-side-panel="dom"] [data-book]'); if (!el) return;
      const asks = d.asks.slice(0, 10).reverse(), bids = d.bids.slice(0, 10);
      const max = Math.max(1e-12, ...asks.map(x => x[1]), ...bids.map(x => x[1]));
      const row = (x, cls) => '<div class="lv ' + cls + '" data-px="' + x[0] + '"><span class="bar" style="width:' + Math.round(100 * x[1] / max) + '%"></span><span class="p">' + K.fmtPrice(x[0]) + '</span><span class="q">' + K.fmtCompact(x[1]) + '</span></div>';
      const spread = asks.length && bids.length ? asks[asks.length - 1][0] - bids[0][0] : NaN;
      el.innerHTML = asks.map(x => row(x, 'ask')).join('') + '<div class="lv mid">' + this.t('spread') + ' ' + K.fmtPrice(spread) + '</div>' + bids.map(x => row(x, 'bid')).join('');
      const sp = $('[data-side-panel="dom"] [data-dom-spread]'); if (sp && bids[0]) sp.textContent = K.fmtPrice(bids[0][0]) + ' / ' + K.fmtPrice(asks[asks.length - 1] ? asks[asks.length - 1][0] : NaN);
    }
    drawTape(tape) {
      const el = $('[data-side-panel="dom"] [data-tape]'); if (!el) return;
      el.innerHTML = tape.map(tr => '<div class="tp ' + (tr.m ? 'down' : 'up') + '"><span>' + new Date(tr.t).toLocaleTimeString(undefined, { hour12: false }) + '</span><span>' + K.fmtPrice(tr.p) + '</span><span>' + K.fmtCompact(tr.q) + '</span></div>').join('');
    }
    lastPrice(key) { return F.price(key); }
    /* ---------- risk gate (PASS / BLOCK) and size by risk — TKRisk ---------- */
    gateInput() {
      const tk = this.ticket, key = this.domKey(), st = this.app.settings, N = window.TKNews, off = this.official;
      const entry = tk.type === 'market' ? this.lastPrice(key) : num(tk.price);
      const day = new Date().toDateString();
      const dayPnl = this.paper.history.filter(h => new Date(h.closedAt * 1000).toDateString() === day).reduce((s, h) => s + h.pnl, 0);
      const news = N && off && off.data ? N.tradeWindow(off.data.schedule, off.data.items, K.parseSymbol(key).symbol, Date.now()).state : 'green';
      return { side: tk.side, entry, sl: num(tk.sl), tp: num(tk.tp), usdt: num(tk.usdt), lev: Math.max(1, Math.min(125, Math.round(num(tk.lev) || 1))), equity: this.equity(), dayPnl,
        openCount: Object.keys(this.paper.positions).length, sameKeyOpen: !!this.paper.positions[key], news, usClosed: !!(this.stocks && this.stocks.closedFor(key)), limits: { riskPct: st.riskPct || 1, dayLossPct: st.dayLossPct || 3, maxPositions: st.maxPositions || 3 } };
    }
    gateFill(txt, p) { return txt.replace(/\{(\w+)\}/g, (m, k) => (p && p[k] != null ? esc(String(p[k])) : m)); }
    drawGate() {
      const el = $('[data-side-panel="dom"] [data-gate]'), R = window.TKRisk, t = this.t;
      if (!el || !R) return;
      const g = this.gateInput();
      if (!(g.entry > 0) || !(g.usdt > 0)) { el.innerHTML = ''; return; }
      const res = R.check(g), on = this.app.settings.riskGate !== false, icon = { ok: '✅', warn: '⚠️', block: '⛔' };
      el.className = 'tk-gate ' + (res.pass ? 'pass' : 'block');
      el.innerHTML = '<b>' + (res.pass ? '✅ ' + t('rg_pass') : '⛔ ' + t('rg_block')) + '</b>' + (on ? '' : ' <small>' + t('rg_off') + '</small>') +
        '<ul>' + res.items.map(x => '<li class="' + x.level + '">' + icon[x.level] + ' ' + this.gateFill(t(x.code), x.p) + '</li>').join('') + '</ul>';
    }
    sizeByRisk() {
      const R = window.TKRisk, t = this.t, g = this.gateInput();
      const sz = R && R.size({ entry: g.entry, sl: g.sl, riskPct: num(this.ticket.risk) || this.app.settings.riskPct || 1, equity: g.equity, lev: g.lev });
      if (!sz || !((g.side === 'buy') ? g.sl < g.entry : g.sl > g.entry)) { this.app.toast(t('rg_need_sl'), 'warn', 6000); return; }
      this.ticket.usdt = String(+sz.margin.toFixed(2));
      const inp = $('[data-side-panel="dom"] [data-tk="usdt"]'); if (inp) inp.value = this.ticket.usdt;
      this.drawGate();
      this.app.toast(this.gateFill(t('rg_sized'), { qty: K.fmtCompact(sz.qty), margin: sz.margin.toFixed(2), risk: sz.riskUsd.toFixed(2), stop: sz.stopPct.toFixed(2) }), 'ok', 7000);
    }
    placeOrder() {
      const tk = this.ticket, key = this.domKey(), t = this.t;
      const usdt = num(tk.usdt), lev = Math.max(1, Math.min(125, Math.round(num(tk.lev) || 1)));
      if (!(usdt > 0)) { this.app.toast(t('qty_usdt') + '?'); return; }
      if (window.TKRisk && this.app.settings.riskGate !== false) {
        const g = this.gateInput();
        if (g.entry > 0) {
          const res = window.TKRisk.check(g), bad = res.items.find(x => x.level === 'block');
          this.drawGate();
          if (bad) { this.app.toast('⛔ ' + this.gateFill(t(bad.code), bad.p), 'err', 8000); return; }
        }
      }
      const last = this.lastPrice(key);
      if (tk.type === 'market') {
        if (!Number.isFinite(last)) { this.app.toast(t('loading') + '…'); return; }
        this.fill(key, tk.side, last, usdt, lev, num(tk.sl), num(tk.tp));
      } else {
        const price = num(tk.price);
        if (!(price > 0)) { this.app.toast(t('price') + '?'); return; }
        this.paper.orders.push({ id: uid(), key, side: tk.side, price, usdt, lev, sl: num(tk.sl), tp: num(tk.tp), created: Date.now() });
        this.savePaper();
      }
      this.drawPaper();
    }
    usedMargin(exceptKey) { return Object.entries(this.paper.positions).reduce((s, [k, p]) => s + (k === exceptKey ? 0 : p.margin), 0); }
    upnl(key, p) { const px = this.lastPrice(key); return Number.isFinite(px) ? (p.side === 'long' ? px - p.entry : p.entry - px) * p.qty : 0; }
    equity() { return this.paper.balance + Object.entries(this.paper.positions).reduce((s, [k, p]) => s + this.upnl(k, p), 0); }
    fill(key, side, price, usdt, lev, sl, tp) {
      const fee = (this.app.settings.paperFee || 0.04) / 100;
      const notional = usdt * lev, qty = notional / price, dir = side === 'buy' ? 'long' : 'short';
      let pos = this.paper.positions[key];
      if (pos && pos.side !== dir) {
        const closeQty = Math.min(pos.qty, qty);
        this.realize(key, pos, closeQty, price, 'reverse');
        const rest = qty - closeQty;
        if (rest <= pos.qty * 1e-9) { this.savePaper(); return; }
        return this.fill(key, side, price, rest * price / lev, lev, sl, tp);
      }
      const free = this.equity() - this.usedMargin();
      if (usdt > free + 1e-9) { this.app.toast(this.t('balance') + ': ' + free.toFixed(2) + ' USDT'); return; }
      this.paper.balance -= notional * fee;
      if (pos) { const q = pos.qty + qty; pos.entry = (pos.entry * pos.qty + price * qty) / q; pos.qty = q; pos.margin += usdt; pos.fees += notional * fee; if (Number.isFinite(sl)) pos.sl = sl; if (Number.isFinite(tp)) pos.tp = tp; }
      else this.paper.positions[key] = { id: uid(), side: dir, qty, entry: price, lev, margin: usdt, sl: Number.isFinite(sl) ? sl : null, tp: Number.isFinite(tp) ? tp : null, openedAt: Math.floor(Date.now() / 1000), fees: notional * fee };
      this.jsyncOpen(key, this.paper.positions[key]);
      this.savePaper();
      this.app.toast('Paper ' + side.toUpperCase() + ' ' + key + ' @ ' + K.fmtPrice(price), 'ok');
    }
    realize(key, pos, qty, price, reason) {
      const fee = (this.app.settings.paperFee || 0.04) / 100;
      const gross = (pos.side === 'long' ? price - pos.entry : pos.entry - price) * qty;
      const exitFee = price * qty * fee, entryFeePart = pos.fees * qty / pos.qty;
      this.paper.balance += gross - exitFee;
      this.paper.history.unshift({ id: uid(), key, side: pos.side === 'long' ? 'buy' : 'sell', entry: pos.entry, exit: price, qty, pnl: gross - exitFee - entryFeePart, fees: exitFee + entryFeePart, openedAt: pos.openedAt, closedAt: Math.floor(Date.now() / 1000), reason, sl: pos.sl, tp: pos.tp, lev: pos.lev, posId: pos.id });
      this.paper.history = this.paper.history.slice(0, 500);
      pos.margin *= 1 - qty / pos.qty; pos.fees -= entryFeePart; pos.qty -= qty;
      if (pos.qty <= 1e-12) { delete this.paper.positions[key]; this.jsyncClosed(key, pos); }
      else this.jsyncOpen(key, pos);
      this.renderTrades();
    }
    closePosition(key, price, reason) {
      const pos = this.paper.positions[key]; if (!pos) return;
      const px = Number.isFinite(price) ? price : this.lastPrice(key);
      if (!Number.isFinite(px)) return;
      this.realize(key, pos, pos.qty, px, reason);
      this.savePaper(); this.drawPaper();
    }
    paperTick(market) {
      let changed = false;
      for (const o of this.paper.orders.slice()) {
        if (K.parseSymbol(o.key).market !== market) continue;
        const px = this.lastPrice(o.key); if (!Number.isFinite(px)) continue;
        if ((o.side === 'buy' && px <= o.price) || (o.side === 'sell' && px >= o.price)) {
          this.paper.orders = this.paper.orders.filter(x => x !== o);
          this.fill(o.key, o.side, o.price, o.usdt, o.lev, o.sl, o.tp); changed = true;
        }
      }
      for (const [key, p] of Object.entries(this.paper.positions)) {
        if (K.parseSymbol(key).market !== market) continue;
        const px = this.lastPrice(key); if (!Number.isFinite(px)) continue;
        const L = p.side === 'long';
        if (p.sl && (L ? px <= p.sl : px >= p.sl)) { this.realize(key, p, p.qty, p.sl, 'sl'); changed = true; }
        else if (p.tp && (L ? px >= p.tp : px <= p.tp)) { this.realize(key, p, p.qty, p.tp, 'tp'); changed = true; }
        else if (this.upnl(key, p) <= -p.margin * 0.98) { this.realize(key, p, p.qty, px, 'liquidation'); changed = true; }
      }
      if (changed) { this.savePaper(); this.app.toast('Paper: ' + this.t('history'), 'ok'); }
    }
    /* ---------- live link with the trade journal (TKSync) ---------- */
    initJournalSync() {
      const S = window.TKSync;
      this.jsync = null;
      if (!S) return;
      this.jsync = new S.Syncer({ load: () => LS.get('tkt_jsync', null), save: st => LS.set('tkt_jsync', st), cloud: () => window.TradingCloud || null, notify: ids => S.notifyJournal(ids), now: () => Date.now() });
      this.jsync.onChange(() => { this.paperDirty = true; });
      // positions opened before the link existed get an id and are sent once
      let changed = false;
      for (const [k, p] of Object.entries(this.paper.positions)) if (!p.id) { p.id = uid(); changed = true; this.jsyncOpen(k, p); }
      if (changed) LS.set('tkt_paper', this.paper);
      const go = () => { if (!document.hidden) this.syncJournal(); };
      setTimeout(go, 2500);
      setInterval(go, 60000);
      window.addEventListener('online', go);
      document.addEventListener('visibilitychange', go);
      document.addEventListener('journal:cloud-session', go);
      try { if (typeof BroadcastChannel !== 'undefined') { this.jchan = new BroadcastChannel(S.CHANNEL); this.jchan.onmessage = e => { if (e.data && e.data.type === 'journal-closed') this.syncJournal(); }; } } catch (_) { /* ignore */ }
    }
    syncOn() { return !!this.jsync && this.app.settings.journalSync !== false; }
    jsyncOpen(key, pos) {
      if (!this.syncOn() || !pos.id) return;
      this.jsync.enqueue(window.TKSync.openTrade(key, pos, { deposit: this.app.settings.paperBalance }));
      this.syncSoon();
    }
    jsyncClosed(key, pos) {
      if (!this.syncOn() || !pos.id) return;
      const pieces = this.paper.history.filter(h => h.posId === pos.id);
      if (!pieces.length) return;
      pieces.forEach(h => { h.sent = true; });
      this.jsync.enqueue(window.TKSync.closedTrade(key, pos, pieces, { deposit: this.app.settings.paperBalance }));
      this.syncSoon();
    }
    syncSoon() { clearTimeout(this.syncT); this.syncT = setTimeout(() => this.syncJournal(), 1200); }
    async syncJournal() {
      if (!this.syncOn()) return;
      const P = window.TKSync.PREFIX;
      const open = Object.entries(this.paper.positions).filter(([, p]) => p.id);
      const closed = await this.jsync.flush(open.map(([, p]) => P + p.id));
      let n = 0;
      for (const id of closed || []) {
        const hit = open.find(([, p]) => P + p.id === id);
        if (!hit || this.paper.positions[hit[0]] !== hit[1]) continue;
        const before = Object.keys(this.paper.positions).length;
        this.closePosition(hit[0], NaN, 'journal');
        if (Object.keys(this.paper.positions).length < before) { n++; this.app.toast(this.t('js_closed') + ': ' + hit[0], 'ok', 6000); }
      }
      if (n) this.syncSoon();
    }
    jsyncChip() {
      const t = this.t;
      if (!this.jsync) return '';
      if (!this.syncOn()) return '<button type="button" class="tk-jsync off" data-jsync title="' + esc(t('js_tip')) + '">🔗 ' + t('js_off') + '</button>';
      const st = this.jsync.status();
      let cls = 'ok', txt = '✓ ' + t('js_ok');
      if (st.lastErr === 'login') { cls = 'warn'; txt = '🔑 ' + t('js_login') + (st.pending ? ' · ' + st.pending : ''); }
      else if (st.lastErr) { cls = 'bad'; txt = '⚠ ' + t('js_err') + (st.pending ? ' · ' + st.pending : ''); }
      else if (st.pending) { cls = 'warn'; txt = '⏳ ' + t('js_wait') + ' ' + st.pending; }
      else if (!st.lastOk) { cls = 'warn'; txt = '🔗 ' + t('js_ready'); }
      const tip = t('js_tip') + (st.lastOk ? '\n' + t('js_last') + ': ' + new Date(st.lastOk).toLocaleTimeString() : '') + (st.lastErr && st.lastErr !== 'login' ? '\n' + st.lastErr : '');
      return '<button type="button" class="tk-jsync ' + cls + '" data-jsync title="' + esc(tip) + '">' + esc(txt) + '</button>';
    }
    jsyncAllOpen() {
      if (!this.syncOn()) return;
      for (const [k, p] of Object.entries(this.paper.positions)) { if (!p.id) p.id = uid(); this.jsyncOpen(k, p); }
      this.savePaper();
    }
    jsyncClick() {
      if (!this.syncOn()) { this.app.settings.journalSync = true; LS.set('tkt_settings', this.app.settings); this.jsyncAllOpen(); this.drawPaper(); return; }
      const st = this.jsync.status();
      if (st.lastErr === 'login') this.app.toast(this.t('js_login_help'), '', 9000);
      this.syncJournal().then(() => this.drawPaper());
    }
    drawPaper() {
      this.paperDirty = false;
      this.drawGate();
      const el = $('[data-side-panel="dom"] [data-paper]'); if (!el) return;
      const t = this.t, eq = this.equity();
      const pos = Object.entries(this.paper.positions);
      el.innerHTML = '<div class="tk-acct"><span>' + t('balance') + ' <b>' + this.paper.balance.toFixed(2) + '</b></span><span>' + t('equity') + ' <b class="' + (eq >= this.paper.balance ? 'up' : 'down') + '">' + eq.toFixed(2) + '</b></span>' + this.jsyncChip() + '<button type="button" data-reset-paper title="' + esc(t('reset_paper')) + '">↺</button></div>' +
        '<h4>' + t('positions') + '</h4>' + (pos.length ? pos.map(([k, p]) => { const u = this.upnl(k, p); return '<div class="tk-pos"><b class="' + (p.side === 'long' ? 'up' : 'down') + '">' + p.side.toUpperCase() + ' ×' + p.lev + '</b> ' + esc(k) + ' <span>' + (+p.qty.toPrecision(4)) + ' @ ' + K.fmtPrice(p.entry) + '</span> <i class="' + (u >= 0 ? 'up' : 'down') + '">' + (u >= 0 ? '+' : '') + u.toFixed(2) + '</i>' + (p.sl ? ' <small>SL ' + K.fmtPrice(p.sl) + '</small>' : '') + (p.tp ? ' <small>TP ' + K.fmtPrice(p.tp) + '</small>' : '') + ' <button type="button" data-close-pos="' + esc(k) + '">' + t('flatten') + '</button></div>'; }).join('') : '<p class="tk-hint">' + t('no_positions') + '</p>') +
        (this.paper.orders.length ? '<h4>' + t('orders') + '</h4>' + this.paper.orders.map(o => '<div class="tk-pos"><b class="' + (o.side === 'buy' ? 'up' : 'down') + '">' + o.side.toUpperCase() + '</b> ' + esc(o.key) + ' ' + K.fmtPrice(o.price) + ' · ' + o.usdt + '$ ×' + o.lev + ' <button type="button" data-cancel="' + o.id + '">' + t('cancel_order') + '</button></div>').join('') : '');
    }

    /* ================= PORTFOLIO ================= */
    get portfolio() { return this.pf.list.find(p => p.id === this.pf.active) || this.pf.list[0]; }
    savePf() { LS.set('tkt_portfolios', this.pf); }
    holdings(pf) {
      const map = new Map();
      for (const tx of pf.tx.slice().sort((a, b) => a.date.localeCompare(b.date))) {
        const h = map.get(tx.key) || { key: tx.key, qty: 0, cost: 0, realized: 0, fees: 0 };
        if (tx.side === 'buy') { h.cost += tx.qty * tx.price + (tx.fee || 0); h.qty += tx.qty; }
        else { const avg = h.qty ? h.cost / h.qty : 0, q = Math.min(tx.qty, h.qty); h.realized += (tx.price - avg) * q - (tx.fee || 0); h.cost -= avg * q; h.qty -= q; }
        h.fees += tx.fee || 0;
        map.set(tx.key, h);
      }
      return [...map.values()];
    }
    renderPortfolio() {
      const root = $('[data-side-panel="portfolio"]'), t = this.t, pf = this.portfolio;
      const today = new Date().toISOString().slice(0, 10);
      root.innerHTML = '<div class="tk-ph"><select data-pf-sel>' + this.pf.list.map(p => '<option value="' + p.id + '"' + (p.id === pf.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select><button type="button" data-pf-new title="' + esc(t('pf_new')) + '">＋</button><button type="button" data-pf-ren title="' + esc(t('wl_rename')) + '">✎</button><button type="button" data-pf-del title="' + esc(t('delete')) + '">✕</button><button type="button" data-pf-exp title="CSV">⇩</button><button type="button" data-pf-imp title="' + esc(t('import')) + '">⇧</button></div>' +
        '<div data-pf-sum></div><table class="tk-table"><thead><tr><th>' + t('symbol') + '</th><th>' + t('qty') + '</th><th>' + t('avg_cost') + '</th><th>' + t('last') + '</th><th>' + t('upnl') + '</th></tr></thead><tbody data-pf-rows></tbody></table>' +
        '<details><summary>' + t('pf_add_tx') + '</summary><div class="tk-pfform"><input data-f="key" placeholder="BTCUSDT"><select data-f="side"><option value="buy">buy</option><option value="sell">sell</option></select><input data-f="qty" type="number" step="any" placeholder="' + esc(t('qty')) + '"><input data-f="price" type="number" step="any" placeholder="' + esc(t('price')) + '"><input data-f="fee" type="number" step="any" placeholder="' + esc(t('fee')) + '"><input data-f="date" type="date" value="' + today + '"><button type="button" class="primary" data-pf-add>' + t('add') + '</button></div></details>' +
        '<details><summary>' + t('transactions') + ' (' + pf.tx.length + ')</summary><table class="tk-table"><tbody>' + pf.tx.slice().reverse().map(x => '<tr><td>' + esc(x.date) + '</td><td>' + esc(x.key) + '</td><td class="' + (x.side === 'buy' ? 'up' : 'down') + '">' + x.side + '</td><td class="num">' + x.qty + '</td><td class="num">' + K.fmtPrice(x.price) + '</td><td><button type="button" data-tx-rm="' + x.id + '">✕</button></td></tr>').join('') + '</tbody></table></details>';
      root.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.hasAttribute('data-pf-new')) { const n = prompt(t('pf_name'), ''); if (n) { const id = uid(); this.pf.list.push({ id, name: n.slice(0, 40), tx: [] }); this.pf.active = id; } }
        else if (b.hasAttribute('data-pf-ren')) { const n = prompt(t('pf_name'), pf.name); if (n) pf.name = n.slice(0, 40); }
        else if (b.hasAttribute('data-pf-del')) { if (this.pf.list.length > 1 && confirm(t('delete') + ' «' + pf.name + '»?')) { this.pf.list = this.pf.list.filter(p => p !== pf); this.pf.active = this.pf.list[0].id; } }
        else if (b.hasAttribute('data-pf-exp')) { this.app.download(pf.name.replace(/\W+/g, '_') + '_transactions.csv', K.toCSV(['date', 'symbol', 'side', 'qty', 'price', 'fee'], pf.tx.map(x => [x.date, x.key, x.side, x.qty, x.price, x.fee || 0])), 'text/csv'); return; }
        else if (b.hasAttribute('data-pf-imp')) {
          this.app.pickFile('.csv', txt => {
            const lines = txt.split(/\r?\n/).filter(Boolean); if (/date/i.test(lines[0])) lines.shift();
            for (const ln of lines) { const [date, sym, side, qty, price, fee] = ln.split(/[;,]/).map(s => s.replace(/^"|"$/g, '').trim()); if (num(qty) > 0 && num(price) > 0) pf.tx.push({ id: uid(), date: date || today, key: K.parseSymbol(sym).key, side: /sell/i.test(side) ? 'sell' : 'buy', qty: num(qty), price: num(price), fee: num(fee) || 0 }); }
            this.savePf(); this.renderPortfolio();
          });
          return;
        } else if (b.hasAttribute('data-pf-add')) {
          const f = k => root.querySelector('[data-f="' + k + '"]').value;
          const key = K.parseSymbol(f('key')).key, qty = num(f('qty')), price = num(f('price')) || this.lastPrice(key);
          if (!key || !(qty > 0) || !(price > 0)) { this.app.toast(t('qty') + ' / ' + t('price') + '?'); return; }
          pf.tx.push({ id: uid(), date: f('date') || today, key, side: f('side'), qty, price, fee: num(f('fee')) || 0 });
          if (/\.P$/.test(key)) F.startHub('futures');
        } else if (b.dataset.txRm) pf.tx = pf.tx.filter(x => x.id !== b.dataset.txRm);
        else return;
        this.savePf(); this.renderPortfolio();
      };
      root.querySelector('[data-pf-sel]').onchange = e => { this.pf.active = e.target.value; this.savePf(); this.renderPortfolio(); };
      this.drawPortfolioRows();
    }
    drawPortfolioRows() {
      this.pfDirty = false;
      const root = $('[data-side-panel="portfolio"]'); if (!root || !root.querySelector('[data-pf-rows]')) return;
      const hs = this.holdings(this.portfolio);
      let value = 0, cost = 0, realized = 0;
      const rows = hs.map(h => {
        const px = this.lastPrice(h.key), val = h.qty * px, up = val - h.cost;
        if (Number.isFinite(val)) value += val; cost += h.cost; realized += h.realized;
        return h.qty > 1e-12 ? '<tr data-k="' + esc(h.key) + '"><td class="sym">' + esc(h.key) + '</td><td class="num">' + +h.qty.toPrecision(6) + '</td><td class="num">' + K.fmtPrice(h.qty ? h.cost / h.qty : 0) + '</td><td class="num">' + K.fmtPrice(px) + '</td><td class="num ' + (up >= 0 ? 'up' : 'down') + '">' + (Number.isFinite(up) ? (up >= 0 ? '+' : '') + up.toFixed(2) : '…') + '</td></tr>' : '';
      }).join('');
      root.querySelector('[data-pf-rows]').innerHTML = rows;
      root.querySelector('[data-pf-sum]').innerHTML = '<div class="tk-acct"><span>' + this.t('value') + ' <b>' + value.toFixed(2) + '</b></span><span>' + this.t('upnl') + ' <b class="' + (value - cost >= 0 ? 'up' : 'down') + '">' + (value - cost).toFixed(2) + '</b></span><span>' + this.t('rpnl') + ' <b class="' + (realized >= 0 ? 'up' : 'down') + '">' + realized.toFixed(2) + '</b></span></div>';
      root.querySelector('[data-pf-rows]').onclick = e => { const tr = e.target.closest('[data-k]'); if (tr) this.app.setSymbol(tr.dataset.k); };
    }

    /* ================= STRATEGY TESTER ================= */
    renderTester() {
      const root = $('[data-dock-panel="tester"]'), t = this.t, b = this.bt;
      root.innerHTML = '<div class="tk-tester"><form class="tk-tester-form" novalidate>' +
        '<label>' + t('tester_strategy') + '<select name="preset">' + Object.entries(A.STRATEGIES).map(([k, s]) => '<option value="' + k + '"' + (b.preset === k ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '<option value="custom"' + (b.preset === 'custom' ? ' selected' : '') + '>Custom</option></select></label>' +
        '<label>' + t('tester_code') + '<textarea name="code" rows="7" spellcheck="false">' + esc(b.code) + '</textarea></label>' +
        '<div class="tk-grid2"><label>' + t('tester_direction') + '<select name="direction">' + ['both', 'long', 'short'].map(d => '<option value="' + d + '"' + (b.direction === d ? ' selected' : '') + '>' + t(d) + '</option>').join('') + '</select></label>' +
        ['capital', 'sizePct', 'commission', 'slippage', 'sl', 'tp'].map(k => '<label>' + t({ capital: 'capital', sizePct: 'size_pct', commission: 'commission', slippage: 'slippage', sl: 'sl_pct', tp: 'tp_pct' }[k]) + '<input type="number" step="any" min="0" name="' + k + '" value="' + b[k] + '"></label>').join('') +
        '<label>' + t('intrabar') + '<select name="intrabar">' + [['pessimistic', 'ib_pess'], ['optimistic', 'ib_opt'], ['detail', 'ib_detail']].map(([v, l]) => '<option value="' + v + '"' + (b.intrabar === v ? ' selected' : '') + '>' + t(l) + '</option>').join('') + '</select></label>' +
        '<label>' + t('deep_bars') + '<select name="deep">' + [0, 5000, 10000, 20000, 40000].map(n => '<option value="' + n + '"' + (+b.deep === n ? ' selected' : '') + '>' + (n || '—') + '</option>').join('') + '</select></label>' +
        '<label class="tk-chk"><input type="checkbox" name="show"' + (b.show ? ' checked' : '') + '> ' + t('show_on_chart') + '</label></div>' +
        '<div class="tk-row"><button type="button" class="primary" data-run>▶ ' + t('run') + '</button><button type="button" data-btclear>' + t('clear') + '</button><button type="button" data-btcsv>CSV</button><span class="muted" data-btstatus></span></div><details><summary>' + t('script_help') + '</summary><p class="tk-hint mono">' + esc(I.SCRIPT_HELP) + '</p></details></form>' +
        '<div class="tk-tester-out"><div class="tk-stats" data-stats></div><div class="tk-bt-verdict" data-btverdict>' + this.btGuideHtml() + '</div><div class="tk-equity" data-equity></div><div class="tk-bt-trades" data-bttrades></div></div></div>';
      const form = root.querySelector('.tk-tester-form');
      form.addEventListener('submit', e => e.preventDefault());
      form.querySelector('[name=preset]').onchange = e => { b.preset = e.target.value; if (A.STRATEGIES[b.preset]) form.querySelector('[name=code]').value = A.STRATEGIES[b.preset].code; };
      form.querySelector('[name=code]').oninput = () => { form.querySelector('[name=preset]').value = 'custom'; b.preset = 'custom'; };
      root.querySelector('[data-run]').onclick = () => this.runBacktest(form);
      root.querySelector('[data-btclear]').onclick = () => { this.btResult = null; root.querySelector('[data-stats]').innerHTML = ''; root.querySelector('[data-btverdict]').innerHTML = this.btGuideHtml(); root.querySelector('[data-equity]').innerHTML = ''; root.querySelector('[data-bttrades]').innerHTML = ''; if (this.btPane) this.btPane.showBacktest(null); };
      root.querySelector('[data-btcsv]').onclick = () => {
        const r = this.btResult; if (!r) return;
        this.app.download('strategy_trades_' + (this.btKey || '') + '.csv', K.toCSV(['#', 'dir', 'entry_time', 'entry_price', 'exit_time', 'exit_price', 'qty', 'pnl', 'pnl_pct', 'fees', 'bars', 'reason', 'cum_pnl'], r.trades.map((x, k) => [k + 1, x.dir, new Date(this.btPane.realTime(x.entryTime) * 1000).toISOString(), x.entryPrice, new Date(this.btPane.realTime(x.exitTime) * 1000).toISOString(), x.exitPrice, x.qty, x.pnl, x.pnlPct, x.fees, x.bars, x.reason, x.cumPnl])), 'text/csv');
      };
    }
    async runBacktest(form) {
      const t = this.t, b = this.bt, pane = this.app.active, status = $('[data-btstatus]');
      if (!pane || !pane.display || !pane.display.bars.length || pane.display.line) { this.app.toast(t('bt_need_chart')); return; }
      Object.assign(b, { code: form.code.value, direction: form.direction.value, intrabar: form.intrabar.value, deep: +form.deep.value, show: form.show.checked });
      for (const k of ['capital', 'sizePct', 'commission', 'slippage', 'sl', 'tp']) b[k] = Math.max(0, num(form[k].value) || 0);
      if (!b.capital) b.capital = 10000; if (!b.sizePct) b.sizePct = 100;
      LS.set('tkt_tester', b);
      try {
        if (b.deep && pane.ds.bars.length < b.deep && pane.ds.canMore && !pane.replay.active) {
          status.textContent = t('bt_loading_hist') + '…';
          let guard = 0;
          while (pane.ds.bars.length < b.deep && pane.ds.canMore && guard++ < 40) {
            const added = await pane.ds.loadMore(Math.min(5000, b.deep - pane.ds.bars.length));
            status.textContent = t('bt_loading_hist') + ' ' + pane.ds.bars.length.toLocaleString() + ' / ' + b.deep.toLocaleString();
            if (!added) break;
          }
          pane.render(true); pane.refreshIndicators();
        }
        status.textContent = t('bt_running');
        await new Promise(r => setTimeout(r, 20));
        const bars = pane.display.bars;
        const vars = I.runScript(b.code, I.context(bars)).vars;
        if (!vars.long_entry && !vars.short_entry) throw new Error('long_entry / short_entry = ?');
        const sig = { longEntry: vars.long_entry, longExit: vars.long_exit, shortEntry: vars.short_entry, shortExit: vars.short_exit };
        const per = pane.ds.periodSec || 3600;
        const opts = { capital: b.capital, sizePct: b.sizePct, commission: b.commission, slippage: b.slippage, sl: b.sl, tp: b.tp, direction: b.direction, intrabar: b.intrabar === 'optimistic' ? 'optimistic' : 'pessimistic', barsPerYear: Math.round(365 * 86400 / per) };
        let res = A.backtest(bars, sig, opts);
        if (b.intrabar === 'detail' && res.ambiguous.length && !pane.display.synthetic && pane.ds.iv.kind === 'time' && !pane.ds.formula) {
          const ltf = per <= 60 ? (pane.ds.market === 'spot' ? '1s' : null) : per <= 3600 ? '1m' : per <= 86400 ? '5m' : '1h';
          if (ltf) {
            const resolve = {};
            const list = res.ambiguous.slice(-150);
            let k = 0;
            for (const amb of list) {
              status.textContent = t('bt_detail') + ' ' + (++k) + '/' + list.length;
              const ltfBars = await F.klines(pane.ds.market, pane.ds.symbol, ltf, { startTime: amb.time * 1000, endTime: (amb.time + per) * 1000 - 1, limit: 1000 });
              const r = A.resolveIntrabar(ltfBars, amb.side, amb.sl, amb.tp);
              if (r) resolve[bars.findIndex(x => x.time === amb.time)] = r;
            }
            res = A.backtest(bars, sig, Object.assign(opts, { resolve }));
            res.detailResolved = Object.keys(resolve).length;
          }
        }
        this.btResult = res; this.btPane = pane; this.btKey = pane.ds.key + '_' + pane.ds.iv.label;
        if (b.show) pane.showBacktest(res); else pane.showBacktest(null);
        this.drawBacktest(res, pane);
        status.textContent = t('bt_done') + ' · ' + bars.length.toLocaleString() + ' ' + t('bars') + (res.detailResolved ? ' · LTF ✓' + res.detailResolved : '');
      } catch (e) { status.textContent = '⚠ ' + e.message; }
    }
    /** Before the first run: how to use the tester and where to look, in plain words. */
    btGuideHtml() {
      const t = this.t;
      return '<details open class="tk-bt-guide"><summary>📘 ' + t('bg_how') + '</summary><ol>' + [1, 2, 3, 4, 5].map(i => '<li>' + t('bg_step' + i) + '</li>').join('') + '</ol></details>' +
        '<details class="tk-bt-guide"><summary>👀 ' + t('bg_look') + '</summary><ol>' + [1, 2, 3, 4, 5, 6, 7].map(i => '<li>' + t('bg_look' + i) + '</li>').join('') + '</ol></details>';
    }
    /** After a run: verdict, why, what to try, checklist. */
    /** Time machine: the same trades replayed 10,000 times in random order (TKRisk.montecarlo). */
    mcHtml(r) {
      const R = window.TKRisk, t = this.t;
      if (!R || !r || !r.trades) return '';
      const m = R.montecarlo(r.trades.map(x => x.pnl), this.bt.capital, { seed: r.trades.length + 7 }), v = R.mcVerdict(m);
      const pct = x => (x >= 0 ? '+' : '') + x.toFixed(1) + '%';
      let h = '<section class="tk-mc"><h5>' + this.gateFill(t('mc_title'), { runs: '10 000' }) + '</h5><p class="tk-hint">' + t('mc_note') + '</p>';
      if (m) {
        const cell = (k, val, cls, p) => '<div class="' + (cls || '') + '"><span>' + this.gateFill(t(k), p) + '</span><b>' + val + '</b></div>';
        h += '<div class="tk-mc-grid">' + cell('mc_p5', pct(m.ret.p5), m.ret.p5 >= 0 ? 'up' : 'down') + cell('mc_p50', pct(m.ret.p50), m.ret.p50 >= 0 ? 'up' : 'down') + cell('mc_p95', pct(m.ret.p95), m.ret.p95 >= 0 ? 'up' : 'down') +
          cell('mc_dd50', '−' + m.dd.p50.toFixed(1) + '%') + cell('mc_dd95', '−' + m.dd.p95.toFixed(1) + '%', 'down') + cell('mc_loss', m.probLoss.toFixed(0) + '%', m.probLoss > 35 ? 'down' : '') + cell('mc_deep', m.probDeepDD.toFixed(0) + '%', m.probDeepDD > 10 ? 'down' : '', { dd: m.ddLimit }) + '</div>';
      }
      return h + '<p class="tk-mc-v ' + v + '">' + { go: '✅', tune: '⚠️', no: '❌', few: 'ℹ️' }[v] + ' ' + t('mc_v_' + v) + '</p></section>';
    }
    btVerdictHtml(s, pane, r) {
      const t = this.t, G = window.TKGrade; if (!G) return '';
      const where = (pane && pane.ds ? pane.ds.key + ' ' + pane.ds.iv.label : '?');
      const store = LS.get('tkt_bt_runs', {}), mem = G.remember(store, this.bt.code, where, s); LS.set('tkt_bt_runs', store);
      const ck = G.checklist(s, this.bt, mem.others), v = G.verdict(ck, s);
      const fill = (txt, p) => txt.replace(/\{(\w+)\}/g, (m, k) => (p && p[k] != null ? esc(String(p[k])) : m));
      let h = '<div class="tk-bt-v ' + v + '"><b>' + { go: '✅', tune: '⚠️', no: '❌' }[v] + ' ' + t('bg_v_' + v) + '</b><small>' + esc(where) + ' · ' + t('bg_v_' + v + '_t') + '</small></div>';
      h += '<div class="tk-bt-cols"><section><h5>' + t('bg_why') + '</h5><ul>' + G.reasons(s, this.bt).map(([k, p]) => '<li>' + fill(t(k), p) + '</li>').join('') + '</ul></section>';
      h += '<section><h5>' + t('bg_try') + '</h5><ul>' + G.fixes(s, this.bt, this.bt.code).map(([k, code]) => '<li>' + t(k) + (code ? '<pre class="mono">' + esc(code) + '</pre>' : '') + '</li>').join('') + '</ul></section>';
      h += '<section><h5>' + t('bg_check') + '</h5><ul class="tk-bt-ck">' + ck.map(([k, ok]) => '<li class="' + (ok ? 'ok' : 'no') + '">' + (ok ? '✅' : '⬜') + ' ' + t(k) + (k === 'ck_other' && mem.others.length ? ' <small>(' + esc(mem.others.join(', ')) + ')</small>' : '') + '</li>').join('') + '</ul><p class="tk-hint">' + t('bg_check_note') + '</p></section></div>';
      return h + this.mcHtml(r) + this.btGuideHtml().replace('<details open', '<details');
    }
    drawBacktest(r, pane) {
      const t = this.t, s = r.stats, money = v => (v >= 0 ? '+' : '') + v.toFixed(2);
      const G = window.TKGrade, gr = G ? G.grades(s, this.bt) : {}, badge = { good: '✅', warn: '⚠️', bad: '❌', info: '' };
      const card = (l, v, cls) => '<div class="g-' + (gr[l] || 'info') + '" title="' + esc(t('tip_' + l)) + '"><span>' + esc(t(l)) + ' <i>' + (badge[gr[l]] || '') + '</i></span><b class="' + (cls || '') + '">' + v + '</b></div>';
      $('[data-stats]').innerHTML = card('st_net', money(s.netProfit) + ' <small>' + K.fmtPct(s.netPct) + '</small>', s.netProfit >= 0 ? 'up' : 'down') + card('st_trades', s.trades + ' <small>L' + s.longs + ' / S' + s.shorts + '</small>') +
        card('st_winrate', s.winRate.toFixed(1) + '%') + card('st_pf', Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '∞') + card('st_dd', s.maxDrawdown.toFixed(2) + ' <small>' + s.maxDrawdownPct.toFixed(2) + '%</small>', 'down') +
        card('st_avg', money(s.avgTrade)) + card('st_sharpe', s.sharpe.toFixed(2)) + card('st_sortino', s.sortino.toFixed(2)) + card('st_bh', K.fmtPct(s.buyHoldPct)) + card('st_exposure', s.exposurePct.toFixed(1) + '%') +
        card('st_fees', s.commission.toFixed(2)) + card('st_avgbars', s.avgBars.toFixed(1)) + card('st_largest_win', money(s.largestWin), 'up') + card('st_largest_loss', money(s.largestLoss), 'down') + card('st_ambiguous', String(s.ambiguousBars));
      const vEl = $('[data-btverdict]'); if (vEl) vEl.innerHTML = this.btVerdictHtml(s, pane, r);
      const eqEl = $('[data-equity]');
      eqEl.innerHTML = '';
      if (this.eqChart) { try { this.eqChart.remove(); } catch (_) { /* gone */ } }
      const th = window.TKChart.theme();
      this.eqChart = LW.createChart(eqEl, { autoSize: true, layout: { background: { type: 'solid', color: 'transparent' }, textColor: th.text, fontSize: 10 }, grid: { vertLines: { visible: false }, horzLines: { color: th.grid } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true }, handleScroll: false, handleScale: false });
      const eq = this.eqChart.addSeries(LW.BaselineSeries, { baseValue: { type: 'price', price: this.bt.capital }, topLineColor: th.up, bottomLineColor: th.down, topFillColor1: window.TKChart.alpha(th.up, 0.3), topFillColor2: window.TKChart.alpha(th.up, 0.02), bottomFillColor1: window.TKChart.alpha(th.down, 0.02), bottomFillColor2: window.TKChart.alpha(th.down, 0.3), lineWidth: 2, priceLineVisible: false });
      const step = Math.max(1, Math.floor(r.equity.length / 3000));
      eq.setData(r.equity.filter((_, i) => i % step === 0 || i === r.equity.length - 1).map(e => ({ time: e.time, value: e.value })));
      this.eqChart.applyOptions({ localization: { timeFormatter: x => new Date(pane.realTime(x) * 1000).toLocaleString() }, timeScale: { tickMarkFormatter: x => new Date(pane.realTime(x) * 1000).toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' }) } });
      this.eqChart.timeScale().fitContent();
      $('[data-bttrades]').innerHTML = '<table class="tk-table"><thead><tr><th>#</th><th>' + t('side') + '</th><th>' + t('entry') + '</th><th>' + t('exit') + '</th><th>' + t('pnl') + '</th><th>' + t('reason') + '</th></tr></thead><tbody>' +
        r.trades.slice(-300).reverse().map((x, k) => '<tr data-i="' + x.entryIdx + '"><td>' + (r.trades.length - k) + '</td><td class="' + (x.dir === 'long' ? 'up' : 'down') + '">' + x.dir + '</td><td>' + fmtTime(pane.realTime(x.entryTime)) + '<br><small>' + K.fmtPrice(x.entryPrice) + '</small></td><td>' + fmtTime(pane.realTime(x.exitTime)) + '<br><small>' + K.fmtPrice(x.exitPrice) + '</small></td><td class="num ' + (x.pnl >= 0 ? 'up' : 'down') + '">' + money(x.pnl) + '<br><small>' + K.fmtPct(x.pnlPct) + '</small></td><td class="muted">' + x.reason + '</td></tr>').join('') + '</tbody></table>';
      $('[data-bttrades]').onclick = e => { const tr = e.target.closest('[data-i]'); if (!tr) return; const i = +tr.dataset.i; pane.chart.timeScale().setVisibleLogicalRange({ from: i - 60, to: i + 60 }); };
    }

    /* ================= SCREENER ================= */
    renderScreener() {
      const root = $('[data-dock-panel="screener"]'), t = this.t, s = this.sc;
      root.innerHTML = '<div class="tk-scbar"><select data-sc="market"><option value="spot"' + (s.market === 'spot' ? ' selected' : '') + '>' + t('market_spot') + '</option><option value="futures"' + (s.market === 'futures' ? ' selected' : '') + '>' + t('market_futures') + '</option>' + (this.stocks ? '<option value="stocks"' + (s.market === 'stocks' ? ' selected' : '') + '>🇺🇸 ' + t('tab_stocks') + '</option>' : '') + '</select>' +
        '<select data-sc="quote">' + ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH', 'ALL'].map(q => '<option' + (q === s.quote ? ' selected' : '') + '>' + q + '</option>').join('') + '</select>' +
        '<label>' + t('sc_minvol') + '<input type="number" data-sc="minVol" value="' + s.minVol + '"></label><label>' + t('sc_chg') + '<input type="number" step="any" data-sc="chgMin" value="' + s.chgMin + '" class="sm"><input type="number" step="any" data-sc="chgMax" value="' + s.chgMax + '" class="sm"></label>' +
        '<input data-sc="q" placeholder="' + esc(t('search')) + '" value="' + esc(s.q) + '" class="sm2">' +
        '<label>' + t('sc_refresh') + '<select data-sc="refresh">' + [[1, 'sc_live'], [10, 'sc_10s'], [60, 'sc_1m']].map(([v, l]) => '<option value="' + v + '"' + (+s.refresh === v ? ' selected' : '') + '>' + t(l) + '</option>').join('') + '</select></label>' +
        '<span class="sep"></span><label>' + t('sc_tf') + '<select data-sc="tf">' + ['5m', '15m', '1h', '4h', '1D'].map(x => '<option' + (x === s.tf ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label><label>' + t('sc_top') + '<select data-sc="top">' + [25, 50, 100, 200].map(x => '<option' + (x === +s.top ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
        '<button type="button" data-sc-calc>' + t('sc_calc') + '</button><button type="button" data-sc-csv>CSV</button><span class="muted" data-sc-status></span></div><p class="tk-hint">' + t('sc_note') + '</p><div class="tk-scroll"><table class="tk-table tk-sc"><thead></thead><tbody></tbody></table></div>';
      root.oninput = root.onchange = e => {
        const k = e.target.dataset.sc; if (!k) return;
        s[k] = e.target.type === 'number' ? (e.target.value === '' ? '' : +e.target.value) : e.target.value;
        if (k === 'market') { F.startHub(this.scMkt()); this.tech.clear(); if (s.market === 'stocks' && this.stocks && !this.stocks.symbols.length) this.stocks.refresh().then(() => this.drawScreener()); }
        LS.set('tkt_screener', s); this.drawScreener();
      };
      root.querySelector('[data-sc-calc]').onclick = () => this.calcTech();
      root.querySelector('[data-sc-csv]').onclick = () => { const rows = this.screenRows(); this.app.download('screener_' + s.market + '.csv', K.toCSV(['symbol', 'last', 'chg24_pct', 'quote_vol', 'high', 'low', 'range_pct', 'rsi14', 'ema20_dist_pct', 'trend_50_200', 'atr_pct', 'chg_7bars_pct'], rows.map(r => { const x = this.tech.get(r.symbol) || {}; return [r.symbol, r.last, r.changePct, r.quoteVolume, r.high, r.low, r.range, x.rsi, x.ema20, x.trend, x.atr, x.chg7]; })), 'text/csv'); };
      root.querySelector('thead').onclick = e => { const th = e.target.closest('[data-sort]'); if (!th) return; s.dir = s.sort === th.dataset.sort ? -s.dir : -1; s.sort = th.dataset.sort; LS.set('tkt_screener', s); this.drawScreener(); };
      root.querySelector('tbody').onclick = e => {
        const tr = e.target.closest('[data-s]'); if (!tr) return;
        const key = this.scMkt() === 'futures' ? tr.dataset.s + '.P' : tr.dataset.s;
        if (e.target.closest('[data-wl]')) { if (!this.list.items.some(i => i.key === key)) { this.list.items.push({ key, flag: 0 }); this.saveWl(); this.renderWatchlist(); this.app.toast('+ ' + key); } return; }
        this.app.setSymbol(key);
      };
    }
    /** Screener market for the data feed: US stocks are Binance futures (TradFi perpetuals). */
    scMkt() { return this.sc.market === 'stocks' ? 'futures' : this.sc.market; }
    screenRows() {
      const s = this.sc, q = String(s.q || '').toUpperCase();
      let rows = [...F.hub[this.scMkt()].values()].filter(r => r.last > 0);
      if (s.market === 'stocks') { const set = new Set(this.stocks ? this.stocks.symbols : []); rows = rows.filter(r => set.has(r.symbol)); }
      if (s.quote !== 'ALL') rows = rows.filter(r => r.symbol.endsWith(s.quote));
      if (s.minVol !== '') rows = rows.filter(r => r.quoteVolume >= +s.minVol);
      if (s.chgMin !== '') rows = rows.filter(r => r.changePct >= +s.chgMin);
      if (s.chgMax !== '') rows = rows.filter(r => r.changePct <= +s.chgMax);
      if (q) rows = rows.filter(r => r.symbol.includes(q));
      rows = rows.map(r => Object.assign({}, r, { range: r.low ? (r.high / r.low - 1) * 100 : 0 }));
      const techKeys = ['rsi', 'ema20', 'trend', 'atr', 'chg7'];
      const v = r => (techKeys.includes(s.sort) ? ((this.tech.get(r.symbol) || {})[s.sort]) : r[s.sort]);
      rows.sort((a, b) => { const x = v(a), y = v(b); if (typeof x === 'string') return x.localeCompare(y) * s.dir; return ((Number.isFinite(x) ? x : -Infinity) - (Number.isFinite(y) ? y : -Infinity)) * s.dir || 0; });
      return rows;
    }
    drawScreener() {
      const root = $('[data-dock-panel="screener"]'); if (!root || !root.querySelector('tbody')) return;
      const t = this.t, s = this.sc;
      const cols = [['symbol', t('symbol')], ['last', t('last')], ['changePct', t('chg')], ['quoteVolume', t('vol')], ['range', 'Range %'], ['rsi', 'RSI 14'], ['ema20', 'Δ EMA20 %'], ['trend', 'EMA 50/200'], ['atr', 'ATR %'], ['chg7', '7 bars %']];
      root.querySelector('thead').innerHTML = '<tr>' + cols.map(([k, l]) => '<th data-sort="' + k + '" class="' + (s.sort === k ? 'sorted' : '') + '">' + esc(l) + (s.sort === k ? (s.dir < 0 ? ' ▾' : ' ▴') : '') + '</th>').join('') + '<th></th></tr>';
      const rows = this.screenRows();
      const st = root.querySelector('[data-sc-status]'); if (st && !this.calcBusy) st.textContent = rows.length + ' ' + t('sc_rows');
      root.querySelector('tbody').innerHTML = rows.slice(0, 300).map(r => {
        const x = this.tech.get(r.symbol) || {};
        const rsiCls = x.rsi >= 70 ? 'down' : x.rsi <= 30 ? 'up' : '';
        return '<tr data-s="' + esc(r.symbol) + '"><td class="sym">' + esc(r.symbol) + '</td><td class="num">' + K.fmtPrice(r.last) + '</td><td class="num ' + (r.changePct >= 0 ? 'up' : 'down') + '">' + K.fmtPct(r.changePct) + '</td><td class="num">' + K.fmtCompact(r.quoteVolume) + '</td><td class="num">' + r.range.toFixed(2) + '</td>' +
          '<td class="num ' + rsiCls + '">' + (Number.isFinite(x.rsi) ? x.rsi.toFixed(1) : '') + '</td><td class="num">' + (Number.isFinite(x.ema20) ? K.fmtPct(x.ema20) : '') + '</td><td class="' + (x.trend === 'bull' ? 'up' : x.trend === 'bear' ? 'down' : '') + '">' + (x.trend || '') + '</td><td class="num">' + (Number.isFinite(x.atr) ? x.atr.toFixed(2) : '') + '</td><td class="num">' + (Number.isFinite(x.chg7) ? K.fmtPct(x.chg7) : '') + '</td><td><button type="button" data-wl title="' + esc(t('sc_add_wl')) + '">＋</button></td></tr>';
      }).join('');
    }
    async calcTech() {
      if (this.calcBusy) return;
      this.calcBusy = true;
      const s = this.sc, st = $('[data-sc-status]');
      const rows = this.screenRows().sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, +s.top || 50);
      let done = 0;
      try {
        await Promise.all(rows.map(async r => {
          try {
            const bars = await F.klines(this.scMkt(), r.symbol, s.tf === '1D' ? '1d' : s.tf, { limit: 260 });
            const c = bars.map(b => b.close), h = bars.map(b => b.high), l = bars.map(b => b.low), n = c.length - 1;
            const rsi = I.rsi(c, 14)[n], e20 = I.ema(c, 20)[n], e50 = I.ema(c, 50)[n], e200 = I.ema(c, 200)[n], atr = I.atr(h, l, c, 14)[n];
            this.tech.set(r.symbol, { rsi, ema20: (c[n] / e20 - 1) * 100, trend: Number.isFinite(e200) ? (e50 > e200 ? 'bull' : 'bear') : '', atr: atr / c[n] * 100, chg7: n >= 7 ? (c[n] / c[n - 7] - 1) * 100 : NaN });
          } catch (_) { /* skip symbol */ }
          done++; if (st) st.textContent = 'RSI/EMA ' + done + '/' + rows.length;
        }));
      } finally { this.calcBusy = false; this.drawScreener(); }
    }

    /* ================= CALENDAR / NEWS (TradingView widgets) ================= */
    loadWidget(kind) {
      const root = $('[data-dock-panel="' + kind + '"]');
      if (root.dataset.loaded) return;
      root.dataset.loaded = '1';
      const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      const locale = this.app.lang === 'en' ? 'en' : 'ru';
      const cfg = kind === 'calendar'
        ? { src: 'https://s3.tradingview.com/external-embedding/embed-widget-events.js', conf: { colorTheme: theme, isTransparent: true, width: '100%', height: '100%', locale, importanceFilter: '-1,0,1', countryFilter: 'us,eu,gb,de,jp,cn,ch,ca,au' } }
        : { src: 'https://s3.tradingview.com/external-embedding/embed-widget-timeline.js', conf: { feedMode: 'market', market: 'crypto', isTransparent: true, displayMode: 'regular', width: '100%', height: '100%', colorTheme: theme, locale } };
      root.innerHTML = '<p class="tk-hint">' + this.t('cal_note') + '</p><div class="tradingview-widget-container"><div class="tradingview-widget-container__widget"></div></div>';
      const sc = document.createElement('script');
      sc.src = cfg.src; sc.async = true; sc.type = 'text/javascript';
      sc.textContent = JSON.stringify(cfg.conf);
      root.querySelector('.tradingview-widget-container').appendChild(sc);
    }


    /* ================= FORECAST (Investing.com-style technical summary) ================= */
    fcKey() { const p = this.app.active; return p && p.ds && !p.ds.formula ? p.ds.key : null; }
    async loadForecast(force) {
      const root = $('[data-dock-panel="forecast"]'), t = this.t, key = this.fcKey();
      if (!root) return;
      if (!key) { root.innerHTML = '<p class="tk-hint">' + t('fc_no_formula') + '</p>'; this.fc.key = null; return; }
      if (!force && this.fc.key === key && Object.keys(this.fc.data).length) { this.drawForecast(); return; }
      if (this.fcBusy) return;
      this.fcBusy = true;
      if (this.fc.key !== key) { this.fc.data = {}; this.fc.key = key; this.tvLoaded = false; this.fc.closes = {}; this.fc.levels = {}; }
      this.drawForecast(true);
      const s = K.parseSymbol(key);
      const TFS = [['5m', '5m'], ['15m', '15m'], ['30m', '30m'], ['1h', '1h'], ['5h', '1h'], ['1D', '1d'], ['1W', '1w'], ['1M', '1M']];
      try {
        await Promise.all(TFS.map(async ([tf, base]) => {
          try {
            let bars = await F.klines(s.market, s.symbol, base, { limit: tf === '5h' || tf === '1h' ? 1000 : 300 }); // 1h: more history for the auto levels
            if (tf === '5h') bars = K.aggregateBars(bars, K.parseInterval('5h'));
            this.fc.data[tf] = window.TKForecast.technicalSummary(bars);
            if (tf === '1h' || tf === '1D') {
              this.fc.closes = this.fc.closes || {}; this.fc.closes[tf] = bars.slice(-80).map(b => +b.close.toPrecision(8));
              this.fc.levels = this.fc.levels || {}; this.fc.levels[tf] = window.TKAnalysis.autoLevels(bars, { perSide: 4, sessions: tf === '1h' });
            }
          } catch (e) { this.fc.data[tf] = { error: e.message }; }
        }));
        this.fc.updated = Date.now();
      } finally { this.fcBusy = false; }
      if (this.fc.key === key) { this.drawForecast(); this.afterForecast(key); }
    }
    /** Positioning (Binance futures), Polymarket macro odds and the forecast log for the current symbol. */
    async afterForecast(key) {
      const A = window.TKAccuracy, now = Date.now();
      if (A) { A.add(A.fromTech(this.fc.data, key, 'intraday', now)); A.add(A.fromTech(this.fc.data, key, 'swing', now)); }
      const s = K.parseSymbol(key), jobs = [];
      if (window.TKDerivs && (!this.dv || this.dv.key !== key || now - this.dv.at > 60000)) {
        this.dv = { key, at: now, data: this.dv && this.dv.key === key ? this.dv.data : null, err: null };
        jobs.push(window.TKDerivs.load(s.symbol).then(d => { if (this.dv.key === key) this.dv.data = d; }, e => { if (this.dv.key === key) this.dv.err = e.message; }));
      }
      if (window.TKMacro) jobs.push(window.TKMacro.load().then(d => { this.pm = { data: d }; }, e => { this.pm = { err: e.message }; }));
      if (A) jobs.push(A.evaluatePending(8));
      await Promise.all(jobs);
      if (this.fc.key === key && this.app.ui.dock === 'forecast') this.drawForecast();
    }
    /** Nearest algorithmic zones for Claude: three on each side, from the 1h and 1D charts. */
    aiLevels() {
      const out = [], L = this.fc.levels || {};
      for (const tf of ['1h', '1D']) {
        if (!L[tf]) continue;
        for (const side of ['support', 'resistance']) L[tf].levels.filter(z => z.type === side).sort((a, b) => Math.abs(a.distAtr) - Math.abs(b.distAtr)).slice(0, 3)
          .forEach(z => out.push({ tf, type: z.flip ? side + '_flip' : side, price: +z.price.toPrecision(8), lo: +z.lo.toPrecision(8), hi: +z.hi.toPrecision(8), strength: z.strength, touches: z.touches }));
      }
      return out;
    }
    levelsHtml() {
      const t = this.t, L = this.fc.levels || {}, tfs = ['1h', '1D'].filter(tf => L[tf] && L[tf].levels.length);
      if (!tfs.length) return '';
      const row = (z, L1, tf) => '<tr class="' + (z.flip ? 'flip' : z.type) + '"><td>' + (z.flip ? '⇄' : z.type === 'support' ? 'S' : 'R') + '</td><td class="mono"><b>' + K.fmtPrice(z.price) + '</b><small class="muted"> ' + K.fmtPrice(z.lo) + '–' + K.fmtPrice(z.hi) + '</small></td>' +
        '<td class="mono ' + (z.distPct >= 0 ? 'up' : 'down') + '">' + (z.distPct >= 0 ? '+' : '') + z.distPct.toFixed(2) + '%<small class="muted"> ' + Math.abs(z.distAtr).toFixed(1) + ' ATR</small></td>' +
        '<td class="lv-stars">' + '★'.repeat(z.strength) + '<span>' + '★'.repeat(5 - z.strength) + '</span></td><td class="muted">' + z.touches + '× · ' + t('lv_rej') + ' ' + z.rejections + (z.tags.length ? ' · ' + esc(z.tags.join(' ')) : '') + '</td>' +
        '<td><button type="button" data-lv-alert="' + z.price + '" data-lv-dir="' + (z.price > L1.price ? 'up' : 'down') + '" title="' + esc(t('lv_alert')) + '">⏰</button></td></tr>';
      return '<section class="tk-lv"><h4>📐 ' + t('lv_title') + ' <button type="button" data-lv-chart>' + t('lv_show') + '</button></h4><div class="tk-lv-grid">' + tfs.map(tf => {
        const L1 = L[tf];
        return '<div><div class="tk-lv-h">' + tf + ' · ' + t('lv_price') + ' <b class="mono">' + K.fmtPrice(L1.price) + '</b> · ATR ' + K.fmtPrice(L1.atr) + '</div><table class="tk-table"><tbody>' + L1.levels.map(z => row(z, L1, tf)).join('') + '</tbody></table>' +
          (L1.key.length ? '<p class="tk-hint">' + L1.key.map(k => k.name + ' ' + K.fmtPrice(k.price)).join(' · ') + '</p>' : '') + '</div>';
      }).join('') + '</div><p class="tk-hint">' + t('lv_note') + '</p></section>';
    }
    insightHtml() {
      const t = this.t, key = this.fc.key; let h = this.levelsHtml();
      if (window.TKDerivs && key) {
        const dv = this.dv && this.dv.key === key ? this.dv : null;
        if (dv && dv.data) h += window.TKDerivs.html(dv.data, t, K, K.parseSymbol(key).symbol);
        else h += '<section class="tk-dv"><h4>📊 ' + t('dv_title') + '</h4><p class="tk-hint">' + (dv && dv.err ? t('dv_none') : t('loading') + '…') + '</p></section>';
      }
      if (window.TKMacro) h += this.pm && this.pm.data ? window.TKMacro.html(this.pm.data, key, t, esc) : '<section class="tk-pm"><h4>🎯 ' + t('pm_title') + '</h4><p class="tk-hint">' + (this.pm && this.pm.err ? t('pm_err') : t('loading') + '…') + '</p></section>';
      return h;
    }
    drawForecast(loading) {
      const root = $('[data-dock-panel="forecast"]'), t = this.t, fc = this.fc;
      const V = v => '<b class="fc-v fc-' + v + '">' + esc(t('fc_' + v)) + '</b>';
      const A = a => '<span class="fc-a fc-' + a + '">' + esc(t('fc_' + a)) + '</span>';
      const tfs = ['5m', '15m', '30m', '1h', '5h', '1D', '1W', '1M'];
      const cur = fc.data[fc.tf];
      let html = '<div class="tk-fc-head"><b>' + esc(fc.key || '') + '</b>' + (cur && cur.price ? ' <span class="mono">' + K.fmtPrice(cur.price) + '</span>' : '') +
        '<button type="button" data-fc-refresh>↻ ' + t('fc_refresh') + '</button><label class="tk-chk"><input type="checkbox" data-fc-auto' + (fc.auto ? ' checked' : '') + '> ' + t('fc_auto') + '</label>' +
        '<span class="muted">' + (loading ? t('loading') + '…' : fc.updated ? t('fc_updated') + ' ' + new Date(fc.updated).toLocaleTimeString() : '') + '</span>' +
        '<button type="button" data-fc-tv>' + t('fc_tv') + '</button></div>';
      html += '<div class="tk-fc-cards">' + tfs.map(tf => {
        const d = fc.data[tf];
        const body = !d ? '<span class="muted">…</span>' : d.error ? '<span class="down">⚠</span>' : V(d.summary) + '<small>MA ' + d.maSummary.buy + '↑ ' + d.maSummary.sell + '↓ · Osc ' + d.oscSummary.buy + '↑ ' + d.oscSummary.sell + '↓</small>';
        return '<button type="button" data-fc-tf="' + tf + '" class="' + (tf === fc.tf ? 'on' : '') + '"><span>' + tf + '</span>' + body + '</button>';
      }).join('') + '</div>';
      html += this.aiBlockHtml();
      html += this.insightHtml();
      if (cur && !cur.error) {
        const pos = (cur.counts.buy - cur.counts.sell) / Math.max(1, cur.counts.buy + cur.counts.sell);
        html += '<div class="tk-fc-gauge"><div class="bar"><i style="left:' + (50 + pos * 50).toFixed(1) + '%"></i></div><div class="lbl"><span>' + t('fc_strong_sell') + '</span><span>' + t('fc_neutral') + '</span><span>' + t('fc_strong_buy') + '</span></div><div class="sum">' + t('fc_summary') + ' (' + fc.tf + '): ' + V(cur.summary) + ' · ' + t('fc_buy') + ' ' + cur.counts.buy + ' · ' + t('fc_neutral') + ' ' + cur.counts.neutral + ' · ' + t('fc_sell') + ' ' + cur.counts.sell + '</div></div>';
        html += '<div class="tk-fc-tables"><div><h4>' + t('fc_mas') + ' — ' + V(cur.maSummary.verdict) + '</h4><table class="tk-table"><thead><tr><th></th><th>' + t('fc_simple') + '</th><th></th><th>' + t('fc_exp') + '</th><th></th></tr></thead><tbody>' +
          cur.mas.map(m => '<tr><td>' + m.name + '</td><td class="num">' + K.fmtPrice(m.simple) + '</td><td>' + A(m.simpleAction) + '</td><td class="num">' + K.fmtPrice(m.exp) + '</td><td>' + A(m.expAction) + '</td></tr>').join('') + '</tbody></table></div>' +
          '<div><h4>' + t('fc_oscs') + ' — ' + V(cur.oscSummary.verdict) + '</h4><table class="tk-table"><tbody>' + cur.oscillators.map(o => '<tr><td>' + esc(o.name) + '</td><td class="num">' + (Number.isFinite(o.value) ? K.fmtPrice(o.value) : '—') + '</td><td>' + A(o.action) + '</td></tr>').join('') + '</tbody></table></div>' +
          '<div><h4>' + t('fc_pivots') + '</h4>' + (cur.pivots ? '<table class="tk-table"><thead><tr><th></th>' + ['S3', 'S2', 'S1', 'P', 'R1', 'R2', 'R3'].map(k => '<th>' + k + '</th>').join('') + '</tr></thead><tbody>' +
          Object.entries(cur.pivots).map(([name, pv]) => '<tr><td>' + t('fc_pv_' + name) + '</td>' + ['S3', 'S2', 'S1', 'P', 'R1', 'R2', 'R3'].map(k => '<td class="num' + (k === 'P' ? ' acc' : k[0] === 'S' ? ' up' : ' down') + '">' + (pv[k] != null ? K.fmtPrice(pv[k]) : '—') + '</td>').join('') + '</tr>').join('') + '</tbody></table>' : '—') + '</div></div>';
      } else if (cur && cur.error) html += '<p class="tk-err">' + esc(cur.error) + '</p>';
      if (window.TKAccuracy) html += window.TKAccuracy.html(t, K, esc);
      html += '<div class="tk-fc-tv" data-fc-tvbox' + (this.tvLoaded ? '' : ' hidden') + '></div><p class="tk-hint">' + esc(t('fc_note')) + '</p>';
      const tvBox = root.querySelector('[data-fc-tvbox]');
      const keepTv = this.tvLoaded && tvBox ? tvBox : null;
      root.innerHTML = html;
      if (keepTv) root.querySelector('[data-fc-tvbox]').replaceWith(keepTv);
      root.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.fcTf) { fc.tf = b.dataset.fcTf; this.drawForecast(); }
        else if (b.hasAttribute('data-ai-run')) this.runAi();
        else if (b.hasAttribute('data-ai-levels')) this.aiDrawLevels();
        else if (b.hasAttribute('data-ai-check')) this.aiStatus(true);
        else if (b.hasAttribute('data-fc-refresh')) this.loadForecast(true);
        else if (b.hasAttribute('data-fc-tv')) this.loadTvTechnicals();
        else if (b.hasAttribute('data-lv-alert')) this.alertDialog(null, { name: t('lv_alert_name') + ' ' + K.fmtPrice(+b.dataset.lvAlert), symbol: this.fc.key, conds: [{ l: { t: 'price' }, op: b.dataset.lvDir === 'up' ? 'crossUp' : 'crossDown', r: { t: 'value', v: +b.dataset.lvAlert } }] });
        else if (b.hasAttribute('data-lv-chart')) { const p = this.app.active; if (p) { if (p.ds && p.ds.key !== this.fc.key) this.app.setSymbol(this.fc.key, p); p.setOverlay('levels', true); this.app.toast(t('lv_on_chart')); if (this.app.isPhone()) this.app.setMv('chart'); } }
        else if (b.hasAttribute('data-acc-check')) window.TKAccuracy.evaluatePending(20).then(() => this.drawForecast());
        else if (b.hasAttribute('data-acc-csv')) this.app.download('forecast_accuracy.csv', window.TKAccuracy.csv(K), 'text/csv');
        else if (b.hasAttribute('data-acc-clear')) { if (confirm(t('acc_clear_q'))) { window.TKAccuracy.clear(); this.drawForecast(); } }
      };
      root.onchange = e => { if (e.target.hasAttribute('data-fc-auto')) fc.auto = e.target.checked; if (e.target.hasAttribute('data-ai-horizon')) this.aiHorizon = e.target.value; };
      if (!this.aiChecked) this.aiStatus();
    }

    /* ================= CLAUDE MARKET ANALYSIS (Supabase edge function market-ai) ================= */
    aiStore() { return LS.get('tkt_ai', {}); }
    aiBlockHtml() {
      const t = this.t, key = this.fc.key, st = this.aiState || {};
      const last = key ? this.aiStore()[key + '|' + (this.aiHorizon || 'intraday')] : null;
      let h = '<section class="tk-ai"><div class="tk-ai-head"><b>🧠 ' + t('ai_title') + '</b><select data-ai-horizon><option value="intraday"' + ((this.aiHorizon || 'intraday') === 'intraday' ? ' selected' : '') + '>' + t('ai_intraday') + '</option><option value="swing"' + (this.aiHorizon === 'swing' ? ' selected' : '') + '>' + t('ai_swing') + '</option></select>' +
        '<button type="button" class="primary" data-ai-run' + (this.aiBusy ? ' disabled' : '') + '>' + (this.aiBusy ? t('ai_running') : t('ai_run')) + '</button><span class="muted">' + esc(st.text || '') + '</span><button type="button" data-ai-check>⟳</button></div>';
      if (this.aiError) h += '<p class="tk-err">' + esc(this.aiError) + '</p>';
      if (last) h += this.aiResultHtml(last);
      else if (!this.aiError) h += '<p class="tk-hint">' + esc(t('ai_hint')) + '</p>';
      return h + '</section>';
    }
    aiResultHtml(r) {
      const t = this.t, a = r.analysis;
      const biasCls = a.bias === 'bullish' ? 'up' : a.bias === 'bearish' ? 'down' : 'muted';
      const lv = (arr, cls) => arr.map(v => '<span class="' + cls + '">' + K.fmtPrice(v) + '</span>').join(' · ') || '—';
      return '<div class="tk-ai-res"><div class="tk-ai-top"><b class="' + biasCls + ' big">' + esc(t('ai_' + a.bias)) + '</b><span>' + t('ai_conf') + ' ' + a.confidence + '%</span><div class="tk-ai-conf"><i style="width:' + a.confidence + '%"></i></div>' +
        '<span class="muted">' + esc(a.horizon) + ' · ' + new Date(r.createdAt).toLocaleString() + ' · ' + esc(r.model) + ' · ~$' + (r.costUsd || 0).toFixed(3) + '</span></div>' +
        '<p class="tk-ai-sum">' + esc(a.summary) + '</p>' +
        '<div class="tk-ai-grid"><div><h4>' + t('ai_scenarios') + '</h4>' + a.scenarios.map(sc => '<div class="tk-ai-sc"><b>' + esc(sc.name) + ' · ' + sc.probability + '%</b> ' + esc(sc.description) + '<br><small>' + esc(sc.trigger) + (sc.target ? ' → ' + K.fmtPrice(sc.target) : '') + (sc.invalidation ? ' · ✕ ' + K.fmtPrice(sc.invalidation) : '') + '</small></div>').join('') +
        '<h4>' + t('ai_levels') + ' <button type="button" data-ai-levels>' + t('ai_draw') + '</button></h4><p>S: ' + lv(a.key_levels.support, 'up') + '<br>R: ' + lv(a.key_levels.resistance, 'down') + '</p>' +
        '<h4>' + t('ai_tech') + '</h4><p>' + esc(a.technical_view) + '</p></div>' +
        '<div><h4>' + t('ai_news') + '</h4><p>' + esc(a.news_view) + '</p>' + a.news.map(nw => '<div class="tk-ai-news ' + nw.impact + '"><span>' + (nw.impact === 'positive' ? '▲' : nw.impact === 'negative' ? '▼' : '•') + '</span><div>' + (nw.url ? '<a href="' + esc(nw.url) + '" target="_blank" rel="noopener noreferrer">' + esc(nw.title) + '</a>' : esc(nw.title)) + ' <small>' + esc(nw.source) + ' · ' + esc(nw.date) + '</small><br><small>' + esc(nw.why) + '</small></div></div>').join('') +
        (a.upcoming_events.length ? '<h4>' + t('ai_events') + '</h4>' + a.upcoming_events.map(e => '<div><small class="mono">' + esc(e.date) + '</small> ' + esc(e.event) + '</div>').join('') : '') +
        (a.risks.length ? '<h4>' + t('ai_risks') + '</h4><ul>' + a.risks.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') + '</div></div>' +
        (r.sources.length ? '<details><summary>' + t('ai_sources') + ' (' + r.sources.length + ')</summary>' + r.sources.map(x => '<div><a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">' + esc(x.title) + '</a>' + (x.age ? ' <small>' + esc(x.age) + '</small>' : '') + '</div>').join('') + '</details>' : '') +
        '<p class="tk-hint">' + esc(t('ai_disclaimer')) + '</p></div>';
    }
    async aiInvoke(body) {
      const cloud = window.TradingCloud;
      if (!cloud || !cloud.client || !(await cloud.session())) throw new Error(this.t('ai_login'));
      const { data, error } = await cloud.client.functions.invoke('market-ai', { body });
      if (error) { let m; try { m = (await error.context.json()).error; } catch (_) { m = null; } throw new Error(m || this.t('ai_server_down')); }
      if (!data || data.error) throw new Error((data && data.error) || this.t('ai_server_down'));
      return data;
    }
    async aiStatus(force) {
      this.aiChecked = true;
      try {
        const r = await this.aiInvoke({ action: 'status' });
        this.aiState = { configured: r.configured, text: r.configured ? '✓ ' + r.model + (r.price ? ' · $' + r.price[0] + '/$' + r.price[1] + ' / 1M ' + this.t('ai_tokens') : '') : this.t('ai_no_key') };
      } catch (e) { this.aiState = { configured: false, text: e.message }; }
      if (force || this.app.ui.dock === 'forecast') this.drawForecast();
    }
    async runAi() {
      const fc = this.fc, key = fc.key; if (!key || this.aiBusy) return;
      const s = K.parseSymbol(key), d = fc.data, row = F.hub[s.market].get(s.symbol) || {};
      const technical = {};
      for (const [tf, v] of Object.entries(d)) {
        if (!v || v.error) continue;
        const o = v.oscillators, pv = v.pivots && v.pivots.classic;
        technical[tf] = { summary: v.summary, buy: v.counts.buy, sell: v.counts.sell, rsi: o[0].value, macd: o[3].value, adx: o[4].value, atr: o[7].value, ma50: v.mas[3].simple, ma200: v.mas[5].simple, pivot: pv && pv.P, r1: pv && pv.R1, s1: pv && pv.S1 };
      }
      const horizon = this.aiHorizon || 'intraday', tf = horizon === 'swing' ? '1D' : '1h';
      const price = Number.isFinite(row.last) ? row.last : (d['1h'] && d['1h'].price);
      this.aiBusy = true; this.aiError = null; this.drawForecast();
      try {
        if (this.metals && !this.metals.loadedAt && /^(XAU|XAG|XPT|XPD|COPPER|PAXG|XAUT)USDT$/.test(s.symbol)) await this.metals.load().catch(() => {});
        const options = this.options ? await this.options.aiContext(s.symbol).catch(() => ({})) : {};
        const r = await this.aiInvoke({ options, symbol: s.symbol, market: s.market, horizon, price, technical, closes: (fc.closes || {})[tf] || [], closesTf: tf, derivs: this.dv && this.dv.key === key && window.TKDerivs ? window.TKDerivs.aiContext(this.dv.data) : {}, levels: this.aiLevels(), events: this.pm && this.pm.data && window.TKMacro ? window.TKMacro.aiEvents(this.pm.data.markets, s.symbol, 12) : [], context: Object.assign({ change24: row.changePct, volume24Usd: row.quoteVolume, high24: row.high, low24: row.low }, this.metals ? this.metals.aiContext(s.symbol) : {}), language: this.app.lang });
        const store = this.aiStore();
        store[key + '|' + horizon] = r;
        if (window.TKAccuracy) window.TKAccuracy.add(window.TKAccuracy.fromAi(r, key, horizon, window.TKAccuracy.bandFrom(fc.data, horizon), Date.now()));
        const keys = Object.keys(store).sort((a, b) => (store[b].createdAt || '').localeCompare(store[a].createdAt || ''));
        for (const k of keys.slice(30)) delete store[k];
        LS.set('tkt_ai', store);
      } catch (e) { this.aiError = e.message; }
      finally { this.aiBusy = false; if (this.fc.key === key) this.drawForecast(); }
    }
    aiDrawLevels() {
      const key = this.fc.key, r = key && this.aiStore()[key + '|' + (this.aiHorizon || 'intraday')];
      const p = this.app.active; if (!r || !p) return;
      const list = p.drawings(), now = Math.floor(Date.now() / 1000);
      for (const v of r.analysis.key_levels.support) list.push({ id: window.TKChart.newUid(), tool: 'hline', a: { time: now, price: v }, color: '#8fd3a7' });
      for (const v of r.analysis.key_levels.resistance) list.push({ id: window.TKChart.newUid(), tool: 'hline', a: { time: now, price: v }, color: '#f09a9a' });
      this.app.saveDrawings(p.key, list);
      this.app.toast(this.t('ai_drawn'));
    }

    /** Optional second opinion: TradingView's free technical-analysis widget for the same symbol. */
    loadTvTechnicals() {
      const box = $('[data-dock-panel="forecast"] [data-fc-tvbox]'); if (!box || !this.fc.key) return;
      box.hidden = false; this.tvLoaded = true;
      const tvMap = { '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '5h': '4h', '1D': '1D', '1W': '1W', '1M': '1M' };
      box.innerHTML = '<div class="tradingview-widget-container"><div class="tradingview-widget-container__widget"></div></div>';
      const sc = document.createElement('script');
      sc.src = 'https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js'; sc.async = true;
      sc.textContent = JSON.stringify({ interval: tvMap[this.fc.tf] || '1h', width: '100%', isTransparent: true, height: 420, symbol: 'BINANCE:' + this.fc.key, showIntervalTabs: true, displayMode: 'multiple', locale: this.app.lang === 'en' ? 'en' : 'ru', colorTheme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark' });
      box.firstChild.appendChild(sc);
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    /* ================= TRADES (replay + paper) ================= */
    renderTrades() {
      const root = $('[data-dock-panel="trades"]'); if (!root) return;
      const t = this.t, pane = this.app.active;
      const rep = pane ? pane.replay.trades : [];
      const row = (x, key) => '<tr><td>' + esc(key) + '</td><td class="' + (x.side === 'buy' ? 'up' : 'down') + '">' + (x.side === 'buy' ? 'LONG' : 'SHORT') + '</td><td class="num">' + K.fmtPrice(x.entry) + '</td><td class="num">' + K.fmtPrice(x.exit) + '</td><td class="num ' + (x.pnl >= 0 ? 'up' : 'down') + '">' + (x.pnl >= 0 ? '+' : '') + x.pnl.toFixed(2) + '</td><td class="muted">' + esc(x.reason) + '</td><td class="muted">' + fmtTime(x.closedAt || x.exitTime) + '</td></tr>';
      root.innerHTML = '<div class="tk-cols2"><div><h4>' + t('trades_replay') + ' <button type="button" data-tj="replay">→ ' + t('journal') + '</button></h4><table class="tk-table"><tbody>' + rep.slice().reverse().map(x => row(x, pane.ds ? pane.ds.key : '')).join('') + '</tbody></table></div>' +
        '<div><h4>' + t('trades_paper') + ' <button type="button" data-tj="paper">→ ' + t('journal') + '</button></h4>' + (this.syncOn() ? '<p class="tk-hint">' + t('js_note') + '</p>' : '') + '<table class="tk-table"><tbody>' + this.paper.history.slice(0, 200).map(x => row(x, x.key)).join('') + '</tbody></table></div></div>';
      root.onclick = e => {
        const b = e.target.closest('[data-tj]'); if (!b) return;
        if (b.dataset.tj === 'replay' && pane) this.app.replayToJournal(pane);
        if (b.dataset.tj === 'paper') {
          const unsent = this.paper.history.filter(x => !x.sent);
          this.app.sendToJournal(unsent.map(x => ({ symbol: x.key, side: x.side, entry: x.entry, exit: x.exit, qty: x.qty, entryTime: x.openedAt, exitTime: x.closedAt, sl: x.sl, tp: x.tp, pnl: x.pnl, fees: x.fees, reason: 'paper ' + x.reason, strategy: 'Paper trading' })), { tag: 'paper', account: 'Paper', deposit: this.app.settings.paperBalance }).then(ok => { if (ok) { unsent.forEach(x => { x.sent = true; }); this.savePaper(); } });
        }
      };
    }
  }

  window.TKPanels = Panels;
})();
