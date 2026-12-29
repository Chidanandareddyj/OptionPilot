"""Extract only contemporaneous front-month futures and traded option quotes."""
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from io import BytesIO
import json
import re
from zipfile import ZipFile

from download import DATA, RAW, START
from extract import SYMBOLS
from history import ROOT
from legacy import parse

STORE = DATA / "market"
SYMBOL_RE = re.compile(rb",(" + b"|".join(re.escape(s.encode()) for s in sorted(SYMBOLS)) + rb") *,")


def read_archive(day):
    if day.year == 2015:
        with ZipFile(ROOT/"prices"/f"{day}.zip") as bundle:
            with ZipFile(BytesIO(bundle.read(f"fo{day:%d%m%Y}.zip"))) as z:
                return z.read(f"fo{day:%d%m%Y}.csv") + b"\n" + z.read(f"op{day:%d%m%Y}.csv")
    folder = RAW if day >= START else ROOT/"fo"
    with ZipFile(folder/f"{day}.zip") as z:
        return z.read(z.namelist()[0])


def quotes(iso):
    day = date.fromisoformat(iso)
    data = read_archive(day)
    modern = day >= START
    nested = day.year == 2015
    futures = {s: {} for s in SYMBOLS}
    chains = {}
    if modern:
        fields = data.split(b"\n", 1)[0].decode("utf-8-sig").strip().split(",")
        idx = [fields.index(k) for k in ("FininstrmActlXpryDt", "ClsPric", "TtlTradgVol",
                                         "OpnIntrst", "FinInstrmTp", "StrkPric", "OptnTp")]
    for m in SYMBOL_RE.finditer(data):
        start = data.rfind(b"\n", 0, m.start()) + 1
        end = data.find(b"\n", m.end())
        row = data[start:end if end >= 0 else None].split(b",")
        symbol = m[1].decode()
        if modern:
            if row[0].decode() != iso or row[7].strip() != m[1]:
                raise ValueError(iso)
            expiry, close, volume, oi, kind, strike, side = [row[i] for i in idx]
            expiry = expiry.decode()
            future = kind in (b"STF", b"IDF")
        else:
            if row[1].strip() != m[1]:
                continue
            expiry = parse(row[2].strip().decode())
            future = row[0].startswith(b"FUT")
            if not nested and parse(row[14].strip().decode()) != iso:
                raise ValueError(iso)
            strike, side = row[3:5]
            if nested and future:
                close, oi, volume = row[6], row[7], row[10]
            else:
                close, oi, volume = row[8], row[9 if nested else 12], row[11 if nested else 10]
        if expiry <= iso:
            continue
        if future:
            futures[symbol][expiry] = [float(close), float(volume), float(oi)]
        elif float(volume) > 0 and float(close) > 0:
            chains.setdefault((symbol, expiry), []).append([float(strike), side.strip().decode(), float(close)])
    result = {}
    for symbol, series in futures.items():
        expiry = min(series)
        result[symbol] = [expiry, *series[expiry], chains.get((symbol, expiry), [])]
    return iso, result


def collect():
    dates = sorted(json.loads((DATA/"history/sources.json").read_text()))
    STORE.mkdir(exist_ok=True)
    with ProcessPoolExecutor(3) as pool:
        for year in sorted({d[:4] for d in dates}):
            path = STORE/f"{year}.json"
            if path.exists():
                continue
            days = [d for d in dates if d.startswith(year) and d != "2021-03-30"]
            values = dict(pool.map(quotes, days, chunksize=5))
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(values))
            tmp.replace(path)
            print(year, len(days), flush=True)


if __name__ == "__main__":
    collect()
