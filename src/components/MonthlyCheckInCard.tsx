import { memo, useState } from 'react';
import { AmountText } from './AmountText';
import { AppIcon } from './AppIcon';
import { Card, ui } from './FinancialScreen';
import { Pressable, Text, TextInput, View, useNativeAppearance } from './NativeAppearance';
import type { HouseholdMonthlyCheckInSummary } from '../finance/phase-c';
import { formatCurrency, parseMoneyInput } from '../onboarding-domain';
import { useCapability } from '../entitlements';
import { getCurrency } from '../finance/currencies';
import { moneyFromMajor } from '../finance/money';
import { calculateMonthlyNetSavedMinorUnits } from '../finance/recap';
import type { LedgerTransaction } from '../finance/ledger';
import type { SavingsGoal } from '../finance/cash-accounts';
import type { MonthlyFollowThroughEntry } from '../finance/v5-extensions';

export const MonthlyCheckInCard = memo(function MonthlyCheckInCard({
  summary,
  currencySymbol,
  compact = false,
  onOpenBudget,
  onOpenProgress,
  currentMonth, followThroughEntry, savingsGoals = [], transactions = [], dueBeforeNextPaydayMinorUnits,
  v5Available = false, canEdit = false, onSaveFollowThrough, currencyCode = 'USD',
}: {
  summary: HouseholdMonthlyCheckInSummary;
  currencySymbol: string;
  compact?: boolean;
  onOpenBudget?: () => void;
  onOpenProgress?: () => void;
  currentMonth?: string;
  followThroughEntry?: MonthlyFollowThroughEntry | null;
  savingsGoals?: readonly SavingsGoal[];
  transactions?: readonly LedgerTransaction[];
  dueBeforeNextPaydayMinorUnits?: number | null;
  v5Available?: boolean;
  canEdit?: boolean;
  currencyCode?: string;
  onSaveFollowThrough?: (entry: { goalKind: 'savings_goal'; targetMinorUnits: number; savingsGoalId: string | null } | null) => Promise<void>;
}) {
  const { palette, isLight } = useNativeAppearance();
  const followThroughEnabled = useCapability('monthly_follow_through');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const entry = followThroughEntry?.goalKind === 'savings_goal' ? followThroughEntry : null;
  const scale = 10 ** getCurrency(currencyCode).scale;
  const removedGoal = entry?.savingsGoalId != null && !savingsGoals.some(goal => goal.id === entry.savingsGoalId);
  const netSaved = currentMonth ? calculateMonthlyNetSavedMinorUnits(transactions, currentMonth, entry?.savingsGoalId) : 0;
  const save = async (clear: boolean) => {
    const amount = parseMoneyInput(draft, currencyCode);
    if (!onSaveFollowThrough || (!clear && (amount === null || amount < 0))) return;
    setSaving(true);
    setSaveError(false);
    try {
      await onSaveFollowThrough(clear ? null : { goalKind: 'savings_goal', targetMinorUnits: moneyFromMajor(amount!, currencyCode).minorUnits, savingsGoalId: entry?.savingsGoalId ?? null });
      setEditing(false);
    } catch { setSaveError(true); } finally { setSaving(false); }
  };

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

      {followThroughEnabled && currentMonth && (entry || (v5Available && canEdit && onSaveFollowThrough && !followThroughEntry)) ? (
        <View style={{ gap: 6 }}>
          {editing ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Text style={{ color: palette.muted, fontSize: 12.5, fontWeight: '700' }}>Monthly savings target</Text>
              <TextInput
                accessibilityLabel="Agreed amount"
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={palette.muted}
                value={draft}
                onChangeText={setDraft}
                style={{ color: palette.text, borderWidth: 1, borderColor: palette.border, borderRadius: 8, minWidth: 90, paddingHorizontal: 8, paddingVertical: 5 }}
              />
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save(false)}><Text style={{ color: palette.brand, fontWeight: '700' }}>Save</Text></Pressable>
              {entry ? <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save(true)}><Text style={{ color: palette.brand, fontWeight: '700' }}>Clear</Text></Pressable> : null}
              <Pressable accessibilityRole="button" onPress={() => setEditing(false)}><Text style={{ color: palette.muted, fontWeight: '600' }}>Cancel</Text></Pressable>
              {saveError ? <Text style={{ color: palette.neg, fontSize: 12 }}>Save failed</Text> : null}
            </View>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: entry ? palette.text : palette.muted, fontSize: 13, fontWeight: '600' }}>
                  {entry ? `Agreed ${formatCurrency(entry.targetMinorUnits / scale, currencySymbol)} · Net saved ${formatCurrency(netSaved / scale, currencySymbol)}` : 'Monthly savings target'}
                </Text>
                {removedGoal ? <Text style={{ color: palette.muted, fontSize: 12 }}>{`Goal removed · unavailable${entry?.savingsGoalNameSnapshot ? ` · ${entry.savingsGoalNameSnapshot}` : ''}`}</Text> : null}
              </View>
              {canEdit && v5Available && onSaveFollowThrough && (entry || !followThroughEntry) ? (
                <Pressable accessibilityRole="button" onPress={() => { setDraft(entry ? String(entry.targetMinorUnits / scale) : ''); setSaveError(false); setEditing(true); }}>
                  <Text style={{ color: palette.brand, fontSize: 13, fontWeight: '700' }}>{entry ? 'Edit' : 'Set'}</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </View>
      ) : null}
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
