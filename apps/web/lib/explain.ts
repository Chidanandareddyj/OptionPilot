const MODEL = "qwen/qwen3.8-27b";

const SYSTEM = `You explain options strategy recommendations for Indian retail traders (NSE, rupees).
You receive a JSON decision computed by a quant model. Use ONLY the numbers and reasons in it; never invent prices, strikes or probabilities.
Glossary: pop and ev_per_lot are modeled probability of profit and expected rupee P&L at expiry. When estimated_trading_costs is present, EV includes estimated_costs_per_lot. Actual costs can differ. The score ranks strategies and is not a probability. Never promise returns. Net premium above zero is a debit per share, below zero a credit. ATM IV and realized volatility are annualized decimals (0.24 = 24%). An undefined_risk position has unlimited potential loss regardless of any stored estimate.
Write plain text in exactly these sections, each starting with a line "## <title>":
## Recommendation — 2-3 sentences: which strategy, its legs (buy/sell, CE/PE, strike), and score. If best is null, explain no_trade_reason and do not suggest a trade even if the quant_only benchmark picked one.
## Why this strategy — 3-5 "- " bullets tying it to the user's view, max loss budget, pop, ev, reward/risk and the IV vs realized vol regime.
## Risks — 2-3 "- " bullets: max loss, breakevens, what market move hurts it.
## Other strategies — one "- " bullet per other strategy in ranked order: "<Name> (score N, viable|not viable): <short reason>".
Use simple language, explain jargon briefly the first time, no markdown bold or tables. End with one line: "This is not financial advice."`;

const messages = (decision: unknown) => [
  { role: "system" as const, content: SYSTEM },
  { role: "user" as const, content: JSON.stringify(decision) },
];

export async function explainDecision(decision: unknown) {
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

  // OpenRouter (Ling) — left in place; Perplexity still uses OpenRouter separately.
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
      // Cap the wait: an uncapped retry-after can hold the explanation for as long as the provider asks.
      await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(wait) ? wait : 3000, 3000)));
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

const pendingExplanations = new Map<string, Promise<string | null>>();

/** One Groq call per score while it is in flight. A later request reuses the saved summary instead. */
export function explainOnce(key: string, decision: unknown) {
  const existing = pendingExplanations.get(key);
  if (existing) return existing;
  const work = explainDecision(decision).finally(() => {
    pendingExplanations.delete(key);
  });
  pendingExplanations.set(key, work);
  return work;
}
