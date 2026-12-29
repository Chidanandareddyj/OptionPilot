import {
  calculateBearCallSpread,
  calculateBearPutSpread,
  calculateBullCallSpread,
  calculateBullPutSpread,
  calculateCallButterfly,
  calculateCallCondor,
  calculateIronCondor,
  calculateLongStraddle,
  calculateLongStrangle,
  calculatePutButterfly,
  calculatePutCondor,
  calculateShortStraddle,
  calculateShortStrangle,
  estimateStrategies,
  marketMove,
  withSingleLegs,
} from "@optionpilot/shared";
import { getAtmStrike } from "../upstoxservices/getAtmStrike";

export type AnalysisChain = Parameters<typeof calculateLongStraddle>[0];

function safeCalculate<T>(name: string, fn: () => T): T | null {
  try {
    return fn();
  } catch (error) {
    console.warn(`[analysis] Skipped strategy ${name}:`, error instanceof Error ? error.message : error);
    return null;
  }
}

/** Build a complete analysis from one chain. No strategy or estimate is carried over from an earlier expiry. */
export function buildAnalysisPayload({
  underlyingKey,
  companyName,
  expiryDate,
  lotSize,
  chain,
  now = Date.now(),
}: {
  underlyingKey: string;
  companyName?: string;
  expiryDate: string;
  lotSize: number;
  chain: AnalysisChain;
  now?: number;
}) {
  const atmStrike = getAtmStrike(chain);
  if (!atmStrike) throw new Error("No option chain data found");

  const result = withSingleLegs({
    underlying_key: underlyingKey,
    company_name: companyName,
    expiry_date: expiryDate,
    lot_size: lotSize,
    underlying_spot_price: atmStrike.underlying_spot_price,
    long_straddle: safeCalculate("long_straddle", () => calculateLongStraddle(chain, 10)),
    bull_call_spread: safeCalculate("bull_call_spread", () => calculateBullCallSpread(chain, 10)),
    bull_put_spread: safeCalculate("bull_put_spread", () => calculateBullPutSpread(chain, 10)),
    call_butterfly: safeCalculate("call_butterfly", () => calculateCallButterfly(chain, 10)),
    put_butterfly: safeCalculate("put_butterfly", () => calculatePutButterfly(chain, 10)),
    call_condor: safeCalculate("call_condor", () => calculateCallCondor(chain, 10)),
    put_condor: safeCalculate("put_condor", () => calculatePutCondor(chain, 10)),
    iron_condor: safeCalculate("iron_condor", () => calculateIronCondor(chain, marketMove(chain, expiryDate, [], now).sd)),
    bear_call_spread: safeCalculate("bear_call_spread", () => calculateBearCallSpread(chain, 10)),
    bear_put_spread: safeCalculate("bear_put_spread", () => calculateBearPutSpread(chain, 10)),
    long_strangle: safeCalculate("long_strangle", () => calculateLongStrangle(chain, 10)),
    short_straddle: safeCalculate("short_straddle", () => calculateShortStraddle(chain, 10)),
    short_strangle: safeCalculate("short_strangle", () => calculateShortStrangle(chain, 10)),
  });

  const payoffTable =
    result.long_straddle?.payoff_table ??
    result.bull_call_spread?.payoff_table ??
    result.bull_put_spread?.payoff_table ??
    result.long_strangle?.payoff_table ??
    [];

  return {
    ...result,
    estimates: safeCalculate("estimates", () => estimateStrategies({ result, chain, lotSize, now })),
    options: payoffTable,
  };
}
