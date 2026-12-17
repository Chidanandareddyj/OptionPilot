import type { View } from "./analysis";

type MarketData = { ltp?: number; bid_price?: number; ask_price?: number; oi?: number };
type ChainSide = { instrument_key: string; market_data?: MarketData; option_greeks?: { iv?: number } };
export type Chain = {
  data: { strike_price: number; underlying_spot_price: number; call_options?: ChainSide; put_options?: ChainSide }[];
};

export type Leg = { type: "CE" | "PE"; strike: number; qty: number; instrument_key: string; premium: number };
type LegSpec = [type: "CE" | "PE", qty: number, strikeField: string, keyField: string];

const STRATEGIES: Record<string, { views: View[]; legs: LegSpec[] }> = {
  long_straddle: { views: ["volatile"], legs: [["CE", 1, "strike_price", "call_instrument_key"], ["PE", 1, "strike_price", "put_instrument_key"]] },
  short_straddle: { views: ["neutral"], legs: [["CE", -1, "strike_price", "call_instrument_key"], ["PE", -1, "strike_price", "put_instrument_key"]] },
  long_strangle: { views: ["volatile"], legs: [["CE", 1, "call_strike_price", "call_instrument_key"], ["PE", 1, "put_strike_price", "put_instrument_key"]] },
  short_strangle: { views: ["neutral"], legs: [["CE", -1, "call_strike_price", "call_instrument_key"], ["PE", -1, "put_strike_price", "put_instrument_key"]] },
  bull_call_spread: { views: ["bullish"], legs: [["CE", 1, "lower_strike", "lower_call_instrument_key"], ["CE", -1, "higher_strike", "higher_call_instrument_key"]] },
  bear_call_spread: { views: ["bearish"], legs: [["CE", -1, "short_call_strike", "short_call_instrument_key"], ["CE", 1, "long_call_strike", "long_call_instrument_key"]] },
  bull_put_spread: { views: ["bullish"], legs: [["PE", -1, "higher_strike", "higher_put_instrument_key"], ["PE", 1, "lower_strike", "lower_put_instrument_key"]] },
  bear_put_spread: { views: ["bearish"], legs: [["PE", 1, "long_put_strike", "long_put_instrument_key"], ["PE", -1, "short_put_strike", "short_put_instrument_key"]] },
  call_butterfly: { views: ["neutral"], legs: [["CE", 1, "lower_strike", "lower_call_instrument_key"], ["CE", -2, "middle_strike", "middle_call_instrument_key"], ["CE", 1, "upper_strike", "upper_call_instrument_key"]] },
  put_butterfly: { views: ["neutral"], legs: [["PE", 1, "lower_strike", "lower_put_instrument_key"], ["PE", -2, "middle_strike", "middle_put_instrument_key"], ["PE", 1, "upper_strike", "upper_put_instrument_key"]] },
  call_condor: { views: ["neutral"], legs: [["CE", 1, "lower_strike", "lower_call_instrument_key"], ["CE", -1, "lower_middle_strike", "lower_middle_call_instrument_key"], ["CE", -1, "upper_middle_strike", "upper_middle_call_instrument_key"], ["CE", 1, "upper_strike", "upper_call_instrument_key"]] },
  put_condor: { views: ["neutral"], legs: [["PE", 1, "lower_strike", "lower_put_instrument_key"], ["PE", -1, "lower_middle_strike", "lower_middle_put_instrument_key"], ["PE", -1, "upper_middle_strike", "upper_middle_put_instrument_key"], ["PE", 1, "upper_strike", "upper_put_instrument_key"]] },
};

// ponytail: fixed liquidity floor (Upstox oi is in shares); tune per underlying if it rejects thin-but-tradeable names.
const MIN_OI_LOTS = 10;
const YEAR_MS = 365 * 864e5;

/** Estimates only; configurable assumptions, not a representation of actual broker or tax rates. */
export type TradingCostAssumptions = { flatPerOrder: number; slippagePerUnit: number };
export const DEFAULT_TRADING_COST_ASSUMPTIONS: TradingCostAssumptions = {
  flatPerOrder: 20,
  slippagePerUnit: 0.5,
};

const round = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const pct = (value: number) => `${Math.round(value * 100)}%`;
const rupees = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;

export function expiryMsLeft(expiry_date: string, now = Date.now()) {
  return Date.parse(`${expiry_date}T15:30:00+05:30`) - now;
}

export function payoff(legs: Leg[], price: number) {
  return legs.reduce(
    (pl, leg) => pl + leg.qty * (Math.max(leg.type === "CE" ? price - leg.strike : leg.strike - price, 0) - leg.premium),
    0,
  );
}

// Abramowitz-Stegun 7.1.26, |error| < 1.5e-7.
function normCdf(z: number) {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp((-z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

// Integrate each linear payoff segment under a zero-drift lognormal model.
// This assumes one flat volatility, with a fixed cost per underlying unit.
export function analyzeLegs(legs: Leg[], spot: number, vol: number, years: number, fixedCosts = 0) {
  const sd = vol * Math.sqrt(years);
  if (![spot, vol, years, sd].every((x) => Number.isFinite(x) && x > 0) || !Number.isFinite(fixedCosts) || fixedCosts < 0) {
    throw new Error("Invalid spot, volatility or time to expiry");
  }
  const boundaries = [0, ...new Set(legs.map((leg) => leg.strike))].sort((a, b) => a - b);
  const z = (price: number) => Math.log(price / spot) / sd + sd / 2;
  const cdf = (price: number) => normCdf(z(price));
  // E[S * 1{S <= price}] for terminal underlying price S.
  const moment = (price: number) => spot * normCdf(z(price) - sd);

  let ev = 0;
  let pop = 0;
  const breakevens: number[] = [];
  const kinks = boundaries.map((price) => payoff(legs, price));
  let slope = 0;
  for (const [i, lo] of boundaries.entries()) {
    const hi = boundaries[i + 1] ?? Infinity;
    slope = legs.reduce((sum, leg) => sum + (leg.type === "CE"
      ? (leg.strike <= lo ? leg.qty : 0)
      : (leg.strike > lo ? -leg.qty : 0)), 0);
    const mass = cdf(hi) - cdf(lo);
    const pl = kinks[i] - fixedCosts;
    ev += (pl - slope * lo) * mass + slope * (moment(hi) - moment(lo));
    if (!slope) {
      if (pl > 0) pop += mass;
      continue;
    }
    const root = lo - pl / slope;
    if (root >= lo && root < hi && root > 0) breakevens.push(round(root));
    const split = cdf(clamp(root, lo, hi));
    pop += slope > 0 ? cdf(hi) - split : split - cdf(lo);
  }

  // Payoff is piecewise linear with kinks at strikes, so extremes sit at 0, a strike, or infinity.
  return {
    ev,
    pop: clamp(pop, 0, 1),
    maxProfit: slope > 0 ? null : Math.max(...kinks) - fixedCosts,
    maxLoss: slope < 0 ? null : Math.max(0, fixedCosts - Math.min(...kinks)),
    breakevens,
    undefinedRisk: slope < 0,
  };
}

export function realizedVol(closesNewestFirst: number[]) {
  const closes = closesNewestFirst.slice(0, 31);
  if (closes.some((value) => !Number.isFinite(value) || value <= 0)) return null;
  const returns = closes.slice(1).map((close, i) => Math.log(closes[i] / close));
  if (returns.length < 10) return null;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(variance * 252);
}

export function scoreStrategies({
  result,
  chain,
  lotSize,
  closes,
  view,
  maxLoss,
  tradingCosts = DEFAULT_TRADING_COST_ASSUMPTIONS,
  now = Date.now(),
}: {
  result: Record<string, unknown>;
  chain: Chain;
  lotSize: number;
  closes: number[];
  view: View;
  maxLoss: number;
  tradingCosts?: TradingCostAssumptions;
  now?: number;
}) {
  if (!chain.data.length) throw new Error("No option chain data found");
  if (!Number.isSafeInteger(lotSize) || lotSize <= 0 || !Number.isFinite(maxLoss) || maxLoss <= 0 ||
    !Number.isFinite(tradingCosts.flatPerOrder) || tradingCosts.flatPerOrder < 0 ||
    !Number.isFinite(tradingCosts.slippagePerUnit) || tradingCosts.slippagePerUnit < 0) {
    throw new Error("Invalid lot size or loss budget");
  }
  const quotes = new Map<string, { strike: number; type: Leg["type"]; data?: MarketData }>();
  for (const row of chain.data) {
    for (const [type, side] of [["CE", row.call_options], ["PE", row.put_options]] as const) {
      if (side?.instrument_key) quotes.set(side.instrument_key, { strike: row.strike_price, type, data: side.market_data });
    }
  }

  const spot = chain.data[0].underlying_spot_price;
  const atm = chain.data.reduce((a, b) => (Math.abs(b.strike_price - spot) < Math.abs(a.strike_price - spot) ? b : a));
  const atmIvs = [atm.call_options, atm.put_options].map((side) => side?.option_greeks?.iv ?? 0).filter((iv) => Number.isFinite(iv) && iv > 0);
  const rv = realizedVol(closes);
  // Upstox v2 chain reports iv in percent (observed 23.99 for a ~24% ATM vol).
  if (!atmIvs.length) throw new Error("No ATM implied volatility available");
  const iv = atmIvs.reduce((a, b) => a + b, 0) / atmIvs.length / 100;
  const expiry_date = String(result.expiry_date);
  const years = expiryMsLeft(expiry_date, now) / YEAR_MS;

  const strategies = Object.entries(STRATEGIES).map(([key, spec]) => {
    const stored = result[key] as Record<string, unknown> | undefined;
    if (!stored) return { key, viable: false, quant: 0, reasons: ["missing from analysis"], metrics: null };

    const reasons: string[] = [];
    const fits = spec.views.includes(view);
    const legs: Leg[] = spec.legs.map(([type, qty, strikeField, keyField]) => {
      const strike = Number(stored[strikeField]);
      const instrument_key = String(stored[keyField]);
      const contract = quotes.get(instrument_key);
      const quote = contract?.type === type && contract.strike === strike && Number.isFinite(strike) && strike > 0
        ? contract.data : undefined;
      const bid = quote?.bid_price ?? 0;
      const ask = quote?.ask_price ?? 0;
      const oi = quote?.oi ?? 0;
      const liquid = [bid, ask, oi].every(Number.isFinite) && bid > 0 && ask >= bid && oi >= MIN_OI_LOTS * lotSize;
      if (!quote) reasons.push(`${type} ${strike} not in current chain`);
      else if (!liquid) reasons.push(`${type} ${strike} illiquid (bid ${bid}, ask ${ask}, oi ${oi})`);
      return { type, strike, qty, instrument_key, premium: qty > 0 ? ask : bid };
    });
    if (reasons.length) return { key, viable: false, fits_view: fits, quant: 0, reasons, metrics: null };

    const netPremium = legs.reduce((sum, leg) => sum + leg.qty * leg.premium, 0);
    const estimatedCostsPerLot = round(
      legs.length * tradingCosts.flatPerOrder +
      legs.reduce((sum, leg) => sum + Math.abs(leg.qty), 0) * lotSize * tradingCosts.slippagePerUnit,
    );
    const m = analyzeLegs(legs, spot, iv, years, estimatedCostsPerLot / lotSize);
    const netEvPerLot = m.ev * lotSize;
    const grossEvPerLot = netEvPerLot + estimatedCostsPerLot;
    const seller = netPremium < 0;
    const lossPerLot = m.maxLoss === null ? null : round(m.maxLoss * lotSize);
    const rewardRisk = m.maxProfit !== null && m.maxLoss ? Math.max(0, m.maxProfit) / m.maxLoss : null;
    const volEdge = rv ? clamp(iv / rv - 1, -0.5, 0.5) * (seller ? 1 : -1) : 0;

    const viable = fits && lossPerLot !== null && lossPerLot > 0 && lossPerLot <= maxLoss &&
      netEvPerLot > 0 && (m.maxProfit === null || round(m.maxProfit * lotSize) > 0);
    if (netEvPerLot <= 0) reasons.push(`estimated net EV ${rupees(netEvPerLot)}/lot is not positive; abstain`);
    if (lossPerLot === 0) reasons.push("zero modeled risk, verify quotes");
    if (m.maxProfit !== null && round(m.maxProfit * lotSize) <= 0) reasons.push("no profitable expiry price");
    if (lossPerLot !== null && lossPerLot > maxLoss) {
      reasons.push(`max loss ${rupees(lossPerLot)}/lot exceeds budget ${rupees(maxLoss)}`);
    }
    reasons.push(
      `POP ${pct(m.pop)}`,
      `gross EV ${rupees(grossEvPerLot)}/lot`,
      `estimated costs ${rupees(estimatedCostsPerLot)}/lot (flat ₹${tradingCosts.flatPerOrder}/order + ₹${tradingCosts.slippagePerUnit}/unit)`,
      `net modeled EV ${rupees(netEvPerLot)}/lot`,
      lossPerLot === null ? "unlimited loss exceeds any finite budget" : `max loss ${rupees(lossPerLot)}/lot`,
      m.maxProfit === null ? "unlimited upside" : `max profit ${rupees(m.maxProfit * lotSize)}/lot`,
      fits ? `fits ${view} view` : `does not fit ${view} view (suits ${spec.views.join("/")})`,
      rv
        ? `IV ${pct(iv)} vs 30d RV ${pct(rv)} ${volEdge >= 0 ? "favors" : "works against"} this ${seller ? "credit" : "debit"} trade`
        : "realized vol unavailable",
    );

    // ponytail: hand-tuned weights; calibrate against realized trade outcomes once there is history.
    const quant = clamp(
      50 +
        30 * (m.pop - 0.5) +
        20 * clamp(m.maxLoss ? m.ev / m.maxLoss : 0, -1, 1) +
        10 * (rewardRisk === null ? (m.maxProfit === null ? 1 : 0) : clamp(Math.log(rewardRisk), -1, 1)) +
        20 * volEdge +
        (fits ? 15 : -40) -
        (m.undefinedRisk ? 10 : 0),
      0,
      100,
    );

    return {
      key,
      viable,
      fits_view: fits,
      quant,
      reasons,
      metrics: {
        // Preserve entry precision so replay agrees with the per-lot risk calculation.
        legs,
        net_premium: round(netPremium),
        lot_size: lotSize,
        pop: round(m.pop),
        ev_per_lot: round(netEvPerLot),
        gross_ev_per_lot: round(grossEvPerLot),
        estimated_costs_per_lot: estimatedCostsPerLot,
        estimated_cost_model: { ...tradingCosts, label: "estimated configurable assumptions; not actual broker or tax rates" },
        max_profit_per_lot: m.maxProfit === null ? null : round(m.maxProfit * lotSize),
        max_loss_per_lot: lossPerLot,
        reward_risk: rewardRisk === null ? null : round(rewardRisk),
        breakevens: m.breakevens,
        undefined_risk: m.undefinedRisk,
        quant_score: round(quant),
      },
    };
  });

  return {
    context: {
      engine_version: "bid-ask-cost-v3",
      underlying_key: result.underlying_key,
      expiry_date,
      spot,
      days_to_expiry: round(years * 365),
      atm_iv: round(iv),
      realized_vol_30d: rv === null ? null : round(rv),
      iv_rv_ratio: rv ? round(iv / rv) : null,
      lot_size: lotSize,
      view,
      max_loss_budget: maxLoss,
      estimated_trading_costs: { ...tradingCosts, label: "estimated configurable assumptions; not actual broker or tax rates" },
    },
    strategies,
  };
}

export function rankDecision(
  scored: ReturnType<typeof scoreStrategies>,
  llm: { viable: Record<string, number>; best: string; confidence: number | null } | null,
) {
  const strategies = scored.strategies
    .map(({ quant, ...strategy }) => {
      const p = llm?.viable[strategy.key];
      // ponytail: 60/40 quant/model blend is a guess; revisit once model calls can be scored against outcomes.
      const score = p === undefined ? quant : 0.6 * quant + 0.4 * 100 * p;
      return {
        ...strategy,
        score: round(score),
        reasons: p === undefined ? strategy.reasons : [...strategy.reasons, `model viability ${pct(p)}`],
      };
    })
    .sort((a, b) => Number(b.viable) - Number(a.viable) || b.score - a.score);

  // The displayed score decides. The model moves that score through its 40% share,
  // and source is "llm" only when its pick is also the top viable blended score.
  const top = strategies[0]?.viable ? strategies[0] : null;
  const tiedPick =
    llm && top
      ? strategies.find((s) => s.viable && s.key === llm.best && s.score === top.score)
      : undefined;
  const modelAbstained = llm?.best === "none";
  const chosen = modelAbstained ? null : tiedPick ?? top;
  if (tiedPick && tiedPick !== top) {
    strategies.splice(strategies.indexOf(tiedPick), 1);
    strategies.unshift(tiedPick);
  }
  const best = chosen
    ? { key: chosen.key, source: llm && llm.best === chosen.key ? ("llm" as const) : ("quant" as const) }
    : null;
  // Match the quant-only fallback's displayed precision and stable catalogue
  // order even when model scores changed the order of the displayed list.
  const quantTop = scored.strategies.filter((strategy) => strategy.viable)
    .sort((a, b) => round(b.quant) - round(a.quant))[0];

  return {
    ...scored.context,
    best,
    quant_only: quantTop ? { key: quantTop.key, source: "quant" as const } : null,
    no_trade_reason: best ? null : modelAbstained
      ? "The model explicitly abstained; no trade is recommended."
      : "No strategy has positive modeled net EV within the loss budget.",
    llm: llm ? ("ok" as const) : ("unavailable" as const),
    llm_best: llm ? { choice: llm.best, confidence: llm.confidence } : null,
    strategies,
  };
}
