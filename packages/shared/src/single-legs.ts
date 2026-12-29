const round = (value: number) => Math.round(value * 100) / 100;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * An analysis with "buy a call" and "buy a put" added. Both are halves of the long straddle, so this also
 * fills them in for analyses saved before they existed.
 */
export function withSingleLegs<T extends Record<string, unknown>>(result: T): T & Record<string, unknown> {
  const straddle = result.long_straddle as Record<string, unknown> | null | undefined;
  if (!straddle || typeof straddle !== "object") return result;
  const { spot_price, strike_price: strike, call_premium: call, put_premium: put } = straddle;
  if (!isNumber(strike) || !isNumber(call) || !isNumber(put)) return result;
  const rows = (Array.isArray(straddle.payoff_table) ? straddle.payoff_table : []) as Record<string, number>[];
  const table = (field: "call_pl" | "put_pl") => rows.map((row) => ({ closing_price: row.closing_price, net_pl: row[field] }));

  return {
    ...result,
    long_call: result.long_call ?? {
      spot_price,
      strike_price: strike,
      call_instrument_key: straddle.call_instrument_key,
      call_premium: call,
      total_premium: call,
      breakeven: round(strike + call),
      payoff_table: table("call_pl"),
    },
    long_put: result.long_put ?? {
      spot_price,
      strike_price: strike,
      put_instrument_key: straddle.put_instrument_key,
      put_premium: put,
      net_debit: put,
      // No max_profit: it is only reached if the price goes to zero, so quoting it would mislead.
      max_loss: put,
      breakeven: round(strike - put),
      payoff_table: table("put_pl"),
    },
  };
}
