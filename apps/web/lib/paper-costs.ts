import { DEFAULT_TRADING_COST_ASSUMPTIONS } from "@optionpilot/shared";

/** Only server configuration may change the costs logged against a decision. */
export function paperCosts(env: Record<string, string | undefined>) {
  function amount(name: string, fallback: number) {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${name} configuration`);
    return value;
  }
  return {
    flatPerOrder: amount("PAPER_FEE_PER_ORDER_INR", DEFAULT_TRADING_COST_ASSUMPTIONS.flatPerOrder),
    slippagePerUnit: amount("PAPER_SLIPPAGE_PER_UNIT_INR", DEFAULT_TRADING_COST_ASSUMPTIONS.slippagePerUnit),
  };
}
