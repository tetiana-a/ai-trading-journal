/**
 * TKSync — live link between Pro Terminal paper trading and the trade journal.
 *
 * Every paper position gets one journal trade with a stable id (tkp-<position id>):
 *  - opened in the terminal → the journal gets an "open" trade (entry, size, SL/TP, time);
 *  - SL/TP or size changed → the same trade is updated;
 *  - closed (by hand, SL, TP, liquidation, reverse) → the same trade becomes "closed"
 *    with the average exit, realised PnL after fees and the close time.
 * What the trader wrote in the journal (notes, emotion, reasons, checklist, photos) is never
 * overwritten by the terminal. Closing an open synced trade in the journal closes the paper
 * position in the terminal at the market price.
 * Changes wait in a queue (kept in the browser) until the trader is signed in and online.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKSync = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const PREFIX = 'tkp-';
  const CHANNEL = 'tk-journal';
  const STAMP_KEY = 'tk_journal_sync_stamp';
  const tfLess = s => String(s || '').replace(/\.P$/, '');
  const iso = sec => new Date(sec * 1000).toISOString();
  const r8 = v => String(+(+v).toPrecision(10));
  const money = v => String(+(+v).toFixed(6));

  function base(key, pos, o) {
    o = o || {};
    return {
      id: PREFIX + pos.id, ticker: tfLess(key), side: pos.side === 'short' ? 'Short' : 'Long',
      deposit: o.deposit ? String(o.deposit) : '', emotion: '', entryReason: '', exitReason: '', notes: '',
      broker: 'Binance', accountLabel: 'Paper', strategy: 'Paper trading', setup: '', timeframe: o.timeframe || '', session: '',
      plannedRiskPct: '', plannedRR: '', tags: ['tk-terminal', 'paper', 'sync'], source: 'tk-terminal', screenshots: [],
      stopLoss: pos.sl ? r8(pos.sl) : '', takeProfit: pos.tp ? r8(pos.tp) : ''
    };
  }

  /** Journal trade for a position that is still open. */
  function openTrade(key, pos, o) {
    const t = base(key, pos, o);
    return Object.assign(t, {
      status: 'open', date: iso(pos.openedAt).slice(0, 10), entry: r8(pos.entry), exit: '', volume: r8(pos.qty),
      fees: pos.fees ? money(pos.fees) : '', realizedPnl: '', openedAt: iso(pos.openedAt), closedAt: ''
    });
  }

  /** Journal trade for a fully closed position, built from all its partial closes. */
  function closedTrade(key, pos, pieces, o) {
    const t = base(key, pos, o);
    const qty = pieces.reduce((s, x) => s + x.qty, 0);
    const exit = qty > 0 ? pieces.reduce((s, x) => s + x.exit * x.qty, 0) / qty : pos.entry;
    const entry = qty > 0 ? pieces.reduce((s, x) => s + x.entry * x.qty, 0) / qty : pos.entry;
    const pnl = pieces.reduce((s, x) => s + x.pnl, 0), fees = pieces.reduce((s, x) => s + (x.fees || 0), 0);
    const last = pieces.reduce((a, x) => (x.closedAt >= a.closedAt ? x : a), pieces[0]);
    const reasons = { sl: 'Stop loss', tp: 'Take profit', manual: 'Closed by hand', liquidation: 'Liquidation', reverse: 'Reversed', journal: 'Closed from journal', reset: 'Paper account reset' };
    return Object.assign(t, {
      status: 'closed', date: iso(last.closedAt).slice(0, 10), entry: r8(entry), exit: r8(exit), volume: r8(qty),
      fees: money(fees), realizedPnl: money(pnl), openedAt: iso(pos.openedAt), closedAt: iso(last.closedAt),
      exitReason: 'Terminal: ' + (reasons[last.reason] || last.reason || 'closed')
    });
  }

  const OWNED = ['notes', 'emotion', 'entryReason', 'setup', 'session', 'plannedRiskPct', 'plannedRR', 'timeframe'];
  /**
   * Keep what the trader typed in the journal. `row` is the stored journal row (database column names).
   * The terminal owns prices, size, times, status and PnL; the journal owns the trader's own words.
   */
  function merge(local, row) {
    if (!row) return local;
    const t = Object.assign({}, local);
    const from = { notes: row.notes, emotion: row.emotion, entryReason: row.entry_reason, setup: row.setup, session: row.session, plannedRiskPct: row.planned_risk_pct, plannedRR: row.planned_rr, timeframe: row.timeframe };
    for (const k of OWNED) if (from[k] != null && from[k] !== '') t[k] = String(from[k]);
    if (row.exit_reason && !/^Terminal: /.test(row.exit_reason)) t.exitReason = row.exit_reason + (t.exitReason ? ' · ' + t.exitReason : '');
    if (row.strategy && row.strategy !== 'Paper trading') t.strategy = row.strategy;
    if (row.account_label) t.accountLabel = row.account_label;
    if (row.deposit) t.deposit = String(row.deposit);
    if (Array.isArray(row.tags)) t.tags = Array.from(new Set(row.tags.concat(t.tags)));
    t.screenshotPaths = Array.isArray(row.screenshot_paths) ? row.screenshot_paths : [];
    const d = row.details && typeof row.details === 'object' ? row.details : {};
    ['marks', 'checklist', 'riskMoney', 'mae', 'mfe', 'playbook', 'shots'].forEach(k => { if (d[k] != null) t[k] = d[k]; });
    return t;
  }

  /** Open trades the trader closed in the journal (the terminal should close those positions). */
  function closedInJournal(openIds, rows) {
    const want = new Set(openIds);
    return (rows || []).filter(r => want.has(String(r.external_id)) && r.status === 'closed').map(r => String(r.external_id));
  }

  /**
   * Queue with retry. `deps`: { load(), save(state), cloud() → TradingCloud|null, notify(ids), now() }.
   * State: { queue: {id: trade}, at: {id: ms}, lastOk, lastErr }.
   */
  class Syncer {
    constructor(deps) {
      this.d = deps;
      this.s = Object.assign({ queue: {}, at: {}, lastOk: 0, lastErr: '' }, deps.load() || {});
      this.busy = null;
      this.listeners = [];
    }
    get pending() { return Object.keys(this.s.queue).length; }
    onChange(fn) { this.listeners.push(fn); }
    emit() { this.d.save(this.s); this.listeners.forEach(fn => { try { fn(this.status()); } catch (_) { /* ignore */ } }); }
    status() { return { pending: this.pending, lastOk: this.s.lastOk, lastErr: this.s.lastErr }; }
    enqueue(trade) {
      this.s.queue[trade.id] = trade;
      this.s.at[trade.id] = this.d.now();
      this.emit();
    }
    /** Push the queue; returns ids of open positions the trader closed in the journal. */
    async flush(openIds) {
      if (this.busy) return this.busy;
      this.busy = this.run(openIds || []).finally(() => { this.busy = null; });
      return this.busy;
    }
    async run(openIds) {
      const cloud = this.d.cloud();
      if (!cloud || !cloud.terminalSync) return [];
      try {
        if (!(await cloud.session())) { if (this.s.lastErr !== 'login') { this.s.lastErr = 'login'; this.emit(); } return []; }
      } catch (_) { return []; }
      const ids = Object.keys(this.s.queue);
      if (!ids.length && !openIds.length) return [];
      const stamps = Object.assign({}, this.s.at);
      try {
        const res = await cloud.terminalSync(ids.map(id => this.s.queue[id]), openIds, merge);
        for (const id of ids) if (this.s.at[id] === stamps[id]) { delete this.s.queue[id]; delete this.s.at[id]; }
        this.s.lastOk = this.d.now(); this.s.lastErr = '';
        this.emit();
        if (res && res.pushed) this.d.notify(ids);
        return closedInJournal(openIds, res && res.rows);
      } catch (e) {
        this.s.lastErr = String((e && e.message) || e).slice(0, 160);
        this.emit();
        return [];
      }
    }
  }

  /** Tell an open journal tab (same browser) to reload. */
  function notifyJournal(ids) {
    try { if (typeof BroadcastChannel !== 'undefined') { const ch = new BroadcastChannel(CHANNEL); ch.postMessage({ type: 'trades-updated', ids }); ch.close(); } } catch (_) { /* ignore */ }
    try { localStorage.setItem(STAMP_KEY, String(Date.now())); } catch (_) { /* ignore */ }
  }

  return { PREFIX, CHANNEL, STAMP_KEY, openTrade, closedTrade, merge, closedInJournal, Syncer, notifyJournal };
});
