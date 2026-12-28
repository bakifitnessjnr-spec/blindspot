// The only file that touches the network. Everything goes through the Nym
// mixnet; there is deliberately no direct fallback.
// The Nym client is large, so it is fetched after the page is already usable.
let nym;
const load = () => (nym ||= import('@nymproject/mix-fetch').catch((e) => { nym = null; throw e; }));

export const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
export const log = [];
const listeners = new Set();
export const onTraffic = (f) => listeners.add(f);
const emit = () => listeners.forEach((f) => f(log));

let tunnel;
export function connect() {
  tunnel ||= load().then((m) => m.setupMixTunnel()).catch((e) => { tunnel = null; throw Object.assign(new Error('Could not connect to the Nym network. ' + (e?.message || e)), { network: true }); });
  return tunnel;
}

export async function privateFetch(url, init, what, limit = 45000) {
  await connect();
  const entry = { host: new URL(url).host, what, ms: null, ok: null };
  log.push(entry); emit();
  const start = performance.now();
  try {
    const res = await Promise.race([
      load().then((m) => m.mixFetch(url, init)),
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

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
export const WAITS = [3000, 8000];

/** A read from a market data service. Mixnet exits are shared, so a refusal is often gone a few seconds later. */
async function marketFetch(url, what) {
  for (let attempt = 0; ; attempt++) {
    let why;
    try {
      const res = await privateFetch(url, { headers: { Accept: 'application/json' } }, attempt ? `${what}, try ${attempt + 1}` : what, 30000);
      if (res.ok) return await res.json();
      why = res.status === 429 ? 'it is rate limiting this mixnet exit' : `it answered ${res.status}`;
      if (res.status === 404) attempt = WAITS.length;
    } catch (e) {
      why = /timed out/.test(e.message) ? 'it timed out' : 'the request did not get through';
    }
    if (attempt >= WAITS.length) throw new Error(`${new URL(url).host}: ${why}.`);
    await pause(WAITS[attempt]);
  }
}
export const market = (path, what) => marketFetch('https://api.geckoterminal.com/api/v2/networks/bsc' + path, what);
/** Second source for pool size and price when the first one does not serve us. */
export const backupPools = (token) => marketFetch('https://api.dexscreener.com/token-pairs/v1/bsc/' + token, 'pools, backup source');

/** Ask the same "what is my IP" page directly and through the mixnet. */
export async function proveRoute() {
  const url = 'https://www.cloudflare.com/cdn-cgi/trace';
  const ip = (t) => t.match(/^ip=(.+)$/m)?.[1];
  const mixed = ip(await (await privateFetch(url, undefined, 'routing proof')).text());
  const direct = ip(await (await fetch(url)).text()); // the one deliberate direct request
  return { direct, mixed };
}

/** Try the thing the app must never do, and report whether the browser refused it. */
export async function tryBypass() {
  let byPolicy = false;
  const seen = (e) => { if (e.blockedURI.startsWith(new URL(RPCS[0]).origin)) byPolicy = true; };
  document.addEventListener('securitypolicyviolation', seen);
  try {
    await fetch(RPCS[0], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) });
    return false;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
    return byPolicy;
  } finally {
    document.removeEventListener('securitypolicyviolation', seen);
  }
}
