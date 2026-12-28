// All BNB Chain reads. `rpc(method, params)` is injected, so the same code
// runs over the mixnet in the app and over a fake in tests.
import { encodeFunctionData, decodeFunctionResult, parseAbi, getAddress, toFunctionSelector } from 'viem';
import sim from './sim.json';

export const A = {
  router: '0x10ED43C718714eb63d5aA57B78B54704E256024E', // PancakeSwap V2
  factory: '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73',
  wbnb: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  usdt: '0x55d398326f99059fF775485246999027B3197955',
  zero: '0x0000000000000000000000000000000000000000',
  dead: '0x000000000000000000000000000000000000dEaD',
  sim: '0x5111111111111111111111111111111111111115',
};
const erc20 = parseAbi([
  'function name() view returns (string)', 'function symbol() view returns (string)',
  'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)', 'function owner() view returns (address)',
]);
const dex = parseAbi([
  'function getPair(address,address) view returns (address)',
  'function getAmountsOut(uint256,address[]) view returns (uint256[])',
  'function getReserves() view returns (uint112,uint112,uint32)',
  'function token0() view returns (address)',
]);

async function read(rpc, to, abi, functionName, args = []) {
  const data = encodeFunctionData({ abi, functionName, args });
  const result = await rpc('eth_call', [{ to, data }, 'latest']);
  return decodeFunctionResult({ abi, functionName, data: result });
}
// A contract that lacks a function answers with a revert; that is an answer, not an outage.
const maybe = (p) => p.catch((e) => { if (e.network) throw e; return null; });

export async function findMarket(rpc, token) {
  const quotes = [A.wbnb, A.usdt];
  const pairs = await Promise.all(quotes.map((q) => read(rpc, A.factory, dex, 'getPair', [token, q])));
  for (const [i, quote] of quotes.entries()) {
    const pair = pairs[i];
    if (pair === A.zero) continue;
    const [[r0, r1], t0] = await Promise.all([read(rpc, pair, dex, 'getReserves'), read(rpc, pair, dex, 'token0')]);
    const quoteReserve = t0.toLowerCase() === quote.toLowerCase() ? r0 : r1;
    if (quoteReserve === 0n) continue;
    const buy = quote === A.wbnb ? [A.wbnb, token] : [A.wbnb, A.usdt, token];
    return { pair, quote, quoteReserve, buy, sell: [...buy].reverse() };
  }
  return null;
}

export async function bnbPrice(rpc) {
  const out = await read(rpc, A.router, dex, 'getAmountsOut', [10n ** 18n, [A.wbnb, A.usdt]]);
  return Number(out[1]) / 1e18;
}

export async function simulateExit(rpc, market, usd, price) {
  const value = BigInt(Math.round((usd / price) * 1e18));
  const data = encodeFunctionData({ abi: sim.abi, functionName: 'run', args: [A.router, market.buy, market.sell] });
  let result;
  try {
    result = await rpc('eth_call', [
      { from: A.sim.replace(/5$/, '6'), to: A.sim, data, value: '0x' + value.toString(16), gas: '0x2dc6c0' },
      'latest',
      { [A.sim]: { code: sim.code }, [A.sim.replace(/5$/, '6')]: { balance: '0x' + (value * 2n).toString(16) } },
    ]);
  } catch (e) {
    if (e.network) throw e;
    return { ran: false, reason: e.message };
  }
  const [stage, quotedTokens, gotTokens, , gotBack] = decodeFunctionResult({ abi: sim.abi, functionName: 'run', data: result });
  const tax = (got, quoted) => quoted === 0n ? 0 : Math.max(0, 1 - Number((got * 1000000n) / quoted) / 1e6);
  const back = (Number(gotBack) / 1e18) * price;
  return {
    ran: true, stage, usdIn: usd, usdBack: back,
    loss: stage === 0 ? 1 - back / usd : null,
    buyTax: stage === 1 ? null : tax(gotTokens, quotedTokens),
  };
}

const TRAPS = [
  ['mint', 'Supply can grow', ['mint(uint256)', 'mint(address,uint256)']],
  ['block', 'Wallets can be blocked', ['blacklist(address)', 'addBlackList(address)', 'setBlacklist(address,bool)', 'blacklistAddress(address,bool)', 'setBot(address,bool)', 'setBots(address[],bool)']],
  ['pause', 'Trading can be paused', ['pause()', 'setTradingEnabled(bool)', 'setTrading(bool)', 'setSwapEnabled(bool)']],
  ['fee', 'Tax can be changed', ['setFee(uint256)', 'setFees(uint256,uint256)', 'setTaxFeePercent(uint256)', 'setSellFee(uint256)', 'setTax(uint256)', 'updateSellFees(uint256,uint256,uint256)']],
  ['limit', 'Trade size can be capped', ['setMaxTxAmount(uint256)', 'setMaxTxPercent(uint256)', 'setMaxWalletSize(uint256)']],
];
const PROXY_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

export function scanCode(code) {
  const hex = code.toLowerCase();
  // Public functions appear in the dispatcher as PUSH4 (0x63) followed by their selector.
  return TRAPS.map(([id, label, sigs]) => ({
    id, label, found: sigs.filter((s) => hex.includes('63' + toFunctionSelector(s).slice(2))),
  }));
}

export async function inspect(rpc, address, usd, onStep = () => {}) {
  const token = getAddress(address);
  onStep('Reading the contract');
  const code = await rpc('eth_getCode', [token, 'latest']);
  if (code === '0x') throw new Error('No contract at that address on BNB Smart Chain.');
  const [symbol, supply, name, owner, slot] = await Promise.all([
    ...['symbol', 'totalSupply', 'name', 'owner'].map((f) => maybe(read(rpc, token, erc20, f))),
    rpc('eth_getStorageAt', [token, PROXY_SLOT, 'latest']),
  ]);
  if (supply === null) throw new Error('That contract is not a token.');
  const proxy = slot !== '0x' && BigInt(slot) !== 0n;
  const scanned = proxy ? await rpc('eth_getCode', ['0x' + slot.slice(-40), 'latest']) : code;
  const share = async (holder) => Number(((await read(rpc, token, erc20, 'balanceOf', [holder])) * 10000n) / (supply || 1n)) / 10000;
  const renounced = owner === null || owner === A.zero || owner.toLowerCase() === A.dead.toLowerCase();
  const ownerShare = renounced ? 0 : await share(owner);

  onStep('Finding where it trades');
  const market = await findMarket(rpc, token);
  const report = { token, name, symbol, owner, renounced, ownerShare, proxy, traps: scanCode(scanned), market: null, exit: null, at: Date.now() };
  if (!market) return report;

  const [price, lpSupply, dead, zero] = await Promise.all([
    bnbPrice(rpc), read(rpc, market.pair, erc20, 'totalSupply'),
    read(rpc, market.pair, erc20, 'balanceOf', [A.dead]), read(rpc, market.pair, erc20, 'balanceOf', [A.zero]),
  ]);
  const burned = dead + zero;
  report.market = {
    pair: market.pair,
    quote: market.quote === A.wbnb ? 'BNB' : 'USDT',
    liquidityUsd: (Number(market.quoteReserve) / 1e18) * 2 * (market.quote === A.wbnb ? price : 1),
    lpBurned: lpSupply === 0n ? 0 : Number((burned * 10000n) / lpSupply) / 10000,
  };
  onStep('Buying and selling it in a dry run');
  report.exit = await simulateExit(rpc, market, usd, price);
  return report;
}

/** Turn a report into plain findings, worst first. */
export function findings(r) {
  const out = [];
  const add = (level, title, detail) => out.push({ level, title, detail });
  const pct = (x) => (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';
  if (!r.market) add('bad', 'No PancakeSwap V2 market', 'No BNB or USDT pool was found, so an exit could not be tested. It may trade elsewhere.');
  else if (r.exit && r.exit.ran) {
    if (r.exit.stage === 3 || r.exit.stage === 2) add('bad', 'Selling failed in the dry run', 'The buy worked but the sell was rejected. This is how honeypots behave.');
    else if (r.exit.stage === 1) add('warn', 'Buying failed in the dry run', 'Trading may be closed, or the token blocks contracts.');
    else if (r.exit.loss > 0.15) add('bad', `You would lose ${pct(r.exit.loss)} on the round trip`, 'Taxes and thin liquidity, measured by buying and selling in one dry run.');
    else if (r.exit.loss > 0.05) add('warn', `The round trip costs ${pct(r.exit.loss)}`, 'More than a typical pool fee.');
    else add('ok', 'You can sell what you buy', `The round trip costs ${pct(r.exit.loss)}.`);
  } else add('warn', 'The dry run could not be completed', (r.exit && r.exit.reason) || 'The node did not return a result.');
  if (r.market) {
    if (r.market.liquidityUsd < 20000) add('bad', 'Very thin liquidity', `About $${Math.round(r.market.liquidityUsd).toLocaleString('en-US')} in the pool.`);
    if (r.market.lpBurned < 0.5) add('warn', 'Pool tokens are mostly not burned', `${pct(r.market.lpBurned)} burned. The rest may be locked elsewhere or withdrawable; this check does not see lockers.`);
    else add('ok', 'Most pool tokens are burned', `${pct(r.market.lpBurned)} can never be withdrawn.`);
  }
  if (r.proxy) add('warn', 'The code can be replaced', 'This is an upgradeable proxy.');
  const found = r.traps.filter((t) => t.found.length);
  for (const t of found) add(r.renounced && !r.proxy ? 'note' : 'warn', t.label, `Function ${[...new Set(t.found.map((s) => s.split('(')[0]))].join(', ')} exists${r.renounced ? '; ownership is given up, though other roles may remain' : ' and the contract has an owner'}.`);
  if (!found.length) add('ok', 'No common trap functions found', 'A scan of known function names. It cannot prove the code is safe.');
  if (r.renounced) add('note', 'No owner reported', 'owner() is empty or missing.');
  else if (r.ownerShare > 0.05) add('warn', `The owner holds ${pct(r.ownerShare)} of supply`, 'One wallet could move the price.');
  const rank = { bad: 0, warn: 1, note: 2, ok: 3 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

export function changes(before, after) {
  const out = [];
  if (!before) return out;
  if (before.market && after.market) {
    const d = after.market.liquidityUsd / (before.market.liquidityUsd || 1) - 1;
    if (Math.abs(d) > 0.2) out.push(`Liquidity ${d > 0 ? 'up' : 'down'} ${Math.round(Math.abs(d) * 100)}%`);
  }
  if (before.exit?.ran && after.exit?.ran) {
    if (before.exit.stage === 0 && after.exit.stage !== 0) out.push('The dry-run sell or buy now fails');
    else if (before.exit.loss !== null && after.exit.loss !== null && after.exit.loss - before.exit.loss > 0.03) out.push('Getting out costs more than before');
  }
  if (before.owner !== after.owner) out.push('The owner changed');
  return out;
}

/** What a wallet holds and what PancakeSwap would quote for parts of it, before any token tax. */
export async function position(rpc, token, wallet) {
  const holder = getAddress(wallet);
  const balance = await read(rpc, token, erc20, 'balanceOf', [holder]);
  const decimals = Number(await maybe(read(rpc, token, erc20, 'decimals')) ?? 18);
  const market = await findMarket(rpc, token);
  const quotes = [];
  if (balance > 0n && market) {
    const price = await bnbPrice(rpc);
    for (const part of [25, 50, 100]) {
      const out = await maybe(read(rpc, A.router, dex, 'getAmountsOut', [(balance * BigInt(part)) / 100n, market.sell]));
      quotes.push({ part, usd: out ? (Number(out[out.length - 1]) / 1e18) * price : null });
    }
  }
  return { qty: Number(balance) / 10 ** decimals, quotes };
}
