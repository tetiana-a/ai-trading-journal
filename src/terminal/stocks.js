/**
 * TKStocks — US stocks and ETFs in Pro Terminal through Binance USDⓈ-M "TradFi perpetuals"
 * (contractType TRADIFI_PERPETUAL, underlyingType EQUITY): TSLAUSDT.P, NVDAUSDT.P, SPYUSDT.P …
 * They trade 24/7 in USDT, while the real exchange (NYSE / Nasdaq) has hours — the panel shows both.
 * Prices are contract prices: close to the share price, not the share itself.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKStocks = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const INFO_URL = 'https://fapi.binance.com/fapi/v1/exchangeInfo';
  const CACHE_KEY = 'tkt_us_stocks', DAY = 86400000;
  /** Names and groups for well-known tickers; anything else Binance lists as EQUITY still shows up. */
  const NAMES = {
    AAPL: 'Apple', MSFT: 'Microsoft', NVDA: 'NVIDIA', AMZN: 'Amazon', GOOGL: 'Alphabet (Google)', GOOG: 'Alphabet (Google)', META: 'Meta', TSLA: 'Tesla', AVGO: 'Broadcom', NFLX: 'Netflix',
    AMD: 'AMD', INTC: 'Intel', ORCL: 'Oracle', CRM: 'Salesforce', ADBE: 'Adobe', PLTR: 'Palantir', TSM: 'TSMC', MU: 'Micron', ARM: 'Arm', SMCI: 'Super Micro', QCOM: 'Qualcomm', ASML: 'ASML',
    COIN: 'Coinbase', MSTR: 'Strategy (MicroStrategy)', HOOD: 'Robinhood', CRCL: 'Circle', MARA: 'MARA Holdings', RIOT: 'Riot Platforms', GLXY: 'Galaxy Digital', BMNR: 'BitMine', SBET: 'SharpLink',
    JPM: 'JPMorgan', GS: 'Goldman Sachs', V: 'Visa', MA: 'Mastercard', BAC: 'Bank of America', BRK: 'Berkshire Hathaway', WMT: 'Walmart', COST: 'Costco', KO: 'Coca-Cola', MCD: "McDonald's", NKE: 'Nike', DIS: 'Disney',
    LLY: 'Eli Lilly', NVO: 'Novo Nordisk', UNH: 'UnitedHealth', JNJ: 'Johnson & Johnson', PFE: 'Pfizer', XOM: 'Exxon Mobil', CVX: 'Chevron', BA: 'Boeing', UBER: 'Uber', SHOP: 'Shopify', BABA: 'Alibaba', RDDT: 'Reddit', APP: 'AppLovin',
    SPY: 'S&P 500 ETF', QQQ: 'Nasdaq-100 ETF', IWM: 'Russell 2000 ETF', DIA: 'Dow Jones ETF', GLD: 'Gold ETF', SLV: 'Silver ETF', TLT: '20Y+ Treasury ETF', IBIT: 'iShares Bitcoin ETF', ETHA: 'iShares Ethereum ETF', SOXX: 'Semiconductor ETF', ARKK: 'ARK Innovation ETF'
  };
  const GROUPS = {
    etf: ['SPY', 'QQQ', 'IWM', 'DIA', 'GLD', 'SLV', 'TLT', 'IBIT', 'ETHA', 'SOXX', 'ARKK'],
    tech: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'GOOG', 'META', 'TSLA', 'AVGO', 'NFLX', 'AMD', 'INTC', 'ORCL', 'CRM', 'ADBE', 'PLTR', 'TSM', 'MU', 'ARM', 'SMCI', 'QCOM', 'ASML', 'APP', 'SHOP', 'UBER', 'RDDT'],
    crypto: ['COIN', 'MSTR', 'HOOD', 'CRCL', 'MARA', 'RIOT', 'GLXY', 'BMNR', 'SBET', 'IBIT', 'ETHA']
  };
  /** Default watchlist: checked live on Binance (all are TRADING equity perpetuals). */
  const WATCHLIST = ['TSLA', 'NVDA', 'AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'AMD', 'PLTR', 'COIN', 'MSTR', 'HOOD', 'CRCL', 'SPY', 'QQQ', 'IWM'].map(b => b + 'USDT.P');
  const baseOf = sym => String(sym || '').replace(/\.P$/, '').replace(/USDT$/, '');
  const groupOf = base => (GROUPS.etf.includes(base) ? 'etf' : GROUPS.crypto.includes(base) ? 'crypto' : GROUPS.tech.includes(base) ? 'tech' : 'other');

  /** Stock perpetuals from Binance exchangeInfo (only live EQUITY contracts). */
  function fromExchangeInfo(info) {
    return (info && info.symbols || []).filter(s => s.status === 'TRADING' && s.quoteAsset === 'USDT' &&
      (s.underlyingType === 'EQUITY' || (s.contractType === 'TRADIFI_PERPETUAL' && s.underlyingType !== 'COMMODITY')))
      .map(s => s.symbol).sort();
  }

  /** Session of the real US exchange (New York time). shortcut: US market holidays and half days are not known, add a holiday list if that matters. */
  function usSession(now) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(now));
    const get = k => (parts.find(p => p.type === k) || {}).value;
    const wd = get('weekday'), m = (+get('hour') % 24) * 60 + +get('minute');
    if (wd === 'Sat' || wd === 'Sun') return { state: 'closed', weekend: true, nyMin: m };
    if (m >= 570 && m < 960) return { state: 'open', nyMin: m };
    if (m >= 240 && m < 570) return { state: 'pre', nyMin: m };
    if (m >= 960 && m < 1200) return { state: 'post', nyMin: m };
    return { state: 'closed', nyMin: m };
  }

  /** Rows for the table from the live futures hub. */
  function rows(symbols, hub, opts) {
    opts = opts || {};
    const q = String(opts.q || '').trim().toUpperCase();
    return symbols.map(sym => {
      const r = hub && hub.get(sym), base = baseOf(sym);
      return { key: sym + '.P', symbol: sym, base, name: NAMES[base] || '', group: groupOf(base), last: r ? r.last : NaN, changePct: r ? r.changePct : NaN, quoteVolume: r ? r.quoteVolume : 0 };
    }).filter(r => (!opts.group || opts.group === 'all' || r.group === opts.group) && (!q || r.base.includes(q) || r.name.toUpperCase().includes(q)))
      .sort((a, b) => opts.sort === 'change' ? (Math.abs(b.changePct) || 0) - (Math.abs(a.changePct) || 0) : opts.sort === 'name' ? a.base.localeCompare(b.base) : b.quoteVolume - a.quoteVolume);
  }
  const isStockKey = (key, symbols) => symbols.includes(String(key || '').replace(/\.P$/, '')) && /\.P$/.test(String(key || ''));

  /* ================= UI panel ================= */
  class StocksPanel {
    constructor(panels) {
      this.p = panels; this.app = panels.app;
      const LS = window.TKStore;
      const c = LS.get(CACHE_KEY, null);
      this.symbols = c && Array.isArray(c.symbols) ? c.symbols : [];
      this.at = c ? c.at || 0 : 0;
      this.f = Object.assign({ group: 'all', sort: 'volume', q: '' }, LS.get('tkt_us_f', {}));
      this.busy = false; this.err = null;
      if (Date.now() - this.at > DAY) setTimeout(() => this.refresh().catch(() => {}), 4000);
    }
    t(k) { return this.app.t(k); }
    get root() { return document.querySelector('[data-dock-panel="stocks"]'); }
    isVisible() { const r = this.root; return !!(r && !r.hidden && r.offsetParent); }
    async refresh() {
      if (this.busy) return;
      this.busy = true;
      try {
        const r = await fetch(INFO_URL);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const list = fromExchangeInfo(await r.json());
        if (list.length) { this.symbols = list; this.at = Date.now(); window.TKStore.set(CACHE_KEY, { symbols: list, at: this.at }); }
        this.err = list.length ? null : 'empty';
      } catch (e) { this.err = e.message || String(e); }
      finally { this.busy = false; }
    }
    async load() {
      if (!this.root) return;
      window.TKFeed.startHub('futures');
      if (!this.symbols.length || Date.now() - this.at > DAY) { this.draw(true); await this.refresh(); }
      this.draw();
    }
    tick() { if (this.isVisible() && !(this.root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT')) this.drawTable(); }
    sessionHtml() {
      const s = usSession(Date.now()), t = k => this.t(k);
      return '<div class="tk-us-sess ' + s.state + '"><b>' + { open: '🟢', pre: '🟡', post: '🟡', closed: '⚪' }[s.state] + ' ' + t('us_s_' + s.state) + '</b><span>' + t('us_s_' + s.state + '_t') + '</span></div>';
    }
    draw(loading) {
      const root = this.root; if (!root) return;
      const t = k => this.t(k), f = this.f, esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
      root.innerHTML = '<div class="tk-us"><div class="tk-us-head"><h4>🇺🇸 ' + t('us_title') + '</h4>' + this.sessionHtml() + '</div>' +
        '<div class="tk-us-bar"><div class="tk-seg">' + ['all', 'tech', 'etf', 'crypto', 'other'].map(g => '<button type="button" data-us-g="' + g + '" class="' + (f.group === g ? 'on' : '') + '">' + t('us_g_' + g) + '</button>').join('') + '</div>' +
        '<input data-us-q placeholder="' + esc(t('us_search')) + '" value="' + esc(f.q) + '">' +
        '<select data-us-sort>' + ['volume', 'change', 'name'].map(s => '<option value="' + s + '"' + (f.sort === s ? ' selected' : '') + '>' + t('us_sort_' + s) + '</option>').join('') + '</select>' +
        '<button type="button" data-us-wl>⭐ ' + t('us_to_wl') + '</button></div>' +
        (loading ? '<p class="muted">' + t('loading') + '…</p>' : '') + (this.err && !this.symbols.length ? '<p class="tk-hint">⚠ ' + esc(t('us_err')) + '</p>' : '') +
        '<div class="tk-scroll"><table class="tk-table tk-us-t"><thead><tr><th>' + t('us_c_ticker') + '</th><th>' + t('us_c_name') + '</th><th>' + t('us_c_price') + '</th><th>24h</th><th>' + t('us_c_vol') + '</th></tr></thead><tbody data-us-body></tbody></table></div>' +
        '<details class="tk-us-help"><summary>📘 ' + t('us_help') + '</summary><ol>' + [1, 2, 3, 4, 5, 6].map(i => '<li>' + t('us_h' + i) + '</li>').join('') + '</ol></details></div>';
      root.onclick = e => {
        const b = e.target.closest('button,[data-us-open]'); if (!b) return;
        if (b.dataset.usG) { f.group = b.dataset.usG; this.save(); this.draw(); }
        else if (b.dataset.usOpen) this.app.setSymbol(b.dataset.usOpen);
        else if (b.hasAttribute('data-us-wl')) this.toWatchlist();
      };
      root.oninput = e => { if (e.target.hasAttribute('data-us-q')) { f.q = e.target.value; this.save(); this.drawTable(); } };
      root.onchange = e => { if (e.target.hasAttribute('data-us-sort')) { f.sort = e.target.value; this.save(); this.drawTable(); } };
      this.drawTable();
    }
    save() { window.TKStore.set('tkt_us_f', this.f); }
    drawTable() {
      const body = this.root && this.root.querySelector('[data-us-body]'); if (!body) return;
      const K = window.TKCore, list = rows(this.symbols, window.TKFeed.hub.futures, this.f);
      body.innerHTML = list.length ? list.map(r => '<tr data-us-open="' + r.key + '"><td><b>' + r.base + '</b></td><td class="muted">' + (r.name || '—') + '</td><td class="num">' + (isFinite(r.last) ? K.fmtPrice(r.last) : '…') + '</td><td class="num ' + (r.changePct >= 0 ? 'up' : 'down') + '">' + (isFinite(r.changePct) ? K.fmtPct(r.changePct) : '…') + '</td><td class="num">' + (r.quoteVolume ? K.fmtCompact(r.quoteVolume) : '—') + '</td></tr>').join('')
        : '<tr><td colspan="5" class="muted">' + this.t('us_none') + '</td></tr>';
    }
    toWatchlist() {
      // well-known companies first, then the busiest contracts (volume alone favours leveraged ETFs like SOXL)
      const p = this.p, byVol = rows(this.symbols, window.TKFeed.hub.futures, { sort: 'volume' }).map(r => r.key);
      const top = Array.from(new Set(WATCHLIST.filter(k => byVol.includes(k)).concat(byVol))).slice(0, 20);
      if (!top.length || !p.wl) return;
      let list = p.wl.lists.find(l => l.id === 'us-stocks');
      if (!list) { list = { id: 'us-stocks', name: this.t('tab_stocks'), items: [] }; p.wl.lists.push(list); }
      for (const key of top) if (!list.items.some(i => i.key === key)) list.items.push({ key, flag: 0 });
      p.wl.active = list.id;
      p.saveWl(); p.renderWatchlist();
      this.app.toast(this.t('us_wl_done') + ' (' + top.length + ')', 'ok');
    }
    /** For the risk gate: true when the key is a US stock perpetual and the real exchange is shut. */
    closedFor(key) { return isStockKey(key, this.symbols) && usSession(Date.now()).state === 'closed'; }
  }

  return { NAMES, GROUPS, WATCHLIST, fromExchangeInfo, usSession, rows, isStockKey, baseOf, StocksPanel };
});
