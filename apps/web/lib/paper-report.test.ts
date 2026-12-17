import test from "node:test";
import assert from "node:assert/strict";
import { paperReport, type PaperRow } from "./paper-report.ts";
import { rankDecision, scoreStrategies } from "@optionpilot/shared";
import { paperCosts } from "./paper-costs.ts";
import { createPaperSettlementHandler } from "./paper-settlement.ts";

const result = { key: "spread", gross: 100, net: 50, brier: 0.16, budgetBreached: false, evError: -5 };
const row: PaperRow = {
  selectedKey: "spread", quantKey: "spread", expiryDate: "2026-12-24",
  settledAt: new Date(), outcome: { selected: result, quantOnly: result },
};

test("cash stays in the comparison without inflating trade counts", () => {
  const report = paperReport([
    row,
    { ...row, selectedKey: null, outcome: { selected: null, quantOnly: { ...result, net: -15 } } },
    { ...row, selectedKey: null, quantKey: null, settledAt: null, outcome: null },
    { ...row, expiryDate: "2027-01-05", outcome: { selected: { ...result, net: -80, budgetBreached: true }, quantOnly: result } },
  ]);
  assert.equal(report.skipped, 2);
  assert.equal(report.pending, 0);
  assert.equal(report.selected.count, 2);
  assert.equal(report.selected.breaches, 1);
  assert.equal(report.selected.wins, 1);
  assert.equal(report.selected.net, -30);
  assert.equal(report.selected.errorSum, -10);
  assert.equal(report.quantOnly.net, 85);
  assert.deepEqual(report.months[1], ["2026-12", { count: 2, selected: 50, quantOnly: 35 }]);
});

test("missing, incomplete or mismatched settlements cannot bias either total", () => {
  const report = paperReport([{ ...row, settledAt: null }, { ...row, outcome: { selected: result } }, { ...row, quantKey: "other" }]);
  assert.equal(report.pending, 3);
  assert.equal(report.selected.count + report.quantOnly.count, 0);
  assert.deepEqual(report.months, []);
});

test("frozen quotes through expiry and reporting, including a model veto", async () => {
  assert.throws(() => paperCosts({ PAPER_SLIPPAGE_PER_UNIT_INR: "-1" }));
  const tradingCosts = paperCosts({ PAPER_FEE_PER_ORDER_INR: "5", PAPER_SLIPPAGE_PER_UNIT_INR: "0.1" });
  const now = Date.parse("2026-12-01T06:00:00Z");
  const scored = scoreStrategies({
    now, lotSize: 100, view: "volatile", closes: [], maxLoss: 500, tradingCosts,
    result: {
      expiry_date: "2026-12-24", underlying_key: "TEST",
      long_straddle: { call_instrument_key: "C", put_instrument_key: "P", strike_price: 100 },
    },
    chain: { data: [{
      strike_price: 100, underlying_spot_price: 100,
      call_options: { instrument_key: "C", option_greeks: { iv: 40 }, market_data: { ask_price: 2, bid_price: 1.9, oi: 5000 } },
      put_options: { instrument_key: "P", option_greeks: { iv: 40 }, market_data: { ask_price: 2, bid_price: 1.9, oi: 5000 } },
    }] },
  });
  const picks = [rankDecision(scored, null), rankDecision(scored, { best: "none", viable: {}, confidence: null })];
  const candidates = picks.map((pick, index) => ({
    id: String(index), company: "Test", expiryDate: pick.expiry_date, analysisSnapshot: { underlying_key: "TEST" },
    frozenDecision: JSON.parse(JSON.stringify({ ...pick, scored_at: new Date(now).toISOString() })),
  }));
  const rows: PaperRow[] = [];
  let reads = 0;
  const handler = createPaperSettlementHandler({
    secret: "fixture", now: () => new Date("2026-12-24T12:00:00Z"), candidates: async () => candidates,
    dailyClose: async () => { reads++; return 110; },
    settle: async (id, price, outcome, settledAt) => {
      const pick = picks[Number(id)];
      assert.equal(price, 110);
      rows.push({ selectedKey: pick.best?.key ?? null, quantKey: pick.quant_only?.key ?? null, expiryDate: pick.expiry_date, settledAt, outcome });
      return true;
    },
  });
  const response = await handler(new Request("https://test", { headers: { authorization: "Bearer fixture" } }));
  assert.equal((await response.json()).settled, 2);
  assert.equal(reads, 1);
  const report = paperReport(rows);
  assert.equal(report.selected.gross, 600);
  assert.equal(report.selected.net, 570);
  assert.equal(report.quantOnly.net, 1140);
  assert.equal(report.skipped, 1);
});
