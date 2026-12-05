/**
 * Autobot — demo trading bot that runs on the server every 5 minutes (pg_cron), with no browser open.
 *
 * Same brain as Pro Terminal: the strategy is TKScript from the strategy tester (TKInd.runScript),
 * entries pass the same PASS/BLOCK risk gate (TKRisk), the same news light (TKNews.tradeWindow).
 * Modes: 'paper' (simulated fills on Binance USDⓈ-M prices), 'demo' (Bybit Demo Trading: real market prices,
 * simulated money, keys BYBIT_DEMO_KEY / BYBIT_DEMO_SECRET) and 'testnet' (Bybit testnet: its own test market,
 * keys BYBIT_TESTNET_KEY / BYBIT_TESTNET_SECRET). Keys live only in Supabase secrets.
 * There is deliberately NO live-money mode here: the database does not even accept one.
 * Every trade goes to the journal (trades table) and to Telegram when the bot token is set.
 */

const MIN = 60000;
const BINANCE = 'https://fapi.binance.com';
const BYBIT = { testnet: { base: 'https://api-testnet.bybit.com', key: 'BYBIT_TESTNET_KEY', secret: 'BYBIT_TESTNET_SECRET', name: 'Bybit testnet' },
  demo: { base: 'https://api-demo.bybit.com', key: 'BYBIT_DEMO_KEY', secret: 'BYBIT_DEMO_SECRET', name: 'Bybit demo' } };
const BYBIT_IV = { '15m': '15', '30m': '30', '1h': '60', '4h': '240', '1d': 'D' };
const TF_MS = { '15m': 15 * MIN, '30m': 30 * MIN, '1h': 60 * MIN, '4h': 240 * MIN, '1d': 1440 * MIN };
const FEE = 0.0004, SLIP = 0.0002; // paper: 0.04% per side + 0.02% slippage, like the tester defaults

export const pragueDate = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const round = (v, d = 8) => Number(Number(v).toFixed(d));
const fmt = v => (Math.abs(v) >= 100 ? v.toFixed(2) : Math.abs(v) >= 1 ? v.toFixed(4) : v.toPrecision(4));

/** US exchange session from New York wall clock. shortcut: US holidays unknown, add a holiday list if needed. */
export function usOpen(now) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(now));
  const g = k => (p.find(x => x.type === k) || {}).value;
  const m = (+g('hour') % 24) * 60 + +g('minute');
  return g('weekday') !== 'Sat' && g('weekday') !== 'Sun' && m >= 570 && m < 960;
}

/* ---------------- pure decisions ---------------- */

/**
 * Stop loss / take profit touched since the position opened: bars that started after the entry bar,
 * then the current price (the entry bar's earlier high/low happened before the fill).
 * Both in one bar → stop first, like the tester's pessimistic mode.
 */
export function stopHit(pos, bars, spanSec, price) {
  const from = Date.parse(pos.opened_at) / 1000, start = Math.floor(from / spanSec) * spanSec, long = pos.side === 'long';
  const sl = Number(pos.sl) || 0, tp = Number(pos.tp) || 0;
  const test = (hi, lo) => (sl && (long ? lo <= sl : hi >= sl) ? { price: sl, reason: 'sl' } : tp && (long ? hi >= tp : lo <= tp) ? { price: tp, reason: 'tp' } : null);
  for (const b of bars) { if (b.time <= start) continue; const h = test(b.high, b.low); if (h) return h; }
  return Number.isFinite(price) ? test(price, price) : null;
}

/** Strategy signals on the last closed bar. */
export function signalsAt(vars, i) {
  const on = k => !!(vars[k] && vars[k][i]);
  return { longEntry: on('long_entry'), longExit: on('long_exit'), shortEntry: on('short_entry'), shortExit: on('short_exit') };
}

/**
 * What to do for one symbol. ctx: { cfg, pos, sig, price, equity, dayPnl, openCount, news, usClosed, R }
 * Returns a list of actions: close / open / skip.
 */
export function decide(ctx) {
  const { cfg, pos, sig, price, R } = ctx, out = [];
  const wantLong = sig.longEntry && cfg.direction !== 'short', wantShort = sig.shortEntry && cfg.direction !== 'long';
  let openCount = ctx.openCount;
  if (pos) {
    const exit = pos.side === 'long' ? (sig.longExit || wantShort) : (sig.shortExit || wantLong);
    if (!exit) return out;
    out.push({ type: 'close', price, reason: 'signal' });
    openCount--;
  }
  const side = wantLong ? 'long' : wantShort ? 'short' : null;
  if (!side || (pos && pos.side === side)) return out;
  if (ctx.usClosed) { out.push({ type: 'skip', side, reason: 'us_closed' }); return out; }
  const sl = side === 'long' ? price * (1 - cfg.sl_pct / 100) : price * (1 + cfg.sl_pct / 100);
  const tp = cfg.tp_pct > 0 ? (side === 'long' ? price * (1 + cfg.tp_pct / 100) : price * (1 - cfg.tp_pct / 100)) : 0;
  const lev = Math.max(1, Math.min(10, Number(cfg.max_leverage) || 3));
  const sz = R.size({ entry: price, sl, riskPct: Number(cfg.risk_pct), equity: ctx.equity, lev });
  if (!sz) { out.push({ type: 'skip', side, reason: 'size' }); return out; }
  let qty = sz.qty;
  const maxNotional = ctx.equity * lev; // a tight stop must not turn into a huge position
  if (qty * price > maxNotional) qty = maxNotional / price;
  const gate = R.check({ side: side === 'long' ? 'buy' : 'sell', entry: price, sl, tp, usdt: qty * price / lev, lev, equity: ctx.equity, dayPnl: ctx.dayPnl,
    openCount, sameKeyOpen: false, news: cfg.news_filter ? ctx.news : 'green',
    limits: { riskPct: Number(cfg.risk_pct), dayLossPct: Number(cfg.day_loss_pct), maxPositions: Number(cfg.max_positions) } });
  const block = gate.items.find(x => x.level === 'block');
  if (block) { out.push({ type: 'skip', side, reason: block.code, p: block.p }); return out; }
  out.push({ type: 'open', side, qty, entry: price, sl, tp: tp || null, lev });
  return out;
}

/* ---------------- market data ---------------- */

export async function binanceBars(fetchJson, symbol, tf, limit = 300) {
  const rows = await fetchJson(`${BINANCE}/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${tf}&limit=${limit}`);
  if (!Array.isArray(rows)) throw new Error('klines ' + symbol);
  return rows.map(r => ({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }));
}

/* ---------------- Bybit demo / testnet (fake money) ---------------- */

async function hmacHex(secret, text) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(text));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function bybitApi({ key, secret, fetchImpl, now = Date.now, mode = 'testnet' }) {
  if (!key || !secret) return null;
  const { base, name } = BYBIT[mode] || BYBIT.testnet;
  const call = async (method, path, params) => {
    const ts = String(now()), recv = '10000';
    const query = method === 'GET' ? new URLSearchParams(params).toString() : '';
    const body = method === 'POST' ? JSON.stringify(params) : '';
    const sign = await hmacHex(secret, ts + key + recv + (method === 'GET' ? query : body));
    const r = await fetchImpl(base + path + (query ? '?' + query : ''), { method, body: body || undefined,
      headers: { 'X-BAPI-API-KEY': key, 'X-BAPI-SIGN': sign, 'X-BAPI-TIMESTAMP': ts, 'X-BAPI-RECV-WINDOW': recv, 'Content-Type': 'application/json' } });
    const d = await r.json();
    if (d.retCode !== 0) {
      const msg = String(d.retMsg || d.retCode);
      // metals and stock perps need a one-time agreement on Bybit — tell the user what to click
      throw new Error(name + ': ' + msg + (/agree|sign|disclos|tradfi/i.test(msg) ? ' — открой этот контракт на Bybit (Demo) и прими условия торговли' : ''));
    }
    return d.result;
  };
  const steps = new Map();
  const step = async symbol => {
    if (!steps.has(symbol)) {
      const res = await call('GET', '/v5/market/instruments-info', { category: 'linear', symbol });
      const it = res.list && res.list[0];
      if (!it) throw new Error(name + ' has no ' + symbol);
      steps.set(symbol, { qty: +it.lotSizeFilter.qtyStep, min: +it.lotSizeFilter.minOrderQty, tick: +it.priceFilter.tickSize });
    }
    return steps.get(symbol);
  };
  const down = (v, s) => Math.floor(v / s + 1e-9) * s;
  const dec = s => Math.max(0, -Math.floor(Math.log10(s) + 1e-9));
  return {
    async bars(symbol, tf, limit = 300) {
      const res = await call('GET', '/v5/market/kline', { category: 'linear', symbol, interval: BYBIT_IV[tf], limit: String(limit) });
      return (res.list || []).map(r => ({ time: +r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] })).reverse();
    },
    async equity() {
      const res = await call('GET', '/v5/account/wallet-balance', { accountType: 'UNIFIED' });
      return Number(res.list && res.list[0] && res.list[0].totalEquity) || 0;
    },
    async open(symbol, side, qty, sl, tp) {
      const s = await step(symbol), q = down(qty, s.qty);
      if (q < s.min) throw new Error('size below the minimum ' + s.min);
      const px = v => down(v, s.tick).toFixed(dec(s.tick));
      const params = { category: 'linear', symbol, side: side === 'long' ? 'Buy' : 'Sell', orderType: 'Market', qty: q.toFixed(dec(s.qty)), positionIdx: 0, tpslMode: 'Full', stopLoss: px(sl) };
      if (tp) params.takeProfit = px(tp);
      const res = await call('POST', '/v5/order/create', params);
      return { qty: q, ref: res.orderId };
    },
    async close(symbol, side, qty) {
      const s = await step(symbol);
      await call('POST', '/v5/order/create', { category: 'linear', symbol, side: side === 'long' ? 'Sell' : 'Buy', orderType: 'Market', qty: down(qty, s.qty).toFixed(dec(s.qty)), reduceOnly: true, positionIdx: 0 });
    },
    async positionSize(symbol) {
      const res = await call('GET', '/v5/position/list', { category: 'linear', symbol });
      return Number(res.list && res.list[0] && res.list[0].size) || 0;
    },
    async lastClosed(symbol) {
      const res = await call('GET', '/v5/position/closed-pnl', { category: 'linear', symbol, limit: '1' });
      const it = res.list && res.list[0];
      return it ? { exit: Number(it.avgExitPrice), pnl: Number(it.closedPnl) } : null;
    }
  };
}

/* ---------------- texts ---------------- */

const REASON = {
  sl: 'стоп-лосс', tp: 'тейк-профит', signal: 'сигнал стратегии на выход', exchange: 'закрыто биржей (SL/TP)', manual: 'закрыто вручную',
  us_closed: 'биржа США закрыта', size: 'не удалось посчитать объём',
  rg_no_sl: 'нет стоп-лосса', rg_sl_side: 'стоп не с той стороны', rg_risk_big: 'риск больше лимита', rg_tp_side: 'тейк не с той стороны',
  rg_day_stop: 'дневной стоп — на сегодня хватит', rg_max_pos: 'уже максимум открытых позиций', rg_news_red: 'красный свет новостей'
};
export const reasonText = code => REASON[code] || code;

/* ---------------- the run ---------------- */

/**
 * deps: { db, fetchJson, fetchImpl, env(key), now(), libs: { I, N, R }, telegram(text) }
 * db: { configs(userId?), openPositions(userId, mode), insertPosition(row), closePosition(id, patch), realized(userId, mode), dayPnl(userId, mode, fromIso),
 *       saveConfig(userId, patch), event(userId, level, symbol, text), upsertTrade(row) }
 */
export function createBot(deps) {
  const { db, fetchJson, libs: { I, N, R } } = deps;
  const now = deps.now || Date.now;
  const tg = deps.telegram || (async () => false);

  async function newsData() {
    try { return await fetchJson(deps.env('NEWS_URL') || 'https://fzaawuwfpewqfkwmobpj.supabase.co/functions/v1/official-news'); } catch (_) { return null; }
  }
  async function equitySymbols(cfg) {
    const st = cfg.state || {};
    if (st.equities && now() - (st.equitiesAt || 0) < 86400000) return st.equities;
    try {
      const info = await fetchJson(`${BINANCE}/fapi/v1/exchangeInfo`);
      const list = (info.symbols || []).filter(s => s.underlyingType === 'EQUITY').map(s => s.symbol);
      cfg.state = Object.assign({}, st, { equities: list, equitiesAt: now() });
      return list;
    } catch (_) { return st.equities || []; }
  }

  function journalRow(cfg, pos, equity) {
    const closed = pos.status === 'closed';
    return {
      user_id: pos.user_id, external_id: 'bot-' + pos.id, ticker: pos.symbol, side: pos.side === 'long' ? 'Long' : 'Short', status: pos.status,
      trade_date: pragueDate(Date.parse(closed ? pos.closed_at : pos.opened_at)), deposit: round(equity, 2), entry: pos.entry, exit: closed ? pos.exit : null, volume: pos.qty,
      entry_reason: 'Autobot: сигнал стратегии «' + (pos.strategy || cfg.strategy_name) + '»', exit_reason: closed ? 'Autobot: ' + reasonText(pos.reason) : null,
      source: 'tk-bot', broker: BYBIT[pos.mode] ? BYBIT[pos.mode].name : 'Binance (paper)', account_label: 'Autobot ' + pos.mode,
      strategy: pos.strategy || cfg.strategy_name, timeframe: pos.timeframe || cfg.timeframe, stop_loss: pos.sl, take_profit: pos.tp, planned_risk_pct: Number(cfg.risk_pct),
      planned_rr: pos.tp && pos.sl ? round(Math.abs(pos.tp - pos.entry) / Math.abs(pos.entry - pos.sl), 2) : null,
      fees: round(pos.fees || 0, 6), realized_pnl: closed ? round(pos.pnl, 6) : null, opened_at: pos.opened_at, closed_at: closed ? pos.closed_at : null,
      tags: ['autobot', pos.mode], updated_at: new Date(now()).toISOString()
    };
  }

  /** manageOnly (bot switched off): no new trades, but stops, targets and manual closes keep working. */
  async function runConfig(cfg, manageOnly) {
    const uid = cfg.user_id, mode = cfg.mode, summary = { user: uid, mode, opened: 0, closed: 0, skipped: 0, errors: [], manageOnly: !!manageOnly };
    const B = BYBIT[mode];
    const ex = B ? bybitApi({ key: deps.env(B.key), secret: deps.env(B.secret), fetchImpl: deps.fetchImpl, mode }) : null;
    if (B && !ex) {
      await db.saveConfig(uid, { last_run_at: new Date(now()).toISOString(), last_error: B.name + ': добавь ' + B.key + ' и ' + B.secret + ' в Supabase → Edge Functions → Secrets' });
      return Object.assign(summary, { errors: [mode + ' keys missing'] });
    }
    const label = { testnet: '🧪 TESTNET', demo: '🎮 DEMO' }[mode] || '📄 PAPER';
    const positions = await db.openPositions(uid, mode);
    const bySym = new Map(positions.map(p => [p.symbol, p]));
    const symbols = Array.from(new Set((cfg.symbols || []).map(s => String(s).toUpperCase().replace(/\.P$/, '')).filter(s => /^[A-Z0-9]{2,20}USDT$/.test(s))));
    for (const p of positions) if (!symbols.includes(p.symbol)) symbols.push(p.symbol); // keep managing positions of removed symbols
    const equityNow = async () => (ex ? await ex.equity() : Number(cfg.paper_balance) + await db.realized(uid, mode));
    let equity = await equityNow();
    const dayFrom = new Date(Date.parse(pragueDate(now()) + 'T00:00:00Z') - 2 * 3600e3).toISOString(); // shortcut: Prague midnight ±1 h around DST is fine for a daily limit
    let dayPnl = await db.dayPnl(uid, mode, dayFrom);
    const news = cfg.news_filter ? await newsData() : null;
    const equities = await equitySymbols(cfg);
    const state = Object.assign({}, cfg.state || {}), lastBar = Object.assign({}, state.lastBar || {});
    const today = pragueDate(now()), sent = Object.fromEntries(Object.entries(state.sent || {}).filter(([k]) => k.endsWith(today)));
    const closeReq = new Set(Array.isArray(state.closeReq) ? state.closeReq : []);
    const t = now();

    const close = async (pos, price, reason) => {
      let exit = price, pnl, fees = Number(pos.fees || 0);
      if (ex) {
        if (reason !== 'exchange') await ex.close(pos.symbol, pos.side, Number(pos.qty));
        const last = reason === 'exchange' ? await ex.lastClosed(pos.symbol) : null;
        if (last) { exit = last.exit || price; pnl = last.pnl; }
      }
      if (pnl == null) {
        if (!ex) exit = pos.side === 'long' ? price * (1 - SLIP) : price * (1 + SLIP);
        const fee = ex ? 0 : exit * pos.qty * FEE;
        fees += fee;
        pnl = (pos.side === 'long' ? exit - pos.entry : pos.entry - exit) * pos.qty - fees;
      }
      const patch = { status: 'closed', exit: round(exit), pnl: round(pnl, 6), fees: round(fees, 6), reason, closed_at: new Date(t).toISOString() };
      await db.closePosition(pos.id, patch);
      const done = Object.assign({}, pos, patch);
      bySym.delete(pos.symbol); dayPnl += patch.pnl; equity += ex ? 0 : patch.pnl; summary.closed++;
      await db.upsertTrade(journalRow(cfg, done, equity));
      const msg = `${label} ${patch.pnl >= 0 ? '✅' : '🔻'} Закрыта ${pos.side === 'long' ? 'LONG' : 'SHORT'} ${pos.symbol}\nВход ${fmt(+pos.entry)} → выход ${fmt(exit)}\nРезультат: ${patch.pnl >= 0 ? '+' : ''}${patch.pnl.toFixed(2)} USDT (${reasonText(reason)})`;
      await db.event(uid, 'trade', pos.symbol, msg); await tg(msg);
    };

    for (const symbol of symbols) {
      try {
        let pos = bySym.get(symbol);
        const all = ex ? await ex.bars(symbol, cfg.timeframe) : await binanceBars(fetchJson, symbol, cfg.timeframe);
        if (all.length < 60) throw new Error('мало истории');
        const span = TF_MS[cfg.timeframe] / 1000;
        const price = all[all.length - 1].close, bars = all.slice(0, -1), i = bars.length - 1;
        // 1) protective exits first
        if (pos && ex && (await ex.positionSize(symbol)) === 0) { await close(pos, price, 'exchange'); pos = null; }
        if (pos && !ex) { const hit = stopHit(pos, all, span, price); if (hit) { await close(pos, hit.price, hit.reason); pos = null; } }
        if (pos && closeReq.has(pos.id)) { await close(pos, price, 'manual'); pos = null; }
        if (manageOnly) continue;
        // 2) strategy, once per closed bar
        const barTime = bars[i].time;
        if (lastBar[symbol] === barTime) continue;
        lastBar[symbol] = barTime;
        const vars = I.runScript(cfg.strategy_code, I.context(bars)).vars;
        if (!vars.long_entry && !vars.short_entry) throw new Error('в стратегии нет long_entry / short_entry');
        const sig = signalsAt(vars, i);
        const light = news && N ? N.tradeWindow(news.schedule, news.items, symbol, t).state : 'green';
        const actions = decide({ cfg, pos, sig, price, R, equity, dayPnl, openCount: bySym.size, news: light, usClosed: equities.includes(symbol) && !usOpen(t) });
        for (const a of actions) {
          if (a.type === 'close') { await close(pos, a.price, a.reason); pos = null; }
          else if (a.type === 'skip') {
            summary.skipped++;
            const msg = `${label} ⛔ Пропуск ${a.side === 'long' ? 'LONG' : 'SHORT'} ${symbol}: ${reasonText(a.reason)}`;
            await db.event(uid, 'warn', symbol, msg);
            // Telegram only for the important blocks, once a day per reason (and symbol for news)
            const key = a.reason + ':' + (a.reason === 'rg_day_stop' ? '' : symbol) + ':' + pragueDate(t);
            if ((a.reason === 'rg_day_stop' || a.reason === 'rg_news_red') && !sent[key]) { sent[key] = 1; await tg(msg); }
          } else if (a.type === 'open') {
            let qty = a.qty, entry = a.entry, fees = 0, ref = null;
            if (ex) { const o = await ex.open(symbol, a.side, qty, a.sl, a.tp); qty = o.qty; ref = o.ref; }
            else { entry = a.side === 'long' ? entry * (1 + SLIP) : entry * (1 - SLIP); fees = entry * qty * FEE; }
            const row = { user_id: uid, mode, symbol, side: a.side, qty: round(qty), entry: round(entry), sl: round(a.sl), tp: a.tp ? round(a.tp) : null, fees: round(fees, 6),
              strategy: cfg.strategy_name, timeframe: cfg.timeframe, opened_at: new Date(t).toISOString(), exchange_ref: ref };
            const saved = await db.insertPosition(row);
            bySym.set(symbol, saved); summary.opened++;
            await db.upsertTrade(journalRow(cfg, saved, equity));
            const risk = Math.abs(entry - a.sl) * qty;
            const msg = `${label} 🚀 Открыта ${a.side === 'long' ? 'LONG' : 'SHORT'} ${symbol}\nВход ${fmt(entry)} · объём ${round(qty, 6)}\nStop ${fmt(a.sl)}${a.tp ? ' · Take ' + fmt(a.tp) : ''}\nРиск ${risk.toFixed(2)} USDT (${(risk / equity * 100).toFixed(2)}% депозита) · стратегия ${cfg.strategy_name} ${cfg.timeframe}`;
            await db.event(uid, 'trade', symbol, msg); await tg(msg);
          }
        }
      } catch (e) {
        const m = String((e && e.message) || e).slice(0, 200);
        summary.errors.push(symbol + ': ' + m);
        await db.event(uid, 'error', symbol, m);
      }
    }
    state.lastBar = lastBar; state.sent = sent; state.closeReq = [];
    state.equity = round(ex ? await equityNow().catch(() => equity) : equity, 2);
    state.dayPnl = round(dayPnl, 2);
    await db.saveConfig(uid, { state, last_run_at: new Date(t).toISOString(), last_error: summary.errors.length ? summary.errors.join(' | ').slice(0, 500) : null });
    return summary;
  }

  return {
    async run(userId) {
      const cfgs = await db.configs(userId);
      const out = [];
      for (const cfg of cfgs) {
        if (!cfg.enabled && !(await db.openPositions(cfg.user_id, cfg.mode)).length) { out.push({ user: cfg.user_id, skipped: 'disabled' }); continue; }
        out.push(await runConfig(cfg, !cfg.enabled).catch(async e => { await db.saveConfig(cfg.user_id, { last_run_at: new Date(now()).toISOString(), last_error: String(e.message || e).slice(0, 300) }); return { user: cfg.user_id, error: String(e.message || e) }; }));
      }
      return out;
    }
  };
}

/* ---------------- Supabase adapter + HTTP handler ---------------- */

export function supabaseDb(client) {
  const must = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  return {
    async configs(userId) { let q = client.from('bot_config').select('*'); if (userId) q = q.eq('user_id', userId); return must(await q.limit(50)) || []; },
    async openPositions(uid, mode) { return must(await client.from('bot_positions').select('*').eq('user_id', uid).eq('mode', mode).eq('status', 'open')) || []; },
    async insertPosition(row) { return must(await client.from('bot_positions').insert(row).select().single()); },
    async closePosition(id, patch) { must(await client.from('bot_positions').update(patch).eq('id', id).eq('status', 'open')); },
    async realized(uid, mode) { const rows = must(await client.from('bot_positions').select('pnl').eq('user_id', uid).eq('mode', mode).eq('status', 'closed')) || []; return rows.reduce((s, r) => s + Number(r.pnl || 0), 0); },
    async dayPnl(uid, mode, fromIso) { const rows = must(await client.from('bot_positions').select('pnl').eq('user_id', uid).eq('mode', mode).eq('status', 'closed').gte('closed_at', fromIso)) || []; return rows.reduce((s, r) => s + Number(r.pnl || 0), 0); },
    async saveConfig(uid, patch) { must(await client.from('bot_config').update(Object.assign({}, patch, { updated_at: new Date().toISOString() })).eq('user_id', uid)); },
    async event(uid, level, symbol, text) { await client.from('bot_events').insert({ user_id: uid, level, symbol, text }); },
    async upsertTrade(row) { must(await client.from('trades').upsert(row, { onConflict: 'user_id,external_id' })); }
  };
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-monitor-key', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });

/** Cron calls with x-monitor-key (all enabled bots); a signed-in user can run only their own bot ("Run now"). */
export function createHandler({ env, admin, libs, fetchImpl = fetch }) {
  const fetchJson = async url => { const r = await fetchImpl(url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  const telegramFor = () => {
    const token = env('TELEGRAM_BOT_TOKEN'), chat = env('TELEGRAM_ALLOWED_CHAT_ID');
    if (!token || !chat) return async () => false;
    return async text => { try { const r = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }) }); return r.ok; } catch (_) { return false; } };
  };
  return async req => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
    // the cron key lives in public.bot_secrets (no RLS policies: only the service role and pg_cron can read it)
    const given = req.headers.get('x-monitor-key');
    let cronKey = env('AUTOBOT_CRON_KEY');
    if (given && !cronKey) { const r = await admin.from('bot_secrets').select('value').eq('name', 'cron').maybeSingle(); cronKey = r && r.data ? r.data.value : ''; }
    let userId = null;
    if (given && cronKey && given === cronKey) userId = null;
    else {
      const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const u = jwt ? await admin.auth.getUser(jwt).catch(() => null) : null;
      userId = u && u.data && u.data.user ? u.data.user.id : null;
      if (!userId) return json({ error: 'Unauthorized' }, 401);
    }
    let L;
    try { L = typeof libs === 'function' ? await libs() : libs; } catch (e) { return json({ ok: false, error: 'libs: ' + String(e.message || e) }, 503); }
    const bot = createBot({ db: supabaseDb(admin), fetchJson, fetchImpl, env, libs: L, telegram: telegramFor() });
    try { return json({ ok: true, runs: await bot.run(userId || undefined) }); }
    catch (e) { return json({ ok: false, error: String(e.message || e) }, 500); }
  };
}
