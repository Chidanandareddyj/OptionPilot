import axios from "axios";

async function searchUpstoxInstruments(params: Record<string, string | number>) {
  try {
    const response = await axios.get(
      "https://api.upstox.com/v2/instruments/search",
      {
        params,
        timeout: 8_000,
        signal: AbortSignal.timeout(8_000),
        headers: {
          Authorization: `Bearer ${process.env.UPSTOX_API_KEY}`,
          "Content-Type": "application/json",
        },
      },
    );
    return response.data?.data;
  } catch (error) {
    // A timeout or network failure is not an empty result. Falling through would pick another expiry and cache it.
    throw error instanceof Error ? error : new Error("Instrument search failed");
  }
}

const INSTRUMENT_TTL_MS = 10 * 60 * 1000;
const instrumentCache = new Map<string, { at: number; instruments: unknown }>();

export async function getInstrumentId(company: string) {
  const query = company.trim();
  const cached = instrumentCache.get(query.toUpperCase());
  if (cached && Date.now() - cached.at < INSTRUMENT_TTL_MS) {
    return cached.instruments as Awaited<ReturnType<typeof searchUpstoxInstruments>>;
  }

  // Try current_month first
  let instruments = await searchUpstoxInstruments({
    query,
    exchanges: "NSE",
    segments: "FO",
    instrument_types: "CE,PE",
    expiry: "current_month",
    atm_offset: 0,
  });

  // If current month contracts have expired or are unavailable, fall back to nearest active expiry
  if (!instruments?.length) {
    instruments = await searchUpstoxInstruments({
      query,
      exchanges: "NSE",
      segments: "FO",
      instrument_types: "CE,PE",
      atm_offset: 0,
    });
  }

  // If still not found, try without atm_offset constraint
  if (!instruments?.length) {
    instruments = await searchUpstoxInstruments({
      query,
      exchanges: "NSE",
      segments: "FO",
      instrument_types: "CE,PE",
    });
  }

  if (!instruments?.length) {
    throw new Error(`No instruments found for "${company}"`);
  }

  instrumentCache.set(query.toUpperCase(), { at: Date.now(), instruments });
  return instruments;
}
