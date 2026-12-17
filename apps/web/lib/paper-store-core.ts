export type PaperSettlement = {
  settlementPrice: number | null;
  outcome: unknown;
  settledAt?: Date;
};

export type PaperDecisionInput = {
  userId: string;
  analysisId: string;
  pane?: string;
  company: string;
  expiryDate: string;
  view: string;
  selectedKey: string | null;
  quantKey: string | null;
  noTradeReason: string | null;
  scoredAt: Date;
  settledAt?: Date | null;
  settlementPrice?: number | null;
  outcome?: unknown;
  frozenDecision: unknown;
  analysisSnapshot: unknown;
  chainSnapshot: unknown;
};

export type PaperDecisionClient = {
  paperDecision: {
    create(args: { data: Record<string, unknown>; select: { id: true } }): Promise<{ id: string }>;
    updateMany(args: { where: { id: string; settledAt: null }; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
};

export function createPaperDecisionStore(client: PaperDecisionClient) {
  return {
    /** Store a distinct immutable snapshot for each scoring run, regardless of current Analysis state. */
    async create(input: PaperDecisionInput) {
      const { outcome, ...rest } = input;
      return client.paperDecision.create({
        data: {
          ...rest,
          pane: input.pane ?? null,
          settledAt: input.settledAt ?? null,
          settlementPrice: input.settlementPrice ?? null,
          ...(outcome === undefined ? {} : { outcome }),
        },
        select: { id: true },
      });
    },

    /** Settlement is a one-way transition; a retry cannot replace the first recorded result. */
    async settle(id: string, settlement: PaperSettlement) {
      if (settlement.settlementPrice !== null && !Number.isFinite(settlement.settlementPrice)) {
        throw new Error("Invalid settlement price");
      }
      return client.paperDecision.updateMany({
        where: { id, settledAt: null },
        data: {
          settledAt: settlement.settledAt ?? new Date(),
          settlementPrice: settlement.settlementPrice,
          outcome: settlement.outcome,
        },
      });
    },
  };
}
