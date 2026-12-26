"""Extract EOD underlying and monthly expiry observations from NSE UDiFF."""
import csv
import hashlib
import json
from collections import defaultdict
from io import TextIOWrapper
from zipfile import ZipFile

from download import RAW, DATA

SYMBOLS = {"NIFTY", "INFY", "TCS", "ICICIBANK", "SBIN", "AXISBANK",
           "LT", "SUNPHARMA", "MARUTI", "M&M", "BHARTIARTL"}


def extract(path):
    day = path.stem
    futures = defaultdict(dict)
    options = defaultdict(dict)
    with ZipFile(path) as z, z.open(z.namelist()[0]) as f:
        rows = csv.reader(TextIOWrapper(f, encoding="utf-8-sig"))
        fields = next(rows)
        symbol_idx = fields.index("TckrSymb")
        for values in rows:
            symbol = values[symbol_idx]
            if symbol not in SYMBOLS:
                continue
            row = dict(zip(fields, values))
            if row["TradDt"] != day or row["Sgmt"] != "FO":
                raise ValueError(f"Wrong trade date or segment in {path}")
            expiry = row["FininstrmActlXpryDt"]
            kind = row["FinInstrmTp"]
            if kind in ("STF", "IDF"):
                if expiry in futures[symbol] or not expiry:
                    raise ValueError(f"Invalid expiry {day} {symbol} {expiry}")
                futures[symbol][expiry] = row
            elif kind in ("STO", "IDO") and expiry > day:
                options[symbol, expiry][float(row["StrkPric"]), row["OptnTp"]] = row

    result = []
    for symbol, contracts in futures.items():
        # A future identifies a monthly expiry even when weekly options coexist.
        expiry = min(e for e in contracts if e > day)
        front = contracts[expiry]
        spot = float(front["UndrlygPric"])
        item = dict(symbol=symbol, date=day, spot=spot, expiry=expiry,
                    lot=int(front["NewBrdLotQty"]),
                    settlement=float(contracts[day]["SttlmPric"]) if day in contracts else None)
        chain = options[symbol, expiry]
        item["listed"] = bool(chain)
        if chain:
            strike = min({k for k, side in chain}, key=lambda k: (abs(k-spot), k))
            item["strike"] = strike
            for side in ("CE", "PE"):
                opt = chain.get((strike, side))
                if opt and int(opt["TtlTradgVol"]) > 0 and int(opt["NewBrdLotQty"]) == item["lot"]:
                    item[side] = float(opt["ClsPric"])
        result.append(item)
    if not result:
        raise ValueError(f"No matching contracts in {path}")
    return sorted(result, key=lambda r: r["symbol"])


def read_day(path):
    cache = DATA / "daily"
    cache.mkdir(exist_ok=True)
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    target = cache / (path.stem + ".json")
    key = [sha, hashlib.sha256(open(__file__, "rb").read()).hexdigest()]
    if target.exists():
        saved = json.loads(target.read_text())
        if saved["key"] == key:
            return saved["rows"], sha
    rows = extract(path)
    target.write_text(json.dumps(dict(key=key, rows=rows)))
    return rows, sha


if __name__ == "__main__":
    for file in sorted(RAW.glob("*.zip")):
        rows, _ = read_day(file)
        if len(rows) != len(SYMBOLS) or any(r["spot"] <= 0 for r in rows):
            print(file.stem, len(rows), flush=True)
