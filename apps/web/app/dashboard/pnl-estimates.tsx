import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  BUY_COMPARISON_NOTE,
  buyComparison,
  buyComparisonLead,
  chance,
  chargesNote,
  likelyOutcomes,
  signedInr,
  type StrategyMetrics,
} from "@optionpilot/shared";
import { cn } from "@/lib/utils";

const TONE = { profit: "text-profit", loss: "text-loss" };

/** P/L at the low, middle and high expiry prices, with the chance of profit and charges behind them. */
export function LikelyOutcomes({ metrics }: { metrics: StrategyMetrics }) {
  return (
    <section aria-label="Likely outcomes" className="flex flex-col gap-4 rounded-xl bg-background p-4 ring-1 ring-border">
      <dl className="grid grid-cols-2 gap-4 @xl:grid-cols-5">
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-muted-foreground">Chance of profit</dt>
          <dd className="num text-xl font-medium">{chance(metrics.pop)}</dd>
          <dd className="text-xs text-muted-foreground">after charges</dd>
        </div>
        {likelyOutcomes(metrics).map((o) => (
          <div key={o.key} className="flex flex-col gap-1">
            <dt className="text-sm text-muted-foreground">
              {o.label} · <span className="num">{o.price}</span>
            </dt>
            <dd className={cn("num text-xl font-medium", o.tone && TONE[o.tone])}>{o.pnl}</dd>
            <dd className="text-xs text-muted-foreground">{o.hint}</dd>
          </div>
        ))}
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-muted-foreground">Average expected</dt>
          <dd className={cn("num text-xl font-medium", metrics.ev_per_lot < 0 ? "text-loss" : "text-profit")}>{signedInr(metrics.ev_per_lot)}</dd>
          <dd className="text-xs text-muted-foreground">over all outcomes</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">{chargesNote(metrics)}</p>
    </section>
  );
}

/** Buying a call, a put or both, side by side, without strategy names. */
export function BuyComparison({
  company,
  expiry,
  metricsOf,
  selectedKey,
  onSelect,
}: {
  company: string;
  expiry?: string;
  metricsOf: (key: string) => StrategyMetrics | null;
  selectedKey?: string | null;
  onSelect: (key: string) => void;
}) {
  const comparison = buyComparison(metricsOf, expiry);
  if (!comparison) {
    return (
      <Card size="sm" className="gap-1 p-4">
        <h2 className="text-base font-semibold">Call, put or both?</h2>
        <p className="text-sm text-muted-foreground">Analyze {company} again to compare what each could make or lose.</p>
      </Card>
    );
  }
  const { options, rows } = comparison;

  return (
    <Card size="sm" className="gap-4 p-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">Call, put or both?</h2>
        <p className="text-sm text-muted-foreground">{buyComparisonLead(company)}</p>
      </div>
      <Table className="table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-[28%] px-1 md:px-3">
              <span className="sr-only">Figure</span>
            </TableHead>
            {options.map((o) => (
              <TableHead key={o.key} className="h-auto px-1 py-2 text-right align-top whitespace-normal md:px-3">
                <span className="block text-sm font-semibold text-foreground">{o.title}</span>
                <span className="block text-xs font-normal text-muted-foreground max-sm:hidden">{o.when}</span>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.label}>
              <TableHead scope="row" className="h-auto px-1 py-2 whitespace-normal md:px-3">
                <span className="block text-xs text-foreground md:text-sm">{row.label}</span>
                {row.hint && <span className="block text-xs font-normal text-muted-foreground">{row.hint}</span>}
              </TableHead>
              {row.cells.map(({ text, tone }, i) => (
                <TableCell
                  key={options[i].key}
                  className={cn("num px-1 py-2 text-right text-xs whitespace-normal md:px-3 md:text-sm", tone && TONE[tone])}
                >
                  {text}
                </TableCell>
              ))}
            </TableRow>
          ))}
          <TableRow className="hover:bg-transparent">
            <TableCell className="px-1 md:px-3" />
            {options.map((o) => (
              <TableCell key={o.key} className="px-1 py-2 text-right md:px-3">
                <Button
                  variant={selectedKey === o.key ? "default" : "outline"}
                  size="sm"
                  aria-label={`Show chart for ${o.title.toLowerCase()}`}
                  onClick={() => onSelect(o.key)}
                >
                  Chart
                </Button>
              </TableCell>
            ))}
          </TableRow>
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">{BUY_COMPARISON_NOTE}</p>
    </Card>
  );
}
