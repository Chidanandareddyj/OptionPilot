# Full historical build

Run the following from apps/ml after installing requirements and building the short snapshot below.
The full training set is data/history/training.parquet. The earlier data/processed files remain separate.

~~~powershell
.venv\Scripts\python.exe upstox_history.py
.venv\Scripts\python.exe nse_actions.py
.venv\Scripts\python.exe history.py
.venv\Scripts\python.exe backfill.py
.venv\Scripts\python.exe smoke.py
~~~

[Upstox V3](https://upstox.com/developer/api-documentation/v3/get-historical-candle-data/) supplies the NIFTY session calendar, daily equity cross-checks and India VIX (index points). Dates with duplicate candles are excluded from broker checks. NSE price reports fill ambiguous VIX dates. Stock closes from Upstox may be adjusted. Only NSE stock prices enter the return calculation. The broker expired-contract API is not used.

[NSE archives](https://www.nseindia.com/all-reports) provide cash-market closes, corporate notices and, in 2015, nested futures and options reports. The 2015 label uses the official expiry-day underlying close per [historical NSE rules](https://archives.nseindia.com/content/ncfm/SMRepository/DERIVATIVES_EN.pdf#page=87). From 2016 to July 5, 2024 use the expiring future SETTLE_PR from the historical derivatives file. From July 8 use UDiFF. Check audit.parquet for the source of each settlement. On 2018-01-02 the price bundle carried an incorrect internal date, so the separate equity file and Upstox index close are used. On 2021-03-30 use cash prices for rolling history only. No F&O report was available.

Legacy lots come from traded units divided by contract count in 2015, then from the common divisor of open interest, checked against turnover per contract and futures daily high/low. Unverified lots are excluded from replay. Historical strikes are the nearest observed strikes with trade data in the legacy reports. The replay omits contracts without both premiums. The notices table combines historical NSE cash report entries (sometimes truncated) with [NSE CM MCP](https://mcp.nseindia.in/bhavcopy/cm/mcp) get_corporate_actions. Multiple sources can describe the same event. MCP returned no actions for M&M, whose bonus appears in the archives. Ex-dates are used for screening only, never as advance knowledge. [NCL/CMPT/57291](https://archives.nseindia.com/content/circulars/CMPT57291.pdf) changed June 2023 expiry from June 29 to June 28. DTE uses the published entry date schedule, audit.scheduled_expiry reconstructs it, and expiry uses actual settlement for labeling and split purging. Exclude labels spanning identified bonus, split or rights dates and restart 20-session volatility after them. No guarantee of exhaustive corporate action or strike adjustments. Dividend-related contract adjustments and physical settlement still need review before economic backtests.

Use only the feature allowlist in data/history/summary.json. Crosscheck prices, notices and audit data are exclusively for review. Full raw archives and normalized cache are local under data/legacy. After replacing a raw archive, clear its matching daily cache file before rebuilding. The combined build writes per-day source hashes and a separate broker manifest. The smoke test prefers the full set when present.

# OptionPilot monthly expiry dataset

Run in apps/ml using Python 3.14 and uv on Windows. No app credentials, app data or GPU required.

~~~powershell
uv venv --python 3.14
uv pip install -r requirements.txt
.venv\Scripts\python.exe download.py
.venv\Scripts\python.exe build.py
.venv\Scripts\python.exe -m unittest
.venv\Scripts\python.exe smoke.py
~~~

The original short snapshot spans 2024-07-08 through 2026-11-30. The downloader checks every calendar day, including special weekend sessions. It caches original ZIPs and records HTTP 404 dates as unavailable in data/downloads.json. A 404 alone does not prove a holiday. The builder verifies previously observed dates and archive SHA-256 hashes against snapshot.json. Inspect unexpected gaps and source revisions before extending the snapshot. Use --start and --end ISO dates to select a range. Each download replaces the range manifest, so select the entire desired period. With cached files and manifest, build.py runs offline.

## Source and assumptions

Use [NSE F&O UDiFF Common Bhavcopy Final](https://www.nseindia.com/all-reports-derivatives) and [NSE Clearing settlement rules](https://www.nseclearing.in/clearing-settlement/equity-derivatives/settlement-price). Data remains local. Check permissions before redistribution or commercial use.

One observation per symbol after the daily report is available. IDF/STF rows supply UndrlygPric and the nearest strictly future monthly FininstrmActlXpryDt. Check that options are listed for that expiry. On expiry day use SttlmPric of the expiring future as the underlying final settlement. The same day can be an observation for the following month. No weekly, intraday or same-day expiry forecasts. A changed expiry without a matching settlement fails the build.

The fixed research universe is NIFTY, AXISBANK, BHARTIARTL, ICICIBANK, INFY, LT, M&M, MARUTI, SBIN, SUNPHARMA and TCS. This is a selected panel with potential survivorship bias. Prices are unadjusted. A large one-day log move triggers manual review, which cannot catch all corporate actions. Check exchange adjustments before interpreting backtests.

## Files under data/processed

- training.parquet contains date, expiry, the eleven inputs explicitly listed in build.FEATURES and expiry_log_return = ln(final settlement / observation spot). Use symbol as categorical. Features include calendar days remaining, weekday, trailing log returns, annualized sample volatility (252 sessions), drawdown from the 20-session high and NIFTY context. Exclude the first 20 sessions and incomplete labels.
- audit.parquet holds spot and settlement for independent label checks. Join on date, expiry and symbol. Never supply settlement to CatBoost.
- atm_replay.parquet holds the closest listed strike (lower on ties) when both sides traded with valid closes and matching lots. CE and PE are closing premiums per unit. Gross expiry results in INR use one historical lot each, before fees, spreads, taxes, delivery obligations and slippage. EOD closes are hypothetical reference prices. A forecast using the published close cannot assume a fill at that close.
- summary.json and sources.json record coverage, feature names, source URLs and digests.

Use chronological validation. In build.walk_forward, training labels must settle strictly before validation starts. Rows sharing expiries are correlated. smoke.py exercises only an early fold and saves no model. Forecast accuracy, calibration and executable P&L still need separate evaluation.

## Quarterly evaluation

Run the following after building the full history. No broker credentials are needed.

~~~powershell
.venv\Scripts\python.exe -m unittest
.venv\Scripts\python.exe evaluate.py
.venv\Scripts\python.exe report.py
~~~

The first fit uses observations with settlements strictly before January 1, 2019. Each quarter the training window expands, keeping the same settings. The test quarter only supplies inputs at each daily close. Training excludes open labels even if their entries predate the cutoff. All symbols share the same calendar split. The final quarter is partial. No hyperparameter selection or calibration uses test rows.

CatBoost predicts seven log-return quantiles (5, 10, 25, 50, 75, 90 and 95 percent). Sort them per row to resolve crossings before scoring. The historical baseline takes the same symbol's realized returns within three calendar days of the requested horizon, scaled by the square root of requested DTE divided by historical DTE. It falls back to that symbol's full settled history under 20 matches. The spot reference predicts zero return.

[Evaluation results](evaluation.json) use one vote per symbol and entry date. MAPE is the average absolute median price error as a percentage of actual settlement, reconstructed from log returns. Within2 measures the share within 2% of settlement. Coverage and width use the 10th to 90th percentiles. Width is expressed as a percentage of entry spot. Pinball loss averages over the seven quantiles in log-return units. Lower MAPE and pinball loss are better. Negative differences favor CatBoost. Approximate 95% intervals use 5,000 paired circular bootstrap resamples of three consecutive monthly expiries, retaining every observation for each expiry. These intervals reflect sample variation under this resampling assumption.

Local artifacts in data/evaluation include all out-of-sample forecasts, run.json with split sizes and model settings, and full.cbm fitted once after evaluation using every labeled row. This full refit has no independent accuracy score. Load it with CatBoostRegressor using run.json input order and apply the same quantile sorting. No live app integration is enabled.

## Derivatives experiment

After building the full dataset, run these commands in order. The market extractor caches years in data/market. Regenerate affected years if the archive inputs or extractor change.

~~~powershell
.venv\Scripts\python.exe market.py
.venv\Scripts\python.exe features.py
.venv\Scripts\python.exe evaluate.py --v2
.venv\Scripts\python.exe compare_models.py
~~~

V2 keeps the same rows, original inputs, targets, model parameters and splits. It adds eight end-of-day inputs. Use prices only after the exchange publishes them.

- Combined call and put close divided by spot, at the nearest strike with both sides traded within 2.5% of spot.
- ATM implied volatility from that straddle and the matching futures close. Assuming zero discount, subtract absolute futures-to-strike distance and divide by two to recover the parity-implied OTM premium. Invert Black-76 over annualized volatilities up to 500%, using published calendar days divided by 365.
- ATM implied volatility minus trailing 20-session realized volatility.
- Put IV near 97% of the futures price minus call IV near 103%. Each strike must be within 1.5% of the futures price of its target.
- Futures close divided by spot minus one.
- Front futures contracts traded divided by the prior 20-session median (at least ten observations).
- Percentage change in front futures open interest, in decimal units. Leave it missing at a contract roll or if either observation is unavailable.
- Ten-session underlying log return.

The IV estimates are approximations, sensitive to nonsynchronous closes, interest rates and strike spacing. Missing quotes and invalid inversions remain missing. Volume compares successive front contracts across rolls and may reflect lot changes. The annual quote caches span the full lookback, including dates omitted from the labeled training set.

The paired comparison checks identical validation keys, realized returns, historical forecasts, training cutoffs and model settings. The test periods informed the decision to add features, so the comparison is exploratory. Use independent future data for confirmation. Local outputs are data/history/training_v2.parquet and data/evaluation_v2. The original training data and models are preserved.

## App replay

Checks the app's shared TypeScript code, not the ML model, on the same history. Needs Node, and git history for the retired score.

~~~powershell
.venv\Scripts\python.exe replay.py
~~~

replay_app.mjs rebuilds each day's option chain and runs the app's estimates and picks. replay.py scores them against actual settlements and writes data/replay/replay.json. Pass --score to rescore the last replay without running it again. [Results](REPLAY.md).
