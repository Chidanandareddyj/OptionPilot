"""CPU compatibility check on an early fold only. No model is saved."""
from catboost import CatBoostRegressor

import json

from build import DATA, TARGET, duckdb, np, walk_forward


def main():
    directory = DATA / "history" if (DATA / "history/summary.json").exists() else DATA / "processed"
    features = json.loads((directory/"summary.json").read_text())["features"]
    path = directory / "training.parquet"
    frame = duckdb.read_parquet(str(path)).df()
    train, check = walk_forward(frame, "2025-04-01", "2025-07-01")
    if train.empty or check.empty or train.expiry.max() >= check.date.min():
        raise ValueError("Expected a complete, nonoverlapping early fold")
    model = CatBoostRegressor(
        loss_function="MultiQuantile:alpha=0.1,0.5,0.9", iterations=12, depth=4,
        thread_count=4, random_seed=42, allow_writing_files=False, verbose=False)
    model.fit(train[features], train[TARGET], cat_features=["symbol"])
    pred = model.predict(check[features])
    if pred.shape != (len(check), 3) or not np.isfinite(pred).all():
        raise ValueError("Unexpected predictions")
    print(f"CPU smoke test passed with {len(train)} train and {len(check)} validation rows")


if __name__ == "__main__":
    main()
