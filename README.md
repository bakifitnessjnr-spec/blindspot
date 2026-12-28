# Blindspot

Check a BNB Smart Chain token without telling data providers who is asking.

Built for the BNB Privacy Hackathon, Nym track (December 2026).

## What it does
The home page shows the last check and watched tokens, and each feature has its own page.

- **Exit test** at half, one and three times your size: buy and sell in one `eth_call` with a state override. Nothing is signed or spent.
- **Contract traps**: mint, block, pause, tax and limit functions, upgradeable proxies, owner holdings, burned pool tokens.
- **Market signals**: wallet concentration, round trips, repeated sizes, same-block groups, possible sandwiches, volume against liquidity, cross-pool price gaps, pool age, pump-and-dump shape, holder spread. Missing data is shown as not checked.
- **Candlestick charts** (5m, 1h, 1d) with volume, and a replay of selling after a fall.
- **Your position**: what a wallet would be quoted for 25, 50 or 100 percent.
- **Watch board** with mini charts, price-drop and change alerts while the tab is open, and wallets that recur across tokens.
- **New pool screen**, **case file** export, and a first-in-first-out **trade record** with tax estimate and CSV.

## The agent page (`agent/`)
An open agentic website (spec MVP profile 0.3): ask about a token in plain language. One agent network,
[`agent/blindspot.hocon`](agent/blindspot.hocon), runs in the visitor's browser. The model is reached through a small relay
([`relay/`](relay/), on Netlify) that holds the key, so visitors need none. Its actions (`src/agent-actions.js`) reuse the checker's code, so chain and market lookups
still go through Nym. **The chat does not:** messages and results go through the relay to the AI provider,
so the relay sees the visitor's IP address and both see the token asked about. The main checker uses no AI.

`agent/runtime/` is the browser runtime from
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), unchanged, under its own
licence ([`agent/runtime/LICENSE.txt`](agent/runtime/LICENSE.txt)). The copyright line below does not cover it.

## How Nym is used
In the checker, every chain and market lookup goes through `@nymproject/mix-fetch` (`src/net.js`). There is no fallback to a direct request.

**Bypass prevention.** The app page carries a Content Security Policy that does not list any chain node or data service, so the browser itself refuses a direct request to them. The Privacy page has a button that tries one and shows the refusal. `tests/routing.test.mjs` checks the policy and that no other file makes requests.

**Routing report.** Results are in [ROUTING.md](ROUTING.md). `routing.html` lists every request and its way (mixnet or clearnet, with the reason), compares the source IP seen by an echo service, and times five real flows both ways. It sends direct requests on purpose, so it is a separate page.

The policy does allow secure WebSockets and Nym's own directory hosts, which the mixnet client needs to connect.

## What stays private, and what does not
Data providers do not see your IP address. They do see the token you ask about.
Your network can see that you use Nym and that you loaded the page.

## Limits
PancakeSwap V2 pools against BNB or USDT only. The trap scan matches known function names. LP lockers are not detected. Signal thresholds are judgement calls and have not been benchmarked. Alerts only run while the tab is open.
The dry run is made by a contract, so tokens that block contracts can look unsellable.

## Run
    npm install
    npm run build     # output in dist/
    npm test

## Copyright

© 2026 Alexander John. All rights reserved. See [LICENSE](LICENSE).
