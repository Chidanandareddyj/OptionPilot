import { View } from "react-native";
import { chance, chargesNote, likelyOutcomes, signedInr, type StrategyMetrics } from "@optionpilot/shared";
import { Card, Text } from "@/components/ui";

/** Chance of profit and average expected P/L, then the P/L at the low, middle and high expiry prices. After charges. */
export function LikelyOutcomes({ metrics }: { metrics: StrategyMetrics }) {
  return (
    <Card className="gap-3 p-4">
      <View className="flex-row gap-3">
        <View className="flex-1" accessible>
          <Text size="xs" tone="muted">
            Chance of profit
          </Text>
          <Text size="2xl" mono weight="medium">
            {chance(metrics.pop)}
          </Text>
        </View>
        <View className="flex-1" accessible>
          <Text size="xs" tone="muted">
            Average expected
          </Text>
          <Text size="2xl" mono weight="medium" tone={metrics.ev_per_lot < 0 ? "loss" : "profit"}>
            {signedInr(metrics.ev_per_lot)}
          </Text>
        </View>
      </View>
      {likelyOutcomes(metrics).map((o) => (
        <View key={o.key} className="flex-row items-center gap-3 border-t border-border pt-3" accessible>
          <View className="flex-1">
            <Text size="sm">
              {o.label} · {o.price}
            </Text>
            <Text size="xs" tone="muted">
              {o.hint}
            </Text>
          </View>
          <Text mono weight="medium" tone={o.tone}>
            {o.pnl}
          </Text>
        </View>
      ))}
      <Text size="xs" tone="muted">
        {chargesNote(metrics)}
      </Text>
    </Card>
  );
}
