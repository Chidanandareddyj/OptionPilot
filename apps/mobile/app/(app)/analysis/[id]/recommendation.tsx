import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { initialCompareState, type AnalysisDetail } from "@optionpilot/shared";
import { useQueryClient } from "@tanstack/react-query";
import { BottomBar, useActionBarClearance } from "@/components/analysis/ActionBar";
import { FormAlert } from "@/components/forms/FormAlert";
import { ArrowsClockwiseIcon, ChartLineUpIcon, SlidersHorizontalIcon, SparkleIcon, WarningIcon } from "@/components/icons";
import { NavBar, useNavBarHeight } from "@/components/navigation/NavBar";
import { BestPickCard } from "@/components/recommend/BestPickCard";
import { ContextBadges } from "@/components/recommend/ContextBadges";
import { RankedList } from "@/components/recommend/RankedList";
import { SummaryText } from "@/components/recommend/SummaryText";
import { Button, Skeleton, Text } from "@/components/ui";
import { bestPick, contextBadges, decisionSubtitle, rankedRows } from "@/lib/analysis/recommend";
import { analysisHeader } from "@/lib/analysis/model";
import { useAnalysis, useApi } from "@/lib/api/hooks";
import { analysisKey } from "@/lib/api/keys";
import { useTheme } from "@/lib/theme/ThemeProvider";

/** How far the page scrolls before the nav bar turns solid and shows the symbol. */
const SOLID_AFTER = 32;

/** The answer to "Which strategy fits?": the pick, the numbers behind it and the ranking. Reads the saved recommendation. */
export default function RecommendationScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const navHeight = useNavBarHeight();
  const barClearance = useActionBarClearance();
  const detail = useAnalysis(id);
  const analysis = detail.data;

  const [solid, setSolid] = useState(false);

  const header = useMemo(() => (analysis ? analysisHeader(analysis.company, analysis.result) : null), [analysis]);
  const decision = useMemo(() => initialCompareState(analysis?.decision).single, [analysis]);
  const api = useApi();
  const queryClient = useQueryClient();
  const summaryText = decision?.summary;
  const scoredAt = decision?.scored_at;
  const hasDecision = decision != null;

  // Reload or a failed explanation can leave a saved ranking with no write-up. Ask for it when this screen shows that ranking.
  useEffect(() => {
    if (!hasDecision || summaryText?.trim()) return;
    const expected = scoredAt;
    let cancelled = false;
    void api
      .explain({ analysisId: id })
      .then((explained) => {
        if (cancelled || typeof explained.summary !== "string" || !explained.summary.trim()) return;
        if (expected && explained.scored_at && explained.scored_at !== expected) return;
        queryClient.setQueryData<AnalysisDetail>(analysisKey(id), (saved) => {
          if (!saved) return saved;
          const current = initialCompareState(saved.decision).single;
          if (!current || current.summary?.trim()) return saved;
          if (expected && current.scored_at && current.scored_at !== expected) return saved;
          return { ...saved, decision: { ...current, summary: explained.summary } };
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, summaryText, scoredAt, hasDecision, id, queryClient]);
  const label = header?.symbol ?? "Analysis";

  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const openSheet = () => router.push({ pathname: "/analysis/[id]/recommend", params: { id, from: "result" } });
  const showPayoff = (strategy: string) =>
    router.dismissTo({ pathname: "/analysis/[id]", params: { id, strategy, at: String(Date.now()) } });

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const nextSolid = event.nativeEvent.contentOffset.y > SOLID_AFTER;
    setSolid((current) => (current === nextSolid ? current : nextSolid));
  };

  if (!analysis || !header) {
    return (
      <View className="flex-1 bg-background px-4" style={{ paddingTop: navHeight }}>
        <NavBar backLabel={label} onBack={goBack} />
        {detail.isError ? (
          <View className="gap-4">
            <FormAlert title="Could not open this analysis" message="Check your connection and try again." />
            <Button label="Try again" onPress={() => void detail.refetch()} />
          </View>
        ) : (
          <View className="gap-3">
            <Skeleton width="75%" height={36} />
            <Skeleton height={112} radius={16} />
          </View>
        )}
      </View>
    );
  }

  const pick = decision ? bestPick(decision) : null;
  const summary = decision?.summary?.trim();

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        contentContainerClassName="gap-4 px-4"
        contentContainerStyle={{ paddingTop: navHeight, paddingBottom: barClearance }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
      >
        <View className="gap-2">
          <Text size="4xl" weight="semibold" tight accessibilityRole="header">
            Which strategy fits?
          </Text>
          {decision ? (
            <Text size="sm" tone="muted">
              {decisionSubtitle(decision)}
            </Text>
          ) : null}
        </View>

        {decision ? (
          <>
            {pick ? (
              <>
                <ContextBadges badges={contextBadges(decision)} />
                <BestPickCard pick={pick} onShowPayoff={() => showPayoff(pick.key)} />
                {summary ? <SummaryText text={summary} /> : null}
              </>
            ) : (
              <View accessibilityRole="alert" className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-4">
                <WarningIcon size={24} weight="fill" color={colors.foreground} />
                <Text size="sm" className="flex-1">
                  {decision.no_trade_reason || "No strategy is viable for this view and loss budget."} Expand the rows below to see why.
                </Text>
              </View>
            )}
            <RankedList rows={rankedRows(decision)} onShowPayoff={showPayoff} />
          </>
        ) : (
          <View className="items-center gap-2 px-6 pt-8">
            <Text size="lg" weight="semibold">
              Nothing scored yet
            </Text>
            <Text size="sm" tone="muted" className="text-center">
              Pick a view and a loss budget, and OptionPilot ranks the strategies for you.
            </Text>
          </View>
        )}
      </ScrollView>

      <NavBar backLabel={label} onBack={goBack} title={header.symbol} solid={solid} />
      <BottomBar>
        {decision && !pick ? (
          <View className="flex-1">
            <Button label="Change loss budget" variant="primary" icon={SlidersHorizontalIcon} onPress={openSheet} />
          </View>
        ) : decision && pick ? (
          <>
            <View className="flex-1">
              <Button label="Rescore" variant="ghost" icon={ArrowsClockwiseIcon} onPress={openSheet} />
            </View>
            <View className="flex-1">
              <Button label="Open payoff" variant="primary" icon={ChartLineUpIcon} onPress={() => showPayoff(pick.key)} />
            </View>
          </>
        ) : (
          <View className="flex-1">
            <Button label="Recommend" variant="primary" icon={SparkleIcon} onPress={openSheet} />
          </View>
        )}
      </BottomBar>
    </View>
  );
}
