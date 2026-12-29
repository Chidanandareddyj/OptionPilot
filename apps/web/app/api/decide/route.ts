import { getDailyCloses } from "@/upstoxservices/getDailyCloses";
import { getLotSize } from "@/upstoxservices/getLotSize";
import { getOptions } from "@/upstoxservices/getOptions";

import { BadRequestError, mergeCompareDecision, parseDecideInput, UnauthorizedError } from "@optionpilot/shared";
import { recommendStrategies } from "@optionpilot/shared";
import { prepareDecisionAnalysis } from "@/lib/decision-analysis";
import { explainDecision } from "@/lib/explain";
import { getRequestUserId } from "@/lib/auth/request-user";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  try {
    const userId = await getRequestUserId(request);

    const { analysisId, view, maxLoss, pane } = parseDecideInput(await request.json().catch(() => null));

    const analysis = await prisma.analysis.findFirst({ where: { id: analysisId, userId } });
    if (!analysis) {
      return NextResponse.json({ error: "Analysis not found" }, { status: 404 });
    }

    const prepared = await prepareDecisionAnalysis(
      { result: analysis.result as Record<string, unknown>, fallbackCompanyName: analysis.company },
      { getOptions, getLotSize, getDailyCloses },
    );

    // The language model only explains the result. It has no say in the order or the pick.
    const ranked = recommendStrategies({
      result: prepared.result,
      chain: prepared.chain,
      lotSize: prepared.lotSize,
      closes: prepared.closes,
      view,
      maxLoss,
    });
    const decision = { ...ranked, summary: await explainDecision(ranked) };

    // A rollover must not retain decisions made against the expired chain, including the other compare pane.
    const stored = pane
      ? mergeCompareDecision(prepared.rolled ? null : analysis.decision, pane, decision)
      : decision;

    await prisma.analysis.update({
      where: { id: analysis.id },
      data: {
        ...(prepared.rolled ? { result: prepared.result as Prisma.InputJsonValue } : {}),
        decision: stored as Prisma.InputJsonValue,
        updatedAt: new Date(),
      },
    });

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
