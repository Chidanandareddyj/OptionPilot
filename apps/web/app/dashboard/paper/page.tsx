import Link from "next/link";
import { redirect } from "next/navigation";
import { STRATEGY_DEFINITIONS } from "@optionpilot/shared";
import { AppShell } from "@/app/components/app-shell";
import { auth } from "@/lib/auth/server";
import { prisma } from "@/lib/db";
import { paperReport, paperResult } from "@/lib/paper-report";

export const dynamic = "force-dynamic";

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const date = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});
const strategy = (key: string | null) => key ? STRATEGY_DEFINITIONS[key]?.name ?? key : "No trade";
const panel = "rounded-xl bg-card p-5 ring-1 ring-border";

function Money({ value }: { value: number }) {
  return <span className={value < 0 ? "num text-loss" : value > 0 ? "num text-profit" : "num"}>{currency.format(value)}</span>;
}

export default async function PaperPage({ searchParams }: {
  searchParams: Promise<{ month?: string; page?: string }>;
}) {
  const session = await auth.getSession().catch(() => null);
  const user = session?.data?.user;
  if (!user) redirect("/");
  const query = await searchParams;
  const month = typeof query.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month) ? query.month : "";
  const page = typeof query.page === "string" && /^[1-9]\d{0,4}$/.test(query.page) ? Number(query.page) : 1;
  const pageSize = 500;
  const href = (number: number) => `/dashboard/paper?month=${month}&page=${number}`;
  const batch = await prisma.paperDecision.findMany({
    where: { userId: user.id, ...(month && { expiryDate: { startsWith: month } }) },
    orderBy: [{ scoredAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize + 1,
    select: {
      id: true, company: true, expiryDate: true, scoredAt: true, view: true, selectedKey: true,
      quantKey: true, noTradeReason: true, settledAt: true, settlementPrice: true, outcome: true,
    },
  });
  const rows = batch.slice(0, pageSize);
  const { selected, quantOnly, months, pending, skipped } = paperReport(rows);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const { name, email, image } = user;
  return (
    <AppShell active="paper" user={{ name, email, image }}>
      <div className="mx-auto flex max-w-6xl flex-col gap-5">
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Paper trading</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Each recommendation simulates one lot held to expiry. Repeated requests count separately.
            Results use the underlying’s expiry-day close as a settlement proxy and subtract estimated costs.
            No orders are placed.
          </p>
        </header>
        <form className="flex flex-wrap items-center gap-3 text-sm">
          <label htmlFor="expiry-month">Expiry month</label>
          <input id="expiry-month" name="month" type="month" defaultValue={month} className="rounded-md border bg-card px-3 py-2" />
          <button type="submit" className="rounded-md bg-primary px-4 py-2 text-primary-foreground">Apply</button>
          {(month || page > 1) && <Link href="/dashboard/paper" className="underline">Reset</Link>}
          {page > 1 && <Link className="underline" href={href(page - 1)}>Newer</Link>}
          {batch.length > pageSize && <Link className="underline" href={href(page + 1)}>Older</Link>}
        </form>
        {!rows.length ? (
          <section className={panel}>
            <h2 className="font-semibold">{month || page > 1 ? "No decisions in this selection" : "No decisions recorded yet"}</h2>
            <p className="my-3 text-sm text-muted-foreground">Run a recommendation to start tracking. Earlier analyses are excluded.</p>
            <Link className="text-sm font-medium text-primary underline" href="/dashboard">Open strategy terminal</Link>
          </section>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                ["Decisions", rows.length], ["No trade", skipped], ["Awaiting outcome", pending],
                ["Settled picks", selected.count],
              ].map(([label, value]) => (
                <div key={label} className={panel}>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="num mt-1 text-2xl font-semibold">{value}</p>
                </div>
              ))}
            </div>
            <section className={panel}>
              <h2 className="font-semibold">Performance at expiry</h2>
              <p className="my-2 text-sm text-muted-foreground">
                Totals cover the {rows.length} decisions on page {page}. The quantitative baseline uses the same quotes and risk limits without AI.
                Skips earn zero and do not count toward win rate. Pending outcomes are excluded from both totals.
              </p>
              {months.length ? (
                <div className="overflow-x-auto">
                  <table className="num w-full whitespace-nowrap text-right text-sm [&_td]:py-3 [&_th]:py-3 [&_th]:font-medium [&_tr]:border-b [&_tr]:border-border">
                    <thead><tr><th className="text-left">Measure</th><th className="pl-5">Engine</th><th className="pl-5">Quant only</th></tr></thead>
                    <tbody>
                      {(["Net P&L", "Gross P&L", "Estimated costs", "Trades", "Net win rate", "Budget breaches", "Brier score", "Mean EV error"] as const).map((label, i) => (
                        <tr key={label}>
                          <th className="text-left">{label}</th>
                          {[selected, quantOnly].map((t, j) => (
                            <td key={j} className="pl-5">{[
                              <Money key="net" value={t.net} />, currency.format(t.gross), currency.format(t.gross - t.net),
                              t.count, t.count ? `${(100 * t.wins / t.count).toFixed(1)}%` : "—",
                              t.breaches, t.count ? (t.brierSum / t.count).toFixed(3) : "—",
                              t.count ? currency.format(t.errorSum / t.count) : "—",
                            ][i]}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-3 text-xs text-muted-foreground">A lower Brier score means more accurate profit probabilities. Mean EV error measures how far net results exceeded or fell short of the forecast per trade.</p>
                </div>
              ) : <p className="mt-4 text-sm">Performance will appear after the first paper trade settles.</p>}
            </section>
            {!!months.length && (
              <section className={panel}>
                <h2 className="mb-3 font-semibold">Net P&amp;L by expiry month</h2>
                <div className="grid grid-cols-3 gap-2 text-right text-xs text-muted-foreground">
                  <span className="text-left">Month</span><span>Engine</span><span>Quant only</span>
                </div>
                {months.map(([month, totals]) => (
                  <div key={month} className="mt-2 grid grid-cols-3 gap-2 border-t pt-3 text-right text-xs sm:text-sm">
                    <span className="text-left">{month}</span><Money value={totals.selected} /><Money value={totals.quantOnly} />
                  </div>
                ))}
              </section>
            )}
            <section className={panel}>
              <h2 className="font-semibold">Decision history</h2>
              <p className="mt-1 text-xs text-muted-foreground">Times in IST. Expand a decision for the baseline and settlement details.</p>
              {rows.map((row) => {
                const result = paperResult(row);
                return (
                  <details key={row.id} className="border-b py-4 last:border-none">
                    <summary className="cursor-pointer text-sm">
                      <span className="font-medium">{row.company} · {strategy(row.selectedKey)}</span>
                      <span className="float-right ml-2">{result?.selected ? <Money value={result.selected.net} />
                        : !row.selectedKey ? "Skipped" : row.expiryDate < today ? "Awaiting price" : "Open"}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">{date.format(row.scoredAt)} · {row.view} · Expires {row.expiryDate}</span>
                    </summary>
                    <div className="mt-3 space-y-1 text-sm text-muted-foreground">
                      {row.noTradeReason && <p>{row.noTradeReason}</p>}
                      <p>Quant only · {strategy(row.quantKey)} {result?.quantOnly && <Money value={result.quantOnly.net} />}</p>
                      {row.settlementPrice != null && <p>Expiry close · {currency.format(row.settlementPrice)}</p>}
                      {result?.selected && <p>Gross {currency.format(result.selected.gross)} · Costs {currency.format(result.selected.gross - result.selected.net)}
                        {" · "}Forecast {currency.format(result.selected.net - result.selected.evError)}
                        {result.selected.budgetBreached && <strong className="text-loss"> · Budget exceeded</strong>}</p>}
                    </div>
                  </details>
                );
              })}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
