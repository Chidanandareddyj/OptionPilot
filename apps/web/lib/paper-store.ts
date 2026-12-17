import { prisma } from "@/lib/db";
import { createPaperDecisionStore } from "@/lib/paper-store-core";
import type { Prisma } from "@/generated/prisma/client";
import type { PaperDecisionClient, PaperDecisionInput, PaperSettlement } from "@/lib/paper-store-core";

const prismaPaperClient: PaperDecisionClient = {
  paperDecision: {
    create: ({ data, select }) => prisma.paperDecision.create({
      data: data as unknown as Prisma.PaperDecisionUncheckedCreateInput,
      select,
    }),
    updateMany: ({ where, data }) => prisma.paperDecision.updateMany({
      where,
      data: { ...data, outcome: data.outcome as Prisma.InputJsonValue },
    }),
  },
};

const paperStore = createPaperDecisionStore(prismaPaperClient);

export const createPaperDecision = (input: PaperDecisionInput) => paperStore.create(input);
export const settlePaperDecision = (id: string, settlement: PaperSettlement) => paperStore.settle(id, settlement);
