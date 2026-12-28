// The routing report. It is a separate page because it sends direct requests on purpose,
// which the app itself is not allowed to do.
import { connect, privateFetch, proveRoute, RPCS } from './net.js';

const TOKEN = '0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82';
const gecko = `https://api.geckoterminal.com/api/v2/networks/bsc/tokens/${TOKEN}`;
const block = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) };
const get = { headers: { Accept: 'application/json' } };
const FLOWS = [
  ['BNB Chain node (bnbchain.org)', RPCS[0], block],
  ['BNB Chain node (publicnode.com)', RPCS[1], block],
  ['Pools from GeckoTerminal', `${gecko}/pools`, get],
  ['Pools from DexScreener', `https://api.dexscreener.com/token-pairs/v1/bsc/${TOKEN}`, get],
  ['Token details from GeckoTerminal', `${gecko}/info`, get],
];
const TRIES = 3;
const $ = (s) => document.querySelector(s);

async function time(run) {
  const start = performance.now();
  try {
    const res = await run();
    if (!res.ok) return null;
    await res.text();
    return performance.now() - start;
  } catch { return null; }
}
const median = (list) => {
  const good = list.filter((x) => x !== null).sort((a, b) => a - b);
  if (!good.length) return null;
  const mid = good.length >> 1;
  return good.length % 2 ? good[mid] : (good[mid - 1] + good[mid]) / 2;
};
const show = (ms, list) => (ms === null ? 'failed' : `${Math.round(ms).toLocaleString('en-US')} ms` + (list.includes(null) ? ` (${list.filter((x) => x === null).length} of ${TRIES} failed)` : ''));
function row(cells, tag = 'td') {
  const tr = document.createElement('tr');
  for (const c of cells) { const td = document.createElement(tag); td.textContent = c; tr.append(td); }
  return tr;
}

$('#run').addEventListener('click', async () => {
  const button = $('#run'), progress = $('#progress'), table = $('#times');
  button.disabled = true;
  table.replaceChildren();
  $('#text').hidden = true;
  try {
    progress.textContent = 'Connecting to the mixnet';
    await connect();
    progress.textContent = 'Comparing addresses';
    let ips;
    try {
      const { direct, mixed } = await proveRoute();
      ips = `Source address seen by an echo service. Direct: ${direct}. Through the mixnet: ${mixed}.`;
    } catch (e) { ips = `The address comparison did not complete. ${e.message}`; }
    table.append(row(['Flow', 'Direct', 'Through the mixnet'], 'th'));
    const lines = [ips, `Median of ${TRIES} tries, ${new Date().toISOString()}`];
    for (const [name, url, init] of FLOWS) {
      progress.textContent = `Timing: ${name}`;
      const direct = [], mixed = [];
      for (let i = 0; i < TRIES; i++) {
        direct.push(await time(() => fetch(url, { ...init, cache: 'no-store' })));
        mixed.push(await time(() => privateFetch(url, init, name, 45000)));
      }
      const cells = [name, show(median(direct), direct), show(median(mixed), mixed)];
      table.append(row(cells));
      lines.push(`${cells[0]}: direct ${cells[1]}, mixnet ${cells[2]}`);
    }
    progress.textContent = ips;
    const text = $('#text');
    text.value = lines.join('\n');
    text.hidden = false;
  } catch (e) {
    progress.textContent = e.message;
  } finally {
    button.disabled = false;
  }
});
