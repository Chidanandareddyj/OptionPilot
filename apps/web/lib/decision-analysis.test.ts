import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestError, mergeCompareDecision } from "@optionpilot/shared";
import { prepareDecisionAnalysis } from "./decision-analysis.ts";

const UNDERLYING = "NSE_EQ|INE002A01018";
const OTHER_UNDERLYING = "NSE_EQ|INE009A01021";
const CUTOFF = Date.parse("2026-12-29T15:30:00+05:30");
const NEXT_EXPIRY = "2027-01-05";

const freshChain = {
  data: [
    {
      strike_price: 1500,
      underlying_spot_price: 1480,
      call_options: {
        instrument_key: "NSE_FO|NEW_CALL",
        market_data: { ltp: 20, bid_price: 19.8, ask_price: 20.2, oi: 100_000 },
        option_greeks: { iv: 20 },
      },
      put_options: {
        instrument_key: "NSE_FO|NEW_PUT",
        market_data: { ltp: 35, bid_price: 34.8, ask_price: 35.2, oi: 100_000 },
        option_greeks: { iv: 20 },
      },
    },
  ],
};

test("an expired saved analysis is rebuilt from the next live chain and fresh lot size", async () => {
  const saved = {
    underlying_key: UNDERLYING,
    expiry_date: "2026-12-29",
    lot_size: 250,
    underlying_spot_price: 1200,
    long_straddle: {
      strike_price: 1200,
      call_instrument_key: "NSE_FO|OLD_CALL",
      put_instrument_key: "NSE_FO|OLD_PUT",
    },
    stale_expiry_only_field: "must not survive",
  };
  const optionRequests: string[] = [];
  const lotRequests: string[] = [];
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const prepared = await prepareDecisionAnalysis(
      { result: saved, fallbackCompanyName: "RELIANCE", now: CUTOFF },
      {
        loadContracts: async (underlyingKey) => {
          assert.equal(underlyingKey, UNDERLYING);
          return [
            { underlying_key: UNDERLYING, expiry: "2027-01-26" },
            { underlying_key: OTHER_UNDERLYING, expiry: "2026-12-30" },
            { underlying_key: UNDERLYING, expiry: NEXT_EXPIRY },
          ];
        },
        getOptions: async (underlyingKey, expiryDate) => {
          assert.equal(underlyingKey, UNDERLYING);
          optionRequests.push(expiryDate);
          return freshChain;
        },
        getLotSize: async (underlyingKey, expiryDate) => {
          assert.equal(underlyingKey, UNDERLYING);
          lotRequests.push(expiryDate);
          return 75;
        },
        getDailyCloses: async () => [1470, 1460],
      },
    );

    assert.equal(prepared.rolled, true);
    assert.equal(prepared.expiryDate, NEXT_EXPIRY);
    assert.deepEqual(optionRequests, [NEXT_EXPIRY]);
    assert.deepEqual(lotRequests, [NEXT_EXPIRY]);
    assert.equal(prepared.result.underlying_key, UNDERLYING);
    assert.equal(prepared.result.company_name, "RELIANCE");
    assert.equal(prepared.result.expiry_date, NEXT_EXPIRY);
    assert.equal(prepared.result.lot_size, 75);
    assert.equal(prepared.result.underlying_spot_price, 1480);
    assert.equal("stale_expiry_only_field" in prepared.result, false);

    const straddle = prepared.result.long_straddle as { call_instrument_key: string; put_instrument_key: string };
    assert.equal(straddle.call_instrument_key, "NSE_FO|NEW_CALL");
    assert.equal(straddle.put_instrument_key, "NSE_FO|NEW_PUT");
    assert.equal(JSON.stringify(prepared.result).includes("NSE_FO|OLD_"), false);

    const oldDecision = { compare: true, left: { expiry_date: "2026-12-29" }, right: { expiry_date: "2026-12-29" } };
    const stored = mergeCompareDecision(prepared.rolled ? null : oldDecision, "left", { expiry_date: prepared.expiryDate });
    assert.deepEqual(stored, { compare: true, left: { expiry_date: NEXT_EXPIRY }, right: null });
  } finally {
    console.warn = originalWarn;
  }
});

test("a live saved analysis keeps its result and does not query contract expiries", async () => {
  const saved = { underlying_key: UNDERLYING, expiry_date: "2026-12-30", long_straddle: { saved: true } };
  const prepared = await prepareDecisionAnalysis(
    { result: saved, now: CUTOFF },
    {
      loadContracts: async () => {
        throw new Error("must not be called");
      },
      getOptions: async (_underlyingKey, expiryDate) => {
        assert.equal(expiryDate, "2026-12-30");
        return freshChain;
      },
      getLotSize: async () => 75,
      getDailyCloses: async () => {
        throw new Error("history unavailable");
      },
    },
  );

  assert.equal(prepared.rolled, false);
  assert.equal(prepared.result, saved);
  assert.equal(prepared.lotSize, 75);
  assert.deepEqual(prepared.closes, []);
});

test("an expired analysis with no live contract fails instead of ranking stale legs", async () => {
  await assert.rejects(
    prepareDecisionAnalysis(
      { result: { underlying_key: UNDERLYING, expiry_date: "2026-12-29" }, now: CUTOFF },
      {
        loadContracts: async () => [{ underlying_key: OTHER_UNDERLYING, expiry: NEXT_EXPIRY }],
        getOptions: async () => {
          throw new Error("must not fetch an old chain");
        },
        getLotSize: async () => {
          throw new Error("must not fetch an old lot size");
        },
        getDailyCloses: async () => [],
      },
    ),
    (error: unknown) => error instanceof BadRequestError && /No live expiry/.test(error.message),
  );
});
