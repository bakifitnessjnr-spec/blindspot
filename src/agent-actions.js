// The actions the agent page offers its model. All chain and market lookups go through
// net.js, so they travel over the Nym mixnet exactly as in the main app.
import { inspect, findings } from './chain.js';
import { loadMarket, screenNewPools } from './market.js';
import { marketSignals, verdict } from './signals.js';
import { rpc, connect, market, backupPools, log } from './net.js';

let last = null;

function node(tag, text, className) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (className) n.className = className;
  return n;
}
// Token names come from strangers, so everything goes into the page as text.
function show(title, lines) {
  const box = document.querySelector('#result');
  if (!box) return;
  const list = node('ul');
  for (const l of lines) list.append(node('li', l.text, l.level));
  box.replaceChildren(node('h2', title), list);
  box.hidden = false;
}

async function checkToken({ address, tradeUsd = 500 }) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return { ok: false, field: 'address', reason: 'That is not a BNB Smart Chain address: it needs 0x and 40 hex characters.' };
  await connect();
  let report;
  try {
    report = await inspect(rpc, address, tradeUsd);
  } catch (e) {
    // A wrong address is an answer; an outage is reported as unknown by the runtime.
    if (e.network) throw e;
    return { ok: false, field: 'address', reason: e.message };
  }
  const m = await loadMarket(market, report.token, backupPools);
  const rank = { bad: 0, warn: 1, note: 2, ok: 3 };
  const list = [...findings(report), ...marketSignals(m, tradeUsd, report.at)].sort((a, b) => rank[a.level] - rank[b.level]);
  const call = verdict(list);
  last = {
    token: report.token,
    symbol: report.symbol,
    name: report.name,
    tradeSizeUsd: tradeUsd,
    call: call.call,
    why: call.why,
    confidence: call.confidence,
    checkedAt: new Date(report.at).toISOString(),
    findings: list.map(({ level, title, detail, rule }) => ({ level, title, detail, ...(rule ? { rule } : {}) })),
    limits: 'PancakeSwap V2 pools against BNB or USDT only. Trap scan matches known function names. LP lockers are not detected.',
  };
  show(`${report.symbol || report.token}: ${call.call}`, list.map((f) => ({ level: f.level, text: `${f.title}. ${f.detail}` })));
  return last;
}

// Each chat message gets 90 seconds, and a lookup through the mixnet can use most of
// that. A slow check carries on after the answer, and the report lands on the page.
export const ANSWER_WITHIN = 40000;
let running = null;

async function checkWithinLimit(args) {
  const key = `${args.address}:${args.tradeUsd ?? ''}`.toLowerCase();
  if (running?.key !== key) {
    const job = { key, address: args.address, failed: null };
    job.done = checkToken(args)
      .catch((e) => { job.failed = e.message; throw e; })
      .finally(() => { if (running === job && !job.failed) running = null; });
    job.done.catch(() => {});
    running = job;
  }
  const job = running;
  let timer;
  const late = new Promise((yes) => { timer = setTimeout(() => yes({ ok: true, stillChecking: job.address, note: 'No result yet. The report will appear on the page when the lookup finishes. Tell the visitor to ask again in a minute. Say nothing about the token until then.' }), ANSWER_WITHIN); });
  try {
    return await Promise.race([job.done, late]);
  } catch (e) {
    if (running === job) running = null;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function lastCheck() {
  if (running?.failed) {
    const { address, failed } = running;
    running = null;
    return { report: last, failedCheck: { address, reason: failed } };
  }
  return { report: last, ...(running ? { stillChecking: running.address } : {}) };
}

async function newPools() {
  await connect();
  const rows = screenNewPools(await market('/new_pools', 'new pools')).slice(0, 15)
    .map((p) => ({ name: p.name, token: p.token, liquidityUsd: Math.round(p.reserve), buys: p.buys, sells: p.sells, setAsideBecause: p.reasons }));
  show('New pools', rows.map((p) => ({ level: p.setAsideBecause.length ? 'note' : 'ok', text: `${p.name}: $${p.liquidityUsd.toLocaleString('en-US')} liquidity${p.setAsideBecause.length ? ', set aside (' + p.setAsideBecause.join(', ') + ')' : ', passed basic tests'}` })));
  return { pools: rows, note: 'Passing only means a pool cleared basic tests. Run a token check before trusting one.' };
}

function privacyFacts() {
  return {
    throughTheNymMixnet: 'Every BNB Chain and market data lookup. The data providers do not see the visitor\u2019s IP address. They do see which token is asked about.',
    notThroughTheMixnet: 'Chat messages and tool results do not use the mixnet. By default they go through this site\u2019s relay, hosted on Netlify, to the AI provider Groq. The relay sees the visitor\u2019s IP address, questions, token addresses and check results. Groq sees the questions, token addresses and check results. The visitor needs no API key.',
    moreSecretive: 'For a check that no AI provider sees, use the main Blindspot checker, which has no AI in it.',
    lookupsThisVisit: log.map(({ host, what, ok }) => ({ host, what, ok })).slice(-30),
  };
}

export function registerActions(actions) {
  // Join the mixnet as the page opens, so the first question does not pay for it.
  // Nothing about the visitor's question is sent by connecting.
  connect().catch(() => {});
  const none = { type: 'object', properties: {}, additionalProperties: false };
  actions.register({
    name: 'check_token', effect: 'write', timeoutMs: 180000,
    description: 'Check a BNB Smart Chain token: dry-run buy and sell, contract traps and market signals, looked up over the Nym mixnet. Shows the report on the page. If it answers stillChecking, no result exists yet. Call it when the visitor gives a token address. Signs and spends nothing.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['address'], properties: {
      address: { type: 'string', minLength: 42, maxLength: 42, description: 'Token contract address from the visitor or from website_screen_new_pools.' },
      tradeUsd: { type: 'number', minimum: 10, maximum: 100000, description: 'Trade size in US dollars. Leave out unless the visitor gave one (default 500).' },
    } },
    execute: checkWithinLimit,
  });
  actions.register({
    name: 'screen_new_pools', effect: 'write', timeoutMs: 180000,
    description: 'List the newest BNB Smart Chain pools with basic screening, and show them on the page. Call it when the visitor asks about new tokens or pools.',
    inputSchema: none, execute: newPools,
  });
  actions.register({
    name: 'get_last_check', effect: 'read',
    description: 'Return the last token report made during this visit, or none. Call it for follow-up questions, since earlier tool results are not kept.',
    inputSchema: none, execute: lastCheck,
  });
  actions.register({
    name: 'get_privacy_facts', effect: 'read',
    description: 'What stays private on this page and what does not, and the lookups made this visit. Call it for any question about privacy.',
    inputSchema: none, execute: privacyFacts,
  });
}
