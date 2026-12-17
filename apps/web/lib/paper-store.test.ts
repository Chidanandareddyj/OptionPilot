import assert from "node:assert/strict";
import { test } from "node:test";
import { createPaperDecisionStore } from "./paper-store-core.ts";

function fakeClient() {
  const rows = new Map<string, Record<string, unknown>>();
  let nextId = 0;
  const client = {
    paperDecision: {
      create: async ({ data, select }: { data: Record<string, unknown>; select: { id: boolean } }) => {
        const id = `paper-${++nextId}`;
        rows.set(id, { id, ...data });
        assert.deepEqual(select, { id: true });
        return { id };
      },
      updateMany: async ({ where, data }: { where: { id: string; settledAt: null }; data: Record<string, unknown> }) => {
        const row = rows.get(where.id);
        if (!row || row.settledAt !== where.settledAt) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  };
  return { client, rows };
}

const input = (decision: unknown) => ({
  userId: "u1", analysisId: "a1", company: "NIFTY", expiryDate: "2026-12-31", view: "bullish",
  selectedKey: "bull_call_spread", quantKey: "bull_call_spread", noTradeReason: null,
  scoredAt: new Date("2026-12-17T10:00:00Z"), frozenDecision: decision,
  analysisSnapshot: { spot: 100 }, chainSnapshot: { quotes: [] },
});

test("each scoring run creates an independent frozen row", async () => {
  const { client, rows } = fakeClient();
  const store = createPaperDecisionStore(client as never);
  assert.deepEqual(await store.create(input({ run: 1 })), { id: "paper-1" });
  assert.deepEqual(await store.create(input({ run: 2 })), { id: "paper-2" });
  assert.equal(rows.size, 2);
  assert.deepEqual(rows.get("paper-1")?.frozenDecision, { run: 1 });
  assert.deepEqual(rows.get("paper-2")?.frozenDecision, { run: 2 });
});

test("settlement is an idempotent one-way write, including a no-trade null price", async () => {
  const { client, rows } = fakeClient();
  const store = createPaperDecisionStore(client as never);
  await store.create(input({ best: null }));
  const result = { selected: null, quantOnly: null };
  assert.deepEqual(await store.settle("paper-1", { settlementPrice: null, outcome: result }), { count: 1 });
  assert.deepEqual(await store.settle("paper-1", { settlementPrice: 25000, outcome: { selected: "late retry" } }), { count: 0 });
  assert.equal(rows.get("paper-1")?.settlementPrice, null);
  assert.deepEqual(rows.get("paper-1")?.outcome, result);
});

test("no-trade rows can be written terminal at score time without market data", async () => {
  const { client, rows } = fakeClient();
  const store = createPaperDecisionStore(client as never);
  const scoredAt = new Date("2026-12-17T10:00:00Z");
  await store.create({
    ...input({ best: null }), selectedKey: null, quantKey: null, noTradeReason: "No viable strategy",
    settledAt: scoredAt, settlementPrice: null,
    outcome: { selected: null, quantOnly: null, settlement: { price: null, date: "2026-12-31", source: "no_trade_no_market_data" } },
  });
  assert.equal(rows.get("paper-1")?.settledAt, scoredAt);
  assert.equal(rows.get("paper-1")?.settlementPrice, null);
});
