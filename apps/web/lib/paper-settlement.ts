import { evaluateExpiry, expiryMsLeft } from "@optionpilot/shared";

export type PaperSettlementCandidate = {
  id: string;
  company: string;
  expiryDate: string;
  frozenDecision: unknown;
  analysisSnapshot: unknown;
  settledAt?: Date | null;
};

export type PaperSettlementDeps = {
  secret: string | undefined;
  now: () => Date;
  candidates: (throughDate: string) => Promise<PaperSettlementCandidate[]>;
  dailyClose: (instrumentKey: string, expiryDate: string) => Promise<number | null>;
  settle: (id: string, settlementPrice: number | null, outcome: unknown, settledAt: Date) => Promise<boolean>;
};

export function istDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function instrumentKey(row: PaperSettlementCandidate): string | null {
  const snapshot = object(row.analysisSnapshot);
  const key = snapshot?.underlying_key;
  return typeof key === "string" && key.length > 0 ? key : null;
}

function hasTrade(decision: unknown): boolean {
  const row = object(decision);
  if (!row || ![row.best, row.quant_only].every((pick) => pick === null || typeof object(pick)?.key === "string")) {
    throw new Error("Invalid frozen paper decision");
  }
  return row.best !== null || row.quant_only !== null;
}

function isAuthorized(request: Request, secret: string | undefined): boolean {
  return Boolean(secret) && request.headers.get("authorization") === `Bearer ${secret}`;
}

/** Resolves paper outcomes with the exact expiry session's daily close as a labelled proxy. */
export function createPaperSettlementHandler(deps: PaperSettlementDeps) {
  return async function handle(request: Request): Promise<Response> {
    if (!isAuthorized(request, deps.secret)) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const now = deps.now();
    const rows = await deps.candidates(istDate(now));
    const closeCache = new Map<string, Promise<number | null>>();
    let settled = 0;
    let skipped = 0;
    let failed = 0;
    const process = async (row: PaperSettlementCandidate) => {
      if (row.settledAt) { skipped += 1; return; }
      let price: number | null = null;
      try {
        const traded = hasTrade(row.frozenDecision);
        if (traded) {
          if (expiryMsLeft(row.expiryDate, now.getTime()) > 0) { skipped++; return; }
          if (object(row.frozenDecision)?.expiry_date !== row.expiryDate) throw new Error("Mismatched expiry");
          const key = instrumentKey(row);
          if (!key) throw new Error("Missing frozen underlying instrument key");
          const cacheKey = `${key}\t${row.expiryDate}`;
          let requestClose = closeCache.get(cacheKey);
          if (!requestClose) {
            requestClose = deps.dailyClose(key, row.expiryDate);
            closeCache.set(cacheKey, requestClose);
          }
          price = await requestClose;
          if (price == null || !Number.isFinite(price) || price <= 0) {
            throw new Error(`No daily close for exact expiry date ${row.expiryDate}`);
          }
        }

        const outcome = traded
          ? {
              ...evaluateExpiry(row.frozenDecision as Parameters<typeof evaluateExpiry>[0], price!, now.getTime()),
              settlement: { price, date: row.expiryDate, source: "upstox_expiry_day_daily_close_proxy" },
            }
          : {
              selected: null,
              quantOnly: null,
              settlement: { price: null, date: row.expiryDate, source: "no_trade_no_market_data" },
            };
        if (await deps.settle(row.id, price, outcome, now)) settled += 1;
        else skipped += 1;
      } catch (error) {
        failed += 1;
        console.error("[paper settlement row error]", row.id, error);
      }
    };
    // Keep the run within the serverless time budget while allowing later candidates
    // to proceed when an earlier row has missing provider data.
    for (let index = 0; index < rows.length; index += 10) {
      await Promise.all(rows.slice(index, index + 10).map(process));
    }
    return Response.json({ settled, skipped, failed });
  };
}

/** Calls Upstox's daily history endpoint for one exact date; absence is an error signal, never a nearby-day fallback. */
export async function upstoxExpiryDailyClose(instrumentKey: string, expiryDate: string, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) throw new Error("Invalid expiry date");
  const token = process.env.UPSTOX_API_KEY;
  if (!token) throw new Error("UPSTOX_API_KEY is not configured");
  const url = `https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instrumentKey)}/days/1/${expiryDate}/${expiryDate}`;
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(8_000),
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Upstox historical candles failed: ${response.status}`);
  const body: unknown = await response.json();
  const data = object(body)?.data;
  const candles = data && typeof data === "object" ? (data as { candles?: unknown }).candles : undefined;
  if (!Array.isArray(candles)) return null;
  const exact = candles.find((candle) => Array.isArray(candle) && typeof candle[0] === "string" && candle[0].slice(0, 10) === expiryDate);
  const close = Array.isArray(exact) ? Number(exact[4]) : NaN;
  return Number.isFinite(close) && close > 0 ? close : null;
}
