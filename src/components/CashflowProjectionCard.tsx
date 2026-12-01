import { memo, useState } from 'react';
import { Pressable, Text, View, useNativeAppearance } from './NativeAppearance';
import { AmountText } from './AmountText';
import { AppIcon } from './AppIcon';
import { Card, ui } from './FinancialScreen';
import type { CashflowProjectionSummary } from '../finance/phase-c';
import { formatCurrency } from '../onboarding-domain';

export type CashflowProjectionCardProps = {
  projection: CashflowProjectionSummary;
  horizonDays: 30 | 60 | 90;
  onChangeHorizon: (days: 30 | 60 | 90) => void;
  currencySymbol: string;
  onOpenCashAccounts?: () => void;
};

const HORIZONS: readonly (30 | 60 | 90)[] = [30, 60, 90];

export const CashflowProjectionCard = memo(function CashflowProjectionCard({
  projection,
  horizonDays,
  onChangeHorizon,
  currencySymbol,
  onOpenCashAccounts,
}: CashflowProjectionCardProps) {
  const { palette, isLight, ctaBg, ctaFg } = useNativeAppearance();
  const [expanded, setExpanded] = useState(false);

  const lowColor =
    projection.lowestBalance < 0
      ? palette.neg
      : projection.lowestBalance < projection.tightThreshold
        ? (isLight ? '#9A5B00' : '#F5C563')
        : palette.posInk;

  const endColor = projection.endingBalance < 0 ? palette.neg : palette.text;
  const visibleEvents = expanded ? projection.events : projection.events.slice(0, 5);

  return (
    <Card style={{ paddingHorizontal: 16, paddingVertical: 14, borderRadius: 16, gap: 10 }}>
      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }]}>
        <View style={{ flex: 1, minWidth: 140, gap: 3 }}>
          <Text accessibilityRole="header" style={[ui.heading, { fontSize: 15 }]}>
            Cashflow Projection
          </Text>
          <View style={[ui.row, { gap: 6, alignItems: 'center', flexWrap: 'wrap' }]}>
            <Text style={ui.small}>
              {projection.hasCashAccounts
                ? `${horizonDays}d forecast`
                : `${horizonDays}d net flow · No cash`}
            </Text>
            {projection.hasCashAccounts && projection.totalInflows > 0 ? (
              <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: palette.tint, borderWidth: 1, borderColor: palette.cardBorder }}>
                <Text style={{ fontSize: 10.5, fontWeight: '700', color: palette.accentInk }}>
                  Estimated paydays
                </Text>
              </View>
            ) : null}
          </View>
        </View>
        <View style={[ui.row, { gap: 4, padding: 3, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border }]}>
          {HORIZONS.map(days => {
            const active = horizonDays === days;
            return (
              <Pressable
                key={days}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${days} day cashflow projection`}
                onPress={() => onChangeHorizon(days)}
                style={{
                  minHeight: 28,
                  paddingHorizontal: 9,
                  borderRadius: 7,
                  justifyContent: 'center',
                  backgroundColor: active ? ctaBg : 'transparent',
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: active ? ctaFg : palette.muted }}>
                  {`${days}d`}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={[ui.row, { gap: 8, alignItems: 'stretch' }]}>
        <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 2 }}>
          <Text style={[ui.small, { fontWeight: '700' }]}>{projection.hasCashAccounts ? 'Starting' : 'Net Flow'}</Text>
          <AmountText
            style={[ui.value, { fontSize: 15, color: palette.text }]}
            value={projection.hasCashAccounts ? `${projection.startingBalance < 0 ? '-' : ''}${formatCurrency(Math.abs(projection.startingBalance), currencySymbol)}` : `${projection.endingBalance < 0 ? '-' : '+'}${formatCurrency(Math.abs(projection.endingBalance), currencySymbol)}`}
          />
        </View>
        <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 2 }}>
          <Text style={[ui.small, { fontWeight: '700' }]}>{projection.hasCashAccounts ? `${horizonDays}d End` : `${horizonDays}d In`}</Text>
          <AmountText
            style={[ui.value, { fontSize: 15, color: projection.hasCashAccounts ? endColor : palette.text }]}
            value={`${projection.hasCashAccounts && projection.endingBalance < 0 ? '-' : ''}${formatCurrency(Math.abs(projection.hasCashAccounts ? projection.endingBalance : projection.totalInflows), currencySymbol)}`}
          />
        </View>
        <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 2 }}>
          <Text style={[ui.small, { fontWeight: '700' }]}>{projection.hasCashAccounts ? 'Lowest' : 'Lowest Dip'}</Text>
          <AmountText
            style={[ui.value, { fontSize: 15, color: lowColor }]}
            value={`${projection.lowestBalance < 0 ? '-' : ''}${formatCurrency(Math.abs(projection.lowestBalance), currencySymbol)}`}
          />
          <Text style={[ui.small, { fontSize: 10.5 }]}>{projection.lowestBalanceDate.slice(5)}</Text>
        </View>
      </View>

      {!projection.hasCashAccounts && onOpenCashAccounts ? (
        <Pressable accessibilityRole="button" onPress={onOpenCashAccounts}>
          <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>
            + Add Checking
          </Text>
        </Pressable>
      ) : null}

      {projection.tightWeeks.length > 0 ? (
        <View style={{ gap: 6 }}>
          {projection.tightWeeks.slice(0, 3).map(week => {
            const isDeficit = week.status === 'deficit';
            return (
              <View
                key={`${week.startDate}:${week.endDate}`}
                style={[
                  ui.row,
                  {
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: isDeficit ? (isLight ? '#F5C5B8' : 'rgba(240, 139, 120, 0.35)') : (isLight ? '#F7DE9C' : 'rgba(245, 197, 99, 0.35)'),
                    backgroundColor: isDeficit ? (isLight ? '#FFF0EB' : 'rgba(240, 139, 120, 0.12)') : (isLight ? '#FFF9E6' : 'rgba(245, 197, 99, 0.12)'),
                    gap: 8,
                  },
                ]}
              >
                <View style={[ui.row, { gap: 6, alignItems: 'center', flex: 1, minWidth: 0 }]}>
                  <AppIcon name="warning" size={13} color={isDeficit ? palette.neg : (isLight ? '#9A5B00' : '#F5C563')} />
                  <Text numberOfLines={1} style={[ui.small, { fontWeight: '700', color: isDeficit ? palette.neg : (isLight ? '#9A5B00' : '#F5C563') }]}>
                    {`${isDeficit ? 'Deficit' : 'Tight'} · ${week.startDate.slice(5)} to ${week.endDate.slice(5)}`}
                  </Text>
                </View>
                <AmountText
                  style={[ui.small, { fontWeight: '700', color: isDeficit ? palette.neg : palette.text }]}
                  value={`${week.minBalance < 0 ? '-' : ''}${formatCurrency(Math.abs(week.minBalance), currencySymbol)}`}
                />
              </View>
            );
          })}
        </View>
      ) : null}

      {projection.events.length > 0 ? (
        <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: palette.border, paddingTop: 8 }}>
          <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
            <Text style={[ui.small, { fontWeight: '700', color: palette.text }]}>
              {`Upcoming cash events (${projection.events.length})`}
            </Text>
            {projection.events.length > 5 ? (
              <Pressable accessibilityRole="button" onPress={() => setExpanded(v => !v)}>
                <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>
                  {expanded ? 'Show less' : `Show all (${projection.events.length})`}
                </Text>
              </Pressable>
            ) : null}
          </View>
          {visibleEvents.map((ev, index) => (
            <View key={`${ev.kind}:${ev.id}:${ev.date}:${index}`} style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[ui.small, { color: palette.text, fontWeight: '600' }]}>
                  {ev.name}
                </Text>
                <Text style={[ui.small, { fontSize: 11 }]}>{ev.date}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[ui.small, { fontWeight: '700', color: ev.amount >= 0 ? palette.posInk : palette.text }]}>
                  {`${ev.amount >= 0 ? '+' : '-'}${formatCurrency(Math.abs(ev.amount), currencySymbol)}`}
                </Text>
                <Text style={[ui.small, { fontSize: 11, color: ev.balance < 0 ? palette.neg : palette.muted }]}>
                  {`Bal ${ev.balance < 0 ? '-' : ''}${formatCurrency(Math.abs(ev.balance), currencySymbol)}`}
                </Text>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <Text style={ui.small}>No scheduled cash events</Text>
      )}
    </Card>
  );
});
