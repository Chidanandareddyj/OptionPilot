"""Independent daily price cross-check and India VIX history, no credentials."""
import json
from collections import Counter
import time
from urllib.parse import quote

import requests

from download import DATA

CACHE = DATA / "upstox"
KEYS = {
    "NIFTY": "NSE_INDEX|Nifty 50", "VIX": "NSE_INDEX|India VIX",
    "INFY": "NSE_EQ|INE009A01021", "TCS": "NSE_EQ|INE467B01029",
    "ICICIBANK": "NSE_EQ|INE090A01021", "SBIN": "NSE_EQ|INE062A01020",
    "AXISBANK": "NSE_EQ|INE238A01034", "LT": "NSE_EQ|INE018A01030",
    "SUNPHARMA": "NSE_EQ|INE044A01036", "MARUTI": "NSE_EQ|INE585B01010",
    "M&M": "NSE_EQ|INE101A01026", "BHARTIARTL": "NSE_EQ|INE397D01024",
}


def candles(symbol):
    rows = json.loads((CACHE/f"{symbol}.json").read_text())
    counts = Counter(row[0][:10] for row in rows)
    return {r[0][:10]: r for r in rows if counts[r[0][:10]] == 1}


if __name__ == "__main__":
    CACHE.mkdir(exist_ok=True)
    with requests.Session() as session:
        for symbol, key in KEYS.items():
            path = CACHE/f"{symbol}.json"
            if path.exists():
                continue
            rows = []
            for start, end in [("2015-01-01", "2024-07-05"), ("2024-07-06", "2026-11-30")]:
                url = f"https://api.upstox.com/v3/historical-candle/{quote(key, safe='')}/days/1/{end}/{start}"
                for attempt in range(3):
                    try:
                        result = session.get(url, timeout=35)
                        result.raise_for_status()
                        batch = result.json()["data"]["candles"]
                        if not batch or any(not start <= r[0][:10] <= end for r in batch):
                            raise ValueError("Missing or misdated candles")
                        rows.extend(batch)
                        break
                    except requests.RequestException:
                        if attempt == 2:
                            raise
                        time.sleep(3)
            if len({r[0][:10] for r in rows}) != len(rows):
                print(symbol, "ambiguous days excluded from checks")
            path.write_text(json.dumps(sorted(rows)))
            print(symbol, len(rows), flush=True)
