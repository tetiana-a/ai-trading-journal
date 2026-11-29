const S = require('../src/terminal/jsync.js');

const pos = { id: 'abc', side: 'long', qty: 0.5, entry: 90000, lev: 3, margin: 15000, sl: 88000, tp: 95000, openedAt: 1764400000, fees: 18 };

describe('TKSync trades', () => {
  test('open position → open journal trade with a stable id', () => {
    const t = S.openTrade('BTCUSDT.P', pos, { deposit: 10000 });
    expect(t).toMatchObject({ id: 'tkp-abc', ticker: 'BTCUSDT', side: 'Long', status: 'open', entry: '90000', volume: '0.5', stopLoss: '88000', takeProfit: '95000', exit: '', realizedPnl: '', source: 'tk-terminal', deposit: '10000' });
    expect(t.openedAt).toBe(new Date(1764400000 * 1000).toISOString());
    expect(t.tags).toEqual(expect.arrayContaining(['tk-terminal', 'paper']));
  });

  test('partial closes are combined into one closed trade', () => {
    const pieces = [
      { entry: 90000, exit: 91000, qty: 0.2, pnl: 190, fees: 10, closedAt: 1764401000, reason: 'manual' },
      { entry: 90000, exit: 94000, qty: 0.3, pnl: 1185, fees: 15, closedAt: 1764402000, reason: 'tp' }
    ];
    const t = S.closedTrade('BTCUSDT', Object.assign({}, pos, { side: 'short' }), pieces, {});
    expect(t).toMatchObject({ id: 'tkp-abc', side: 'Short', status: 'closed', volume: '0.5', exit: '92800', realizedPnl: '1375', fees: '25', exitReason: 'Terminal: Take profit' });
    expect(t.closedAt).toBe(new Date(1764402000 * 1000).toISOString());
  });

  test('merge keeps what the trader wrote in the journal', () => {
    const local = S.closedTrade('ETHUSDT', pos, [{ entry: 3000, exit: 3100, qty: 1, pnl: 98, fees: 2, closedAt: 1764402000, reason: 'sl' }], {});
    const row = { notes: 'patience paid', emotion: 'calm', entry_reason: 'retest', exit_reason: 'Terminal: Stop loss', strategy: 'Breakout', tags: ['A+'], screenshot_paths: ['u/1.jpg'], details: { checklist: { done: ['trend'], missed: [] }, playbook: 'p1' } };
    const m = S.merge(local, row);
    expect(m).toMatchObject({ notes: 'patience paid', emotion: 'calm', entryReason: 'retest', strategy: 'Breakout', exitReason: 'Terminal: Stop loss', exit: '3100', realizedPnl: '98', status: 'closed', playbook: 'p1' });
    expect(m.screenshotPaths).toEqual(['u/1.jpg']);
    expect(m.tags).toEqual(expect.arrayContaining(['A+', 'tk-terminal']));
    expect(S.merge(local, { exit_reason: 'news spike' }).exitReason).toBe('news spike · Terminal: Stop loss');
    expect(S.merge(local, null)).toBe(local);
  });

  test('trades closed in the journal are reported for the terminal to close', () => {
    expect(S.closedInJournal(['tkp-a', 'tkp-b'], [{ external_id: 'tkp-a', status: 'closed' }, { external_id: 'tkp-b', status: 'open' }, { external_id: 'tkp-c', status: 'closed' }])).toEqual(['tkp-a']);
  });
});

describe('TKSync queue', () => {
  function make(cloud) {
    let saved = null, notified = [], now = 1000;
    const sy = new S.Syncer({ load: () => saved, save: s => { saved = JSON.parse(JSON.stringify(s)); }, cloud: () => cloud, notify: ids => notified.push(ids), now: () => ++now });
    return { sy, get saved() { return saved; }, notified };
  }

  test('waits for login, then sends and clears the queue', async () => {
    let session = null;
    const sent = [];
    const cloud = { session: async () => session, terminalSync: async (list, openIds, merge) => { sent.push({ list, openIds, merge }); return { pushed: list.length, rows: [{ external_id: 'tkp-x', status: 'closed' }] }; } };
    const h = make(cloud);
    h.sy.enqueue(S.openTrade('BTCUSDT', pos));
    expect(await h.sy.flush([])).toEqual([]);
    expect(h.sy.status()).toMatchObject({ pending: 1, lastErr: 'login' });
    session = { user: { id: 'u' } };
    const closed = await h.sy.flush(['tkp-x']);
    expect(closed).toEqual(['tkp-x']);
    expect(sent[0].list[0].id).toBe('tkp-abc');
    expect(sent[0].merge).toBe(S.merge);
    expect(h.sy.status()).toMatchObject({ pending: 0, lastErr: '' });
    expect(h.notified).toEqual([['tkp-abc']]);
    expect(h.saved.queue).toEqual({});
  });

  test('keeps the queue on errors and a newer change made during the push', async () => {
    let fail = true, sy;
    const cloud = { session: async () => ({ user: { id: 'u' } }), terminalSync: async list => {
      if (fail) throw new Error('offline');
      sy.enqueue(Object.assign({}, list[0], { status: 'closed' }));
      return { pushed: 1, rows: [] };
    } };
    const h = make(cloud); sy = h.sy;
    sy.enqueue(S.openTrade('BTCUSDT', pos));
    await sy.flush();
    expect(sy.status()).toMatchObject({ pending: 1, lastErr: 'offline' });
    fail = false;
    await sy.flush();
    expect(sy.pending).toBe(1);
    expect(sy.s.queue['tkp-abc'].status).toBe('closed');
  });

  test('restores the queue saved in the browser', () => {
    const sy = new S.Syncer({ load: () => ({ queue: { 'tkp-q': { id: 'tkp-q' } }, at: { 'tkp-q': 1 } }), save: () => {}, cloud: () => null, notify: () => {}, now: () => 1 });
    expect(sy.pending).toBe(1);
  });
});
