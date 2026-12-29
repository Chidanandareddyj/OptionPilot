import { STRATEGY_DEFINITIONS, type Decision } from "@optionpilot/shared";

const MODEL = "qwen/qwen3.8-27b";

const SYSTEM = `You explain options strategy recommendations for Indian retail traders (NSE, rupees).
You receive a JSON decision computed by fixed checks: does the strategy fit the view, is its loss capped within the budget, is it liquid enough, are charges and spread at most 5% of its maximum loss. Strategies that pass are ordered by expected P/L after charges relative to maximum loss. The order shows fit; it does not predict profit, so never say a strategy is likely to make money unless pop is above 0.5. Use ONLY the numbers and reasons in it; never invent prices, strikes or probabilities.
Glossary: pop = chance of profit at expiry after charges, implied by option prices; ev_per_lot = average expected P/L in rupees after charges; outcomes = P/L at a low, middle and high expiry price; costs_per_lot = estimated charges and spread; net_premium > 0 is a debit paid, < 0 a credit received (per share); atm_iv and realized_vol_30d are annualized decimals (0.24 = 24%); iv_rv_ratio > 1 means options are priced rich vs recent movement; undefined_risk max loss is a 2-sigma move estimate.
Write plain text in exactly these sections, each starting with a line "## <title>":
## Recommendation — 2-3 sentences: which strategy, its legs (buy/sell, CE/PE, strike), and its chance of profit. If its ev_per_lot is negative, say it is expected to lose money on average after charges. If best is null, say no strategy passed the checks and why. If view is "neutral", also say neutral trades lost money on average in OptionPilot's test on past prices, even though most of them made a profit.
## Why this strategy — 3-5 "- " bullets tying it to the user's view, max loss budget, pop, ev, reward/risk and the IV vs realized vol regime.
## Risks — 2-3 "- " bullets: max loss, breakevens, what market move hurts it.
## Other strategies — one "- " bullet per entry in others, in order: "<Name> (N% chance of profit, passes|does not pass): <short reason>".
Use simple language, explain jargon briefly the first time, no markdown bold or tables. End with one line: "This is not financial advice."`;

/**
 * Only what the explanation uses. The full decision is about 7,000 tokens, which is all the free Groq tier
 * allows in a minute. This is about a fifth of that.
 */
export function explainInput(decision: Decision) {
  const best = decision.strategies.find((s) => s.key === decision.best?.key);
  const m = best?.metrics;
  return {
    view: decision.view,
    max_loss_budget: decision.max_loss_budget,
    spot: decision.spot,
    expiry_date: decision.expiry_date,
    days_to_expiry: decision.days_to_expiry,
    atm_iv: decision.atm_iv,
    realized_vol_30d: decision.realized_vol_30d,
    iv_rv_ratio: decision.iv_rv_ratio,
    lot_size: decision.lot_size,
    best: best && {
      name: STRATEGY_DEFINITIONS[best.key]?.name ?? best.key,
      reasons: best.reasons,
      ...(m && { ...m, legs: m.legs.map((leg) => `${leg.qty > 0 ? "buy" : "sell"} ${Math.abs(leg.qty)} ${leg.strike} ${leg.type} at ${leg.premium}`) }),
    },
    // The others that suit the view. The rest fail for the same reason: they suit another one.
    others: decision.strategies
      .filter((s) => s !== best && STRATEGY_DEFINITIONS[s.key]?.category === decision.view)
      .map((s) => ({ name: STRATEGY_DEFINITIONS[s.key].name, viable: s.viable, pop: s.metrics?.pop, reasons: s.reasons.slice(1) })),
  };
}

const messages = (decision: Decision) => [
  { role: "system" as const, content: SYSTEM },
  { role: "user" as const, content: JSON.stringify(explainInput(decision)) },
];

export async function explainDecision(decision: Decision) {
  if (!process.env.GROQ_API_KEY) return null;
  const request = () =>
    fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_completion_tokens: 1200,
        // Qwen3.8 default is no reasoning; keep it off so free-tier TPM isn't spent thinking.
        reasoning_effort: "none",
        messages: messages(decision),
      }),
      signal: AbortSignal.timeout(30_000),
    });

  // OpenRouter (Ling) — left in place.
  // if (!process.env.OPENROUTER_API_KEY) return null;
  // const request = () =>
  //   fetch("https://openrouter.ai/api/v1/chat/completions", {
  //     method: "POST",
  //     headers: {
  //       Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
  //       "Content-Type": "application/json",
  //     },
  //     body: JSON.stringify({
  //       model: "inclusionai/ling-3.1-flash",
  //       temperature: 0.2,
  //       max_tokens: 2000,
  //       reasoning: { enabled: false },
  //       messages: messages(decision),
  //     }),
  //     signal: AbortSignal.timeout(45_000),
  //   });

  try {
    let response = await request();
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after") ?? 3) * 1000;
      await new Promise((r) => setTimeout(r, Number.isFinite(wait) ? wait : 3000));
      response = await request();
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }
    const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error(`Empty completion: ${JSON.stringify(data)}`);
    return text;
  } catch (error) {
    console.warn("Explanation unavailable:", error);
    return null;
  }
}
