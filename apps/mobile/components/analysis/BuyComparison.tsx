import { View } from "react-native";
import { BUY_COMPARISON_NOTE, buyComparison, buyComparisonLead, type StrategyMetrics } from "@optionpilot/shared";
import { Button, Card, Text } from "@/components/ui";

type BuyComparisonProps = {
  company: string;
  expiry: string | null;
  metricsOf: (key: string) => StrategyMetrics | null;
  selectedKey: string;
  onSelect: (key: string) => void;
};

/** Buying a call, a put or both, side by side, without strategy names. Each figure is a labelled row of three values. */
export function BuyComparison({ company, expiry, metricsOf, selectedKey, onSelect }: BuyComparisonProps) {
  const comparison = buyComparison(metricsOf, expiry);
  const title = (
    <Text size="lg" weight="semibold" accessibilityRole="header">
      Call, put or both?
    </Text>
  );
  if (!comparison) {
    return (
      <Card className="gap-1 p-4">
        {title}
        <Text size="sm" tone="muted">
          Analyze {company} again to compare what each could make or lose.
        </Text>
      </Card>
    );
  }
  const { options, rows } = comparison;
  return (
    <Card className="gap-3 p-4">
      <View className="gap-1">
        {title}
        <Text size="sm" tone="muted">
          {buyComparisonLead(company)}
        </Text>
      </View>
      <View className="flex-row gap-2">
        {options.map((o) => (
          <Text key={o.key} size="sm" weight="semibold" className="flex-1">
            {o.title}
          </Text>
        ))}
      </View>
      {rows.map((row) => (
        <View
          key={row.label}
          className="gap-1 border-t border-border pt-2"
          accessible
          accessibilityLabel={`${row.label}. ${row.cells.map((cell, i) => `${options[i].title}: ${cell.text}`).join(". ")}`}
        >
          <Text size="xs" tone="muted">
            {row.label}
            {row.hint ? ` (${row.hint})` : ""}
          </Text>
          <View className="flex-row gap-2">
            {row.cells.map((cell, i) => (
              <Text key={options[i].key} size="sm" mono tone={cell.tone} className="flex-1">
                {cell.text}
              </Text>
            ))}
          </View>
        </View>
      ))}
      <View className="flex-row gap-2">
        {options.map((o) => (
          <View key={o.key} className="flex-1">
            <Button
              size="sm"
              label="Chart"
              variant={o.key === selectedKey ? "primary" : "ghost"}
              accessibilityLabel={`Show chart for ${o.title.toLowerCase()}`}
              onPress={() => onSelect(o.key)}
            />
          </View>
        ))}
      </View>
      <Text size="xs" tone="muted">
        {BUY_COMPARISON_NOTE}
      </Text>
    </Card>
  );
}
