import { memo } from 'react';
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

function BillRail({ window, currencySymbol, isLight, palette }: {
  window: ForecastPaydayWindow;
  currencySymbol: string;
  isLight: boolean;
  palette: ReturnType<typeof useNativeAppearance>['palette'];
}) {
  if (window.bills.length === 0) {
    return <Text style={{ color: palette.muted, fontSize: 12, fontWeight: '500', paddingVertical: 12 }}>No bills due before next payday</Text>;
  }
  return (
    <View style={{ paddingTop: 10, paddingBottom: 10 }}>
      {window.bills.map((bill, index) => (
        <View key={`${bill.id}:${bill.date}:${bill.kind}`} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ width: 46, color: palette.muted, fontSize: 11, fontWeight: '600' }}>{formatShortDate(bill.date)}</Text>
          <View style={{ width: 16, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }}>
            {index > 0 ? <View style={{ position: 'absolute', top: 0, bottom: '50%', width: 1.5, backgroundColor: palette.border }} /> : null}
            {index < window.bills.length - 1 ? <View style={{ position: 'absolute', top: '50%', bottom: 0, width: 1.5, backgroundColor: palette.border }} /> : null}
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: isLight ? '#87919C' : '#84909D', borderWidth: 1, borderColor: isLight ? '#F7F9F8' : '#111823' }} />
          </View>
          <View style={{ flex: 1, minWidth: 0, paddingVertical: 7 }}>
            <Text numberOfLines={1} style={{ color: palette.text, fontSize: 13, fontWeight: '700' }}>{bill.label}</Text>
            <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11, fontWeight: '500', marginTop: 2 }}>{bill.subtitle}</Text>
          </View>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={{ color: palette.text, fontSize: 12.5, fontWeight: '800', textAlign: 'right' }}>-{formatCurrency(bill.amount, currencySymbol)}</Text>
        </View>
      ))}
    </View>
  );
}

function WindowCard({ window, currencySymbol, isLight, palette }: {
  window: ForecastPaydayWindow;
  currencySymbol: string;
  isLight: boolean;
  palette: ReturnType<typeof useNativeAppearance>['palette'];
}) {
  const payday = window.kind === 'payday';
  const green = isLight ? '#15803D' : '#84FB7F';
  const banner = isLight ? 'rgba(34,197,94,0.10)' : 'rgba(73,204,104,0.12)';
  const billMinor = window.billsTotal;
  const netColor = window.windowNet >= 0 ? palette.posInk : palette.neg;
  return (
    <View style={{ overflow: 'hidden', borderRadius: 18, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 13, backgroundColor: payday ? banner : (isLight ? 'rgba(127,141,156,0.07)' : 'rgba(127,141,156,0.10)'), borderBottomWidth: 1, borderBottomColor: payday ? (isLight ? 'rgba(34,197,94,0.18)' : 'rgba(73,204,104,0.22)') : palette.border }}>
        {payday ? (
          <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: isLight ? 'rgba(34,197,94,0.16)' : 'rgba(73,204,104,0.18)' }}>
            <Text style={{ color: green, fontSize: 19, fontWeight: '800', lineHeight: 22 }}>↓</Text>
          </View>
        ) : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: payday ? green : palette.text, fontSize: 14, fontWeight: '800' }}>
            {payday ? `Payday · ${formatPayday(window.paydayDate!)}` : 'Due before next payday'}
          </Text>
          {payday ? (
            <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11, fontWeight: '600', marginTop: 3 }}>
              {window.sources.map(source => `${source.name} ${formatCurrency(source.amount, currencySymbol)}`).join(' · ')}
            </Text>
          ) : <Text style={{ color: palette.muted, fontSize: 11, fontWeight: '600', marginTop: 3 }}>{dateRange(window.bills)}</Text>}
        </View>
        {payday ? (
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ color: green, fontSize: 15, fontWeight: '900', textAlign: 'right' }}>{formatSigned(window.incomeTotal, currencySymbol)}</Text>
        ) : (
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ color: palette.neg, fontSize: 15, fontWeight: '900', textAlign: 'right' }}>-{formatCurrency(window.billsTotal, currencySymbol)}</Text>
        )}
      </View>
      <View style={{ paddingHorizontal: 14 }}>
        <BillRail window={window} currencySymbol={currencySymbol} isLight={isLight} palette={palette} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: isLight ? 'rgba(20,31,42,0.035)' : 'rgba(255,255,255,0.045)', borderTopWidth: 1, borderTopColor: palette.border }}>
        <Text numberOfLines={1} style={{ flex: 1, color: palette.muted, fontSize: 11, fontWeight: '700' }}>
          {window.bills.length} {window.bills.length === 1 ? 'bill' : 'bills'}{payday ? ` · -${formatCurrency(billMinor, currencySymbol)}` : ''}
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
}: {
  forecast: ForecastPaydayWindows;
  currencySymbol: string;
  onChangeHorizon: (horizon: 30 | 60 | 90) => void;
}) {
  const { isLight, palette } = useNativeAppearance();
  const amountColor = forecast.projectedInMinusOut >= 0 ? palette.posInk : palette.neg;
  const positive = isLight ? '#15803D' : '#84FB7F';
  const positiveFill = isLight ? 'rgba(34,197,94,0.12)' : 'rgba(73,204,104,0.14)';
  const neutralFill = isLight ? 'rgba(127,141,156,0.10)' : 'rgba(127,141,156,0.13)';
  const barTotal = forecast.totalIn + forecast.totalOut;
  const incomeWidth = barTotal > 0 ? forecast.totalIn / barTotal * 100 : 0;
  const outWidth = barTotal > 0 ? forecast.totalOut / barTotal * 100 : 0;

  if (forecast.paydayCount === 0 && forecast.billCount === 0) {
    return <Text style={{ color: palette.muted, fontSize: 13, fontWeight: '600', paddingVertical: 16 }}>No projected paydays or bills</Text>;
  }

  return (
    <View style={{ gap: 12, paddingBottom: 84 }}>
      <View style={{ borderRadius: 18, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface, padding: 15, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ flex: 1, color: palette.muted, fontSize: 11, fontWeight: '800' }}>Projected in minus out</Text>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            {HORIZONS.map(horizon => {
              const selected = forecast.horizonDays === horizon;
              return (
                <Pressable key={horizon} accessibilityRole="button" accessibilityLabel={`${horizon} day forecast`} accessibilityState={{ selected }} onPress={() => onChangeHorizon(horizon)} style={{ minWidth: 37, paddingHorizontal: 8, paddingVertical: 6, alignItems: 'center', borderRadius: 10, backgroundColor: selected ? (isLight ? 'rgba(73,204,104,0.16)' : 'rgba(132,251,127,0.16)') : neutralFill }}>
                  <Text style={{ color: selected ? palette.text : palette.muted, fontSize: 11, fontWeight: selected ? '800' : '600' }}>{horizon}d</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <Text adjustsFontSizeToFit minimumFontScale={0.8} numberOfLines={1} style={{ color: amountColor, fontSize: 31, fontWeight: '900', letterSpacing: -0.8 }}>{formatSigned(forecast.projectedInMinusOut, currencySymbol)}</Text>
        <View style={{ height: 7, overflow: 'hidden', flexDirection: 'row', borderRadius: 5, backgroundColor: neutralFill }}>
          <View style={{ width: `${incomeWidth}%`, backgroundColor: positive }} />
          <View style={{ width: `${outWidth}%`, backgroundColor: palette.neg, opacity: 0.78 }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 7 }}>
          <StatChip label="Paydays In" value={formatSigned(forecast.totalIn, currencySymbol)} color={positive} background={positiveFill} />
          <StatChip label="Bills Out" value={`-${formatCurrency(forecast.totalOut, currencySymbol)}`} color={palette.neg} background={neutralFill} />
          <StatChip label="Paydays" value={`${forecast.paydayCount} paydays`} color={palette.text} background={neutralFill} />
        </View>
      </View>
      {forecast.windows.map(window => <WindowCard key={window.id} window={window} currencySymbol={currencySymbol} isLight={isLight} palette={palette} />)}
    </View>
  );
});
