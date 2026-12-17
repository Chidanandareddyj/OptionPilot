import { prisma } from "@/lib/db";
import { createPaperSettlementHandler, upstoxExpiryDailyClose } from "@/lib/paper-settlement";
import { settlePaperDecision } from "@/lib/paper-store";

export const dynamic = "force-dynamic";

export const GET = createPaperSettlementHandler({
  secret: process.env.CRON_SECRET,
  now: () => new Date(),
  candidates: async (throughDate) => {
    const where = { settledAt: null, expiryDate: { lte: throughDate } };
    const count = await prisma.paperDecision.count({ where });
    const pageSize = 50;
    // Rotate the bounded daily batch so a permanently unavailable exact-date candle
    // cannot keep later decisions behind it forever.
    const day = Math.floor(Date.parse(`${throughDate}T00:00:00Z`) / 86_400_000);
    const skip = count > pageSize ? (day * pageSize) % count : 0;
    return prisma.paperDecision.findMany({
      where,
      select: { id: true, company: true, expiryDate: true, frozenDecision: true, analysisSnapshot: true, settledAt: true },
      orderBy: [{ expiryDate: "asc" }, { scoredAt: "asc" }, { id: "asc" }],
      skip,
      take: pageSize,
    });
  },
  dailyClose: upstoxExpiryDailyClose,
  settle: async (id, settlementPrice, outcome, settledAt) =>
    (await settlePaperDecision(id, { settlementPrice, outcome, settledAt })).count > 0,
});
