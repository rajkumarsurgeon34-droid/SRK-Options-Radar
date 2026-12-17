# SRK Options Radar

**By Dr. M. Rajkumar · ShazVerse Technologies**

A free NSE options strategy advisor for **Android, Windows 11 and the web**. It reads the live option chain, works out today's market view and ranks 12 option strategies with exact strikes, payoff, Greeks and reasons.

Inspired by [85599/options-strategy-radar](https://github.com/85599/options-strategy-radar). That repo has no licence, so SRK Options Radar is written from scratch; no code is copied.

## Features
- **Market view**: Bullish, Bearish, Neutral or Volatile, with a confidence score, built from
  - Trend: 20/50-day EMA and daily RSI-14
  - Positioning: put-call ratio, call/put OI walls, OI buildup near ATM
  - Volatility: ATM IV vs monthly IV (term structure), expected move
  - Event risk: expiry-day gamma and IV spikes
- **12 strategies** rated RECOMMENDED / VIABLE / CAUTION / AVOID with reasons: Long Call, Long Put, Bull Call Spread, Bull Put Spread, Bear Put Spread, Bear Call Spread, Iron Condor, Iron Butterfly, Short Strangle, Short Straddle, Long Straddle, Long Strangle
- Payoff diagram (expiry + today), breakevens, max profit/loss, win chance
- Greeks per strategy: Delta, Gamma, Theta (₹/day), Vega (₹ per 1% IV)
- OI chart and option chain with long/short buildup and covering tags
- F&O screener: 20 symbols ranked by confidence
- Every expiry NSE lists, weekly to long-dated
- Alerts when the market view changes or event risk appears
- Paper-trade tracker with live P&L
- PDF export of the strategy plan
- Symbols: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY and any NSE F&O stock

## Get the apps
Push this repo to GitHub (repo name `SRK-Options-Radar`). The **Build SRK Options Radar** action builds:
- `SRK-Options-Radar.apk` — Android (runs on the phone alone, no laptop)
- `SRK-Options-Radar-Setup-x.exe` and `-Portable-x.exe` — Windows 11

Find them under **Releases** (or the Actions run's artifacts).

## Web dashboard
```
node server.js                      # http://127.0.0.1:8642
HOST=0.0.0.0 node server.js         # open from other devices on your Wi-Fi
```
Needs Node 20+ and no packages. The Windows app runs this same server inside itself.

## Data
- Option chain: NSE website (option-chain-v3, with the older endpoint as fallback)
- Daily prices for EMA/RSI: Yahoo Finance
- If NSE can't be reached the app switches to **DEMO** data and shows a yellow banner. Demo prices are synthetic, never real.
- Lot sizes: index defaults are built in (NIFTY 65, BANKNIFTY 30, FINNIFTY 60, MIDCPNIFTY 120). NSE revises these, so check with your broker and edit them in Settings. Enter stock lot sizes once.
- SENSEX options trade on BSE, so they aren't included.

## Disclaimer
Educational tool, not investment advice. Options involve substantial risk. Data can be delayed or wrong; verify with your broker before trading.
