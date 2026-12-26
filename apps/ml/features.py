"""Point-in-time features from monthly contracts. No settlement prices used."""
import json
from math import erf, log, sqrt, nan

import duckdb
import numpy as np
import pandas as pd
from scipy.optimize import brentq

from download import DATA
from market import STORE

ADDED = ["atm_premium_pct", "atm_iv", "iv_minus_realized", "put_call_skew",
         "futures_basis", "relative_volume", "oi_change", "momentum_10"]
ENRICHED = DATA/"history"/"training_v2.parquet"


def implied(forward, strike, price, days, side):
    """Zero-discount Black-76 approximation. Reject unpriceable closes."""
    sign = 1 if side == "CE" else -1
    if price <= max(sign*(forward-strike), 0) or days <= 0:
        return nan
    def error(sigma):
        sd = sigma * sqrt(days / 365)
        d1 = log(forward / strike) / sd + sd / 2
        a = 1 + erf(sign * d1 / sqrt(2))
        b = 1 + erf(sign * (d1 - sd) / sqrt(2))
        return sign * (forward*a - strike*b) / 2 - price
    if error(5.) < 0:
        return nan
    return brentq(error, 1e-8, 5.)


def option_features(chain, spot, forward, days):
    by_side = {"CE": {}, "PE": {}}
    for strike, side, close in chain:
        by_side[side][strike] = close
    calls, puts = by_side["CE"], by_side["PE"]
    paired = calls.keys() & puts.keys()
    premium = atm = nan
    if paired:
        k = min(paired, key=lambda x: (abs(x-spot), x))
        if abs(k/spot-1) <= .025:
            premium = (calls[k]+puts[k])/spot
            # A straddle costs twice the OTM option plus intrinsic at zero rates.
            atm = implied(forward, k, (premium*spot-abs(forward-k))/2,
                          days, "CE" if k >= forward else "PE")

    def wing(side, target):
        options = by_side[side]
        if not options:
            return nan
        strike = min(options, key=lambda x: (abs(x-forward*target), x))
        if abs(strike/forward-target) > .015:
            return nan
        return implied(forward, strike, options[strike], days, side)

    return premium, atm, wing("PE", .97)-wing("CE", 1.03)


def trailing(raw):
    raw = raw.sort_values(["symbol", "date"]).copy()
    grouped = raw.groupby("symbol")
    past_volume = grouped.volume.transform(lambda x: x.shift(1).rolling(20, min_periods=10).median())
    raw["relative_volume"] = raw.volume/past_volume.where(past_volume > 0)
    prev = grouped.oi.shift()
    same = grouped.contract.shift() == raw.contract
    raw["oi_change"] = raw.oi/prev.where(same & (prev > 0)) - 1
    raw["momentum_10"] = np.log(raw.spot/grouped.spot.shift(10))
    return raw


def build():
    original = duckdb.read_parquet(str(DATA/"history/training.parquet")).df()
    spots = duckdb.sql("SELECT date, symbol, spot FROM read_parquet(?)",
                       params=[str(DATA/"history/crosscheck.parquet")]).df()
    spots["date"] = pd.to_datetime(spots.date)
    raw = []
    for path in sorted(STORE.glob("????.json")):
        for day, universe in json.loads(path.read_text()).items():
            for symbol, (expiry, future, volume, oi, chain) in universe.items():
                raw.append((day, symbol, expiry, future, volume, oi, chain))
    quotes = pd.DataFrame(raw, columns=["date", "symbol", "contract", "future", "volume", "oi", "chain"])
    quotes["date"] = pd.to_datetime(quotes.date)
    raw = trailing(spots.merge(quotes, how="left", on=["date", "symbol"], validate="one_to_one"))
    df = original.merge(raw, on=["date", "symbol"], validate="one_to_one", how="left")
    expected = (df.date + pd.to_timedelta(df.dte, unit="D")).dt.strftime("%Y-%m-%d")
    if not df.contract.eq(expected).all() or df.future.isna().any() or (df.future <= 0).any():
        raise ValueError("Missing or misaligned futures")
    df["futures_basis"] = df.future/df.spot - 1
    df[["atm_premium_pct", "atm_iv", "put_call_skew"]] = [
        option_features(r.chain, r.spot, r.future, r.dte) for r in df.itertuples()]
    df["iv_minus_realized"] = df.atm_iv - df.vol_20
    if np.isinf(df[ADDED].to_numpy()).any():
        raise ValueError("Nonfinite feature")
    output = df[[*original.columns, *ADDED]]
    pd.testing.assert_frame_equal(output[original.columns], original, check_dtype=False)
    print(output[ADDED].describe().T.to_string(), flush=True)
    duckdb.from_df(output).write_parquet(str(ENRICHED))


if __name__ == "__main__":
    build()
