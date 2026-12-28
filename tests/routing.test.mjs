import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

test('the app page forbids direct requests to every chain node and data service', () => {
  const policy = read('index.html').match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const host of ['bsc-dataseed', 'publicnode', 'geckoterminal', 'dexscreener']) assert.ok(!policy.includes(host), host);
  assert.ok(!/ https:(?!\/)/.test(policy), 'no blanket https allowance');
});

test('only the network file and the routing report make direct requests', () => {
  for (const f of fs.readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js'))) {
    if (f === 'net.js' || f === 'routing.js') continue;
    assert.ok(!/(?<![\w.])fetch\(|XMLHttpRequest|sendBeacon|new WebSocket/.test(read(f)), f);
  }
});
