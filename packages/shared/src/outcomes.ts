import type { Decision } from "./contracts";
import type { StrategyEstimates, StrategyMetrics } from "./decision";
import type { Category } from "./types";
import { signedInr } from "./payoff-series";

export type Tone = "profit" | "loss" | undefined;
export const toneOf = (value: number): Tone => (value > 0 ? "profit" : value < 0 ? "loss" : undefined);

/** A chance of profit as people read it: "34%". */
export const chance = (pop: number) => `${Math.round(pop * 100)}%`;

const priceAt = (value: number) => `₹${value.toLocaleString("en-IN", { maximumFractionDigits: value < 1000 ? 1 : 0 })}`;

/** The three expiry prices every strategy is read at. */
export const OUTCOME_CASES = [
  { key: "low", label: "Low", hint: "1 in 10 chance of ending lower" },
  { key: "middle", label: "Middle", hint: "Even chance of ending higher or lower" },
  { key: "high", label: "High", hint: "1 in 10 chance of ending higher" },
] as const;

/** P/L at the low, middle and high price, worded for display. */
export const likelyOutcomes = (m: StrategyMetrics) =>
  OUTCOME_CASES.map(({ key, label, hint }) => {
    const { price, pnl } = m.outcomes[key];
    return { key, label, hint, price: priceAt(price), pnl: signedInr(pnl), tone: toneOf(pnl) };
  });

export const chargesNote = (m: StrategyMetrics) =>
  `Estimates for 1 lot from option prices, after about ₹${Math.round(m.costs_per_lot).toLocaleString("en-IN")} in charges and spread. The chart, table and maximum figures are before charges.${m.undefined_risk ? " This strategy has no maximum loss." : ""}`;

/** Fresh estimates from a recommendation, else the ones made with the analysis. Older saves may have neither. */
export function metricsFor(key: string | undefined, decision: Decision | null, estimates?: StrategyEstimates | null): StrategyMetrics | null {
  const find = (rows?: { key: string; metrics: StrategyMetrics | null }[]) => {
    const metrics = rows?.find((s) => s.key === key)?.metrics;
    return metrics?.outcomes ? metrics : null;
  };
  return find(decision?.strategies) ?? find(estimates?.strategies);
}

const BUY_CHOICES = [
  { key: "long_call", title: "Buy a call", when: "if you think it will rise" },
  { key: "long_put", title: "Buy a put", when: "if you think it will fall" },
  { key: "long_straddle", title: "Buy both", when: "if you expect a big move either way" },
] as const;

function breakeven(key: string, prices: number[]) {
  const text = prices.map((p) => `₹${p.toLocaleString("en-IN", { maximumFractionDigits: 1 })}`);
  if (key === "long_call") return `Above ${text[0]}`;
  if (key === "long_put") return `Below ${text[0]}`;
  return `Below ${text[0]} or above ${text[1]}`;
}

type Cell = { text: string; tone?: Tone };
export type BuyComparison = {
  options: { key: string; title: string; when: string }[];
  rows: { label: string; hint?: string; cells: Cell[] }[];
};

/** Buying a call, a put or both, figure by figure. Null when an older analysis has no estimates for them. */
export function buyComparison(metricsOf: (key: string) => StrategyMetrics | null, expiry?: string | null): BuyComparison | null {
  const options = BUY_CHOICES.flatMap((choice) => {
    const m = metricsOf(choice.key);
    return m && m.net_breakevens.length > 0 ? [{ ...choice, m }] : [];
  });
  if (options.length < BUY_CHOICES.length) return null;
  const row = (label: string, hint: string | undefined, cell: (o: (typeof options)[number]) => Cell) => ({ label, hint, cells: options.map(cell) });
  return {
    options: options.map(({ key, title, when }) => ({ key, title, when })),
    rows: [
      row("You pay", "1 lot", ({ m }) => ({ text: `₹${Math.round(m.net_premium * m.lot_size).toLocaleString("en-IN")}` })),
      row("Most you can lose", "with charges", ({ m }) => ({ text: signedInr(-m.max_loss_per_lot), tone: "loss" })),
      row("Makes money", `at expiry${expiry ? `, ${expiry}` : ""}`, ({ key, m }) => ({ text: breakeven(key, m.net_breakevens) })),
      row("Chance of profit", undefined, ({ m }) => ({ text: chance(m.pop) })),
      ...OUTCOME_CASES.map(({ key, label }) =>
        row(`If it ends at ${priceAt(options[0].m.outcomes[key].price)}`, `${label} case`, ({ m }) => ({
          text: signedInr(m.outcomes[key].pnl),
          tone: toneOf(m.outcomes[key].pnl),
        })),
      ),
    ],
  };
}

export const buyComparisonLead = (company: string) =>
  `What buying ${company} options could make or lose if you hold to expiry. Prices should end between the low and high cases about 8 times in 10.`;
export const BUY_COMPARISON_NOTE =
  "Estimates from option prices, after charges. They describe the odds the market is pricing in and do not predict direction. Not financial advice.";

/** Shown wherever a neutral view is chosen or recommended. The figures come from apps/ml/REPLAY.md. */
export const viewWarning = (view: Category) =>
  view === "neutral"
    ? "Neutral trades lost money on average in our test on past prices. About 7 in 10 made a profit, but the losing ones lost more than the winners made."
    : null;

export const NEGATIVE_EXPECTED_NOTE =
  "After charges, this is expected to lose money on average. It fits your view and budget better than the others. That is not a reason to trade it.";

export const NO_EXPLANATION_NOTE = "The written explanation is not available right now. The checks and figures here do not depend on it.";

/** Why nothing was recommended. Analyses saved before the iron condor existed may only need to be run again. */
export function noPickReason(decision: Decision): string {
  const old = decision.view === "neutral" && !decision.strategies.find((s) => s.key === "iron_condor")?.metrics;
  return `No strategy fits this view with a capped loss inside your budget, enough trading activity and low enough charges.${old ? " This analysis is missing the iron condor. Analyze again to include it." : ""}`;
}
