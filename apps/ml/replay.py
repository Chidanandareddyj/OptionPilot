"""Replays the app's own code over historical option chains and checks its estimates against settlements."""
import json
import subprocess
import sys

import duckdb
import numpy as np
import pandas as pd

from build import DATA
from market import STORE
from report import interval

OUT = DATA/"replay"
RETIRED = "727c900:packages/shared/src/decision.ts"  # last version with the 60/40 score
SHARDS = 6
CONFIRM = "2021-01-01"  # Wing width was chosen on earlier rows only
VIEWS = {"bullish": ["long_call", "bull_call_spread", "bull_put_spread"],
         "bearish": ["long_put", "bear_call_spread", "bear_put_spread"],
         "volatile": ["long_straddle", "long_strangle"],
         "neutral": ["short_straddle", "short_strangle", "call_butterfly", "put_butterfly", "call_condor", "put_condor", "iron_condor"]}


def export():
    OUT.mkdir(exist_ok=True)
    keys = ["date", "symbol"]
    rows = duckdb.read_parquet(str(DATA/"history/atm_replay.parquet")).df()
    extra = duckdb.read_parquet(str(DATA/"history/training_v2.parquet")).df()[keys + ["dte", "atm_iv"]]
    rows = rows.merge(extra, on=keys, validate="one_to_one").dropna(subset=["atm_iv"])
    spots = duckdb.sql("SELECT date, symbol, spot FROM read_parquet(?) ORDER BY date",
                       params=[str(DATA/"history/crosscheck.parquet")]).df()
    spots["date"] = pd.to_datetime(spots.date)
    history = {s: (g.date.to_numpy(), g.spot.tolist()) for s, g in spots.groupby("symbol")}
    quotes = {}
    for path in sorted(STORE.glob("????.json")):
        quotes.update(json.loads(path.read_text()))
    days = sorted(quotes)
    following = dict(zip(days, days[1:]))
    files = [open(OUT/f"in{i}.jsonl", "w", newline="\n") for i in range(SHARDS)]
    for n, r in enumerate(rows.itertuples()):
        day = r.date.strftime("%Y-%m-%d")
        contract = (r.date + pd.Timedelta(days=r.dte)).strftime("%Y-%m-%d")
        expiry, *_, chain = quotes[day][r.symbol]
        if expiry != contract:
            raise ValueError("Misaligned contract")
        later = quotes.get(following.get(day), {}).get(r.symbol)
        dates, closes = history[r.symbol]
        end = np.searchsorted(dates, np.datetime64(r.date), side="right")
        files[n % SHARDS].write(json.dumps(dict(
            date=day, expiry=r.expiry.strftime("%Y-%m-%d"), contract=contract, symbol=r.symbol, dte=r.dte, spot=r.spot,
            settlement=r.settlement, lot=r.lot, iv=r.atm_iv, chain=chain, closes=closes[max(0, end-31):end][::-1],
            next=later[-1] if later and later[0] == contract else None)) + "\n")
    for f in files:
        f.close()


def run_app():
    code = subprocess.run(["git", "show", RETIRED], check=True, capture_output=True, encoding="utf8").stdout
    # Same results, but the payoff loop runs once per strategy rather than once per view and budget.
    name = "export function analyzeLegs("
    if code.count(name) != 1:
        raise ValueError("Unexpected retired code")
    retired = OUT/"retired-decision.ts"
    retired.write_text(code.replace(name, "function analyzeOnce(") + """
const seen = new Map();
function analyzeLegs(...args) {
  const key = JSON.stringify(args);
  if (seen.size > 200) seen.clear();
  if (!seen.has(key)) seen.set(key, analyzeOnce(...args));
  return seen.get(key);
}
""", encoding="utf8")
    jobs = [subprocess.Popen(["node", "--experimental-strip-types", "--no-warnings", "replay_app.mjs",
                              str(OUT/f"in{i}.jsonl"), str(OUT/f"out{i}.jsonl"), str(retired)]) for i in range(SHARDS)]
    if any([job.wait() for job in jobs]):
        raise RuntimeError("Replay failed")


def load():
    days, trades = [], []
    for i in range(SHARDS):
        for line in open(OUT/f"out{i}.jsonl"):
            d = json.loads(line)
            keys = (d["date"], d["symbol"])
            days.append(dict(date=d["date"], symbol=d["symbol"], expiry=d["expiry"], dte=d["dte"], spot=d["spot"],
                             settlement=d["settlement"], **d["likely"], **d["picks"]))
            trades += [dict(date=keys[0], symbol=keys[1], expiry=d["expiry"], dte=d["dte"], lot=d["lot"],
                            settlement=d["settlement"], **r) for r in d["rows"]]
    days, trades = pd.DataFrame(days), pd.DataFrame(trades)
    for frame in (days, trades):
        frame["date"], frame["expiry"] = pd.to_datetime(frame.date), pd.to_datetime(frame.expiry)
    return days.sort_values(["date", "symbol"], ignore_index=True), trades.sort_values(["date", "symbol", "key"], ignore_index=True)


def independent_payoff(trades):
    """The P/L at settlement recomputed here from the legs, without the app's code."""
    total = np.zeros(len(trades))
    for i, (legs, s, lot) in enumerate(zip(trades.legs, trades.settlement, trades.lot)):
        total[i] = lot * sum(q * ((max(s-k, 0.) if side == "CE" else max(k-s, 0.)) - p) for side, k, q, p in legs)
    return total


def reliability(trades, by=None):
    y = (trades.net > 0).astype(float)
    square = (trades["pop"] - y)**2
    base = y.groupby(trades.key).transform("mean")
    out = dict(n=len(trades), stated=100*trades["pop"].mean(), actual=100*y.mean(),
               brier=square.mean(), hindsight_base_rate_brier=((base-y)**2).mean())
    if by is None:
        cut = pd.cut(trades["pop"], [0, .2, .3, .4, .5, .6, .7, 1], include_lowest=True)
        out["bins"] = {str(k): dict(n=len(g), stated=100*g["pop"].mean(), actual=100*(g.net > 0).mean())
                       for k, g in trades.groupby(cut, observed=True)}
    return out


def pick_stats(days, trades, column, view):
    """Return on risk of the picked strategy, against the average of that view's strategies on the same rows."""
    table = trades.assign(ret=100*trades.net/trades.risk, later=100*trades.net_next.astype(float)/trades.risk)
    chosen = days[["date", "symbol", "expiry", column]].dropna().rename(columns={column: "key"})
    pool = table[table.key.isin(VIEWS[view])].groupby(["date", "symbol"])[["ret", "later"]].mean().add_prefix("pool_").reset_index()
    m = chosen.merge(table[["date", "symbol", "key", "ret", "later", "ev", "risk", "net"]], on=["date", "symbol", "key"],
                     validate="one_to_one").merge(pool, on=["date", "symbol"], validate="one_to_one")
    diff, after = m.ret - m.pool_ret, m.dropna(subset=["later", "pool_later"]).reset_index(drop=True)
    return dict(picks=len(m), win_pct=100*(m.net > 0).mean(), expected=(100*m.ev/m.risk).mean(), realized=m.ret.mean(), rupees=m.net.mean(), max_loss=m.risk.median(), ci95=interval(m, m.ret),
                edge=diff.mean(), edge_ci95=interval(m, diff), next_day=after.later.mean(), next_day_ci95=interval(after, after.later),
                next_day_edge=(after.later-after.pool_later).mean(), next_day_edge_ci95=interval(after, after.later-after.pool_later),
                choices=m.key.value_counts().to_dict())


def head_to_head(days, trades, budget, view):
    """New pick minus old pick, return on stated maximum loss, on rows where both had one."""
    table = trades.assign(ret=100*trades.net/trades.risk, later=100*trades.net_next.astype(float)/trades.risk)[["date", "symbol", "key", "ret", "later"]]
    m = days[["date", "symbol", "expiry"]]
    for who in ("new", "old"):
        chosen = days[["date", "symbol", f"{who}_{budget}_{view}"]].dropna().set_axis(["date", "symbol", "key"], axis=1)
        m = m.merge(chosen.merge(table, on=["date", "symbol", "key"]).drop(columns="key").rename(
            columns=dict(ret=who, later=who+"_later")), on=["date", "symbol"], validate="one_to_one")
    diff, late = m.new - m.old, m.dropna().reset_index(drop=True)
    after = late.new_later - late.old_later
    return dict(rows=len(m), new=m.new.mean(), old=m.old.mean(), delta=diff.mean(), ci95=interval(m, diff),
                next_day_delta=after.mean(), next_day_ci95=interval(late, after))


def main():
    # --score reuses the last replay.
    if "--score" not in sys.argv:
        export()
        run_app()
    days, trades = load()
    if days.duplicated(["date", "symbol"]).any():
        raise ValueError("Duplicate days")
    mismatch = np.abs(independent_payoff(trades) - trades.gross).max()
    # Quoted leg prices and spreads are rounded to a paisa, so allow that much per share.
    slack = 1 + .01*trades.lot*trades.legs.map(lambda legs: sum(abs(leg[2]) for leg in legs))
    trades["beyond"] = 100.*(trades.net < -trades.risk - slack)
    recent = days[days.date >= CONFIRM].reset_index(drop=True)
    inside = 100*days.settlement.between(days.low, days.high)
    result = dict(rows=len(days), trades=len(trades), expiries=days.expiry.nunique(),
                  first=str(days.date.min().date()), last=str(days.date.max().date()),
                  payoff_max_mismatch_rupees=float(mismatch),
                  loss_beyond_stated_max=trades.groupby("key").beyond.mean().to_dict(),
                  likely_range=dict(coverage=inside.mean(), ci95=interval(days, inside), below=100*(days.settlement < days.low).mean(),
                                    above=100*(days.settlement > days.high).mean(),
                                    year=inside.groupby(days.date.dt.year).mean().rename(str).to_dict(),
                                    days=inside.groupby(pd.cut(days.dte, [0, 7, 14, 21, 35], labels=["1-7", "8-14", "15-21", "22-35"]), observed=True).mean().to_dict()),
                  probability=reliability(trades),
                  by_strategy={k: dict(reliability(g, by=k), expected=float((100*g.ev/g.risk).mean()), realized=float((100*g.net/g.risk).mean()),
                                       ci95=interval(g, 100*g.net/g.risk)) for k, g in trades.groupby("key")},
                  picks={f"{who}_{budget}_{view}": pick_stats(days, trades, f"{who}_{budget}_{view}", view)
                         for budget in ("any", "20k") for view in VIEWS for who in ("new", "old")},
                  picks_since_2021={f"{budget}_{view}": pick_stats(recent, trades, f"new_{budget}_{view}", view)
                                    for budget in ("any", "20k") for view in VIEWS},
                  new_minus_old={f"{budget}_{view}": head_to_head(days, trades, budget, view) for budget in ("any", "20k") for view in VIEWS})
    (OUT/"replay.json").write_text(json.dumps(result, indent=2, allow_nan=False, default=float)+"\n")
    pd.set_option("display.width", 220)
    print({k: result[k] for k in ("rows", "trades", "expiries", "first", "last", "payoff_max_mismatch_rupees", "loss_beyond_stated_max", "likely_range")})
    print({k: v for k, v in result["probability"].items() if k != "bins"})
    print(pd.DataFrame(result["probability"]["bins"]).T.round(1).to_string())
    print(pd.DataFrame(result["by_strategy"]).T.to_string())
    print(pd.DataFrame(result["picks"]).T.drop(columns="choices").map(lambda v: np.round(v, 1)).to_string())
    print(pd.DataFrame(result["picks_since_2021"]).T.drop(columns="choices").map(lambda v: np.round(v, 1)).to_string())
    print(pd.DataFrame(result["new_minus_old"]).T.map(lambda v: np.round(v, 1)).to_string())
    print({k: v["choices"] for k, v in result["picks"].items() })


if __name__ == "__main__":
    main()
