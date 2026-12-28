// Your own trades, matched first-in first-out. Stays on this device.
export function gains(entries, rate = 0) {
  const lots = new Map(), sales = [];
  let unmatched = 0;
  for (const e of [...entries].sort((a, b) => a.date.localeCompare(b.date) || (a.side === 'buy' ? -1 : 1))) {
    const key = e.token.trim().toUpperCase();
    const queue = lots.get(key) || [];
    lots.set(key, queue);
    if (e.side === 'buy') { queue.push({ qty: e.qty, unit: e.total / e.qty }); continue; }
    let left = e.qty, cost = 0;
    while (left > 1e-12 && queue.length) {
      const take = Math.min(left, queue[0].qty);
      cost += take * queue[0].unit; queue[0].qty -= take; left -= take;
      if (queue[0].qty <= 1e-12) queue.shift();
    }
    if (left > 1e-12) unmatched += 1;
    sales.push({ date: e.date, token: key, qty: e.qty, proceeds: e.total, cost, gain: e.total - cost, unmatched: left > 1e-12 });
  }
  const profit = sales.reduce((s, x) => s + Math.max(0, x.gain), 0);
  const loss = sales.reduce((s, x) => s + Math.max(0, -x.gain), 0);
  const holdings = [...lots].map(([token, q]) => ({ token, qty: q.reduce((s, l) => s + l.qty, 0), cost: q.reduce((s, l) => s + l.qty * l.unit, 0) })).filter((h) => h.qty > 1e-12);
  return { sales, holdings, profit, loss, net: profit - loss, unmatched, taxNetting: Math.max(0, profit - loss) * rate, taxEachGain: profit * rate };
}

// A cell starting with = + - @ would run as a formula when the file is opened in a spreadsheet.
const cell = (v) => { const s = String(v); return /^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `"'${s.replaceAll('"', '""')}"` : /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export const csv = (sales) => [['Date', 'Token', 'Quantity', 'Proceeds USD', 'Cost USD', 'Gain USD', 'Purchase missing'],
  ...sales.map((s) => [s.date, s.token, s.qty, s.proceeds.toFixed(2), s.cost.toFixed(2), s.gain.toFixed(2), s.unmatched ? 'yes' : 'no'])].map((r) => r.map(cell).join(',')).join('\n');

export function caseFile(r, list, v, note) {
  return ['BLINDSPOT CASE FILE', `Token: ${r.name || ''} ${r.symbol || ''}`, `Address: ${r.token}`, `Captured: ${new Date(r.at).toISOString()}`,
    `Call: ${v.call} (confidence ${v.confidence})`, '', ...list.flatMap((f) => [`[${f.level.toUpperCase()}] ${f.title}`, `  ${f.detail}`, ...(f.rule ? [`  Rule: ${f.rule}`] : []), ...(f.evidence || []).slice(0, 10).map((e) => `  Evidence wallet: ${e}`), '']),
    'Analyst note:', note || '(none)', '', 'These are signals to investigate, not proof of wrongdoing.'].join('\n');
}

/** Sell the first time a close is `drop` below the highest close so far. */
export function replay(candles, drop) {
  let peak = 0;
  for (let i = 0; i < candles.length; i++) {
    peak = Math.max(peak, candles[i].c);
    if (candles[i].c <= peak * (1 - drop)) {
      const last = candles[candles.length - 1].c;
      return { at: i, price: candles[i].c, peak, versusHolding: candles[i].c / last - 1 };
    }
  }
  return null;
}
