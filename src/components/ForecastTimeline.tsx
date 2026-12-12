import { memo, useState } from 'react';
import { AppIcon } from './AppIcon';
import { Pressable, Text, View, useNativeAppearance } from './NativeAppearance';
import { formatCurrency } from '../onboarding-domain';
import type { ForecastPaydayWindows, ForecastPaydayWindow } from '../finance/forecast';

const HORIZONS = [30, 60, 90] as const;

function formatSigned(value: number, currencySymbol: string): string {
  return `${value >= 0 ? '+' : '-'}${formatCurrency(Math.abs(value), currencySymbol)}`;
}

function formatShortDate(value: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

function formatPayday(value: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

function formatMonthShort(month: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
}

function dateRange(bills: ForecastPaydayWindow['bills']): string {
  if (bills.length === 0) return '';
  const dates = bills.map(bill => bill.date).sort();
  const first = formatShortDate(dates[0]);
  const last = formatShortDate(dates[dates.length - 1]);
  return first === last ? first : `${first} – ${last}`;
}

function StatChip({ label, value, color, background }: { label: string; value: string; color: string; background: string }) {
  return (
    <View style={{ flex: 1, minWidth: 0, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 9, backgroundColor: background, gap: 4 }}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={{ color, fontSize: 10.5, fontWeight: '700' }}>{label}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={{ color, fontSize: 12, fontWeight: '800' }}>{value}</Text>
    </View>
  );
}

function BillRail({ window, currencySymbol, isLight, palette, negInk }: {
  window: ForecastPaydayWindow;
  currencySymbol: string;
  isLight: boolean;
  palette: ReturnType<typeof useNativeAppearance>['palette'];
  negInk: string;
}) {
  const [onlyCards, setOnlyCards] = useState(false);
  const onCard = window.bills.filter(bill => !bill.affectsCashOut);
  const canFilter = onCard.length > 0 && onCard.length < window.bills.length;
  const filtered = onlyCards && canFilter;
  const visibleBills = filtered ? onCard : window.bills;
  const hasOpen = window.bills.length > 0;
  const hasPaid = window.coveredPaidBills.length > 0;
  if (!hasOpen && !hasPaid) {
    return (
      <Text style={{ color: palette.muted, fontSize: 12, fontWeight: '500', paddingVertical: 12 }}>
        {window.kind === 'previous_payday' ? 'No bills due before next payday' : 'No bills due before next payday'}
      </Text>
    );
  }
  const overdueBg = isLight ? 'rgba(185,28,28,0.10)' : 'rgba(252,165,165,0.16)';
  return (
    <View style={{ paddingTop: 10, paddingBottom: 10 }}>
      {canFilter ? (
        <View style={{ flexDirection: 'row', gap: 6, marginBottom: 4 }}>
          {[false, true].map(cards => (
            <Pressable key={String(cards)} accessibilityRole="button" accessibilityState={{ selected: filtered === cards }}
              onPress={() => setOnlyCards(cards)} style={{ paddingHorizontal: 12, minHeight: 44, justifyContent: 'center',
                borderRadius: 12, backgroundColor: filtered === cards ? palette.selection : palette.surface }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: filtered === cards ? palette.selectionInk : palette.muted }}>
                {cards ? `On card (${onCard.length})` : `All (${window.bills.length})`}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {visibleBills.map((bill, index) => {
        const overdue = bill.status === 'overdue';
        return (
          <View key={`${bill.id}:${bill.date}:${bill.kind}`} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ width: 46, color: overdue ? negInk : palette.muted, fontSize: 11, fontWeight: overdue ? '800' : '600' }}>{formatShortDate(bill.date)}</Text>
            <View style={{ width: 16, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }}>
              {index > 0 ? <View style={{ position: 'absolute', top: 0, bottom: '50%', width: 1.5, backgroundColor: palette.border }} /> : null}
              {index < visibleBills.length - 1 ? <View style={{ position: 'absolute', top: '50%', bottom: 0, width: 1.5, backgroundColor: palette.border }} /> : null}
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: overdue ? negInk : (isLight ? '#87919C' : '#84909D'), borderWidth: 1, borderColor: isLight ? '#F7F9F8' : '#111823' }} />
            </View>
            <View style={{ flex: 1, minWidth: 0, paddingVertical: 7 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text numberOfLines={1} style={{ flexShrink: 1, color: palette.text, fontSize: 13, fontWeight: '700' }}>{bill.label}</Text>
                {overdue ? (
                  <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: overdueBg }}>
                    <Text style={{ color: negInk, fontSize: 10, fontWeight: '800' }}>Overdue</Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11, fontWeight: '500', marginTop: 2 }}>{bill.subtitle}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={{ color: overdue ? negInk : bill.affectsCashOut ? palette.text : palette.muted, fontSize: 12.5, fontWeight: '800', textAlign: 'right' }}>
                {bill.affectsCashOut ? `-${formatCurrency(bill.amount, currencySymbol)}` : formatCurrency(bill.amount, currencySymbol)}
              </Text>
              {!bill.affectsCashOut ? (
                <Text style={{ color: palette.muted, fontSize: 9.5, fontWeight: '700' }}>On card</Text>
              ) : null}
            </View>
          </View>
        );
      })}
      {hasPaid && !filtered ? (
        <View style={{ marginTop: hasOpen ? 6 : 0, paddingTop: hasOpen ? 8 : 0, borderTopWidth: hasOpen ? 1 : 0, borderTopColor: palette.border, gap: 4 }}>
          <Text style={{ color: palette.muted, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.3 }}>COVERED · PAID</Text>
          {window.coveredPaidBills.map(bill => (
            <View key={`paid:${bill.id}:${bill.date}:${bill.kind}`} style={{ minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: 0.72 }}>
              <Text style={{ width: 46, color: palette.muted, fontSize: 11, fontWeight: '600' }}>{formatShortDate(bill.date)}</Text>
              <View style={{ width: 16, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: palette.posInk }} />
              </View>
              <View style={{ flex: 1, minWidth: 0, paddingVertical: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, color: palette.muted, fontSize: 12.5, fontWeight: '700' }}>{bill.label}</Text>
                  <Text style={{ color: palette.posInk, fontSize: 10.5, fontWeight: '800' }}>Paid</Text>
                </View>
                <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 10.5, fontWeight: '500', marginTop: 1 }}>{bill.subtitle}</Text>
              </View>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={{ color: palette.muted, fontSize: 12, fontWeight: '700', textAlign: 'right' }}>{formatCurrency(bill.amount, currencySymbol)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function IncomeSources({ window, currencySymbol }: { window: ForecastPaydayWindow; currencySymbol: string }) {
  const { palette } = useNativeAppearance();
  return (
    <View style={{ gap: 8 }}>
      {window.sources.map((source, index) => (
        <View key={index} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 10 }}>
          <Text style={{ flexGrow: 1, flexBasis: 105, color: palette.muted, fontSize: 13, fontWeight: '600' }}>{source.name}</Text>
          <Text style={{ marginLeft: 'auto', color: palette.text, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
            {formatCurrency(source.amount, currencySymbol)}
          </Text>
        </View>
      ))}
    </View>
  );
}

function WindowCard({ window, currencySymbol, isLight, palette, negInk, hasUpcomingPayday, onOpenBudgetMonth }: {
  window: ForecastPaydayWindow;
  currencySymbol: string;
  isLight: boolean;
  palette: ReturnType<typeof useNativeAppearance>['palette'];
  negInk: string;
  hasUpcomingPayday: boolean;
  onOpenBudgetMonth?: (month: string) => void;
}) {
  const payday = window.kind === 'payday';
  const previous = window.kind === 'previous_payday';
  const [prevExpanded, setPrevExpanded] = useState(false);
  const [sourcesExpanded, setSourcesExpanded] = useState(true);
  const canExpandSources = payday && window.sources.length > 0;
  const neutralBanner = isLight ? 'rgba(127,141,156,0.08)' : 'rgba(127,141,156,0.12)';
  const billMinor = window.billsTotal;
  const netColor = window.windowNet >= 0 ? palette.posInk : negInk;
  const overdueCount = window.bills.filter(bill => bill.status === 'overdue').length;

  if (previous) {
    const statusLabel = window.bills.length > 0
      ? (window.billsTotal > 0 ? `-${formatCurrency(window.billsTotal, currencySymbol)}` : `${window.bills.length} on card`)
      : 'All paid';
    return (
      <View style={{ overflow: 'hidden', borderRadius: 18, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Previous payday ${formatShortDate(window.paydayDate!)}, ${prevExpanded ? 'collapse' : 'expand'}`}
          accessibilityState={{ expanded: prevExpanded }}
          onPress={() => setPrevExpanded(open => !open)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 13, backgroundColor: neutralBanner, borderBottomWidth: prevExpanded ? 1 : 0, borderBottomColor: palette.border }}
        >
          <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.selection, borderWidth: 1, borderColor: palette.cardBorder }}>
            <Text style={{ color: palette.text, fontSize: 15, fontWeight: '800', lineHeight: 18 }}>↺</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: palette.text, fontSize: 14, fontWeight: '800' }}>
              {`Previous payday · ${formatShortDate(window.paydayDate!)}`}
            </Text>
            <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11, fontWeight: '600', marginTop: 2 }}>
              {window.bills.length > 0
                ? `${window.bills.length} open${overdueCount > 0 ? ` (${overdueCount} overdue)` : ''}`
                : `${window.coveredPaidBills.length} covered · Prior pay ${formatCurrency(window.priorIncomeTotal, currencySymbol)}`}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <Text numberOfLines={1} style={{ color: window.billsTotal > 0 ? negInk : window.bills.length > 0 ? palette.text : palette.posInk, fontSize: 13.5, fontWeight: '900' }}>
              {statusLabel}
            </Text>
            <AppIcon name={prevExpanded ? 'chevronDown' : 'chevronRight'} size={16} color={palette.text} />
          </View>
        </Pressable>
        {prevExpanded ? (
          <>
            <View style={{ paddingHorizontal: 14, paddingTop: 12, gap: 9 }}>
              {window.sources.length > 0 ? (
                <>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 }}>
                    <Text style={{ color: palette.text, fontSize: 13, fontWeight: '700' }}>Payday total</Text>
                    <Text style={{ color: palette.posInk, fontSize: 14, fontWeight: '800' }}>{formatSigned(window.incomeTotal, currencySymbol)}</Text>
                  </View>
                  <IncomeSources window={window} currencySymbol={currencySymbol} />
                </>
              ) : null}
              {window.budgetMonth && onOpenBudgetMonth ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${formatMonthShort(window.budgetMonth)} budget`}
                  onPress={() => onOpenBudgetMonth(window.budgetMonth!)}
                  style={{ alignSelf: 'flex-end', paddingHorizontal: 10, minHeight: 44, justifyContent: 'center', borderRadius: 999, backgroundColor: palette.selection, borderWidth: 1, borderColor: palette.brand }}
                >
                  <Text style={{ color: palette.text, fontSize: 10.5, fontWeight: '800' }}>{formatMonthShort(window.budgetMonth)} budget →</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={{ paddingHorizontal: 14 }}>
              <BillRail window={window} currencySymbol={currencySymbol} isLight={isLight} palette={palette} negInk={negInk} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: isLight ? 'rgba(20,31,42,0.035)' : 'rgba(255,255,255,0.045)', borderTopWidth: 1, borderTopColor: palette.border }}>
              <Text numberOfLines={1} style={{ flex: 1, color: palette.muted, fontSize: 11, fontWeight: '700' }}>
                {`${window.bills.length} open${overdueCount > 0 ? ` (${overdueCount} overdue)` : ''}${window.coveredPaidBills.length > 0 ? ` · ${window.coveredPaidBills.length} paid` : ''}`}
              </Text>
              {window.priorIncomeTotal > 0 ? (
                <Text numberOfLines={1} style={{ flexShrink: 0, color: palette.muted, fontSize: 11, fontWeight: '700' }}>
                  Prior pay {formatCurrency(window.priorIncomeTotal, currencySymbol)}
                </Text>
              ) : null}
            </View>
          </>
        ) : null}
      </View>
    );
  }

  return (
    <View style={{ overflow: 'hidden', borderRadius: 18, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface }}>
      <Pressable accessibilityRole={canExpandSources ? 'button' : undefined}
        accessibilityState={canExpandSources ? { expanded: sourcesExpanded } : undefined}
        disabled={!canExpandSources} onPress={() => setSourcesExpanded(shown => !shown)}
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4, minHeight: 52, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: payday ? palette.selection : neutralBanner, borderBottomWidth: 1, borderBottomColor: payday ? palette.cardBorder : palette.border }}>
        <View style={{ flexGrow: 1, flexBasis: 140 }}>
          <Text style={{ color: palette.text, fontSize: 14, fontWeight: '800' }}>
            {payday ? `Payday · ${formatPayday(window.paydayDate!)}` : (hasUpcomingPayday ? 'Due before next payday' : 'Open bills')}
          </Text>
          {!payday ? <Text style={{ color: palette.muted, fontSize: 11, marginTop: 3 }}>{dateRange(window.bills)}</Text> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 'auto', gap: 5, maxWidth: '100%' }}>
          <Text adjustsFontSizeToFit numberOfLines={1} style={{ flexShrink: 1, color: payday ? palette.posInk : negInk, fontSize: 15, fontWeight: '900' }}>
            {payday ? formatSigned(window.incomeTotal, currencySymbol) : '-' + formatCurrency(window.billsTotal, currencySymbol)}
          </Text>
          {canExpandSources ? <AppIcon name={sourcesExpanded ? 'chevronDown' : 'chevronRight'} size={16} color={palette.accentInk} /> : null}
        </View>
      </Pressable>
      {canExpandSources && sourcesExpanded ? (
        <View style={{ paddingHorizontal: 14, paddingVertical: 12, borderBottomColor: palette.border, borderBottomWidth: 1 }}>
          <IncomeSources window={window} currencySymbol={currencySymbol} />
        </View>
      ) : null}
      <View style={{ paddingHorizontal: 14 }}>
        <BillRail window={window} currencySymbol={currencySymbol} isLight={isLight} palette={palette} negInk={negInk} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: neutralBanner, borderTopWidth: 1, borderTopColor: palette.border }}>
        <Text style={{ flexGrow: 1, flexBasis: 145, color: palette.muted, fontSize: 11, fontWeight: '700' }}>
          {window.bills.length} {window.bills.length === 1 ? 'bill' : 'bills'}{payday && billMinor > 0 ? ` · -${formatCurrency(billMinor, currencySymbol)}` : ''}{window.cardChargesTotal > 0 ? ` · ${formatCurrency(window.cardChargesTotal, currencySymbol)} card` : ''}
        </Text>
        {payday ? (
          <Text numberOfLines={1} style={{ flexShrink: 0, color: palette.muted, fontSize: 11, fontWeight: '700' }}>
            Window net <Text style={{ color: netColor, fontWeight: '900' }}>{formatSigned(window.windowNet, currencySymbol)}</Text>
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export const ForecastTimeline = memo(function ForecastTimeline({
  forecast,
  currencySymbol,
  onChangeHorizon,
  onOpenBudgetMonth,
  safeExtraAmount,
  onOpenPaydaySimulate,
}: {
  safeExtraAmount?: number | null;
  onOpenPaydaySimulate?: () => void;
  forecast: ForecastPaydayWindows;
  currencySymbol: string;
  onChangeHorizon: (horizon: 30 | 60 | 90) => void;
  onOpenBudgetMonth?: (month: string) => void;
}) {
  const { isLight, palette } = useNativeAppearance();
  const negInk = isLight ? '#B91C1C' : '#FCA5A5';
  const amountColor = forecast.projectedInMinusOut >= 0 ? palette.posInk : negInk;
  const neutralFill = isLight ? 'rgba(127,141,156,0.10)' : 'rgba(127,141,156,0.13)';
  const barTotal = forecast.totalIn + forecast.totalOut;
  const incomeWidth = barTotal > 0 ? forecast.totalIn / barTotal * 100 : 0;
  const outWidth = barTotal > 0 ? forecast.totalOut / barTotal * 100 : 0;
  const hasUpcomingPayday = forecast.paydayCount > 0;

  if (forecast.windows.length === 0) {
    return <Text style={{ color: palette.muted, fontSize: 13, fontWeight: '600', paddingVertical: 16 }}>No projected paydays or bills</Text>;
  }

  return (
    <View style={{ gap: 12, paddingBottom: 84 }}>
      <View style={{ borderRadius: 18, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface, padding: 15, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: palette.muted, fontSize: 12, fontWeight: '700' }}>Projected in minus out</Text>
            <Text style={{ color: palette.text, fontSize: 14, fontWeight: '800' }}>Next {forecast.horizonDays} days</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            {HORIZONS.map(horizon => {
              const selected = forecast.horizonDays === horizon;
              return (
                <Pressable key={horizon} accessibilityRole="button" accessibilityLabel={`${horizon} day forecast`} accessibilityState={{ selected }} onPress={() => onChangeHorizon(horizon)} style={{ minWidth: 44, minHeight: 44, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: selected ? palette.selection : neutralFill, borderWidth: 1, borderColor: selected ? palette.brand : 'transparent' }}>
                  <Text style={{ color: selected ? palette.text : palette.muted, fontSize: 11, fontWeight: selected ? '800' : '600' }}>{horizon}d</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <Text adjustsFontSizeToFit minimumFontScale={0.8} numberOfLines={1} style={{ color: amountColor, fontSize: 31, fontWeight: '900', letterSpacing: -0.8 }}>{formatSigned(forecast.projectedInMinusOut, currencySymbol)}</Text>
        <View style={{ height: 7, overflow: 'hidden', flexDirection: 'row', borderRadius: 5, backgroundColor: neutralFill }}>
          <View style={{ width: `${incomeWidth}%`, backgroundColor: palette.brand }} />
          <View style={{ width: `${outWidth}%`, backgroundColor: palette.neg, opacity: 0.78 }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 7 }}>
          <StatChip label={`${forecast.paydayCount} ${forecast.paydayCount === 1 ? 'payday' : 'paydays'} in`} value={formatSigned(forecast.totalIn, currencySymbol)} color={palette.text} background={palette.selection} />
          <StatChip label="Bills Out" value={`-${formatCurrency(forecast.totalOut, currencySymbol)}`} color={negInk} background={neutralFill} />
        </View>
      </View>
      {safeExtraAmount != null && onOpenPaydaySimulate ? (
        <View style={{ borderRadius: 18, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface, padding: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flex: 1 }}><Text style={{ color: palette.muted, fontSize: 11, fontWeight: '700' }}>Est. safe extra today</Text><Text style={{ color: palette.posInk, fontSize: 20, fontWeight: '800' }}>{formatCurrency(safeExtraAmount, currencySymbol)}</Text></View>
          <Pressable accessibilityRole="button" accessibilityLabel="See math and simulate extra payment" onPress={onOpenPaydaySimulate} style={{ backgroundColor: palette.brand, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 9 }}><Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '700' }}>See math & simulate →</Text></Pressable>
        </View>
      ) : null}
      {forecast.windows.map(window => (
        <WindowCard
          key={window.id}
          window={window}
          currencySymbol={currencySymbol}
          isLight={isLight}
          palette={palette}
          negInk={negInk}
          hasUpcomingPayday={hasUpcomingPayday}
          onOpenBudgetMonth={onOpenBudgetMonth}
        />
      ))}
    </View>
  );
});
