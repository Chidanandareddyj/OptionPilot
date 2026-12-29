import { expiryMsLeft } from "@optionpilot/shared";
import { getOptionContracts, type OptionContract } from "../upstoxservices/getOptionContracts";

export type LiveInstrument = OptionContract & { underlying_key: string; expiry: string };

/** The nearest contract still live at 15:30 IST on its expiry date, for exactly this underlying. */
export function nearestLiveInstrument(
  candidates: readonly OptionContract[] | null | undefined,
  underlyingKey: string,
  now = Date.now(),
): LiveInstrument | null {
  let nearest: LiveInstrument | null = null;
  let nearestMsLeft = Infinity;

  for (const candidate of candidates ?? []) {
    if (candidate.underlying_key !== underlyingKey || typeof candidate.expiry !== "string") continue;
    const msLeft = expiryMsLeft(candidate.expiry, now);
    if (!(msLeft > 0) || msLeft >= nearestMsLeft) continue;
    nearest = { ...candidate, underlying_key: underlyingKey, expiry: candidate.expiry };
    nearestMsLeft = msLeft;
  }

  return nearest;
}

/**
 * Use the instruments returned by search when one is live. A nonempty current_month response can still be
 * expired, so fall back to all contracts for the underlying instead of trusting its first row or its order.
 */
export async function resolveLiveInstrument({
  underlyingKey,
  candidates,
  now = Date.now(),
  loadContracts = getOptionContracts,
}: {
  underlyingKey: string;
  candidates?: readonly OptionContract[] | null;
  now?: number;
  loadContracts?: (underlyingKey: string) => Promise<readonly OptionContract[]>;
}): Promise<LiveInstrument | null> {
  const fromSearch = nearestLiveInstrument(candidates, underlyingKey, now);
  if (fromSearch) return fromSearch;
  return nearestLiveInstrument(await loadContracts(underlyingKey), underlyingKey, now);
}
