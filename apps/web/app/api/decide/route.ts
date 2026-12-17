import { getDailyCloses } from "@/upstoxservices/getDailyCloses";
import { getLotSize } from "@/upstoxservices/getLotSize";
import { getOptions } from "@/upstoxservices/getOptions";

import { BadRequestError, parseDecideInput, UnauthorizedError } from "@optionpilot/shared";
import { expiryMsLeft, rankDecision, scoreStrategies } from "@optionpilot/shared";
import type { DecisionChain } from "@optionpilot/shared";
import { askMercury } from "@/lib/mercury";
import { explainDecision } from "@/lib/explain";
import { savePaneDecision } from "@/lib/decision-store";
import { getRequestUserId } from "@/lib/auth/request-user";
import { prisma } from "@/lib/db";
import { createPaperDecision } from "@/lib/paper-store";
import { paperCosts } from "@/lib/paper-costs";
import type { Prisma } from "@/generated/prisma/client";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const started = Date.now();
  const marks: Record<string, number> = {};
  const mark = (step: string) => {
    marks[step] = Date.now() - started;
  };
  try {
    const userId = await getRequestUserId(request);
    mark("auth");

    const body = await request.json().catch(() => null);
    const { analysisId, view, maxLoss, pane } = parseDecideInput(body);
    // Older apps expect the explanation in this response. The current web and mobile apps ask to skip that wait.
    const deferExplanation =
      !!body && typeof body === "object" && (body as { deferExplanation?: unknown }).deferExplanation === true;

    const analysis = await prisma.analysis.findFirst({ where: { id: analysisId, userId } });
    mark("db");
    if (!analysis) {
      return NextResponse.json({ error: "Analysis not found" }, { status: 404 });
    }

    const result = analysis.result as Record<string, unknown>;
    const { underlying_key, expiry_date } = result;
    if (typeof underlying_key !== "string" || typeof expiry_date !== "string") {
      throw new Error("Analysis is missing underlying_key or expiry_date");
    }
    if (expiryMsLeft(expiry_date) <= 0) {
      throw new BadRequestError(`Expiry ${expiry_date} has passed; run a new analysis`);
    }

    const [chainData, lotSize, closes] = await Promise.all([
      getOptions(underlying_key, expiry_date),
      getLotSize(underlying_key, expiry_date),
      getDailyCloses(underlying_key).catch(() => []),
    ]);
    mark("chain");

    const scoredAt = new Date();
    const chain = chainData as DecisionChain;
    const scored = scoreStrategies({
      result, chain, lotSize, closes, view, maxLoss, now: scoredAt.getTime(), tradingCosts: paperCosts(process.env),
    });
    const llm = await askMercury(
      {
        ...scored.context,
        strategies: Object.fromEntries(
          scored.strategies.map(({ key, viable, reasons, metrics }) => [
            key,
            { quant_viable: viable, reasons, ...metrics, legs: undefined },
          ]),
        ),
      },
      scored.strategies.map(({ key }) => key),
    );
    mark("model");
    const ranked = rankDecision(scored, llm);
    const summary = deferExplanation ? null : await explainDecision(ranked);
    const decision = { ...ranked, summary, scored_at: scoredAt.toISOString() };

    // Keep every run even though Analysis.decision below is intentionally a latest-value view.
    const contractKeys = new Set(
      scored.strategies.flatMap((strategy) => strategy.metrics?.legs.map((leg) => leg.instrument_key) ?? []),
    );
    const chainSnapshot = {
      capturedAt: decision.scored_at,
      quotes: chain.data.flatMap((row) => {
        const contracts = [
          row.call_options && { side: "CE", ...row.call_options },
          row.put_options && { side: "PE", ...row.put_options },
        ].filter((contract): contract is NonNullable<typeof contract> => !!contract && contractKeys.has(contract.instrument_key));
        return contracts.map((contract) => ({ strike: row.strike_price, ...contract }));
      }),
    };
    await createPaperDecision({
      userId,
      analysisId: analysis.id,
      pane,
      company: analysis.company,
      expiryDate: expiry_date,
      view,
      selectedKey: ranked.best?.key ?? null,
      quantKey: ranked.quant_only?.key ?? null,
      noTradeReason: ranked.no_trade_reason,
      scoredAt,
      ...(ranked.best === null && ranked.quant_only === null
        ? {
            settledAt: scoredAt,
            outcome: {
              selected: null,
              quantOnly: null,
              settlement: { price: null, date: expiry_date, source: "no_trade_no_market_data" },
            },
          }
        : {}),
      frozenDecision: decision,
      analysisSnapshot: {
        underlying_key,
        expiry_date,
        spot: scored.context.spot,
        atm_iv: scored.context.atm_iv,
        realized_vol_30d: scored.context.realized_vol_30d,
        lot_size: lotSize,
        max_loss_budget: maxLoss,
        closes: closes.slice(0, 31),
      },
      chainSnapshot,
    });

    if (pane) {
      await savePaneDecision(analysis.id, userId, pane, decision);
    } else {
      await prisma.analysis.update({
        where: { id: analysis.id },
        data: {
          decision: decision as Prisma.InputJsonValue,
          updatedAt: new Date(),
        },
      });
    }

    mark("save");
    console.info("[decide]", marks);
    return NextResponse.json(decision);
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (error instanceof BadRequestError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
