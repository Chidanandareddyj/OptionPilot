import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLegs, payoff, rankDecision, scoreStrategies, type Chain, type Leg } from "./decision.ts";

const leg = (type: "CE" | "PE", strike: number, qty: number, premium: number): Leg => ({
  type,
  strike,
  qty,
  premium,
  instrument_key: `${type}${strike}`,
});

test("bull call spread payoff is capped on both sides", () => {
  const spread = [leg("CE", 100, 1, 6), leg("CE", 110, -1, 2)];
  assert.equal(payoff(spread, 90), -4);
  assert.equal(payoff(spread, 104), 0);
  assert.equal(payoff(spread, 107), 3);
  assert.equal(payoff(spread, 130), 6);
  const m = analyzeLegs(spread, 105, 0.25, 0.1);
  assert.equal(m.maxLoss, 4);
  assert.equal(m.maxProfit, 6);
  assert.deepEqual(m.breakevens, [104]);
});

test("fixed modeled costs shift payoff, max loss, max profit and POP consistently", () => {
  const spread = [leg("CE", 100, 1, 6), leg("CE", 110, -1, 2)];
  const gross = analyzeLegs(spread, 105, 0.25, 0.1);
  const net = analyzeLegs(spread, 105, 0.25, 0.1, 1);
  assert.ok(Math.abs(net.ev - (gross.ev - 1)) < 1e-12);
  assert.equal(net.maxLoss, gross.maxLoss! + 1);
  assert.equal(net.maxProfit, gross.maxProfit! - 1);
  assert.ok(net.pop < gross.pop);
});

test("long straddle POP is a probability and rises with IV", () => {
  const straddle = [leg("CE", 100, 1, 5), leg("PE", 100, 1, 5)];
  const low = analyzeLegs(straddle, 100, 0.2, 0.25).pop;
  const high = analyzeLegs(straddle, 100, 0.4, 0.25).pop;
  assert.ok(low > 0 && low < 1 && high > 0 && high < 1);
  assert.ok(high > low);
});

test("short straddle has no finite maximum loss", () => {
  const m = analyzeLegs([leg("CE", 100, -1, 5), leg("PE", 100, -1, 5)], 100, 0.2, 0.25);
  assert.equal(m.undefinedRisk, true);
  assert.equal(m.maxProfit, 10);
  assert.equal(m.maxLoss, null);
});

test("fractional strikes and tails are integrated without a rupee grid", () => {
  const butterfly = [leg("CE", 100, 1, 1.1), leg("CE", 100.5, -2, 0.6), leg("CE", 101, 1, 0.2)];
  const m = analyzeLegs(butterfly, 100.5, 0.2, 0.25);
  assert.deepEqual(m.breakevens, [100.1, 100.9]);
  assert.ok(m.pop > 0.031 && m.pop < 0.032);
  const call = analyzeLegs([leg("CE", 100, 1, 4)], 100, 0.2, 0.25);
  assert.ok(Math.abs(call.ev - (3.98776117 - 4)) < 0.00005);
  assert.deepEqual(call.breakevens, [104]);
  assert.throws(() => analyzeLegs(butterfly, 100, 0.2, 0));
});

test("a view mismatch lowers the score", () => {
  const quote = (bid: number) => ({ bid_price: bid, ask_price: bid + 0.2, ltp: bid, oi: 100_000 });
  const chain: Chain = {
    data: [95, 100, 105].map((strike) => ({
      strike_price: strike,
      underlying_spot_price: 100,
      call_options: { instrument_key: `C${strike}`, market_data: quote(Math.max(100 - strike, 0) + 3), option_greeks: { iv: 25 } },
      put_options: { instrument_key: `P${strike}`, market_data: quote(Math.max(strike - 100, 0) + 3), option_greeks: { iv: 25 } },
    })),
  };
  const result = {
    expiry_date: "2099-01-01",
    bull_call_spread: { lower_strike: 95, lower_call_instrument_key: "C95", higher_strike: 105, higher_call_instrument_key: "C105" },
  };
  chain.data.find((row) => row.strike_price === 95)!.call_options!.market_data!.bid_price = 5.8;
  chain.data.find((row) => row.strike_price === 95)!.call_options!.market_data!.ask_price = 6;
  const score = (view: "bullish" | "bearish", maxLoss = 1e9) =>
    scoreStrategies({ result, chain, lotSize: 100, closes: [], view, maxLoss,
      tradingCosts: { flatPerOrder: 0, slippagePerUnit: 0 }, now: Date.parse("2098-12-01") })
      .strategies.find((s) => s.key === "bull_call_spread")!;
  const bullish = score("bullish");
  assert.equal(bullish.viable, true);
  assert.equal(score("bearish").viable, false);
  assert.equal(bullish.metrics?.max_loss_per_lot, 300);
  assert.equal(score("bullish", 290).viable, false);
  assert.equal(score("bullish", 300).viable, true);
  assert.ok(bullish.quant > score("bearish").quant + 30);
  result.bull_call_spread.lower_strike = 96;
  assert.equal(score("bullish").metrics, null);
  result.bull_call_spread.lower_strike = 95;
  chain.data[0].call_options!.market_data!.ask_price = 7;
  assert.equal(score("bullish").viable, true);
  chain.data[0].call_options!.market_data!.ask_price = 15;
  const overpriced = score("bullish");
  assert.equal(overpriced.viable, false);
  assert.ok(Number.isFinite(overpriced.quant));
  delete chain.data[1].call_options!.option_greeks;
  delete chain.data[1].put_options!.option_greeks;
  assert.throws(() => score("bullish"), /ATM implied volatility/);
});

test("even unanimous model support cannot put unlimited risk inside a budget", () => {
  const side = (instrument_key: string) => ({
    instrument_key, option_greeks: { iv: 20 }, market_data: { bid_price: 4, ask_price: 5, oi: 10000 },
  });
  const input = scoreStrategies({
    result: { expiry_date: "2026-12-24", short_straddle: { strike_price: 100, call_instrument_key: "C", put_instrument_key: "P" } },
    chain: { data: [{ strike_price: 100, underlying_spot_price: 100, call_options: side("C"), put_options: side("P") }] },
    lotSize: 100, closes: [], view: "neutral", maxLoss: 1e9, now: Date.parse("2026-12-01"),
  });
  const ranked = rankDecision(input, { viable: { short_straddle: 1 }, best: "short_straddle", confidence: 1 });
  assert.equal(ranked.best, null);
  assert.equal(ranked.strategies.find((s) => s.key === "short_straddle")?.metrics?.max_loss_per_lot, null);
});


const scored = (rows: { key: string; viable: boolean; quant: number }[]) =>
  ({
    context: { view: "volatile" },
    strategies: rows.map((row) => ({ ...row, fits_view: false, reasons: [] })),
  }) as unknown as ReturnType<typeof scoreStrategies>;

test("best is the viable strategy with the highest blended score", () => {
  const ranked = rankDecision(
    scored([
      { key: "call_condor", viable: true, quant: 47 },
      { key: "put_butterfly", viable: true, quant: 53.2 },
    ]),
    { viable: { call_condor: 0.2, put_butterfly: 0.5 }, best: "call_condor", confidence: 0.8 },
  );
  const top = ranked.strategies.find((s) => s.viable)!;
  assert.equal(ranked.best?.key, top.key);
  assert.equal(ranked.best?.key, "put_butterfly");
  assert.equal(ranked.best?.source, "quant");
  assert.equal(ranked.llm_best?.choice, "call_condor");
});

test("the model pick breaks a tie on the blended score", () => {
  const ranked = rankDecision(
    scored([
      { key: "bull_call_spread", viable: true, quant: 60 },
      { key: "bull_put_spread", viable: true, quant: 60 },
    ]),
    { viable: {}, best: "bull_put_spread", confidence: null },
  );
  assert.equal(ranked.strategies[0].score, ranked.strategies[1].score);
  assert.equal(ranked.best?.key, "bull_put_spread");
  assert.equal(ranked.quant_only?.key, "bull_call_spread");
  assert.equal(ranked.strategies[0].key, ranked.best?.key);
  assert.equal(ranked.best?.source, "llm");
});

test("the paper baseline reproduces quant fallback ties regardless of model order", () => {
  const input = scored([
    { key: "put_condor", viable: true, quant: 60 },
    { key: "call_condor", viable: true, quant: 60.001 },
  ]);
  const fallback = rankDecision(input, null);
  const model = rankDecision(input, { viable: { put_condor: 0, call_condor: 1 }, best: "call_condor", confidence: 1 });
  assert.equal(fallback.best?.key, "put_condor");
  assert.deepEqual(model.quant_only, fallback.best);
  assert.deepEqual(fallback.quant_only, fallback.best);
});

test("source is llm when the model agrees with the top blended score", () => {
  const ranked = rankDecision(
    scored([
      { key: "long_straddle", viable: true, quant: 80 },
      { key: "long_strangle", viable: true, quant: 70 },
    ]),
    { viable: {}, best: "long_straddle", confidence: 0.5 },
  );
  assert.equal(ranked.best?.key, "long_straddle");
  assert.equal(ranked.best?.source, "llm");
});

test("a non-viable model pick is ignored", () => {
  const ranked = rankDecision(
    scored([
      { key: "short_straddle", viable: false, quant: 90 },
      { key: "iron_free", viable: true, quant: 40 },
    ]),
    { viable: {}, best: "short_straddle", confidence: 0.9 },
  );
  assert.equal(ranked.best?.key, "iron_free");
  assert.equal(ranked.best?.source, "quant");
});

test("an explicit model none vetoes trades but retains the independent quant baseline", () => {
  const ranked = rankDecision(
    scored([{ key: "long_straddle", viable: true, quant: 80 }]),
    { viable: {}, best: "none", confidence: null },
  );
  assert.equal(ranked.best, null);
  assert.equal(ranked.quant_only?.key, "long_straddle");
  assert.match(ranked.no_trade_reason!, /model explicitly abstained/);
});

test("estimated per-order costs enter net EV and budget; nonpositive net EV abstains", () => {
  const quote = (bid: number) => ({ bid_price: bid, ask_price: bid + 0.2, ltp: bid, oi: 100_000 });
  const chain: Chain = { data: [95, 100, 105].map((strike) => ({
    strike_price: strike, underlying_spot_price: 100,
    call_options: { instrument_key: `C${strike}`, market_data: quote(Math.max(100 - strike, 0) + 3), option_greeks: { iv: 25 } },
    put_options: { instrument_key: `P${strike}`, market_data: quote(Math.max(strike - 100, 0) + 3), option_greeks: { iv: 25 } },
  })) };
  const result = { expiry_date: "2099-01-01", bull_call_spread: {
    lower_strike: 95, lower_call_instrument_key: "C95", higher_strike: 105, higher_call_instrument_key: "C105",
  } };
  const scored = scoreStrategies({ result, chain, lotSize: 100, closes: [], view: "bullish", maxLoss: 100_000,
    now: Date.parse("2098-12-01"), tradingCosts: { flatPerOrder: 1_000, slippagePerUnit: 0 } });
  const row = scored.strategies.find((strategy) => strategy.key === "bull_call_spread")!;
  assert.equal(row.metrics?.estimated_costs_per_lot, 2_000);
  assert.ok(row.metrics!.ev_per_lot < row.metrics!.gross_ev_per_lot);
  assert.equal(row.viable, false);
  const ranked = rankDecision(scored, null);
  assert.equal(ranked.best, null);
  assert.equal(ranked.quant_only, null);
  assert.match(ranked.no_trade_reason!, /positive modeled net EV/);
  assert.equal(scored.context.engine_version, "bid-ask-cost-v3");
});
