# Historical check of the app's estimates

The app's stated odds and price ranges matched what happened. Its picks did not make a reliable profit, and neutral picks lost money on average.

The replay runs the app's own code on 31,463 symbol-days (448,001 strategy trades) across 142 expiries, January 2015 to November 2026, for 10 stocks and NIFTY. Each trade is held to settlement. Returns are net profit divided by maximum loss, after charges and an assumed 1% half spread. Intervals are 95%, from a three-expiry block bootstrap. These are simulated trades.

## Are the estimates accurate?

| App said | Trades | Average stated chance of profit | Actually profitable |
|---|---:|---:|---:|
| 20% or less | 49,097 | 12.9% | 13.7% |
| 20-30% | 32,054 | 25.0% | 26.5% |
| 30-40% | 83,292 | 34.6% | 34.0% |
| 40-50% | 120,600 | 44.3% | 43.5% |
| 50-60% | 112,230 | 55.4% | 56.7% |
| 60-70% | 25,289 | 64.9% | 66.8% |
| Over 70% | 25,439 | 74.7% | 75.0% |

- The likely range is meant to hold 80% of settlements. It held 81.8% (79.7 to 83.8). The weakest years were 2026 (74.0%) and 2024 (76.4%).
- The Brier score was 0.2181, against 0.2225 for always quoting each strategy's own hindsight average. Lower is better, so most of the accuracy is in knowing each strategy's usual odds.
- Expiry P/L matched a separate Python calculation to within 3e-11 rupees.
- Trades lost more than the stated maximum in at most 0.16% of cases for capped strategies, and about 4.2% for short straddles and strangles, whose stated figure is a two-sigma move and not a cap.

| Strategy | Stated chance | Actual | Average return on maximum loss | 95% interval |
|---|---:|---:|---:|---:|
| Buy call | 34.2% | 33.8% | -2.5% | -12.7 to 8.0 |
| Buy put | 34.2% | 32.3% | -3.8% | -16.7 to 9.8 |
| Buy both (straddle) | 41.7% | 39.1% | -3.4% | -8.1 to 1.5 |
| Iron condor | 72.0% | 73.2% | -3.1% | -5.5 to -0.6 |

## Making neutral picks less bad

The first version of this check found neutral picks losing 16.9% of the amount at risk. Butterflies and condors one strike wide cost too much to trade: charges and spread took 10% or more of the maximum loss.

Two changes followed:

1. An iron condor whose strikes follow the expected move. It sells about one typical (1-sigma) move away and buys protection at 1.5. That width was chosen on 2015 to 2020. It made 1.0% there (-1.7 to 3.8) and lost 4.0% on 2021 to 2026 (-7.5 to -0.5).
2. A fourth check for every view. Charges and spread must be at most 5% of the maximum loss.

| Neutral picks, Rs 20,000 budget | Before | After |
|---|---:|---:|
| Return on maximum loss | -16.9% | -4.6% (-7.4 to -2.0) |
| Return since 2021 | | -6.5% (-10.4 to -2.9) |
| Trades that made a profit | 32% | 72% |
| Days with a pick | 30,482 | 15,923 |

This is a smaller loss for each rupee at risk, not a profit. Each trade also risks more, so the average loss in rupees did not improve: Rs 440 for these picks and Rs 417 for the old score's. The app warns about this on every neutral view.

## Picks against the old score

Picks for a Rs 20,000 budget. The old score is its maths portion only, because the AI vote cannot be replayed.

| View | New picks | 95% interval | New minus old | 95% interval | New minus old, entered next day | 95% interval |
|---|---:|---:|---:|---:|---:|---:|
| Bullish | -0.8% | -9.5 to 8.5 | +2.9 | -2.2 to 8.2 | +3.6 | -1.3 to 9.0 |
| Bearish | +1.4% | -9.5 to 12.6 | +3.9 | -0.8 to 9.0 | +4.5 | -0.2 to 9.6 |
| Volatile | 0.0% | -6.0 to 6.4 | +0.1 | -0.2 to 0.4 | +0.2 | -0.1 to 0.5 |
| Neutral | -4.6% | -7.4 to -2.0 | +15.7 | 11.7 to 19.3 | +28.4 | 25.1 to 31.6 |

Only the neutral improvement is conclusive. The cost check made the bearish gain over the old score inconclusive: it was +3.6 (0.7 to 6.7) without it. Bullish, bearish and volatile picks are too close to zero to call. They depend on the user's view being right, which this method does not predict.

## Limits

- The 1% half spread and today's charges are applied to every year. Real spreads differ.
- Entries use closing prices, which may not be tradable, and only strikes where both sides traded.
- The names are liquid today, so companies that dropped out are missing.
- Physical delivery of stock options is not modelled.
- The 2021 to 2026 results were seen when the changes were made, so they are not a clean future test.
- The replay tests the method on past data. It says nothing about future profit.
