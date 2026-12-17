import { getDailyCloses } from "@/upstoxservices/getDailyCloses";
import { getLotSize } from "@/upstoxservices/getLotSize";
import { getOptions } from "@/upstoxservices/getOptions";

import { BadRequestError, parseDecideInput, UnauthorizedError } from "@optionpilot/shared";
import { expiryMsLeft, rankDecision, scoreStrategies } from "@optionpilot/shared";
import { askMercury } from "@/lib/mercury";
import { explainDecision } from "@/lib/explain";
import { savePaneDecision } from "@/lib/decision-store";
import { getRequestUserId } from "@/lib/auth/request-user";
import { prisma } from "@/lib/db";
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

    const [chain, lotSize, closes] = await Promise.all([
      getOptions(underlying_key, expiry_date),
      getLotSize(underlying_key, expiry_date),
      getDailyCloses(underlying_key).catch(() => []),
    ]);
    mark("chain");

    const scored = scoreStrategies({ result, chain, lotSize, closes, view, maxLoss });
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
    const decision = { ...ranked, summary, scored_at: new Date().toISOString() };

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
