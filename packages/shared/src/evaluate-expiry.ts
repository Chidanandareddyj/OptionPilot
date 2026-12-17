import type { Decision } from "./contracts";
import { expiryMsLeft, payoff } from "./decision";

/** Paper settlement applies the frozen decision's estimated all-in entry cost model. */
export function evaluateExpiry(
  decision: Decision,
  settlement: number,
  now = Date.now(),
) {
  const expiry = expiryMsLeft(decision.expiry_date, 0);
  const scored = Date.parse(decision.scored_at ?? "");
  if (decision.engine_version !== "bid-ask-cost-v3" || !(scored < expiry && expiry <= now)) {
    throw new Error("Expected a timestamped bid-ask-cost-v3 decision with a completed expiry");
  }
  if (!Number.isFinite(settlement) || settlement < 0) throw new Error("Invalid settlement price");
  const eligible = decision.strategies.filter((s) => s.viable);
  // Do not let the blended order break ties in the independent baseline.
  const quantKey = decision.quant_only?.key;
  const settle = (key: string | undefined) => {
    if (!key) return null;
    const metrics = eligible.find((s) => s.key === key)?.metrics;
    if (!metrics || !Number.isFinite(metrics.estimated_costs_per_lot) || metrics.estimated_costs_per_lot < 0) {
      throw new Error(`Missing metrics or invalid modeled costs for ${key}`);
    }
    const costs = metrics.estimated_costs_per_lot;
    const gross = Math.round(payoff(metrics.legs, settlement) * metrics.lot_size * 100) / 100;
    const net = Math.round((gross - costs) * 100) / 100;
    return {
      key, gross, costs, net,
      budgetBreached: -net > decision.max_loss_budget,
      brier: (metrics.pop - Number(net > 0)) ** 2,
      evError: net - metrics.ev_per_lot,
    };
  };
  return { selected: settle(decision.best?.key), quantOnly: settle(quantKey) };
}
