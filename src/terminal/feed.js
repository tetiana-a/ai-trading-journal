/**
 * TK Pro Terminal — feed.js
 * Free market data from Binance public endpoints (no API key, read-only):
 * REST history with paging (up to 40K+ bars), 1-second klines, aggregated
 * trades (for tick charts and footprint), order book depth and a ticker hub
 * fed by the all-market mini-ticker stream. One multiplexed WebSocket per
 * market with automatic re-subscribe after reconnects.
 */
(function () {
  'use strict';
  const K = window.TKCore;

  const HOSTS = {
    spot: {
      rest: ['https://api.binance.com', 'https://data-api.binance.vision'],
      ws: ['wss://stream.binance.com:9443/stream', 'wss://data-stream.binance.vision/stream'],
      klines: '/api/v3/klines', aggTrades: '/api/v3/aggTrades', ticker24: '/api/v3/ticker/24hr', limit: 1000
    },
    futures: {
      rest: ['https://fapi.binance.com'],
      ws: ['wss://fstream.binance.com/stream'],
      klines: '/fapi/v1/klines', aggTrades: '/fapi/v1/aggTrades', ticker24: '/fapi/v1/ticker/24hr', limit: 1500
    }
  };
  const MAX_CONCURRENT = 6;
  let active = 0;
  const queue = [];
  const hostIndex = { spot: 0, futures: 0 };

  function slot() {
    return new Promise(res => {
      const go = () => { active++; res(() => { active--; const n = queue.shift(); if (n) n(); }); };
      if (active < MAX_CONCURRENT) go(); else queue.push(go);
    });
  }

  /** GET JSON from the market's REST hosts, falling back to the mirror on network errors. */
  async function rest(market, path, params) {
    const H = HOSTS[market];
    const qs = new URLSearchParams(params || {}).toString();
    const release = await slot();
    try {
      let lastErr;
      for (let a = 0; a < H.rest.length; a++) {
        const hi = (hostIndex[market] + a) % H.rest.length;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 12000);
        try {
          const r = await fetch(H.rest[hi] + path + (qs ? '?' + qs : ''), { signal: ctrl.signal, cache: 'no-store' });
          if (r.status === 400) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.msg || 'Bad request'), { fatal: true }); }
          if (r.status === 429 || r.status === 418) throw Object.assign(new Error('Binance rate limit — подождите минуту'), { fatal: true });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          hostIndex[market] = hi;
          return await r.json();
        } catch (e) {
          lastErr = e;
          if (e.fatal) throw e;
        } finally { clearTimeout(timer); }
      }
      throw lastErr || new Error('network');
    } finally { release(); }
  }

  const parseKline = k => ({ time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], trades: +k[8] || 0, buyVolume: +k[9] || 0 });
  const parseAgg = a => ({ t: a.T, p: +a.p, q: +a.q, m: !!a.m, id: a.a });

  async function klines(market, symbol, interval, opts) {
    opts = opts || {};
    const p = { symbol, interval, limit: opts.limit || HOSTS[market].limit };
    if (opts.endTime) p.endTime = opts.endTime;
    if (opts.startTime) p.startTime = opts.startTime;
    const rows = await rest(market, HOSTS[market].klines, p);
    return rows.map(parseKline);
  }

  /** Page backwards until `count` bars (or the listing date) are loaded. */
  async function history(market, symbol, interval, count, opts) {
    opts = opts || {};
    const lim = HOSTS[market].limit;
    let out = [], end = opts.endTime || null;
    while (out.length < count) {
      const page = await klines(market, symbol, interval, { endTime: end || undefined, limit: Math.min(lim, count - out.length) });
      if (!page.length) break;
      out = page.concat(out.filter(b => b.time > page[page.length - 1].time));
      if (opts.onProgress) opts.onProgress(out.length, count);
      if (page.length < Math.min(lim, count - (out.length - page.length))) break;
      end = page[0].time * 1000 - 1;
      if (opts.signal && opts.signal.aborted) break;
    }
    return out;
  }

  /** Newest `count` aggregated trades (ascending). */
  async function aggTrades(market, symbol, count, opts) {
    opts = opts || {};
    let out = await rest(market, HOSTS[market].aggTrades, { symbol, limit: 1000 });
    out = out.map(parseAgg);
    while (out.length && out.length < count) {
      const fromId = Math.max(0, out[0].id - 1000);
      if (fromId === 0 && out[0].id === 0) break;
      const page = (await rest(market, HOSTS[market].aggTrades, { symbol, fromId, limit: 1000 })).map(parseAgg).filter(t => t.id < out[0].id);
      if (!page.length) break;
      out = page.concat(out);
      if (opts.onProgress) opts.onProgress(out.length, count);
    }
    return out;
  }

  /** Trades between two timestamps (ms), capped. Used for footprint on chosen bars. */
  async function aggTradesRange(market, symbol, startTime, endTime, cap) {
    let out = [], from = startTime;
    while (out.length < (cap || 20000)) {
      const page = (await rest(market, HOSTS[market].aggTrades, { symbol, startTime: from, endTime: Math.min(endTime, from + 3600000 - 1), limit: 1000 })).map(parseAgg);
      out = out.concat(page.filter(t => !out.length || t.id > out[out.length - 1].id));
      if (page.length < 1000) { from = Math.min(endTime, from + 3600000); if (from >= endTime) break; continue; }
      from = page[page.length - 1].t + 1;
    }
    return out;
  }

  let tickerCache = { spot: null, futures: null }, tickerAt = { spot: 0, futures: 0 };
  async function tickers24(market) {
    if (tickerCache[market] && Date.now() - tickerAt[market] < 20000) return tickerCache[market];
    const rows = await rest(market, HOSTS[market].ticker24);
    tickerCache[market] = rows.filter(r => +r.count > 0 || market === 'futures').map(r => ({
      symbol: r.symbol, last: +r.lastPrice, open: +r.openPrice, high: +r.highPrice, low: +r.lowPrice,
      volume: +r.volume, quoteVolume: +r.quoteVolume, changePct: +r.priceChangePercent, trades: +r.count
    }));
    tickerAt[market] = Date.now();
    return tickerCache[market];
  }

  /* ---------- WebSocket multiplexer ---------- */

  class Stream {
    constructor(market) {
      this.market = market; this.subs = new Map(); this.ws = null; this.id = 1; this.retry = 0; this.hostI = 0;
      this.pendingSub = new Set(); this.pendingUnsub = new Set(); this.flushTimer = null; this.status = 'idle'; this.listeners = new Set();
    }
    setStatus(s) { this.status = s; this.listeners.forEach(f => f(s)); }
    subscribe(name, fn) {
      let set = this.subs.get(name);
      if (!set) { set = new Set(); this.subs.set(name, set); this.pendingUnsub.delete(name); this.pendingSub.add(name); this.schedule(); }
      set.add(fn);
      this.ensure();
      return () => {
        const s = this.subs.get(name);
        if (!s) return;
        s.delete(fn);
        if (!s.size) { this.subs.delete(name); this.pendingSub.delete(name); this.pendingUnsub.add(name); this.schedule(); }
      };
    }
    schedule() { if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 120); }
    flush() {
      this.flushTimer = null;
      if (!this.ws || this.ws.readyState !== 1) return;
      const send = (method, list) => { for (let i = 0; i < list.length; i += 200) this.ws.send(JSON.stringify({ method, params: list.slice(i, i + 200), id: this.id++ })); };
      if (this.pendingUnsub.size) send('UNSUBSCRIBE', [...this.pendingUnsub]);
      if (this.pendingSub.size) send('SUBSCRIBE', [...this.pendingSub]);
      this.pendingSub.clear(); this.pendingUnsub.clear();
      if (!this.subs.size) { clearTimeout(this.idleClose); this.idleClose = setTimeout(() => { if (!this.subs.size && this.ws) { this.ws.close(); } }, 30000); }
    }
    ensure() {
      if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
      const hosts = HOSTS[this.market].ws;
      const url = hosts[this.hostI % hosts.length];
      this.setStatus('connecting');
      let ws;
      try { ws = new WebSocket(url); } catch (e) { this.reconnect(); return; }
      this.ws = ws;
      ws.onopen = () => {
        this.retry = 0; this.setStatus('live');
        this.pendingSub = new Set(this.subs.keys()); this.pendingUnsub.clear(); this.flush();
      };
      ws.onmessage = ev => {
        let msg; try { msg = JSON.parse(ev.data); } catch (_) { return; }
        if (!msg || !msg.stream) return;
        const set = this.subs.get(msg.stream);
        if (set) set.forEach(fn => { try { fn(msg.data); } catch (e) { console.error('[feed]', e); } });
      };
      ws.onclose = () => { if (this.ws === ws) { this.ws = null; this.setStatus('offline'); if (this.subs.size) this.reconnect(); } };
      ws.onerror = () => { try { ws.close(); } catch (_) { /* noop */ } };
    }
    reconnect() {
      clearTimeout(this.rt);
      this.retry++;
      if (this.retry % 3 === 0) this.hostI++;
      this.rt = setTimeout(() => this.ensure(), Math.min(30000, 800 * Math.pow(1.7, this.retry)));
    }
  }
  const streams = { spot: new Stream('spot'), futures: new Stream('futures') };
  const sname = s => s.toLowerCase();

  function onKline(market, symbol, interval, fn) {
    return streams[market].subscribe(sname(symbol) + '@kline_' + interval, d => {
      const k = d.k;
      fn({ time: Math.floor(k.t / 1000), open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, trades: +k.n || 0, buyVolume: +k.V || 0 }, !!k.x);
    });
  }
  const onAggTrade = (market, symbol, fn) => streams[market].subscribe(sname(symbol) + '@aggTrade', d => fn({ t: d.T, p: +d.p, q: +d.q, m: !!d.m, id: d.a }));
  const onDepth = (market, symbol, fn) => streams[market].subscribe(sname(symbol) + '@depth20@100ms', d => fn({ bids: (d.bids || d.b || []).map(x => [+x[0], +x[1]]), asks: (d.asks || d.a || []).map(x => [+x[0], +x[1]]) }));

  /* ---------- ticker hub: latest price for every symbol, ~1 update / second ---------- */

  const hub = { spot: new Map(), futures: new Map() };
  const hubListeners = new Set();
  const hubStarted = { spot: false, futures: false };
  function startHub(market) {
    if (hubStarted[market]) return;
    hubStarted[market] = true;
    tickers24(market).then(rows => {
      for (const r of rows) if (!hub[market].has(r.symbol)) hub[market].set(r.symbol, { symbol: r.symbol, last: r.last, open: r.open, high: r.high, low: r.low, volume: r.volume, quoteVolume: r.quoteVolume, changePct: r.changePct, ts: Date.now() });
      hubListeners.forEach(f => f(market, null));
    }).catch(e => console.warn('[feed] tickers', e.message));
    streams[market].subscribe('!miniTicker@arr', arr => {
      const changed = [];
      for (const d of arr) {
        const last = +d.c, open = +d.o;
        const prev = hub[market].get(d.s);
        const row = { symbol: d.s, last, open, high: +d.h, low: +d.l, volume: +d.v, quoteVolume: +d.q, changePct: open ? (last / open - 1) * 100 : 0, ts: Date.now(), prev: prev ? prev.last : last };
        hub[market].set(d.s, row);
        changed.push(row);
      }
      hubListeners.forEach(f => f(market, changed));
    });
  }
  function price(key) {
    const s = K.parseSymbol(key);
    const r = hub[s.market].get(s.symbol);
    return r ? r.last : NaN;
  }

  /* ---------- DataSource: bars for one chart (time / tick / formula) ---------- */

  class DataSource {
    constructor(opts) {
      this.raw = String(opts.symbol || 'BTCUSDT');
      this.ivText = opts.interval || '15m';
      this.formula = K.isFormula(this.raw);
      if (this.formula) {
        this.ast = K.parseFormula(this.raw.replace(/\.P\b/gi, ''));
        this.market = /\.P\b/i.test(this.raw) ? 'futures' : (opts.market || 'spot');
        this.symbols = K.formulaSymbols(this.ast);
        this.key = this.raw.toUpperCase();
      } else {
        const s = K.parseSymbol(this.raw);
        this.market = s.market; this.symbol = s.symbol; this.key = s.key;
      }
      this.iv = K.parseInterval(this.ivText, this.market);
      if (this.formula && this.iv.kind === 'tick') throw new Error('formula-tick');
      this.bars = []; this.base = []; this.unsubs = []; this.canMore = true; this.loading = false; this.listeners = new Set();
    }
    get periodSec() { return this.iv.kind === 'time' ? this.iv.sec : 0; }
    async load(count, onProgress) {
      this.target = count;
      if (this.formula) return this.loadFormula(count, onProgress);
      if (this.iv.kind === 'tick') {
        const trades = await aggTrades(this.market, this.symbol, Math.min(60000, count * this.iv.n / 4 + 2000), { onProgress });
        this.builder = new K.TickBarBuilder(this.iv.n);
        for (const t of trades) this.builder.push(t);
        this.bars = this.builder.bars; this.canMore = false; this.lastTradeId = trades.length ? trades[trades.length - 1].id : -1;
        return this.bars;
      }
      const baseCount = Math.min(120000, Math.ceil(count * this.iv.factor));
      this.base = await history(this.market, this.symbol, this.iv.base, baseCount, { onProgress: (a, b) => onProgress && onProgress(Math.floor(a / this.iv.factor), Math.floor(b / this.iv.factor)) });
      this.bars = K.aggregateBars(this.base, this.iv);
      this.canMore = this.base.length >= baseCount;
      return this.bars;
    }
    async loadFormula(count, onProgress) {
      this.parts = {};
      for (const s of this.symbols) {
        const ds = new DataSource({ symbol: this.market === 'futures' ? s + '.P' : s, interval: this.ivText });
        this.parts[s] = ds;
      }
      await Promise.all(Object.values(this.parts).map(ds => ds.load(count, onProgress)));
      this.recomputeFormula();
      this.canMore = Object.values(this.parts).every(p => p.canMore);
      return this.bars;
    }
    recomputeFormula() {
      const m = {};
      for (const s of this.symbols) m[s] = this.parts[s].bars;
      this.bars = K.evalFormulaBars(this.ast, m);
    }
    /** Prepend older history; returns how many display bars were added. */
    async loadMore(count) {
      if (!this.canMore || this.loading || this.iv.kind === 'tick') return 0;
      this.loading = true;
      try {
        const before = this.bars.length;
        if (this.formula) {
          await Promise.all(Object.values(this.parts).map(p => p.loadMore(count)));
          this.recomputeFormula();
          this.canMore = Object.values(this.parts).some(p => p.canMore);
          return this.bars.length - before;
        }
        const first = this.base[0];
        if (!first) return 0;
        const need = Math.ceil(count * this.iv.factor);
        const older = await history(this.market, this.symbol, this.iv.base, need, { endTime: first.time * 1000 - 1 });
        if (older.length < need) this.canMore = false;
        if (!older.length) return 0;
        this.base = older.concat(this.base);
        this.bars = K.aggregateBars(this.base, this.iv);
        return this.bars.length - before;
      } finally { this.loading = false; }
    }
    /** Live updates: fn(kind) with kind 'update' | 'append'. */
    start(fn) {
      this.stop();
      if (this.formula) {
        let pending = false;
        for (const s of this.symbols) this.parts[s].start(() => {
          if (pending) return; pending = true;
          setTimeout(() => { pending = false; const n = this.bars.length; this.recomputeFormula(); fn(this.bars.length > n ? 'append' : 'update'); }, 300);
        });
        return;
      }
      if (this.iv.kind === 'tick') {
        this.unsubs.push(onAggTrade(this.market, this.symbol, t => {
          if (t.id <= this.lastTradeId) return;
          this.lastTradeId = t.id;
          const r = this.builder.push(t);
          fn(r.isNew ? 'append' : 'update');
        }));
        return;
      }
      this.unsubs.push(onKline(this.market, this.symbol, this.iv.base, bar => {
        const n = this.bars.length;
        K.applyBaseUpdate(this.base, this.bars, bar, this.iv);
        fn(this.bars.length > n ? 'append' : 'update');
      }));
    }
    stop() {
      this.unsubs.forEach(u => u()); this.unsubs = [];
      if (this.parts) Object.values(this.parts).forEach(p => p.stop());
    }
  }

  window.TKFeed = { HOSTS, rest, klines, history, aggTrades, aggTradesRange, tickers24, streams, onKline, onAggTrade, onDepth, hub, hubListeners, startHub, price, DataSource };
})();
