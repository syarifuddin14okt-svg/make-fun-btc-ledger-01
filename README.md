# BTC Ledger — trend bot that keeps the most BTC

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/syarifuddin14okt-svg/make-fun-btc-ledger-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/syarifuddin14okt-svg/make-fun-btc-ledger-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the make.fun bounty **"BTC Ledger: Trade 14 Assets, Keep the Most BTC"**
(house harness `btc-ledger/v1`). The bot starts with 1.0 BTC of paper money, answers each
15-minute candle line for ETH, SOL and RAY (quoted in BTC) with `buy` / `sell` / `hold`,
pays a 0.3% fee per trade, and is scored on final BTC × (1 − worst drawdown) over a
recorded replay window. Nothing trades for real.

## Strategy (`main.ts`, Node 22 stdlib only, deterministic)

The 0.6% round-trip fee punishes churn, so the bot trades rarely and holds one position
at a time:

- **Entry:** the strongest asset by 32-step (8h) momentum, only when its 6-step EMA is
  above its 24-step EMA by 0.2% **and** 32-step momentum exceeds +1%. Buy size 40% of
  total holdings.
- **Exit (whole position):** EMA spread flips below −0.2%, price falls 4% from its
  post-entry peak close (trailing stop), or 2% below the entry reference close.
- **Cooldown:** 16 steps (4h) after an exit before re-entering.
- Order bookkeeping mirrors the harness: a decision fills at the asset's next candle open
  only if that candle closes exactly one step later; while an order is pending, hold.

## Backtest (`backtest.mjs`)

Exact-integer replay of the kit practice dataset (288 steps, 1–4 Dec 2026), replicating
harness fills, fees, final liquidation and scoring; the bot is run through the real
line protocol. Reproduce with `node backtest.mjs [kit-dataset-candles-dir]`.

| strategy | score | final BTC | max drawdown | trades |
| --- | ---: | ---: | ---: | ---: |
| **this bot** | **1.018168** | **1.033088** | **1.44%** | **5** |
| hold-cash | 1.000000 | 1.000000 | 0.00% | 0 |
| kit momentum baseline | 0.620892 | 0.787967 | 21.20% | 440 |

Revision note: the first version (30% sizing, 3% trailing stop) scored 0.999677 — the
tighter trailing stop whipsawed an extra round trip. Widening the trailing stop to 4%
and sizing at 40% gave the table above, verified identical across repeated runs.
