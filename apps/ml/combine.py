"""Join the NSE reports, retaining only independently dated records."""
from datetime import date
from hashlib import sha256
from io import BytesIO, TextIOWrapper
import csv
import json
from zipfile import ZipFile

import requests

from download import START
from extract import SYMBOLS
from history import ROOT, FIRST, urls
from legacy import read, parse
from upstox_history import candles


def alternate(day, info):
    stamp = day.strftime("%d%b%Y").upper()
    url = f"https://archives.nseindia.com/content/historical/EQUITIES/{day.year}/{stamp[2:5]}/cm{stamp}bhav.csv.zip"
    path = ROOT / f"cm-{day}.zip"
    if not path.exists():
        response = requests.get(url, timeout=30)
        response.raise_for_status()
        path.write_bytes(response.content)
    info["alternate"] = {"url": url, "sha256": sha256(path.read_bytes()).hexdigest()}
    with ZipFile(path) as z, z.open(z.namelist()[0]) as f:
        return {row["SYMBOL"]: float(row["CLOSE"]) for row in csv.DictReader(TextIOWrapper(f))
                if row["SERIES"] == "EQ" and row["SYMBOL"] in SYMBOLS
                and parse(row["TIMESTAMP"]) == str(day)}


def legacy_rows():
    rows, sources, events = [], {}, set()
    index = candles("NIFTY")
    status = dict(json.loads(line) for line in (ROOT/"downloads.jsonl").read_text().splitlines())
    trading = {k for k in index if str(FIRST) <= k < str(START)}
    if not trading <= status.keys():
        raise ValueError("Legacy downloader incomplete")
    for key in sorted(trading):
        day = date.fromisoformat(key)
        report = read(day)
        info = {k: {"url": urls(day)[k], "sha256": v} for k, v in report["hashes"].items()}
        spot = report["spot"]
        if set(spot) != SYMBOLS:
            spot.update(alternate(day, info))
            if "NIFTY" not in spot:
                spot["NIFTY"] = index[key][4]
                info["index"] = "Upstox NIFTY EOD"
        if not report["contracts"] and key == "2021-03-30":
            # No contracts available. Keep spot history only, never use as an entry.
            report["contracts"] = {s: dict(expiry=None, listed=False) for s in SYMBOLS}
        if set(report["contracts"]) != SYMBOLS or set(spot) != SYMBOLS:
            raise ValueError(f"Missing instruments {day}")
        sources[key] = info
        for symbol, ex, purpose in report["events"]:
            events.add((symbol, parse(ex), purpose))
        for symbol in sorted(SYMBOLS):
            contract = report["contracts"][symbol]
            price = spot[symbol]
            expiry = contract["expiry"]
            final = contract.get("settlement")
            if "settlement" in contract and final is None and day.year == 2015:
                final = price
            item = dict(symbol=symbol, date=key, spot=price, expiry=expiry, settlement=final,
                        listed=contract["listed"], lot=contract.get("lot"))
            # Legacy files only guarantee traded strikes, so require both sides.
            chain = {(k, side): value for k, side, value in contract.get("options", [])}
            if chain:
                strike = min({k for k, side in chain}, key=lambda k: (abs(price-k), k))
                item.update(strike=strike, CE=chain.get((strike, "CE")), PE=chain.get((strike, "PE")))
            rows.append(item)
    return rows, sources, sorted(events)


def volatility(keys):
    vix = candles("VIX")
    values = {d: vix[d][4] for d in keys if d in vix}
    for day in set(keys) - values.keys():
        with ZipFile(ROOT/"prices"/f"{day}.zip") as z:
            name = next(n for n in z.namelist() if n.lower().startswith("pd"))
            for row in csv.reader(z.read(name).decode("latin1").splitlines()):
                if len(row) > 8 and row[3].strip().upper() == "INDIA VIX":
                    values[day] = float(row[8])
    if set(values) != set(keys) or min(values.values()) <= 0:
        raise ValueError("Incomplete India VIX history")
    return values
