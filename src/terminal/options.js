/**
 * TKOptions — options monitor for BTC and ETH (in the spirit of Bloomberg OMON), on Deribit public data.
 *
 * Deribit is the largest crypto options venue; its public REST API allows browser requests (CORS),
 * so nothing goes through a server. From the option book summary we compute, per expiry:
 * ATM implied volatility, the 25-delta risk reversal (skew) and butterfly, put/call open-interest ratio,
 * max pain, the market-implied 1σ expected move, and the call/put "walls" (largest open interest).
 * DVOL (Deribit's 30-day implied-vol index) and Deribit's realized volatility give the IV − RV spread.
 * Deltas use Black-76 on the expiry's forward (Deribit's underlying price), r = 0.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKOptions = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const API = 'https://www.deribit.com/api/v2/public/';
  const DAY = 86400000, YEAR = 365 * DAY;
  const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

  /** "BTC-5DEC26-60000-C" → { cur, exp (08:00 UTC), strike, type }. */
  function parseName(name) {
    const m = /^([A-Z]+)-(\d{1,2})([A-Z]{3})(\d{2})-([\dd.]+)-([CP])$/.exec(String(name || ''));
    if (!m || !(m[3] in MON)) return null;
    return { cur: m[1], exp: Date.UTC(2000 + +m[4], MON[m[3]], +m[2], 8), strike: +m[5].replace('d', '.'), type: m[6] };
  }
  function normCdf(x) {
    // Abramowitz–Stegun 7.1.26, |error| < 7.5e-8
    const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp(-x * x / 2);
    const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return x >= 0 ? 1 - p : p;
  }
  /** Black-76 delta on the forward; iv in percent, T in years. */
  function delta(F, K, T, ivPct, type) {
    const s = ivPct / 100 * Math.sqrt(T);
    if (!(s > 0) || !(F > 0) || !(K > 0)) return NaN;
    const d1 = (Math.log(F / K) + s * s / 2) / s;
    return type === 'C' ? normCdf(d1) : normCdf(d1) - 1;
  }

  /** Deribit book summaries → expiries sorted by date, each with its forward, calls and puts. */
  function chain(rows, now) {
    const by = new Map();
    for (const r of rows || []) {
      const p = parseName(r.instrument_name);
      if (!p || p.exp <= now + 30 * 60000) continue;
      const iv = +r.mark_iv, oi = +r.open_interest || 0;
      if (!(iv > 0)) continue;
      if (!by.has(p.exp)) by.set(p.exp, { exp: p.exp, cur: p.cur, T: (p.exp - now) / YEAR, days: (p.exp - now) / DAY, fs: [], calls: [], puts: [], index: +r.estimated_delivery_price || NaN });
      const g = by.get(p.exp);
      if (+r.underlying_price > 0) g.fs.push(+r.underlying_price);
      (p.type === 'C' ? g.calls : g.puts).push({ K: p.strike, iv, oi, vol: +r.volume || 0, type: p.type });
    }
    const out = [...by.values()].sort((a, b) => a.exp - b.exp);
    for (const g of out) {
      g.fs.sort((a, b) => a - b);
      g.F = g.fs.length ? g.fs[g.fs.length >> 1] : NaN;
      delete g.fs;
      g.calls.sort((a, b) => a.K - b.K); g.puts.sort((a, b) => a.K - b.K);
      for (const o of g.calls.concat(g.puts)) o.delta = delta(g.F, o.K, g.T, o.iv, o.type);
      g.oiCalls = g.calls.reduce((s, o) => s + o.oi, 0); g.oiPuts = g.puts.reduce((s, o) => s + o.oi, 0);
    }
    return out;
  }
  const lerp = (x0, y0, x1, y1, x) => (x1 === x0 ? y0 : y0 + (y1 - y0) * (x - x0) / (x1 - x0));
  /** ATM IV: OTM smile (puts below the forward, calls above) interpolated at the forward. */
  function atmIv(g) {
    const pts = g.puts.filter(o => o.K <= g.F).concat(g.calls.filter(o => o.K >= g.F)).sort((a, b) => a.K - b.K);
    if (!pts.length) return NaN;
    let lo = null, hi = null;
    for (const p of pts) { if (p.K <= g.F) lo = p; if (p.K >= g.F && !hi) hi = p; }
    if (lo && hi) return lerp(lo.K, lo.iv, hi.K, hi.iv, g.F);
    return (lo || hi).iv;
  }
  /** IV at a given delta from OTM options of one type (linear in delta). */
  function ivAtDelta(list, target) {
    const pts = list.filter(o => isFinite(o.delta)).map(o => ({ d: o.delta, iv: o.iv })).sort((a, b) => a.d - b.d);
    for (let i = 1; i < pts.length; i++) if ((pts[i - 1].d - target) * (pts[i].d - target) <= 0) return lerp(pts[i - 1].d, pts[i - 1].iv, pts[i].d, pts[i].iv, target);
    return NaN;
  }
  function skew(g) {
    const c25 = ivAtDelta(g.calls.filter(o => o.K >= g.F), 0.25), p25 = ivAtDelta(g.puts.filter(o => o.K <= g.F), -0.25), atm = atmIv(g);
    return { atm, c25, p25, rr25: c25 - p25, bf25: (c25 + p25) / 2 - atm };
  }
  /** Settlement price at which option buyers would receive the least (open interest weighted). */
  function maxPain(g) {
    const strikes = [...new Set(g.calls.concat(g.puts).filter(o => o.oi > 0).map(o => o.K))].sort((a, b) => a - b);
    let best = NaN, min = Infinity;
    for (const S of strikes) {
      let pay = 0;
      for (const c of g.calls) if (S > c.K) pay += (S - c.K) * c.oi;
      for (const p of g.puts) if (S < p.K) pay += (p.K - S) * p.oi;
      if (pay < min) { min = pay; best = S; }
    }
    return best;
  }
  /** Largest call OI above the forward and largest put OI below it. */
  function walls(g) {
    const top = (list, keep) => list.filter(keep).reduce((b, o) => (o.oi > (b ? b.oi : 0) ? o : b), null);
    const c = top(g.calls, o => o.K > g.F), p = top(g.puts, o => o.K < g.F);
    return { call: c ? c.K : NaN, callOi: c ? c.oi : 0, put: p ? p.K : NaN, putOi: p ? p.oi : 0 };
  }
  /** Per-expiry analytics plus headline numbers. */
  function analyze(rows, now, dvol, hv) {
    const ex = chain(rows, now).map(g => {
      const sk = skew(g);
      return Object.assign(g, sk, { maxPain: maxPain(g), walls: walls(g), pcr: g.oiCalls > 0 ? g.oiPuts / g.oiCalls : NaN, oi: g.oiCalls + g.oiPuts,
        move: g.F * sk.atm / 100 * Math.sqrt(g.T), movePct: sk.atm * Math.sqrt(g.T) });
    }).filter(g => isFinite(g.F) && isFinite(g.atm));
    const index = ex.length ? ex[0].index : NaN;
    const totC = ex.reduce((s, g) => s + g.oiCalls, 0), totP = ex.reduce((s, g) => s + g.oiPuts, 0);
    const front = ex[0] || null, week = ex.find(g => g.days >= 6) || front, month = ex.find(g => g.days >= 25) || ex[ex.length - 1] || null;
    // the expiry that matters most soon: the largest open interest within 45 days
    const key = ex.filter(g => g.days <= 45).reduce((b, g) => (!b || g.oi > b.oi ? g : b), null) || front;
    const d = dvolStats(dvol, now), rv = hv && hv.length ? hv[hv.length - 1][1] : NaN;
    return { index, expiries: ex, front, week, month, key, oiCoins: totC + totP, oiUsd: (totC + totP) * index, pcr: totC > 0 ? totP / totC : NaN,
      dvol: d.last, dvolChg24: d.chg24, dvolPctile: d.pctile, dvolSeries: d.series, rv, ivRv: d.last - rv,
      // short expiries (hours to a day) are noisy, so the term slope compares the ~1-week and ~1-month expiries
      term: week && month && week !== month ? week.atm - month.atm : NaN };
  }
  function dvolStats(rows, now) {
    const s = (rows || []).filter(r => isFinite(r[4])).map(r => [r[0], r[4]]);
    if (!s.length) return { last: NaN, chg24: NaN, pctile: NaN, series: [] };
    const last = s[s.length - 1][1], ago = s.filter(r => r[0] <= s[s.length - 1][0] - DAY).pop();
    const below = s.filter(r => r[1] <= last).length;
    return { last, chg24: ago ? last - ago[1] : NaN, pctile: below / s.length * 100, series: s };
  }
  /** Plain-language readings: [key, level] pairs, level = 'up' | 'down' | 'warn' | 'info'. */
  function signals(m) {
    const out = [];
    if (m.dvolPctile >= 80) out.push(['opt_s_iv_high', 'warn']); else if (m.dvolPctile <= 20) out.push(['opt_s_iv_low', 'info']);
    if (m.ivRv >= 5) out.push(['opt_s_iv_rich', 'info']); else if (m.ivRv <= -5) out.push(['opt_s_iv_cheap', 'warn']);
    const rr = m.week ? m.week.rr25 : NaN;
    if (rr >= 2) out.push(['opt_s_rr_call', 'up']); else if (rr <= -2) out.push(['opt_s_rr_put', 'down']); else if (isFinite(rr)) out.push(['opt_s_rr_flat', 'info']);
    if (m.term >= 3) out.push(['opt_s_backw', 'warn']); else if (m.term <= -3) out.push(['opt_s_contango', 'info']);
    if (m.pcr >= 1) out.push(['opt_s_pcr_high', 'down']); else if (m.pcr <= 0.5) out.push(['opt_s_pcr_low', 'up']);
    return out;
  }
  /** Numbers for the AI forecast prompt. */
  function aiContext(m) {
    if (!m || !m.key) return {};
    const r = v => (isFinite(v) ? +(+v).toFixed(2) : undefined);
    const o = { dvol: r(m.dvol), dvolPctile30d: r(m.dvolPctile), realizedVol: r(m.rv), ivMinusRv: r(m.ivRv), atmIvFront: r(m.front && m.front.atm), atmIv30d: r(m.month && m.month.atm),
      rr25_7d: r(m.week && m.week.rr25), putCallOi: r(m.pcr), keyExpiryDays: r(m.key.days), maxPain: r(m.key.maxPain), expMove1sPct: r(m.key.movePct), callWall: r(m.key.walls.call), putWall: r(m.key.walls.put) };
    Object.keys(o).forEach(k => o[k] === undefined && delete o[k]);
    return o;
  }

  /* ---------- SVG ---------- */
  function sparkline(series, w, h) {
    if (!series || series.length < 2) return '';
    const ys = series.map(r => r[1]), mn = Math.min(...ys), mx = Math.max(...ys), sx = w / (series.length - 1), sy = mx > mn ? (h - 4) / (mx - mn) : 0;
    const pts = series.map((r, i) => (i * sx).toFixed(1) + ',' + (h - 2 - (r[1] - mn) * sy).toFixed(1)).join(' ');
    return '<svg class="tk-op-spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"><polyline points="' + pts + '" fill="none" stroke="currentColor" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>';
  }
  /** Open interest by strike: calls up, puts down; forward, max pain and the ±1σ band marked. */
  function oiChart(g, labels) {
    const lo = g.F * 0.65, hi = g.F * 1.35;
    const strikes = [...new Set(g.calls.concat(g.puts).map(o => o.K))].filter(k => k >= lo && k <= hi).sort((a, b) => a - b);
    if (strikes.length < 3) return '';
    const C = new Map(g.calls.map(o => [o.K, o.oi])), P = new Map(g.puts.map(o => [o.K, o.oi]));
    const mx = Math.max(1e-9, ...strikes.map(k => Math.max(C.get(k) || 0, P.get(k) || 0)));
    const W = 760, H = 220, mid = 110, pad = 26, x = k => pad + (k - lo) / (hi - lo) * (W - 2 * pad), bw = Math.max(2, Math.min(14, (W - 2 * pad) / strikes.length * 0.7));
    let s = '<svg class="tk-op-oi" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + labels.aria + '">';
    const m1 = Math.max(lo, g.F - g.move), m2 = Math.min(hi, g.F + g.move);
    s += '<rect class="band" x="' + x(m1).toFixed(1) + '" y="4" width="' + (x(m2) - x(m1)).toFixed(1) + '" height="' + (H - 24) + '"/>';
    s += '<line class="axis" x1="' + pad + '" x2="' + (W - pad) + '" y1="' + mid + '" y2="' + mid + '"/>';
    for (const k of strikes) {
      const c = (C.get(k) || 0) / mx * (mid - 10), p = (P.get(k) || 0) / mx * (mid - 30), cx = x(k) - bw / 2;
      if (c > 0) s += '<rect class="c" x="' + cx.toFixed(1) + '" y="' + (mid - c).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + c.toFixed(1) + '"><title>' + k + ' C · OI ' + (C.get(k) || 0).toFixed(1) + '</title></rect>';
      if (p > 0) s += '<rect class="p" x="' + cx.toFixed(1) + '" y="' + mid + '" width="' + bw.toFixed(1) + '" height="' + p.toFixed(1) + '"><title>' + k + ' P · OI ' + (P.get(k) || 0).toFixed(1) + '</title></rect>';
    }
    const mark = (v, cls, txt, y) => (isFinite(v) && v >= lo && v <= hi ? '<line class="' + cls + '" x1="' + x(v).toFixed(1) + '" x2="' + x(v).toFixed(1) + '" y1="4" y2="' + (H - 20) + '"/><text class="' + cls + '" x="' + (x(v) + 3).toFixed(1) + '" y="' + y + '">' + txt + '</text>' : '');
    s += mark(g.F, 'fwd', labels.fwd, 14) + mark(g.maxPain, 'mp', labels.mp, 28);
    const ticks = 6;
    for (let i = 0; i <= ticks; i++) { const k = lo + (hi - lo) * i / ticks; s += '<text class="tick" x="' + x(k).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle">' + (k >= 1000 ? Math.round(k / 1000) + 'k' : Math.round(k)) + '</text>'; }
    return s + '</svg>';
  }

  /* ================= UI panel ================= */
  class OptionsPanel {
    constructor(panels) {
      this.p = panels; this.app = panels.app;
      this.data = {}; this.busy = false; this.err = null; this.cur = null; this.sel = null;
      setInterval(() => { if (this.isVisible() && !document.hidden) this.load(true).catch(() => {}); }, 60000);
    }
    t(k) { return this.app.t(k); }
    get root() { return document.querySelector('[data-dock-panel="options"]'); }
    isVisible() { const r = this.root; return !!(r && !r.hidden && r.offsetParent); }
    activeBase() { const p = this.app.active; const s = p && p.ds ? window.TKCore.parseSymbol(p.ds.key).symbol : 'BTCUSDT'; return /^ETH/.test(s) ? 'ETH' : /^BTC/.test(s) ? 'BTC' : null; }
    currency() { return this.cur || this.activeBase() || 'BTC'; }
    async fetchJson(path) {
      const r = await fetch(API + path, { cache: 'no-store' });
      if (!r.ok) throw new Error('Deribit HTTP ' + r.status);
      const j = await r.json();
      if (j.error) throw new Error('Deribit: ' + (j.error.message || 'error'));
      return j.result;
    }
    async load(force, cur) {
      cur = cur || this.currency();
      const have = this.data[cur];
      if (!force && have && Date.now() - have.at < 60000) { this.draw(); return have.m; }
      if (this.busy) return have && have.m;
      this.busy = true; if (this.isVisible()) this.draw(true);
      try {
        const now = Date.now();
        const [rows, dv, hv] = await Promise.all([
          this.fetchJson('get_book_summary_by_currency?currency=' + cur + '&kind=option'),
          this.fetchJson('get_volatility_index_data?currency=' + cur + '&start_timestamp=' + (now - 30 * DAY) + '&end_timestamp=' + now + '&resolution=3600').then(r => r.data).catch(() => []),
          this.fetchJson('get_historical_volatility?currency=' + cur).catch(() => [])
        ]);
        const m = analyze(rows, now, dv, hv);
        this.data[cur] = { at: Date.now(), m };
        this.err = null;
      } catch (e) { this.err = e.message || String(e); }
      finally { this.busy = false; }
      this.draw();
      return this.data[cur] && this.data[cur].m;
    }
    /** Fresh options numbers for the AI forecast of a BTC/ETH symbol (loads if needed). */
    async aiContext(symbol) {
      const cur = /^ETH/.test(symbol) ? 'ETH' : /^BTC/.test(symbol) ? 'BTC' : null;
      if (!cur) return {};
      let d = this.data[cur];
      if (!d || Date.now() - d.at > 10 * 60000) { await this.load(true, cur).catch(() => null); d = this.data[cur]; }
      return d ? aiContext(d.m) : {};
    }
    draw(loading) {
      const host = this.root; if (!host || host.hidden) return;
      const t = k => this.t(k), esc = window.TKEsc, cur = this.currency(), d = this.data[cur], m = d && d.m, lang = this.app.lang;
      const f0 = v => (isFinite(v) ? Math.round(v).toLocaleString('en-US') : '—'), f1 = v => (isFinite(v) ? v.toFixed(1) : '—'), f2 = v => (isFinite(v) ? v.toFixed(2) : '—');
      const sg = v => (isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(1) : '—'), cls = v => (isFinite(v) ? (v > 0 ? 'up' : v < 0 ? 'down' : '') : '');
      const day = ms => new Date(ms).toLocaleDateString(lang === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'short' });
      let h = '<div class="tk-op"><div class="tk-op-head"><b>🧮 ' + t('opt_title') + '</b>' +
        ['BTC', 'ETH'].map(c => '<button type="button" data-op-cur="' + c + '" class="' + (c === cur ? 'on' : '') + '">' + c + '</button>').join('') +
        '<button type="button" data-op-refresh>↻ ' + t('fc_refresh') + '</button><span class="muted">' + (loading || this.busy ? t('loading') + '…' : d ? 'Deribit · ' + new Date(d.at).toLocaleTimeString() : '') + '</span></div>';
      if (!m) { host.innerHTML = h + '<p class="tk-hint' + (this.err ? ' down' : '') + '">' + (this.err ? t('opt_err') + ' (' + esc(this.err) + ')' : t('loading') + '…') + '</p></div>'; this.bind(); return; }
      const key = m.key, sel = m.expiries.find(g => g.exp === this.sel) || key;
      // headline cards
      const card = (label, val, sub, c, tip) => '<div class="tk-op-card" title="' + esc(tip || '') + '"><span>' + label + '</span><b class="mono ' + (c || '') + '">' + val + '</b><small>' + (sub || '') + '</small></div>';
      h += '<div class="tk-op-cards">' +
        card(t('opt_index'), '$' + f0(m.index), cur + ' · Deribit') +
        card('DVOL', f1(m.dvol), t('opt_pctile') + ' ' + f0(m.dvolPctile) + '% · 24ч ' + sg(m.dvolChg24) + sparkline(m.dvolSeries, 120, 26), m.dvolPctile >= 80 ? 'down' : '', t('opt_tip_dvol')) +
        card(t('opt_rv'), f1(m.rv), 'IV − RV <i class="' + cls(m.ivRv) + '">' + sg(m.ivRv) + '</i>', '', t('opt_tip_rv')) +
        card('RR25 · ' + (m.week ? Math.round(m.week.days) + t('opt_d') : ''), sg(m.week && m.week.rr25), 'BF25 ' + sg(m.week && m.week.bf25), cls(m.week && m.week.rr25), t('opt_tip_rr')) +
        card('Put/Call OI', f2(m.pcr), 'OI $' + (isFinite(m.oiUsd) ? (m.oiUsd / 1e9).toFixed(2) + 'B' : '—'), m.pcr >= 1 ? 'down' : m.pcr <= 0.5 ? 'up' : '', t('opt_tip_pcr')) +
        card(t('opt_maxpain') + ' · ' + day(key.exp), '$' + f0(key.maxPain), t('opt_from_fwd') + ' ' + sg((key.maxPain / key.F - 1) * 100) + '%', '', t('opt_tip_mp')) +
        card(t('opt_move') + ' · ' + day(key.exp), '±$' + f0(key.move), '±' + f1(key.movePct) + '% · ' + f0(key.F - key.move) + '–' + f0(key.F + key.move), '', t('opt_tip_move')) +
        '</div>';
      // readings
      const sig = signals(m);
      if (sig.length) h += '<ul class="tk-op-sig">' + sig.map(([k, lvl]) => '<li class="' + lvl + '">' + t(k) + '</li>').join('') + '</ul>';
      // OI by strike for the selected expiry
      h += '<div class="tk-op-grid"><section><h4>' + t('opt_oi_title') + ' <select data-op-exp>' + m.expiries.filter(g => g.oi > 0).map(g => '<option value="' + g.exp + '"' + (g === sel ? ' selected' : '') + '>' + day(g.exp) + ' · ' + Math.max(0, Math.round(g.days)) + t('opt_d') + (g === key ? ' ★' : '') + '</option>').join('') + '</select>' +
        '<button type="button" data-op-draw>' + t('opt_draw') + '</button></h4>' +
        oiChart(sel, { aria: t('opt_oi_title'), fwd: t('opt_fwd'), mp: t('opt_maxpain') }) +
        '<p class="tk-hint"><span class="sw c"></span> ' + t('opt_calls') + ' <span class="sw p"></span> ' + t('opt_puts') + ' <span class="sw band"></span> ±1σ ' + t('opt_to_exp') + ' · ' + t('opt_walls') + ': <b class="down">' + f0(sel.walls.call) + '</b> / <b class="up">' + f0(sel.walls.put) + '</b></p></section>';
      // term structure table
      h += '<section><h4>' + t('opt_term') + '</h4><div class="tk-op-tw"><table class="tk-table tk-op-term"><thead><tr><th>' + t('opt_exp') + '</th><th>' + t('opt_days') + '</th><th>ATM IV</th><th>RR25</th><th>' + t('opt_move') + '</th><th>' + t('opt_maxpain') + '</th><th>P/C</th><th>OI</th></tr></thead><tbody>' +
        m.expiries.filter(g => g.oi > 0).slice(0, 14).map(g => '<tr data-op-row="' + g.exp + '" class="' + (g === sel ? 'on' : '') + '"><td>' + day(g.exp) + (g === key ? ' ★' : '') + '</td><td>' + f1(g.days) + '</td><td class="mono">' + f1(g.atm) + '</td><td class="mono ' + cls(g.rr25) + '">' + sg(g.rr25) + '</td><td class="mono">±' + f1(g.movePct) + '%</td><td class="mono">' + f0(g.maxPain) + '</td><td class="mono">' + f2(g.pcr) + '</td><td class="mono">' + f0(g.oi) + '</td></tr>').join('') +
        '</tbody></table></div><p class="tk-hint">' + t('opt_term_note') + '</p></section></div>';
      h += '<section class="tk-op-learn"><h4>🎓 ' + t('opt_learn') + '</h4><dl>' + ['dvol', 'rv', 'rr', 'pcr', 'mp', 'move', 'walls'].map(k => '<dt>' + t('opt_l_' + k) + '</dt><dd>' + t('opt_tip_' + k) + '</dd>').join('') + '</dl>' +
        '<p class="tk-hint">' + t('opt_note') + '</p></section></div>';
      host.innerHTML = h;
      this.bind();
    }
    drawOnChart() {
      const cur = this.currency(), d = this.data[cur], p = this.app.active; if (!d || !p) return;
      const base = this.activeBase();
      if (base !== cur) { this.app.toast(this.t('opt_draw_other').replace('{c}', cur)); return; }
      const m = d.m, g = m.expiries.find(x => x.exp === this.sel) || m.key, now = Math.floor(Date.now() / 1000), list = p.drawings(), add = (price, color, label) => { if (isFinite(price)) list.push({ id: window.TKChart.newUid(), tool: 'hline', a: { time: now, price }, color, label }); };
      const day = new Date(g.exp).toISOString().slice(5, 10);
      add(g.maxPain, '#deb0a5', 'Max pain ' + day); add(g.walls.call, '#f09a9a', 'Call wall ' + day); add(g.walls.put, '#8fd3a7', 'Put wall ' + day);
      add(g.F + g.move, '#7fa7e8', '+1σ ' + day); add(g.F - g.move, '#7fa7e8', '−1σ ' + day);
      this.app.saveDrawings(p.key, list);
      this.app.toast(this.t('opt_drawn'));
    }
    bind() {
      const r = this.root; if (!r) return;
      r.querySelectorAll('[data-op-cur]').forEach(b => { b.onclick = () => { this.cur = b.dataset.opCur; this.sel = null; this.load(); }; });
      const q = s => r.querySelector(s);
      if (q('[data-op-refresh]')) q('[data-op-refresh]').onclick = () => this.load(true);
      if (q('[data-op-exp]')) q('[data-op-exp]').onchange = e => { this.sel = +e.target.value; this.draw(); };
      if (q('[data-op-draw]')) q('[data-op-draw]').onclick = () => this.drawOnChart();
      r.querySelectorAll('[data-op-row]').forEach(tr => { tr.onclick = () => { this.sel = +tr.dataset.opRow; this.draw(); }; });
    }
  }

  return { API, parseName, normCdf, delta, chain, atmIv, ivAtDelta, skew, maxPain, walls, analyze, dvolStats, signals, aiContext, sparkline, oiChart, OptionsPanel };
});
