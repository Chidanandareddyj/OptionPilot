"""Build separate training, audit and option replay tables from validated daily rows."""
import json

import duckdb
import numpy as np
import pandas as pd

from download import DATA, RAW, url
from extract import SYMBOLS, read_day

FEATURES = ["symbol", "dte", "weekday", "ret_1", "ret_5", "ret_20",
            "vol_5", "vol_20", "drawdown_20", "nifty_ret_5", "nifty_vol_20"]
TARGET = "expiry_log_return"


def make_tables(daily, actions=()):
    d = daily.copy()
    for field in ("date", "expiry"):
        d[field] = pd.to_datetime(d[field])
    d = d.sort_values(["symbol", "date"]).reset_index(drop=True)
    if d.duplicated(["symbol", "date"]).any() or (d.expiry <= d.date).any():
        raise ValueError("Duplicate symbol/day or nonfuture contract")
    if not np.isfinite(d.spot).all() or (d.spot <= 0).any() or (d.lot <= 0).any():
        raise ValueError("Invalid spot or lot size")
    if d.groupby("symbol").size().min() != d.date.nunique():
        raise ValueError("Missing daily symbols")
    s = d.groupby("symbol").spot
    d["weekday"] = d.date.dt.day_of_week
    d["dte"] = (d.expiry - d.date).dt.days
    # Keep DTE as published at entry. NCL/CMPT/57291 changed the settlement date.
    d["expiry"] = d.expiry.replace({pd.Timestamp("2023-06-29"): pd.Timestamp("2023-06-28")})
    for n in (1, 5, 20):
        d[f"ret_{n}"] = np.log(d.spot / s.shift(n))
    # A bonus or rights issue breaks comparability across the ex-date.
    # Mask the discontinuity and all forward labels that straddle it.
    for symbol, ex_date in actions:
        ex = pd.Timestamp(ex_date)
        same = d.symbol == symbol
        d.loc[same & (d.date == ex), "ret_1"] = np.nan
        d.loc[same & (d.date < ex) & (d.expiry >= ex), "listed"] = False
    if d.ret_1.abs().gt(0.35).any():
        raise ValueError("Review potential corporate action or bad tick before building")
    for n in (5, 20):
        d[f"vol_{n}"] = d.groupby("symbol").ret_1.transform(
            lambda x: x.rolling(n).std() * np.sqrt(252))
    d["drawdown_20"] = d.spot / s.transform(lambda x: x.rolling(20).max()) - 1
    nifty = d[d.symbol == "NIFTY"].set_index("date")
    for name in ("ret_5", "vol_20"):
        d["nifty_" + name] = d.date.map(nifty[name])

    final = d.loc[d.settlement.notna(), ["symbol", "date", "settlement"]]
    final = final.rename(columns={"date": "expiry"})
    d = d.drop(columns="settlement").merge(final, on=["symbol", "expiry"], how="left",
                                           validate="many_to_one")
    mature = d[d.expiry <= d.date.max()].copy()
    if not np.isfinite(mature.settlement).all() or (mature.settlement <= 0).any():
        bad = mature.loc[~np.isfinite(mature.settlement) | (mature.settlement <= 0)]
        raise ValueError(f"Missing settlement: {bad.groupby('expiry').size().to_dict()}")
    mature[TARGET] = np.log(mature.settlement / mature.spot)
    features = FEATURES + (["india_vix"] if "india_vix" in d else [])
    ready = mature[mature.listed].dropna(subset=features).sort_values(["date", "symbol"])
    if ready.empty or not np.isfinite(ready[features[1:] + [TARGET]]).all().all():
        raise ValueError("Empty or nonfinite training set")
    keys = ["date", "expiry", "symbol"]
    train = ready[["date", "expiry", *features, TARGET]]
    audit = ready[keys + ["spot", "settlement"]]
    replay = ready.loc[(ready.CE > 0) & (ready.PE > 0) & ready.lot.notna(),
                       keys + ["spot", "settlement", "lot", "strike", "CE", "PE"]].copy()
    move = replay.settlement - replay.strike
    replay["call_gross"] = (move.clip(lower=0) - replay.CE) * replay.lot
    replay["put_gross"] = ((-move).clip(lower=0) - replay.PE) * replay.lot
    replay["both_gross"] = replay.call_gross + replay.put_gross
    return {"training": train, "audit": audit, "atm_replay": replay}


def walk_forward(train, start, end):
    return train[train.expiry < start], train[(train.date >= start) & (train.date < end)]


def recent_rows():
    statuses = json.loads((DATA / "downloads.json").read_text())
    snapshot = json.loads((DATA.parent / "snapshot.json").read_text())
    expected = {day for day in snapshot if min(statuses) <= day <= max(statuses)}
    missing = expected - {day for day, state in statuses.items() if state in ("downloaded", "cached")}
    if missing:
        raise ValueError(f"Missing previously observed sessions {sorted(missing)}")
    rows, sources = [], {}
    for day, status in sorted(statuses.items()):
        if status == "unavailable":
            continue
        if status not in ("downloaded", "cached"):
            raise ValueError(f"Retry {day} before building")
        daily, digest = read_day(RAW / f"{day}.zip")
        if day in snapshot and digest != snapshot[day]:
            raise ValueError(f"Archive changed for {day}. Review before updating snapshot.json")
        if {row["symbol"] for row in daily} != SYMBOLS:
            raise ValueError(f"Missing symbol on {day}")
        sources[day] = {"url": url(pd.Timestamp(day)), "sha256": digest}
        rows.extend(daily)
    return rows, sources


def write_tables(tables, sources, out, features=FEATURES):
    train = tables["training"]
    out.mkdir(exist_ok=True)
    with duckdb.connect() as db:
        for name, frame in tables.items():
            db.from_df(frame).write_parquet(str(out / f"{name}.parquet"), compression="zstd")
    summary = dict(first=str(train.date.min().date()), last=str(train.date.max().date()),
                   last_expiry=str(train.expiry.max().date()), sessions=len(sources),
                   expiries=train.expiry.nunique(), symbols=sorted(SYMBOLS),
                   rows={k: len(v) for k, v in tables.items()}, features=features, target=TARGET)
    (out / "summary.json").write_text(json.dumps(summary, indent=2))
    (out / "sources.json").write_text(json.dumps(sources, indent=2))
    print(summary)


if __name__ == "__main__":
    rows, sources = recent_rows()
    write_tables(make_tables(pd.DataFrame(rows)), sources, DATA / "processed")
