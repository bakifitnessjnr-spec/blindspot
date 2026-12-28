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

## How Nym is used
Every chain and market lookup goes through `@nymproject/mix-fetch` (`src/net.js`). There is no direct fallback.
The one direct request is the optional routing proof, which asks first and compares the IP a site sees each way.

## What stays private, and what does not
Data providers do not see your IP address. They do see the token you ask about.
Your network can see that you use Nym and that you loaded the page.

## Limits
PancakeSwap V2 pools against BNB or USDT only. The trap scan matches known function names. LP lockers are not detected. Signal thresholds are judgement calls and have not been benchmarked. Alerts only run while the tab is open.
The dry run is made by a contract, so tokens that block contracts can look unsellable.

## Run
    npm install --force   # ganache, used only by the tests, lists a macOS-only file
    npm run build     # output in dist/
    npm test
