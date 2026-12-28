// Parsers for GeckoTerminal's public API. `get(path, what)` is injected.
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const addr = (id) => String(id || '').split('_').pop().toLowerCase();

export function parsePools(json, token) {
  const t = token.toLowerCase();
  return (json.data || []).map((p) => {
    const a = p.attributes, isBase = addr(p.relationships?.base_token?.data?.id) === t;
    return {
      address: a.address, name: a.name, isBase, dex: p.relationships?.dex?.data?.id || '',
      reserve: num(a.reserve_in_usd) || 0, volume24: num(a.volume_usd?.h24),
      price: num(isBase ? a.base_token_price_usd : a.quote_token_price_usd),
      // The API reports change and buyer counts for the base token only.
      change1: isBase ? num(a.price_change_percentage?.h1) : null,
      change6: isBase ? num(a.price_change_percentage?.h6) : null,
      change24: isBase ? num(a.price_change_percentage?.h24) : null,
      buyers1: isBase ? num(a.transactions?.h1?.buyers) : null,
      sellers1: isBase ? num(a.transactions?.h1?.sellers) : null,
      created: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
    };
  }).sort((x, y) => y.reserve - x.reserve);
}

export function parseTrades(json, token) {
  const t = token.toLowerCase();
  return (json.data || []).map((d) => {
    const a = d.attributes, buy = String(a.to_token_address).toLowerCase() === t;
    return { wallet: a.tx_from_address, side: buy ? 'buy' : 'sell', usd: num(a.volume_in_usd) || 0,
      block: a.block_number, time: Date.parse(a.block_timestamp), tx: a.tx_hash };
  }).sort((x, y) => x.time - y.time);
}

export function parseCandles(json) {
  return (json.data?.attributes?.ohlcv_list || []).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })).sort((a, b) => a.t - b.t);
}

export function parseInfo(json) {
  const a = json.data?.attributes || {};
  const top10 = num(a.holders?.distribution_percentage?.top_10);
  return { holders: num(a.holders?.count), top10: top10 !== null && top10 >= 0 && top10 <= 100 ? top10 : null,
    honeypot: a.is_honeypot === true || a.is_honeypot === 'yes', score: num(a.gt_score) };
}

export const TIMEFRAMES = { '5m': 'minute?aggregate=5&', '1h': 'hour?aggregate=1&', '1d': 'day?aggregate=1&' };

export async function candles(get, pool, token, tf = '1h') {
  return parseCandles(await get(`/pools/${pool}/ohlcv/${TIMEFRAMES[tf]}limit=96&currency=usd&token=${token.toLowerCase()}`, `${tf} candles`));
}

export function parseBackupPools(json, token) {
  const t = token.toLowerCase();
  return (Array.isArray(json) ? json : []).filter((p) => String(p.baseToken?.address).toLowerCase() === t).map((p) => ({
    address: p.pairAddress, name: `${p.baseToken.symbol} / ${p.quoteToken?.symbol}`, isBase: true, dex: [p.dexId, ...(p.labels || [])].join(' '),
    reserve: num(p.liquidity?.usd) || 0, volume24: num(p.volume?.h24), price: num(p.priceUsd),
    change1: num(p.priceChange?.h1), change6: num(p.priceChange?.h6), change24: num(p.priceChange?.h24),
    // This source counts trades, not wallets, so buyer and seller counts stay unknown.
    buyers1: null, sellers1: null, created: num(p.pairCreatedAt),
  })).sort((x, y) => y.reserve - x.reserve);
}

/** Fetches whatever `have` is missing and records why anything still is. */
export async function loadMarket(get, token, backup = null, have = {}) {
  const t = token.toLowerCase(), errors = {};
  const settle = (key, p) => p.catch((e) => { errors[key] = e.message; return null; });
  let pools = have.pools?.length ? have.pools : await settle('pools', get(`/tokens/${t}/pools`, 'pools').then((j) => parsePools(j, t)));
  if (!pools?.length && backup) {
    const second = await settle('pools', backup(t).then((j) => parseBackupPools(j, t)));
    if (second?.length) { pools = second; delete errors.pools; }
  }
  const main = pools?.[0];
  const [trades, hourly, info] = await Promise.all([
    have.trades || (main ? settle('trades', get(`/pools/${main.address}/trades`, 'recent trades').then((j) => parseTrades(j, t))) : null),
    have.candles?.length ? have.candles : main ? settle('candles', candles(get, main.address, t, '1h')) : null,
    have.info || settle('info', get(`/tokens/${t}/info`, 'holder spread').then(parseInfo)),
  ]);
  if (!main) errors.trades = errors.candles = errors.pools || 'No pool was listed for this token.';
  return { pools, main: main || null, trades, candles: hourly, info, errors };
}

export function screenNewPools(json) {
  return (json.data || []).map((p) => {
    const a = p.attributes;
    const reserve = num(a.reserve_in_usd) || 0;
    const h1 = a.transactions?.h1 || {};
    const reasons = [];
    if (reserve < 5000) reasons.push('under $5,000 liquidity');
    if ((h1.buys || 0) + (h1.sells || 0) < 20) reasons.push('under 20 trades in an hour');
    if (!h1.sells) reasons.push('nobody has sold yet');
    return { token: addr(p.relationships?.base_token?.data?.id), name: a.name, dex: p.relationships?.dex?.data?.id || '',
      reserve, buys: h1.buys || 0, sells: h1.sells || 0, reasons };
  });
}
