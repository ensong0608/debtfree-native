import { formatShortDate } from './DatePickerModal';
import { memo, useState } from 'react';
import { Pressable, Text, View, useNativeAppearance } from './NativeAppearance';
import { AmountText } from './AmountText';
import { AppIcon } from './AppIcon';
import { Card, ui } from './FinancialScreen';
import type { SubscriptionCreepSummary } from '../finance/phase-c';
import { formatCurrency } from '../onboarding-domain';

export type SubscriptionCreepCardProps = {
  summary: SubscriptionCreepSummary;
  currencySymbol: string;
  compact?: boolean;
  dismissedHikeKeys?: readonly string[];
  onDismissHike?: (key: string) => void;
  onReviewBill?: (billId: string) => void;
};

export const SubscriptionCreepCard = memo(function SubscriptionCreepCard({
  summary,
  currencySymbol,
  compact = false,
  dismissedHikeKeys = [],
  onDismissHike,
  onReviewBill,
}: SubscriptionCreepCardProps) {
  const { palette, isLight } = useNativeAppearance();
  const [showAll, setShowAll] = useState(false);

  const visibleHikes = summary.priceHikes.filter(
    hike => !dismissedHikeKeys.includes(`${hike.billId}:${hike.newAmount}:${hike.detectedDate}`),
  );

  if (summary.subscriptionCount === 0 && summary.upcomingRenewals30d.length === 0 && visibleHikes.length === 0) {
    return null;
  }

  const warnBg = isLight ? '#FFF9E6' : 'rgba(245, 197, 99, 0.12)';
  const warnBorder = isLight ? '#F7DE9C' : 'rgba(245, 197, 99, 0.35)';
  const warnText = isLight ? '#9A5B00' : '#F5C563';

  return (
    <Card style={{ paddingHorizontal: 16, paddingVertical: 14, borderRadius: 16, gap: 10 }}>
      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 10 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" style={[ui.heading, { fontSize: 15 }]}>
            Subscriptions & Renewals
          </Text>
          <Text style={ui.small}>
            {`${summary.subscriptionCount} active ${summary.subscriptionCount === 1 ? 'subscription' : 'subscriptions'}`}
          </Text>
        </View>
        {summary.subscriptionCount > 0 ? (
          <View style={{ alignItems: 'flex-end' }}>
            <AmountText
              style={[ui.value, { fontSize: 16, color: palette.brand }]}
              value={`${formatCurrency(summary.monthlyTotal, currencySymbol)}/mo`}
            />
            <Text style={[ui.small, { fontSize: 11.5 }]}>
              {`${formatCurrency(summary.annualizedTotal, currencySymbol)}/yr`}
            </Text>
          </View>
        ) : null}
      </View>

      {visibleHikes.length > 0 ? (
        <View style={{ gap: 6 }}>
          {visibleHikes.map(hike => {
            const hikeKey = `${hike.billId}:${hike.newAmount}:${hike.detectedDate}`;
            const pctLabel = hike.percentIncrease !== null ? ` (+${hike.percentIncrease.toFixed(0)}%)` : '';
            return (
              <View
                key={hikeKey}
                accessibilityRole="alert"
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: warnBorder,
                  backgroundColor: warnBg,
                  gap: 6,
                }}
              >
                <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                  <View style={[ui.row, { gap: 6, alignItems: 'center', flex: 1, minWidth: 0 }]}>
                    <AppIcon name="warning" size={14} color={warnText} />
                    <Text numberOfLines={1} style={[ui.small, { color: warnText, fontWeight: '700', flex: 1 }]}>
                      {`Price hike · ${hike.billName}`}
                    </Text>
                  </View>
                  <Text style={[ui.small, { color: palette.neg, fontWeight: '700' }]}>
                    {`+${formatCurrency(hike.delta, currencySymbol)}${pctLabel}`}
                  </Text>
                </View>
                <Text style={[ui.small, { color: palette.text }]}>
                  {`Increased from ${formatCurrency(hike.priorAmount, currencySymbol)} to ${formatCurrency(hike.newAmount, currencySymbol)}`}
                </Text>
                {(onReviewBill || onDismissHike) ? (
                  <View style={[ui.row, { gap: 12, alignItems: 'center' }]}>
                    {onReviewBill ? (
                      <Pressable accessibilityRole="button" onPress={() => onReviewBill(hike.billId)}>
                        <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>Review bill</Text>
                      </Pressable>
                    ) : null}
                    {onDismissHike ? (
                      <Pressable accessibilityRole="button" onPress={() => onDismissHike(hikeKey)}>
                        <Text style={[ui.small, { color: palette.muted, fontWeight: '600' }]}>Dismiss</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {summary.upcomingRenewals30d.length > 0 ? (
        <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: palette.border, paddingTop: 8 }}>
          <Text style={[ui.small, { fontWeight: '700', color: palette.text }]}>
            {`Next 30 days (${summary.upcomingRenewals30d.length})`}
          </Text>
          {summary.upcomingRenewals30d.slice(0, showAll ? undefined : 6).map(item => (
            <View key={`${item.kind}:${item.id}:${item.date}`} style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[ui.small, { color: palette.text, fontWeight: '600' }]}>
                  {item.name}
                </Text>
                <Text style={[ui.small, { fontSize: 11.5 }]}>
                  {`${item.daysUntil === 0 ? 'Due today' : `In ${item.daysUntil}d`} · ${formatShortDate(item.date)}${item.frequency !== 'monthly' ? ` · ${item.frequency}` : ''}`}
                </Text>
              </View>
              <AmountText style={[ui.value, { fontSize: 14 }]} value={formatCurrency(item.amount, currencySymbol)} />
            </View>
          ))}
          {summary.upcomingRenewals30d.length > 6 ? (
            <Pressable accessibilityRole="button" onPress={() => setShowAll(!showAll)}>
              <Text style={[ui.small, { color: palette.text, fontWeight: '700' }]}>{showAll ? 'Show less' : `Show all (${summary.upcomingRenewals30d.length})`}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
});
