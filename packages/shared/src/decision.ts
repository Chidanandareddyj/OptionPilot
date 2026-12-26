import type { View } from "./analysis";
import { withSingleLegs } from "./single-legs";

type MarketData = { ltp?: number; bid_price?: number; ask_price?: number; oi?: number };
type ChainSide = { instrument_key: string; market_data?: MarketData; option_greeks?: { iv?: number } };
export type Chain = {
  data: { strike_price: number; underlying_spot_price: number; call_options?: ChainSide; put_options?: ChainSide }[];
};

export type Leg = { type: "CE" | "PE"; strike: number; qty: number; instrument_key: string; premium: number; /** Half the bid-ask spread, per share. */ halfSpread?: number };
type LegSpec = [type: "CE" | "PE", qty: number, strikeField: string, keyField: string];

const STRATEGIES: Record<string, { views: View[]; legs: LegSpec[] }> = {
  long_call: { views: ["bullish"], legs: [["CE", 1, "strike_price", "call_instrument_key"]] },
  long_put: { views: ["bearish"], legs: [["PE", 1, "strike_price", "put_instrument_key"]] },
  long_straddle: { views: ["volatile"], legs: [["CE", 1, "strike_price", "call_instrument_key"], ["PE", 1, "strike_price", "put_instrument_key"]] },
  short_straddle: { views: ["neutral"], legs: [["CE", -1, "strike_price", "call_instrument_key"], ["PE", -1, "strike_price", "put_instrument_key"]] },
  long_strangle: { views: ["volatile"], legs: [["CE", 1, "call_strike_price", "call_instrument_key"], ["PE", 1, "put_strike_price", "put_instrument_key"]] },
  short_strangle: { views: ["neutral"], legs: [["CE", -1, "call_strike_price", "call_instrument_key"], ["PE", -1, "put_strike_price", "put_instrument_key"]] },
  bull_call_spread: { views: ["bullish"], legs: [["CE", 1, "lower_strike", "lower_call_instrument_key"], ["CE", -1, "higher_strike", "higher_call_instrument_key"]] },
  bear_call_spread: { views: ["bearish"], legs: [["CE", -1, "short_call_strike", "short_call_instrument_key"], ["CE", 1, "long_call_strike", "long_call_instrument_key"]] },
  bull_put_spread: { views: ["bullish"], legs: [["PE", -1, "higher_strike", "higher_put_instrument_key"], ["PE", 1, "lower_strike", "lower_put_instrument_key"]] },
  bear_put_spread: { views: ["bearish"], legs: [["PE", 1, "long_put_strike", "long_put_instrument_key"], ["PE", -1, "short_put_strike", "short_put_instrument_key"]] },
  iron_condor: { views: ["neutral"], legs: [["PE", 1, "long_put_strike", "long_put_instrument_key"], ["PE", -1, "short_put_strike", "short_put_instrument_key"], ["CE", -1, "short_call_strike", "short_call_instrument_key"], ["CE", 1, "long_call_strike", "long_call_instrument_key"]] },
  call_butterfly: { views: ["neutral"], legs: [["CE", 1, "lower_strike", "lower_call_instrument_key"], ["CE", -2, "middle_strike", "middle_call_instrument_key"], ["CE", 1, "upper_strike", "upper_call_instrument_key"]] },
  put_butterfly: { views: ["neutral"], legs: [["PE", 1, "lower_strike", "lower_put_instrument_key"], ["PE", -2, "middle_strike", "middle_put_instrument_key"], ["PE", 1, "upper_strike", "upper_put_instrument_key"]] },
  call_condor: { views: ["neutral"], legs: [["CE", 1, "lower_strike", "lower_call_instrument_key"], ["CE", -1, "lower_middle_strike", "lower_middle_call_instrument_key"], ["CE", -1, "upper_middle_strike", "upper_middle_call_instrument_key"], ["CE", 1, "upper_strike", "upper_call_instrument_key"]] },
  put_condor: { views: ["neutral"], legs: [["PE", 1, "lower_strike", "lower_put_instrument_key"], ["PE", -1, "lower_middle_strike", "lower_middle_put_instrument_key"], ["PE", -1, "upper_middle_strike", "upper_middle_put_instrument_key"], ["PE", 1, "upper_strike", "upper_put_instrument_key"]] },
};

// ponytail: fixed liquidity floor (Upstox oi is in shares); tune per underlying if it rejects thin-but-tradeable names.
const MIN_OI_LOTS = 10;
/** Charges and spread above this share of the maximum loss rule a strategy out. Narrow four-leg trades start too far behind. */
export const MAX_COST_SHARE = 0.05;
const YEAR_MS = 365 * 864e5;

// Estimated charges for a position held to expiry. STT rates are those in force from 1 April 2026.
// The bid-ask spread is charged separately, from the live quote.
export const CHARGES = {
  /** Brokerage plus GST, rupees per leg. */
  order: 23.6,
  /** STT on premium received when selling. */
  sttSell: 0.0015,
  /** STT on intrinsic value when a bought option is exercised. */
  sttExercise: 0.0015,
  /** Exchange charges, GST on them and stamp duty, as a share of premium. */
  other: 0.0005,
};

const round = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const pct = (value: number) => `${Math.round(value * 100)}%`;
const rupees = (value: number) => `${value < 0 ? "-" : ""}₹${Math.abs(Math.round(value)).toLocaleString("en-IN")}`;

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

const normInv = (p: number) => {
  let lo = -8;
  let hi = 8;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (normCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};
const Z90 = normInv(0.9);

/** Prices the option market puts 10%, 50% and 90% of outcomes below. */
export function likelyPrices(forward: number, vol: number, years: number) {
  const sd = vol * Math.sqrt(years);
  const at = (z: number) => forward * Math.exp(z * sd - (sd * sd) / 2);
  return { low: at(-Z90), middle: at(0), high: at(Z90) };
}

/** Entry charges per share: each leg's half spread, brokerage, STT on sales and exchange charges. */
export function entryCosts(legs: Leg[], lotSize: number) {
  return legs.reduce((sum, leg) => {
    const qty = Math.abs(leg.qty);
    const premium = leg.premium * qty;
    return sum + (leg.halfSpread ?? 0) * qty + CHARGES.order / lotSize + premium * (CHARGES.other + (leg.qty < 0 ? CHARGES.sttSell : 0));
  }, 0);
}

/** P/L per share at an expiry price after estimated charges. */
export function netPayoff(legs: Leg[], price: number, entry: number) {
  const exercised = legs.reduce(
    (sum, leg) => sum + Math.max(leg.qty, 0) * Math.max(leg.type === "CE" ? price - leg.strike : leg.strike - price, 0),
    0,
  );
  return payoff(legs, price) - entry - CHARGES.sttExercise * exercised;
}

/** Where a payoff that is straight between strikes crosses zero, and the price ranges where it is positive. */
function profitZones(legs: Leg[], value: (price: number) => number) {
  const kinks = [...new Set([0, ...legs.map((leg) => leg.strike)])].sort((a, b) => a - b);
  const top = kinks[kinks.length - 1];
  const slope = value(top + 1) - value(top);
  const crossings: number[] = [];
  for (let i = 0; i + 1 < kinks.length; i++) {
    const [a, b] = [value(kinks[i]), value(kinks[i + 1])];
    if (a > 0 !== b > 0) crossings.push(kinks[i] + ((kinks[i + 1] - kinks[i]) * a) / (a - b));
  }
  if (value(top) > 0 !== slope > 0 && Math.abs(slope) > 1e-9) crossings.push(top - value(top) / slope);
  const edges = [0, ...crossings, Infinity];
  const zones = edges.slice(1).flatMap((end, i) => {
    const start = edges[i];
    const inside = end === Infinity ? Math.max(start, top) + 1 : (start + end) / 2;
    return value(inside) > 0 ? [[start, end] as const] : [];
  });
  return { crossings, zones };
}

// ponytail: lognormal with one flat ATM vol ignores skew.
export function analyzeLegs(
  legs: Leg[],
  spot: number,
  vol: number,
  years: number,
  { forward = spot, lotSize = 0 }: { forward?: number; /** Zero leaves charges out. */ lotSize?: number } = {},
) {
  const sd = vol * Math.sqrt(years);
  const strikes = legs.map((leg) => leg.strike);
  const entry = lotSize > 0 ? entryCosts(legs, lotSize) : 0;
  const net = (price: number) => (lotSize > 0 ? netPayoff(legs, price, entry) : payoff(legs, price));
  const cdf = (price: number) => (price <= 0 ? 0 : price === Infinity ? 1 : normCdf((Math.log(price / forward) + (sd * sd) / 2) / sd));

  // Undiscounted Black-76 value of each leg's payoff at expiry.
  const ev = legs.reduce((sum, leg) => {
    const call = callValue(forward, leg.strike, sd);
    const value = leg.type === "CE" ? call : call - forward + leg.strike;
    const kept = lotSize > 0 && leg.qty > 0 ? 1 - CHARGES.sttExercise : 1;
    return sum + leg.qty * (value * kept - leg.premium);
  }, -entry);
  const pop = profitZones(legs, net).zones.reduce((sum, [start, end]) => sum + cdf(end) - cdf(start), 0);

  // Payoff is piecewise linear with kinks at strikes, so extremes sit at 0, a strike, or infinity.
  const callQty = legs.reduce((sum, leg) => sum + (leg.type === "CE" ? leg.qty : 0), 0);
  const kinks = [0, ...strikes].map(net);
  const undefinedRisk = callQty < 0;
  const twoSigma = [spot * Math.exp(-2 * sd), spot * Math.exp(2 * sd)].map(net);
  // Exercise STT keeps growing past the last strike, so a capped loss is read at a 4-sigma move, not at 0 or infinity.
  const capped = lotSize > 0 ? [...strikes, spot * Math.exp(-4 * sd), spot * Math.exp(4 * sd)].map(net) : kinks;

  return {
    ev,
    pop: clamp(pop, 0, 1),
    maxProfit: callQty > 0 ? null : Math.max(...kinks),
    maxLoss: -Math.min(...(undefinedRisk ? twoSigma : capped)),
    breakevens: profitZones(legs, (price) => payoff(legs, price)).crossings.map(round),
    netBreakevens: profitZones(legs, net).crossings.map(round),
    undefinedRisk,
    entry,
  };
}

export function realizedVol(closesNewestFirst: number[]) {
  const closes = closesNewestFirst.slice(0, 31);
  const returns = closes.slice(1).map((close, i) => Math.log(closes[i] / close));
  if (returns.length < 10) return null;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(variance * 252);
}

const mid = (side?: ChainSide) => {
  const { bid_price: bid = 0, ask_price: ask = 0 } = side?.market_data ?? {};
  return bid > 0 && ask > 0 ? (bid + ask) / 2 : null;
};

/** Undiscounted Black-76 call. The put follows from parity. */
function callValue(forward: number, strike: number, sd: number) {
  const d1 = (Math.log(forward / strike) + (sd * sd) / 2) / sd;
  return forward * normCdf(d1) - strike * normCdf(d1 - sd);
}

/**
 * Annual volatility at which the ATM call plus put is worth its quoted price. The feed's own IV is computed
 * at another moment, so it can disagree with these quotes and time left. Null when the quotes cannot be priced.
 */
export function impliedVol(atm: Chain["data"][number], forward: number, years: number) {
  const [call, put] = [mid(atm.call_options), mid(atm.put_options)];
  if (call === null || put === null) return null;
  const strike = atm.strike_price;
  const excess = (vol: number) => 2 * callValue(forward, strike, vol * Math.sqrt(years)) - forward + strike - call - put;
  let [lo, hi] = [0.01, 5];
  if (excess(lo) > 0 || excess(hi) < 0) return null;
  for (let i = 0; i < 60; i++) {
    const vol = (lo + hi) / 2;
    if (excess(vol) < 0) lo = vol;
    else hi = vol;
  }
  return (lo + hi) / 2;
}

/** The price the options market is centred on, from put-call parity at the ATM strike. Spot when quotes look off. */
export function impliedForward(atm: Chain["data"][number], spot: number) {
  const [call, put] = [mid(atm.call_options), mid(atm.put_options)];
  if (call === null || put === null) return spot;
  const forward = atm.strike_price + call - put;
  return Math.abs(forward / spot - 1) <= 0.03 ? forward : spot;
}

/** What current option prices imply for the time left: centre price, volatility, and the size of a typical (1-sigma) move. */
export function marketMove(chain: Chain, expiry_date: string, closes: number[] = [], now = Date.now()) {
  if (!chain.data.length) throw new Error("No option chain data found");
  const spot = chain.data[0].underlying_spot_price;
  const atm = chain.data.reduce((a, b) => (Math.abs(b.strike_price - spot) < Math.abs(a.strike_price - spot) ? b : a));
  const atmIvs = [atm.call_options, atm.put_options].map((side) => side?.option_greeks?.iv ?? 0).filter((iv) => iv > 0);
  const rv = realizedVol(closes);
  const years = expiryMsLeft(expiry_date, now) / YEAR_MS;
  if (years <= 0) throw new Error("Expiry has passed");
  const forward = impliedForward(atm, spot);
  // Upstox v2 chain reports iv in percent (observed 23.99 for a ~24% ATM vol).
  const feedIv = atmIvs.length ? atmIvs.reduce((a, b) => a + b, 0) / atmIvs.length / 100 : null;
  const iv = impliedVol(atm, forward, years) ?? feedIv ?? rv;
  if (!iv) throw new Error("No implied or realized volatility available");
  return { spot, rv, years, forward, iv, sd: iv * Math.sqrt(years) };
}

/**
 * P/L estimates for every strategy in an analysis, from current quotes: chance of profit, expected P/L,
 * limits, and P/L at a low, middle and high expiry price. All after estimated charges, for one lot.
 */
export function estimateStrategies({
  result: stored,
  chain,
  lotSize,
  closes = [],
  now = Date.now(),
}: {
  result: Record<string, unknown>;
  chain: Chain;
  lotSize: number;
  closes?: number[];
  now?: number;
}) {
  const expiry_date = String(stored.expiry_date);
  const { spot, rv, years, forward, iv } = marketMove(chain, expiry_date, closes, now);
  const result = withSingleLegs(stored);
  const quotes = new Map<string, MarketData>();
  for (const row of chain.data) {
    for (const side of [row.call_options, row.put_options]) {
      if (side) quotes.set(side.instrument_key, side.market_data ?? {});
    }
  }

  const likely = likelyPrices(forward, iv, years);

  const strategies = Object.entries(STRATEGIES).map(([key, spec]) => {
    const record = result[key] as Record<string, unknown> | undefined;
    if (!record) return { key, liquid: false, notes: ["missing from analysis"], metrics: null };

    const notes: string[] = [];
    const legs: Leg[] = spec.legs.map(([type, qty, strikeField, keyField]) => {
      const strike = Number(record[strikeField]);
      const instrument_key = String(record[keyField]);
      const quote = quotes.get(instrument_key);
      const bid = quote?.bid_price ?? 0;
      const ask = quote?.ask_price ?? 0;
      const oi = quote?.oi ?? 0;
      const liquid = bid > 0 && ask > 0 && oi >= MIN_OI_LOTS * lotSize;
      if (!quote) notes.push(`${type} ${strike} not in current chain`);
      else if (!liquid) notes.push(`${type} ${strike} illiquid (bid ${bid}, ask ${ask}, oi ${oi})`);
      return {
        type,
        strike,
        qty,
        instrument_key,
        premium: liquid ? (bid + ask) / 2 : (quote?.ltp ?? 0),
        halfSpread: liquid ? Math.max(ask - bid, 0) / 2 : 0,
      };
    });

    const m = analyzeLegs(legs, spot, iv, years, { forward, lotSize });
    const netPremium = legs.reduce((sum, leg) => sum + leg.qty * leg.premium, 0);
    const at = (price: number) => ({ price: round(price), pnl: round(netPayoff(legs, price, m.entry) * lotSize) });
    return {
      key,
      liquid: notes.length === 0,
      notes,
      metrics: {
        legs: legs.map((leg) => ({ ...leg, premium: round(leg.premium), halfSpread: round(leg.halfSpread ?? 0) })),
        net_premium: round(netPremium),
        lot_size: lotSize,
        pop: Math.round(m.pop * 1000) / 1000,
        ev_per_lot: round(m.ev * lotSize),
        max_profit_per_lot: m.maxProfit === null ? null : round(m.maxProfit * lotSize),
        max_loss_per_lot: round(m.maxLoss * lotSize),
        // A bought put only reaches its maximum at a price of zero, so it gets no ratio.
        reward_risk: key !== "long_put" && m.maxProfit !== null && m.maxLoss > 0 ? round(m.maxProfit / m.maxLoss) : null,
        /** Expected P/L after charges as a percentage of the maximum loss. Sets the order. */
        ev_on_risk_pct: m.maxLoss > 0 ? round((100 * m.ev) / m.maxLoss) : 0,
        costs_per_lot: round(m.entry * lotSize),
        breakevens: m.breakevens,
        net_breakevens: m.netBreakevens,
        undefined_risk: m.undefinedRisk,
        outcomes: { low: at(likely.low), middle: at(likely.middle), high: at(likely.high) },
      },
    };
  });

  return {
    context: {
      underlying_key: result.underlying_key,
      expiry_date,
      spot,
      days_to_expiry: round(years * 365),
      atm_iv: Math.round(iv * 1e4) / 1e4,
      realized_vol_30d: rv === null ? null : round(rv),
      iv_rv_ratio: rv ? round(iv / rv) : null,
      lot_size: lotSize,
      likely: { low: round(likely.low), middle: round(likely.middle), high: round(likely.high) },
      priced_at: new Date(now).toISOString(),
    },
    strategies,
  };
}

export type StrategyEstimates = ReturnType<typeof estimateStrategies>;
export type StrategyMetrics = NonNullable<StrategyEstimates["strategies"][number]["metrics"]>;

/**
 * Strategies that pass four checks (fits the view, loss capped within the budget, liquid enough to trade, charges small
 * next to the maximum loss) come first,
 * then the others that fit the view, each ordered by expected P/L after charges relative to maximum loss. The order explains a fit. It does not predict profit.
 */
export function recommendStrategies({
  view,
  maxLoss,
  ...input
}: Parameters<typeof estimateStrategies>[0] & { view: View; maxLoss: number }) {
  const { context, strategies: estimated } = estimateStrategies(input);
  const strategies = estimated
    .map(({ key, liquid, notes, metrics: m }) => {
      const views = STRATEGIES[key].views;
      const fits = views.includes(view);
      if (!m) return { key, viable: false, score: 0, checks: { view: fits, budget: false, liquid, costs: false }, reasons: notes, metrics: m };
      // A loss with no maximum cannot be shown to fit a budget, however small a 2-sigma move looks.
      const budget = !m.undefined_risk && m.max_loss_per_lot <= maxLoss;
      const costShare = m.max_loss_per_lot > 0 ? m.costs_per_lot / m.max_loss_per_lot : Infinity;
      const costs = costShare <= MAX_COST_SHARE;
      return {
        key,
        viable: fits && budget && liquid && costs,
        // Kept for installed mobile versions, which print it. Current clients read the metrics.
        score: Math.round(m.pop * 100),
        checks: { view: fits, budget, liquid, costs },
        reasons: [
          fits ? `fits a ${view} view` : `does not fit a ${view} view (suits ${views.join("/")})`,
          m.undefined_risk
            ? `loss has no limit (${rupees(m.max_loss_per_lot)}/lot at a 2-sigma move), so it cannot be kept within a budget`
            : `max loss ${rupees(m.max_loss_per_lot)}/lot ${budget ? "is within" : "exceeds"} the ${rupees(maxLoss)} budget`,
          ...(costs || m.undefined_risk ? [] : [`charges and spread are ${pct(costShare)} of the max loss, above the ${pct(MAX_COST_SHARE)} limit`]),
          ...notes,
          `${pct(m.pop)} estimated chance of profit after charges`,
          `expected P/L ${rupees(m.ev_per_lot)}/lot after charges`,
        ],
        metrics: m,
      };
    })
    .sort((a, b) => Number(b.viable) - Number(a.viable) || Number(b.checks.view) - Number(a.checks.view) || (b.metrics?.ev_on_risk_pct ?? -Infinity) - (a.metrics?.ev_on_risk_pct ?? -Infinity));

  return {
    ...context,
    view,
    max_loss_budget: maxLoss,
    /** Absent on recommendations saved with the retired 60/40 score. */
    method: "checks" as const,
    best: strategies[0]?.viable ? { key: strategies[0].key, source: "checks" as const } : null,
    strategies,
  };
}
