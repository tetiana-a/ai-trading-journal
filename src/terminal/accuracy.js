/**
 * TKAccuracy — forecast log with automatic scoring.
 * Every Claude analysis and the terminal's technical summary (1h for intraday, 1D for swing)
 * are saved with the price at that moment. When the horizon has passed (24 h / 7 days)
 * the outcome is checked on Binance candles: direction right or wrong, which came first —
 * target or invalidation — and, for Claude, the Brier score of its stated confidence.
 * A "naive baseline" (always betting on the side that happened more often) shows whether
 * the hit rate is better than chance.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKAccuracy = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const H = { intraday: 24 * 3600e3, swing: 7 * 24 * 3600e3 };
  const EVAL_TF = { intraday: '15m', swing: '1h' };
  const BAND_MULT = { intraday: 0.5, swing: 1 };
  const DEDUPE = { intraday: 4 * 3600e3, swing: 24 * 3600e3 };
  const KEY = 'tkt_fc_log', CAP = 400;

  const biasOfSummary = s => (s === 'strong_buy' || s === 'buy' ? 'bullish' : s === 'strong_sell' || s === 'sell' ? 'bearish' : 'neutral');
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /** Neutral band in % from the daily ATR (half an ATR for 24 h, one ATR for 7 days). */
  function bandFrom(fcData, horizon) {
    const d = fcData && fcData['1D'];
    const atr = d && !d.error && d.oscillators && d.oscillators[7] ? d.oscillators[7].value : NaN;
    const price = d && d.price;
    const atrPct = isFinite(atr) && price > 0 ? atr / price * 100 : NaN;
    return isFinite(atrPct) ? +(atrPct * BAND_MULT[horizon]).toFixed(3) : horizon === 'swing' ? 3 : 1;
  }

  function fromTech(fcData, symbol, horizon, now) {
    const d = fcData && fcData[horizon === 'swing' ? '1D' : '1h'];
    if (!d || d.error || !(d.price > 0)) return null;
    return { id: uid(), source: 'tech', symbol, horizon, tf: horizon === 'swing' ? '1D' : '1h', bias: biasOfSummary(d.summary), strength: d.summary, price: d.price, band: bandFrom(fcData, horizon), createdAt: now, due: now + H[horizon], status: 'pending' };
  }

  function fromAi(r, symbol, horizon, band, now) {
    const a = r && r.analysis;
    if (!a || !(r.price > 0)) return null;
    const rec = { id: uid(), source: 'ai', symbol, horizon, bias: a.bias, confidence: a.confidence, price: r.price, band, model: r.model, createdAt: now || Date.parse(r.createdAt) || Date.now(), status: 'pending' };
    rec.due = rec.createdAt + H[horizon];
    const sc = (a.scenarios || []).slice().sort((x, y) => y.probability - x.probability)[0];
    const okLevels = sc && isFinite(sc.target) && isFinite(sc.invalidation) && sc.target > 0 && sc.invalidation > 0 &&
      ((a.bias === 'bullish' && sc.target > r.price && sc.invalidation < r.price) || (a.bias === 'bearish' && sc.target < r.price && sc.invalidation > r.price));
    if (okLevels) { rec.target = sc.target; rec.invalidation = sc.invalidation; }
    return rec;
  }

  /** Score one record on candles covering [createdAt, due]. Returns the result or null if no data. */
  function evaluate(rec, bars) {
    const path = (bars || []).filter(b => b.time * 1000 >= rec.createdAt - 1 && b.time * 1000 < rec.due);
    if (!path.length) return null;
    const end = path[path.length - 1].close, p0 = rec.price;
    const movePct = (end / p0 - 1) * 100;
    const dir = rec.bias === 'bullish' ? 1 : rec.bias === 'bearish' ? -1 : 0;
    const correct = dir === 0 ? Math.abs(movePct) <= rec.band : dir * movePct > 0;
    let hi = -Infinity, lo = Infinity, first = null;
    for (const b of path) {
      hi = Math.max(hi, b.high); lo = Math.min(lo, b.low);
      if (first === null && rec.target && rec.invalidation) {
        const hitT = dir > 0 ? b.high >= rec.target : b.low <= rec.target;
        const hitS = dir > 0 ? b.low <= rec.invalidation : b.high >= rec.invalidation;
        if (hitT && hitS) first = 'both'; else if (hitT) first = 'target'; else if (hitS) first = 'stop';
      }
    }
    if (first === null && rec.target) first = 'none';
    const up = (hi / p0 - 1) * 100, down = (lo / p0 - 1) * 100;
    const res = {
      end, movePct, correct, first, edgePct: dir ? dir * movePct : null,
      mfePct: dir > 0 ? up : dir < 0 ? -down : null, maePct: dir > 0 ? down : dir < 0 ? -up : null
    };
    if (isFinite(rec.confidence) && dir !== 0) res.brier = Math.pow(rec.confidence / 100 - (correct ? 1 : 0), 2);
    return res;
  }

  function stats(records) {
    const done = (records || []).filter(r => r.status === 'done' && r.result);
    const groups = {};
    for (const r of done) {
      const k = r.source + '|' + r.horizon;
      const g = groups[k] || (groups[k] = { source: r.source, horizon: r.horizon, n: 0, hits: 0, dirN: 0, up: 0, edge: 0, brierN: 0, brier: 0, lvN: 0, tgt: 0 });
      g.n++; if (r.result.correct) g.hits++;
      if (r.result.edgePct !== null) { g.dirN++; g.edge += r.result.edgePct; if (r.result.movePct > 0) g.up++; }
      if (isFinite(r.result.brier)) { g.brierN++; g.brier += r.result.brier; }
      if (r.result.first && r.result.first !== 'none') { g.lvN++; if (r.result.first === 'target') g.tgt++; }
    }
    return Object.values(groups).map(g => ({
      source: g.source, horizon: g.horizon, n: g.n, hitRate: g.hits / g.n * 100,
      baseline: g.dirN ? Math.max(g.up, g.dirN - g.up) / g.dirN * 100 : NaN, avgEdge: g.dirN ? g.edge / g.dirN : NaN,
      brier: g.brierN ? g.brier / g.brierN : NaN, targetFirst: g.lvN ? g.tgt / g.lvN * 100 : NaN, levelsN: g.lvN
    })).sort((a, b) => a.source.localeCompare(b.source) || a.horizon.localeCompare(b.horizon));
  }

  /* ---------- storage + browser glue ---------- */
  const store = () => (typeof window !== 'undefined' && window.TKStore) || null;
  function list() { const S = store(); return S ? S.get(KEY, []) : []; }
  function save(arr) {
    const S = store(); if (!S) return;
    if (arr.length > CAP) {
      const pending = arr.filter(r => r.status === 'pending'), done = arr.filter(r => r.status !== 'pending');
      arr = pending.concat(done.sort((a, b) => b.createdAt - a.createdAt).slice(0, Math.max(0, CAP - pending.length)));
    }
    S.set(KEY, arr);
  }
  function add(rec) {
    if (!rec) return false;
    const arr = list();
    if (rec.source === 'tech' && arr.some(r => r.source === 'tech' && r.symbol === rec.symbol && r.horizon === rec.horizon && rec.createdAt - r.createdAt < DEDUPE[rec.horizon])) return false;
    arr.push(rec); save(arr); return true;
  }
  let busy = false;
  async function evaluatePending(max) {
    if (busy || typeof window === 'undefined') return 0;
    busy = true;
    let n = 0;
    try {
      const arr = list(), now = Date.now();
      const due = arr.filter(r => r.status === 'pending' && r.due + 5 * 60e3 < now).slice(0, max || 8);
      for (const r of due) {
        const s = window.TKCore.parseSymbol(r.symbol);
        try {
          const bars = await window.TKFeed.klines(s.market, s.symbol, EVAL_TF[r.horizon], { startTime: r.createdAt - 60e3, endTime: r.due, limit: 1000 });
          const res = evaluate(r, bars);
          if (res) { r.result = res; r.status = 'done'; r.checkedAt = now; n++; }
          else if (now - r.due > 3 * 24 * 3600e3) r.status = 'nodata';
        } catch (e) { /* retry next time */ }
      }
      if (due.length) save(arr);
    } finally { busy = false; }
    return n;
  }
  function clear() { save([]); }
  function csv(K) {
    const rows = list().slice().sort((a, b) => b.createdAt - a.createdAt).map(r => [new Date(r.createdAt).toISOString(), r.symbol, r.source, r.horizon, r.bias, r.confidence != null ? r.confidence : '', r.price, r.target || '', r.invalidation || '', r.band, r.status,
      r.result ? r.result.end : '', r.result ? r.result.movePct.toFixed(3) : '', r.result ? (r.result.correct ? 1 : 0) : '', r.result && r.result.first ? r.result.first : '', r.result && isFinite(r.result.brier) ? r.result.brier.toFixed(4) : '']);
    return K.toCSV(['created', 'symbol', 'source', 'horizon', 'bias', 'confidence', 'price', 'target', 'invalidation', 'neutral_band_pct', 'status', 'end_price', 'move_pct', 'correct', 'first_hit', 'brier'], rows);
  }

  function html(t, K, esc) {
    const arr = list(), st = stats(arr);
    const pending = arr.filter(r => r.status === 'pending').length;
    const pc = (v, d) => (isFinite(v) ? v.toFixed(d == null ? 0 : d) + '%' : '—');
    let h = '<section class="tk-acc"><h4>🎯 ' + t('acc_title') + ' <small class="muted">' + t('acc_pending') + ': ' + pending + ' · ' + t('acc_total') + ': ' + arr.length + '</small>' +
      '<button type="button" data-acc-check>⟳ ' + t('acc_check') + '</button><button type="button" data-acc-csv>CSV</button><button type="button" data-acc-clear>' + t('clear') + '</button></h4>';
    if (st.length) {
      h += '<table class="tk-table tk-acc-stats"><thead><tr><th>' + t('acc_source') + '</th><th>' + t('acc_horizon') + '</th><th>N</th><th>' + t('acc_hit') + '</th><th>' + t('acc_baseline') + '</th><th>' + t('acc_edge') + '</th><th>' + t('acc_target_first') + '</th><th>Brier</th></tr></thead><tbody>' +
        st.map(g => '<tr><td>' + t('acc_src_' + g.source) + '</td><td>' + t('acc_h_' + g.horizon) + '</td><td>' + g.n + (g.n < 30 ? ' <small class="muted">' + t('acc_few') + '</small>' : '') + '</td><td class="mono ' + (g.hitRate > g.baseline ? 'up' : 'down') + '">' + pc(g.hitRate) + '</td><td class="mono muted">' + pc(g.baseline) + '</td><td class="mono ' + (g.avgEdge >= 0 ? 'up' : 'down') + '">' + (isFinite(g.avgEdge) ? (g.avgEdge >= 0 ? '+' : '') + g.avgEdge.toFixed(2) + '%' : '—') + '</td><td class="mono">' + pc(g.targetFirst) + (g.levelsN ? ' <small class="muted">/' + g.levelsN + '</small>' : '') + '</td><td class="mono">' + (isFinite(g.brier) ? g.brier.toFixed(3) : '—') + '</td></tr>').join('') + '</tbody></table>';
    } else h += '<p class="tk-hint">' + t('acc_empty') + '</p>';
    const recent = arr.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 12);
    if (recent.length) {
      h += '<details><summary>' + t('acc_recent') + '</summary><table class="tk-table"><tbody>' + recent.map(r => {
        const res = r.result, icon = r.status === 'pending' ? '⏳' : r.status === 'nodata' ? '∅' : res.correct ? '✓' : '✗';
        return '<tr><td class="muted">' + new Date(r.createdAt).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) + '</td><td>' + esc(r.symbol) + '</td><td>' + t('acc_src_' + r.source) + ' · ' + t('acc_h_' + r.horizon) + '</td><td class="' + (r.bias === 'bullish' ? 'up' : r.bias === 'bearish' ? 'down' : 'muted') + '">' + t('ai_' + r.bias) + (r.confidence != null ? ' ' + r.confidence + '%' : '') + '</td><td class="mono">' + K.fmtPrice(r.price) + (res ? ' → ' + K.fmtPrice(res.end) + ' (' + (res.movePct >= 0 ? '+' : '') + res.movePct.toFixed(2) + '%)' : '') + '</td><td>' + (res && res.first ? t('acc_first_' + res.first) : '') + '</td><td class="' + (res ? (res.correct ? 'up' : 'down') : '') + '">' + icon + '</td></tr>';
      }).join('') + '</tbody></table></details>';
    }
    return h + '<p class="tk-hint">' + t('acc_note') + '</p></section>';
  }

  return { H, EVAL_TF, BAND_MULT, biasOfSummary, bandFrom, fromTech, fromAi, evaluate, stats, list, save, add, evaluatePending, clear, csv, html };
});
