"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import StrategyDetail from "./strategy-detail";
import type { NormalizedStrategy, StrategyMetrics } from "@optionpilot/shared";

export function MobileStrategySheet({
  strategy,
  metrics,
  open,
  onOpenChange,
}: {
  strategy: NormalizedStrategy | null;
  metrics?: StrategyMetrics | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!strategy) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[92dvh] gap-0 rounded-t-2xl border-border p-0 focus:outline-none"
      >
        {/* Grab Handle */}
        <div className="flex h-12 shrink-0 items-center justify-center">
          <div className="h-1.5 w-12 rounded-full bg-muted-foreground/20" />
        </div>

        <SheetHeader className="sr-only">
          <SheetTitle className="sr-only">{strategy.name} Details</SheetTitle>
          <SheetDescription className="sr-only">
            Payoff chart, key risk metrics, and legs breakdown.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 overflow-y-auto p-4 pt-1 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <StrategyDetail strategy={strategy} metrics={metrics} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
