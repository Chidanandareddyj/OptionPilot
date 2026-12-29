import { ArrowLeftIcon, ChartLineUpIcon } from "@phosphor-icons/react/ssr";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PayoffChart } from "./components/payoff-chart";
import { PillNav } from "./components/pill-nav";
import { PUBLIC_GUTTER } from "./components/public-layout";
import { ThemeToggle } from "./components/theme-toggle";

// A flat line at zero: nothing gained, nothing lost.
const FLAT = Array.from({ length: 11 }, (_, i) => ({ price: i * 10, pnl: 0 }));

export default function NotFound() {
  return (
    <div className="min-h-screen bg-background">
      <PillNav>
        <ThemeToggle />
      </PillNav>
      <main className={cn("mx-auto flex min-h-screen max-w-4xl flex-col justify-center gap-6 pt-24 pb-16 sm:gap-8", PUBLIC_GUTTER)}>
        <div className="flex flex-col gap-3">
          <h1 className="hero-grad text-8xl font-semibold tracking-tighter">404</h1>
          <p className="text-2xl font-semibold tracking-tight">This page is out of the money.</p>
          <p className="max-w-md text-muted-foreground">The address does not match any page. It may have moved, or the link may be mistyped.</p>
        </div>
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <PayoffChart illustrative points={FLAT} maxProfit={null} maxLoss={null} height={160} />
        </div>
        <div className="flex flex-wrap gap-3">
          <Button asChild size="lg" className="font-semibold">
            <Link href="/">
              <ArrowLeftIcon aria-hidden />
              Back to home
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/dashboard">
              <ChartLineUpIcon aria-hidden />
              Open the terminal
            </Link>
          </Button>
        </div>
      </main>
    </div>
  );
}
