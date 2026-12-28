// Market signals. Each one says what it saw and the rule it applied, or that it could not look.
const pct = (x) => Math.round(x * 100) + '%';
const usd = (n) => '$' + Math.round(n).toLocaleString('en-US');

export function wallets(trades) {
  const map = new Map();
  for (const t of trades) {
    const w = map.get(t.wallet) || { address: t.wallet, bought: 0, sold: 0, trades: [] };
    if (t.side === 'buy') w.bought += t.usd; else w.sold += t.usd;
    w.trades.push(t);
    map.set(t.wallet, w);
  }
  return [...map.values()].sort((a, b) => b.bought + b.sold - (a.bought + a.sold));
}
const share = (list, total) => (total ? list.reduce((s, w) => s + w.bought + w.sold, 0) / total : 0);

export const roundTrippers = (list) => list.filter((w) => w.trades.length >= 4 && Math.abs(w.bought - w.sold) <= 0.2 * Math.max(w.bought, w.sold));

export const sameSizers = (list) => list.filter((w) => w.trades.length >= 6 && w.trades.some((a) =>
  w.trades.filter((b) => Math.abs(b.usd - a.usd) <= 0.02 * a.usd).length >= w.trades.length / 2));

/** Trades where three or more different wallets took the same side in the same block. */
export function crowded(trades) {
  const groups = new Map();
  for (const t of trades) {
    const k = t.block + t.side;
    groups.set(k, [...(groups.get(k) || []), t]);
  }
  return [...groups.values()].filter((g) => new Set(g.map((t) => t.wallet)).size >= 3).flat();
}

/** One wallet buying and selling in one block around someone else's trade. */
export function sandwiches(trades) {
  const blocks = new Map();
  for (const t of trades) blocks.set(t.block, [...(blocks.get(t.block) || []), t]);
  const out = [];
  for (const [block, g] of blocks) {
    for (const w of new Set(g.map((t) => t.wallet))) {
      const mine = g.filter((t) => t.wallet === w);
      if (mine.some((t) => t.side === 'buy') && mine.some((t) => t.side === 'sell') && g.some((t) => t.wallet !== w)) out.push({ block, wallet: w, tx: mine[0].tx });
    }
  }
  return out;
}

export function runUp(candles) {
  let low = Infinity, best = null;
  for (const c of candles) {
    low = Math.min(low, c.l);
    const rise = c.h / low - 1;
    if (!best || rise > best.rise) best = { rise, peak: c.h, low };
  }
  if (!best) return null;
  const last = candles[candles.length - 1].c;
  return { ...best, givenBack: best.peak > best.low ? (best.peak - last) / (best.peak - best.low) : 0 };
}

export function marketSignals(m, size = 500, now = Date.now()) {
  const out = [];
  const add = (id, level, title, detail, rule, evidence = []) => out.push({ id, level, title, detail, rule, evidence });
  const source = { trades: 'trades', main: 'pools', pool: 'pools', liquidity: 'pools', runup: 'candles', candles: 'candles', holders: 'info' };
  const missing = (id, title) => {
    const why = m?.errors?.[source[id] || id];
    add(id, 'note', title + ': not checked', `The data did not arrive, so this is unknown, not passed.${why ? ' ' + why : ''}`, 'Needs market data.');
  };
  const trades = m?.trades, main = m?.main;

  if (!trades || trades.length < 20) missing('trades', 'Trading patterns');
  else {
    const list = wallets(trades);
    const total = trades.reduce((s, t) => s + t.usd, 0);
    const top = share(list.slice(0, 5), total);
    add('top5', top > 0.7 ? 'warn' : 'ok', `Five wallets did ${pct(top)} of recent volume`, `${list.length} wallets across ${trades.length} trades.`, 'Caution above 70%.', list.slice(0, 5).map((w) => w.address));
    const rt = roundTrippers(list), rs = share(rt, total);
    add('round', rs > 0.3 ? 'bad' : rs > 0.1 ? 'warn' : 'ok', `Round-trip wallets did ${pct(rs)} of volume`, 'Buying and selling back can be fake volume, or market making.', 'Wallets with 4+ trades ending within 20% of flat. Caution above 10%, danger above 30%.', rt.map((w) => w.address));
    const same = sameSizers(list), ss = share(same, total);
    add('size', ss >= 0.25 ? 'warn' : 'ok', `Repeated identical sizes: ${pct(ss)} of volume`, 'Scripts tend to trade the same amount again and again.', 'Wallets with 6+ trades, half within 2% of one size. Caution from 25%.', same.map((w) => w.address));
    const c = crowded(trades), cs = c.length / trades.length;
    add('together', cs > 0.2 ? 'warn' : 'ok', `${pct(cs)} of trades moved in groups`, 'Several wallets taking one side in one block.', '3+ wallets, same side, same block. Caution above 20% of trades.', [...new Set(c.map((t) => t.wallet))]);
    const sw = sandwiches(trades);
    add('sandwich', sw.length > 3 ? 'warn' : 'ok', sw.length ? `${sw.length} possible sandwich trades` : 'No sandwich pattern seen', 'Bots that trade around others make you pay a worse price.', 'One wallet buys and sells in a block that also holds another trade. Caution above 3.', sw.map((s) => s.wallet));
  }

  if (!main) missing('pool', 'Liquidity and price');
  else {
    const floor = Math.max(50000, size * 20);
    add('liq', main.reserve < floor ? 'warn' : 'ok', `${usd(main.reserve)} in the deepest pool`, main.dex.replaceAll('_', ' '), `Caution below ${usd(floor)} (20 times your trade, at least $50,000).`);
    if (main.created) {
      const hours = (now - main.created) / 36e5;
      add('age', hours < 24 ? 'warn' : 'ok', hours < 24 ? `The pool is ${Math.max(1, Math.round(hours))} hours old` : `The pool is ${Math.round(hours / 24).toLocaleString('en-US')} days old`, 'New pools fail far more often.', 'Caution under 24 hours.');
    }
    if (main.volume24 !== null && main.reserve) {
      const turn = main.volume24 / main.reserve;
      add('turn', turn > 50 ? 'bad' : turn > 10 ? 'warn' : 'ok', turn < 0.1 ? 'Daily volume is under a tenth of the pool' : `Daily volume is ${turn.toFixed(turn < 10 ? 1 : 0)}× the pool`, 'Volume far above liquidity is hard to produce honestly.', 'Caution above 10×, danger above 50×.');
    }
    const others = m.pools.filter((p) => p !== main && p.reserve > 5000 && p.price && p.volume24 > 0);
    if (others.length && main.price) {
      const gap = Math.max(...others.map((p) => Math.abs(p.price / main.price - 1)));
      add('pools', gap > 0.1 ? 'bad' : gap > 0.03 ? 'warn' : 'ok', `Prices across pools differ by up to ${pct(gap)}`, `${others.length + 1} active pools compared.`, 'Caution above 3%, danger above 10%.');
    }
    if (main.sellers1 !== null && main.buyers1 !== null && main.sellers1 >= 10) {
      const many = main.sellers1 >= 2 * Math.max(1, main.buyers1);
      add('sellers', many ? 'warn' : 'ok', `${main.sellers1} sellers, ${main.buyers1} buyers this hour`, 'Who is heading for the door.', 'Caution when sellers are twice the buyers.');
    }
    if ((main.change1 ?? 0) <= -15 || (main.change6 ?? 0) <= -30) add('fall', 'bad', 'The price is falling fast', `${main.change1}% in an hour, ${main.change6}% in six.`, 'Danger at −15% in 1 hour or −30% in 6.');
  }

  const run = m?.candles?.length > 10 ? runUp(m.candles) : null;
  if (!run) missing('runup', 'Pump and dump shape');
  else {
    const dumped = run.rise >= 1 && run.givenBack >= 0.5;
    add('runup', dumped ? 'bad' : 'ok', dumped ? `Ran up ${pct(run.rise)}, then gave back ${pct(Math.min(1, run.givenBack))}` : 'No pump-and-dump shape in recent candles', `Looks at the last ${m.candles.length} hourly candles.`, 'Danger after a 100% rise with half of it lost.');
  }

  const info = m?.info;
  if (!info) missing('holders', 'Holder spread');
  else if (info.top10 === null) add('holders', 'note', 'Holder spread: no usable figure', `${info.holders ? `${info.holders.toLocaleString('en-US')} holders. ` : ''}The data source gave no believable share for the top 10 holders, so this is unknown, not passed. Check the holders list on BscScan.`, 'A share must be between 0% and 100%.');
  else add('holders', info.top10 >= 80 ? 'bad' : info.top10 >= 50 ? 'warn' : 'ok', `Top 10 holders own ${Math.round(info.top10)}%`, `${info.holders?.toLocaleString('en-US') ?? 'Unknown number of'} holders. Pools and burn addresses may be included.`, 'Caution from 50%, danger from 80%.');
  if (info?.honeypot) add('flag', 'bad', 'GeckoTerminal flags this as a honeypot', 'An outside source says it cannot be sold.', 'Provider flag.');
  return out;
}

export function verdict(list) {
  const bad = list.filter((f) => f.level === 'bad').length, warn = list.filter((f) => f.level === 'warn').length;
  const unknown = list.filter((f) => f.title.endsWith('not checked')).length;
  const confidence = unknown === 0 ? 'High' : unknown <= 2 ? 'Medium' : 'Low';
  if (bad) return { level: 'bad', call: 'Get out or stay out', why: `${bad} serious finding${bad > 1 ? 's' : ''}.`, confidence };
  if (warn) return { level: 'warn', call: 'Watch closely', why: `${warn} thing${warn > 1 ? 's' : ''} to be careful about.`, confidence };
  if (unknown > 2) return { level: 'note', call: 'Not enough data', why: 'Too much could not be checked.', confidence };
  return { level: 'ok', call: 'No red flags seen', why: 'This is not a promise that it is safe.', confidence };
}

/** Wallets that show up among the big traders of more than one token you have checked. */
export function repeatWallets(watched) {
  const seen = new Map();
  for (const w of watched) for (const t of w.top || []) {
    const e = seen.get(t.address) || { address: t.address, tokens: [], net: 0 };
    e.tokens.push(w.symbol || w.token.slice(0, 8));
    e.net += t.sold - t.bought;
    seen.set(t.address, e);
  }
  return [...seen.values()].filter((e) => e.tokens.length > 1).sort((a, b) => b.tokens.length - a.tokens.length || b.net - a.net);
}
