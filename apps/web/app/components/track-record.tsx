import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

// From apps/ml/REPLAY.md. Update these together.
const ODDS = [
  { said: "20% or less", trades: "49,097", stated: 12.9, actual: 13.7 },
  { said: "20 to 30%", trades: "32,054", stated: 25.0, actual: 26.5 },
  { said: "30 to 40%", trades: "83,292", stated: 34.6, actual: 34.0 },
  { said: "40 to 50%", trades: "1,20,600", stated: 44.3, actual: 43.5 },
  { said: "50 to 60%", trades: "1,12,230", stated: 55.4, actual: 56.7 },
  { said: "60 to 70%", trades: "25,289", stated: 64.9, actual: 66.8 },
  { said: "Over 70%", trades: "25,439", stated: 74.7, actual: 75.0 },
];

// Average result per ₹100 of maximum loss, picks for a ₹20,000 budget.
const PICKS = [
  { view: "Bullish", value: "-₹0.8", note: "Too close to zero to call" },
  { view: "Bearish", value: "+₹1.4", note: "Too close to zero to call" },
  { view: "Volatile", value: "₹0.0", note: "Too close to zero to call" },
  { view: "Neutral", value: "-₹4.6", note: "Lost money on average", loss: true },
];

const REPORT_URL = "https://github.com/Chidanandareddyj/OptionPilot/blob/main/apps/ml/REPLAY.md";

/** What the historical check found, including what it did not show. */
export function TrackRecord() {
  return (
    <>
      <div className="grid gap-4 2xl:grid-cols-[3fr_2fr]">
        <Card className="gap-4 p-4 sm:p-6">
          <div className="flex flex-col gap-1">
            <h3 className="text-lg font-semibold">Did the odds hold up?</h3>
            <p className="text-sm text-muted-foreground">
              Yes. When OptionPilot stated a chance of profit, about that share of trades made a profit after charges.
            </p>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="h-auto px-2 py-2 whitespace-normal">Chance we stated</TableHead>
                <TableHead className="h-auto px-2 py-2 text-right max-sm:hidden">Trades</TableHead>
                <TableHead className="h-auto px-2 py-2 text-right whitespace-normal">Average stated</TableHead>
                <TableHead className="h-auto px-2 py-2 text-right whitespace-normal">Made a profit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ODDS.map((row) => (
                <TableRow key={row.said}>
                  <TableHead scope="row" className="px-2 font-normal text-foreground">
                    {row.said}
                  </TableHead>
                  <TableCell className="num px-2 text-right text-muted-foreground max-sm:hidden">{row.trades}</TableCell>
                  <TableCell className="num px-2 text-right">{row.stated.toFixed(1)}%</TableCell>
                  <TableCell className="num px-2 text-right font-medium">{row.actual.toFixed(1)}%</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-sm text-muted-foreground">
            The likely price range is meant to hold 80% of expiry prices. It held 81.8% overall, and 74.0% in 2026, its weakest year.
          </p>
        </Card>

        <Card className="gap-4 p-4 sm:p-6">
          <div className="flex flex-col gap-1">
            <h3 className="text-lg font-semibold">Do our picks make money?</h3>
            <p className="text-sm text-muted-foreground">
              Not reliably. This is the average result for every ₹100 at risk, after charges. Use a pick to see what fits your view, not as a tip.
            </p>
          </div>
          <dl className="flex flex-col">
            {PICKS.map((p) => (
              <div key={p.view} className="flex items-baseline justify-between gap-4 border-t py-3 last:pb-0">
                <dt className="flex flex-col">
                  <span className="font-medium">{p.view} view</span>
                  <span className="text-sm text-muted-foreground">{p.note}</span>
                </dt>
                <dd className={cn("num shrink-0 text-lg font-medium", p.loss && "text-loss")}>{p.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
      <p className="max-w-[760px] text-sm text-muted-foreground">
        We ran the app&apos;s own code on 4,48,001 simulated trades in 10 NSE stocks and the NIFTY index, from January 2015 to November 2026, each held to
        expiry. These are not real customer trades. The test uses closing prices, assumes each option fills 1% away from its closing price, and past results do not
        predict future ones.{" "}
        <a href={REPORT_URL} target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-4">
          Read the full results and limits
        </a>
        .
      </p>
    </>
  );
}
