"""Normalize the two historical NSE report layouts without forward filling."""
import csv
from datetime import date, datetime
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
import json
from math import gcd
import re
from zipfile import ZipFile

from extract import SYMBOLS
from history import ROOT

CACHE = ROOT / "daily"
VERSION = "1"
PATTERN = re.compile(rb"^(?:FUT|OPT)(?:IDX|STK) *,(" + b"|".join(
    re.escape(s.encode()) for s in sorted(SYMBOLS)) + rb") *,", re.MULTILINE)


@lru_cache(None)
def parse(value):
    return datetime.strptime(value, "%d/%m/%Y" if "/" in value else "%d-%b-%Y").date().isoformat()


def cash(z, day):
    spot, events = {}, []
    for n in z.namelist():
        prefix = n[:2].lower()
        if prefix not in ("pd", "bc") or not n.lower().endswith(".csv"):
            continue
        if n[2:8] != day.strftime("%d%m%y"):
            continue
        for row in csv.reader(z.read(n).decode("latin1").splitlines()):
            if len(row) < 10:
                continue
            if prefix == "bc":
                if row[0].strip() == "EQ" and row[1].strip() in SYMBOLS and row[6].strip():
                    events.append([row[1].strip(), row[6].strip(), row[9].strip()])
                continue
            symbol = row[2].strip()
            if row[3].strip().upper() in ("CNX NIFTY", "NIFTY 50"):
                symbol = "NIFTY"
            elif row[1].strip() != "EQ" or symbol not in SYMBOLS:
                continue
            spot[symbol] = float(row[8])
    return spot, events


def derivatives(data, day, nested):
    futures = {s: {} for s in SYMBOLS}
    chains = {s: {} for s in SYMBOLS}
    units = {}
    for match in PATTERN.finditer(data):
        end = data.find(b"\n", match.start())
        row = data[match.start():end if end >= 0 else None].decode("ascii").strip().split(",")
        symbol = match[1].decode()
        expiry = parse(row[2].strip())
        if not nested and parse(row[14].strip()) != day:
            raise ValueError(f"Bad timestamp {day}")
        if row[0].startswith("FUT"):
            futures[symbol][expiry] = row
        elif day < expiry:
            key = (symbol, expiry)
            if not nested:
                units[key] = gcd(units.get(key, 0), int(float(row[12])))
            if float(row[11 if nested else 10]) > 0:
                chains[symbol].setdefault(expiry, {})[float(row[3]), row[4].strip()] = row
    results = {}
    for s, by_expiry in futures.items():
        active = [e for e in by_expiry if e > day]
        if not active:
            continue
        exp = min(active)
        front = by_expiry[exp]
        item = {"expiry": exp, "listed": bool(chains[s].get(exp))}
        if day in by_expiry:
            item["settlement"] = None if nested else float(by_expiry[day][9])
        if nested:
            if int(float(front[10])):
                item["lot"] = int(front[9]) // int(float(front[10]))
        else:
            # OI is measured in units. Verify the inferred lot using turnover.
            lot = gcd(units.get((s, exp), 0), int(float(front[12])))
            if lot and int(float(front[10])):
                avg = float(front[11]) * 100000 / (int(float(front[10])) * lot)
                if float(front[7]) - .05 <= avg <= float(front[6]) + .05:
                    item["lot"] = lot
        chain = chains[s].get(exp, {})
        if chain:
            item["options"] = [[k, side, float(row[8])] for (k, side), row in chain.items()]
        results[s] = item
    return results


def read(day):
    key = day.isoformat()
    target = CACHE / f"{key}.json"
    if target.exists():
        try:
            record = json.loads(target.read_text())
        except json.JSONDecodeError:
            record = {"version": None}
        if record["version"] == VERSION:
            return record
    record = dict(version=VERSION, spot={}, events=[], contracts={}, hashes={})
    for kind in ("prices", "fo"):
        path = ROOT/kind/f"{day}.zip"
        if not path.exists():
            continue
        content = path.read_bytes()
        record["hashes"][kind] = sha256(content).hexdigest()
        with ZipFile(BytesIO(content)) as z:
            if kind == "prices":
                record["spot"], record["events"] = cash(z, day)
                if day.year == 2015:
                    name = f"fo{day:%d%m%Y}"
                    if name+".zip" in z.namelist():
                        with ZipFile(BytesIO(z.read(name+".zip"))) as f:
                            data = f.read(name+".csv") + b"\n" + f.read(f"op{day:%d%m%Y}.csv")
                            record["contracts"] = derivatives(data, key, True)
            else:
                record["contracts"] = derivatives(z.read(z.namelist()[0]), key, False)
    CACHE.mkdir(exist_ok=True)
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(record))
    tmp.replace(target)
    return record


if __name__ == "__main__":
    for line in (ROOT/"downloads.jsonl").read_text().splitlines():
        day, status = json.loads(line)
        if "ok" in status.values():
            read(date.fromisoformat(day))
