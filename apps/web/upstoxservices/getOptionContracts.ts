export type OptionContract = {
  underlying_key?: unknown;
  expiry?: unknown;
  name?: unknown;
  lot_size?: unknown;
};

/** Every option contract for an underlying, across expiries. */
export async function getOptionContracts(underlyingKey: string, fetchImpl: typeof fetch = fetch): Promise<OptionContract[]> {
  const response = await fetchImpl(
    `https://api.upstox.com/v2/option/contract?${new URLSearchParams({ instrument_key: underlyingKey })}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.UPSTOX_API_KEY}`,
        Accept: "application/json",
      },
    },
  );
  if (!response.ok) {
    throw new Error(`Upstox option contracts failed: ${response.status}`);
  }
  const body = (await response.json()) as { data?: unknown };
  return Array.isArray(body.data) ? (body.data as OptionContract[]) : [];
}
