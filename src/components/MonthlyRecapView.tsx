import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet } from 'react-native';
import { Card, SwipeProtectedHorizontalArea, ui } from './FinancialScreen';
import { AccountMark } from './AccountMark';
import { AppIcon } from './AppIcon';
import { Pressable, ScrollView, Text, View, useNativeAppearance } from './NativeAppearance';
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
}: MonthlyRecapViewProps) {
  const { isLight, palette } = useNativeAppearance();
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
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
  const nextMonth = getNextMonthString(month);
  const stackSummaryPairs = summaryWidth > 0 && summaryWidth < SUMMARY_STACK_WIDTH_THRESHOLD;

  const positive = (amount: number) => formatCurrency(amount, currencySymbol);
  const money = (amount: number) => formatCurrency(Math.abs(amount), currencySymbol);
  const negInk = isLight ? '#B91C1C' : '#FCA5A5';
  const healthAccent = recap.accountHealth.tone === 'positive'
    ? palette.posInk
    : recap.accountHealth.tone === 'caution'
      ? negInk
      : palette.accentInk;
  const healthBg = recap.accountHealth.tone === 'positive'
    ? palette.selection
    : recap.accountHealth.tone === 'caution'
      ? (isLight ? 'rgba(185,28,28,0.08)' : 'rgba(252,165,165,0.12)')
      : palette.raised;

  return (
    <View style={{ gap: 12, paddingBottom: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 50, paddingHorizontal: 6, borderRadius: 16, borderWidth: 1, borderColor: palette.cardBorder, backgroundColor: palette.surface }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Previous month, ${formatMonth(getPreviousMonthString(month), { month: 'long', year: 'numeric' })}`}
          accessibilityState={{ disabled: month <= firstTrackedMonth }}
          disabled={month <= firstTrackedMonth}
          onPress={() => setSelectedMonth(getPreviousMonthString(month))}
          style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: month <= firstTrackedMonth ? 0.32 : 1 }}
        >
          <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: palette.raised, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="chevronLeft" size={16} color={palette.text} />
          </View>
        </Pressable>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
          <Text accessibilityRole="header" style={{ color: palette.text, fontSize: 15, fontWeight: '800', letterSpacing: -0.2 }}>
            {formatMonth(month, { month: 'long', year: 'numeric' })}
          </Text>
          {month === currentMonth ? (
            <Text style={{ color: palette.accentInk, fontSize: 10.5, fontWeight: '700' }}>Month to date</Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Next month, ${formatMonth(nextMonth, { month: 'long', year: 'numeric' })}`}
          accessibilityState={{ disabled: month >= currentMonth }}
          disabled={month >= currentMonth}
          onPress={() => setSelectedMonth(nextMonth)}
          style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: month >= currentMonth ? 0.32 : 1 }}
        >
          <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: palette.raised, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="chevronRight" size={16} color={palette.text} />
          </View>
        </Pressable>
      </View>

      <Card style={{ padding: 16, gap: 14, borderColor: palette.cardBorder }}>
        <View onLayout={event => {
          const width = Math.round(event.nativeEvent.layout.width);
          if (width > 0 && width !== summaryWidth) setSummaryWidth(width);
        }} style={{ gap: 14 }}>
        {(recap.hasActivity || recap.totalDebtPaid > 0 || recap.hasUnknownLoanSplit) ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {(recap.hasActivity || recap.totalDebtPaid > 0) ? (
              <View style={{ alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: palette.selection, borderWidth: 1, borderColor: palette.brand }}>
                <Text style={{ color: palette.text, fontSize: 11, fontWeight: '700' }}>{`Strategy used: ${recap.strategyLabel}`}</Text>
              </View>
            ) : null}
            {recap.hasUnknownLoanSplit ? (
              <View style={{ alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border }}>
                <Text style={{ color: palette.muted, fontSize: 11, fontWeight: '700' }}>Loan split missing</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={{ flexDirection: stackSummaryPairs ? 'column' : 'row', alignItems: 'stretch', gap: 12 }}>
          <View style={{ flex: stackSummaryPairs ? undefined : 1, minWidth: 0, justifyContent: 'space-between', gap: 5 }}>
            <Text style={[ui.small, { color: palette.muted }]}>Extra paid</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: palette.posInk, fontSize: 25, fontWeight: '800', letterSpacing: -0.5 }}>{recap.extraPaid > 0 ? `+${positive(recap.extraPaid)}` : positive(0)}</Text>
          </View>
          <View style={{ flex: stackSummaryPairs ? undefined : 1, minWidth: 0, justifyContent: 'space-between', gap: 5 }}>
            <Text style={[ui.small, { color: palette.muted }]}>{recap.debtBalanceDown < 0 ? 'Debt balance up' : recap.debtBalanceDown > 0 ? 'Debt balance down' : 'Balance change'}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: recap.debtBalanceDown < 0 ? negInk : recap.debtBalanceDown > 0 ? palette.posInk : palette.text, fontSize: 25, fontWeight: '800', letterSpacing: -0.5 }}>
              {recap.debtBalanceDown > 0 ? `↓ ${money(recap.debtBalanceDown)}` : recap.debtBalanceDown < 0 ? `↑ ${money(recap.debtBalanceDown)}` : positive(0)}
            </Text>
          </View>
        </View>

        {recap.extraPaidSharePercent !== null && recap.takeHomeIncome !== null ? (
          <Text style={{ color: palette.text, fontSize: 12, fontWeight: '600' }}>
            {`${recap.extraPaidSharePercent}% of ${positive(recap.takeHomeIncome)} recorded take-home`}
          </Text>
        ) : null}

        <View style={{ flexDirection: stackSummaryPairs ? 'column' : 'row', alignItems: 'stretch', gap: 8 }}>
          <ActualMetric label="Total payments" value={positive(recap.totalDebtPaid)} stacked={stackSummaryPairs} />
          <ActualMetric label="Minimums covered" value={positive(recap.minimumsCovered)} stacked={stackSummaryPairs} />
        </View>
        <View style={{ flexDirection: stackSummaryPairs ? 'column' : 'row', alignItems: 'stretch', gap: 8 }}>
          <ActualMetric label="New charges" value={positive(recap.newCharges)} stacked={stackSummaryPairs} />
          <ActualMetric label="Interest & fees" value={positive(recap.interestAndFees)} stacked={stackSummaryPairs} />
        </View>
        {(recap.escrowPaid > 0 || recap.balanceAdjustments > 0) ? (
          <View style={{ flexDirection: stackSummaryPairs ? 'column' : 'row', alignItems: 'stretch', gap: 8 }}>
            {recap.escrowPaid > 0 ? <ActualMetric label="Mortgage escrow" value={positive(recap.escrowPaid)} stacked={stackSummaryPairs} /> : null}
            {recap.balanceAdjustments > 0 ? <ActualMetric label="Adjustments" value={`+${positive(recap.balanceAdjustments)}`} stacked={stackSummaryPairs} /> : null}
          </View>
        ) : null}

        <View style={{ borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, backgroundColor: healthBg, gap: 4 }}>
          <Text style={{ color: palette.muted, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.3 }}>ACCOUNT HEALTH</Text>
          <Text style={{ color: healthAccent, fontSize: 14, fontWeight: '800' }}>{recap.accountHealth.headline}</Text>
          <Text style={{ color: palette.text, fontSize: 12, lineHeight: 17 }}>{recap.accountHealth.detail}</Text>
        </View>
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
                const isLoan = account.category === 'Mortgage' || account.category === 'Auto loan';
                const detailParts: string[] = [];
                if (account.paid <= 0) {
                  detailParts.push('No payment');
                } else if (isLoan && account.hasUnknownSplit) {
                  detailParts.push(`Paid ${positive(account.paid)} · Principal unknown`);
                } else if (isLoan) {
                  detailParts.push(`Principal ${positive(account.principalPaid)}`);
                  if (account.interestPaid > 0) detailParts.push(`Interest ${positive(account.interestPaid)}`);
                  if (account.escrowPaid > 0) detailParts.push(`Escrow ${positive(account.escrowPaid)}`);
                } else if (account.extraPaid > 0) {
                  detailParts.push(`Paid ${positive(account.paid)} · ${positive(account.extraPaid)} extra`);
                } else {
                  detailParts.push(`Paid ${positive(account.paid)}`);
                }
                return (
                  <View key={account.accountId} style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderColor: palette.border, paddingVertical: 8 }}>
                    <AccountMark name={account.name} category={account.category} size={34} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={2} style={{ color: palette.text, fontSize: 13, fontWeight: '700' }}>{account.name}</Text>
                      <Text style={{ color: palette.muted, fontSize: 11 }}>{detailParts.join(' · ')}</Text>
                    </View>
                    <View style={{ flexShrink: 0, alignItems: 'flex-end' }}>
                      <Text style={{ color: account.netReduction > 0 ? palette.posInk : account.netReduction < 0 ? negInk : palette.muted, fontSize: 13, fontWeight: '800' }}>
                        {account.netReduction > 0 ? `↓ ${money(account.netReduction)}` : account.netReduction < 0 ? `↑ ${money(account.netReduction)}` : positive(0)}
                      </Text>
                      {isLoan && account.hasUnknownSplit && account.netReduction === 0 ? (
                        <Text style={{ color: palette.muted, fontSize: 10, fontWeight: '600' }}>Split needed</Text>
                      ) : null}
                    </View>
                  </View>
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
