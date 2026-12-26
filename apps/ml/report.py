"""Score only the predictions that were made before fitting the final model."""
import json
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

from evaluate import LEVELS, OUT, TARGET


def metrics(frame):
    y = frame[TARGET].to_numpy()
    scores = {}
    for key in ("cat", "hist", "spot"):
        median = 0 if key == "spot" else frame[f"{key}_50"].to_numpy()
        err = 100 * np.abs(np.expm1(median - y))
        scores[key + "_mape"] = err
        scores[key + "_within2"] = 100 * (err <= 2)
        if key == "spot":
            continue
        pred = frame[[f"{key}_{int(q*100)}" for q in LEVELS]].to_numpy()
        residual = y[:, None] - pred
        scores[key + "_pinball"] = np.maximum(LEVELS*residual, (LEVELS-1)*residual).mean(axis=1)
        scores[key + "_coverage"] = 100 * ((y >= pred[:, 1]) & (y <= pred[:, -2]))
        scores[key + "_width"] = 100 * (np.exp(pred[:, -2]) - np.exp(pred[:, 1]))
    return pd.DataFrame(scores, index=frame.index)


def interval(frame, diff):
    # Paired circular block bootstrap of three consecutive monthly expiry groups.
    monthly = diff.groupby(frame.expiry).agg(["sum", "count"]).sort_index()
    n = len(monthly)
    starts = np.random.default_rng(42).integers(n, size=(5000, (n + 2)//3))
    indices = ((starts[:, :, None] + np.arange(3)) % n).reshape(5000, -1)[:, :n]
    sums, counts = monthly.to_numpy()[indices].sum(axis=1).T
    return np.quantile(sums/counts, [.025, .975]).tolist()


def main():
    f = duckdb.read_parquet(str(OUT / "forecasts.parquet")).df()
    run = json.loads((OUT / "run.json").read_text())
    if len(f) != sum(row["n_test"] for row in run["folds"]) or f.duplicated(["date","symbol"]).any():
        raise ValueError("Inconsistent predictions")
    m = metrics(f)
    summary = {"rows": len(f), "expiries": f.expiry.nunique(),
               "first": str(f.date.min().date()), "last": str(f.date.max().date()),
               "raw_crossing_pct": 100*float(f.crossed.mean()), "overall": m.mean().to_dict()}
    for key, group in [("year", f.date.dt.year), ("symbol", f.symbol),
                       ("days", pd.cut(f.dte, [0, 7, 14, 21, 35], labels=["1-7","8-14","15-21","22-35"]))]:
        grouped = m.groupby(group, observed=True)
        table = grouped.mean()
        table.insert(0, "rows", grouped.size())
        summary[key] = table.to_dict("index")
    for metric, comparator in [("mape","hist"), ("mape","spot"), ("pinball","hist")]:
        diff = m["cat_"+metric] - m[comparator+"_"+metric]
        summary[metric+"_vs_"+comparator] = dict(delta=float(diff.mean()), ci95=interval(f,diff),
            quarters_better=int((diff.groupby(f.fold).mean()<0).sum()))
    summary["fold_count"] = len(run["folds"])
    summary["training_hash"] = run["source_sha256"]
    result = json.dumps(summary, indent=2, allow_nan=False)
    (Path(__file__).parent / "evaluation.json").write_text(result + "\n")
    print(result[:940])
    print(result[-800:])


if __name__ == "__main__":
    main()
