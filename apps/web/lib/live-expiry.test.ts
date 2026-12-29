import assert from "node:assert/strict";
import { test } from "node:test";
import { nearestLiveInstrument, resolveLiveInstrument } from "./live-expiry.ts";
import { getOptionContracts } from "../upstoxservices/getOptionContracts.ts";

const UNDERLYING = "NSE_EQ|INE002A01018";
const OTHER_UNDERLYING = "NSE_EQ|INE009A01021";
const CUTOFF = Date.parse("2026-12-29T15:30:00+05:30");

test("the 15:30 IST expiry cutoff is exclusive", () => {
  const contracts = [{ underlying_key: UNDERLYING, expiry: "2026-12-29" }];
  assert.equal(nearestLiveInstrument(contracts, UNDERLYING, CUTOFF - 1)?.expiry, "2026-12-29");
  assert.equal(nearestLiveInstrument(contracts, UNDERLYING, CUTOFF), null);
});

test("nearest live selection handles unsorted data and keeps the exact underlying", () => {
  const selected = nearestLiveInstrument(
    [
      { underlying_key: OTHER_UNDERLYING, expiry: "2026-12-30" },
      { underlying_key: UNDERLYING, expiry: "2027-01-26" },
      { underlying_key: UNDERLYING, expiry: "2026-12-29" },
      { underlying_key: UNDERLYING, expiry: "2027-01-05" },
      { underlying_key: UNDERLYING, expiry: "2026-12-30" },
      { underlying_key: UNDERLYING, expiry: "not-a-date" },
      { underlying_key: UNDERLYING },
    ],
    UNDERLYING,
    CUTOFF,
  );
  assert.equal(selected?.expiry, "2026-12-30");
  assert.equal(selected?.underlying_key, UNDERLYING);
});

test("a nonempty expired current_month response falls back to all underlying contracts", async () => {
  const requested: string[] = [];
  const selected = await resolveLiveInstrument({
    underlyingKey: UNDERLYING,
    candidates: [
      { underlying_key: UNDERLYING, expiry: "2026-12-29" },
      { underlying_key: UNDERLYING, expiry: "2026-11-24" },
    ],
    now: CUTOFF,
    loadContracts: async (underlyingKey) => {
      requested.push(underlyingKey);
      return [
        { underlying_key: UNDERLYING, expiry: "2027-01-26", lot_size: 250 },
        { underlying_key: OTHER_UNDERLYING, expiry: "2026-12-30", lot_size: 999 },
        { underlying_key: UNDERLYING, expiry: "2027-01-05", lot_size: 75 },
      ];
    },
  });
  assert.deepEqual(requested, [UNDERLYING]);
  assert.equal(selected?.expiry, "2027-01-05");
  assert.equal(selected?.lot_size, 75);
});

test("a live search result does not need the contract fallback", async () => {
  const selected = await resolveLiveInstrument({
    underlyingKey: UNDERLYING,
    candidates: [{ underlying_key: UNDERLYING, expiry: "2026-12-30" }],
    now: CUTOFF,
    loadContracts: async () => {
      throw new Error("must not be called");
    },
  });
  assert.equal(selected?.expiry, "2026-12-30");
});

test("the contract fallback queries Upstox by underlying without an expiry", async () => {
  const urls: URL[] = [];
  const contracts = await getOptionContracts(UNDERLYING, (async (url: string | URL | Request) => {
    const parsed = new URL(String(url));
    urls.push(parsed);
    return Response.json({ data: [{ underlying_key: UNDERLYING, expiry: "2026-12-30" }] });
  }) as typeof fetch);

  assert.equal(contracts.length, 1);
  assert.equal(urls[0]?.searchParams.get("instrument_key"), UNDERLYING);
  assert.equal(urls[0]?.searchParams.has("expiry_date"), false);
});
