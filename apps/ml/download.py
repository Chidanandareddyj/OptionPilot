"""Cache original NSE equity derivatives reports. Re-run to retry missing dates."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from io import BytesIO
from pathlib import Path
import argparse
import json
import threading
import time
from zipfile import ZipFile, BadZipFile

import requests

DATA = Path(__file__).resolve().parent / "data"
RAW = DATA / "raw"
START = date(2024, 7, 8)
END = date(2026, 11, 30)
local = threading.local()


def url(day):
    return f"https://archives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_{day:%Y%m%d}_F_0000.csv.zip"


def fetch(day):
    path = RAW / f"{day}.zip"
    if path.exists():
        return "cached"
    if not hasattr(local, "session"):
        local.session = requests.Session()
    for attempt in range(3):
        try:
            time.sleep(0.4 + attempt * 2)
            r = local.session.get(url(day), timeout=(8, 25))
            if r.status_code == 404:
                return "unavailable"
            r.raise_for_status()
            with ZipFile(BytesIO(r.content)) as z:
                if len(z.namelist()) != 1 or z.namelist()[0] != url(day).split("/")[-1][:-4]:
                    return "unexpected archive"
                if z.testzip():
                    raise BadZipFile()
            path.with_suffix(".part").write_bytes(r.content)
            path.with_suffix(".part").replace(path)
            return "downloaded"
        except (requests.RequestException, BadZipFile) as exc:
            error = str(exc)
    return "failed " + error


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--start", type=date.fromisoformat, default=START)
    parser.add_argument("--end", type=date.fromisoformat, default=END)
    args = parser.parse_args()
    if not START <= args.start <= args.end < date.today():
        parser.error("Expected completed dates from July 8, 2024 onwards")
    RAW.mkdir(parents=True, exist_ok=True)
    days = [args.end - timedelta(days=i) for i in range((args.end - args.start).days + 1)]
    with ThreadPoolExecutor(3) as pool:
        statuses = {}
        for day, status in zip(days, pool.map(fetch, days)):
            statuses[str(day)] = status
            if len(statuses) % 20 == 0:
                print(day, status, flush=True)
    (DATA / "downloads.json").write_text(json.dumps(statuses, indent=2))
    if any(v.startswith(("failed", "unexpected")) for v in statuses.values()):
        raise SystemExit("Check data/downloads.json and retry")
