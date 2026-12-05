# Strategy — BTC Ledger trend bot

## Idea

Single-position trend following on ETH, SOL and RAY quoted in BTC. The score is
final BTC × (1 − worst drawdown) and every trade pays a 0.3% fee (0.6% round
trip), so the bot is built to trade rarely, keep most of the stack in BTC, and
cut losers quickly rather than churn for small moves. It holds at most one
asset at a time and is deterministic — no randomness, so both grading runs
agree line for line.

## How it decides

Per asset it tracks a 6-step and a 24-step EMA of the close (15-minute steps)
and the last 33 closes.

**Entry** (only when flat, no order pending, and past cooldown). An asset is a
candidate when all of these hold:

- EMA6 is more than 0.2% above EMA24 (trend is up, with a noise buffer);
- 32-step (8h) momentum exceeds +1% (the move is real, not drift);
- 8-step (2h) momentum is still positive (confirmation — no buying on a stale
  8h signal after price has already rolled over).

Among candidates it enters only the strongest by 32-step momentum, buying
**40% of total holdings**. The partial size caps how much a single bad entry
can draw the equity curve down, which matters because drawdown multiplies the
final score.

**Exit** (whole position, sell 100%) on the first of:

- EMA6 falls more than 0.2% below EMA24 (trend flipped);
- price falls 4% below its highest close since entry (trailing stop — lets
  winners run, locks in most of a move);
- price falls 2% below the entry reference close (hard stop).

After an exit it **cools down for 16 steps (4h)** before re-entering, so it
does not immediately buy back into the chop that just stopped it out.

**Order bookkeeping** mirrors the harness: a decision is treated as filled at
the asset's next candle only if that candle closes exactly one 15-minute step
later; otherwise the order is assumed rejected and the bot's state does not
change. While an order is pending it holds everything else. Malformed lines
are answered with `hold`.

## Why these parameters

The thresholds are set so the expected move dwarfs the 0.6% round-trip fee: a
+1% 8h momentum plus EMA alignment is a confirmed trend, not noise. A local
sweep on the practice window showed looser entries (lower momentum or EMA
thresholds) added trades and *lowered* the score, and a tighter 3% trailing
stop also hurt; larger position sizes raised the practice score but raised
drawdown with it, so 40% is kept as the risk-balanced size.

## Practice-window backtest

`node backtest.mjs` replays the kit practice dataset (288 steps) with the
harness rules — fills at next open, 0.3% fee, final liquidation, score =
final × (1 − worst drawdown):

| strategy | score | final BTC | max drawdown | trades |
| --- | ---: | ---: | ---: | ---: |
| this bot | 1.018168 | 1.033088 | 1.44% | 5 |
| hold-cash | 1.000000 | 1.000000 | 0.00% | 0 |
| kit momentum baseline | 0.620892 | 0.787967 | 21.20% | 440 |

Five trades, a shallow drawdown, and a finish above both holding cash and the
kit's momentum baseline — the fee-aware, trade-rarely design working as
intended. Practice numbers do not count toward the final; the same rules run
unchanged on the final window.
