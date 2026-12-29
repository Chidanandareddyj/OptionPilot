import assert from "node:assert/strict";
import test from "node:test";
import { CHARGES, analyzeLegs, entryCosts, estimateStrategies, impliedForward, impliedVol, likelyPrices, marketMove, netPayoff, payoff, recommendStrategies, type Chain, type Leg } from "./decision.ts";
import { calculateBearPutSpread, calculateBullCallSpread, calculateIronCondor, calculateLongStraddle, calculateShortStraddle } from "./strategies/index.ts";

const leg = (type: "CE" | "PE", strike: number, qty: number, premium: number): Leg => ({
  type,
  strike,
  qty,
  premium,
  instrument_key: `${type}${strike}`,
});
const near = (actual: number, expected: number, within = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`);

/** The same quantities by brute force over the price distribution. */
function simulate(legs: Leg[], forward: number, vol: number, years: number, value: (price: number) => number) {
  const sd = vol * Math.sqrt(years);
  let [ev, pop, total] = [0, 0, 0];
  for (let z = -7; z <= 7; z += 0.0005) {
    const weight = Math.exp((-z * z) / 2);
    const pl = value(forward * Math.exp(z * sd - (sd * sd) / 2));
    ev += weight * pl;
    if (pl > 0) pop += weight;
    total += weight;
  }
  return { ev: ev / total, pop: pop / total };
}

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

test("long straddle POP is a probability and rises with IV", () => {
  const straddle = [leg("CE", 100, 1, 5), leg("PE", 100, 1, 5)];
  const low = analyzeLegs(straddle, 100, 0.2, 0.25).pop;
  const high = analyzeLegs(straddle, 100, 0.4, 0.25).pop;
  assert.ok(low > 0 && low < 1 && high > 0 && high < 1);
  assert.ok(high > low);
});

test("short straddle max loss is the 2-sigma move loss", () => {
  const m = analyzeLegs([leg("CE", 100, -1, 5), leg("PE", 100, -1, 5)], 100, 0.2, 0.25);
  assert.equal(m.undefinedRisk, true);
  assert.equal(m.maxProfit, 10);
  near(m.maxLoss, 100 * Math.exp(0.2) - 100 - 10, 1e-9);
});

test("chance of profit and expected P/L match brute force for every payoff shape, with and without charges", () => {
  const shapes = [
    [leg("CE", 100, 1, 3)],
    [leg("PE", 100, 1, 3)],
    [leg("CE", 100, 1, 3), leg("PE", 100, 1, 3)],
    [leg("CE", 105, -1, 1.5), leg("PE", 95, -1, 1.5)],
    [leg("CE", 95, 1, 6), leg("CE", 105, -1, 1.5)],
    [leg("CE", 95, 1, 6), leg("CE", 100, -2, 3), leg("CE", 105, 1, 1.5)],
    [leg("PE", 90, 1, 0.6), leg("PE", 95, -1, 1.5), leg("PE", 105, -1, 6), leg("PE", 110, 1, 10.5)],
  ];
  for (const legs of shapes) {
    for (const lotSize of [0, 250]) {
      const m = analyzeLegs(legs, 100, 0.3, 0.08, { forward: 100.5, lotSize });
      const slow = simulate(legs, 100.5, 0.3, 0.08, (p) => (lotSize ? netPayoff(legs, p, m.entry) : payoff(legs, p)));
      const label = JSON.stringify([legs.map((l) => [l.type, l.strike, l.qty]), lotSize]);
      assert.ok(Math.abs(m.ev - slow.ev) < 1e-3, `ev ${label}: ${m.ev} vs ${slow.ev}`);
      assert.ok(Math.abs(m.pop - slow.pop) < 1e-3, `pop ${label}: ${m.pop} vs ${slow.pop}`);
    }
  }
});

test("charges cover the spread, brokerage and STT, and lower the chance of profit", () => {
  const legs: Leg[] = [{ ...leg("CE", 100, 1, 4), halfSpread: 0.1 }, { ...leg("CE", 110, -1, 2), halfSpread: 0.05 }];
  const entry = entryCosts(legs, 100);
  near(entry, 0.15 + (2 * CHARGES.order) / 100 + 6 * CHARGES.other + 2 * CHARGES.sttSell);
  near(netPayoff(legs, 90, entry), -2 - entry);
  // Exercise STT applies to the bought call only.
  near(netPayoff(legs, 120, entry), 8 - entry - 20 * CHARGES.sttExercise);
  const gross = analyzeLegs(legs, 100, 0.3, 0.1);
  const net = analyzeLegs(legs, 100, 0.3, 0.1, { lotSize: 100 });
  assert.ok(net.pop < gross.pop && net.ev < gross.ev && net.maxLoss > gross.maxLoss);
  assert.ok(net.netBreakevens[0] > net.breakevens[0]);
});

test("the likely range holds 80% of the distribution around the forward", () => {
  const { low, middle, high } = likelyPrices(100, 0.2, 0.25);
  assert.ok(low < middle && middle < high && middle < 100);
  const inside = simulate([], 100, 0.2, 0.25, (p) => (p >= low && p <= high ? 1 : 0)).ev;
  near(inside, 0.8, 1e-3);
});

const quote = (mid: number, half = 0.1) => ({ bid_price: mid - half, ask_price: mid + half, ltp: mid, oi: 100_000 });
function liquidChain(): Chain & { data: { call_options: { market_data: { ltp: number } }; put_options: { market_data: { ltp: number } } }[] } {
  return {
    data: [90, 95, 100, 105, 110].map((strike) => {
      const time = 3 * Math.exp(-Math.abs(strike - 100) / 8);
      return {
        strike_price: strike,
        underlying_spot_price: 100,
        call_options: { instrument_key: `C${strike}`, market_data: quote(Math.max(100 - strike, 0) + time), option_greeks: { iv: 25 } },
        put_options: { instrument_key: `P${strike}`, market_data: quote(Math.max(strike - 100, 0) + time), option_greeks: { iv: 25 } },
      };
    }),
  };
}
const chain = liquidChain();
const result = {
  expiry_date: "2099-01-01",
  long_straddle: calculateLongStraddle(chain as never),
  short_straddle: calculateShortStraddle(chain as never),
  bull_call_spread: calculateBullCallSpread(chain as never),
  bear_put_spread: calculateBearPutSpread(chain as never),
};
const input = { result, chain, lotSize: 1000, closes: [], now: Date.parse("2098-12-01") };

test("the forward comes from put-call parity and falls back to spot on bad quotes", () => {
  const row = (call: number, put: number) => ({
    strike_price: 100,
    underlying_spot_price: 100,
    call_options: { instrument_key: "C", market_data: quote(call) },
    put_options: { instrument_key: "P", market_data: quote(put) },
  });
  near(impliedForward(row(4, 3.5), 100), 100.5);
  assert.equal(impliedForward(row(9, 3), 100), 100);
  assert.equal(impliedForward({ strike_price: 100, underlying_spot_price: 100 }, 100), 100);
});

test("volatility comes from the ATM quotes, so an ATM straddle is fairly priced before charges", () => {
  const row = (call: number, put: number) => ({
    strike_price: 100,
    underlying_spot_price: 100,
    call_options: { instrument_key: "C", market_data: quote(call), option_greeks: { iv: 5 } },
    put_options: { instrument_key: "P", market_data: quote(put), option_greeks: { iv: 5 } },
  });
  const vol = impliedVol(row(4, 3.5), 100.5, 0.1)!;
  near(analyzeLegs([leg("CE", 100, 1, 4), leg("PE", 100, 1, 3.5)], 100, vol, 0.1, { forward: 100.5 }).ev, 0, 1e-6);
  assert.equal(impliedVol({ strike_price: 100, underlying_spot_price: 100 }, 100, 0.1), null);
  // The feed's figure is only a fallback.
  const { context, strategies } = estimateStrategies(input);
  assert.notEqual(context.atm_iv, 0.25);
  const straddle = strategies.find((s) => s.key === "long_straddle")!.metrics!;
  near(straddle.ev_per_lot, -straddle.costs_per_lot, 10);
});

test("buy call and buy put are estimated from the straddle's legs", () => {
  const { strategies, context } = estimateStrategies(input);
  const m = (key: string) => strategies.find((s) => s.key === key)!.metrics!;
  assert.equal(m("long_call").net_premium, 3);
  near(m("long_call").max_loss_per_lot, 3000 + m("long_call").costs_per_lot, 0.02);
  assert.equal(m("long_call").max_profit_per_lot, null);
  assert.ok(m("long_call").outcomes.high.pnl > 0 && m("long_call").outcomes.low.pnl < 0);
  assert.ok(m("long_put").outcomes.low.pnl > 0 && m("long_put").outcomes.high.pnl < 0);
  assert.equal(m("long_call").outcomes.high.price, context.likely.high);
  // Buying both costs what the two halves cost.
  near(m("long_straddle").costs_per_lot, m("long_call").costs_per_lot + m("long_put").costs_per_lot, 0.02);
  near(m("long_straddle").ev_per_lot, m("long_call").ev_per_lot + m("long_put").ev_per_lot, 0.02);
});

test("only strategies that fit the view, the budget and the liquidity floor are viable, best expected P/L first", () => {
  for (const view of ["bullish", "bearish", "volatile"] as const) {
    const { strategies, best } = recommendStrategies({ ...input, view, maxLoss: 1e9 });
    const viable = strategies.filter((s) => s.viable);
    assert.ok(viable.length > 0 && viable.every((s) => s.checks.view && s.checks.budget && s.checks.liquid && s.checks.costs), view);
    assert.equal(best?.key, viable[0].key);
    assert.deepEqual(strategies.slice(0, viable.length), viable);
    const order = viable.map((s) => s.metrics!.ev_on_risk_pct);
    assert.deepEqual(order, [...order].sort((a, b) => b - a));
  }
  assert.equal(recommendStrategies({ ...input, view: "bullish", maxLoss: 1 }).best, null);
});

test("a strategy with an illiquid leg is never the pick", () => {
  const thin = structuredClone(chain) as Chain;
  thin.data[2].call_options!.market_data!.oi = 1;
  const { strategies } = recommendStrategies({ ...input, chain: thin, view: "bullish", maxLoss: 1e9 });
  const call = strategies.find((s) => s.key === "long_call")!;
  assert.equal(call.viable, false);
  assert.ok(call.reasons.some((r) => r.includes("illiquid")));
});

test("a strategy whose loss has no limit never passes the budget check", () => {
  const { strategies, best } = recommendStrategies({ ...input, view: "neutral", maxLoss: 1e9 });
  const short = strategies.find((s) => s.key === "short_straddle")!;
  assert.deepEqual(short.checks, { view: true, budget: false, liquid: true, costs: true });
  assert.ok(short.reasons.some((r) => r.includes("no limit")));
  assert.equal(best, null);
});

test("a strategy whose charges eat too much of the maximum loss is not the pick", () => {
  const { strategies, best } = recommendStrategies({ ...input, lotSize: 20, view: "bullish", maxLoss: 1e9 });
  const call = strategies.find((s) => s.key === "long_call")!;
  assert.deepEqual([call.checks.costs, call.viable, best], [false, false, null]);
  assert.ok(call.reasons.some((r) => r.startsWith("charges and spread are")));
});

/** Black-76 prices at 25% volatility, strikes 1 apart. */
function wideChain(missingQuote?: number): Chain {
  const years = 30 / 365;
  const value = (type: "CE" | "PE", strike: number) => analyzeLegs([leg(type, strike, 1, 0)], 100, 0.25, years).ev;
  return {
    data: Array.from({ length: 61 }, (_, i) => 70 + i).map((strike) => ({
      strike_price: strike,
      underlying_spot_price: 100,
      call_options: { instrument_key: `C${strike}`, market_data: strike === missingQuote ? { ltp: 1, bid_price: 0, ask_price: 0, oi: 0 } : quote(value("CE", strike), 0.01) },
      put_options: { instrument_key: `P${strike}`, market_data: quote(value("PE", strike), 0.01) },
    })),
  };
}

test("iron condor strikes follow the expected move, skip unquoted strikes and can pass every check", () => {
  const now = Date.parse("2098-12-02T15:30:00+05:30");
  const { sd } = marketMove(wideChain(), "2099-01-01", [], now);
  near(sd, 0.25 * Math.sqrt(30 / 365), 1e-3);
  const condor = calculateIronCondor(wideChain() as never, sd);
  // One typical move is 7.2%, one and a half is 10.7%.
  assert.deepEqual([condor.long_put_strike, condor.short_put_strike, condor.short_call_strike, condor.long_call_strike], [90, 93, 107, 111]);
  assert.ok(condor.payoff_table[0].closing_price < 90 && condor.payoff_table.at(-1)!.closing_price > 111);
  assert.equal(condor.payoff_table.at(-1)!.net_pl, Math.round((condor.net_credit - 4) * 100) / 100);
  assert.notEqual(calculateIronCondor(wideChain(107) as never, sd).short_call_strike, 107);

  const saved = { expiry_date: "2099-01-01", iron_condor: condor };
  const { best } = recommendStrategies({ result: saved, chain: wideChain(), lotSize: 1000, now, view: "neutral", maxLoss: 20000 });
  assert.equal(best?.key, "iron_condor");
});

test("a capped loss is the stated maximum even after a large move", () => {
  const spread = [leg("CE", 100, -1, 6), leg("CE", 110, 1, 2)];
  const m = analyzeLegs(spread, 100, 0.25, 0.1, { lotSize: 100 });
  for (const price of [60, 100, 110, 120, 130]) assert.ok(netPayoff(spread, price, m.entry) >= -m.maxLoss - 1e-9, String(price));
  assert.ok(m.maxLoss < 6 + m.entry + 0.1);
});
