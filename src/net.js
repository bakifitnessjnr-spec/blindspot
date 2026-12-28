// The only file that touches the network. Everything goes through the Nym
// mixnet; there is deliberately no direct fallback.
import { setupMixTunnel, mixFetch } from '@nymproject/mix-fetch';

export const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
export const log = [];
const listeners = new Set();
export const onTraffic = (f) => listeners.add(f);
const emit = () => listeners.forEach((f) => f(log));

let tunnel;
export function connect() {
  tunnel ||= setupMixTunnel().catch((e) => { tunnel = null; throw Object.assign(new Error('Could not connect to the Nym network. ' + (e?.message || e)), { network: true }); });
  return tunnel;
}

export async function privateFetch(url, init, what, limit = 45000) {
  await connect();
  const entry = { host: new URL(url).host, what, ms: null, ok: null };
  log.push(entry); emit();
  const start = performance.now();
  try {
    const res = await Promise.race([
      mixFetch(url, init),
      new Promise((_, no) => setTimeout(() => no(new Error(`timed out after ${limit / 1000} s`)), limit)),
    ]);
    entry.ok = res.ok;
    return res;
  } catch (e) {
    entry.ok = false;
    throw Object.assign(new Error(`${entry.host} did not answer through the mixnet (${e?.message || e}).`), { network: true });
  } finally {
    entry.ms = Math.round(performance.now() - start); emit();
  }
}

// A revert is an answer about the contract. Anything else means this node did not serve us.
const REVERT = /revert|invalid opcode|out of gas|invalid jump/i;
let id = 0;
let node = 0;

/** One POST for one or many calls, moving to the other node if this one does not serve it. */
async function send(calls, first) {
  let last;
  for (let i = 0; i < RPCS.length; i++) {
    const at = (first + i) % RPCS.length;
    try {
      const body = calls.map((c) => ({ jsonrpc: '2.0', id: c.id, method: c.method, params: c.params }));
      const what = calls.length > 1 ? `${calls.length} contract reads` : calls[0].method;
      const res = await privateFetch(RPCS[at], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body.length > 1 ? body : body[0]) }, what, 25000);
      if (!res.ok) throw new Error(`${RPCS[at]} answered ${res.status}`);
      const answers = [await res.json()].flat();
      const matched = calls.map((c) => answers.find((a) => a.id === c.id));
      const refused = matched.find((a) => !a || (a.error && !REVERT.test(a.error.message)));
      if (refused !== undefined || matched.includes(undefined)) throw new Error(refused?.error?.message || `${RPCS[at]} sent an incomplete answer`);
      node = at;
      matched.forEach((a, n) => (a.error ? calls[n].no(new Error(a.error.message)) : calls[n].yes(a.result)));
      return;
    } catch (e) {
      last = Object.assign(e, { network: true });
    }
  }
  calls.forEach((c) => c.no(last));
}

// Calls made in the same tick travel together, which saves a mixnet round trip for each.
let queue = [];
export function rpc(method, params) {
  return new Promise((yes, no) => {
    const call = { id: ++id, method, params, yes, no };
    // The dry run (with a state override) goes alone, to the node that serves it reliably.
    if (params.length > 2) { send([call], 1); return; }
    if (queue.push(call) === 1) queueMicrotask(() => { const calls = queue; queue = []; send(calls, node); });
  });
}

export async function market(path, what) {
  const res = await privateFetch('https://api.geckoterminal.com/api/v2/networks/bsc' + path, { headers: { Accept: 'application/json' } }, what);
  if (!res.ok) throw new Error(res.status === 429 ? 'GeckoTerminal is rate limiting this exit. Try again in a minute.' : `GeckoTerminal answered ${res.status}`);
  return res.json();
}

/** Ask the same "what is my IP" page directly and through the mixnet. */
export async function proveRoute() {
  const url = 'https://www.cloudflare.com/cdn-cgi/trace';
  const ip = (t) => t.match(/^ip=(.+)$/m)?.[1];
  const mixed = ip(await (await privateFetch(url, undefined, 'routing proof')).text());
  const direct = ip(await (await fetch(url)).text()); // the one deliberate direct request
  return { direct, mixed };
}
