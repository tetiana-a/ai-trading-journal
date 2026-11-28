/**
 * TKMetals — gold and related metals for the Pro Terminal.
 * Pure helpers (ratios, token premium, return correlations, hour/weekday volatility
 * profiles, ATR, position sizing, time-zone conversion for LBMA / US data times)
 * plus the "Metals" dock panel, which uses Binance metal perpetuals and gold tokens.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKMetals = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Binance instruments. XAU/XAG perpetuals track 1 troy ounce per contract unit. */
  const METALS = [
    { key: 'XAUUSDT.P', code: 'XAU', ru: 'Золото', en: 'Gold', unit: 'oz' },
    { key: 'XAGUSDT.P', code: 'XAG', ru: 'Серебро', en: 'Silver', unit: 'oz' },
    { key: 'XPTUSDT.P', code: 'XPT', ru: 'Платина', en: 'Platinum', unit: 'oz' },
    { key: 'XPDUSDT.P', code: 'XPD', ru: 'Палладий', en: 'Palladium', unit: 'oz' },
    { key: 'COPPERUSDT.P', code: 'COPPER', ru: 'Медь', en: 'Copper', unit: '' },
    { key: 'PAXGUSDT', code: 'PAXG', ru: 'PAXG (токен золота)', en: 'PAXG (gold token)', unit: 'oz' },
    { key: 'XAUTUSDT', code: 'XAUT', ru: 'XAUT (токен золота)', en: 'XAUT (gold token)', unit: 'oz' },
    { key: 'BTCUSDT', code: 'BTC', ru: 'Bitcoin (для сравнения)', en: 'Bitcoin (for comparison)', unit: '' }
  ];
  const WATCHLIST = ['XAUUSDT.P', 'XAGUSDT.P', 'XPTUSDT.P', 'XPDUSDT.P', 'COPPERUSDT.P', 'PAXGUSDT', 'XAUTUSDT', 'BTCUSDT'];

  /** Drivers shown through the TradingView quotes widget (data from TradingView, not Binance). */
  const DRIVERS = [
    { name: 'USD', symbols: [['TVC:DXY', 'DXY — индекс доллара'], ['FX:EURUSD', 'EUR/USD']] },
    { name: 'Rates', symbols: [['TVC:US10Y', 'US 10Y'], ['TVC:US02Y', 'US 2Y']] },
    { name: 'Metals', symbols: [['OANDA:XAUUSD', 'XAU/USD (spot)'], ['OANDA:XAGUSD', 'XAG/USD (spot)'], ['COMEX:GC1!', 'COMEX Gold'], ['COMEX:HG1!', 'COMEX Copper']] },
    { name: 'ETF / miners', symbols: [['AMEX:GLD', 'GLD'], ['AMEX:GDX', 'GDX']] },
    { name: 'Risk', symbols: [['TVC:USOIL', 'WTI Oil'], ['SP:SPX', 'S&P 500']] }
  ];

  const finite = v => typeof v === 'number' && isFinite(v);
  const ratio = (a, b) => (finite(a) && finite(b) && b > 0 ? a / b : NaN);
  /** Token price vs spot metal, in % (positive = the token trades above the metal). */
  const premiumPct = (token, metal) => (finite(token) && finite(metal) && metal > 0 ? (token / metal - 1) * 100 : NaN);

  /** Map time -> log return of closes. */
  function returnsByTime(bars) {
    const m = new Map();
    for (let i = 1; i < bars.length; i++) {
      const a = bars[i - 1].close, b = bars[i].close;
      if (a > 0 && b > 0) m.set(bars[i].time, Math.log(b / a));
    }
    return m;
  }
  function pearson(x, y) {
    const n = Math.min(x.length, y.length);
    if (n < 3) return NaN;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
    const mx = sx / n, my = sy / n;
    let cov = 0, vx = 0, vy = 0;
    for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; cov += dx * dy; vx += dx * dx; vy += dy * dy; }
    return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : NaN;
  }
  /** Correlation of returns on shared timestamps, using the last `lookback` shared returns. */
  function correlation(barsA, barsB, lookback) {
    const ra = returnsByTime(barsA), rb = returnsByTime(barsB);
    const times = [...ra.keys()].filter(t => rb.has(t)).sort((p, q) => p - q);
    const use = lookback ? times.slice(-lookback) : times;
    return { r: pearson(use.map(t => ra.get(t)), use.map(t => rb.get(t))), n: use.length };
  }
  /** keys -> bars  =>  { keys, m: [[r]], n: [[count]] } */
  function correlationMatrix(barsByKey, lookback) {
    const keys = Object.keys(barsByKey);
    const m = keys.map(() => keys.map(() => NaN)), n = keys.map(() => keys.map(() => 0));
    keys.forEach((a, i) => keys.forEach((b, j) => {
      if (j < i) { m[i][j] = m[j][i]; n[i][j] = n[j][i]; return; }
      if (i === j) { m[i][j] = 1; n[i][j] = Math.max(0, barsByKey[a].length - 1); return; }
      const c = correlation(barsByKey[a], barsByKey[b], lookback);
      m[i][j] = c.r; n[i][j] = c.n;
    }));
    return { keys, m, n };
  }

  /** Average absolute bar-to-bar move in %, grouped by UTC hour (24) and by UTC weekday (7, 0 = Sunday). */
  function volatilityProfile(bars) {
    const hour = Array.from({ length: 24 }, () => ({ sum: 0, n: 0 })), day = Array.from({ length: 7 }, () => ({ sum: 0, n: 0 }));
    for (let i = 1; i < bars.length; i++) {
      const a = bars[i - 1].close, b = bars[i].close;
      if (!(a > 0 && b > 0)) continue;
      const mv = Math.abs(b / a - 1) * 100, d = new Date(bars[i].time * 1000);
      const h = hour[d.getUTCHours()], w = day[d.getUTCDay()];
      h.sum += mv; h.n++; w.sum += mv; w.n++;
    }
    const avg = x => (x.n ? x.sum / x.n : NaN);
    return { hour: hour.map(avg), day: day.map(avg), hourN: hour.map(x => x.n), dayN: day.map(x => x.n) };
  }

  /** Wilder ATR of the last bar. */
  function atr(bars, period) {
    period = period || 14;
    if (bars.length < period + 1) return NaN;
    const tr = [];
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i], pc = bars[i - 1].close;
      tr.push(Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)));
    }
    let v = tr.slice(0, period).reduce((s, x) => s + x, 0) / period;
    for (let i = period; i < tr.length; i++) v = (v * (period - 1) + tr[i]) / period;
    return v;
  }
  function changePct(bars, back) {
    if (bars.length <= back) return NaN;
    const a = bars[bars.length - 1 - back].close, b = bars[bars.length - 1].close;
    return a > 0 ? (b / a - 1) * 100 : NaN;
  }

  /**
   * Position size from the trader's rule: risk $ = balance × risk %, size = risk $ / stop distance.
   * For XAU/XAG perpetuals one unit = 1 troy ounce, so the size is in ounces.
   */
  function positionSize(o) {
    const balance = +o.balance, riskPct = +o.riskPct, entry = +o.entry, stop = +o.stop, lev = +o.leverage || 1;
    if (!(balance > 0 && riskPct > 0 && entry > 0 && stop > 0) || entry === stop) return null;
    const side = stop < entry ? 'long' : 'short', dist = Math.abs(entry - stop);
    const riskUsd = balance * riskPct / 100, qty = riskUsd / dist, notional = qty * entry;
    const step = +o.qtyStep || 0;
    const qtyRounded = step > 0 ? Math.floor(qty / step + 1e-9) * step : qty;
    const target = rr => (side === 'long' ? entry + dist * rr : entry - dist * rr);
    return {
      side, dist, distPct: dist / entry * 100, riskUsd, qty, qtyRounded, realRiskUsd: qtyRounded * dist,
      notional, margin: notional / lev, leverageNeeded: notional / balance,
      tp: { 2: target(2), 3: target(3) }, profit: { 2: qtyRounded * dist * 2, 3: qtyRounded * dist * 3 }
    };
  }

  /** Offset (minutes) of `tz` at the given instant, e.g. +60 for London in summer. */
  function tzOffsetMin(date, tz) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date);
    const g = t => +parts.find(p => p.type === t).value;
    const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second'));
    return Math.round((asUtc - date.getTime()) / 60000);
  }
  /** The instant when the wall clock in `tz` shows hh:mm on the calendar day of `day` (in that tz). */
  function zonedTime(day, hh, mm, tz) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(day).split('-').map(Number);
    const guess = Date.UTC(parts[0], parts[1] - 1, parts[2], hh, mm);
    let t = guess - tzOffsetMin(new Date(guess), tz) * 60000;
    t = guess - tzOffsetMin(new Date(t), tz) * 60000; // second pass settles DST edges
    return new Date(t);
  }
  /** Fixed daily times that matter for gold (sources: LBMA auction schedule, BLS/Fed release times). */
  const KEY_TIMES = [
    { id: 'lbma_gold_am', tz: 'Europe/London', h: 10, m: 30 },
    { id: 'lbma_silver', tz: 'Europe/London', h: 12, m: 0 },
    { id: 'lbma_gold_pm', tz: 'Europe/London', h: 15, m: 0 },
    { id: 'us_data', tz: 'America/New_York', h: 8, m: 30 },
    { id: 'fomc', tz: 'America/New_York', h: 14, m: 0 }
  ];
  function keyTimes(day) { return KEY_TIMES.map(k => Object.assign({}, k, { at: zonedTime(day || new Date(), k.h, k.m, k.tz) })); }

  /* ================= UI panel ================= */
  class MetalsPanel {
    constructor(panels) {
      this.p = panels; this.app = panels.app;
      this.daily = {}; this.hourly = null; this.loadedAt = 0; this.busy = false;
      this.calc = Object.assign({ balance: 1000, riskPct: 1, entry: '', stop: '', leverage: 10, symbol: 'XAUUSDT.P' }, (this.ls().get('tkt_metal_calc', null) || {}));
    }
    ls() { return window.TKStore; }
    t(k) { return this.app.t(k); }
    get root() { return document.querySelector('[data-dock-panel="metals"]'); }
    name(m) { return this.app.lang === 'en' ? m.en : m.ru; }
    price(key) {
      const v = window.TKFeed.price(key);
      if (isFinite(v)) return v;
      const d = this.daily[key];
      return d && d.length ? d[d.length - 1].close : NaN;
    }
    async load(force) {
      if (!this.root) return;
      if (!force && this.loadedAt && Date.now() - this.loadedAt < 10 * 60000) { this.draw(); return; }
      if (this.busy) return;
      this.busy = true; this.draw(true);
      const F = window.TKFeed, K = window.TKCore;
      F.startHub('futures'); F.startHub('spot');
      try {
        await Promise.all(METALS.map(async m => {
          const s = K.parseSymbol(m.key);
          try { this.daily[m.key] = await F.klines(s.market, s.symbol, '1d', { limit: 200 }); } catch (e) { this.daily[m.key] = []; }
        }));
        try { this.hourly = await F.history('futures', 'XAUUSDT', '1h', 2000); } catch (e) { this.hourly = null; }
        if (window.TKMacro) this.pm = await window.TKMacro.load().catch(() => this.pm || null);
        this.loadedAt = Date.now();
      } finally { this.busy = false; }
      this.draw();
    }
    aiContext(symbol) {
      if (!/^(XAU|XAG|XPT|XPD|COPPER|PAXG|XAUT)USDT$/.test(symbol)) return {};
      const out = {}, gs = ratio(this.price('XAUUSDT.P'), this.price('XAGUSDT.P'));
      if (isFinite(gs)) out.goldSilverRatio = +gs.toFixed(2);
      const key = /^(PAXG|XAUT)/.test(symbol) ? symbol : symbol + '.P', d = this.daily[key];
      if (d && d.length > 20) { out.atrPct1d = +(atr(d, 14) / d[d.length - 1].close * 100).toFixed(2); out.change30d = +changePct(d, 30).toFixed(2); }
      const btc = this.daily.BTCUSDT, xau = this.daily['XAUUSDT.P'];
      if (btc && xau && btc.length > 30 && xau.length > 30) { const c = correlation(xau, btc, 90).r; if (isFinite(c)) out.corrXauBtc90 = +c.toFixed(2); }
      return out;
    }
    draw(loading) {
      const host = this.root; if (!host) return;
      if (!host.querySelector('[data-mt-body]')) {
        host.innerHTML = '<div data-mt-body></div><section class="tk-mt-drivers"><h4>' + this.t('mt_drivers') + '</h4><div class="tk-mt-legend">' +
          ['usd', 'yields', 'cb', 'etf', 'geo', 'industry'].map(k => '<div><b>' + this.t('mt_d_' + k) + '</b><span>' + this.t('mt_d_' + k + '_t') + '</span></div>').join('') +
          '</div><div class="tk-mt-widget" data-mt-widget></div><p class="tk-hint">' + this.t('mt_widget_note') + '</p></section>';
      }
      const root = host.querySelector('[data-mt-body]');
      const t = k => this.t(k), K = window.TKCore, esc = window.TKEsc;
      const fp = v => (isFinite(v) ? K.fmtPrice(v) : '—'), pc = v => (isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(2) + '%' : '—');
      const cls = v => (isFinite(v) ? (v >= 0 ? 'up' : 'down') : '');
      let h = '<div class="tk-mt-head"><b>' + t('mt_title') + '</b><button type="button" data-mt-refresh>↻ ' + t('fc_refresh') + '</button><span class="muted">' +
        (loading ? t('loading') + '…' : this.loadedAt ? t('fc_updated') + ' ' + new Date(this.loadedAt).toLocaleTimeString() : '') +
        '</span><a href="learning-gold.html" target="_blank" rel="noopener">📘 ' + t('mt_course') + '</a></div>';
      // live cards
      h += '<div class="tk-mt-cards">' + METALS.map(m => {
        const d = this.daily[m.key] || [], last = this.price(m.key), r = window.TKFeed.hub[K.parseSymbol(m.key).market].get(K.parseSymbol(m.key).symbol);
        const a = d.length > 15 ? atr(d, 14) : NaN;
        return '<button type="button" data-mt-open="' + esc(m.key) + '"><span class="nm">' + esc(this.name(m)) + ' <small>' + esc(m.key) + '</small></span>' +
          '<b class="mono">' + fp(last) + '</b><span class="' + cls(r && r.changePct) + '">24h ' + pc(r ? r.changePct : NaN) + '</span>' +
          '<small>ATR14 1D ' + fp(a) + ' (' + (isFinite(a) && last ? (a / last * 100).toFixed(2) + '%' : '—') + ') · 30d <i class="' + cls(changePct(d, 30)) + '">' + pc(changePct(d, 30)) + '</i></small></button>';
      }).join('') + '</div>';
      // ratios
      const xau = this.price('XAUUSDT.P');
      const rows = [
        [t('mt_r_gs'), ratio(xau, this.price('XAGUSDT.P')), t('mt_r_gs_note')],
        [t('mt_r_gp'), ratio(xau, this.price('XPTUSDT.P')), t('mt_r_gp_note')],
        [t('mt_r_gpd'), ratio(xau, this.price('XPDUSDT.P')), ''],
        [t('mt_r_gc'), ratio(xau, this.price('COPPERUSDT.P')), t('mt_r_gc_note')]
      ];
      h += '<div class="tk-mt-grid"><section><h4>' + t('mt_ratios') + '</h4><table class="tk-table"><tbody>' +
        rows.map(r => '<tr><td>' + esc(r[0]) + '</td><td class="mono">' + (isFinite(r[1]) ? r[1].toFixed(2) : '—') + '</td><td class="muted">' + esc(r[2]) + '</td></tr>').join('') +
        ['PAXGUSDT', 'XAUTUSDT'].map(k => { const v = premiumPct(this.price(k), xau); return '<tr><td>' + k.replace('USDT', '') + ' ' + t('mt_premium') + '</td><td class="mono ' + cls(v) + '">' + pc(v) + '</td><td class="muted">' + t('mt_premium_note') + '</td></tr>'; }).join('') +
        '</tbody></table></section>';
      // correlation
      const keys = ['XAUUSDT.P', 'XAGUSDT.P', 'XPTUSDT.P', 'XPDUSDT.P', 'COPPERUSDT.P', 'BTCUSDT'].filter(k => (this.daily[k] || []).length > 30);
      if (keys.length > 1) {
        const by = {}; keys.forEach(k => { by[k] = this.daily[k]; });
        const cm = correlationMatrix(by, 90), lab = k => METALS.find(m => m.key === k).code;
        h += '<section><h4>' + t('mt_corr') + '</h4><table class="tk-table tk-mt-corr"><thead><tr><th></th>' + keys.map(k => '<th>' + lab(k) + '</th>').join('') + '</tr></thead><tbody>' +
          keys.map((a, i) => '<tr><th>' + lab(a) + '</th>' + keys.map((b, j) => { const v = cm.m[i][j]; return '<td class="mono" style="background:' + corrColor(v) + '" title="n=' + cm.n[i][j] + '">' + (isFinite(v) ? v.toFixed(2) : '—') + '</td>'; }).join('') + '</tr>').join('') +
          '</tbody></table><p class="tk-hint">' + t('mt_corr_note') + '</p></section>';
      }
      h += '</div>';
      // volatility profile
      if (this.hourly && this.hourly.length > 200) {
        const vp = volatilityProfile(this.hourly), mx = Math.max(...vp.hour.filter(isFinite)), nowH = new Date().getUTCHours();
        const off = -new Date().getTimezoneOffset() / 60;
        h += '<section class="tk-mt-vol"><h4>' + t('mt_vol') + ' <small class="muted">(' + this.hourly.length + ' ' + t('mt_bars_1h') + ', UTC; ' + t('mt_local') + ' = UTC' + (off >= 0 ? '+' : '') + off + ')</small></h4><div class="bars">' +
          vp.hour.map((v, i) => '<div class="b' + (i === nowH ? ' now' : '') + '" title="' + i + ':00 UTC — ' + (isFinite(v) ? v.toFixed(3) : '—') + '%"><i style="height:' + (isFinite(v) ? (v / mx * 100).toFixed(1) : 0) + '%"></i><span>' + i + '</span></div>').join('') +
          '</div><p class="tk-hint">' + t('mt_days') + ': ' + vp.day.map((v, i) => t('dow' + i) + ' ' + (isFinite(v) ? v.toFixed(3) + '%' : '—')).join(' · ') + '</p></section>';
      }
      // key times today
      h += '<div class="tk-mt-grid"><section><h4>' + t('mt_times') + '</h4><table class="tk-table"><tbody>' + keyTimes(new Date()).map(k =>
        '<tr><td>' + t('mt_k_' + k.id) + '</td><td class="mono">' + k.at.toLocaleTimeString(this.app.lang === 'en' ? 'en-GB' : 'ru-RU', { hour: '2-digit', minute: '2-digit' }) + '</td><td class="muted">' + String(k.h).padStart(2, '0') + ':' + String(k.m).padStart(2, '0') + ' ' + k.tz.split('/')[1].replace('_', ' ') + '</td></tr>').join('') +
        '</tbody></table><p class="tk-hint">' + t('mt_times_note') + '</p></section>';
      // position calculator
      const c = this.calc, ps = positionSize(c);
      h += '<section><h4>' + t('mt_calc') + '</h4><form class="tk-mt-calc" data-mt-calc>' +
        [['balance', t('mt_c_balance')], ['riskPct', t('mt_c_risk')], ['entry', t('mt_c_entry')], ['stop', t('mt_c_stop')], ['leverage', t('mt_c_lev')]].map(([k, l]) => '<label>' + l + '<input name="' + k + '" type="number" step="any" value="' + esc(String(c[k])) + '"></label>').join('') +
        '<button type="button" data-mt-fill>' + t('mt_c_fill') + '</button></form>' +
        (ps ? '<div class="tk-mt-res">' + (ps.side === 'long' ? '<b class="up">LONG</b>' : '<b class="down">SHORT</b>') +
          ' · ' + t('mt_c_riskusd') + ' <b>$' + ps.riskUsd.toFixed(2) + '</b> · ' + t('mt_c_dist') + ' ' + fp(ps.dist) + ' (' + ps.distPct.toFixed(2) + '%)' +
          '<br>' + t('mt_c_qty') + ' <b class="mono">' + ps.qtyRounded.toFixed(3) + ' oz</b> · ' + t('mt_c_notional') + ' $' + ps.notional.toFixed(2) + ' · ' + t('mt_c_margin') + ' $' + ps.margin.toFixed(2) + ' · ' + t('mt_c_levneed') + ' ' + ps.leverageNeeded.toFixed(2) + 'x' +
          '<br>TP 1:2 <b class="mono">' + fp(ps.tp[2]) + '</b> (+$' + ps.profit[2].toFixed(2) + ') · TP 1:3 <b class="mono">' + fp(ps.tp[3]) + '</b> (+$' + ps.profit[3].toFixed(2) + ')' +
          (ps.qtyRounded <= 0 ? '<br><span class="down">' + t('mt_c_small') + '</span>' : '') + '</div>' : '<p class="tk-hint">' + t('mt_c_hint') + '</p>') +
        '<p class="tk-hint">' + t('mt_c_note') + '</p></section></div>';
      if (window.TKMacro && this.pm) h += window.TKMacro.html(this.pm, 'XAUUSDT', t, esc, { topics: ['fed', 'inflation', 'gold', 'growth'], maxEvents: 8 });
      root.innerHTML = h;
      this.bind();
      this.mountWidget();
    }
    tick() {
      const host = this.root;
      if (!host || host.hidden || !host.offsetParent || this.busy || !this.loadedAt) return;
      if (host.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      this.draw();
    }
    bind() {
      const root = this.root;
      root.querySelector('[data-mt-refresh]').onclick = () => this.load(true);
      root.querySelectorAll('[data-mt-open]').forEach(b => { b.onclick = () => this.app.setSymbol(b.dataset.mtOpen); });
      const form = root.querySelector('[data-mt-calc]');
      const save = () => { this.ls().set('tkt_metal_calc', this.calc); };
      form.querySelectorAll('input').forEach(i => { i.onchange = () => { this.calc[i.name] = i.value === '' ? '' : +i.value; save(); this.draw(); }; });
      root.querySelector('[data-mt-fill]').onclick = () => {
        const p = this.app.active, key = p && p.ds ? p.ds.key : 'XAUUSDT.P', v = window.TKFeed.price(key);
        if (isFinite(v)) { this.calc.entry = +v.toPrecision(8); save(); this.draw(); }
      };
    }
    mountWidget() {
      const box = this.root && this.root.querySelector('[data-mt-widget]');
      if (!box || box.dataset.loaded) return;
      box.dataset.loaded = '1';
      const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      const conf = { width: '100%', height: 420, symbolsGroups: DRIVERS.map(g => ({ name: g.name, symbols: g.symbols.map(s => ({ name: s[0], displayName: s[1] })) })), showSymbolLogo: false, isTransparent: true, colorTheme: theme, locale: this.app.lang === 'en' ? 'en' : 'ru' };
      box.innerHTML = '<div class="tradingview-widget-container"><div class="tradingview-widget-container__widget"></div></div>';
      const sc = document.createElement('script');
      sc.src = 'https://s3.tradingview.com/external-embedding/embed-widget-market-quotes.js'; sc.async = true; sc.type = 'text/javascript';
      sc.textContent = JSON.stringify(conf);
      box.firstChild.appendChild(sc);
    }
  }
  function corrColor(v) {
    if (!isFinite(v)) return 'transparent';
    const a = Math.min(1, Math.abs(v)) * 0.45;
    return v >= 0 ? 'rgba(76,175,130,' + a.toFixed(2) + ')' : 'rgba(217,122,122,' + a.toFixed(2) + ')';
  }

  return { METALS, WATCHLIST, DRIVERS, KEY_TIMES, ratio, premiumPct, returnsByTime, pearson, correlation, correlationMatrix, volatilityProfile, atr, changePct, positionSize, tzOffsetMin, zonedTime, keyTimes, MetalsPanel };
});
