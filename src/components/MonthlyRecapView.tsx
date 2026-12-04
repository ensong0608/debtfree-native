import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet } from 'react-native';
import { Card, SwipeProtectedHorizontalArea, ui } from './FinancialScreen';
import { AccountMark } from './AccountMark';
import { AppIcon } from './AppIcon';
import { Pressable, ScrollView, Text, View, useNativeAppearance } from './NativeAppearance';
import { useProgressUiPreferences, useSetTabUiPreferences } from './TabShellContext';
import { formatCurrency } from '../onboarding-domain';
import { getNextMonthString, getPreviousMonthString } from '../finance/calendar';
import {
  resolveDefaultRecapMonth,
  resolveFirstTrackedMonth,
  summarizeMonthlyDebtRecap,
  summarizeMonthlyDebtRecapTrend,
} from '../finance/recap';
import type { DebtItem, PayoffStrategy } from '../onboarding-domain';
import type { LedgerTransaction } from '../finance/ledger';

type MonthlyRecapViewProps = {
  debts: readonly DebtItem[];
  transactions: readonly LedgerTransaction[];
  strategy: PayoffStrategy;
  currencyCode: string;
  currencySymbol: string;
  currentMonth: string;
  onOpenAccountTransactions?: (accountId: string, month: string) => void;
};

function formatMonth(month: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00.000Z`));
}

const TREND_BAR_GAP = 6;
const TREND_MIN_FIT_BAR_WIDTH = 48;
const TREND_SCROLL_BAR_WIDTH = 52;
const SUMMARY_STACK_WIDTH_THRESHOLD = 260;

export function resolveRecapTrendChartLayout(monthCount: number, availableWidth: number, selectedIndex: number) {
  const requiredFitWidth = monthCount * TREND_MIN_FIT_BAR_WIDTH + Math.max(0, monthCount - 1) * TREND_BAR_GAP;
  const shouldScroll = monthCount > 6 || (availableWidth > 0 && requiredFitWidth > availableWidth);
  const contentWidth = monthCount * TREND_SCROLL_BAR_WIDTH + Math.max(0, monthCount - 1) * TREND_BAR_GAP;
  const maxScrollX = Math.max(0, contentWidth - availableWidth);
  const scrollOffsetX = (!shouldScroll || availableWidth <= 0 || selectedIndex < 0)
    ? 0
    : Math.max(0, Math.min(maxScrollX, Math.round(selectedIndex * (TREND_SCROLL_BAR_WIDTH + TREND_BAR_GAP) + TREND_SCROLL_BAR_WIDTH / 2 - availableWidth / 2)));
  return { shouldScroll, scrollOffsetX, barWidth: TREND_SCROLL_BAR_WIDTH, barGap: TREND_BAR_GAP };
}

export function MonthlyRecapView({
  debts,
  transactions,
  strategy,
  currencyCode,
  currencySymbol,
  currentMonth,
  onOpenAccountTransactions,
}: MonthlyRecapViewProps) {
  const { isLight, palette } = useNativeAppearance();
  const progressUi = useProgressUiPreferences();
  const setTabUiPreferences = useSetTabUiPreferences();
  const [localSelectedMonth, setLocalSelectedMonth] = useState<string | null>(null);
  const selectedMonth = progressUi ? progressUi.snapshotSelectedMonth : localSelectedMonth;
  const setSelectedMonth = (nextMonth: string) => {
    setLocalSelectedMonth(nextMonth);
    setTabUiPreferences?.(current => (current.snapshotSelectedMonth === nextMonth ? current : { ...current, snapshotSelectedMonth: nextMonth }));
  };
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [summaryWidth, setSummaryWidth] = useState(0);
  const [chartWidth, setChartWidth] = useState(0);
  const firstTrackedMonth = resolveFirstTrackedMonth(transactions, debts, currentMonth);
  const defaultMonth = resolveDefaultRecapMonth(transactions, debts, currentMonth);
  const month = selectedMonth && selectedMonth >= firstTrackedMonth && selectedMonth <= currentMonth
    ? selectedMonth
    : defaultMonth;
  const recap = useMemo(() => summarizeMonthlyDebtRecap({
    month, transactions, debts, strategy, currencyCode,
  }), [month, transactions, debts, strategy, currencyCode]);
  const trend = useMemo(() => summarizeMonthlyDebtRecapTrend({
    currentMonth, transactions, debts, strategy, currencyCode,
  }), [currentMonth, transactions, debts, strategy, currencyCode]);
  const selectedIndex = trend.findIndex(point => point.month === month);
  const chartLayout = useMemo(
    () => resolveRecapTrendChartLayout(trend.length, chartWidth, selectedIndex),
    [trend.length, chartWidth, selectedIndex],
  );
  const chartRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const hasScrolledChartRef = useRef(false);
  useEffect(() => {
    if (!chartLayout.shouldScroll || chartWidth <= 0) {
      hasScrolledChartRef.current = false;
      return;
    }
    const animated = hasScrolledChartRef.current;
    hasScrolledChartRef.current = true;
    const frame = requestAnimationFrame(() => {
      chartRef.current?.scrollTo({ x: chartLayout.scrollOffsetX, animated });
    });
    return () => cancelAnimationFrame(frame);
  }, [chartLayout.shouldScroll, chartLayout.scrollOffsetX, chartWidth, month, trend.length]);
  const maxExtraPaid = Math.max(0, ...trend.map(point => point.extraPaid));
  const selectedPoint = trend.find(point => point.month === month);
  const prevMonth = getPreviousMonthString(month);
  const nextMonth = getNextMonthString(month);
  const hasPrevMonth = month > firstTrackedMonth;
  const hasNextMonth = month < currentMonth;
  const stackSummaryPairs = summaryWidth > 0 && summaryWidth < SUMMARY_STACK_WIDTH_THRESHOLD;

  const positive = (amount: number) => formatCurrency(amount, currencySymbol);
  const money = (amount: number) => formatCurrency(Math.abs(amount), currencySymbol);
  const negInk = isLight ? '#B91C1C' : '#FCA5A5';
  const healthColor = recap.accountHealth.tone === 'positive'
    ? palette.posInk
    : recap.accountHealth.tone === 'caution'
      ? negInk
      : palette.muted;
  const heroChangeLabel = recap.debtBalanceDown > 0 ? 'Paid down' : recap.debtBalanceDown < 0 ? 'Balance up' : 'No change';
  const handleOpenAccount = (accountId: string) => {
    setTabUiPreferences?.(current => ({
      ...current,
      snapshotSelectedMonth: month,
      transactionsSection: 'History',
      transactionsDateFilter: { scope: 'month', value: month },
      transactionsTypeFilters: [],
      transactionsAccountGroups: [],
      transactionsAccountIds: [`debt:${accountId}`],
      transactionsSearchQuery: '',
      transactionsSearchOpen: false,
    }));
    onOpenAccountTransactions?.(accountId, month);
  };

  return (
    <View style={{ gap: 12, paddingBottom: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingHorizontal: 4, borderRadius: 16, borderWidth: 1, borderColor: palette.cardBorder, backgroundColor: palette.surface }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Previous month, ${formatMonth(prevMonth, { month: 'long', year: 'numeric' })}`}
          accessibilityState={{ disabled: !hasPrevMonth }}
          disabled={!hasPrevMonth}
          onPress={() => setSelectedMonth(prevMonth)}
          style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: hasPrevMonth ? 1 : 0.28 }}
        >
          <AppIcon name="chevronLeft" size={16} color={palette.text} />
        </Pressable>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minWidth: 0 }}>
          {hasPrevMonth ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={formatMonth(prevMonth, { month: 'long', year: 'numeric' })}
              onPress={() => setSelectedMonth(prevMonth)}
              style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 13, fontWeight: '600' }}>
                {formatMonth(prevMonth, { month: 'short' })}
              </Text>
            </Pressable>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          <View
            accessible
            accessibilityRole="header"
            accessibilityLabel={formatMonth(month, { month: 'long', year: 'numeric' })}
            style={{ flex: 1, minHeight: 34, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: palette.selection }}
          >
            <Text numberOfLines={1} style={{ color: palette.text, fontSize: 13.5, fontWeight: '800' }}>
              {formatMonth(month, { month: 'short' })}
            </Text>
          </View>
          {hasNextMonth ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={formatMonth(nextMonth, { month: 'long', year: 'numeric' })}
              onPress={() => setSelectedMonth(nextMonth)}
              style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 13, fontWeight: '600' }}>
                {formatMonth(nextMonth, { month: 'short' })}
              </Text>
            </Pressable>
          ) : (
            <View style={{ flex: 1 }} />
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Next month, ${formatMonth(nextMonth, { month: 'long', year: 'numeric' })}`}
          accessibilityState={{ disabled: !hasNextMonth }}
          disabled={!hasNextMonth}
          onPress={() => setSelectedMonth(nextMonth)}
          style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: hasNextMonth ? 1 : 0.28 }}
        >
          <AppIcon name="chevronRight" size={16} color={palette.text} />
        </Pressable>
      </View>

      <Card style={{ padding: 16, gap: 14, borderColor: palette.cardBorder }}>
        <View onLayout={event => {
          const width = Math.round(event.nativeEvent.layout.width);
          if (width > 0 && width !== summaryWidth) setSummaryWidth(width);
        }} style={{ gap: 12 }}>
        <View style={{ flexDirection: stackSummaryPairs ? 'column' : 'row', alignItems: 'stretch', gap: 12 }}>
          <View style={{ flex: stackSummaryPairs ? undefined : 1, minWidth: 0, justifyContent: 'space-between', gap: 4 }}>
            <Text style={[ui.small, { color: palette.muted }]}>{heroChangeLabel}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: recap.debtBalanceDown < 0 ? negInk : recap.debtBalanceDown > 0 ? palette.posInk : palette.text, fontSize: 27, fontWeight: '800', letterSpacing: -0.6 }}>
              {recap.debtBalanceDown > 0 ? `↓ ${money(recap.debtBalanceDown)}` : recap.debtBalanceDown < 0 ? `↑ ${money(recap.debtBalanceDown)}` : positive(0)}
            </Text>
          </View>
          <View style={{ flex: stackSummaryPairs ? undefined : 1, minWidth: 0, justifyContent: 'space-between', gap: 4 }}>
            <Text style={[ui.small, { color: palette.muted }]}>Extra paid</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: palette.posInk, fontSize: 27, fontWeight: '800', letterSpacing: -0.6 }}>{recap.extraPaid > 0 ? `+${positive(recap.extraPaid)}` : positive(0)}</Text>
          </View>
        </View>

        <Text style={{ color: healthColor, fontSize: 13, fontWeight: '700', lineHeight: 18 }}>
          {recap.accountHealth.headline}
        </Text>

        {recap.extraPaidSharePercent !== null && recap.takeHomeIncome !== null ? (
          <Text style={{ color: palette.muted, fontSize: 12, fontWeight: '600' }}>
            {`${recap.extraPaidSharePercent}% of ${positive(recap.takeHomeIncome)} recorded take-home`}
          </Text>
        ) : null}

        <View style={{ flexDirection: stackSummaryPairs ? 'column' : 'row', alignItems: 'stretch', gap: 8 }}>
          <ActualMetric label="Total payments" value={positive(recap.totalDebtPaid)} stacked={stackSummaryPairs} />
          {recap.cardCount > 0 ? (
            <ActualMetric label="Card minimums covered" value={positive(recap.minimumsCovered)} stacked={stackSummaryPairs} />
          ) : (
            <ActualMetric label="New charges" value={positive(recap.newCharges)} stacked={stackSummaryPairs} />
          )}
        </View>
        <View style={{ flexDirection: stackSummaryPairs ? 'column' : 'row', alignItems: 'stretch', gap: 8 }}>
          {recap.cardCount > 0 ? <ActualMetric label="New charges" value={positive(recap.newCharges)} stacked={stackSummaryPairs} /> : null}
          <ActualMetric label="Interest & fees" value={positive(recap.interestAndFees)} stacked={stackSummaryPairs} />
          {recap.cardCount === 0 && recap.balanceAdjustments > 0 ? (
            <ActualMetric label="Adjustments" value={`+${positive(recap.balanceAdjustments)}`} stacked={stackSummaryPairs} />
          ) : null}
        </View>
        {recap.cardCount > 0 && recap.balanceAdjustments > 0 ? (
          <View style={{ flexDirection: stackSummaryPairs ? 'column' : 'row', alignItems: 'stretch', gap: 8 }}>
            <ActualMetric label="Adjustments" value={`+${positive(recap.balanceAdjustments)}`} stacked={stackSummaryPairs} />
          </View>
        ) : null}
        </View>
      </Card>

      <Card style={{ padding: 16, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
          <Text style={[ui.small, { color: palette.text, fontWeight: '700' }]}>Extra paid</Text>
          <Text style={{ color: palette.text, fontSize: 12, fontWeight: '700' }}>
            {`${selectedPoint?.shortLabel ?? formatMonth(month, { month: 'short' })} · ${positive(selectedPoint?.extraPaid ?? 0)}`}
          </Text>
        </View>
        <View onLayout={event => {
          const width = Math.round(event.nativeEvent.layout.width);
          if (width > 0 && width !== chartWidth) setChartWidth(width);
        }}>
          {chartLayout.shouldScroll ? (
            <SwipeProtectedHorizontalArea>
              <ScrollView
                ref={chartRef}
                horizontal
                nestedScrollEnabled
                directionalLockEnabled
                showsHorizontalScrollIndicator={false}
                onContentSizeChange={() => {
                  if (chartWidth > 0) chartRef.current?.scrollTo({ x: chartLayout.scrollOffsetX, animated: false });
                }}
                contentContainerStyle={{ gap: TREND_BAR_GAP, alignItems: 'stretch' }}
              >
                {trend.map(point => <TrendBar key={point.month} point={point} selected={point.month === month} maxExtraPaid={maxExtraPaid} isLight={isLight} palette={palette} positive={positive} onPress={() => setSelectedMonth(point.month)} />)}
              </ScrollView>
            </SwipeProtectedHorizontalArea>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: TREND_BAR_GAP }}>
              {trend.map(point => <TrendBar key={point.month} point={point} selected={point.month === month} maxExtraPaid={maxExtraPaid} isLight={isLight} palette={palette} positive={positive} onPress={() => setSelectedMonth(point.month)} flex />)}
            </View>
          )}
        </View>
      </Card>

      {recap.accountBreakdowns.length > 0 ? (
        <Card style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: breakdownOpen }} onPress={() => setBreakdownOpen(open => !open)} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ color: palette.text, fontSize: 13, fontWeight: '700' }}>Account breakdown</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: palette.muted, fontSize: 11, fontWeight: '700' }}>{recap.accountBreakdowns.length}</Text>
              <AppIcon name={breakdownOpen ? 'chevronDown' : 'chevronRight'} size={16} color={palette.muted} />
            </View>
          </Pressable>
          {breakdownOpen ? (
            <View>
              <View style={{ minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: palette.border, paddingBottom: 5 }}>
                <Text style={{ flex: 1, minWidth: 0, color: palette.muted, fontSize: 10, fontWeight: '700' }}>Account</Text>
                <Text style={{ color: palette.muted, fontSize: 10, fontWeight: '700', textAlign: 'right' }}>Balance change</Text>
              </View>
              {recap.accountBreakdowns.map((account, index) => {
                const subline = account.paid <= 0
                  ? 'No payment'
                  : account.category === 'Credit card' && account.extraPaid > 0
                    ? `Paid ${positive(account.paid)} · ${positive(account.extraPaid)} extra`
                    : `Paid ${positive(account.paid)}`;
                return (
                  <Pressable
                    key={account.accountId}
                    accessibilityRole="button"
                    accessibilityLabel={`View ${account.name} transactions for ${formatMonth(month, { month: 'long', year: 'numeric' })}`}
                    onPress={() => handleOpenAccount(account.accountId)}
                    style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderColor: palette.border, paddingVertical: 8 }}
                  >
                    <AccountMark name={account.name} category={account.category} size={34} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={2} style={{ color: palette.text, fontSize: 13, fontWeight: '700' }}>{account.name}</Text>
                      <Text style={{ color: palette.muted, fontSize: 11 }}>{subline}</Text>
                    </View>
                    <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={{ color: account.netReduction > 0 ? palette.posInk : account.netReduction < 0 ? negInk : palette.muted, fontSize: 13, fontWeight: '800' }}>
                        {account.netReduction > 0 ? `↓ ${money(account.netReduction)}` : account.netReduction < 0 ? `↑ ${money(account.netReduction)}` : positive(0)}
                      </Text>
                      <AppIcon name="chevronRight" size={14} color={palette.muted} />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </Card>
      ) : null}
    </View>
  );
}

function TrendBar({
  point,
  selected,
  maxExtraPaid,
  isLight,
  palette,
  positive,
  onPress,
  flex = false,
}: {
  point: { month: string; shortLabel: string; extraPaid: number };
  selected: boolean;
  maxExtraPaid: number;
  isLight: boolean;
  palette: ReturnType<typeof useNativeAppearance>['palette'];
  positive: (amount: number) => string;
  onPress: () => void;
  flex?: boolean;
}) {
  const barHeight = point.extraPaid > 0
    ? Math.max(12, Math.round((point.extraPaid / Math.max(1, maxExtraPaid)) * 64))
    : 6;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${formatMonth(point.month, { month: 'long', year: 'numeric' })}, ${positive(point.extraPaid)} extra paid${selected ? ', selected' : ''}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{ flex: flex ? 1 : undefined, width: flex ? undefined : TREND_SCROLL_BAR_WIDTH, minWidth: flex ? 0 : TREND_SCROLL_BAR_WIDTH, minHeight: 96, justifyContent: 'flex-end', alignItems: 'center', gap: 7 }}
    >
      <View style={{ width: '70%', maxWidth: 32, height: barHeight, borderRadius: 7, backgroundColor: selected ? palette.brand : isLight ? 'rgba(20,31,42,0.18)' : 'rgba(148,163,184,0.34)' }} />
      <Text style={{ color: selected ? palette.text : palette.muted, fontSize: 10, fontWeight: selected ? '800' : '600' }}>{point.shortLabel}</Text>
    </Pressable>
  );
}

function ActualMetric({ label, value, stacked = false }: { label: string; value: string; stacked?: boolean }) {
  const { palette } = useNativeAppearance();
  return (
    <View style={{ flex: stacked ? undefined : 1, minWidth: 0, minHeight: 64, justifyContent: 'space-between', gap: 6, paddingHorizontal: 10, paddingVertical: 10, borderRadius: 12, backgroundColor: palette.raised }}>
      <Text style={{ color: palette.muted, fontSize: 11, fontWeight: '600' }}>{label}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: palette.text, fontSize: 15, fontWeight: '800' }}>{value}</Text>
    </View>
  );
}
