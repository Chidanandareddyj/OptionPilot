type Result = {
  key: string;
  net: number;
  gross: number;
  budgetBreached: boolean;
  brier: number;
  evError: number;
};

export type PaperRow = {
  selectedKey: string | null;
  quantKey: string | null;
  expiryDate: string;
  settledAt: Date | null;
  outcome: unknown;
};

function readResult(value: unknown, key: string | null): Result | null {
  if (!key || !value || typeof value !== "object") return null;
  const result = value as Result;
  return result.key === key && Number.isFinite(result.net) && Number.isFinite(result.gross)
    && Number.isFinite(result.brier) && Number.isFinite(result.evError)
    && typeof result.budgetBreached === "boolean" ? result : null;
}

// Compare the two policies only on the same completed opportunities. Cash has
// zero P&L but never counts as a trade or a win. Missing quotes stay pending.
export function paperResult(row: PaperRow) {
  if (!row.selectedKey && !row.quantKey) return { selected: null, quantOnly: null };
  if (!row.settledAt || !row.outcome || typeof row.outcome !== "object") return null;
  const outcome = row.outcome as Record<string, unknown>;
  const selected = readResult(outcome.selected, row.selectedKey);
  const quantOnly = readResult(outcome.quantOnly, row.quantKey);
  if ((row.selectedKey && !selected) || (row.quantKey && !quantOnly)) return null;
  return { selected, quantOnly };
}

function totals() {
  return { count: 0, wins: 0, gross: 0, net: 0, breaches: 0, brierSum: 0, errorSum: 0 };
}

function accumulate(total: ReturnType<typeof totals>, result: Result | null) {
  if (!result) return;
  total.count++;
  total.wins += Number(result.net > 0);
  total.gross += result.gross;
  total.net += result.net;
  total.breaches += Number(result.budgetBreached);
  total.brierSum += result.brier;
  total.errorSum += result.evError;
}

export function paperReport(rows: PaperRow[]) {
  const selected = totals();
  const quantOnly = totals();
  const months = new Map<string, { count: number; selected: number; quantOnly: number }>();
  let pending = 0;
  let skipped = 0;
  for (const row of rows) {
    if (!row.selectedKey) skipped++;
    const result = paperResult(row);
    if (!result) {
      pending++;
      continue;
    }
    if (!result.selected && !result.quantOnly) continue;
    accumulate(selected, result.selected);
    accumulate(quantOnly, result.quantOnly);
    const label = row.expiryDate.slice(0, 7);
    const month = months.get(label) ?? { count: 0, selected: 0, quantOnly: 0 };
    month.count++;
    month.selected += result.selected?.net ?? 0;
    month.quantOnly += result.quantOnly?.net ?? 0;
    months.set(label, month);
  }
  return { selected, quantOnly, pending, skipped, months: [...months].sort(([a], [b]) => b.localeCompare(a)) };
}
