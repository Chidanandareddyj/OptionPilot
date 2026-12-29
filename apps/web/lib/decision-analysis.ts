import { BadRequestError, expiryMsLeft } from "@optionpilot/shared";
import { buildAnalysisPayload, type AnalysisChain } from "./analysis-result";
import { resolveLiveInstrument } from "./live-expiry";
import type { OptionContract } from "../upstoxservices/getOptionContracts";

export type DecisionAnalysisDeps = {
  getOptions: (underlyingKey: string, expiryDate: string) => Promise<AnalysisChain>;
  getLotSize: (underlyingKey: string, expiryDate: string) => Promise<number>;
  getDailyCloses: (underlyingKey: string) => Promise<number[]>;
  loadContracts?: (underlyingKey: string) => Promise<readonly OptionContract[]>;
};

/** Load current market data, rebuilding an expired saved analysis at the nearest live expiry first. */
export async function prepareDecisionAnalysis(
  {
    result,
    fallbackCompanyName,
    now = Date.now(),
  }: {
    result: Record<string, unknown>;
    fallbackCompanyName?: string;
    now?: number;
  },
  deps: DecisionAnalysisDeps,
) {
  const { underlying_key, expiry_date } = result;
  if (typeof underlying_key !== "string" || typeof expiry_date !== "string") {
    throw new Error("Analysis is missing underlying_key or expiry_date");
  }

  const rolled = expiryMsLeft(expiry_date, now) <= 0;
  const liveInstrument = rolled
    ? await resolveLiveInstrument({ underlyingKey: underlying_key, now, loadContracts: deps.loadContracts })
    : null;
  if (rolled && !liveInstrument) {
    throw new BadRequestError(`No live expiry found for ${underlying_key}`);
  }

  const expiryDate = liveInstrument?.expiry ?? expiry_date;
  const [chain, lotSize, closes] = await Promise.all([
    deps.getOptions(underlying_key, expiryDate),
    deps.getLotSize(underlying_key, expiryDate),
    deps.getDailyCloses(underlying_key).catch(() => []),
  ]);

  return {
    result: rolled
      ? buildAnalysisPayload({
          underlyingKey: underlying_key,
          companyName: typeof result.company_name === "string" ? result.company_name : fallbackCompanyName,
          expiryDate,
          lotSize,
          chain,
          now,
        })
      : result,
    chain,
    lotSize,
    closes,
    rolled,
    expiryDate,
  };
}
