"""Collect dated equity actions from the NSE Bhavcopy CM MCP service."""
import json
import requests

from extract import SYMBOLS
from download import DATA

URL = "https://mcp.nseindia.in/bhavcopy/cm/mcp"
OUTPUT = DATA / "nse_actions.json"


def rpc(session, method, params, number=None):
    body = dict(jsonrpc="2.0", method=method, params=params)
    if number is not None:
        body["id"] = number
    r = session.post(URL, json=body, timeout=30)
    r.raise_for_status()
    if "mcp-session-id" in r.headers:
        session.headers["mcp-session-id"] = r.headers["mcp-session-id"]
    if number is not None:
        return r.json()["result"]


def download():
    actions = []
    with requests.Session() as session:
        session.headers["Accept"] = "application/json, text/event-stream"
        rpc(session, "initialize", dict(protocolVersion="2025-06-18", capabilities={},
            clientInfo={"name": "OptionPilot", "version": "1.0"}), 1)
        rpc(session, "notifications/initialized", {})
        for i, symbol in enumerate(sorted(SYMBOLS - {"NIFTY"}), 2):
            args = dict(symbol=symbol, fromDate="2015-01-01", toDate="2026-11-30")
            reply = rpc(session, "tools/call", dict(name="get_corporate_actions", arguments=args), i)
            result = json.loads(reply["content"][0]["text"])
            if result["symbol"] != symbol or result["count"] != len(result["actions"]):
                raise ValueError(str(result)[:180])
            actions.extend(dict(row, symbol=symbol) for row in result["actions"])
            print(symbol, result["count"], flush=True)
    OUTPUT.write_text(json.dumps(actions, indent=2))


if __name__ == "__main__":
    download()
