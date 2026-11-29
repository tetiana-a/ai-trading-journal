/**
 * TKRates — US Treasury yield curve (Bloomberg GC-style) from the official Treasury XML feeds.
 * home.treasury.gov allows browser requests (CORS), so the terminal reads the par nominal and
 * par real (TIPS) curves directly: today vs a week and a month ago, 2s10s and 3m10y spreads,
 * the 10-year real yield and the 10-year breakeven inflation (nominal − real).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKRates = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const BASE = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml';
  const SOURCE = 'https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics';
  const NOMINAL = [['1M', 'BC_1MONTH'], ['2M', 'BC_2MONTH'], ['3M', 'BC_3MONTH'], ['4M', 'BC_4MONTH'], ['6M', 'BC_6MONTH'], ['1Y', 'BC_1YEAR'], ['2Y', 'BC_2YEAR'], ['3Y', 'BC_3YEAR'], ['5Y', 'BC_5YEAR'], ['7Y', 'BC_7YEAR'], ['10Y', 'BC_10YEAR'], ['20Y', 'BC_20YEAR'], ['30Y', 'BC_30YEAR']];
  const REAL = [['5Y', 'TC_5YEAR'], ['7Y', 'TC_7YEAR'], ['10Y', 'TC_10YEAR'], ['20Y', 'TC_20YEAR'], ['30Y', 'TC_30YEAR']];

  const monthKey = (ms, back) => { const d = new Date(ms); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - (back || 0)); return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0'); };
  /** Treasury OData/Atom XML → [{ date, f }] sorted by date. */
  function parseXml(xml) {
    const out = [];
    for (const block of String(xml || '').match(/<m:properties>[\s\S]*?<\/m:properties>/g) || []) {
      const f = {};
      for (const m of block.matchAll(/<d:([A-Z0-9_]+)[^>]*>([^<]*)<\/d:\1>/g)) f[m[1]] = m[2];
      const date = (f.NEW_DATE || f.INDEX_DATE || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) out.push({ date, f });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }
  const val = (row, key) => (row && row.f[key] !== undefined && row.f[key] !== '' && Number.isFinite(+row.f[key]) ? +row.f[key] : null);
  const pick = (row, spec) => spec.map(([tenor, key]) => ({ tenor, y: val(row, key) }));
  const asOf = (rows, date) => rows.filter(r => r.date <= date).pop() || null;
  const shift = (date, days) => new Date(Date.parse(date + 'T12:00:00Z') - days * 86400000).toISOString().slice(0, 10);
  const diff = (a, b) => (a != null && b != null ? +(a - b).toFixed(2) : null);

  /** Today's curve, a week and a month ago, spreads, real yield, breakeven and a short history. */
  function build(nom, real) {
    if (!nom || !nom.length) return null;
    const last = nom[nom.length - 1], wk = asOf(nom, shift(last.date, 7)), mo = asOf(nom, shift(last.date, 30));
    const rl = real && real.length ? real[real.length - 1] : null, rmap = new Map((real || []).map(r => [r.date, val(r, 'TC_10YEAR')]));
    const y10 = val(last, 'BC_10YEAR'), y2 = val(last, 'BC_2YEAR'), m3 = val(last, 'BC_3MONTH'), r10 = val(rl, 'TC_10YEAR');
    return {
      date: last.date, curve: pick(last, NOMINAL),
      weekAgo: wk && wk !== last ? { date: wk.date, curve: pick(wk, NOMINAL) } : null,
      monthAgo: mo && mo !== last ? { date: mo.date, curve: pick(mo, NOMINAL) } : null,
      real: rl ? { date: rl.date, curve: pick(rl, REAL) } : null,
      y2, y10, y30: val(last, 'BC_30YEAR'), m3, r10,
      spreads: { s2s10: diff(y10, y2), s3m10y: diff(y10, m3), breakeven10: diff(y10, r10) },
      changes: { y10w: diff(y10, val(wk, 'BC_10YEAR')), y2w: diff(y2, val(wk, 'BC_2YEAR')), y30w: diff(val(last, 'BC_30YEAR'), val(wk, 'BC_30YEAR')), r10w: diff(r10, val(asOf(real || [], shift(last.date, 7)), 'TC_10YEAR')),
        s2s10w: wk ? diff(diff(y10, y2), diff(val(wk, 'BC_10YEAR'), val(wk, 'BC_2YEAR'))) : null },
      series: nom.map(r => ({ date: r.date, y10: val(r, 'BC_10YEAR'), y2: val(r, 'BC_2YEAR'), r10: rmap.has(r.date) ? rmap.get(r.date) : null })).slice(-70)
    };
  }
  /** Plain-language readings: [key, level]. */
  function signals(b) {
    const out = [], s = b.spreads, c = b.changes;
    if (s.s2s10 != null) out.push(s.s2s10 < 0 ? ['gc_s_inverted', 'warn'] : ['gc_s_normal', 'info']);
    if (c.s2s10w != null && Math.abs(c.s2s10w) >= 0.08) out.push([c.s2s10w > 0 ? 'gc_s_steeper' : 'gc_s_flatter', 'info']);
    if (c.r10w != null && c.r10w >= 0.1) out.push(['gc_s_real_up', 'down']); else if (c.r10w != null && c.r10w <= -0.1) out.push(['gc_s_real_down', 'up']);
    if (c.y2w != null && Math.abs(c.y2w) >= 0.1) out.push([c.y2w > 0 ? 'gc_s_front_up' : 'gc_s_front_down', c.y2w > 0 ? 'down' : 'up']);
    return out;
  }
  async function load(fetchImpl) {
    const f = fetchImpl || fetch, now = Date.now(), months = [monthKey(now, 2), monthKey(now, 1), monthKey(now, 0)];
    const get = async (kind, m) => { try { const r = await f(BASE + '?data=' + kind + '&field_tdr_date_value_month=' + m, { cache: 'no-store' }); return r.ok ? parseXml(await r.text()) : []; } catch (_) { return []; } };
    const lists = await Promise.all(['daily_treasury_yield_curve', 'daily_treasury_real_yield_curve'].flatMap(k => months.map(m => get(k, m))));
    return build(lists.slice(0, 3).flat(), lists.slice(3).flat());
  }

  /* ---------- SVG ---------- */
  function curveSvg(b, labels) {
    const W = 760, H = 250, L = 40, R = 14, T = 14, B = 30, n = NOMINAL.length;
    const all = [b.curve, b.weekAgo && b.weekAgo.curve, b.monthAgo && b.monthAgo.curve, b.real && b.real.curve].filter(Boolean).flat().map(p => p.y).filter(v => v != null);
    if (!all.length) return '';
    let mn = Math.min(...all), mx = Math.max(...all); const pad = (mx - mn) * 0.12 || 0.2; mn -= pad; mx += pad;
    const xi = tenor => NOMINAL.findIndex(x => x[0] === tenor), x = i => L + i * (W - L - R) / (n - 1), y = v => T + (mx - v) / (mx - mn) * (H - T - B);
    const path = curve => { let d = '', pen = false; for (const p of curve) { if (p.y == null) { pen = false; continue; } d += (pen ? 'L' : 'M') + x(xi(p.tenor)).toFixed(1) + ' ' + y(p.y).toFixed(1); pen = true; } return d; };
    let s = '<svg class="tk-gc-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + labels.aria + '">';
    const step = (mx - mn) > 3 ? 1 : (mx - mn) > 1.2 ? 0.5 : 0.25;
    for (let v = Math.ceil(mn / step) * step; v <= mx; v += step) s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"/><text class="tick" x="' + (L - 6) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end">' + v.toFixed(2) + '</text>';
    NOMINAL.forEach(([t], i) => { s += '<text class="tick" x="' + x(i).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle">' + t + '</text>'; });
    if (b.monthAgo) s += '<path class="mo" d="' + path(b.monthAgo.curve) + '"/>';
    if (b.weekAgo) s += '<path class="wk" d="' + path(b.weekAgo.curve) + '"/>';
    if (b.real) s += '<path class="real" d="' + path(b.real.curve) + '"/>' + b.real.curve.filter(p => p.y != null).map(p => '<circle class="real" cx="' + x(xi(p.tenor)).toFixed(1) + '" cy="' + y(p.y).toFixed(1) + '" r="3"><title>' + labels.real + ' ' + p.tenor + ': ' + p.y.toFixed(2) + '%</title></circle>').join('');
    s += '<path class="now" d="' + path(b.curve) + '"/>' + b.curve.filter(p => p.y != null).map(p => '<circle class="now" cx="' + x(xi(p.tenor)).toFixed(1) + '" cy="' + y(p.y).toFixed(1) + '" r="3.2"><title>' + p.tenor + ': ' + p.y.toFixed(2) + '%</title></circle>').join('');
    return s + '</svg>';
  }
  function historySvg(series, labels) {
    const pts = (series || []).filter(p => p.y10 != null);
    if (pts.length < 3) return '';
    const W = 760, H = 140, L = 40, R = 14, T = 10, B = 22, vals = pts.flatMap(p => [p.y10, p.y2, p.r10]).filter(v => v != null);
    let mn = Math.min(...vals), mx = Math.max(...vals); const pad = (mx - mn) * 0.1 || 0.2; mn -= pad; mx += pad;
    const x = i => L + i * (W - L - R) / (pts.length - 1), y = v => T + (mx - v) / (mx - mn) * (H - T - B);
    const line = (k, cls) => { let d = '', pen = false; pts.forEach((p, i) => { if (p[k] == null) { pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[k]).toFixed(1); pen = true; }); return '<path class="' + cls + '" d="' + d + '"/>'; };
    let s = '<svg class="tk-gc-hist" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + labels.aria + '">';
    [mn + pad, (mn + mx) / 2, mx - pad].forEach(v => { s += '<text class="tick" x="' + (L - 6) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end">' + v.toFixed(2) + '</text>'; });
    [0, Math.floor(pts.length / 2), pts.length - 1].forEach(i => { s += '<text class="tick" x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + pts[i].date.slice(5) + '</text>'; });
    return s + line('y2', 'y2') + line('y10', 'now') + line('r10', 'real') + '</svg>';
  }

  /* ================= UI panel ================= */
  class RatesPanel {
    constructor(panels) {
      this.p = panels; this.app = panels.app; this.data = null; this.at = 0; this.busy = false; this.err = null; this.focus = null;
      // Treasury publishes once per trading day; while the tab is open, check for a new curve every hour
      setInterval(() => { const r = this.root; if (r && !r.hidden && r.offsetParent && !document.hidden) this.load(true); }, 60 * 60000);
    }
    t(k) { return this.app.t(k); }
    get root() { return document.querySelector('[data-dock-panel="rates"]'); }
    async load(force) {
      if (!force && this.data && Date.now() - this.at < 30 * 60000) { this.draw(); return; }
      if (this.busy) return;
      this.busy = true; this.draw(true);
      try { const d = await load(); if (!d) throw new Error('Treasury feed is empty'); this.data = d; this.at = Date.now(); this.err = null; } catch (e) { this.err = e.message || String(e); }
      finally { this.busy = false; }
      this.draw();
    }
    draw(loading) {
      const host = this.root; if (!host || host.hidden) return;
      const t = k => this.t(k), esc = window.TKEsc, d = this.data;
      const f2 = v => (v != null ? v.toFixed(2) + '%' : '—'), bp = v => (v != null ? (v > 0 ? '+' : '') + Math.round(v * 100) + (this.app.lang === 'en' ? ' bp' : ' б.п.') : '—'), cls = v => (v != null ? (v > 0 ? 'down' : v < 0 ? 'up' : '') : '');
      let h = '<div class="tk-gc"><div class="tk-gc-head"><b>🏦 ' + t('gc_title') + '</b><button type="button" data-gc-refresh>↻ ' + t('fc_refresh') + '</button><span class="muted">' +
        (loading || this.busy ? t('loading') + '…' : d ? t('gc_asof') + ' ' + d.date + ' · <a href="' + SOURCE + '" target="_blank" rel="noopener noreferrer">U.S. Treasury ↗</a>' : '') + '</span></div>';
      if (!d) { host.innerHTML = h + '<p class="tk-hint' + (this.err ? ' down' : '') + '">' + (this.err ? t('gc_err') + ' (' + esc(this.err) + ')' : t('loading') + '…') + '</p></div>'; this.bind(); return; }
      const c = d.changes, s = d.spreads;
      const card = (label, v, ch, tip, colorSign) => '<div class="tk-op-card" title="' + esc(tip || '') + '"><span>' + label + '</span><b class="mono">' + v + '</b><small>' + (ch != null ? t('gc_week') + ' <i class="' + (colorSign === false ? '' : cls(ch)) + '">' + bp(ch) + '</i>' : '&nbsp;') + '</small></div>';
      h += '<div class="tk-op-cards">' + card('2Y', f2(d.y2), c.y2w, t('gc_tip_2y')) + card('10Y', f2(d.y10), c.y10w, t('gc_tip_10y')) + card('30Y', f2(d.y30), c.y30w, '') +
        card('2s10s', bp(s.s2s10), c.s2s10w, t('gc_tip_2s10s'), false) + card('3M–10Y', bp(s.s3m10y), null, t('gc_tip_3m10y')) +
        card(t('gc_real10'), f2(d.r10), c.r10w, t('gc_tip_real')) + card(t('gc_be10'), f2(s.breakeven10), null, t('gc_tip_be')) + '</div>';
      const sig = signals(d);
      if (sig.length) h += '<ul class="tk-op-sig">' + sig.map(([k, l]) => '<li class="' + l + '">' + t(k) + '</li>').join('') + '</ul>';
      if (this.focus === 'gold') h += '<p class="tk-gc-focus">🥇 ' + t('gc_gold') + '</p>';
      else if (this.focus === 'crypto') h += '<p class="tk-gc-focus">₿ ' + t('gc_crypto') + '</p>';
      h += '<section class="tk-gc-box"><h4>' + t('gc_curve') + ' <span class="tk-gc-leg"><i class="now"></i>' + d.date + (d.weekAgo ? ' <i class="wk"></i>' + d.weekAgo.date : '') + (d.monthAgo ? ' <i class="mo"></i>' + d.monthAgo.date : '') + (d.real ? ' <i class="real"></i>' + t('gc_real') : '') + '</span></h4>' +
        curveSvg(d, { aria: t('gc_curve'), real: t('gc_real') }) + '</section>';
      h += '<section class="tk-gc-box"><h4>' + t('gc_hist') + ' <span class="tk-gc-leg"><i class="now"></i>10Y <i class="y2"></i>2Y <i class="real"></i>' + t('gc_real10') + '</span></h4>' + historySvg(d.series, { aria: t('gc_hist') }) + '</section>';
      h += '<section class="tk-op-learn"><h4>🎓 ' + t('opt_learn') + '</h4><dl>' + ['2y', '10y', '2s10s', 'real', 'be'].map(k => '<dt>' + t('gc_l_' + k) + '</dt><dd>' + t('gc_tip_' + (k === '2s10s' ? '2s10s' : k)) + '</dd>').join('') + '</dl><p class="tk-hint">' + t('gc_note') + '</p></section></div>';
      host.innerHTML = h;
      this.bind();
    }
    bind() { const r = this.root; const b = r && r.querySelector('[data-gc-refresh]'); if (b) b.onclick = () => this.load(true); }
  }

  return { BASE, SOURCE, NOMINAL, REAL, monthKey, parseXml, build, signals, load, curveSvg, historySvg, RatesPanel };
});
