/**
 * TKDerivs — positioning data of Binance USDⓈ-M futures (free public endpoints, no key):
 * funding, mark/index basis, open interest, global and top-trader long/short ratios,
 * taker buy/sell volume. `analyze` turns the raw series into readable context flags.
 * Thresholds are rules of thumb for context, not trading signals.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKDerivs = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const num = v => (v === null || v === undefined || v === '' ? NaN : +v);
  const last = a => (a && a.length ? a[a.length - 1] : null);
  const pct = (a, b) => (isFinite(a) && isFinite(b) && b !== 0 ? (a / b - 1) * 100 : NaN);

  /** Funding rate normalised to an 8-hour period (Binance's default interval). */
  const per8h = (rate, intervalH) => rate * 8 / (intervalH || 8);

  function fundingLabel(r8) {
    if (!isFinite(r8)) return 'na';
    if (r8 >= 0.0008) return 'extreme_long';
    if (r8 >= 0.0003) return 'hot_long';
    if (r8 <= -0.0003) return 'hot_short';
    if (r8 < 0) return 'shorts_pay';
    return 'normal';
  }
  /** Open interest vs price over the same window: who is driving the move. */
  function oiRegime(priceChg, oiChg, flat) {
    flat = flat == null ? 1 : flat;
    if (!isFinite(priceChg) || !isFinite(oiChg)) return 'na';
    if (Math.abs(oiChg) < flat) return 'oi_flat';
    if (priceChg >= 0) return oiChg > 0 ? 'new_longs' : 'short_covering';
    return oiChg > 0 ? 'new_shorts' : 'long_liquidation';
  }
  function crowdLabel(longShare) {
    if (!isFinite(longShare)) return 'na';
    if (longShare >= 0.7) return 'crowded_long';
    if (longShare <= 0.35) return 'crowded_short';
    return 'balanced';
  }
  function takerLabel(ratio) {
    if (!isFinite(ratio)) return 'na';
    if (ratio >= 1.1) return 'buyers';
    if (ratio <= 0.9) return 'sellers';
    return 'balanced';
  }
  /** Where the current value sits within the history (0..100). */
  function percentile(values, v) {
    const xs = values.filter(isFinite);
    if (!xs.length || !isFinite(v)) return NaN;
    return xs.filter(x => x <= v).length / xs.length * 100;
  }

  /**
   * d = { premium, fundingHist, intervalH, oiHist (1h), ls (1h), top (1h), taker (1h), klines (1h) }
   * — every field optional; missing data gives 'na'.
   */
  function analyze(d) {
    d = d || {};
    const out = { flags: [] };
    const prem = d.premium || {};
    const intervalH = d.intervalH || 8;
    const rate = num(prem.lastFundingRate);
    const hist = (d.fundingHist || []).map(x => num(x.fundingRate)).filter(isFinite);
    const r8 = per8h(rate, intervalH);
    out.funding = {
      rate, intervalH, r8, perDayPct: rate * 24 / intervalH * 100, annualPct: rate * 24 / intervalH * 365 * 100,
      avg: hist.length ? per8h(hist.reduce((s, x) => s + x, 0) / hist.length, intervalH) : NaN,
      pctile: percentile(hist.map(x => per8h(x, intervalH)), r8), next: num(prem.nextFundingTime), label: fundingLabel(r8)
    };
    const mark = num(prem.markPrice), index = num(prem.indexPrice);
    out.basisPct = pct(mark, index);
    out.mark = mark;

    const oi = (d.oiHist || []).map(x => ({ t: num(x.timestamp), v: num(x.sumOpenInterestValue), q: num(x.sumOpenInterest) })).filter(x => isFinite(x.v));
    const kl = d.klines || [];
    const priceNow = kl.length ? kl[kl.length - 1].close : mark;
    const priceAgo = h => (kl.length > h ? kl[kl.length - 1 - h].close : NaN);
    const oiAgo = h => (oi.length > h ? oi[oi.length - 1 - h].v : NaN);
    const oiNow = last(oi) ? last(oi).v : NaN;
    out.oi = { usd: oiNow, qty: last(oi) ? last(oi).q : NaN, chg4h: pct(oiNow, oiAgo(4)), chg24h: pct(oiNow, oiAgo(24)), series: oi.slice(-48).map(x => x.v) };
    out.price = { now: priceNow, chg4h: pct(priceNow, priceAgo(4)), chg24h: pct(priceNow, priceAgo(24)) };
    out.regime24h = oiRegime(out.price.chg24h, out.oi.chg24h);
    out.regime4h = oiRegime(out.price.chg4h, out.oi.chg4h, 0.5);

    const ls = (d.ls || []).map(x => ({ r: num(x.longShortRatio), l: num(x.longAccount) })).filter(x => isFinite(x.l));
    const top = (d.top || []).map(x => ({ r: num(x.longShortRatio), l: num(x.longAccount) })).filter(x => isFinite(x.l));
    out.crowd = {
      ratio: last(ls) ? last(ls).r : NaN, longShare: last(ls) ? last(ls).l : NaN,
      chg24h: ls.length > 24 ? (last(ls).l - ls[ls.length - 25].l) * 100 : NaN, label: crowdLabel(last(ls) ? last(ls).l : NaN),
      topRatio: last(top) ? last(top).r : NaN, topLongShare: last(top) ? last(top).l : NaN, series: ls.slice(-48).map(x => x.l)
    };
    const tk = (d.taker || []).map(x => ({ b: num(x.buyVol), s: num(x.sellVol) })).filter(x => isFinite(x.b) && isFinite(x.s));
    const sum = (arr, k) => arr.reduce((s, x) => s + x[k], 0);
    const t24 = tk.slice(-24), t4 = tk.slice(-4);
    out.taker = {
      ratio24h: sum(t24, 's') > 0 ? sum(t24, 'b') / sum(t24, 's') : NaN, ratio4h: sum(t4, 's') > 0 ? sum(t4, 'b') / sum(t4, 's') : NaN
    };
    out.taker.label = takerLabel(out.taker.ratio4h);

    // readable context, from strongest to weakest
    const f = out.flags, fl = out.funding.label;
    if (fl === 'extreme_long' || fl === 'hot_long') f.push({ k: 'flag_funding_long', tone: 'warn' });
    if (fl === 'hot_short') f.push({ k: 'flag_funding_short', tone: 'warn' });
    if (out.crowd.label === 'crowded_long') f.push({ k: 'flag_crowd_long', tone: 'warn' });
    if (out.crowd.label === 'crowded_short') f.push({ k: 'flag_crowd_short', tone: 'warn' });
    if (out.regime24h !== 'na' && out.regime24h !== 'oi_flat') f.push({ k: 'flag_' + out.regime24h, tone: out.regime24h === 'new_longs' || out.regime24h === 'new_shorts' ? 'info' : 'muted' });
    if (out.taker.label !== 'na' && out.taker.label !== 'balanced') f.push({ k: 'flag_taker_' + out.taker.label, tone: 'info' });
    if (isFinite(out.basisPct) && Math.abs(out.basisPct) >= 0.15) f.push({ k: out.basisPct > 0 ? 'flag_basis_pos' : 'flag_basis_neg', tone: 'info' });
    return out;
  }

  /** Compact numbers for the Claude prompt. */
  function aiContext(a) {
    if (!a) return {};
    const r = (v, d) => (isFinite(v) ? +v.toFixed(d) : undefined);
    const o = {
      fundingRate8hPct: r(a.funding.r8 * 100, 4), fundingAnnualPct: r(a.funding.annualPct, 2), fundingPctile: r(a.funding.pctile, 0), basisPct: r(a.basisPct, 3),
      oiUsd: r(a.oi.usd, 0), oiChange24hPct: r(a.oi.chg24h, 2), oiChange4hPct: r(a.oi.chg4h, 2), longAccountPct: r(a.crowd.longShare * 100, 1),
      topTraderLongPct: r(a.crowd.topLongShare * 100, 1), takerBuySell24h: r(a.taker.ratio24h, 3), takerBuySell4h: r(a.taker.ratio4h, 3), oiRegime24h: a.regime24h
    };
    for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === 'na') delete o[k];
    return o;
  }

  /** Fetch everything for one futures symbol through TKFeed.rest (browser only). */
  let fundingInfo = null;
  async function load(symbol) {
    const F = (typeof window !== 'undefined' && window.TKFeed) || null;
    if (!F) throw new Error('TKFeed missing');
    const get = (path, p) => F.rest('futures', path, Object.assign({ symbol }, p || {})).catch(() => null);
    if (!fundingInfo) fundingInfo = await F.rest('futures', '/fapi/v1/fundingInfo', {}).catch(() => []);
    const fi = (fundingInfo || []).find(x => x.symbol === symbol);
    const [premium, fundingHist, oiHist, ls, top, taker, kl] = await Promise.all([
      get('/fapi/v1/premiumIndex'), get('/fapi/v1/fundingRate', { limit: 90 }), get('/futures/data/openInterestHist', { period: '1h', limit: 49 }),
      get('/futures/data/globalLongShortAccountRatio', { period: '1h', limit: 49 }), get('/futures/data/topLongShortPositionRatio', { period: '1h', limit: 49 }),
      get('/futures/data/takerlongshortRatio', { period: '1h', limit: 24 }), F.klines('futures', symbol, '1h', { limit: 49 }).catch(() => null)
    ]);
    if (!premium || premium.code) throw new Error('no_futures');
    return analyze({ premium, fundingHist, intervalH: fi ? +fi.fundingIntervalHours : 8, oiHist, ls, top, taker, klines: kl || [] });
  }

  function spark(series, cls) {
    const xs = (series || []).filter(isFinite);
    if (xs.length < 2) return '';
    const mn = Math.min(...xs), mx = Math.max(...xs), w = 120, h = 26;
    const pts = xs.map((v, i) => (i / (xs.length - 1) * w).toFixed(1) + ',' + (h - (mx > mn ? (v - mn) / (mx - mn) : 0.5) * h).toFixed(1)).join(' ');
    return '<svg class="tk-spark ' + (cls || '') + '" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"><polyline points="' + pts + '"/></svg>';
  }

  /** HTML block; t = translate, K = TKCore (number formatting). */
  function html(a, t, K, symbol) {
    const p = (v, d) => (isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(d == null ? 2 : d) + '%' : '—');
    const cls = v => (isFinite(v) ? (v >= 0 ? 'up' : 'down') : '');
    const usd = v => (isFinite(v) ? '$' + K.fmtCompact(v) : '—');
    const f = a.funding;
    const next = isFinite(f.next) ? new Date(f.next).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '—';
    let h = '<section class="tk-dv"><h4>📊 ' + t('dv_title') + ' <small class="muted">' + symbol + ' · Binance USDⓈ-M</small></h4><div class="tk-dv-tiles">';
    h += '<div><span>' + t('dv_funding') + '</span><b class="mono ' + (f.r8 > 0 ? 'down' : f.r8 < 0 ? 'up' : '') + '">' + (isFinite(f.rate) ? (f.rate * 100).toFixed(4) + '%' : '—') + '</b><small>/' + f.intervalH + 'h · ' + t('dv_annual') + ' ' + p(f.annualPct, 1) + ' · ' + t('dv_next') + ' ' + next + '</small><small>' + t('dv_pctile') + ' ' + (isFinite(f.pctile) ? Math.round(f.pctile) + '%' : '—') + ' · ' + t('dv_' + f.label) + '</small></div>';
    h += '<div><span>' + t('dv_oi') + '</span><b class="mono">' + usd(a.oi.usd) + '</b><small>4h <i class="' + cls(a.oi.chg4h) + '">' + p(a.oi.chg4h) + '</i> · 24h <i class="' + cls(a.oi.chg24h) + '">' + p(a.oi.chg24h) + '</i></small>' + spark(a.oi.series) + '</div>';
    h += '<div><span>' + t('dv_price_oi') + '</span><b>' + t('dv_' + a.regime24h) + '</b><small>' + t('dv_price') + ' 24h <i class="' + cls(a.price.chg24h) + '">' + p(a.price.chg24h) + '</i> · 4h: ' + t('dv_' + a.regime4h) + '</small></div>';
    h += '<div><span>' + t('dv_crowd') + '</span><b class="mono">' + (isFinite(a.crowd.longShare) ? Math.round(a.crowd.longShare * 100) + '% / ' + Math.round((1 - a.crowd.longShare) * 100) + '%' : '—') + '</b><small>L/S ' + (isFinite(a.crowd.ratio) ? a.crowd.ratio.toFixed(2) : '—') + ' · ' + t('dv_top') + ' ' + (isFinite(a.crowd.topLongShare) ? Math.round(a.crowd.topLongShare * 100) + '%' : '—') + ' · ' + t('dv_' + a.crowd.label) + '</small>' + spark(a.crowd.series) + '</div>';
    h += '<div><span>' + t('dv_taker') + '</span><b class="mono ' + (a.taker.ratio4h >= 1 ? 'up' : 'down') + '">' + (isFinite(a.taker.ratio4h) ? a.taker.ratio4h.toFixed(2) : '—') + '</b><small>4h · 24h ' + (isFinite(a.taker.ratio24h) ? a.taker.ratio24h.toFixed(2) : '—') + ' · ' + t('dv_' + a.taker.label) + '</small></div>';
    h += '<div><span>' + t('dv_basis') + '</span><b class="mono ' + cls(a.basisPct) + '">' + p(a.basisPct, 3) + '</b><small>' + t('dv_basis_note') + '</small></div>';
    h += '</div>';
    if (a.flags.length) h += '<ul class="tk-dv-flags">' + a.flags.map(x => '<li class="' + x.tone + '">' + t(x.k) + '</li>').join('') + '</ul>';
    return h + '<p class="tk-hint">' + t('dv_note') + '</p></section>';
  }

  return { per8h, fundingLabel, oiRegime, crowdLabel, takerLabel, percentile, analyze, aiContext, load, html, spark };
});
