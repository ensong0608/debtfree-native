import { useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Card } from './FinancialScreen';
import { AccountMark } from './AccountMark';
import { AppIcon } from './AppIcon';
import { Pressable, Text, TextInput, View, useNativeAppearance } from './NativeAppearance';
import { useProgressUiPreferences, useSetTabUiPreferences } from './TabShellContext';
import { formatCurrency, parseMoneyInput } from '../onboarding-domain';
import { useCapability } from '../entitlements';
import type { MonthlyFollowThroughEntry } from '../finance/v5-extensions';
import { getNextMonthString, getPreviousMonthString, type DateOnly } from '../finance/calendar';
import { calculateTransactionBalanceDelta, isPaidOffAccountArchived, type LedgerTransaction } from '../finance/ledger';
import { getCurrency } from '../finance/currencies';
import { moneyFromMajor } from '../finance/money';
import { getScheduledObligationRows } from '../finance/payment-matching';
import {
  calculateMonthlyCycleExtraMinorUnits,
  evaluateMonthlyFollowThrough,
  resolveDefaultRecapMonth,
  resolveFirstTrackedMonth,
  resolveSnapshotAccountPaymentLabel,
  summarizeMonthlyDebtRecap,
  summarizeMonthlyDebtRecapTrend,
} from '../finance/recap';
import type { DebtItem, PayoffStrategy } from '../onboarding-domain';
import type { RecurringBill } from '../finance/recurring-bills';
import type { Milestone } from '../finance/progress';

type MonthlyRecapViewProps = {
  debts: readonly DebtItem[];
  transactions: readonly LedgerTransaction[];
  strategy: PayoffStrategy;
  currencyCode: string;
  currencySymbol: string;
  currentMonth: string;
  today?: DateOnly;
  recurringBills?: readonly RecurringBill[];
  loanBillPairingByDebtId?: Readonly<Record<string, string>>;
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  archivedPaidOffDebtIds?: readonly string[];
  plannedMonthlyPayment?: number;
  plannedMonthlyIncome?: number | null;
  milestones?: readonly Milestone[];
  onOpenAccountTransactions?: (accountId: string, month: string) => void;
  onOpenMonthTransactions?: (month: string) => void;
  onOpenScheduled?: (month: string) => void;
  monthlyFollowThroughByMonth?: Readonly<Record<string, MonthlyFollowThroughEntry>>;
  v5Available?: boolean;
  canEdit?: boolean;
  onSaveFollowThrough?: (month: string, entry: { goalKind: 'debt_extra'; targetMinorUnits: number } | null) => Promise<void>;
};

type SnapshotAccountRow = {
  accountId: string;
  name: string;
  category: DebtItem['category'];
  netReduction: number;
  endingBalance: number;
  paid: number;
  paymentLabel: string | null;
};

type AccountHealthStripState = {
  label: string;
  dots: boolean[];
};

const EMPTY_BILLS: readonly RecurringBill[] = [];
const EMPTY_STRING_LIST: readonly string[] = [];
const EMPTY_RECORD: Readonly<Record<string, string>> = {};
const EMPTY_HISTORY_RECORD: Readonly<Record<string, readonly string[]>> = {};

function formatMonth(month: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00.000Z`));
}

function monthDiff(fromMonth: string, toMonth: string): number {
  const [fy, fm] = fromMonth.split('-').map(Number);
  const [ty, tm] = toMonth.split('-').map(Number);
  return Math.max(0, (ty - fy) * 12 + (tm - fm));
}

function withHexAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function splitCurrencyParts(amount: number, currencySymbol: string): { symbol: string; number: string } {
  const formatted = formatCurrency(Math.abs(amount), currencySymbol);
  if (currencySymbol && formatted.startsWith(currencySymbol)) {
    return { symbol: currencySymbol, number: formatted.slice(currencySymbol.length).trimStart() };
  }
  return { symbol: '', number: formatted };
}

function resolveMilestoneGapLabel(
  accountRows: readonly SnapshotAccountRow[],
  debts: readonly DebtItem[],
  effectiveScope: 'non_mortgage' | 'all',
  currencySymbol: string,
): string | null {
  const debtById = new Map(debts.map(debt => [debt.id, debt]));
  const scopedRows = accountRows.filter(row => effectiveScope === 'all' || row.category !== 'Mortgage');
  const scopedDebts = scopedRows.flatMap(row => {
    const debt = debtById.get(row.accountId);
    return debt ? [{ debt, endingBalance: row.endingBalance }] : [];
  });
  const hasStartingReference = scopedDebts.some(({ debt }) => debt.originalBalance != null && debt.originalBalance > 0);
  if (!hasStartingReference) return null;

  const totalRemaining = scopedDebts.reduce((sum, item) => sum + Math.max(0, item.endingBalance), 0);
  const totalStarting = scopedDebts.reduce(
    (sum, { debt, endingBalance }) => sum + Math.max(0, endingBalance, debt.originalBalance ?? endingBalance),
    0,
  );
  if (totalStarting <= 0) return null;

  const paidPercent = ((totalStarting - totalRemaining) / totalStarting) * 100;
  const target = [25, 50, 75, 100].find(value => paidPercent < value);
  if (target == null) return null;
  const targetRemaining = totalStarting * (1 - target / 100);
  const gap = Math.max(0, Math.round(totalRemaining - targetRemaining));
  if (gap <= 0) return null;

  return `${formatCurrency(gap, currencySymbol)} to ${target}% paid`;
}

export function MonthlyRecapView({
  debts,
  transactions,
  strategy,
  currencyCode,
  currencySymbol,
  currentMonth,
  today,
  recurringBills = EMPTY_BILLS,
  loanBillPairingByDebtId = EMPTY_RECORD,
  historicalBillIdsByDebtId = EMPTY_HISTORY_RECORD,
  archivedPaidOffDebtIds = EMPTY_STRING_LIST,
  plannedMonthlyPayment,
  plannedMonthlyIncome = null,
  onOpenAccountTransactions,
  onOpenMonthTransactions,
  onOpenScheduled,
  monthlyFollowThroughByMonth, v5Available = false, canEdit = false, onSaveFollowThrough,
}: MonthlyRecapViewProps) {
  const { isLight, isInspire, palette } = useNativeAppearance();
  const followThroughEnabled = useCapability('monthly_follow_through');
  const [editingFollowThrough, setEditingFollowThrough] = useState(false);
  const [followThroughDraft, setFollowThroughDraft] = useState('');
  const [savingFollowThrough, setSavingFollowThrough] = useState(false);
  const [followThroughError, setFollowThroughError] = useState(false);
  const progressUi = useProgressUiPreferences();
  const setTabUiPreferences = useSetTabUiPreferences();
  const [localSelectedMonth, setLocalSelectedMonth] = useState<string | null>(null);
  const [paidDownScope, setPaidDownScope] = useState<'non_mortgage' | 'all'>('non_mortgage');
  const selectedMonth = progressUi ? progressUi.snapshotSelectedMonth : localSelectedMonth;
  const setSelectedMonth = (nextMonth: string) => {
    setEditingFollowThrough(false);
    setLocalSelectedMonth(nextMonth);
    setTabUiPreferences?.(current =>
      current.snapshotSelectedMonth === nextMonth ? current : { ...current, snapshotSelectedMonth: nextMonth },
    );
  };

  const firstTrackedMonth = resolveFirstTrackedMonth(transactions, debts, currentMonth, monthlyFollowThroughByMonth);
  const defaultMonth = resolveDefaultRecapMonth(transactions, debts, currentMonth);
  const month = selectedMonth && selectedMonth >= firstTrackedMonth && selectedMonth <= currentMonth
    ? selectedMonth
    : defaultMonth;

  const followThrough = monthlyFollowThroughByMonth?.[month]?.goalKind === 'debt_extra' ? monthlyFollowThroughByMonth[month] : null;
  const cycleExtra = calculateMonthlyCycleExtraMinorUnits(transactions, debts, month, currencyCode);
  const scale = 10 ** getCurrency(currencyCode).scale;
  const saveFollowThrough = async (clear: boolean) => {
    const amount = parseMoneyInput(followThroughDraft, currencyCode);
    if (!onSaveFollowThrough || (!clear && (amount === null || amount < 0))) return;
    setSavingFollowThrough(true);
    setFollowThroughError(false);
    try {
      await onSaveFollowThrough(month, clear ? null : { goalKind: 'debt_extra', targetMinorUnits: moneyFromMajor(amount!, currencyCode).minorUnits });
      setEditingFollowThrough(false);
    } catch { setFollowThroughError(true); } finally { setSavingFollowThrough(false); }
  };

  const recap = useMemo(
    () => summarizeMonthlyDebtRecap({ month, transactions, debts, strategy, currencyCode }),
    [month, transactions, debts, strategy, currencyCode],
  );

  const trend = useMemo(
    () => summarizeMonthlyDebtRecapTrend({ currentMonth, transactions, debts, strategy, currencyCode }),
    [currentMonth, transactions, debts, strategy, currencyCode],
  );

  const visibleTrend = useMemo(() => {
    if (trend.length <= 6) return trend;
    const selectedIndex = trend.findIndex(point => point.month === month);
    const endIdx = selectedIndex < 0
      ? trend.length
      : Math.min(trend.length, Math.max(6, selectedIndex + 1));
    return trend.slice(Math.max(0, endIdx - 6), endIdx);
  }, [trend, month]);

  const maxVisibleExtraPaid = Math.max(0, ...visibleTrend.map(point => point.extraPaid));

  const prevMonth = getPreviousMonthString(month);
  const nextMonth = getNextMonthString(month);
  const hasPrevMonth = month > firstTrackedMonth;
  const hasNextMonth = month < currentMonth;

  const positive = (amount: number) => formatCurrency(amount, currencySymbol);
  const money = (amount: number) => formatCurrency(Math.abs(amount), currencySymbol);
  const negInk = isLight ? '#B91C1C' : '#FCA5A5';
  const progressAccentInk = palette.accentInk;
  const progressAccentFill = palette.brand;
  const mutedDotColor = palette.border;
  const goalAccent = isLight ? '#C27803' : '#F5B84B';
  const goalDivider = isLight ? 'rgba(194, 120, 3, 0.18)' : 'rgba(245, 184, 75, 0.16)';
  const mutedBarColor = isLight ? 'rgba(15, 23, 42, 0.12)' : '#1E2E44';
  const activeMonthBorder = withHexAlpha(palette.brand, isLight ? 0.36 : 0.30);
  const heroBorderColor = !isLight && !isInspire ? '#2B3E59' : palette.cardBorder;

  const goalPercent = useMemo(() => {
    if (plannedMonthlyPayment == null || !Number.isFinite(plannedMonthlyPayment) || plannedMonthlyPayment <= 0) {
      return null;
    }
    return Math.max(0, Math.round((recap.totalDebtPaid / plannedMonthlyPayment) * 100));
  }, [plannedMonthlyPayment, recap.totalDebtPaid]);

  const allScheduledRows = useMemo(() => {
    const asOfDate: DateOnly = today ?? (`${currentMonth}-01` as DateOnly);
    const pastMonths = monthDiff(month, currentMonth);
    const activeDebts = debts.filter(debt => !isPaidOffAccountArchived(debt, archivedPaidOffDebtIds));
    return getScheduledObligationRows({
      debts: activeDebts,
      recurringBills,
      transactions,
      asOfDate,
      currencyCode,
      loanBillPairs: loanBillPairingByDebtId,
      historicalBillIdsByDebtId,
      pastMonths,
    }).filter(row => row.dueCycleMonth === month);
  }, [today, currentMonth, month, debts, archivedPaidOffDebtIds, recurringBills, transactions, currencyCode, loanBillPairingByDebtId, historicalBillIdsByDebtId]);

  const debtScheduledRows = useMemo(() => {
    const linkedBillIds = new Set(Object.values(loanBillPairingByDebtId));
    return allScheduledRows.filter(row => row.kind === 'debt' && row.debt != null || row.kind === 'bill' && row.bill != null && linkedBillIds.has(row.bill.id));
  }, [allScheduledRows, loanBillPairingByDebtId]);

  const scheduledRowByDebtId = useMemo(() => {
    const linkedBillToDebt = new Map(Object.entries(loanBillPairingByDebtId).map(([debtId, billId]) => [billId, debtId]));
    const byDebtId = new Map<string, (typeof debtScheduledRows)[number]>();
    for (const row of debtScheduledRows) {
      const debtId = row.kind === 'debt' && row.debt
        ? row.debt.id
        : row.kind === 'bill' && row.bill ? linkedBillToDebt.get(row.bill.id) : undefined;
      if (debtId && !byDebtId.has(debtId)) byDebtId.set(debtId, row);
    }
    return byDebtId;
  }, [debtScheduledRows, loanBillPairingByDebtId]);

  const healthStrip = useMemo<AccountHealthStripState>(() => {
    const paidCount = allScheduledRows.filter(row => row.state.status === 'paid').length;
    return { label: `${paidCount} of ${allScheduledRows.length} paid so far`, dots: allScheduledRows.slice(0, 8).map(row => row.state.status === 'paid') };
  }, [allScheduledRows]);
  const { accountRows, totalPositivePaydown } = useMemo(() => {
    const scale = getCurrency(currencyCode).scale;
    const divisor = 10 ** scale;
    const breakdownById = new Map(recap.accountBreakdowns.map(item => [item.accountId, item]));
    const afterDeltaMinorByAccount = new Map<string, number>();

    if (month < currentMonth) {
      const debtById = new Map(debts.map(debt => [debt.id, debt]));
      for (const tx of transactions) {
        if (tx.isPending || tx.deletedAt !== null || tx.accountId === null) continue;
        if (tx.date.slice(0, 7) <= month) continue;
        const debt = debtById.get(tx.accountId);
        if (!debt || tx.amount.currency !== currencyCode) continue;
        const delta = calculateTransactionBalanceDelta(tx, debt.category).minorUnits;
        afterDeltaMinorByAccount.set(tx.accountId, (afterDeltaMinorByAccount.get(tx.accountId) ?? 0) + delta);
      }
    }

    const rows: SnapshotAccountRow[] = [];
    for (const debt of debts) {
      const breakdown = breakdownById.get(debt.id);
      const isArchived = isPaidOffAccountArchived(debt, archivedPaidOffDebtIds);
      const currentMinor = moneyFromMajor(Math.max(0, debt.balance), currencyCode).minorUnits;
      const afterDeltaMinor = afterDeltaMinorByAccount.get(debt.id) ?? 0;
      const endingMinor = Math.max(0, currentMinor - afterDeltaMinor);
      const endingBalance = endingMinor / divisor;

      if (isArchived && !breakdown && endingMinor === 0) continue;
      if (endingMinor === 0 && !breakdown && debt.balance <= 0) continue;

      rows.push({
        accountId: debt.id,
        name: debt.name,
        category: debt.category,
        netReduction: breakdown?.netReduction ?? 0,
        endingBalance,
        paid: breakdown?.paid ?? 0,
        paymentLabel: resolveSnapshotAccountPaymentLabel({
          debt,
          month,
          currencyCode,
          currencySymbol,
          confirmedPaid: breakdown?.paid ?? 0,
          scheduledRow: scheduledRowByDebtId.get(debt.id),
        }),
      });
    }

    rows.sort((a, b) => b.netReduction - a.netReduction || b.endingBalance - a.endingBalance || a.name.localeCompare(b.name));

    const positivePaydown = rows.reduce((sum, row) => sum + Math.max(0, row.netReduction), 0);

    return {
      accountRows: rows,
      totalPositivePaydown: positivePaydown,
    };
  }, [debts, transactions, month, currentMonth, currencyCode, currencySymbol, recap.accountBreakdowns, archivedPaidOffDebtIds, scheduledRowByDebtId]);
  const hasMortgage = debts.some(debt => !isPaidOffAccountArchived(debt, archivedPaidOffDebtIds) && debt.category === 'Mortgage');
  const effectiveScope = hasMortgage ? paidDownScope : 'all';
  const paidDownRows = effectiveScope === 'non_mortgage' ? accountRows.filter(row => row.category !== 'Mortgage') : accountRows;
  const heroEndingBalance = paidDownRows.reduce((sum, row) => sum + row.endingBalance, 0);
  const heroDebtBalanceDown = paidDownRows.reduce((sum, row) => sum + row.netReduction, 0);
  const heroStartingBalance = Math.max(0, heroEndingBalance + heroDebtBalanceDown);
  const milestoneGapLabel = useMemo(
    () => resolveMilestoneGapLabel(accountRows, debts, effectiveScope, currencySymbol),
    [accountRows, debts, effectiveScope, currencySymbol],
  );

  const handleOpenMonthTransactions = () => {
    setTabUiPreferences?.(current => ({
      ...current,
      snapshotSelectedMonth: month,
      transactionsSection: 'History',
      transactionsDateFilter: { scope: 'month', value: month },
      transactionsTypeFilters: [],
      transactionsAccountGroups: [],
      transactionsAccountIds: [],
      transactionsSearchQuery: '',
      transactionsSearchOpen: false,
    }));
    if (onOpenMonthTransactions) {
      onOpenMonthTransactions(month);
    } else {
      onOpenAccountTransactions?.('', month);
    }
  };

  const handleOpenAccount = (accountId: string) => {
    const breakdown = recap.accountBreakdowns.find(item => item.accountId === accountId);
    const matched = [...(scheduledRowByDebtId.get(accountId)?.state.confirmedMatch.matchedTransactions ?? [])]
      .sort((a, b) => b.date.localeCompare(a.date));
    const latest = matched[0];
    const hasMonthActivity = Boolean(breakdown?.paid) || transactions.some(tx => tx.accountId === accountId && tx.date.slice(0, 7) === month && !tx.isPending && tx.deletedAt === null);
    const useMatched = latest && (!hasMonthActivity || latest.date.slice(0, 7) !== month);
    const targetMonth = useMatched ? latest.date.slice(0, 7) : month;
    setTabUiPreferences?.(current => ({
      ...current,
      snapshotSelectedMonth: month,
      transactionsSection: 'History',
      transactionsDateFilter: { scope: 'month', value: targetMonth },
      transactionsTypeFilters: [],
      transactionsAccountGroups: [],
      transactionsAccountIds: useMatched && latest.accountId !== accountId ? [] : [`debt:${accountId}`],
      transactionsSearchQuery: '',
      transactionsSearchOpen: false,
    }));
    onOpenAccountTransactions?.(accountId, targetMonth);
  };

  const monthShort = formatMonth(month, { month: 'short' });
  const monthLong = formatMonth(month, { month: 'long', year: 'numeric' });
  const heroLabel = heroDebtBalanceDown < 0 ? 'BALANCE UP' : 'PAID DOWN';
  const heroLabelColor = heroDebtBalanceDown > 0
    ? progressAccentInk
    : heroDebtBalanceDown < 0
      ? negInk
      : palette.muted;
  const heroAmountParts = splitCurrencyParts(heroDebtBalanceDown, currencySymbol);
  const heroAmountColor = heroDebtBalanceDown < 0 ? negInk : palette.text;

  const hasRecordedIncome = recap.takeHomeIncome !== null && recap.takeHomeIncome > 0;
  const hasPlannedIncome = !hasRecordedIncome && plannedMonthlyIncome !== null && plannedMonthlyIncome > 0;
  const incomeLabel = hasRecordedIncome ? 'Income received' : 'Planned income';
  const incomeValue = hasRecordedIncome
    ? positive(recap.takeHomeIncome!)
    : hasPlannedIncome
      ? positive(plannedMonthlyIncome!)
      : '—';
  const incomeExtraRatio = hasRecordedIncome && recap.extraPaidSharePercent !== null && recap.extraPaid > 0
    ? `${recap.extraPaidSharePercent}% to extra`
    : null;

  const ringRadius = 16.5;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringProgress = goalPercent !== null ? Math.max(0, Math.min(100, goalPercent)) / 100 : 0;
  const ringDashOffset = ringCircumference * (1 - ringProgress);

  return (
    <View style={{ gap: 11, paddingBottom: 24 }}>
      {/* 1. Full-width pill month picker */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 46,
          paddingHorizontal: 4,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: palette.cardBorder,
          backgroundColor: palette.surface,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Previous month, ${formatMonth(prevMonth, { month: 'long', year: 'numeric' })}`}
          accessibilityState={{ disabled: !hasPrevMonth }}
          disabled={!hasPrevMonth}
          onPress={() => setSelectedMonth(prevMonth)}
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: hasPrevMonth ? 1 : 0.28 }}
        >
          <AppIcon name="chevronLeft" size={15} color={palette.text} />
        </Pressable>

        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minWidth: 0 }}>
          {hasPrevMonth ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={formatMonth(prevMonth, { month: 'long', year: 'numeric' })}
              onPress={() => setSelectedMonth(prevMonth)}
              style={{ flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center' }}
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
            accessibilityLabel={monthLong}
            style={{
              flex: 1,
              minHeight: 34,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 10,
              borderRadius: 999,
              backgroundColor: palette.selection,
              borderWidth: 1,
              borderColor: activeMonthBorder,
            }}
          >
            <Text numberOfLines={1} style={{ color: progressAccentInk, fontSize: 13.5, fontWeight: '800' }}>
              {monthShort}
            </Text>
          </View>

          {hasNextMonth ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={formatMonth(nextMonth, { month: 'long', year: 'numeric' })}
              onPress={() => setSelectedMonth(nextMonth)}
              style={{ flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center' }}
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
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: hasNextMonth ? 1 : 0.28 }}
        >
          <AppIcon name="chevronRight" size={15} color={palette.text} />
        </Pressable>
      </View>

      {followThroughEnabled && (followThrough || (v5Available && canEdit && onSaveFollowThrough && !monthlyFollowThroughByMonth?.[month])) ? (
        <Card style={{ paddingHorizontal: 14, paddingVertical: 11, gap: 8 }}>
          {editingFollowThrough ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Text style={{ color: palette.muted, fontSize: 12.5, fontWeight: '700' }}>Monthly extra target</Text>
              <TextInput
                accessibilityLabel="Agreed amount"
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={palette.muted}
                value={followThroughDraft}
                onChangeText={setFollowThroughDraft}
                style={{ color: palette.text, borderWidth: 1, borderColor: palette.border, borderRadius: 8, minWidth: 90, paddingHorizontal: 8, paddingVertical: 5 }}
              />
              <Pressable accessibilityRole="button" disabled={savingFollowThrough} onPress={() => void saveFollowThrough(false)}><Text style={{ color: palette.brand, fontWeight: '700' }}>Save</Text></Pressable>
              {followThrough ? <Pressable accessibilityRole="button" disabled={savingFollowThrough} onPress={() => void saveFollowThrough(true)}><Text style={{ color: palette.brand, fontWeight: '700' }}>Clear</Text></Pressable> : null}
              <Pressable accessibilityRole="button" onPress={() => setEditingFollowThrough(false)}><Text style={{ color: palette.muted, fontWeight: '600' }}>Cancel</Text></Pressable>
              {followThroughError ? <Text style={{ color: palette.neg, fontSize: 12 }}>Save failed</Text> : null}
            </View>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <Text style={{ color: followThrough ? palette.text : palette.muted, fontSize: 13, fontWeight: '600', flex: 1 }}>
                {followThrough
                  ? `Agreed ${formatCurrency(followThrough.targetMinorUnits / scale, currencySymbol)} · Cycle extra ${formatCurrency(cycleExtra / scale, currencySymbol)} · ${evaluateMonthlyFollowThrough(followThrough, cycleExtra).replace(/^./, c => c.toUpperCase())}`
                  : 'Monthly extra target'}
              </Text>
              {canEdit && v5Available && onSaveFollowThrough && (followThrough || !monthlyFollowThroughByMonth?.[month]) ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setFollowThroughDraft(followThrough ? String(followThrough.targetMinorUnits / scale) : '');
                    setFollowThroughError(false);
                    setEditingFollowThrough(true);
                  }}
                >
                  <Text style={{ color: palette.brand, fontSize: 13, fontWeight: '700' }}>{followThrough ? 'Edit' : 'Set'}</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </Card>
      ) : null}

      {/* 2. Asymmetric bento: Paid down hero (left) + Extra paid / Income (right) */}
      <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 10 }}>
        {/* Left tall hero card */}
        <View
          style={{
            flex: 1.14,
            minWidth: 0,
            borderRadius: 20,
            borderWidth: 1,
            borderColor: heroBorderColor,
            backgroundColor: palette.surface,
            overflow: 'hidden',
            padding: 15,
            justifyContent: 'space-between',
          }}
        >
          {!isLight && !isInspire ? (
            <Svg
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
              width="100%"
              height="100%"
              preserveAspectRatio="none"
              viewBox="0 0 100 100"
            >
              <Defs>
                <LinearGradient id="snapshotHeroGrad" x1="0%" y1="0%" x2="85%" y2="100%">
                  <Stop offset="0%" stopColor="#142236" stopOpacity="1" />
                  <Stop offset="100%" stopColor={palette.surface} stopOpacity="1" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100" height="100" fill="url(#snapshotHeroGrad)" />
            </Svg>
          ) : null}

          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <Text style={{ fontSize: 10, fontWeight: '800', letterSpacing: 0.65, color: heroLabelColor }}>
                {heroLabel}
              </Text>
              {hasMortgage ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={effectiveScope === 'non_mortgage' ? 'Show all debt' : 'Show cards and loans'}
                  onPress={() => setPaidDownScope(effectiveScope === 'non_mortgage' ? 'all' : 'non_mortgage')}
                  style={{ borderWidth: 1, borderColor: effectiveScope === 'non_mortgage' ? palette.selection : palette.border, backgroundColor: effectiveScope === 'non_mortgage' ? palette.selection : 'transparent', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 4 }}
                >
                  <Text style={{ fontSize: 9, fontWeight: '800', color: effectiveScope === 'non_mortgage' ? palette.selectionInk : palette.muted }}>
                    {effectiveScope === 'non_mortgage' ? 'Cards & Loans' : 'All Debt'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: 5 }}>
              {heroDebtBalanceDown < 0 ? (
                <Text style={{ fontSize: 20, fontWeight: '800', color: heroAmountColor, marginRight: 1 }}>+</Text>
              ) : null}
              {heroAmountParts.symbol ? (
                <Text style={{ fontSize: 20, fontWeight: '800', color: heroAmountColor, opacity: 0.9, marginRight: 1 }}>
                  {heroAmountParts.symbol}
                </Text>
              ) : null}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.72}
                style={{
                  flexShrink: 1,
                  fontSize: 30,
                  fontWeight: '900',
                  letterSpacing: -1,
                  lineHeight: 34,
                  color: heroAmountColor,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {heroAmountParts.number}
              </Text>
            </View>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 11, fontWeight: '700', color: palette.muted, marginTop: 5 }}>
              {formatCurrency(heroStartingBalance, currencySymbol, getCurrency(currencyCode).scale)}{' \u2192 '}<Text style={{ color: progressAccentInk }}>{formatCurrency(heroEndingBalance, currencySymbol, getCurrency(currencyCode).scale)}</Text>
            </Text>
            {milestoneGapLabel ? (
              <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 11, fontWeight: '700', color: goalAccent, marginTop: 5 }}>
                {milestoneGapLabel}
              </Text>
            ) : null}
          </View>

          {goalPercent !== null ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                marginTop: 14,
                paddingTop: 12,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: goalDivider,
              }}
            >
              <Svg width={44} height={44} viewBox="0 0 44 44">
                <Circle cx={22} cy={22} r={ringRadius} fill="none" stroke={mutedBarColor} strokeWidth={5} />
                {ringProgress > 0 ? (
                  <Circle
                    cx={22}
                    cy={22}
                    r={ringRadius}
                    fill="none"
                    stroke={goalAccent}
                    strokeWidth={5}
                    strokeLinecap="round"
                    strokeDasharray={`${ringCircumference} ${ringCircumference}`}
                    strokeDashoffset={ringDashOffset}
                    transform="rotate(-90 22 22)"
                  />
                ) : null}
              </Svg>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={{ fontSize: 15, fontWeight: '900', color: palette.text, fontVariant: ['tabular-nums'] }}
                >
                  {`${goalPercent}%`}
                </Text>
                <Text numberOfLines={1} style={{ fontSize: 10, fontWeight: '700', color: palette.muted, marginTop: 1 }}>
                  {`${monthShort} goal`}
                </Text>
              </View>
            </View>
          ) : null}
        </View>

        {/* Right column: Extra paid + Income */}
        <View style={{ flex: 0.86, minWidth: 0, gap: 10 }}>
          <Card
            style={{
              flex: 1,
              borderRadius: 18,
              borderColor: palette.cardBorder,
              paddingHorizontal: 13,
              paddingVertical: 12,
              justifyContent: 'space-between',
            }}
          >
            <View>
              <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: '700', color: palette.muted }}>
                Extra paid
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                style={{
                  fontSize: 20,
                  fontWeight: '900',
                  color: recap.extraPaid > 0 ? progressAccentInk : palette.text,
                  marginTop: 2,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {recap.extraPaid > 0 ? `+${positive(recap.extraPaid)}` : positive(0)}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 32, marginTop: 10 }}>
              {visibleTrend.map(point => {
                const isSelected = point.month === month;
                const barHeight = point.extraPaid > 0
                  ? Math.max(7, Math.round((point.extraPaid / Math.max(1, maxVisibleExtraPaid)) * 30))
                  : 5;
                return (
                  <Pressable
                    key={point.month}
                    accessibilityRole="button"
                    accessibilityLabel={`${formatMonth(point.month, { month: 'long', year: 'numeric' })}, ${positive(point.extraPaid)} extra paid${isSelected ? ', selected' : ''}`}
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => setSelectedMonth(point.month)}
                    hitSlop={4}
                    style={{ flex: 1, height: 32, justifyContent: 'flex-end' }}
                  >
                    <View
                      style={{
                        width: '100%',
                        height: barHeight,
                        borderRadius: 3,
                        backgroundColor: isSelected ? progressAccentFill : mutedBarColor,
                      }}
                    />
                  </Pressable>
                );
              })}
            </View>
          </Card>

          <Card
            style={{
              borderRadius: 18,
              borderColor: palette.cardBorder,
              paddingHorizontal: 13,
              paddingVertical: 12,
            }}
          >
            <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: '700', color: palette.muted }}>
              {incomeLabel}
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={{
                fontSize: 19,
                fontWeight: '900',
                color: hasRecordedIncome || hasPlannedIncome ? palette.text : palette.muted,
                marginTop: 3,
                fontVariant: ['tabular-nums'],
              }}
            >
              {incomeValue}
            </Text>
            {incomeExtraRatio ? (
              <Text numberOfLines={1} style={{ fontSize: 10, fontWeight: '700', color: palette.muted, marginTop: 2 }}>
                {incomeExtraRatio}
              </Text>
            ) : null}
          </Card>
        </View>
      </View>

      {/* 3. Scheduled obligations */}
      <Pressable accessibilityRole="button" accessibilityLabel="Open scheduled obligations" onPress={() => onOpenScheduled?.(month)}>
        <Card style={{ borderRadius: 15, borderColor: palette.cardBorder, paddingHorizontal: 15, paddingVertical: 10, minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ flex: 1, fontSize: 12, fontWeight: '800', color: palette.text }}>{healthStrip.label}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            {healthStrip.dots.map((paid, index) => (
              <View key={index} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: paid ? progressAccentFill : mutedDotColor }} />
            ))}
          </View>
          <AppIcon name="chevronRight" size={16} color={progressAccentInk} />
        </Card>
      </Pressable>

      {/* 4. Monthly account breakdowns */}
      <Card style={{ borderRadius: 18, borderColor: palette.cardBorder, padding: 14 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            paddingBottom: accountRows.length > 0 ? 12 : 0,
            borderBottomWidth: accountRows.length > 0 ? StyleSheet.hairlineWidth : 0,
            borderBottomColor: palette.border,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View ${monthLong} transactions`}
            onPress={handleOpenMonthTransactions}
            hitSlop={6}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 36, justifyContent: 'center' }}
          >
            <Text numberOfLines={1} style={{ fontSize: 11.5, fontWeight: '800', color: progressAccentInk }}>
              {`${monthShort} Transactions`}
            </Text>
            <AppIcon name="chevronRight" size={13} color={progressAccentInk} />
          </Pressable>
        </View>

        {accountRows.length > 0 ? (
          <View style={{ marginTop: 6 }}>
            {accountRows.map((account, index) => {
              const barPct = account.netReduction > 0 && totalPositivePaydown > 0
                ? Math.max(8, Math.min(100, Math.round((account.netReduction / totalPositivePaydown) * 100)))
                : 0;
              const deltaText = account.netReduction > 0
                ? `-${money(account.netReduction)}`
                : account.netReduction < 0
                  ? `+${money(account.netReduction)}`
                  : positive(0);
              const deltaColor = account.netReduction > 0
                ? progressAccentInk
                : account.netReduction < 0
                  ? negInk
                  : palette.muted;

              return (
                <Pressable
                  key={account.accountId}
                  accessibilityRole="button"
                  accessibilityLabel={`View ${account.name} transactions for ${monthLong}`}
                  onPress={() => handleOpenAccount(account.accountId)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 11,
                    minHeight: 52,
                    paddingVertical: 8,
                    paddingHorizontal: 2,
                    borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                    borderTopColor: palette.border,
                  }}
                >
                  <AccountMark name={account.name} category={account.category} size={34} />

                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontSize: 12.5, fontWeight: '700', color: palette.text }}>
                      {account.name}
                    </Text>
                    <View
                      style={{
                        height: 4,
                        borderRadius: 2,
                        backgroundColor: mutedBarColor,
                        marginTop: 6,
                        overflow: 'hidden',
                      }}
                    >
                      {barPct > 0 ? (
                        <View
                          style={{
                            width: `${barPct}%`,
                            height: '100%',
                            borderRadius: 2,
                            backgroundColor: progressAccentFill,
                          }}
                        />
                      ) : null}
                    </View>
                  </View>

                  <View style={{ alignItems: 'flex-end', marginRight: 2, flexShrink: 0 }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '800', color: deltaColor, fontVariant: ['tabular-nums'] }}>
                      {deltaText}
                    </Text>
                    {account.paymentLabel ? (
                      <Text style={{ fontSize: 10.5, fontWeight: '600', color: palette.muted, marginTop: 2, fontVariant: ['tabular-nums'] }}>
                        {account.paymentLabel}
                      </Text>
                    ) : null}
                  </View>

                  <AppIcon name="chevronRight" size={14} color={palette.muted} />
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </Card>
    </View>
  );
}
