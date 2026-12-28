import { inspect, findings, changes, position, simulateExit, findMarket, bnbPrice } from './chain.js';
import { loadMarket, candles, screenNewPools } from './market.js';
import { marketSignals, verdict, wallets, repeatWallets } from './signals.js';
import { gains, csv, caseFile, replay } from './records.js';
import { drawCandles, fmtPrice } from './chart.js';
import { rpc, connect, market, backupPools, proveRoute, tryBypass, onTraffic } from './net.js';

const $ = (s) => document.querySelector(s);
// Token names and error text come from strangers, so everything goes in as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return node;
}
// replaceChildren would print "false" or "null" for a skipped part, so drop those first.
const fill = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));
const btn = (text, onclick, props = {}) => el('button', { type: 'button', textContent: text, onclick, ...props });
const money = (n) => '$' + n.toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 });
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const WORD = { bad: 'Danger', warn: 'Caution', note: 'Note', ok: 'Good' };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const memory = {};
const load = (key, fallback = []) => { try { return JSON.parse(localStorage.getItem('blindspot.' + key)) ?? memory[key] ?? fallback; } catch { return memory[key] ?? fallback; } };
const save = (key, value) => { memory[key] = value; try { localStorage.setItem('blindspot.' + key, JSON.stringify(value)); } catch {} };

let busy = false;
const lockable = () => document.querySelectorAll('#go,#prove,#all,#scan,.net');
function setBusy(on, label) {
  busy = on;
  document.body.classList.toggle('busy', on);
  for (const b of lockable()) b.disabled = on;
  $('#go').textContent = on ? label : 'Check token';
}
const step = (label) => { $('#go').textContent = label; };
function fail(e) { const m = $('#message'); m.textContent = e.message || String(e); m.hidden = false; m.scrollIntoView({ block: 'nearest' }); }

async function ensureConnected() {
  if ($('#status').className !== 'on') $('#status').textContent = 'Connecting to the mixnet, usually 15 to 30 seconds';
  try { await connect(); } catch (e) { $('#status').textContent = 'Not connected to the mixnet'; throw e; }
  $('#status').textContent = 'Connected through Nym'; $('#status').className = 'on';
}
/** One network job at a time. */
async function job(label, work) {
  if (busy) return;
  $('#message').hidden = true;
  setBusy(true, label);
  try { await ensureConnected(); await work(); } catch (e) { fail(e); }
  setBusy(false);
}

// ---------- pages ----------
const PAGES = ['home', 'check', 'chart', 'traders', 'position', 'case', 'watch', 'pools', 'records', 'privacy'];
const TOKEN_PAGES = ['check', 'chart', 'traders', 'position', 'case'];
const page = () => (PAGES.includes(location.hash.slice(2)) ? location.hash.slice(2) : 'home');
const go = (name) => { if (page() === name) route(); else location.hash = '#/' + name; };
let redraw = () => {}, latest = null;

function route() {
  const name = page();
  for (const a of document.querySelectorAll('nav a')) {
    a.toggleAttribute('aria-current', a.hash === '#/' + name);
    if (a.hash === '#/' + name) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  for (const p of PAGES) $('#v-' + p).hidden = p !== name;
  const slot = $('#v-' + name + ' .slot');
  if (slot) slot.append($('#ask'));
  document.title = `${$('nav a[aria-current]').textContent.trim()} · Blindspot`;
  scrollTo(0, 0);
  if (name === 'chart') redraw(); // a hidden canvas has no size, so draw once it is on screen
  if (name === 'watch') renderWatch();
  if (name === 'home') renderHome();
}

function renderHome() {
  const box = $('#summary'), list = load('watch');
  fill(box,
    latest && el('a', { className: 'card latest', href: '#/check' }, el('strong', { textContent: `Last check: ${latest.report.symbol || short(latest.report.token)}` }), el('span', { className: 'call ' + latest.call.level, textContent: latest.call.call })),
    list.length > 0 && el('a', { className: 'card latest', href: '#/watch' }, el('strong', { textContent: 'Watching' }),
      ...list.slice(0, 4).map((w) => el('span', { textContent: `${w.symbol || short(w.token)}: ${w.price ? fmtPrice(w.price) : 'no price'}, ${w.call?.call || 'not checked'}` }))));
}

// ---------- checking ----------
async function fullCheck(address, usd) {
  const report = await inspect(rpc, address, usd, step);
  step('Reading trades and price history');
  const m = await loadMarket(market, report.token, backupPools);
  report.ladder = [];
  if (report.market && report.exit?.ran) {
    step('Testing smaller and larger trades');
    const found = await findMarket(rpc, report.token), price = await bnbPrice(rpc);
    for (const size of [usd / 2, usd * 3]) {
      const x = await simulateExit(rpc, found, size, price);
      if (x.ran) report.ladder.push(x);
    }
    report.ladder = [...report.ladder, report.exit].sort((a, b) => a.usdIn - b.usdIn);
  }
  return assess(report, m, usd);
}

function assess(report, m, usd) {
  const list = [...findings(report), ...marketSignals(m, usd, report.at)];
  const rank = { bad: 0, warn: 1, note: 2, ok: 3 };
  list.sort((a, b) => rank[a.level] - rank[b.level]);
  return { report, m, list, usd, call: verdict(list) };
}

function snapshot(c, before) {
  const top = c.m.trades ? wallets(c.m.trades).slice(0, 25).map(({ address, bought, sold }) => ({ address, bought, sold })) : before?.top || [];
  const price = c.m.main?.price ?? before?.price ?? null;
  const high = Math.max(before?.high || 0, price || 0) || null;
  const changed = before ? changes(before, c.report) : [];
  if (before && before.call?.level !== c.call.level) changed.push(`Call is now: ${c.call.call}`);
  const dropAt = Number($('#drop').value) / 100;
  if (price && high && price <= high * (1 - dropAt)) changed.push(`Price is ${Math.round((1 - price / high) * 100)}% below its high since you started watching`);
  return { ...c.report, call: c.call, candles: (c.m.candles || []).slice(-48), price, high, start: before?.start || price, top, changed };
}

function keep(c) {
  const list = load('watch');
  const i = list.findIndex((w) => w.token === c.report.token);
  if (i < 0) return null;
  list[i] = snapshot(c, list[i]); save('watch', list); renderWatch();
  return list[i];
}

const check = (address, usd) => job('Connecting', async () => {
  const stay = TOKEN_PAGES.includes(page()) ? page() : 'check';
  go(stay);
  for (const a of ['report', 'chartpage', 'traderspage', 'positionpage', 'casepage']) $('#' + a).hidden = true;
  const c = await fullCheck(address, usd);
  latest = c; render(c); keep(c);
});

function countUp(node, to) {
  node.textContent = money(to);
  // Hidden tabs get few or no frames, and a half-counted figure would be a wrong one.
  if (still() || document.hidden) return;
  let done = false;
  const t0 = performance.now();
  const tick = (now) => { if (done) return; const k = Math.min(1, (now - t0) / 800); node.textContent = money(Math.round(to * (1 - (1 - k) ** 3) * 100) / 100); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  setTimeout(() => { done = true; node.textContent = money(to); }, 900);
}

const retry = (c) => job('Fetching the missing data', async () => {
  const m = await loadMarket(market, c.report.token, backupPools, c.m);
  latest = assess(c.report, m, c.usd); render(latest); keep(latest);
});

function render(c) {
  const { report: r, m, list, call } = c, out = $('#report'), x = r.exit;
  const got = el('b');
  const sold = x?.ran && x.stage === 0;
  if (!sold) got.textContent = !r.market ? 'No market' : x?.ran ? 'No exit' : 'Untested';
  const chartBox = el('div'), rows = el('ul', { className: 'findings' });
  list.forEach((f, i) => {
    const how = f.rule && el('details', {}, el('summary', { textContent: 'How do we know?' }), el('div', { textContent: f.rule }),
      ...(f.level === 'ok' ? [] : f.evidence.slice(0, 6)).map((a) => el('a', { href: 'https://bscscan.com/address/' + encodeURIComponent(a), target: '_blank', rel: 'noreferrer noopener', textContent: short(a) })));
    const li = el('li', { className: f.level }, el('span', { textContent: WORD[f.level] }), el('div', { textContent: f.title }), el('small', { textContent: f.detail }), how);
    li.style.setProperty('--i', i);
    rows.append(li);
  });
  const safe = r.ladder.filter((l) => l.stage === 0 && l.loss < 0.05).pop();
  const watched = load('watch').some((w) => w.token === r.token);
  const watch = btn(watched ? 'Watching' : 'Watch this token', () => {
    const now = load('watch');
    if (!now.some((w) => w.token === r.token)) save('watch', [...now, snapshot(c)]);
    watch.textContent = 'Watching'; watch.disabled = true; renderWatch();
  }, { disabled: watched });
  const note = el('textarea', { placeholder: 'Your notes go into the case file' });
  note.setAttribute('aria-label', 'Analyst notes');
  const download = btn('Save case file', () => {
    const a = el('a', { href: URL.createObjectURL(new Blob([caseFile(r, list, call, note.value)], { type: 'text/plain' })), download: `blindspot-${(r.symbol || 'token').replace(/[^\w-]/g, '')}.txt` });
    a.click(); URL.revokeObjectURL(a.href);
  });

  const head = () => el('div', {}, el('h2', { textContent: `${r.name || 'Unnamed token'}${r.symbol ? ` (${r.symbol})` : ''}` }), el('div', { className: 'addr', textContent: r.token }));
  const onPage = (id, ...kids) => { const node = $('#' + id); fill(node, head(), ...kids); node.hidden = false; };
  onPage('report',
    el('div', { className: 'call ' + call.level, textContent: call.call }),
    el('div', { className: 'addr', textContent: `${call.why} Confidence: ${call.confidence.toLowerCase()}.` }),
    el('div', { className: 'money' }, got, el('span', { textContent: sold ? `back from a ${money(x.usdIn)} buy and immediate sell` : 'for the dry-run round trip' })),
    r.ladder.length > 1 && el('div', { className: 'ladder' }, ...r.ladder.map((l) => el('div', {}, el('span', { textContent: `${money(l.usdIn)} trade` }), el('b', { textContent: l.stage === 0 ? money(l.usdBack) : 'fails' }), el('span', { textContent: l.stage === 0 ? `${(l.loss * 100).toFixed(1)}% lost` : 'dry run' })))),
    r.ladder.length > 1 && el('p', { textContent: safe ? `Largest tested size losing under 5%: ${money(safe.usdIn)}.` : 'Every tested size lost 5% or more.' }),
    el('div', { className: 'tools' }, watch, el('a', { href: '#/chart', textContent: 'See the block chart' })),
    Object.keys(m.errors || {}).length > 0 && el('div', { className: 'tools' }, el('span', { textContent: 'Some market data did not arrive.' }), btn('Try the missing data again', () => retry(c), { className: 'net primary' })),
    rows);
  onPage('chartpage', chartBox);
  onPage('positionpage', positionBox(r));
  onPage('casepage', note, download);
  onPage('traderspage', tradersBox(m) || el('p', { textContent: 'No recent trades arrived for this token.' }));
  if (sold) countUp(got, x.usdBack);
  redraw = () => {};
  if (m.main) chart(chartBox, m, r.token);
  else chartBox.append(el('p', { textContent: 'No price history arrived for this token.' }));
  if (!m.candles?.length) chartBox.append(btn('Try again', () => retry(c), { className: 'net' }));
}

function chart(box, m, token) {
  const canvas = el('canvas'), readout = el('div', { className: 'readout' }), said = el('div', { className: 'readout' });
  canvas.setAttribute('role', 'img');
  let data = m.candles || [], marker = null;
  const draw = () => {
    canvas.setAttribute('aria-label', data.length ? `Price blocks, ${data.length} periods, last close ${fmtPrice(data[data.length - 1].c)}` : 'No price history');
    readout.textContent = data.length ? `Last close ${fmtPrice(data[data.length - 1].c)}. Point at a block for details.` : 'No price history arrived.';
    drawCandles(canvas, data, { marker, readout });
  };
  const frames = ['5m', '1h', '1d'].map((tf) => btn(tf, () => job('Loading candles', async () => {
    data = await candles(market, m.main.address, token, tf); marker = null; said.textContent = '';
    frames.forEach((b) => b.setAttribute('aria-pressed', b.textContent === tf)); draw();
  }), { className: 'net', ariaPressed: String(tf === '1h') }));
  const pick = el('input', { type: 'number', min: 1, max: 90, value: 15 });
  pick.setAttribute('aria-label', 'Sell after a fall of this percent');
  const run = btn('Replay', () => {
    const hit = replay(data, Number(pick.value) / 100);
    marker = hit?.at ?? null;
    said.textContent = hit ? `Selling after a ${pick.value}% fall from the high would have exited at ${fmtPrice(hit.price)}, ${Math.abs(Math.round(hit.versusHolding * 100))}% ${hit.versusHolding >= 0 ? 'above' : 'below'} where it is now. Ignores fees and slippage.` : `It never fell ${pick.value}% from a high in these candles.`;
    draw();
  });
  redraw = draw;
  box.replaceChildren(el('div', { className: 'tools' }, ...frames), canvas, readout, el('div', { className: 'tools' }, el('span', { textContent: 'What if I had sold on a fall of' }), pick, el('span', { textContent: '%' }), run), said);
  draw();
}

function positionBox(r) {
  const input = el('input', { id: 'wallet', placeholder: '0x… your wallet', className: 'addr' }), cost = el('input', { type: 'number', min: 0, step: 'any', placeholder: 'optional' });
  input.setAttribute('aria-label', 'Wallet address'); cost.setAttribute('aria-label', 'What you paid in USD');
  const result = el('div');
  const go = btn('Show my exit', () => job('Reading balance', async () => {
    const p = await position(rpc, r.token, input.value.trim());
    if (!p.qty) { result.replaceChildren(el('p', { textContent: 'That wallet holds none of this token.' })); return; }
    const all = p.quotes.find((q) => q.part === 100)?.usd;
    const paid = Number(cost.value);
    fill(result, el('p', { textContent: `Holds ${p.qty.toLocaleString('en-US', { maximumFractionDigits: 4 })}. Pool quotes before any token tax:` }),
      el('div', { className: 'ladder' }, ...p.quotes.map((q) => el('div', {}, el('span', { textContent: `Sell ${q.part}%` }), el('b', { textContent: q.usd === null ? 'no quote' : money(q.usd) })))),
      paid > 0 && all !== null && all !== undefined && el('p', { textContent: `Against ${money(paid)} paid, selling all now is a ${all >= paid ? 'gain' : 'loss'} of ${money(Math.abs(all - paid))}.` }));
  }), { className: 'net' });
  return el('div', {}, el('p', { textContent: 'Optional. This sends the address through the mixnet, so the node learns someone asked about this wallet and token together.' }),
    el('div', { className: 'tools' }, input, el('span', { textContent: 'Paid $' }), cost, go), result);
}

function tradersBox(m) {
  if (!m.trades?.length) return null;
  const list = wallets(m.trades).slice(0, 8), detail = el('div');
  const open = (w) => detail.replaceChildren(el('h3', { textContent: `Recent trades by ${short(w.address)}` }), el('div', { className: 'scroll' }, el('table', {},
    ...w.trades.slice(-15).reverse().map((t) => el('tr', {}, el('td', { textContent: new Date(t.time).toLocaleTimeString() }), el('td', { textContent: t.side === 'buy' ? 'Bought' : 'Sold' }), el('td', { className: 'n', textContent: money(t.usd) }),
      el('td', {}, el('a', { href: 'https://bscscan.com/tx/' + encodeURIComponent(t.tx), target: '_blank', rel: 'noreferrer noopener', textContent: 'proof' })))))));
  const max = Math.max(...list.map((w) => w.bought + w.sold)) || 1;
  return el('div', {}, el('div', { className: 'scroll' }, el('table', {},
    el('tr', {}, el('th', { textContent: 'Wallet' }), el('th', { textContent: 'Share' }), el('th', { className: 'n', textContent: 'Bought' }), el('th', { className: 'n', textContent: 'Sold' })),
    ...list.map((w) => {
      const bar = el('div'); bar.style.cssText = `height:10px;background:var(--violet);width:${Math.max(3, ((w.bought + w.sold) / max) * 100)}%`;
      return el('tr', {}, el('td', {}, btn(short(w.address), () => open(w))), el('td', { style: 'width:35%' }, bar), el('td', { className: 'n', textContent: money(w.bought) }), el('td', { className: 'n', textContent: money(w.sold) }));
    }))), detail);
}

// ---------- watching ----------
function renderWatch() {
  const list = load('watch');
  $('#watchcount').textContent = list.length || '';
  if ($('#v-watch').hidden) return;
  const board = $('#board');
  board.replaceChildren(...(list.length ? [] : [el('p', { textContent: 'Nothing yet. Check a token and choose “Watch this token”.' })]));
  for (const w of list) {
    const canvas = el('canvas');
    const move = w.price && w.start ? (w.price / w.start - 1) * 100 : null;
    board.append(el('div', { className: 'mini' }, el('strong', { textContent: w.symbol || short(w.token) }),
      el('div', { className: 'addr', textContent: w.price ? `${fmtPrice(w.price)}, ${move >= 0 ? 'up' : 'down'} ${Math.abs(move).toFixed(1)}% since watching` : 'No price' }),
      el('div', { className: 'call ' + (w.call?.level || 'note'), textContent: w.call?.call || 'Not checked' }), canvas,
      el('p', { className: 'addr', textContent: w.changed?.length ? 'Changed: ' + w.changed.join('. ') : `Checked ${new Date(w.at).toLocaleString()}` }),
      el('div', { className: 'tools' }, btn('Open', () => { $('#address').value = w.token; go('check'); check(w.token, w.exit?.usdIn || 500); }, { className: 'net' }),
        btn('Stop watching', () => { save('watch', load('watch').filter((x) => x.token !== w.token)); renderWatch(); }))));
    drawCandles(canvas, w.candles || []);
  }
  const rep = repeatWallets(list);
  $('#repeat').hidden = !rep.length;
  $('#repeat').replaceChildren(el('h2', { textContent: 'Wallets that keep showing up' }), el('p', { textContent: 'Among the big traders of more than one of your tokens. Net is sales minus buys in the recent window, not profit.' }),
    el('div', { className: 'scroll' }, el('table', {}, ...rep.slice(0, 10).map((e) => el('tr', {}, el('td', { className: 'addr', textContent: short(e.address) }), el('td', { textContent: e.tokens.join(', ') }), el('td', { className: 'n', textContent: 'net ' + money(e.net) }))))));
}

const checkAll = () => job('Checking watched tokens', async () => {
  for (const w of load('watch')) {
    const now = keep(await fullCheck(w.token, w.exit?.usdIn || 500));
    if (now?.changed.length && globalThis.Notification?.permission === 'granted') new Notification(`${now.symbol || short(now.token)} changed`, { body: now.changed.join('. ') });
  }
});

// ---------- new pools ----------
const scan = () => job('Screening', async () => {
  const rows = screenNewPools(await market('/new_pools', 'new pools'));
  const passed = rows.filter((p) => !p.reasons.length), dropped = rows.filter((p) => p.reasons.length);
  const item = (p) => el('li', { className: p.reasons.length ? 'note' : 'ok' }, el('span', { textContent: p.reasons.length ? 'Set aside' : 'Passed' }), el('div', { textContent: p.name }),
    el('small', { textContent: `${money(p.reserve)} liquidity, ${p.buys} buys and ${p.sells} sells this hour, ${p.dex}${p.reasons.length ? '. ' + p.reasons.join(', ') : ''}` }),
    !p.reasons.length && btn('Check it', () => { $('#address').value = p.token; go('check'); check(p.token, 500); }, { className: 'net' }));
  $('#pools').replaceChildren(el('div', { className: 'card' }, el('p', { textContent: `${passed.length} passed, ${dropped.length} set aside. Passing only means it cleared these basic tests.` }), el('ul', { className: 'findings' }, ...[...passed, ...dropped].map(item))));
});

// ---------- trades ----------
function renderGains() {
  const entries = load('trades'), g = gains(entries, Number($('#rate').value) / 100);
  const table = (head, body) => el('div', { className: 'scroll' }, el('table', {}, el('tr', {}, ...head.map((h) => el('th', { textContent: h }))), ...body.map((r) => el('tr', {}, ...r.map((c) => (c instanceof Node ? el('td', {}, c) : el('td', { textContent: c })))))));
  fill($('#gains'), 
    el('div', { className: 'ladder' }, ...[['Net gain or loss', g.net], ['Tax if losses offset gains', g.taxNetting], ['Tax if each gain is taxed alone', g.taxEachGain]].map(([k, v]) => el('div', {}, el('span', { textContent: k }), el('b', { textContent: money(v) })))),
    el('p', { textContent: 'Tax rules differ by country. Both methods are shown; check which applies to you.' + (g.unmatched ? ` ${g.unmatched} sale(s) have no matching purchase and are costed at zero.` : '') }),
    g.holdings.length ? el('h3', { textContent: 'Still held' }) : null,
    g.holdings.length ? table(['Token', 'Quantity', 'Cost'], g.holdings.map((h) => [h.token, String(h.qty), money(h.cost)])) : null,
    entries.length ? el('h3', { textContent: 'Trades' }) : null,
    entries.length ? table(['Date', 'Token', 'Side', 'Quantity', 'USD', ''], entries.map((e, i) => [e.date, e.token, e.side, String(e.qty), money(e.total), btn('Remove', () => { const l = load('trades'); l.splice(i, 1); save('trades', l); renderGains(); })])) : null,
    g.sales.length ? btn('Download sales as CSV', () => { const a = el('a', { href: URL.createObjectURL(new Blob([csv(g.sales)], { type: 'text/csv' })), download: 'blindspot-sales.csv' }); a.click(); URL.revokeObjectURL(a.href); }) : null);
}

onTraffic((log) => {
  $('#count').textContent = log.length;
  $('#traffic').replaceChildren(...log.slice(-60).reverse().map((l) => el('tr', {}, el('td', { textContent: l.host }), el('td', { textContent: l.what }),
    el('td', { className: 'n', textContent: l.ms === null ? 'on its way' : `${(l.ms / 1000).toFixed(1)} s${l.ok ? '' : ', failed'}` }))));
});

addEventListener('hashchange', route);
$('#form').onsubmit = (e) => { e.preventDefault(); check($('#address').value.trim(), Number(new FormData(e.target).get('usd'))); };
$('#trade').onsubmit = (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  save('trades', [...load('trades'), { ...f, token: f.token.trim(), qty: Number(f.qty), total: Number(f.total) }]);
  e.target.reset(); renderGains();
};
$('#rate').value = load('rate', 0); $('#rate').oninput = () => { save('rate', $('#rate').value); renderGains(); };
$('#drop').value = load('drop', 20); $('#drop').oninput = () => save('drop', $('#drop').value);
$('#all').onclick = checkAll;
$('#scan').onclick = scan;
let timer;
$('#auto').onchange = async (e) => {
  clearInterval(timer);
  if (!e.target.checked) return;
  try { await globalThis.Notification?.requestPermission(); } catch {}
  timer = setInterval(checkAll, 10 * 60 * 1000);
};
$('#prove').onclick = () => {
  if (busy || !confirm('This sends one request directly, without the mixnet, so the two addresses can be compared. Continue?')) return;
  job('Comparing routes', async () => {
    const { direct, mixed } = await proveRoute();
    const p = $('#proof');
    p.textContent = `Direct, a website sees ${direct}. Through the mixnet, it sees ${mixed}.` + (direct === mixed ? ' These match, so the route is not hiding your address.' : '');
    p.hidden = false;
  });
};
addEventListener('resize', () => { renderWatch(); if (page() === 'chart') redraw(); });
renderWatch(); renderGains(); route();
$('#go').disabled = false; $('#go').textContent = 'Check token';

$('#bypass').addEventListener('click', async () => {
  const p = $('#bypassed');
  p.textContent = 'Sending a direct request to a BNB Chain node';
  p.hidden = false;
  p.textContent = (await tryBypass())
    ? 'Blocked. Your browser refused the direct request under this page\u2019s security policy, so nothing was sent.'
    : 'Not blocked by the security policy. Do not rely on this page to hide your address.';
});
