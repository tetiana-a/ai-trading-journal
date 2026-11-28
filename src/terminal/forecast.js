/**
 * TK Pro Terminal — forecast.js
 * Technical summary in the style of Investing.com's "Technical Analysis" page:
 * 12 moving averages (simple + exponential 5…200), 12 oscillators and five pivot
 * families, rolled up into Strong Buy / Buy / Neutral / Sell / Strong Sell per timeframe.
 * Computed locally from exchange candles — it is a reading of indicators, not a price prediction.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./indicators'));
  else root.TKForecast = factory(root.TKInd);
})(typeof self !== 'undefined' ? self : this, function (I) {
  'use strict';

  const last = a => a[a.length - 1];
  const ok = Number.isFinite;
  /** action codes: 'buy' | 'sell' | 'neutral' | 'overbought' | 'oversold' | 'high_vol' | 'low_vol' */
  const band = (v, ob, os, mid) => (!ok(v) ? 'neutral' : v > ob ? 'overbought' : v < os ? 'oversold' : v > mid ? 'buy' : v < mid ? 'sell' : 'neutral');

  function ultimate(h, l, c) {
    const bp = c.map((x, i) => (i ? x - Math.min(l[i], c[i - 1]) : NaN));
    const tr = c.map((x, i) => (i ? Math.max(h[i], c[i - 1]) - Math.min(l[i], c[i - 1]) : NaN));
    const avg = n => { const b = I.sma(bp, n), t = I.sma(tr, n); return b.map((v, i) => (t[i] ? v / t[i] : NaN)); };
    const a7 = avg(7), a14 = avg(14), a28 = avg(28);
    return a7.map((v, i) => 100 * (4 * v + 2 * a14[i] + a28[i]) / 7);
  }

  function pivots(prev) {
    if (!prev) return null;
    const { high: H, low: L, close: C, open: O } = prev, R = H - L;
    const P = (H + L + C) / 3;
    const classic = { S3: L - 2 * (H - P), S2: P - R, S1: 2 * P - H, P, R1: 2 * P - L, R2: P + R, R3: H + 2 * (P - L) };
    const fibonacci = { S3: P - R, S2: P - 0.618 * R, S1: P - 0.382 * R, P, R1: P + 0.382 * R, R2: P + 0.618 * R, R3: P + R };
    const camarilla = { S3: C - R * 1.1 / 4, S2: C - R * 1.1 / 6, S1: C - R * 1.1 / 12, P, R1: C + R * 1.1 / 12, R2: C + R * 1.1 / 6, R3: C + R * 1.1 / 4 };
    const WP = (H + L + 2 * C) / 4;
    const woodie = { S3: L - 2 * (H - WP), S2: WP - R, S1: 2 * WP - H, P: WP, R1: 2 * WP - L, R2: WP + R, R3: H + 2 * (WP - L) };
    const X = C < O ? H + 2 * L + C : C > O ? 2 * H + L + C : H + L + 2 * C;
    const demark = { S1: X / 2 - H, P: X / 4, R1: X / 2 - L };
    return { classic, fibonacci, camarilla, woodie, demark };
  }

  /** Map a (buy − sell) balance to the five-step verdict. */
  function verdict(buy, sell) {
    const n = buy + sell;
    if (!n) return 'neutral';
    const s = (buy - sell) / n;
    if (s >= 0.6 && buy >= 4) return 'strong_buy';
    if (s > 0.15) return 'buy';
    if (s <= -0.6 && sell >= 4) return 'strong_sell';
    if (s < -0.15) return 'sell';
    return 'neutral';
  }

  /**
   * bars: closed + forming candles of one timeframe (oldest first, ≥ 30, ideally ≥ 220).
   * Returns moving averages, oscillators, pivots (from the previous candle) and summaries.
   */
  function technicalSummary(bars) {
    if (!bars || bars.length < 30) return null;
    const c = bars.map(b => b.close), h = bars.map(b => b.high), l = bars.map(b => b.low);
    const price = last(c);
    const mas = [];
    for (const n of [5, 10, 20, 50, 100, 200]) {
      const s = last(I.sma(c, n)), e = last(I.ema(c, n));
      mas.push({ name: 'MA' + n, simple: s, simpleAction: ok(s) ? (price > s ? 'buy' : price < s ? 'sell' : 'neutral') : 'neutral', exp: e, expAction: ok(e) ? (price > e ? 'buy' : price < e ? 'sell' : 'neutral') : 'neutral' });
    }
    const st = I.compute('stoch', bars, { k: 9, smooth: 6, d: 3 }).k;
    const srsi = I.compute('stochrsi', bars, { rsiLen: 14, stochLen: 14, k: 3, d: 3 }).k;
    const macd = I.macd(c, 12, 26, 9).macd;
    const adx = I.adx(h, l, c, 14);
    const wr = I.compute('willr', bars, { len: 14 }).v;
    const cci = I.cci(bars.map(b => (b.high + b.low + b.close) / 3), 14);
    const atr = I.atr(h, l, c, 14);
    const atrAvg = I.sma(atr, 14);
    const hh = I.highest(h, 14), ll = I.lowest(l, 14);
    const hl = c.map((x, i) => x - (hh[i] + ll[i]) / 2);
    const uo = ultimate(h, l, c);
    const roc = I.roc(c, 12);
    const e13 = I.ema(c, 13);
    const bbp = h.map((x, i) => (x - e13[i]) + (l[i] - e13[i]));
    const vADX = last(adx.adx), vP = last(adx.plus), vM = last(adx.minus);
    const oscs = [
      { name: 'RSI(14)', value: last(I.rsi(c, 14)) }, { name: 'STOCH(9,6)', value: last(st) }, { name: 'STOCHRSI(14)', value: last(srsi) },
      { name: 'MACD(12,26)', value: last(macd) }, { name: 'ADX(14)', value: vADX }, { name: 'Williams %R', value: last(wr) },
      { name: 'CCI(14)', value: last(cci) }, { name: 'ATR(14)', value: last(atr) }, { name: 'Highs/Lows(14)', value: last(hl) },
      { name: 'Ultimate Oscillator', value: last(uo) }, { name: 'ROC', value: last(roc) }, { name: 'Bull/Bear Power(13)', value: last(bbp) }
    ];
    const act = [
      band(oscs[0].value, 70, 30, 50), band(oscs[1].value, 80, 20, 50), band(oscs[2].value, 80, 20, 50),
      !ok(oscs[3].value) ? 'neutral' : oscs[3].value > 0 ? 'buy' : oscs[3].value < 0 ? 'sell' : 'neutral',
      !ok(vADX) || vADX < 25 ? 'neutral' : vP > vM ? 'buy' : 'sell',
      band(oscs[5].value, -20, -80, -50),
      (v => (!ok(v) ? 'neutral' : v > 200 ? 'overbought' : v < -200 ? 'oversold' : v > 100 ? 'buy' : v < -100 ? 'sell' : 'neutral'))(oscs[6].value),
      !ok(last(atr)) || !ok(last(atrAvg)) ? 'neutral' : last(atr) > last(atrAvg) ? 'high_vol' : 'low_vol',
      !ok(oscs[8].value) ? 'neutral' : oscs[8].value > 0 ? 'buy' : oscs[8].value < 0 ? 'sell' : 'neutral',
      band(oscs[9].value, 70, 30, 50),
      !ok(oscs[10].value) ? 'neutral' : oscs[10].value > 0 ? 'buy' : oscs[10].value < 0 ? 'sell' : 'neutral',
      !ok(oscs[11].value) ? 'neutral' : oscs[11].value > 0 ? 'buy' : oscs[11].value < 0 ? 'sell' : 'neutral'
    ];
    oscs.forEach((o, i) => { o.action = act[i]; });
    const count = list => ({ buy: list.filter(a => a === 'buy').length, sell: list.filter(a => a === 'sell').length, neutral: list.filter(a => a !== 'buy' && a !== 'sell').length });
    const maC = count(mas.flatMap(m => [m.simpleAction, m.expAction]));
    const osC = count(act);
    return {
      price, time: last(bars).time, mas, oscillators: oscs, pivots: pivots(bars[bars.length - 2]),
      maSummary: Object.assign({ verdict: verdict(maC.buy, maC.sell) }, maC),
      oscSummary: Object.assign({ verdict: verdict(osC.buy, osC.sell) }, osC),
      summary: verdict(maC.buy + osC.buy, maC.sell + osC.sell),
      counts: { buy: maC.buy + osC.buy, sell: maC.sell + osC.sell, neutral: maC.neutral + osC.neutral }
    };
  }

  return { technicalSummary, verdict, pivots, ultimate };
});
