import { prisma } from "@/lib/db";
import type { Pane } from "@optionpilot/shared";

/** Save one compare pane without rewriting the other pane from a stale read. */
export async function savePaneDecision(analysisId: string, userId: string, pane: Pane, decision: unknown) {
  const payload = JSON.stringify(decision);
  if (pane === "left") {
    await prisma.$executeRaw`
      UPDATE "Analysis"
      SET
        decision = CASE
          WHEN decision IS NOT NULL AND jsonb_typeof(decision) = 'object' AND decision->>'compare' = 'true' THEN
            jsonb_set(decision, '{left}', ${payload}::jsonb, true)
          WHEN decision IS NULL OR jsonb_typeof(decision) <> 'object' THEN
            jsonb_build_object('compare', true, 'left', ${payload}::jsonb, 'right', NULL)
          ELSE
            jsonb_build_object('compare', true, 'left', ${payload}::jsonb, 'right', decision)
        END,
        "updatedAt" = NOW()
      WHERE id = ${analysisId} AND "userId" = ${userId}
    `;
    return;
  }
  await prisma.$executeRaw`
    UPDATE "Analysis"
    SET
      decision = CASE
        WHEN decision IS NOT NULL AND jsonb_typeof(decision) = 'object' AND decision->>'compare' = 'true' THEN
          jsonb_set(decision, '{right}', ${payload}::jsonb, true)
        WHEN decision IS NULL OR jsonb_typeof(decision) <> 'object' THEN
          jsonb_build_object('compare', true, 'left', NULL, 'right', ${payload}::jsonb)
        ELSE
          jsonb_build_object('compare', true, 'left', decision, 'right', ${payload}::jsonb)
      END,
      "updatedAt" = NOW()
    WHERE id = ${analysisId} AND "userId" = ${userId}
  `;
}

/** Write only this pane's summary, and only if that pane is still the same score. */
export async function savePaneSummary(
  analysisId: string,
  userId: string,
  pane: Pane,
  scoredAt: string | undefined,
  summary: string,
) {
  const expected = scoredAt ?? null;
  const updated =
    pane === "left"
      ? await prisma.$executeRaw`
          UPDATE "Analysis"
          SET
            decision = jsonb_set(decision, '{left,summary}', to_jsonb(${summary}::text), true),
            "updatedAt" = NOW()
          WHERE id = ${analysisId}
            AND "userId" = ${userId}
            AND decision->>'compare' = 'true'
            AND jsonb_typeof(decision->'left') = 'object'
            AND decision->'left'->>'scored_at' IS NOT DISTINCT FROM ${expected}
        `
      : await prisma.$executeRaw`
          UPDATE "Analysis"
          SET
            decision = jsonb_set(decision, '{right,summary}', to_jsonb(${summary}::text), true),
            "updatedAt" = NOW()
          WHERE id = ${analysisId}
            AND "userId" = ${userId}
            AND decision->>'compare' = 'true'
            AND jsonb_typeof(decision->'right') = 'object'
            AND decision->'right'->>'scored_at' IS NOT DISTINCT FROM ${expected}
        `;
  return updated > 0;
}

/** Write the single decision's summary only if it is still the same score and not a compare pair. */
export async function saveSingleSummary(
  analysisId: string,
  userId: string,
  scoredAt: string | undefined,
  summary: string,
) {
  const expected = scoredAt ?? null;
  const updated = await prisma.$executeRaw`
    UPDATE "Analysis"
    SET
      decision = jsonb_set(decision, '{summary}', to_jsonb(${summary}::text), true),
      "updatedAt" = NOW()
    WHERE id = ${analysisId}
      AND "userId" = ${userId}
      AND decision IS NOT NULL
      AND jsonb_typeof(decision) = 'object'
      AND COALESCE(decision->>'compare', 'false') <> 'true'
      AND decision->>'scored_at' IS NOT DISTINCT FROM ${expected}
  `;
  return updated > 0;
}
