import axios from "axios";

export async function getOptions(underlying_key: string, expiry_date: string) {
  const response = await axios.get("https://api.upstox.com/v2/option/chain", {
    params: {
      instrument_key: underlying_key,
      expiry_date,
    },
    timeout: 8_000,
    signal: AbortSignal.timeout(8_000),
    headers: {
      Authorization: `Bearer ${process.env.UPSTOX_API_KEY}`,
      Accept: "application/json",
    },
  });  return response.data;
}