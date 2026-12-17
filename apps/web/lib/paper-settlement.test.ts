import assert from "node:assert/strict";
import { test } from "node:test";
import { createPaperSettlementHandler, istDate, upstoxExpiryDailyClose } from "./paper-settlement.ts";

test("settlement cron authorizes requests before reading candidates", async () => {
  let reads = 0;
  const handler = createPaperSettlementHandler({
    secret: "secret", now: () => new Date("2026-12-18T12:00:00Z"),
    candidates: async () => { reads += 1; return []; }, dailyClose: async () => null, settle: async () => true,
  });
  assert.equal((await handler(new Request("https://test"))).status, 401);
  assert.equal(reads, 0);
});

test("settles no-trade decisions without asking for a market price", async () => {
  const writes: unknown[][] = [];
  let closeCalls = 0;
  const handler = createPaperSettlementHandler({
    secret: "secret", now: () => new Date("2026-12-18T12:00:00Z"),
    candidates: async (throughDate) => {
      assert.equal(throughDate, "2026-12-18");
      return [{ id: "paper-1", company: "RELIANCE", expiryDate: "2026-12-17", frozenDecision: { best: null, quant_only: null }, analysisSnapshot: {} }];
    },
    dailyClose: async () => { closeCalls += 1; return 1; },
    settle: async (...args) => { writes.push(args); return true; },
  });
  const response = await handler(new Request("https://test", { headers: { authorization: "Bearer secret" } }));
  assert.deepEqual(await response.json(), { settled: 1, skipped: 0, failed: 0 });
  assert.equal(closeCalls, 0);
  assert.equal(writes.length, 1);
  assert.equal(writes[0]?.[1], null);
  assert.deepEqual(writes[0]?.[2], {
    selected: null, quantOnly: null,
    settlement: { price: null, date: "2026-12-17", source: "no_trade_no_market_data" },
  });
});

test("IST date uses the exchange timezone", () => {
  assert.equal(istDate(new Date("2026-12-17T19:00:00Z")), "2026-12-18");
});

test("a same-day trade before market close stays open without fetching a provisional price", async () => {
  let reads = 0;
  const handler = createPaperSettlementHandler({
    secret: "secret", now: () => new Date("2026-12-17T09:59:00Z"),
    candidates: async () => [{
      id: "paper", company: "TEST", expiryDate: "2026-12-17", analysisSnapshot: { underlying_key: "TEST" },
      frozenDecision: { best: { key: "long_straddle" }, quant_only: null, expiry_date: "2026-12-17" },
    }],
    dailyClose: async () => { reads++; return 100; },
    settle: async () => assert.fail("unexpected early settlement"),
  });
  const response = await handler(new Request("https://test", { headers: { authorization: "Bearer secret" } }));
  assert.deepEqual(await response.json(), { settled: 0, skipped: 1, failed: 0 });
  assert.equal(reads, 0);
});

test("Upstox expiry close requests only the expiry date and rejects nearby candles", async () => {
  process.env.UPSTOX_API_KEY = "test-token";
  let requested = "";
  const close = await upstoxExpiryDailyClose("NSE_EQ|TEST", "2026-12-17", (async (url: string | URL | Request) => {
    requested = String(url);
    return Response.json({ data: { candles: [["2026-12-16T00:00:00+05:30", 10, 12, 9, 11, 5, 1]] } });
  }) as typeof fetch);
  assert.match(requested, /\/days\/1\/2026-12-17\/2026-12-17$/);
  assert.equal(close, null);
});
