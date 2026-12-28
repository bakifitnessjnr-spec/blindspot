import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePools, parseTrades, parseCandles, parseInfo, screenNewPools, loadMarket } from '../src/market.js';
import { marketSignals, verdict, repeatWallets, runUp } from '../src/signals.js';
import { gains, csv, replay } from '../src/records.js';

const T = '0xaaa';
test('parsers read the shapes GeckoTerminal returns', () => {
  const rel = { base_token: { data: { id: 'bsc_0xAAA' } }, dex: { data: { id: 'pancakeswap_v2' } } };
  const [p] = parsePools({ data: [{ attributes: { address: '0xp', reserve_in_usd: '14403866.5', base_token_price_usd: '1.5', volume_usd: { h24: '80083' }, transactions: { h1: { buyers: 46, sellers: 81 } }, price_change_percentage: { h1: '0.55' } }, relationships: rel }] }, T);
  assert.equal(p.reserve, 14403866.5); assert.equal(p.price, 1.5); assert.equal(p.sellers1, 81);
  const trades = parseTrades({ data: [{ attributes: { tx_from_address: 'w', to_token_address: '0xAaA', volume_in_usd: '74.6', block_number: 1, block_timestamp: '2026-12-28T06:20:18Z' } }] }, T);
  assert.equal(trades[0].side, 'buy');
  assert.deepEqual(parseCandles({ data: { attributes: { ohlcv_list: [[2, 1, 2, 1, 2, 5], [1, 1, 1, 1, 1, 1]] } } }).map((c) => c.t), [1, 2]);
  assert.equal(parseInfo({ data: { attributes: { holders: { distribution_percentage: { top_10: '1552.5' } } } } }).top10, null, 'impossible percentages are discarded');
  assert.equal(screenNewPools({ data: [{ attributes: { reserve_in_usd: '2059', transactions: { h1: { buys: 1, sells: 0 } } } }] })[0].reasons.length, 3);
});

test('signals catch wash trading and a dump, and say when they cannot look', () => {
  const trades = [];
  for (let i = 0; i < 40; i++) trades.push({ wallet: 'bot' + (i % 2), side: i % 4 < 2 ? 'buy' : 'sell', usd: 100, block: i, time: i, tx: 't' });
  const candles = Array.from({ length: 20 }, (_, i) => { const p = i < 10 ? 1 + i : 1.5; return { t: i, o: p, h: p, l: p, c: p, v: 1 }; });
  const s = marketSignals({ trades, candles, main: { reserve: 1000, volume24: 90000, dex: 'x', created: Date.now(), price: 1.5, sellers1: null }, pools: [], info: null });
  const level = (id) => s.find((f) => f.id === id).level;
  assert.equal(level('round'), 'bad'); assert.equal(level('size'), 'warn'); assert.equal(level('turn'), 'bad'); assert.equal(level('runup'), 'bad'); assert.equal(level('age'), 'warn');
  assert.equal(verdict(s).level, 'bad');
  const blind = marketSignals({});
  assert.ok(blind.every((f) => f.title.endsWith('not checked')));
  assert.equal(verdict(blind).level, 'note', 'missing data is never a pass');
  assert.equal(repeatWallets([{ symbol: 'A', top: [{ address: 'w', bought: 1, sold: 5 }] }, { symbol: 'B', top: [{ address: 'w', bought: 0, sold: 2 }] }])[0].net, 6);
  assert.ok(runUp(candles).givenBack > 0.9);
});

test('first in first out gains, tax both ways, safe CSV, replay', () => {
  const e = (date, side, qty, total, token = 'cake') => ({ date, side, qty, total, token });
  const g = gains([e('2026-01-01', 'buy', 10, 10), e('2026-02-01', 'buy', 10, 30), e('2026-03-01', 'sell', 15, 45), e('2026-04-01', 'sell', 5, 5)], 0.3);
  assert.equal(g.sales[0].cost, 25); assert.equal(g.sales[0].gain, 20); assert.equal(g.sales[1].gain, -10);
  assert.equal(g.net, 10); assert.ok(Math.abs(g.taxNetting - 3) < 1e-9); assert.ok(Math.abs(g.taxEachGain - 6) < 1e-9);
  assert.equal(gains([e('2026-01-01', 'sell', 1, 9)]).unmatched, 1);
  assert.match(csv(gains([e('2026-01-01', 'sell', 1, 9, '=cmd()')]).sales), /"'=CMD\(\)"/);
  const c = [1, 2, 3, 2, 1].map((p) => ({ c: p }));
  assert.equal(replay(c, 0.2).at, 3); assert.equal(replay(c, 0.9), null);
});

test('missing data says why, is retried alone, and has a second source for pools', async () => {
  const asked = [];
  const get = async (path) => { asked.push(path); if (path.endsWith('/info')) return { data: { attributes: {} } }; throw new Error('first: rate limited.'); };
  const backup = async () => [{ pairAddress: '0xp', baseToken: { address: '0xAAA', symbol: 'A' }, quoteToken: { symbol: 'WBNB' }, liquidity: { usd: 9000 }, priceUsd: '2' }];
  const m = await loadMarket(get, '0xaaa', backup);
  assert.equal(m.main.reserve, 9000); assert.equal(m.errors.pools, undefined);
  assert.match(marketSignals(m).find((f) => f.id === 'trades').detail, /rate limited/);
  asked.length = 0;
  const again = await loadMarket(async (p) => { asked.push(p); return { data: [] }; }, '0xaaa', backup, m);
  assert.deepEqual(asked.filter((p) => !p.includes('trades') && !p.includes('ohlcv')), [], 'what already arrived is not fetched again');
  assert.equal(again.main.reserve, 9000);
});

test('an impossible holder figure is reported as unusable, not as data that never arrived', () => {
  const info = parseInfo({ data: { attributes: { holders: { count: 1894203, distribution_percentage: { top_10: '1552.5676' } } } } });
  const found = marketSignals({ info, errors: {} }).find((s) => s.id === 'holders');
  assert.equal(found.title, 'Holder spread: no usable figure');
  assert.match(found.detail, /1,894,203 holders/);
  assert.doesNotMatch(found.detail, /did not arrive/);
});
