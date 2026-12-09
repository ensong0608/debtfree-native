import { memo } from 'react';
import { AmountText } from './AmountText';
import { AppIcon } from './AppIcon';
import { Card, ui } from './FinancialScreen';
import { Pressable, Text, View, useNativeAppearance } from './NativeAppearance';
import type { HouseholdMonthlyCheckInSummary } from '../finance/phase-c';
import { formatCurrency } from '../onboarding-domain';
import { getCurrency } from '../finance/currencies';

export const MonthlyCheckInCard = memo(function MonthlyCheckInCard({
  summary,
  currencySymbol,
  compact = false,
  onOpenBudget,
  onOpenProgress,
  dueBeforeNextPaydayMinorUnits, currencyCode = 'USD',
}: {
  summary: HouseholdMonthlyCheckInSummary;
  currencySymbol: string;
  compact?: boolean;
  onOpenBudget?: () => void;
  onOpenProgress?: () => void;
  dueBeforeNextPaydayMinorUnits?: number | null;
  currencyCode?: string;
}) {
  const { palette, isLight } = useNativeAppearance();
  const scale = 10 ** getCurrency(currencyCode).scale;

  const statusLabel =
    summary.status === 'on_track' ? 'On track' : summary.status === 'tight' ? 'Tight' : summary.status === 'extra_paydown' ? 'Extra Paydown' : 'Overspent';
  const statusColors =
    (summary.status === 'on_track' || summary.status === 'extra_paydown')
      ? {
          bg: isLight ? '#E6F4F0' : 'rgba(118, 220, 185, 0.16)',
          border: isLight ? '#A3D9C9' : 'rgba(118, 220, 185, 0.35)',
          text: palette.posInk,
        }
      : summary.status === 'tight'
        ? {
            bg: isLight ? '#FFF9E6' : 'rgba(245, 197, 99, 0.14)',
            border: isLight ? '#F7DE9C' : 'rgba(245, 197, 99, 0.35)',
            text: isLight ? '#9A5B00' : '#F5C563',
          }
        : {
            bg: isLight ? '#FFF0EB' : 'rgba(240, 139, 120, 0.16)',
            border: isLight ? '#F5C5B8' : 'rgba(240, 139, 120, 0.35)',
            text: palette.neg,
          };

  const metrics = [
    ...(dueBeforeNextPaydayMinorUnits != null ? [{ label: 'Due before next payday', value: formatCurrency(dueBeforeNextPaydayMinorUnits / scale, currencySymbol) }] : []),
    { label: 'Planned Income', value: formatCurrency(summary.income, currencySymbol) },
    { label: 'Living & Bills', value: formatCurrency(summary.livingSpending, currencySymbol) },
    ...(summary.debtPaydown > 0 ? [{ label: 'Debt Paydown', value: formatCurrency(summary.debtPaydown, currencySymbol) }] : []),
    {
      label: 'Savings Rate',
      value: summary.savingsRatePercent === null ? '—' : `${summary.savingsRatePercent}%`,
    },
    {
      label: 'Goal Progress',
      value:
        summary.goalsTargetTotal > 0
          ? `${summary.goalsProgressPercent}%`
          : formatCurrency(summary.goalsSavedTotal, currencySymbol),
    },
  ];

  return (
    <Card style={{ padding: 14, borderRadius: 18, gap: 10 }}>
      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }]}>
        <Text accessibilityRole="header" style={[ui.heading, { fontSize: 16 }]}>
          Monthly Money Check-In
        </Text>
        <View style={[ui.row, { gap: 6, flexWrap: 'wrap' }]}>
          <View
            style={{
              paddingHorizontal: 9,
              paddingVertical: 3,
              borderRadius: 999,
              backgroundColor: palette.raised,
              borderWidth: 1,
              borderColor: palette.border,
            }}
          >
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.text }}>
              {summary.isSharedHousehold ? `Shared · ${summary.memberCount} members` : summary.month}
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: 9,
              paddingVertical: 3,
              borderRadius: 999,
              backgroundColor: statusColors.bg,
              borderWidth: 1,
              borderColor: statusColors.border,
            }}
          >
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: statusColors.text }}>
              {statusLabel}
            </Text>
          </View>
        </View>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {metrics.map(metric => (
          <View
            key={metric.label}
            style={{
              flexGrow: 1,
              flexBasis: '46%',
              minWidth: 130,
              backgroundColor: palette.raised,
              borderRadius: 12,
              padding: compact ? 8 : 10,
              gap: 2,
            }}
          >
            <Text style={[ui.small, { fontWeight: '700' }]}>{metric.label}</Text>
            <AmountText style={[ui.heading, { fontSize: compact ? 16 : 18 }]} value={metric.value} />
            {metric.label === 'Goal Progress' && summary.topGoal ? (
              <Text numberOfLines={1} style={[ui.small, { fontSize: 11 }]}>
                {`${summary.topGoal.name} (${summary.topGoal.progressPercent}%)`}
              </Text>
            ) : null}
          </View>
        ))}
      </View>

      {(onOpenBudget || onOpenProgress) ? (
        <View style={[ui.row, { gap: 16 }]}>
          {onOpenBudget ? (
            <Pressable accessibilityRole="button" onPress={onOpenBudget} style={[ui.row, { gap: 4, alignItems: 'center' }]}>
              <Text style={{ color: palette.brand, fontSize: 13, fontWeight: '700' }}>Budget</Text>
              <AppIcon name="chevronRight" size={13} color={palette.brand} />
            </Pressable>
          ) : null}
          {onOpenProgress ? (
            <Pressable accessibilityRole="button" onPress={onOpenProgress} style={[ui.row, { gap: 4, alignItems: 'center' }]}>
              <Text style={{ color: palette.brand, fontSize: 13, fontWeight: '700' }}>Progress</Text>
              <AppIcon name="chevronRight" size={13} color={palette.brand} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
});
