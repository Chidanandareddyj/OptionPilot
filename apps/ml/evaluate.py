"""Expanding quarterly out-of-sample forecasts, followed by one full CPU refit."""
from hashlib import sha256
import argparse
import json
import time

from catboost import CatBoostRegressor
import duckdb
import numpy as np
import pandas as pd

from build import DATA, FEATURES, TARGET, walk_forward

SOURCE = DATA / "history" / "training.parquet"
OUT = DATA / "evaluation"
INPUTS = FEATURES + ["india_vix"]
LEVELS = np.array([.05, .1, .25, .5, .75, .9, .95])
PARAMS = dict(loss_function="MultiQuantile:alpha=" + ",".join(map(str, LEVELS)),
              depth=5, iterations=150, learning_rate=.05, l2_leaf_reg=5,
              random_seed=42, thread_count=4, allow_writing_files=False, verbose=False)


def fit(train, inputs=INPUTS):
    model = CatBoostRegressor(**PARAMS)
    model.fit(train[inputs], train[TARGET], cat_features=["symbol"])
    return model


def historical(train, test):
    # Empirical quantiles for the same symbol within 3 calendar days of DTE.
    # Normalize to the requested horizon using square-root-of-time scaling.
    result = np.empty((len(test), len(LEVELS)))
    groups = {k: (g.dte.to_numpy(), g[TARGET].to_numpy()) for k, g in train.groupby("symbol")}
    for (symbol, days), pos in test.groupby(["symbol", "dte"]).indices.items():
        dte, outcomes = groups[symbol]
        keep = np.abs(dte - days) <= 3
        if keep.sum() < 20:
            keep = dte > 0
        result[pos] = np.quantile(outcomes[keep] * np.sqrt(days / dte[keep]), LEVELS)
    return result


def run(source=SOURCE, out_dir=OUT, inputs=INPUTS):
    out_dir.mkdir(parents=True, exist_ok=True)
    df = duckdb.read_parquet(str(source)).df().sort_values(["date", "symbol"])
    if df.duplicated(["date", "symbol"]).any() or (df.date >= df.expiry).any() or df[[*INPUTS, TARGET]].isna().any().any():
        raise ValueError("Invalid input panel")
    records, folds = [], []
    for start in pd.date_range("2019-01-01", df.date.max(), freq="QS"):
        train, test = walk_forward(df, start, start + pd.DateOffset(months=3))
        if train.expiry.max() >= test.date.min():
            raise ValueError("Lookahead")
        before = time.monotonic()
        model = fit(train, inputs)
        raw = model.predict(test[inputs])
        out = test[["date", "expiry", "symbol", "dte", TARGET]].copy()
        out["fold"] = str(start.date())
        out["crossed"] = (np.diff(raw, axis=1) < 0).any(axis=1)
        for name, pred in [("cat", np.sort(raw, axis=1)), ("hist", historical(train, test))]:
            if not np.isfinite(pred).all():
                raise ValueError("Invalid quantiles")
            for q, values in zip(LEVELS, pred.T):
                out[f"{name}_{int(q*100)}"] = values
        records.append(out)
        folds.append(dict(start=str(start.date()), last_train_expiry=str(train.expiry.max().date()),
                          n_train=len(train), n_test=len(test)))
        print(start.date(), len(train), len(test), round(time.monotonic()-before, 2), flush=True)
    predictions = pd.concat(records, ignore_index=True)
    if len(predictions) != (df.date >= "2019-01-01").sum():
        raise ValueError("Incomplete walk-forward results")
    duckdb.from_df(predictions).write_parquet(str(out_dir / "forecasts.parquet"))
    fit(df, inputs).save_model(str(out_dir / "full.cbm"))
    metadata = dict(source_sha256=sha256(source.read_bytes()).hexdigest(), inputs=inputs,
                    target=TARGET, params=PARAMS, rows=len(df), folds=folds,
                    last_settlement=str(df.expiry.max().date()))
    (out_dir / "run.json").write_text(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--v2", action="store_true")
    if parser.parse_args().v2:
        from features import ADDED, ENRICHED
        run(ENRICHED, DATA / "evaluation_v2", INPUTS + ADDED)
    else:
        run()
