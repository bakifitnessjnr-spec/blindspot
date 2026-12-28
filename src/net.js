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

export async function privateFetch(url, init, what) {
  await connect();
  const entry = { host: new URL(url).host, what, ms: null, ok: null };
  log.push(entry); emit();
  const start = performance.now();
  try {
    const res = await Promise.race([
      mixFetch(url, init),
      new Promise((_, no) => setTimeout(() => no(new Error('timed out after 45 s')), 45000)),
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

let id = 0;
let node = 0;
export async function rpc(method, params) {
  let last;
  for (let i = 0; i < RPCS.length; i++) {
    try {
      const res = await privateFetch(RPCS[node], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }, method);
      if (!res.ok) throw Object.assign(new Error(`${RPCS[node]} answered ${res.status}`), { network: true });
      const body = await res.json();
      if (body.error) throw new Error(body.error.message);
      return body.result;
    } catch (e) {
      if (!e.network) throw e;
      last = e; node = (node + 1) % RPCS.length;
    }
  }
  throw last;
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
