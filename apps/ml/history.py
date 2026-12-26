"""Backfill legacy NSE price reports and derivatives archives."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from io import BytesIO
from zipfile import ZipFile, BadZipFile
import json
import threading
import time

import requests
from download import DATA, START

ROOT = DATA / "legacy"
FIRST = date(2015, 1, 1)
local = threading.local()


def urls(day):
    stamp = day.strftime("%d%b%Y").upper()
    return {
        "prices": f"https://archives.nseindia.com/archives/equities/bhavcopy/pr/PR{day:%d%m%y}.zip",
        "fo": f"https://archives.nseindia.com/content/historical/DERIVATIVES/{day.year}/{stamp[2:5]}/fo{stamp}bhav.csv.zip",
    }


def fetch(day):
    if not hasattr(local, "session"):
        local.session = requests.Session()
    result = {}
    for name, source in urls(day).items():
        if name == "fo" and day.year == 2015:
            continue  # Contracts are inside the 2015 daily price bundle.
        path = ROOT / name / f"{day}.zip"
        if path.exists():
            result[name] = "ok"
            continue
        for attempt in range(3):
            time.sleep(0.32 + 2 * attempt)
            try:
                r = local.session.get(source, timeout=(6, 15))
                if r.status_code in (403, 404):
                    result[name] = str(r.status_code)
                    break
                r.raise_for_status()
                with ZipFile(BytesIO(r.content)) as z:
                    if z.testzip():
                        raise BadZipFile()
                path.with_suffix(".part").write_bytes(r.content)
                path.with_suffix(".part").replace(path)
                result[name] = "ok"
                break
            except (requests.RequestException, BadZipFile) as e:
                result[name] = str(e)
        if name == "prices" and result[name] == "404" and day.weekday() >= 5:
            break
    return result


if __name__ == "__main__":
    for kind in ("prices", "fo"):
        (ROOT / kind).mkdir(exist_ok=True, parents=True)
    from upstox_history import candles
    days = sorted(date.fromisoformat(day) for day in candles("NIFTY")
                  if str(FIRST) <= day < str(START))
    with ThreadPoolExecutor(5) as pool, (ROOT/"downloads.jsonl").open("w") as out:
        for i, (day, status) in enumerate(zip(days, pool.map(fetch, days))):
            print(json.dumps([str(day), status]), file=out, flush=True)
            if i % 100 == 0:
                print(day, status, flush=True)
