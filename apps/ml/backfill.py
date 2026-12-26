"""Produce the 2015-onward research dataset. Never read application records."""
import json
from hashlib import sha256

import numpy as np
import pandas as pd

from build import DATA, FEATURES, make_tables, recent_rows, write_tables
from combine import legacy_rows, volatility
from nse_actions import OUTPUT
from upstox_history import candles, CACHE, KEYS

OUT = DATA / "history"
INPUTS = FEATURES + ["india_vix"]


def assemble():
    old, sources, notices = legacy_rows()
    current, recent = recent_rows()
    sources.update(recent)
    if set(sources) != set(candles("NIFTY")):
        raise ValueError("Session mismatch against Upstox NIFTY")
    panel = pd.DataFrame(old + current)
    panel["india_vix"] = panel.date.map(volatility(sources))
    if panel.india_vix.isna().any():
        raise ValueError("Missing volatility observation")
    events = pd.DataFrame(notices, columns=["symbol", "ex_date", "purpose"])
    events["source"] = "NSE PR"
    mcp = pd.DataFrame(json.loads(OUTPUT.read_text())).rename(columns={"exDate": "ex_date"})
    mcp["source"] = "NSE CM MCP"
    events = pd.concat([events, mcp[events.columns]], ignore_index=True)
    affected = events[events.purpose.str.contains("BONUS|RIGHT|SPLIT|SPLT|RGT", case=False)]
    actions = set(zip(affected.symbol, affected.ex_date))
    tables = make_tables(panel, actions)
    audit = tables["audit"]
    audit["scheduled_expiry"] = audit.date + pd.to_timedelta(tables["training"].dte, unit="D")
    audit["label_source"] = np.select(
        [audit.expiry < "2016-01-01", audit.expiry < "2024-07-08"],
        ["NSE underlying close", "NSE FUT SETTLE_PR"], default="NSE FUT SttlmPric")
    # Upstox may back-adjust prices. Use these for reconciliation only.
    checks = []
    for symbol, frame in panel.groupby("symbol"):
        closes = {k: row[4] for k, row in candles(symbol).items()}
        check = frame[["date", "symbol", "spot"]].copy()
        check["upstox_close"] = check.date.map(closes)
        check["ratio"] = check.spot / check.upstox_close
        checks.append(check)
    tables["crosscheck"] = pd.concat(checks, ignore_index=True)
    tables["notices"] = events
    write_tables(tables, sources, OUT, INPUTS)
    meta = {s: {"key": key, "sha256": sha256((CACHE/f"{s}.json").read_bytes()).hexdigest()}
            for s, key in KEYS.items()}
    (OUT/"upstox.json").write_text(json.dumps(meta, indent=2))
    print("Excluded corporate action windows", sorted(actions))


if __name__ == "__main__":
    assemble()
