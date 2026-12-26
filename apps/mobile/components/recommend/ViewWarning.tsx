import { View } from "react-native";
import { viewWarning, type Category } from "@optionpilot/shared";
import { WarningIcon } from "@/components/icons";
import { Text } from "@/components/ui";
import { useTheme } from "@/lib/theme/ThemeProvider";

/** What past prices say against a view. Nothing for views without a warning. */
export function ViewWarning({ view }: { view: Category }) {
  const { colors } = useTheme();
  const warning = viewWarning(view);
  return warning ? (
    <View accessibilityRole="alert" className="flex-row gap-3 rounded-2xl border border-border bg-card p-4">
      <WarningIcon size={24} weight="fill" color={colors.foreground} />
      <Text size="sm" className="flex-1">
        {warning}
      </Text>
    </View>
  ) : null;
}
