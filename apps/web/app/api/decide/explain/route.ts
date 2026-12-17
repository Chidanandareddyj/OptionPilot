import { BadRequestError, PANES, UnauthorizedError, isCompareDecision, mergeCompareDecision, parseStoredDecision, type Pane } from "@optionpilot/shared";
import { explainDecision } from "@/lib/explain";
import { getRequestUserId } from "@/lib/auth/request-user";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { NextResponse } from "next/server";

type Stored = Record<string, unknown> & { summary?: string | null; scored_at?: string };

function asStored(value: unknown): Stored | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Stored;
}

function paneDecision(stored: unknown, pane: Pane | undefined): Stored | null {
  const parsed = parseStoredDecision(stored);
  if (pane) {
    if (parsed.mode !== "compare") return null;
    return asStored(pane === "left" ? parsed.left : parsed.right);
  }
  if (parsed.mode === "compare") return null;
  return asStored(parsed.single);
}

export async function POST(request: Request) {
  try {
    const userId = await getRequestUserId(request);
    const body = (await request.json().catch(() => null)) as { analysisId?: unknown; pane?: unknown } | null;
    const analysisId = typeof body?.analysisId === "string" ? body.analysisId.trim() : "";
    if (!analysisId) throw new BadRequestError("analysisId is required");
    const pane = PANES.includes(body?.pane as Pane) ? (body?.pane as Pane) : undefined;

    const analysis = await prisma.analysis.findFirst({ where: { id: analysisId, userId } });
    if (!analysis) return NextResponse.json({ error: "Analysis not found" }, { status: 404 });

    const current = paneDecision(analysis.decision, pane);
    if (!current) return NextResponse.json({ error: "No recommendation to explain" }, { status: 404 });
    if (typeof current.summary === "string" && current.summary.trim()) {
      return NextResponse.json({ summary: current.summary, scored_at: current.scored_at ?? null });
    }

    const scoredAt = current.scored_at;
    const summary = await explainDecision(current);

    const latest = await prisma.analysis.findFirst({ where: { id: analysisId, userId } });
    const latestDecision = paneDecision(latest?.decision, pane);
    if (!latest || !latestDecision || latestDecision.scored_at !== scoredAt) {
      return NextResponse.json({ summary, scored_at: scoredAt ?? null, saved: false });
    }

    const explained = { ...latestDecision, summary };
    const stored = pane && isCompareDecision(latest.decision)
      ? mergeCompareDecision(latest.decision, pane, explained)
      : pane
        ? mergeCompareDecision(latest.decision, pane, explained)
        : explained;

    await prisma.analysis.update({
      where: { id: latest.id },
      data: { decision: stored as Prisma.InputJsonValue, updatedAt: new Date() },
    });

    return NextResponse.json({ summary, scored_at: scoredAt ?? null, saved: true });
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
