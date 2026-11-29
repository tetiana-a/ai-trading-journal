/**
 * TK Pro Terminal — chart.js
 * ChartPane: one TradingView Lightweight Charts (v5) chart with its data source,
 * chart type, indicators (in their own panes), comparison symbols, overlays
 * (volume profile, TPO, footprint, patterns, auto fib), drawing tools and
 * bar replay. The app (app.js) owns layout, toolbars and persistence.
 */
(function () {
  'use strict';
  const LW = window.LightweightCharts, K = window.TKCore, I = window.TKInd, A = window.TKAnalysis, F = window.TKFeed;

  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  function theme() {
    return {
      bg: css('--tk-chart-bg') || '#0d0c10', text: css('--tk-muted') || '#a9a3b0', grid: css('--tk-grid') || 'rgba(255,255,255,.045)',
      border: css('--tk-line') || 'rgba(255,255,255,.08)', up: css('--tk-up') || '#8cc49a', down: css('--tk-down') || '#d98a8a', accent: css('--tk-accent') || '#c9a96e'
    };
  }
  const alpha = (hex, a) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const pad = n => String(n).padStart(2, '0');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let uidSeq = 1;
  const newUid = () => 'i' + Date.now().toString(36) + (uidSeq++);

  /* ---------- volume candles: candle width follows volume ---------- */
  class VolumeCandleView {
    constructor() { this._r = { data: null, opts: null, draw: (t, p2c) => this.draw(t, p2c) }; }
    renderer() { return this._r; }
    update(data, opts) { this._r.data = data; this._r.opts = opts; }
    priceValueBuilder(d) { return [d.high, d.low, d.close]; }
    isWhitespace(d) { return d.close === undefined; }
    defaultOptions() { return { upColor: '#8cc49a', downColor: '#d98a8a', color: '#8cc49a' }; }
    draw(target, p2c) {
      const d = this._r.data, o = this._r.opts;
      if (!d || !d.visibleRange) return;
      target.useBitmapCoordinateSpace(scope => {
        const ctx = scope.context, hr = scope.horizontalPixelRatio, vr = scope.verticalPixelRatio;
        let maxV = 0;
        for (let i = d.visibleRange.from; i < d.visibleRange.to; i++) maxV = Math.max(maxV, d.bars[i].originalData.volume || 0);
        for (let i = d.visibleRange.from; i < d.visibleRange.to; i++) {
          const bar = d.bars[i], b = bar.originalData;
          if (b.close === undefined) continue;
          const up = b.close >= b.open;
          const w = Math.max(1, d.barSpacing * (0.12 + 0.83 * Math.sqrt((b.volume || 0) / (maxV || 1)))) * hr;
          const x = bar.x * hr, yo = p2c(b.open) * vr, yc = p2c(b.close) * vr, yh = p2c(b.high) * vr, yl = p2c(b.low) * vr;
          ctx.fillStyle = up ? o.upColor : o.downColor;
          ctx.fillRect(Math.round(x - hr / 2), Math.round(yh), Math.max(1, Math.round(hr)), Math.max(1, Math.round(yl - yh)));
          ctx.fillRect(Math.round(x - w / 2), Math.round(Math.min(yo, yc)), Math.round(w), Math.max(1, Math.round(Math.abs(yc - yo))));
        }
      });
    }
  }

  /* ---------- overlay primitive: drawings, profiles, patterns ---------- */
  class Overlay {
    constructor(pane) {
      this.pane = pane;
      const view = (z, fn) => ({ zOrder: () => z, renderer: () => ({ draw: t => t.useMediaCoordinateSpace(s => { try { fn(s.context, s.mediaSize); } catch (e) { console.error('[overlay]', e); } }) }) });
      this.views = [view('bottom', (c, s) => pane.drawBackground(c, s)), view('top', (c, s) => pane.drawForeground(c, s))];
    }
    attached(p) { this.requestUpdate = p.requestUpdate; }
    detached() { this.requestUpdate = null; }
    updateAllViews() { /* drawing reads live state */ }
    paneViews() { return this.views; }
    refresh() { if (this.requestUpdate) this.requestUpdate(); }
  }

  const TYPE_LIST = ['candles', 'hollow', 'bars', 'line', 'area', 'baseline', 'heikin', 'volcandles', 'renko', 'linebreak', 'kagi', 'pnf', 'range'];
  const SYNTHETIC = new Set(['renko', 'linebreak', 'kagi', 'pnf', 'range']);

  class ChartPane {
    constructor(host, app, state) {
      this.app = app;
      this.state = Object.assign({
        symbol: 'BTCUSDT', interval: '15m', type: 'candles', typeOpts: {}, bars: 3000, indicators: [], compare: [],
        overlays: { volume: true, vp: false, vpRows: 24, tpo: false, footprint: false, candles: false, patterns: false, autofib: false, levels: false, levelsN: 4, vwapSession: false },
        scale: 'normal', link: true
      }, JSON.parse(JSON.stringify(state || {})));
      this.state.overlays = Object.assign({ volume: true, vpRows: 24 }, this.state.overlays);
      this.root = document.createElement('div');
      this.root.className = 'tk-pane';
      this.root.innerHTML = '<div class="tk-pane-head"><button class="tk-pane-sym" type="button"></button><span class="tk-pane-iv"></span><span class="tk-pane-status"></span><span class="tk-pane-actions"><button type="button" data-act="shot" title="Скриншот графика (Alt+S)">📷</button><button type="button" data-act="maximize" title="Развернуть">⤢</button></span></div><div class="tk-chart"></div><div class="tk-legend"></div><div class="tk-capture" hidden></div><div class="tk-replay" hidden></div>';
      host.appendChild(this.root);
      this.el = this.root.querySelector('.tk-chart');
      this.legend = this.root.querySelector('.tk-legend');
      this.capture = this.root.querySelector('.tk-capture');
      this.statusEl = this.root.querySelector('.tk-pane-status');
      this.root.addEventListener('pointerdown', () => app.setActive(this), true);
      this.root.querySelector('.tk-pane-sym').addEventListener('click', () => app.openSymbolSearch(this));
      this.root.querySelector('[data-act="maximize"]').addEventListener('click', () => app.toggleMaximize(this));
      this.root.querySelector('[data-act="shot"]').addEventListener('click', e => { e.stopPropagation(); app.setActive && app.setActive(this); app.shotMenu(e.currentTarget, this); });
      this.th = theme();
      this.chart = LW.createChart(this.el, {
        autoSize: true,
        layout: { background: { type: 'solid', color: 'transparent' }, textColor: this.th.text, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, panes: { separatorColor: this.th.border, separatorHoverColor: alpha(this.th.accent, 0.25), enableResize: true } },
        grid: { vertLines: { color: this.th.grid }, horzLines: { color: this.th.grid } },
        rightPriceScale: { borderColor: this.th.border, scaleMargins: { top: 0.08, bottom: 0.12 } },
        timeScale: { borderColor: this.th.border, timeVisible: true, secondsVisible: false, rightOffset: 8, tickMarkFormatter: (t, type) => this.tickMark(t, type) },
        localization: { timeFormatter: t => this.fullTime(t) },
        crosshair: { mode: 0 }
      });
      this.indSeries = new Map(); this.compareSeries = new Map(); this.compareSources = new Map(); this.aux = new Map();
      this.markerSets = { candles: [], backtest: [], replay: [] };
      this.overlay = new Overlay(this);
      this.draft = null; this.selected = null;
      this.replay = { active: false, index: 0, playing: false, speed: 1, trades: [], pos: null, picking: false };
      this.chart.subscribeCrosshairMove(p => this.onCrosshair(p));
      this.chart.subscribeClick(p => this.onClick(p));
      this.chart.timeScale().subscribeVisibleLogicalRangeChange(r => this.onRange(r));
      this.bindCapture();
    }

    /* ----- time labels (local time; synthetic charts map back to real times) ----- */
    realTime(t) {
      if (this.display && this.display.realTimes) { const i = Math.round((t - K.SYNTH_BASE) / 60); const r = this.display.realTimes[Math.max(0, Math.min(this.display.realTimes.length - 1, i))]; return r == null ? t : r; }
      return t;
    }
    tickMark(t, type) {
      const d = new Date(this.realTime(t) * 1000);
      if (type === 0) return String(d.getFullYear());
      if (type === 1) return MONTHS[d.getMonth()];
      if (type === 2) return String(d.getDate());
      if (type === 4) return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
      return pad(d.getHours()) + ':' + pad(d.getMinutes());
    }
    fullTime(t) {
      const d = new Date(this.realTime(t) * 1000);
      const sec = this.ds && this.ds.iv && (this.ds.iv.unit === 's' || this.ds.iv.kind === 'tick');
      return pad(d.getDate()) + ' ' + MONTHS[d.getMonth()] + " '" + String(d.getFullYear()).slice(2) + '  ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + (sec ? ':' + pad(d.getSeconds()) : '');
    }

    get key() { return this.ds ? this.ds.key : this.state.symbol; }
    setStatus(text, cls) { this.statusEl.textContent = text || ''; this.statusEl.className = 'tk-pane-status' + (cls ? ' ' + cls : ''); }

    /* ----- loading ----- */
    async load() {
      const token = (this.loadToken = (this.loadToken || 0) + 1);
      this.stopLive();
      if (this.replay.active) this.exitReplay();
      let ds;
      try { ds = new F.DataSource({ symbol: this.state.symbol, interval: this.state.interval }); }
      catch (e) { this.setStatus(this.app.t('err_' + e.message.split(':')[0]) || e.message, 'err'); return; }
      this.ds = ds;
      this.root.querySelector('.tk-pane-sym').textContent = ds.key;
      this.root.querySelector('.tk-pane-iv').textContent = ds.iv.label + ' · ' + this.app.t('type_' + this.state.type);
      this.setStatus(this.app.t('loading') + '…', 'load');
      try {
        await ds.load(this.state.bars, (a, b) => { if (token === this.loadToken) this.setStatus(this.app.t('loading') + ' ' + a.toLocaleString() + ' / ' + b.toLocaleString(), 'load'); });
      } catch (e) {
        if (token !== this.loadToken) return;
        console.error('[chart] load', e);
        this.setStatus(this.app.t('load_error') + ': ' + e.message, 'err');
        return;
      }
      if (token !== this.loadToken) return;
      if (!ds.bars.length) { this.setStatus(this.app.t('no_data'), 'err'); return; }
      this.buildMain();
      this.render(true);
      this.rebuildIndicators();
      this.loadCompare();
      this.reloadAux();
      this.chart.timeScale().scrollToRealTime();
      this.setStatus(this.liveLabel(), 'live');
      ds.start(kind => this.onLive(kind));
      if (this.state.overlays.footprint) this.loadFootprint();
      this.app.onPaneLoaded(this);
    }
    liveLabel() { return this.ds.bars.length.toLocaleString() + ' ' + this.app.t('bars') + ' · live'; }
    stopLive() { if (this.ds) this.ds.stop(); for (const s of this.compareSources.values()) s.stop(); for (const a of this.aux.values()) a.ds && a.ds.stop(); if (this.fpUnsub) { this.fpUnsub(); this.fpUnsub = null; } }

    /* ----- main series ----- */
    buildMain() {
      if (this.main) {
        if (this.markers) { this.markers.detach(); this.markers = null; }
        this.main.detachPrimitive(this.overlay);
        this.chart.removeSeries(this.main); this.main = null;
      }
      if (this.volume) { this.chart.removeSeries(this.volume); this.volume = null; }
      const th = this.th, type = this.state.type;
      const common = { priceLineVisible: true, lastValueVisible: true, priceLineColor: alpha(th.accent, 0.7) };
      if (type === 'line' || type === 'kagi') this.main = this.chart.addSeries(LW.LineSeries, Object.assign({ color: th.accent, lineWidth: 2 }, common));
      else if (type === 'area') this.main = this.chart.addSeries(LW.AreaSeries, Object.assign({ lineColor: th.accent, topColor: alpha(th.accent, 0.32), bottomColor: alpha(th.accent, 0.02), lineWidth: 2 }, common));
      else if (type === 'baseline') this.main = this.chart.addSeries(LW.BaselineSeries, Object.assign({ topLineColor: th.up, bottomLineColor: th.down, topFillColor1: alpha(th.up, 0.28), topFillColor2: alpha(th.up, 0.02), bottomFillColor1: alpha(th.down, 0.02), bottomFillColor2: alpha(th.down, 0.28) }, common));
      else if (type === 'bars') this.main = this.chart.addSeries(LW.BarSeries, Object.assign({ upColor: th.up, downColor: th.down, thinBars: false }, common));
      else if (type === 'volcandles') this.main = this.chart.addCustomSeries(new VolumeCandleView(), Object.assign({ upColor: th.up, downColor: th.down }, common));
      else if (type === 'hollow') this.main = this.chart.addSeries(LW.CandlestickSeries, Object.assign({ upColor: 'rgba(0,0,0,0)', downColor: th.down, borderUpColor: th.up, borderDownColor: th.down, wickUpColor: th.up, wickDownColor: th.down }, common));
      else this.main = this.chart.addSeries(LW.CandlestickSeries, Object.assign({ upColor: th.up, downColor: th.down, borderUpColor: th.up, borderDownColor: th.down, wickUpColor: th.up, wickDownColor: th.down }, common));
      this.main.attachPrimitive(this.overlay);
      this.markers = LW.createSeriesMarkers(this.main, []);
      if (this.state.overlays.volume && type !== 'kagi') {
        this.volume = this.chart.addSeries(LW.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
        this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      }
      this.applyScale();
    }
    applyScale() {
      const mode = this.compareSeries.size ? 2 : ({ normal: 0, log: 1, percent: 2, indexed: 3 }[this.state.scale] || 0);
      this.chart.priceScale('right').applyOptions({ mode });
    }

    /** Source bars → bars actually shown (replay cut, chart-type transform). */
    computeDisplay() {
      let src = this.ds.bars;
      if (this.replay.active) src = src.slice(0, this.replay.index + 1);
      const type = this.state.type, o = this.state.typeOpts || {};
      let bars, realTimes = null, line = false;
      const box = () => (o.box > 0 ? +o.box : K.autoBox(src));
      if (type === 'heikin') bars = K.heikinAshi(src);
      else if (type === 'renko') bars = K.renko(src, box());
      else if (type === 'linebreak') bars = K.lineBreak(src, +o.lines || 3);
      else if (type === 'pnf') bars = K.pointFigure(src, box(), +o.reversal || 3);
      else if (type === 'range') bars = K.rangeBars(src, box());
      else if (type === 'kagi') { bars = K.kagi(src, +o.kagi || 1, o.kagiPct !== false, { yang: this.th.up, yin: this.th.down }); line = true; }
      else bars = src;
      if (SYNTHETIC.has(type)) { const s = K.toSynthetic(bars); bars = s.bars; realTimes = s.realTimes; }
      this.display = { bars, realTimes, line, synthetic: !!realTimes };
      return this.display;
    }
    mainData() {
      const d = this.display;
      if (d.line) return d.bars.map(b => ({ time: b.time, value: b.value, color: b.color }));
      const t = this.state.type;
      if (t === 'line' || t === 'area' || t === 'baseline') return d.bars.map(b => ({ time: b.time, value: b.close }));
      if (t === 'volcandles') return d.bars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
      return d.bars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }));
    }
    volumeData() {
      const th = this.th;
      return this.display.bars.map(b => ({ time: b.time, value: b.volume || 0, color: alpha(b.close >= b.open ? th.up : th.down, 0.38) }));
    }

    render(full) {
      this.computeDisplay();
      const last = this.display.bars[this.display.bars.length - 1];
      if (last) this.main.applyOptions({ priceFormat: K.priceFormatFor(last.close != null ? last.close : last.value) });
      if (this.state.type === 'baseline' && this.display.bars.length) {
        const arr = this.display.bars.slice(-200);
        this.main.applyOptions({ baseValue: { type: 'price', price: arr.reduce((s, b) => s + b.close, 0) / arr.length } });
      }
      this.main.setData(this.mainData());
      if (this.volume) this.volume.setData(this.display.line ? [] : this.volumeData());
      if (!full) return;
      this.analysisDirty = true;
      this.refreshAnalysis();
      this.updateLegend();
    }

    /** Live tick from the data source. */
    onLive(kind) {
      if (this.replay.active) return;
      const now = performance.now();
      this.pendingAppend = this.pendingAppend || kind === 'append';
      if (this.liveTimer) return;
      const wait = Math.max(0, 200 - (now - (this.lastLive || 0)));
      this.liveTimer = setTimeout(() => {
        this.liveTimer = null; this.lastLive = performance.now();
        const appended = this.pendingAppend; this.pendingAppend = false;
        this.applyLive(appended);
      }, SYNTHETIC.has(this.state.type) ? Math.max(wait, 800) : wait);
    }
    applyLive(appended) {
      if (!this.main || !this.ds) return;
      const prevLen = this.display ? this.display.bars.length : 0;
      this.computeDisplay();
      const bars = this.display.bars;
      if (SYNTHETIC.has(this.state.type) || this.state.type === 'heikin' || bars.length - prevLen > 1 || bars.length < prevLen) {
        const range = this.chart.timeScale().getVisibleLogicalRange();
        this.main.setData(this.mainData());
        if (this.volume) this.volume.setData(this.display.line ? [] : this.volumeData());
        if (range && bars.length !== prevLen && range.to >= prevLen - 2) this.chart.timeScale().scrollToRealTime();
      } else {
        const data = this.mainData(), vol = this.volume && !this.display.line ? this.volumeData() : null;
        if (appended && data.length >= 2) { this.main.update(data[data.length - 2]); if (vol) this.volume.update(vol[vol.length - 2]); }
        this.main.update(data[data.length - 1]);
        if (vol) this.volume.update(vol[vol.length - 1]);
      }
      this.updateIndicatorsLive(appended);
      if (appended) { this.analysisDirty = true; this.refreshAnalysis(); }
      this.overlay.refresh();
      if (!this.crosshairActive) this.updateLegend();
      this.setStatus(this.liveLabel(), 'live');
      this.app.onPaneTick(this);
    }

    /* ----- history paging when scrolled to the left edge ----- */
    onRange(r) {
      this.overlay.refresh();
      if (!r || !this.ds || this.replay.active) return;
      if (this.app.syncScroll && !this.app.syncingScroll && this.state.link) this.app.syncTimeRange(this);
      if (r.from < 15 && this.ds.canMore && !this.ds.loading && this.ds.bars.length < 120000) this.loadMore(r);
    }
    async loadMore(r) {
      this.setStatus(this.app.t('loading_more') + '…', 'load');
      try {
        const added = await this.ds.loadMore(Math.max(1000, Math.min(5000, this.state.bars)));
        if (added > 0) {
          this.render(true);
          this.refreshIndicators();
          this.chart.timeScale().setVisibleLogicalRange({ from: r.from + added, to: r.to + added });
        }
        this.setStatus(this.liveLabel(), 'live');
      } catch (e) { this.setStatus(this.app.t('load_error') + ': ' + e.message, 'err'); }
    }

    /* ----- indicators ----- */
    addIndicator(id, params) {
      if (this.state.indicators.length >= 50) { this.app.toast(this.app.t('max_ind')); return null; }
      const def = I.byId[id];
      if (!def) return null;
      const ind = { uid: newUid(), id, params: Object.assign(I.defaults(def), params || {}), hidden: false, tf: '' };
      this.state.indicators.push(ind);
      this.rebuildIndicators();
      this.app.persist();
      return ind;
    }
    removeIndicator(uid) {
      this.state.indicators = this.state.indicators.filter(i => i.uid !== uid);
      for (const i of this.state.indicators) for (const k of Object.keys(i.params)) if (String(i.params[k]).startsWith('ind:' + uid + ':')) i.params[k] = 'close';
      this.rebuildIndicators(); this.app.persist();
    }
    updateIndicator(uid, patch) {
      const ind = this.state.indicators.find(i => i.uid === uid);
      if (!ind) return;
      Object.assign(ind, patch);
      this.rebuildIndicators(); this.reloadAux(); this.app.persist();
    }
    /** Sources other indicators can use: "ind:<uid>:<output>". */
    indicatorSources(exceptUid) {
      const out = [];
      for (const ind of this.state.indicators) {
        if (ind.uid === exceptUid) continue;
        const def = I.byId[ind.id];
        const keys = def.script ? (this.lastOutputs && this.lastOutputs[ind.uid] ? (this.lastOutputs[ind.uid].__titles || []).map((t, k) => ['p' + k, t]) : [['p0', 'plot']]) : def.outputs.map(o => [o.k, o.k]);
        for (const [k, label] of keys) out.push({ value: 'ind:' + ind.uid + ':' + k, label: def.name + ' → ' + label });
      }
      return out;
    }
    orderIndicators() {
      const list = this.state.indicators, done = new Set(), out = [];
      const deps = ind => Object.values(ind.params).filter(v => typeof v === 'string' && v.startsWith('ind:')).map(v => v.split(':')[1]);
      const visit = (ind, stack) => {
        if (done.has(ind.uid) || stack.has(ind.uid)) return;
        stack.add(ind.uid);
        for (const d of deps(ind)) { const dep = list.find(i => i.uid === d); if (dep) visit(dep, stack); }
        stack.delete(ind.uid); done.add(ind.uid); out.push(ind);
      };
      list.forEach(i => visit(i, new Set()));
      return out;
    }
    /** Run every indicator on the displayed bars; returns uid → outputs. */
    computeIndicators() {
      const bars = this.display.bars, extra = {}, results = {};
      if (this.display.line) return results;
      for (const ind of this.orderIndicators()) {
        try {
          let out;
          const aux = ind.tf && !this.display.synthetic ? this.aux.get(ind.tf) : null;
          if (aux && aux.ds && aux.ds.bars.length) {
            const htf = aux.ds.bars;
            const raw = I.compute(ind.id, htf, ind.params, {});
            const times = bars.map(b => b.time), htimes = htf.map(b => b.time);
            out = {};
            for (const k of Object.keys(raw)) out[k] = k.startsWith('__') ? raw[k] : K.mapHTF(htimes, raw[k], times);
          } else out = I.compute(ind.id, bars, ind.params, extra);
          results[ind.uid] = out;
          for (const k of Object.keys(out)) if (!k.startsWith('__')) extra['ind:' + ind.uid + ':' + k] = out[k];
          ind.error = null;
        } catch (e) { ind.error = e.message; results[ind.uid] = null; }
      }
      this.lastOutputs = results;
      return results;
    }
    rebuildIndicators() {
      if (!this.main || !this.display) return;
      for (const arr of this.indSeries.values()) for (const s of arr) this.chart.removeSeries(s.series);
      this.indSeries.clear();
      for (let i = this.chart.panes().length - 1; i > 0; i--) { try { this.chart.removePane(i); } catch (_) { /* pane already gone */ } }
      const res = this.computeIndicators();
      let paneIdx = 0;
      const paneOf = {};
      for (const ind of this.state.indicators) {
        const def = I.byId[ind.id], out = res[ind.uid];
        const overlay = def.script ? ind.params.overlay === 'price' : !!def.overlay;
        // an overlay study fed by an oscillator (e.g. SMA of RSI) is drawn inside that oscillator's pane
        const srcUid = Object.values(ind.params).map(v => (typeof v === 'string' && v.startsWith('ind:') ? v.split(':')[1] : null)).find(Boolean);
        const pane = overlay ? (srcUid && paneOf[srcUid] ? paneOf[srcUid] : 0) : ++paneIdx;
        paneOf[ind.uid] = pane;
        const outputs = def.script ? (out ? (out.__titles || []).map((t, k) => ({ k: 'p' + k, c: (out.__colors || [])[k] || Object.values(I.COLORS)[k % 9], title: t })) : []) : def.outputs;
        const list = [];
        outputs.forEach(o => {
          const color = (ind.colors && ind.colors[o.k]) || o.c;
          let s;
          const base = { priceLineVisible: false, lastValueVisible: !overlay || o.k === outputs[0].k, title: '', visible: !ind.hidden, crosshairMarkerVisible: false };
          if (o.style === 'hist') s = this.chart.addSeries(LW.HistogramSeries, Object.assign(base, { color }), pane);
          else if (o.style === 'dots') s = this.chart.addSeries(LW.LineSeries, Object.assign(base, { color, lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.6 }), pane);
          else s = this.chart.addSeries(LW.LineSeries, Object.assign(base, { color, lineWidth: o.w || 1.5 }), pane);
          list.push({ series: s, key: o.k, style: o.style, color, title: o.title });
        });
        if (list.length && def.levels && !ind.hidden) for (const lv of def.levels) list[0].series.createPriceLine({ price: lv, color: alpha(this.th.text, 0.35), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
        this.indSeries.set(ind.uid, list);
      }
      const panes = this.chart.panes();
      panes.forEach((p, i) => p.setStretchFactor(i === 0 ? Math.max(3, paneIdx * 1.15) : 1));
      this.setIndicatorData(res);
      this.updateLegend();
    }
    seriesPoints(ind, s, values, bars) {
      const th = this.th, out = new Array(bars.length);
      for (let i = 0; i < bars.length; i++) {
        const v = values ? values[i] : NaN;
        if (!Number.isFinite(v)) { out[i] = { time: bars[i].time }; continue; }
        if (s.style === 'hist') {
          let c;
          if (ind.id === 'vol') c = alpha(bars[i].close >= bars[i].open ? th.up : th.down, 0.55);
          else { const prev = i ? values[i - 1] : v; c = v >= 0 ? (v >= prev ? th.up : alpha(th.up, 0.5)) : (v <= prev ? th.down : alpha(th.down, 0.5)); }
          out[i] = { time: bars[i].time, value: v, color: c };
        } else out[i] = { time: bars[i].time, value: v };
      }
      return out;
    }
    setIndicatorData(res) {
      const bars = this.display.bars;
      for (const ind of this.state.indicators) {
        const list = this.indSeries.get(ind.uid) || [], out = res[ind.uid];
        for (const s of list) s.series.setData(this.seriesPoints(ind, s, out ? out[s.key] : null, bars));
      }
    }
    refreshIndicators() { if (this.display) this.setIndicatorData(this.computeIndicators()); }
    updateIndicatorsLive(appended) {
      if (!this.state.indicators.length) return;
      const res = this.computeIndicators(), bars = this.display.bars;
      if (SYNTHETIC.has(this.state.type) || this.state.type === 'heikin') { this.setIndicatorData(res); return; }
      const n = bars.length;
      for (const ind of this.state.indicators) {
        const list = this.indSeries.get(ind.uid) || [], out = res[ind.uid];
        for (const s of list) {
          const vals = out ? out[s.key] : null;
          const from = appended ? Math.max(0, n - 2) : n - 1;
          const pts = this.seriesPoints(ind, s, vals ? vals.slice(from) : null, bars.slice(from));
          for (const p of pts) { try { s.series.update(p); } catch (_) { s.series.setData(this.seriesPoints(ind, s, vals, bars)); break; } }
        }
      }
    }
    /** Higher-timeframe sources for indicators with a timeframe set. */
    async reloadAux() {
      const need = new Set(this.state.indicators.map(i => i.tf).filter(Boolean));
      for (const [tf, a] of this.aux) if (!need.has(tf) || a.symbol !== this.state.symbol) { a.ds && a.ds.stop(); this.aux.delete(tf); }
      for (const tf of need) {
        if (this.aux.has(tf) || !this.ds || this.ds.formula) continue;
        const entry = { symbol: this.state.symbol, ds: null };
        this.aux.set(tf, entry);
        try {
          const ds = new F.DataSource({ symbol: this.state.symbol, interval: tf });
          const span = this.ds.bars.length ? this.ds.bars[this.ds.bars.length - 1].time - this.ds.bars[0].time : 0;
          await ds.load(Math.min(5000, Math.max(300, Math.ceil(span / (ds.iv.sec || 60)) + 250)));
          entry.ds = ds;
          ds.start(() => { if (!this.replay.active) { clearTimeout(this.auxT); this.auxT = setTimeout(() => this.refreshIndicators(), 400); } });
          this.refreshIndicators();
        } catch (e) { this.app.toast('MTF ' + tf + ': ' + e.message); this.aux.delete(tf); }
      }
    }

    /* ----- compare symbols ----- */
    async loadCompare() {
      for (const [k, s] of this.compareSeries) { this.chart.removeSeries(s); this.compareSeries.delete(k); }
      for (const s of this.compareSources.values()) s.stop();
      this.compareSources.clear();
      const colors = [this.th.accent, '#7fa7e8', '#e89ab7', '#6fc7c0', '#d9c36f'];
      let n = 0;
      for (const sym of this.state.compare || []) {
        try {
          const ds = new F.DataSource({ symbol: sym, interval: this.state.interval });
          await ds.load(Math.min(this.ds.bars.length + 50, 20000));
          const series = this.chart.addSeries(LW.LineSeries, { color: colors[(n++) % colors.length], lineWidth: 1.5, priceLineVisible: false, title: ds.key });
          const push = () => series.setData(ds.bars.map(b => ({ time: b.time, value: b.close })));
          push();
          ds.start(() => { const b = ds.bars[ds.bars.length - 1]; try { series.update({ time: b.time, value: b.close }); } catch (_) { push(); } });
          this.compareSeries.set(sym, series); this.compareSources.set(sym, ds);
        } catch (e) { this.app.toast(this.app.t('compare') + ' ' + sym + ': ' + e.message); }
      }
      this.applyScale();
      this.updateLegend();
    }

    /* ----- analysis overlays ----- */
    refreshAnalysis() {
      if (!this.display || this.display.line) { this.markerSets.candles = []; this.patterns = null; this.fib = null; this.levels = null; this.applyMarkers(); return; }
      const bars = this.display.bars, ov = this.state.overlays;
      this.markerSets.candles = ov.candles ? A.candlePatterns(bars, { limit: 150 }).map(p => ({ time: bars[p.i].time, position: p.dir === 'bear' ? 'aboveBar' : 'belowBar', color: p.dir === 'bull' ? this.th.up : p.dir === 'bear' ? this.th.down : this.th.text, shape: p.dir === 'bull' ? 'arrowUp' : p.dir === 'bear' ? 'arrowDown' : 'circle', text: p.code, size: 0.6 })) : [];
      this.patterns = ov.patterns ? A.chartPatterns(bars, { dev: +ov.patternDev || this.autoDev(bars) }) : null;
      this.fib = ov.autofib ? A.autoFib(bars.slice(-600), +ov.fibDev || this.autoDev(bars) * 1.4) : null;
      this.levels = ov.levels ? A.autoLevels(bars, { perSide: +ov.levelsN || 4, sessions: !this.display.synthetic }) : null;
      if (this.fib) { const off = Math.max(0, bars.length - 600); this.fib.from = Object.assign({}, this.fib.from, { i: this.fib.from.i + off }); this.fib.to = Object.assign({}, this.fib.to, { i: this.fib.to.i + off }); }
      this.tpoData = null;
      if (ov.tpo && this.ds.iv.kind === 'time' && this.ds.iv.sec <= 1800 && !this.display.synthetic) {
        const src = this.replay.active ? this.ds.bars.slice(0, this.replay.index + 1) : this.ds.bars;
        const b30 = this.ds.iv.sec === 1800 ? src : K.aggregateBars(src, { kind: 'time', unit: 'm', n: 30, sec: 1800, factor: 1800 / this.ds.iv.sec });
        this.tpoData = A.tpo(b30.slice(-48 * 15));
      }
      this.applyMarkers();
      this.overlay.refresh();
    }
    autoDev(bars) {
      const n = Math.min(bars.length, 300); if (!n) return 2;
      let s = 0; for (let i = bars.length - n; i < bars.length; i++) s += (bars[i].high - bars[i].low) / bars[i].close;
      return Math.max(0.3, Math.min(12, (s / n) * 100 * 4));
    }
    applyMarkers() {
      if (!this.markers) return;
      const all = [...this.markerSets.candles, ...this.markerSets.backtest, ...this.markerSets.replay].sort((a, b) => a.time - b.time);
      this.markers.setMarkers(all);
    }
    setOverlay(key, val) {
      this.state.overlays[key] = val;
      if (key === 'volume') { this.buildMain(); this.render(true); this.rebuildIndicators(); }
      else if (key === 'footprint') { if (val) this.loadFootprint(); else { this.fp = null; if (this.fpUnsub) { this.fpUnsub(); this.fpUnsub = null; } } }
      this.refreshAnalysis();
      this.app.persist();
    }
    async loadFootprint() {
      if (!this.ds || this.ds.formula || this.ds.iv.kind !== 'time' || this.ds.iv.sec > 3600) { this.app.toast(this.app.t('fp_limits')); return; }
      const bars = this.ds.bars, period = this.ds.iv.sec;
      const take = Math.max(10, Math.min(60, Math.round(36000 / period)));
      const startBar = bars[Math.max(0, bars.length - take)];
      this.setStatus(this.app.t('fp_loading') + '…', 'load');
      try {
        const trades = await F.aggTradesRange(this.ds.market, this.ds.symbol, startBar.time * 1000, Date.now(), 40000);
        const avgRange = bars.slice(-take).reduce((s, b) => s + (b.high - b.low), 0) / take;
        const raw = avgRange / 10, p = Math.pow(10, Math.floor(Math.log10(raw || 1))), f = raw / p;
        this.fpRow = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
        this.fpTrades = trades;
        this.fp = A.footprint(trades, bars.map(b => b.time), period, this.fpRow);
        if (this.fpUnsub) this.fpUnsub();
        this.fpUnsub = F.onAggTrade(this.ds.market, this.ds.symbol, t => {
          this.fpTrades.push(t);
          if (this.fpTrades.length > 80000) this.fpTrades.splice(0, 20000);
          clearTimeout(this.fpT); this.fpT = setTimeout(() => { this.fp = A.footprint(this.fpTrades, this.ds.bars.map(b => b.time), period, this.fpRow); this.overlay.refresh(); }, 500);
        });
        this.setStatus(this.liveLabel(), 'live');
        this.overlay.refresh();
      } catch (e) { this.setStatus(this.app.t('load_error') + ': ' + e.message, 'err'); }
    }

    /* ----- coordinates ----- */
    times() { return this.display ? this.display.bars.map(b => b.time) : []; }
    /** Fractional bar index for a real timestamp (extrapolated beyond the data). */
    indexOfTime(t) {
      const d = this.display; if (!d || !d.bars.length) return 0;
      const arr = d.realTimes || d.bars.map(b => b.time);
      const n = arr.length, per = this.ds && this.ds.periodSec ? this.ds.periodSec : Math.max(1, (arr[n - 1] - arr[0]) / Math.max(1, n - 1));
      if (t <= arr[0]) return (t - arr[0]) / per;
      if (t >= arr[n - 1]) return n - 1 + (t - arr[n - 1]) / per;
      const i = K.indexAtOrBefore(arr, t, false);
      return i + (t - arr[i]) / ((arr[i + 1] - arr[i]) || 1);
    }
    timeOfIndex(idx) {
      const d = this.display; if (!d || !d.bars.length) return 0;
      const arr = d.realTimes || d.bars.map(b => b.time);
      const n = arr.length, per = this.ds && this.ds.periodSec ? this.ds.periodSec : Math.max(1, (arr[n - 1] - arr[0]) / Math.max(1, n - 1));
      if (idx <= 0) return arr[0] + idx * per;
      if (idx >= n - 1) return arr[n - 1] + (idx - (n - 1)) * per;
      const i = Math.floor(idx);
      return arr[i] + (idx - i) * (arr[i + 1] - arr[i]);
    }
    x(t) { const v = this.chart.timeScale().logicalToCoordinate(this.indexOfTime(t)); return v == null ? null : v; }
    xi(i) { const v = this.chart.timeScale().logicalToCoordinate(i); return v == null ? null : v; }
    y(p) { const v = this.main.priceToCoordinate(p); return v == null ? null : v; }
    pointFromXY(x, y) {
      const lg = this.chart.timeScale().coordinateToLogical(x);
      let price = this.main.coordinateToPrice(y);
      if (lg == null || price == null) return null;
      if (this.app.magnet && this.display && !this.display.line) {
        const b = this.display.bars[Math.round(lg)];
        if (b) { const c = [b.open, b.high, b.low, b.close]; price = c.reduce((a, v) => (Math.abs(v - price) < Math.abs(a - price) ? v : a), c[0]); }
      }
      return { time: this.timeOfIndex(lg), price };
    }

    /* ----- drawing tools ----- */
    drawings() { return this.app.getDrawings(this.key); }
    bindCapture() {
      const cap = this.capture;
      const xy = e => { const r = this.el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      cap.addEventListener('pointerdown', e => {
        e.preventDefault();
        const tool = this.app.tool, p = this.pointFromXY(xy(e).x, xy(e).y);
        if (!p || tool === 'cursor') return;
        if (this.replay.picking) return;
        if (['hline', 'vline', 'text', 'hray'].includes(tool)) {
          const d = { id: newUid(), tool, a: p, color: this.app.drawColor };
          if (tool === 'text') { const txt = prompt(this.app.t('text_prompt'), ''); if (!txt) return; d.text = txt.slice(0, 200); }
          this.addDrawing(d); return;
        }
        if (!this.draft) { this.draft = { id: newUid(), tool, a: p, b: p, color: this.app.drawColor, rr: this.app.rr || 2 }; cap.setPointerCapture(e.pointerId); }
        else { this.draft.b = p; const d = this.draft; this.draft = null; this.addDrawing(d); }
        this.overlay.refresh();
      });
      cap.addEventListener('pointermove', e => {
        if (!this.draft) return;
        const p = this.pointFromXY(xy(e).x, xy(e).y);
        if (p) { this.draft.b = p; this.overlay.refresh(); }
      });
      cap.addEventListener('pointerup', e => {
        if (!this.draft) return;
        const a = this.x(this.draft.a.time), b = this.x(this.draft.b.time), ya = this.y(this.draft.a.price), yb = this.y(this.draft.b.price);
        if (a != null && b != null && Math.hypot(a - b, ya - yb) > 12) { const d = this.draft; this.draft = null; this.addDrawing(d); }
      });
      cap.addEventListener('wheel', e => { e.preventDefault(); }, { passive: false });
    }
    setToolMode(tool) { this.capture.hidden = tool === 'cursor' && !this.replay.picking; this.capture.style.cursor = this.replay.picking ? 'col-resize' : 'crosshair'; if (tool === 'cursor') { this.draft = null; this.overlay.refresh(); } }
    addDrawing(d) {
      const list = this.drawings();
      list.push(d);
      this.app.saveDrawings(this.key, list);
      this.app.drawingDone();
      this.overlay.refresh();
    }
    deleteSelected() {
      if (!this.selected) return false;
      this.app.saveDrawings(this.key, this.drawings().filter(d => d.id !== this.selected));
      this.selected = null; this.overlay.refresh();
      return true;
    }
    clearDrawings() { this.app.saveDrawings(this.key, []); this.selected = null; this.overlay.refresh(); }
    hitTest(px, py) {
      const near = (x1, y1, x2, y2, ray) => {
        if ([x1, y1, x2, y2].some(v => v == null)) return Infinity;
        const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy || 1;
        let t = ((px - x1) * dx + (py - y1) * dy) / L;
        t = ray ? Math.max(0, t) : Math.max(0, Math.min(1, t));
        return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
      };
      let best = null, bd = 8;
      for (const d of this.drawings()) {
        const xa = this.x(d.a.time), ya = this.y(d.a.price), xb = d.b ? this.x(d.b.time) : null, yb = d.b ? this.y(d.b.price) : null;
        let dist = Infinity;
        if (d.tool === 'hline') dist = Math.abs(py - ya);
        else if (d.tool === 'hray') dist = px >= xa - 4 ? Math.abs(py - ya) : Infinity;
        else if (d.tool === 'vline') dist = Math.abs(px - xa);
        else if (d.tool === 'text') dist = Math.hypot(px - xa, py - ya) - 10;
        else if (['rect', 'fib', 'long', 'short'].includes(d.tool)) {
          const ys = [ya, yb]; if (d.tool === 'long' || d.tool === 'short') ys.push(this.y(this.posTarget(d)));
          const xmax = d.tool === 'long' || d.tool === 'short' ? Math.max(xa, xb, xa + 30) : Math.max(xa, xb);
          const inside = ys.every(v => v != null) && px >= Math.min(xa, xb) && px <= xmax && py >= Math.min(...ys) && py <= Math.max(...ys);
          dist = inside ? 4 : Infinity;
        }
        else dist = near(xa, ya, xb, yb, d.tool === 'ray');
        if (dist < bd) { bd = dist; best = d.id; }
      }
      return best;
    }
    /** Target of a long/short position tool: entry ± (entry − stop) × R:R. */
    posTarget(d) { return d.a.price + (d.a.price - d.b.price) * (d.rr || 2); }

    drawBackground(ctx, size) {
      if (!this.display || !this.main) return;
      const ov = this.state.overlays;
      if (ov.vp) this.drawVolumeProfile(ctx, size);
      if (this.tpoData) this.drawTPO(ctx, size);
      if (this.levels) this.drawLevelZones(ctx, size);
    }
    drawForeground(ctx, size) {
      if (!this.display || !this.main) return;
      if (this.fp && this.state.overlays.footprint) this.drawFootprint(ctx, size);
      if (this.patterns) this.drawPatterns(ctx);
      if (this.fib) this.drawFib(ctx, size);
      if (this.levels) this.drawLevelLabels(ctx, size);
      for (const d of this.drawings()) this.drawShape(ctx, size, d, d.id === this.selected);
      if (this.draft) this.drawShape(ctx, size, this.draft, true);
      if (this.btEquity && this.btTrades) this.drawTrades(ctx);
    }
    drawVolumeProfile(ctx, size) {
      const r = this.chart.timeScale().getVisibleLogicalRange();
      if (!r) return;
      const bars = this.display.bars, from = Math.max(0, Math.floor(r.from)), to = Math.min(bars.length - 1, Math.ceil(r.to));
      const key = from + ':' + to + ':' + bars.length + ':' + (bars[to] && bars[to].close);
      if (key !== this.vpKey) { this.vpKey = key; this.vp = A.volumeProfile(bars, from, to, +this.state.overlays.vpRows || 24); }
      const vp = this.vp;
      if (!vp) return;
      const W = size.width * 0.24, right = size.width - 2;
      vp.rows.forEach((row, k) => {
        const y1 = this.y(row.hi), y2 = this.y(row.lo);
        if (y1 == null || y2 == null) return;
        const h = Math.max(1, y2 - y1 - 1), wu = W * row.up / vp.max, wd = W * row.dn / vp.max;
        const inVA = row.lo >= vp.val - 1e-12 && row.hi <= vp.vah + 1e-12;
        ctx.fillStyle = alpha(this.th.up, inVA ? 0.42 : 0.18); ctx.fillRect(right - wu - wd, y1, wu, h);
        ctx.fillStyle = alpha(this.th.down, inVA ? 0.42 : 0.18); ctx.fillRect(right - wd, y1, wd, h);
        if (k === vp.poc) { ctx.fillStyle = alpha(this.th.accent, 0.95); ctx.fillRect(0, (y1 + y2) / 2, size.width, 1); }
      });
      ctx.setLineDash([4, 4]); ctx.strokeStyle = alpha(this.th.accent, 0.5);
      for (const p of [vp.vah, vp.val]) { const y = this.y(p); if (y != null) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size.width, y); ctx.stroke(); } }
      ctx.setLineDash([]);
      ctx.fillStyle = this.th.accent; ctx.font = '10px "JetBrains Mono", monospace';
      const yp = this.y(vp.pocPrice); if (yp != null) ctx.fillText('POC', 6, yp - 3);
    }
    drawTPO(ctx, size) {
      const sp = this.chart.timeScale().options().barSpacing || 6;
      for (const s of this.tpoData) {
        const x0 = this.x(s.start);
        if (x0 == null || x0 > size.width) continue;
        const per = 1800 / (this.ds.iv.sec || 1800);
        const cell = Math.max(2, Math.min(9, sp * per / 3));
        const step = s.step;
        for (const row of s.rows) {
          const y1 = this.y(row.price + step), y2 = this.y(row.price);
          if (y1 == null || y2 == null) continue;
          const h = Math.max(1, y2 - y1 - 0.5);
          const inVA = row.price >= s.val - 1e-12 && row.price < s.vah - 1e-12;
          if (cell >= 7 && h >= 8) {
            ctx.font = Math.min(11, h) + 'px "JetBrains Mono", monospace';
            ctx.fillStyle = row.price === s.poc ? this.th.accent : alpha(inVA ? '#7fa7e8' : this.th.text, inVA ? 0.9 : 0.55);
            for (let k = 0; k < row.letters.length; k++) ctx.fillText(row.letters[k], x0 + k * cell, y2 - 1);
          } else {
            ctx.fillStyle = row.price === s.poc ? alpha(this.th.accent, 0.8) : alpha(inVA ? '#7fa7e8' : this.th.text, inVA ? 0.35 : 0.16);
            ctx.fillRect(x0, y1, row.count * cell, h);
          }
        }
        const yv = this.y(s.vah), yl = this.y(s.val);
        if (yv != null && yl != null) { ctx.fillStyle = alpha('#7fa7e8', 0.7); ctx.fillRect(x0 - 3, yv, 2, yl - yv); }
      }
    }
    drawFootprint(ctx, size) {
      const sp = this.chart.timeScale().options().barSpacing || 6;
      const bars = this.display.bars;
      const r = this.chart.timeScale().getVisibleLogicalRange();
      if (!r || this.display.synthetic) return;
      ctx.font = '9px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
      for (let i = Math.max(0, Math.floor(r.from)); i <= Math.min(bars.length - 1, Math.ceil(r.to)); i++) {
        const fp = this.fp.get(bars[i].time);
        if (!fp) continue;
        const x = this.xi(i); if (x == null) continue;
        if (sp >= 46) {
          let maxQ = 0; for (const v of fp.rows.values()) maxQ = Math.max(maxQ, v.buy, v.sell);
          for (const [row, v] of fp.rows) {
            const y = this.y((row + 0.5) * this.fpRow); if (y == null) continue;
            const imb = v.buy > v.sell * 3 ? this.th.up : v.sell > v.buy * 3 ? this.th.down : alpha(this.th.text, 0.85);
            ctx.fillStyle = alpha(v.buy >= v.sell ? this.th.up : this.th.down, 0.12 + 0.35 * Math.max(v.buy, v.sell) / (maxQ || 1));
            ctx.fillRect(x - sp * 0.45, y - 5, sp * 0.9, 10);
            ctx.fillStyle = imb;
            ctx.fillText(K.fmtCompact(v.sell) + ' × ' + K.fmtCompact(v.buy), x, y + 3);
          }
        }
        const yl = this.y(bars[i].low);
        if (yl != null && sp >= 22) { ctx.fillStyle = fp.delta >= 0 ? this.th.up : this.th.down; ctx.fillText((fp.delta >= 0 ? '+' : '') + K.fmtCompact(fp.delta), x, yl + 14); }
      }
      ctx.textAlign = 'left';
    }
    drawPatterns(ctx) {
      ctx.lineWidth = 1.5;
      for (const p of this.patterns) {
        const col = p.dir === 'bull' ? this.th.up : p.dir === 'bear' ? this.th.down : '#7fa7e8';
        ctx.strokeStyle = alpha(col, 0.9); ctx.setLineDash(p.status === 'forming' ? [5, 4] : []);
        for (const [a, b] of p.lines) {
          const x1 = this.xi(a.i), x2 = this.xi(b.i), y1 = this.y(a.price), y2 = this.y(b.price);
          if ([x1, x2, y1, y2].some(v => v == null)) continue;
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        }
        const top = p.points.reduce((m, q) => (q.price > m.price ? q : m), p.points[0]);
        const xt = this.xi(p.points[Math.floor(p.points.length / 2)].i), yt = this.y(top.price);
        if (xt != null && yt != null) {
          const label = p.name + (p.status === 'confirmed' ? ' ✓' : '');
          ctx.font = '11px Outfit, sans-serif'; const w = ctx.measureText(label).width + 10;
          ctx.fillStyle = alpha(col, 0.9); ctx.fillRect(xt - w / 2, yt - 24, w, 16);
          ctx.fillStyle = '#111'; ctx.fillText(label, xt - w / 2 + 5, yt - 12);
        }
      }
      ctx.setLineDash([]);
    }
    /** Automatic S/R zones: shaded bands from the first touch to the right edge (behind the candles). */
    levelColor(z) { return z.flip ? this.th.accent : z.type === 'support' ? this.th.up : this.th.down; }
    drawLevelZones(ctx, size) {
      for (const z of this.levels.levels) {
        const y1 = this.y(z.hi), y2 = this.y(z.lo); if (y1 == null || y2 == null) continue;
        const x0 = Math.max(0, this.xi(z.firstI) == null ? 0 : this.xi(z.firstI)), c = this.levelColor(z);
        ctx.fillStyle = alpha(c, 0.05 + z.strength * 0.03); ctx.fillRect(x0, Math.min(y1, y2), size.width - x0, Math.max(1, Math.abs(y2 - y1)));
        const yc = this.y(z.price); if (yc == null) continue;
        ctx.strokeStyle = alpha(c, 0.35 + z.strength * 0.1); ctx.lineWidth = z.strength >= 4 ? 1.5 : 1;
        ctx.setLineDash(z.strength >= 3 ? [] : [5, 4]); ctx.beginPath(); ctx.moveTo(x0, yc); ctx.lineTo(size.width, yc); ctx.stroke(); ctx.setLineDash([]);
      }
      // previous day / week high-low and day open: thin dotted reference lines
      ctx.setLineDash([2, 4]); ctx.lineWidth = 1;
      for (const k of this.levels.key) { const y = this.y(k.price); if (y == null) continue; ctx.strokeStyle = alpha(this.th.text, 0.32); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size.width, y); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    drawLevelLabels(ctx, size) {
      ctx.font = '10px "JetBrains Mono", monospace'; ctx.textBaseline = 'middle';
      const used = [];
      for (const z of this.levels.levels.slice().sort((a, b) => b.strength - a.strength)) {
        let y = this.y(z.price); if (y == null || y < 6 || y > size.height - 6) continue;
        while (used.some(u => Math.abs(u - y) < 13)) y += 13; used.push(y);
        const txt = (z.flip ? '⇄ ' : z.type === 'support' ? 'S ' : 'R ') + '★'.repeat(z.strength) + ' ' + K.fmtPrice(z.price) + ' · ' + z.touches + '×' + (z.tags.length ? ' · ' + z.tags.join(' ') : '');
        const w = ctx.measureText(txt).width + 10, x = size.width - w - 6, c = this.levelColor(z);
        ctx.fillStyle = alpha(this.th.bg, 0.82); ctx.fillRect(x, y - 7, w, 14);
        ctx.strokeStyle = alpha(c, 0.8); ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y - 6.5, w - 1, 13);
        ctx.fillStyle = c; ctx.fillText(txt, x + 5, y);
      }
      for (const k of this.levels.key) {
        const y = this.y(k.price); if (y == null || y < 6 || y > size.height - 6) continue;
        ctx.fillStyle = alpha(this.th.text, 0.6); ctx.fillText(k.name + ' ' + K.fmtPrice(k.price), y < 130 ? size.width * 0.38 : 6, y - 7); // keep clear of the legend
      }
      ctx.textBaseline = 'alphabetic';
    }
    drawFib(ctx, size) {
      const f = this.fib, x1 = this.xi(f.from.i);
      const colors = ['#9a94a3', '#e89ab7', '#d98a8a', '#e8b06f', '#8cc49a', '#6fc7c0', '#9a94a3', '#7fa7e8', '#b39ddb'];
      ctx.font = '10px "JetBrains Mono", monospace';
      f.levels.forEach((l, k) => {
        const y = this.y(l.price); if (y == null) return;
        const xs = x1 == null ? 0 : Math.max(0, x1);
        ctx.strokeStyle = alpha(colors[k % colors.length], 0.85); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(xs, y); ctx.lineTo(size.width, y); ctx.stroke();
        ctx.fillStyle = colors[k % colors.length];
        ctx.fillText(l.ratio + ' (' + K.fmtPrice(l.price) + ')', xs + 4, y - 3);
      });
      const xa = this.xi(f.from.i), xb = this.xi(f.to.i), ya = this.y(f.from.price), yb = this.y(f.to.price);
      if ([xa, xb, ya, yb].every(v => v != null)) { ctx.setLineDash([3, 3]); ctx.strokeStyle = alpha(this.th.text, 0.6); ctx.beginPath(); ctx.moveTo(xa, ya); ctx.lineTo(xb, yb); ctx.stroke(); ctx.setLineDash([]); }
    }
    drawTrades(ctx) {
      ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
      for (const t of this.btTrades.slice(-400)) {
        const x1 = this.xi(t.entryIdx), x2 = this.xi(t.exitIdx), y1 = this.y(t.entryPrice), y2 = this.y(t.exitPrice);
        if ([x1, x2, y1, y2].some(v => v == null)) continue;
        ctx.strokeStyle = t.pnl >= 0 ? this.th.up : this.th.down;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    drawShape(ctx, size, d, sel) {
      const col = d.color || this.th.accent;
      const xa = this.x(d.a.time), ya = this.y(d.a.price);
      const xb = d.b ? this.x(d.b.time) : null, yb = d.b ? this.y(d.b.price) : null;
      if (xa == null && d.tool !== 'hline') return;
      if (ya == null && d.tool !== 'vline') return;
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = sel ? 2.4 : 1.5; ctx.font = '11px "JetBrains Mono", monospace';
      const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
      const handle = (x, y) => { if (sel && x != null && y != null) { ctx.fillStyle = '#fff'; ctx.fillRect(x - 3, y - 3, 6, 6); ctx.fillStyle = col; } };
      switch (d.tool) {
        case 'hline': line(0, ya, size.width, ya); ctx.fillText((d.label ? d.label + ' · ' : '') + K.fmtPrice(d.a.price), 4, ya - 4); break;
        case 'hray': line(xa, ya, size.width, ya); ctx.fillText(K.fmtPrice(d.a.price), xa + 4, ya - 4); handle(xa, ya); break;
        case 'vline': line(xa, 0, xa, size.height); break;
        case 'text': ctx.font = '13px Outfit, sans-serif'; ctx.fillText(d.text || '', xa, ya); handle(xa, ya + 4); break;
        case 'trend': if (xb == null || yb == null) return; line(xa, ya, xb, yb); handle(xa, ya); handle(xb, yb); break;
        case 'ray': {
          if (xb == null || yb == null) return;
          const dx = xb - xa, dy = yb - ya, k = dx === 0 ? 0 : (size.width - xa) / dx;
          line(xa, ya, dx >= 0 ? size.width : xa + dx * 1000, dx >= 0 ? ya + dy * k : ya + dy * 1000); handle(xa, ya); handle(xb, yb); break;
        }
        case 'rect': if (xb == null || yb == null) return; ctx.fillStyle = alpha(col, 0.12); ctx.fillRect(Math.min(xa, xb), Math.min(ya, yb), Math.abs(xb - xa), Math.abs(yb - ya)); ctx.strokeRect(Math.min(xa, xb), Math.min(ya, yb), Math.abs(xb - xa), Math.abs(yb - ya)); handle(xa, ya); handle(xb, yb); break;
        case 'fib': {
          if (xb == null || yb == null) return;
          const lo = Math.min(xa, xb), hi = Math.max(xa, xb);
          for (const r of A.FIB_RATIOS) {
            const p = d.b.price + (d.a.price - d.b.price) * r, y = this.y(p); if (y == null) continue;
            ctx.globalAlpha = 0.85; line(lo, y, hi, y); ctx.globalAlpha = 1;
            ctx.fillText(r + ' · ' + K.fmtPrice(p), lo + 3, y - 3);
          }
          ctx.setLineDash([3, 3]); line(xa, ya, xb, yb); ctx.setLineDash([]); handle(xa, ya); handle(xb, yb); break;
        }
        case 'long': case 'short': {
          if (xb == null || yb == null) return;
          const tp = this.posTarget(d), yt = this.y(tp); if (yt == null) return;
          const lo = Math.min(xa, xb), w = Math.max(30, Math.abs(xb - xa));
          ctx.fillStyle = alpha(this.th.up, 0.2); ctx.fillRect(lo, Math.min(ya, yt), w, Math.abs(yt - ya));
          ctx.fillStyle = alpha(this.th.down, 0.2); ctx.fillRect(lo, Math.min(ya, yb), w, Math.abs(yb - ya));
          ctx.strokeStyle = alpha(this.th.text, 0.8); line(lo, ya, lo + w, ya);
          const risk = Math.abs(d.a.price - d.b.price) / d.a.price * 100, reward = Math.abs(tp - d.a.price) / d.a.price * 100;
          ctx.fillStyle = this.th.up; ctx.fillText('TP ' + K.fmtPrice(tp) + '  +' + reward.toFixed(2) + '%', lo + 4, yt + (yt < ya ? 12 : -4));
          ctx.fillStyle = this.th.down; ctx.fillText('SL ' + K.fmtPrice(d.b.price) + '  −' + risk.toFixed(2) + '%', lo + 4, yb + (yb > ya ? -4 : 12));
          ctx.fillStyle = this.th.text; ctx.fillText((d.tool === 'long' ? 'LONG' : 'SHORT') + ' · R:R ' + (d.rr || 2), lo + 4, ya - 4);
          handle(xa, ya); handle(xb, yb); break;
        }
      }
    }

    /* ----- legend & crosshair ----- */
    onCrosshair(p) {
      this.crosshairActive = !!(p && p.time);
      this.hoverTime = p && p.time;
      if (!this.legendRaf) this.legendRaf = requestAnimationFrame(() => { this.legendRaf = null; this.updateLegend(this.hoverTime); });
      if (p && p.time && p.sourceEvent && this.app.syncCrosshair && this.state.link && !this.display.synthetic) this.app.broadcastCrosshair(this, this.realTime(p.time));
    }
    showCrosshairAt(realT) {
      if (!this.main || !this.display || this.display.synthetic) return;
      const i = K.indexAtOrBefore(this.display.bars, realT);
      if (i < 0) { this.chart.clearCrosshairPosition(); return; }
      const b = this.display.bars[i];
      this.chart.setCrosshairPosition(b.close != null ? b.close : b.value, b.time, this.main);
    }
    updateLegend(time) {
      if (!this.display) return;
      const bars = this.display.bars;
      let i = time != null ? K.indexAtOrBefore(bars, time) : bars.length - 1;
      if (i < 0) i = bars.length - 1;
      const b = bars[i];
      if (!b) return;
      const prev = bars[i - 1];
      const c = b.close != null ? b.close : b.value, pc = prev ? (prev.close != null ? prev.close : prev.value) : c;
      const ch = pc ? (c / pc - 1) * 100 : 0, cls = ch >= 0 ? 'up' : 'down';
      let html = '<div class="tk-lg-main"><b>' + esc(this.ds.key) + '</b> <span>' + esc(this.ds.iv.label) + '</span>';
      if (b.open != null) html += ' <span>O</span><i class="' + cls + '">' + K.fmtPrice(b.open) + '</i> <span>H</span><i class="' + cls + '">' + K.fmtPrice(b.high) + '</i> <span>L</span><i class="' + cls + '">' + K.fmtPrice(b.low) + '</i> <span>C</span><i class="' + cls + '">' + K.fmtPrice(c) + '</i>';
      else html += ' <i class="' + cls + '">' + K.fmtPrice(c) + '</i>';
      html += ' <i class="' + cls + '">' + K.fmtPct(ch) + '</i>';
      if (b.volume) html += ' <span>Vol</span><i>' + K.fmtCompact(b.volume) + '</i>';
      if (b.pf) html += ' <span>' + b.pf + ' ×' + b.boxes + '</span>';
      html += '</div>';
      for (const [sym, s] of this.compareSeries) html += '<div class="tk-lg-row"><span class="dot" style="background:' + s.options().color + '"></span>' + esc(sym) + ' <button data-rm-compare="' + esc(sym) + '" title="✕">✕</button></div>';
      const out = this.lastOutputs || {};
      for (const ind of this.state.indicators) {
        const def = I.byId[ind.id], list = this.indSeries.get(ind.uid) || [], o = out[ind.uid];
        const params = def.inputs.filter(x => x.t !== 'code' && x.t !== 'select' || x.k === 'anchor').map(x => { const v = ind.params[x.k]; return typeof v === 'string' && v.startsWith('ind:') ? '↳' : v; }).join(', ');
        const vals = list.map(s => { const v = o && o[s.key] ? o[s.key][i] : NaN; return '<i style="color:' + s.color + '">' + (Number.isFinite(v) ? K.fmtPrice(v) : '∅') + '</i>'; }).join(' ');
        html += '<div class="tk-lg-row' + (ind.hidden ? ' off' : '') + '"><span class="nm">' + esc(def.name) + (params ? ' <small>' + esc(params) + '</small>' : '') + (ind.tf ? ' <small>[' + esc(ind.tf) + ']</small>' : '') + '</span> ' + (ind.error ? '<i class="down">' + esc(ind.error) + '</i>' : vals) +
          ' <button data-ind-eye="' + ind.uid + '" title="👁">' + (ind.hidden ? '◌' : '◉') + '</button><button data-ind-edit="' + ind.uid + '" title="⚙">⚙</button><button data-ind-rm="' + ind.uid + '" title="✕">✕</button></div>';
      }
      this.legend.innerHTML = html;
    }
    onClick(p) {
      if (this.replay.picking && p && p.logical != null) {
        const idx = Math.max(10, Math.min(this.ds.bars.length - 1, Math.round(p.logical)));
        this.replay.picking = false; this.setToolMode(this.app.tool);
        this.startReplayAt(this.display.synthetic ? this.ds.bars.length - 200 : idx);
        return;
      }
      if (this.app.tool !== 'cursor' || !p || !p.point) return;
      const hit = this.hitTest(p.point.x, p.point.y);
      if (hit !== this.selected) { this.selected = hit; this.overlay.refresh(); }
    }

    /* ----- bar replay ----- */
    pickReplayStart() {
      if (!this.ds || !this.ds.bars.length) return;
      this.replay.picking = true; this.setToolMode('cursor'); this.capture.hidden = true;
      this.app.toast(this.app.t('replay_pick'));
    }
    startReplayAt(idx) {
      const r = this.replay;
      r.active = true; r.index = Math.max(5, Math.min(this.ds.bars.length - 2, idx)); r.trades = []; r.pos = null; r.playing = false;
      this.markerSets.replay = [];
      this.render(true); this.refreshIndicators();
      this.chart.timeScale().scrollToRealTime();
      this.renderReplayBar();
      this.setStatus('REPLAY', 'replay');
    }
    replayStep(n) {
      const r = this.replay;
      if (!r.active) return;
      if (r.index >= this.ds.bars.length - 1) { this.replayPause(); this.app.toast(this.app.t('replay_end')); return; }
      r.index = Math.min(this.ds.bars.length - 1, r.index + (n || 1));
      const prevLen = this.display.bars.length;
      this.computeDisplay();
      if (SYNTHETIC.has(this.state.type) || this.state.type === 'heikin' || this.display.bars.length - prevLen > 1) { this.main.setData(this.mainData()); if (this.volume && !this.display.line) this.volume.setData(this.volumeData()); }
      else { const d = this.mainData(); this.main.update(d[d.length - 1]); if (this.volume && !this.display.line) { const v = this.volumeData(); this.volume.update(v[v.length - 1]); } }
      this.updateIndicatorsLive(true);
      this.checkReplayStops();
      this.analysisDirty = true; if ((r.index & 7) === 0) this.refreshAnalysis();
      this.updateLegend(); this.renderReplayBar();
    }
    replayPlay() {
      const r = this.replay; if (!r.active) return;
      r.playing = !r.playing;
      clearInterval(this.replayTimer);
      if (r.playing) this.replayTimer = setInterval(() => this.replayStep(1), Math.max(40, 1000 / r.speed));
      this.renderReplayBar();
    }
    replayPause() { this.replay.playing = false; clearInterval(this.replayTimer); this.renderReplayBar(); }
    replayPrice() { const b = this.ds.bars[this.replay.index]; return b ? b.close : NaN; }
    replayTime() { const b = this.ds.bars[this.replay.index]; return b ? b.time : 0; }
    replayOrder(side) {
      const r = this.replay, price = this.replayPrice(), t = this.replayTime();
      if (r.pos && r.pos.side !== side) this.replayClose('reverse');
      if (r.pos) return;
      const risk = this.app.settings.replayRiskPct || 1, slPct = this.app.settings.replaySlPct || 1;
      r.pos = { side, entry: price, time: t, qty: (this.app.settings.replayCapital || 10000) * (risk / slPct), sl: side === 'buy' ? price * (1 - slPct / 100) : price * (1 + slPct / 100) };
      r.pos.tp = side === 'buy' ? price * (1 + slPct * (this.app.rr || 2) / 100) : price * (1 - slPct * (this.app.rr || 2) / 100);
      this.markerSets.replay.push({ time: this.displayTimeFor(t), position: side === 'buy' ? 'belowBar' : 'aboveBar', color: side === 'buy' ? this.th.up : this.th.down, shape: side === 'buy' ? 'arrowUp' : 'arrowDown', text: side === 'buy' ? 'B' : 'S' });
      this.applyMarkers(); this.renderReplayBar();
    }
    displayTimeFor(realT) { if (!this.display.synthetic) return realT; const i = K.indexAtOrBefore(this.display.realTimes, realT, false); return this.display.bars[Math.max(0, i)].time; }
    checkReplayStops() {
      const r = this.replay, p = r.pos; if (!p) return;
      const b = this.ds.bars[r.index];
      const long = p.side === 'buy';
      if (long ? b.low <= p.sl : b.high >= p.sl) this.replayClose('sl', p.sl);
      else if (long ? b.high >= p.tp : b.low <= p.tp) this.replayClose('tp', p.tp);
    }
    replayClose(reason, at) {
      const r = this.replay, p = r.pos; if (!p) return;
      const price = at || this.replayPrice(), t = this.replayTime();
      const notional = p.qty, units = notional / p.entry;
      const pnl = (p.side === 'buy' ? price - p.entry : p.entry - price) * units;
      r.trades.push({ side: p.side, entry: p.entry, exit: price, entryTime: p.time, exitTime: t, pnl, pnlPct: (price / p.entry - 1) * 100 * (p.side === 'buy' ? 1 : -1), reason, qty: units, sl: p.sl, tp: p.tp });
      this.markerSets.replay.push({ time: this.displayTimeFor(t), position: 'inBar', color: pnl >= 0 ? this.th.up : this.th.down, shape: 'circle', text: (pnl >= 0 ? '+' : '') + pnl.toFixed(0) });
      r.pos = null;
      this.applyMarkers(); this.renderReplayBar();
      this.app.onReplayTrade(this);
    }
    renderReplayBar() {
      const box = this.root.querySelector('.tk-replay'), r = this.replay;
      box.hidden = !r.active;
      if (!r.active) return;
      const t = k => this.app.t(k), price = this.replayPrice();
      const open = r.pos ? ((r.pos.side === 'buy' ? price - r.pos.entry : r.pos.entry - price) / r.pos.entry * r.pos.qty) : 0;
      const total = r.trades.reduce((s, x) => s + x.pnl, 0);
      box.innerHTML = '<button data-rp="pick" title="' + t('replay_pick_btn') + '">⇤</button><button data-rp="play">' + (r.playing ? '❚❚' : '▶') + '</button><button data-rp="step" title="' + t('replay_step') + '">⏭</button>' +
        '<select data-rp="speed">' + [0.5, 1, 2, 3, 5, 10, 20].map(s => '<option value="' + s + '"' + (s === r.speed ? ' selected' : '') + '>' + s + 'x</option>').join('') + '</select>' +
        '<span class="sep"></span><button data-rp="buy" class="buy">Buy</button><button data-rp="sell" class="sell">Sell</button><button data-rp="flat">' + t('flatten') + '</button>' +
        '<span class="rp-pnl">' + (r.pos ? (r.pos.side === 'buy' ? 'LONG ' : 'SHORT ') + K.fmtPrice(r.pos.entry) + ' · <i class="' + (open >= 0 ? 'up' : 'down') + '">' + (open >= 0 ? '+' : '') + open.toFixed(2) + '$</i> · ' : '') + t('closed_pnl') + ' <i class="' + (total >= 0 ? 'up' : 'down') + '">' + (total >= 0 ? '+' : '') + total.toFixed(2) + '$</i> (' + r.trades.length + ')</span>' +
        '<button data-rp="journal" title="' + t('to_journal') + '">→ ' + t('journal') + '</button><button data-rp="exit" title="' + t('replay_exit') + '">✕</button>';
      box.onclick = e => {
        const a = e.target.closest('[data-rp]'); if (!a) return;
        const act = a.dataset.rp;
        if (act === 'pick') this.pickReplayStart();
        else if (act === 'play') this.replayPlay();
        else if (act === 'step') this.replayStep(1);
        else if (act === 'buy') this.replayOrder('buy');
        else if (act === 'sell') this.replayOrder('sell');
        else if (act === 'flat') this.replayClose('manual');
        else if (act === 'journal') this.app.replayToJournal(this);
        else if (act === 'exit') this.exitReplay();
      };
      box.querySelector('[data-rp="speed"]').onchange = e => { r.speed = +e.target.value; if (r.playing) { r.playing = false; this.replayPlay(); } };
    }
    exitReplay() {
      const r = this.replay;
      clearInterval(this.replayTimer);
      r.active = false; r.playing = false; r.picking = false; r.pos = null;
      this.markerSets.replay = [];
      this.root.querySelector('.tk-replay').hidden = true;
      if (this.ds && this.ds.bars.length && this.main) { this.render(true); this.refreshIndicators(); this.chart.timeScale().scrollToRealTime(); this.setStatus(this.liveLabel(), 'live'); }
    }

    /* ----- backtest display ----- */
    showBacktest(result) {
      const bars = this.display.bars;
      this.btTrades = result ? result.trades : null; this.btEquity = result ? result.equity : null;
      this.markerSets.backtest = result ? result.trades.slice(-500).flatMap(t => [
        { time: bars[t.entryIdx].time, position: t.dir === 'long' ? 'belowBar' : 'aboveBar', color: t.dir === 'long' ? this.th.up : this.th.down, shape: t.dir === 'long' ? 'arrowUp' : 'arrowDown', text: t.dir === 'long' ? 'L' : 'S' },
        { time: bars[t.exitIdx].time, position: t.dir === 'long' ? 'aboveBar' : 'belowBar', color: t.pnl >= 0 ? this.th.up : this.th.down, shape: 'circle', text: (t.pnl >= 0 ? '+' : '') + t.pnlPct.toFixed(1) + '%' }
      ]) : [];
      this.applyMarkers(); this.overlay.refresh();
    }

    /* ----- export ----- */
    exportCSV() {
      const bars = this.display.bars, res = this.lastOutputs || {};
      const cols = [];
      for (const ind of this.state.indicators) { const list = this.indSeries.get(ind.uid) || []; for (const s of list) cols.push({ name: I.byId[ind.id].name + ':' + (s.title || s.key), vals: res[ind.uid] ? res[ind.uid][s.key] : [] }); }
      const header = ['time_utc', 'open', 'high', 'low', 'close', 'volume', ...cols.map(c => c.name)];
      const rows = bars.map((b, i) => [new Date(this.realTime(b.time) * 1000).toISOString(), b.open != null ? b.open : b.value, b.high, b.low, b.close != null ? b.close : b.value, b.volume, ...cols.map(c => (c.vals ? c.vals[i] : ''))]);
      return { name: (this.ds.key + '_' + this.ds.iv.label + '_' + this.state.type).replace(/[^\w.-]+/g, '_') + '.csv', csv: K.toCSV(header, rows) };
    }
    screenshot() { return this.chart.takeScreenshot(); }

    serialize() { return JSON.parse(JSON.stringify(Object.assign({}, this.state, { indicators: this.state.indicators.map(i => ({ uid: i.uid, id: i.id, params: i.params, hidden: i.hidden, tf: i.tf, colors: i.colors })) }))); }
    destroy() {
      this.stopLive(); clearInterval(this.replayTimer); this.loadToken++;
      try { this.chart.remove(); } catch (_) { /* already removed */ }
      this.root.remove();
    }
  }

  window.TKChart = { ChartPane, TYPE_LIST, SYNTHETIC, theme, alpha, newUid };
})();
