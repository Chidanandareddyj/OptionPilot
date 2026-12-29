"""Paired comparison of v2 against v1 and both unchanged reference forecasts."""
import json
from pathlib import Path

from catboost import CatBoostRegressor
import duckdb
import numpy as np
import pandas as pd

from evaluate import OUT, LEVELS, TARGET
from features import ENRICHED, ADDED
from report import interval, metrics

NEW = OUT.parent / "evaluation_v2"


def paired_scores():
    old_run, new_run = [json.loads((p/"run.json").read_text()) for p in (OUT, NEW)]
    for field in ["folds", "params", "rows", "target"]:
        if old_run[field] != new_run[field]:
            raise ValueError(f"Changed {field}")
    old, new = [duckdb.read_parquet(str(p/"forecasts.parquet")).df() for p in (OUT, NEW)]
    shared = ["date", "symbol", "expiry", "fold", "dte", TARGET]
    shared += [c for c in old if c.startswith("hist_")]
    pd.testing.assert_frame_equal(old[shared], new[shared], check_exact=True)
    if new.duplicated(["symbol", "date"]).any():
        raise ValueError("Duplicate forecast")
    scores = metrics(new).rename(columns=lambda k: k.replace("cat_", "v2_"))
    first = metrics(old).filter(regex="^cat_").rename(columns=lambda k: k.replace("cat_", "v1_"))
    return new_run, new, scores.join(first)


def compare():
    run, frame, scores = paired_scores()
    training = duckdb.read_parquet(str(ENRICHED)).df()
    model = CatBoostRegressor().load_model(str(NEW/"full.cbm"))
    check = model.predict(training[run["inputs"]].tail(11))
    if model.feature_names_ != run["inputs"] or check.shape != (11, len(LEVELS)) or not np.isfinite(check).all():
        raise ValueError("Saved model verification failed")
    result = dict(rows=len(frame), expiries=frame.expiry.nunique(), quarters=len(run["folds"]),
                  raw_crossing_pct=100*float(frame.crossed.mean()), overall=scores.mean().to_dict(),
                  missing=training[ADDED].isna().sum().to_dict(), source=run["source_sha256"])
    for name, group in [("year", frame.date.dt.year), ("symbol", frame.symbol),
                        ("days", pd.cut(frame.dte, [0, 7, 14, 21, 35], labels=["1-7","8-14","15-21","22-35"]))]:
        grouped = scores.groupby(group, observed=True)
        table = grouped.mean()
        table.insert(0, "rows", grouped.size())
        result[name] = table.to_dict("index")
    for metric in ("mape", "pinball"):
        for ref in ("v1", "hist", "spot"):
            key = ref + "_" + metric
            if key not in scores:
                continue
            diff = scores["v2_"+metric] - scores[key]
            result[metric+"_vs_"+ref] = dict(
                delta=float(diff.mean()), ci95=interval(frame, diff),
                relative_improvement_pct=float(-100*diff.mean()/scores[key].mean()),
                quarters_better=int((diff.groupby(frame.fold).mean() < 0).sum()))
    path = Path(__file__).parent/"comparison.json"
    path.write_text(json.dumps(result, indent=2, allow_nan=False)+"\n")
    for key, row in result.items():
        if key not in ("year", "symbol", "days"):
            print(key, row)


if __name__ == "__main__":
    compare()
