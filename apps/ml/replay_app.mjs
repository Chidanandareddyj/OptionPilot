// Runs the app's own strategy calculators and recommendation code on historical option chains.
// Called by replay.py. Reads and writes JSON lines.
import { createReadStream, createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const [, , input, output, retired] = process.argv;
const shared = new URL("../../packages/shared/", import.meta.url);
register(new URL("test/resolve-ts-extension.mjs", shared));
const now = await import(new URL("src/decision.ts", shared));
const calc = await import(new URL("src/strategies/index.ts", shared));
// The 60/40 code as it last shipped. The AI vote cannot be replayed, so this is its maths-only ranking.
const old = await import(pathToFileURL(retired));

const CALCULATORS = {
  long_straddle: calc.calculateLongStraddle, short_straddle: calc.calculateShortStraddle,
  long_strangle: calc.calculateLongStrangle, short_strangle: calc.calculateShortStrangle,
  bull_call_spread: calc.calculateBullCallSpread, bear_call_spread: calc.calculateBearCallSpread,
  bull_put_spread: calc.calculateBullPutSpread, bear_put_spread: calc.calculateBearPutSpread,
  call_butterfly: calc.calculateCallButterfly, put_butterfly: calc.calculatePutButterfly,
  call_condor: calc.calculateCallCondor, put_condor: calc.calculatePutCondor,
};
const VIEWS = ["bullish", "bearish", "neutral", "volatile"];
const HALF_SPREAD = 0.01; // Assumed: closing files carry no quotes.

const out = createWriteStream(output);
for await (const line of createInterface({ input: createReadStream(input), crlfDelay: Infinity })) {
  const day = JSON.parse(line);
  const strikes = new Map();
  for (const [strike, side, close] of day.chain) {
    const half = Math.max(0.025, close * HALF_SPREAD);
    const entry = strikes.get(strike) ?? {};
    entry[side] = {
      instrument_key: `${side}|${strike}`,
      market_data: { ltp: close, bid_price: Math.max(close - half, 0.01), ask_price: close + half, oi: 1e12 },
      option_greeks: { iv: day.iv * 100 }, // Used by the retired code. The app now solves its own from the quotes.
    };
    strikes.set(strike, entry);
  }
  const data = [...strikes].filter(([, s]) => s.CE && s.PE).sort(([a], [b]) => a - b)
    .map(([strike, s]) => ({ strike_price: strike, underlying_spot_price: day.spot, call_options: s.CE, put_options: s.PE }));
  if (!data.length) continue;
  const chain = { data };
  const result = { expiry_date: day.contract };
  for (const [key, fn] of Object.entries(CALCULATORS)) {
    try { result[key] = fn(chain, 10); } catch { /* the app skips it too */ }
  }
  const at = Date.parse(`${day.date}T15:30:00+05:30`);
  try { result.iron_condor = calc.calculateIronCondor(chain, now.marketMove(chain, day.contract, day.closes, at).sd); } catch { /* the app skips it too */ }
  const args = { result, chain, lotSize: day.lot, closes: day.closes, now: at };
  const { context, strategies } = now.estimateStrategies(args);
  const next = day.next && new Map(day.next.map(([strike, side, close]) => [`${side}|${strike}`, close]));

  const picks = {};
  for (const maxLoss of [1e12, 20000]) {
    const label = maxLoss > 1e6 ? "any" : "20k";
    for (const view of VIEWS) {
      picks[`new_${label}_${view}`] = now.recommendStrategies({ ...args, view, maxLoss }).best?.key ?? null;
      picks[`old_${label}_${view}`] = old.rankDecision(old.scoreStrategies({ ...args, view, maxLoss }), null).best?.key ?? null;
    }
  }
  const rows = strategies.filter((s) => s.metrics).map(({ key, metrics: m }) => {
    const settle = (legs) => now.netPayoff(legs, day.settlement, now.entryCosts(legs, day.lot)) * day.lot;
    const legs = m.legs.map((leg) => ({ ...leg }));
    const later = next && legs.every((leg) => next.has(leg.instrument_key))
      ? legs.map((leg) => ({ ...leg, premium: next.get(leg.instrument_key), halfSpread: Math.max(0.025, next.get(leg.instrument_key) * HALF_SPREAD) }))
      : null;
    return { key, pop: m.pop, ev: m.ev_per_lot, risk: m.max_loss_per_lot, best: m.max_profit_per_lot, cost: m.costs_per_lot,
      gross: now.payoff(legs, day.settlement) * day.lot, net: settle(legs), net_next: later && settle(later),
      legs: m.legs.map((leg) => [leg.type, leg.strike, leg.qty, leg.premium]) };
  });
  out.write(JSON.stringify({ date: day.date, expiry: day.expiry, symbol: day.symbol, dte: day.dte, spot: day.spot, lot: day.lot,
    settlement: day.settlement, likely: context.likely, picks, rows }) + "\n");
}
out.end();
