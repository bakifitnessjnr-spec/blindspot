# Routing report

Run it yourself: https://bakifitnessjnr-spec.github.io/blindspot/routing.html

## Outbound flows

| Flow | Way | Why |
|---|---|---|
| BNB Chain reads and the buy and sell dry run | Mixnet | Would tie your address to the token |
| GeckoTerminal pools, trades, candles, token details, new pools | Mixnet | Same |
| DexScreener, backup pool source | Mixnet | Same |
| Loading the site from GitHub Pages | Clearnet | The mixnet client is part of the site. No token is in the request |
| Nym directory and gateway connection | Clearnet | This is how the mixnet is joined |
| Route proof to cloudflare.com (button press) | Both | Shows the two addresses side by side |
| BscScan links the user taps | Clearnet | Opened by the browser as normal pages |
| The routing report's comparison (button press) | Both | Measures the difference with a public example token |

## Source IP

On 28 December 2026 the echo service saw one address directly and a different one (a Nym exit) through the mixnet. The tester's own address is left out of this file. The report page shows both.

## Latency

Median of 3 tries per flow, 28 December 2026, one home connection in one run. No try failed. Expect different numbers on other networks and exits.

| Flow | Direct | Through the mixnet |
|---|---|---|
| BNB Chain node, bnbchain.org | 391 ms | 1,090 ms |
| BNB Chain node, publicnode.com | 717 ms | 1,234 ms |
| Pools, GeckoTerminal | 596 ms | 6,258 ms |
| Pools, DexScreener | 311 ms | 3,575 ms |
| Token details, GeckoTerminal | 507 ms | 1,482 ms |

## Bypass prevention

The app page has a Content Security Policy whose `connect-src` lists no chain node or data service, so the browser refuses a direct request to them. "Try to bypass the mixnet" on the Privacy page attempts one and reports the refusal. `tests/routing.test.mjs` checks the policy and that no other source file makes requests.

Limits: the policy allows secure WebSockets and Nym's directory hosts, which the mixnet client needs. It does not cover links you open, and the routing report page is outside it on purpose.
