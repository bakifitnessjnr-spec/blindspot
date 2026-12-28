// Runs the real chain.js against a local EVM with test doubles.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import solc from 'solc';
import ganache from 'ganache';
import { encodeFunctionData, encodeDeployData, toHex } from 'viem';
import { A, inspect, findings, changes } from '../src/chain.js';
import { position } from '../src/chain.js';

const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { m: { content: fs.readFileSync(new URL('./Mocks.sol', import.meta.url), 'utf8') } }, settings: { evmVersion: 'paris', optimizer: { enabled: true }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
assert.ok(!out.errors?.some((e) => e.severity === 'error'), JSON.stringify(out.errors));
const C = out.contracts.m;

const provider = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'merge' }, wallet: { defaultBalance: 100000 } });
const rpc = (method, params = []) => provider.request({ method, params });
const [me] = await rpc('eth_accounts');
async function send(tx) {
  const hash = await rpc('eth_sendTransaction', [{ from: me, gas: toHex(5_000_000), ...tx }]);
  const receipt = await rpc('eth_getTransactionReceipt', [hash]);
  assert.equal(receipt.status, '0x1');
  return receipt.contractAddress;
}
const deploy = (name, args = [], value) => send({ data: encodeDeployData({ abi: C[name].abi, bytecode: '0x' + C[name].evm.bytecode.object, args }), value });
const call = (to, name, functionName, args) => send({ to, data: encodeFunctionData({ abi: C[name].abi, functionName, args }) });

const E = 10n ** 18n;
const wbnb = await deploy('Token', [E * 1000000n, 0n, false]);
const usdt = await deploy('Token', [E * 1000000n, 0n, false]);
const router = await deploy('Router', [wbnb, usdt], toHex(1000n * E));
Object.assign(A, { wbnb, usdt, router, factory: router });

async function market(tax, trap) {
  const t = await deploy('Token', [E * 1000000n, tax, trap]);
  const pair = await deploy('Pair', [wbnb, t]);
  await call(pair, 'Pair', 'set', [100n * E, 100000n * E]);
  await call(router, 'Router', 'addPair', [wbnb, t, pair]);
  await call(t, 'Token', 'setPool', [pair]);
  await call(t, 'Token', 'transfer', [router, E * 500000n]);
  return t;
}

const honest = await inspect(rpc, await market(0n, false), 500);
assert.equal(honest.exit.stage, 0);
assert.ok(honest.exit.loss > 0.004 && honest.exit.loss < 0.006, 'two pool fees, got ' + honest.exit.loss);
assert.equal(honest.market.lpBurned, 0.9);
assert.ok(Math.abs(honest.market.liquidityUsd - 200 * 598.5) < 1);
assert.ok(honest.traps.find((t) => t.id === 'block').found.length, 'blacklist() is detected');

const taxed = await inspect(rpc, await market(30n, false), 500);
assert.ok(taxed.exit.loss > 0.29 && taxed.exit.loss < 0.32, 'sell tax shows up, got ' + taxed.exit.loss);

const honeypot = await inspect(rpc, await market(0n, true), 500);
assert.equal(honeypot.exit.stage, 3);
assert.match(findings(honeypot)[0].title, /Selling failed/);
assert.ok(changes(honest, honeypot).some((c) => /now fails/.test(c)));

const lonely = await inspect(rpc, await deploy('Token', [E, 0n, false]), 500);
assert.equal(lonely.market, null);
await assert.rejects(inspect(rpc, me, 500), /No contract/);

const held = await position(rpc, honest.token, router);
assert.ok(held.qty > 0 && held.quotes.length === 3 && held.quotes[2].usd > held.quotes[0].usd);
console.log('all tests passed');
setTimeout(() => process.exit(process.exitCode || 0), 500);
