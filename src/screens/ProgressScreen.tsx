import { memo, useEffect, useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, type DimensionValue } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import { AmountText } from '../components/AmountText';
import { MonthlyCheckInCard } from '../components/MonthlyCheckInCard';
import { MonthlyRecapView } from '../components/MonthlyRecapView';
import { calculateHouseholdMonthlyCheckIn } from '../finance/phase-c';
import { AccountMark } from '../components/AccountMark';
import { AppIcon } from '../components/AppIcon';
import { formatShortDate } from '../components/DatePickerModal';
import { Bar, Card, FinancialScreen, ui } from '../components/FinancialScreen';
import { EditableCardStack, type EditableCardItem } from '../components/EditableCardStack';
import { scopedCardLayoutOwnerKey } from '../components/card-layout';
import { InformationButton as InfoButton, useInformationSheet } from '../components/InformationSheet';
import { InspireCornerArt } from '../components/InspireArt';
import { PeriodDateSheet } from '../components/PeriodDateSheet';
import { Pressable, Text, View, appearanceColor, useNativeAppearance } from '../components/NativeAppearance';
import { calculateActualExtraCardPaymentsForMonth, summarizeMonthlyExpenses } from '../finance/budget';
import { currentHouseholdDate, getPreviousMonthString } from '../finance/calendar';
import {
  filterTransactionsForFocus,
  isIncomeConfigured,
  resolveProgressOutflowState,
  summarizeAllBalanceActivity,
  type ProgressOutflowTone,
} from '../finance/focus-scope';
import { calculateTransactionBalanceDelta, isPaidOffAccountArchived, type LedgerTransaction } from '../finance/ledger';
import { addMoney, makeMoney, moneyFromMajor, moneyToMajor } from '../finance/money';
import {
  calculateAccountActivities,
  calculateActivitySummary,
  calculateCreditUtilization,
  calculateMilestones,
  calculateMonthlyCashflowTrends,
  calculateUtilizationAdvisor,
  calculateZeroDebtMilestones,
  filterTransactionsByPeriod,
  recentMonthKeys,
  type ProgressPeriod,
} from '../finance/progress';
import { type RecurringBill } from '../finance/recurring-bills';
import {
  auditLegacyLoanPairings,
  hasUnresolvedLegacyLoanLinks,
  linkedBillByDebtId,
  linkedDebtByBillId,
  type LoanBillPairingMap,
} from '../finance/loan-bill-pairing';
import {
  SAVINGS_GOAL_CATEGORY_LABELS,
  calculateEmergencyFundRunway,
  calculateGoalProjection,
  calculateNetWorth,
  isLiquidCashType,
  type CashAccount,
  type SavingsGoal,
} from '../finance/cash-accounts';
import { formatCurrency, type AdditionalIncomeSource, type DebtItem, type IrregularBillSchedule, type PayoffStrategy } from '../onboarding-domain';
import { loadIncomeExplicitZero, subscribeIncomeExplicitZero } from '../tracking-mode';
import { DEFAULT_TAB_UI_PREFERENCES, useProgressUiPreferences, useSetTabUiPreferences, type TabUiPreferences } from '../components/TabShellContext';

const EMPTY_CASH_ACCOUNTS: CashAccount[] = [];
const EMPTY_SAVINGS_GOALS: SavingsGoal[] = [];
const EMPTY_DEBTS: DebtItem[] = [];
const EMPTY_BILLS: RecurringBill[] = [];
const EMPTY_TRANSACTIONS: LedgerTransaction[] = [];
const EMPTY_MILESTONES: ReturnType<typeof calculateMilestones> = [];
const EMPTY_TRENDS: ReturnType<typeof calculateMonthlyCashflowTrends> = [];
const EMPTY_ACTIVITIES: ReturnType<typeof calculateAccountActivities> = [];
const EMPTY_UTILIZATION: ReturnType<typeof calculateCreditUtilization> = {
  totalLimit: 0,
  totalUsed: 0,
  availableCredit: 0,
  utilizationPercent: 0,
  trackedCardsCount: 0,
  totalCardsCount: 0,
  statusBand: 'unavailable',
};
const EMPTY_RUNWAY: ReturnType<typeof calculateEmergencyFundRunway> = {
  liquidCash: 0,
  monthlyCoreEssentials: 0,
  runwayMonths: null,
  status: 'no_essentials',
};
const EMPTY_ALL_BALANCE_ACTIVITY: ReturnType<typeof summarizeAllBalanceActivity> = {
  totalPayments: 0,
  appliedPrincipal: 0,
  principalStatus: 'unavailable',
  netBalanceChange: 0,
  hasActiveDebt: false,
};

const longMonth = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthOnlyFmt = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
function polarPoint(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy - radius * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, radius: number, startAngleDeg: number, endAngleDeg: number) {
  const start = polarPoint(cx, cy, radius, startAngleDeg);
  const end = polarPoint(cx, cy, radius, endAngleDeg);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const ProgressSpeedometer = memo(function ProgressSpeedometer({ percent, variant = 'paydown', outflowTone }: {
  percent: number;
  variant?: 'paydown' | 'outflow';
  outflowTone?: ProgressOutflowTone | null;
}) {
  const { isLight, isInspire, palette } = useNativeAppearance();
  const { width } = useWindowDimensions();
  const gaugeWidth = Math.min(160, Math.round(width * 0.38));
  const isOutflow = variant === 'outflow';
  const isDebtLedOutflow = isOutflow && outflowTone === 'paydown';
  const maxScale = isOutflow ? 120 : 200;
  const clamped = Math.max(0, Math.min(maxScale, percent));
  const needleAngle = 180 - (clamped / maxScale) * 179.99;
  const cx = 74;
  const cy = 70;
  const radius = 54;
  const tip = polarPoint(cx, cy, 44, needleAngle);
  const left = polarPoint(cx, cy, 4, needleAngle + 90);
  const right = polarPoint(cx, cy, 4, needleAngle - 90);
  const thresholdAngle = isOutflow ? 180 - (100 / maxScale) * 180 : 90;
  const thresholdInner = polarPoint(cx, cy, radius - 7, thresholdAngle);
  const thresholdOuter = polarPoint(cx, cy, radius + 7, thresholdAngle);
  const gradientId = isOutflow ? 'outflowProgressGauge' : 'progressGauge';
  const valueColor = isOutflow
    ? (isDebtLedOutflow ? palette.brand : percent > 100 ? palette.neg : percent >= 75 ? appearanceColor('#F5C563', isLight) : palette.posInk)
    : (percent >= 100 ? palette.posInk : palette.text);

  return (
    <View style={{ width: gaugeWidth, alignItems: 'center', flexShrink: 0 }}>
      <Svg width={gaugeWidth} height={Math.round(gaugeWidth * 0.54)} viewBox="0 0 148 80" accessible={false}>
        <Defs>
          {isOutflow ? (
            <LinearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={148} y2={0}>
              <Stop offset="0%" stopColor="#28BA63" />
              <Stop offset="62%" stopColor="#E99409" />
              <Stop offset="100%" stopColor="#E14942" />
            </LinearGradient>
          ) : (
            <LinearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={148} y2={0}>
              <Stop offset="0%" stopColor="#E99409" />
              <Stop offset="50%" stopColor="#83E75D" />
              <Stop offset="100%" stopColor="#28BA63" />
            </LinearGradient>
          )}
        </Defs>
        {isInspire ? <Path d={describeArc(cx, cy, radius, 180, 0)} fill="none" stroke={palette.graphOutline} strokeWidth={14} strokeLinecap="round" /> : null}
        <Path d={describeArc(cx, cy, radius, 180, 0)} fill="none" stroke={palette.raised} strokeWidth={12} strokeLinecap="round" />
        {isInspire && clamped > 0 ? <Path d={describeArc(cx, cy, radius, 180, needleAngle)} fill="none" stroke={palette.graphOutline} strokeWidth={14} strokeLinecap="round" /> : null}
        {clamped > 0 ? <Path d={describeArc(cx, cy, radius, 180, needleAngle)} fill="none" stroke={isDebtLedOutflow ? palette.brand : `url(#${gradientId})`} strokeWidth={12} strokeLinecap="round" /> : null}
        <Line x1={thresholdInner.x} y1={thresholdInner.y} x2={thresholdOuter.x} y2={thresholdOuter.y} stroke={palette.text} strokeOpacity={0.4} strokeWidth={1.5} strokeDasharray="2 2" />
        <Path d={`M ${left.x} ${left.y} L ${tip.x} ${tip.y} L ${right.x} ${right.y} Z`} fill={palette.text} stroke={isInspire ? palette.graphOutline : 'none'} />
        <Circle cx={cx} cy={cy} r={6} fill={palette.text} />
        <Circle cx={cx} cy={cy} r={2.3} fill={palette.surface} />
      </Svg>
      <View style={[ui.row, { width: '100%', justifyContent: 'space-between', alignItems: 'baseline', marginTop: -3 }]}>
        <Text style={[ui.small, { fontSize: 11, fontWeight: '700' }]}>0%</Text>
        <Text style={[ui.title, { color: valueColor, fontSize: 21, fontWeight: '800' }]}>{`${Math.round(percent)}%`}</Text>
        <Text style={[ui.small, { fontSize: 11, fontWeight: '700' }]}>{isOutflow ? '100%+' : '200%+'}</Text>
      </View>
    </View>
  );
});

function utilizationBadgeColors(statusBand: string, isLight: boolean, mutedColor: string, raisedColor: string, borderColor: string) {
  if (statusBand === 'optimal' || statusBand === 'good') {
    return {
      color: isLight ? '#087D42' : '#98EDC1',
      solidBg: isLight ? '#087D42' : '#157A4B',
      bg: isLight ? 'rgba(8, 125, 66, 0.10)' : 'rgba(152, 237, 193, 0.14)',
      border: isLight ? 'rgba(8, 125, 66, 0.25)' : 'rgba(152, 237, 193, 0.28)',
      barColor: isLight ? '#087D42' : '#76DCB9',
      label: 'Good',
    };
  }
  if (statusBand === 'moderate') {
    return {
      color: isLight ? '#91670A' : '#F59E0B',
      solidBg: isLight ? '#91670A' : '#B4690E',
      bg: isLight ? 'rgba(217, 119, 6, 0.10)' : 'rgba(245, 158, 11, 0.14)',
      border: isLight ? 'rgba(217, 119, 6, 0.28)' : 'rgba(245, 158, 11, 0.30)',
      barColor: isLight ? '#91670A' : '#F59E0B',
      label: 'Watch',
    };
  }
  if (statusBand === 'high') {
    return {
      color: isLight ? '#A82443' : '#F08B78',
      solidBg: isLight ? '#A82443' : '#B91C3C',
      bg: isLight ? 'rgba(220, 38, 38, 0.10)' : 'rgba(240, 139, 120, 0.14)',
      border: isLight ? 'rgba(220, 38, 38, 0.25)' : 'rgba(240, 139, 120, 0.30)',
      barColor: isLight ? '#A82443' : '#F08B78',
      label: 'High',
    };
  }
  return {
    color: mutedColor,
    solidBg: raisedColor,
    bg: raisedColor,
    border: borderColor,
    barColor: mutedColor,
    label: 'Unavailable',
  };
}

function AwardSeal({ earned, size = 68 }: { earned: boolean; size?: number }) {
  const { isLight, palette } = useNativeAppearance();
  const ink = appearanceColor(earned ? '#76DCB9' : '#728078', isLight);
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <Defs>
        <RadialGradient id="award-surface" cx="35%" cy="25%" r="80%">
          <Stop offset="0" stopColor={palette.tint} />
          <Stop offset="1" stopColor={palette.surface} />
        </RadialGradient>
      </Defs>
      <Circle cx="50" cy="50" r="47" fill="url(#award-surface)" stroke={ink} strokeWidth="1" />
      <Circle cx="50" cy="50" r="40" fill="none" stroke={ink} strokeWidth="0.5" opacity={0.5} />
      <Path
        d="M37 27h26v20a13 13 0 0 1-26 0V27ZM37 32H26v8a13 13 0 0 0 12 13M63 32h11v8a13 13 0 0 1-12 13M50 60v15M37 77h26"
        fill="none"
        stroke={ink}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function PaidOffAccounts({ debts, currencySymbol }: { debts: readonly DebtItem[]; currencySymbol: string }) {
  const { palette } = useNativeAppearance();
  if (!debts.length) return null;
  return (
    <Card style={{ padding: 14, gap: 12 }}>
      <InspireCornerArt kind="hero-paid" />
      <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }]}>
        <Text accessibilityRole="header" style={ui.heading}>Paid Off Accounts</Text>
        <View style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 16, backgroundColor: palette.posSoft }}>
          <Text style={{ color: palette.posInk, fontWeight: '700' }}>{debts.length} {debts.length === 1 ? 'account' : 'accounts'}</Text>
        </View>
      </View>
      <View style={[ui.row, { justifyContent: 'space-between', gap: 8 }]}>
        <Text style={ui.small}>Account</Text>
        <Text style={ui.small}>Original balance</Text>
      </View>
      {debts.map(debt => (
        <View key={debt.id} style={[ui.row, { flexWrap: 'wrap', alignItems: 'center', gap: 8 }]}>
          <View style={[ui.row, { flexGrow: 1, flexBasis: 126, alignItems: 'center', gap: 8 }]}>
            <AccountMark name={debt.name} category={debt.category} size={32} />
            <Text style={[ui.heading, { flex: 1, fontSize: 14 }]}>{debt.name}</Text>
          </View>
          <View style={{ alignItems: 'flex-end', marginLeft: 'auto', maxWidth: '100%' }}>
            <AmountText style={[ui.heading, { fontSize: 15 }]} value={debt.originalBalance != null && debt.originalBalance > 0 ? formatCurrency(debt.originalBalance, currencySymbol) : '—'} />
            {debt.balance !== 0 ? <Text style={ui.small}>Balance {formatCurrency(debt.balance, currencySymbol)}</Text> : null}
          </View>
        </View>
      ))}
    </Card>
  );
}

export const ProgressScreen = memo(function ProgressScreen({
  debts,
  cashAccounts = EMPTY_CASH_ACCOUNTS,
  savingsGoals = EMPTY_SAVINGS_GOALS,
  transactions = [],
  recurringBills = [],
  irregularBillScheduleByBillId,
  monthlyIncome = 0,
  primaryIncomeAmount,
  primaryMonthlyIncome,
  additionalIncomes,
  loanBillPairingByDebtId = {},
  historicalBillIdsByDebtId = {},
  financeRecordsVerified = false,
  currencySymbol = '$',
  currencyCode = 'USD',
  plannedMonthlyPayment,
  extraMonthlyPayment,
  archivedPaidOffDebtIds = [],
  strategy,
  householdTimeZone,
  onSettings,
  onSelectDebt,
  onOpenStrategy,
  onSimulateExtra,
  householdMemberCount,
  householdName,
  onOpenBudget,
  onOpenAccountTransactions,
  onOpenMonthTransactions,
  onOpenScheduled,
  cardLayoutOwnerKey,
  hapticsEnabled = true,
}: {
  debts: DebtItem[];
  cashAccounts?: CashAccount[];
  savingsGoals?: SavingsGoal[];
  transactions?: LedgerTransaction[];
  recurringBills?: RecurringBill[];
  irregularBillScheduleByBillId?: Readonly<Record<string, IrregularBillSchedule>>;
  monthlyIncome?: number;
  primaryIncomeAmount?: number | null;
  primaryMonthlyIncome?: number | null;
  additionalIncomes?: readonly AdditionalIncomeSource[] | null;
  loanBillPairingByDebtId?: LoanBillPairingMap;
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  financeRecordsVerified?: boolean;
  currencySymbol?: string;
  currencyCode?: string;
  plannedMonthlyPayment?: number;
  extraMonthlyPayment?: number | null;
  archivedPaidOffDebtIds?: readonly string[];
  strategy?: PayoffStrategy;
  householdTimeZone?: string;
  onSettings: () => void;
  onSelectDebt?: (debtId: string) => void;
  onOpenStrategy?: () => void;
  onSimulateExtra?: (amount: number) => void;
  householdMemberCount?: number;
  householdName?: string;
  onOpenBudget?: () => void;
  onOpenAccountTransactions?: (accountId: string, month: string) => void;
  onOpenMonthTransactions?: (month: string) => void;
  onOpenScheduled?: (month: string) => void;
  cardLayoutOwnerKey?: string;
  hapticsEnabled?: boolean;
}) {
  const { width: viewportWidth, fontScale } = useWindowDimensions();
  const stackUtilization = viewportWidth < 370 || fontScale > 1.15;
  const hasCashAccounts = cashAccounts.length > 0;
  const progressUi = useProgressUiPreferences();
  const shellSetUiPreferences = useSetTabUiPreferences();
  const [localUiPreferences, setLocalUiPreferences] = useState<TabUiPreferences>(DEFAULT_TAB_UI_PREFERENCES);
  const uiPreferences = progressUi ?? localUiPreferences;
  const setUiPreferences = shellSetUiPreferences ?? setLocalUiPreferences;
  const tab = (uiPreferences.progressSection as string) === 'Overview' ? 'Snapshot' : uiPreferences.progressSection;
  const setTab = (value: 'Snapshot' | 'Utilization' | 'Milestones') => setUiPreferences(current => ({ ...current, progressSection: value }));
  const [period, setPeriod] = useState<ProgressPeriod>('current_month');
  const { showInformation: showTarget, informationSheet: targetSheet } = useInformationSheet();
  const [showDate, setShowDate] = useState(false);
  const { isLight, isInspire, palette, trackingMode } = useNativeAppearance();
  const ownerKey = cardLayoutOwnerKey ?? 'local:default';
  const [incomeExplicitZero, setIncomeExplicitZero] = useState(false);
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeIncomeExplicitZero(ownerKey, value => {
      if (active) setIncomeExplicitZero(value);
    });
    void loadIncomeExplicitZero(ownerKey)
      .then(value => {
        if (active) setIncomeExplicitZero(value);
      })
      .catch(() => {
        if (active) setIncomeExplicitZero(false);
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [ownerKey, monthlyIncome, primaryIncomeAmount, primaryMonthlyIncome, additionalIncomes]);
  const recapLoanBillPairing = useMemo(() => linkedBillByDebtId(loanBillPairingByDebtId), [loanBillPairingByDebtId]);
  const incomeConfigured = useMemo(
    () =>
      isIncomeConfigured({
        primaryIncomeAmount,
        primaryMonthlyIncome: primaryMonthlyIncome ?? (monthlyIncome > 0 ? monthlyIncome : 0),
        additionalIncomes,
        incomeExplicitZero,
      }),
    [primaryIncomeAmount, primaryMonthlyIncome, monthlyIncome, additionalIncomes, incomeExplicitZero],
  );

  const today = currentHouseholdDate(householdTimeZone);
  const currentMonth = today.slice(0, 7) as `${number}-${number}`;
  const currentYear = Number(today.slice(0, 4));
  const selectedPeriod = period === 'current_month' ? currentMonth
    : period === 'previous_month' ? getPreviousMonthString(currentMonth) as `${number}-${number}`
    : period;
  const lifetime = selectedPeriod === 'lifetime';
  const selectedDate = useMemo(
    () => (selectedPeriod.length === 7 ? new Date(`${selectedPeriod}-01T12:00:00Z`) : null),
    [selectedPeriod],
  );
  const dateLabel = lifetime ? 'Lifetime' : selectedDate ? longMonth.format(selectedDate) : selectedPeriod;
  const earliestYear = useMemo(
    () => transactions.reduce((earliest, tx) => {
      const year = Number(tx.date.slice(0, 4));
      return tx.deletedAt === null && year >= 1970 ? Math.min(earliest, year) : earliest;
    }, currentYear),
    [transactions, currentYear],
  );

  const {
    overviewDebts,
    overviewDebtById,
    activeProgressDebts,
    overviewTransactions,
    hasPending,
  } = useMemo(() => {
    const overviewDebts = debts.filter(debt => debt.category === 'Credit card' || debt.category === 'Personal loan');
    const overviewDebtById = new Map(overviewDebts.map(debt => [debt.id, debt]));
    const activeProgressDebts = overviewDebts.filter(debt => !isPaidOffAccountArchived(debt, archivedPaidOffDebtIds));
    const overviewTransactions = transactions.filter(
      tx => tx.accountId !== null && overviewDebtById.has(tx.accountId),
    );
    const hasPending = overviewTransactions.some(tx => tx.isPending && tx.deletedAt === null);
    return { overviewDebts, overviewDebtById, activeProgressDebts, overviewTransactions, hasPending };
  }, [debts, archivedPaidOffDebtIds, transactions]);

  const isZeroDebtMode = useMemo(
    () => Boolean(financeRecordsVerified) && debts.every(debt => debt.balance <= 0 || isPaidOffAccountArchived(debt, archivedPaidOffDebtIds)),
    [financeRecordsVerified, debts, archivedPaidOffDebtIds],
  );
  const creditCards = useMemo(
    () => activeProgressDebts.filter(debt => debt.category === 'Credit card'),
    [activeProgressDebts],
  );
  const hideUtilization = trackingMode === 'assets' || (trackingMode === 'all' && creditCards.length === 0);
  const effectiveTab: 'Snapshot' | 'Utilization' | 'Milestones' =
    hideUtilization && tab === 'Utilization' ? 'Snapshot' : tab;
  const isSnapshotTab = effectiveTab === 'Snapshot';
  const isUtilizationTab = effectiveTab === 'Utilization';
  const isMilestonesTab = effectiveTab === 'Milestones';
  const isZeroDebtSnapshot = isSnapshotTab && trackingMode !== 'debt' && isZeroDebtMode;
  const needsLegacySnapshotOverview = isSnapshotTab && isZeroDebtMode;
  const needsMonthlyCheckIn =
    isZeroDebtSnapshot &&
    (monthlyIncome > 0 || transactions.length > 0 || savingsGoals.length > 0 || hasCashAccounts);

  const monthlyCheckIn = useMemo(
    () =>
      needsMonthlyCheckIn
        ? calculateHouseholdMonthlyCheckIn({
            month: currentMonth,
            monthlyIncome,
            transactions,
            debts,
            recurringBills,
            savingsGoals,
            loanBillPairingByDebtId,
            archivedPaidOffDebtIds,
            historicalBillIdsByDebtId,
            memberCount: householdMemberCount,
            householdName,
            currencyCode,
          })
        : null,
    [
      needsMonthlyCheckIn,
      currentMonth,
      monthlyIncome,
      transactions,
      debts,
      recurringBills,
      savingsGoals,
      loanBillPairingByDebtId,
      archivedPaidOffDebtIds,
      historicalBillIdsByDebtId,
      householdMemberCount,
      householdName,
      currencyCode,
    ],
  );

  const summary = useMemo(
    () =>
      needsLegacySnapshotOverview
        ? calculateActivitySummary({
            transactions: overviewTransactions,
            debts: overviewDebts,
            period: selectedPeriod,
            today,
            currencyCode,
          })
        : {
            period: selectedPeriod,
            totalPayments: 0,
            nonMortgagePayments: 0,
            principalReduction: 0,
            newSpending: 0,
            totalInterestAndFees: 0,
            totalAdjustments: 0,
            netBalanceChange: 0,
            debtPaidDown: 0,
            accountsPaidOffCount: null,
            transactionsCount: 0,
          },
    [needsLegacySnapshotOverview, overviewTransactions, overviewDebts, selectedPeriod, today, currencyCode],
  );
  const movementTotal = useMemo(() => {
    if (!needsLegacySnapshotOverview) return 0;
    let totalMinor = 0;
    for (const tx of filterTransactionsByPeriod(overviewTransactions, selectedPeriod, today)) {
      const debt = tx.accountId === null ? undefined : overviewDebtById.get(tx.accountId);
      if (!debt || tx.isPending || tx.amount.currency !== currencyCode) continue;
      totalMinor += calculateTransactionBalanceDelta(tx, debt.category).minorUnits;
    }
    return moneyToMajor(makeMoney(currencyCode, totalMinor));
  }, [needsLegacySnapshotOverview, overviewTransactions, overviewDebtById, selectedPeriod, today, currencyCode]);
  const accountActivities = useMemo(
    () =>
      needsLegacySnapshotOverview
        ? calculateAccountActivities({
            transactions: overviewTransactions,
            debts: activeProgressDebts,
            period: selectedPeriod,
            today,
            currencyCode,
          })
        : EMPTY_ACTIVITIES,
    [needsLegacySnapshotOverview, overviewTransactions, activeProgressDebts, selectedPeriod, today, currencyCode],
  );
  const utilization = useMemo(
    () => (isUtilizationTab ? calculateCreditUtilization(activeProgressDebts, currencyCode) : EMPTY_UTILIZATION),
    [isUtilizationTab, activeProgressDebts, currencyCode],
  );
  const {
    paidOffDebts,
    milestones,
  } = useMemo(() => {
    if (!isMilestonesTab) {
      return { paidOffDebts: EMPTY_DEBTS, milestones: EMPTY_MILESTONES };
    }
    const paidOffDebts = debts.filter(debt => isPaidOffAccountArchived(debt, archivedPaidOffDebtIds));
    const archivedUtilizationDebtIds = paidOffDebts.map(debt => debt.id);
    const milestones = calculateMilestones({
      debts,
      transactions,
      currencyCode,
      excludedUtilizationDebtIds: archivedUtilizationDebtIds,
      archivedPaidOffDebtIds,
    });
    return { paidOffDebts, milestones };
  }, [isMilestonesTab, debts, archivedPaidOffDebtIds, transactions, currencyCode]);

  const fallbackPlanned = activeProgressDebts
    .filter(d => d.balance > 0)
    .reduce((sum, d) => sum + Math.max(0, d.minimumPayment), 0);
  const monthsInPeriod = lifetime ? 0 : selectedDate ? 1
    : Number(selectedPeriod) === currentYear ? Number(currentMonth.slice(5)) : 12;
  const plannedForPeriod = monthsInPeriod * Math.max(0, plannedMonthlyPayment ?? fallbackPlanned);

  const planPaymentsForTarget = summary.totalPayments;
  const gaugePercent =
    lifetime
      ? summary.totalPayments > 0
        ? 100
        : 0
      : plannedForPeriod > 0
      ? Math.round((planPaymentsForTarget / plannedForPeriod) * 100)
      : planPaymentsForTarget > 0
      ? 100
      : 0;

  const planDelta = planPaymentsForTarget - plannedForPeriod;
  const isAhead = plannedForPeriod > 0 && planDelta >= 0;
  const isBehind = plannedForPeriod > 0 && planDelta < 0;

  const statusMeta =
    lifetime
      ? {
          title: 'Lifetime total',
          subtitle: `${summary.transactionsCount} confirmed ${summary.transactionsCount === 1 ? 'entry' : 'entries'}`,
          subtitleAmount: null,
          pill: `${formatCurrency(summary.totalPayments, currencySymbol)} paid`,
          bannerBg: isLight ? '#EDF7F1' : 'rgba(118, 220, 185, 0.12)',
          pillBg: isLight ? '#DCF0E5' : 'rgba(118, 220, 185, 0.2)',
          accent: isLight ? '#087D42' : '#76DCB9',
        }
      : isAhead && gaugePercent >= 120
      ? {
          title: 'Excellent!',
          subtitle: 'above your plan',
          subtitleAmount: planDelta,
          pill: `${gaugePercent - 100}% above target`,
          bannerBg: isLight ? '#EDF7F1' : 'rgba(118, 220, 185, 0.12)',
          pillBg: isLight ? '#DCF0E5' : 'rgba(118, 220, 185, 0.2)',
          accent: isLight ? '#087D42' : '#76DCB9',
        }
      : isAhead
      ? {
          title: 'On target!',
          subtitle: planDelta > 0 ? 'above your plan' : 'Monthly target met',
          subtitleAmount: planDelta > 0 ? planDelta : null,
          pill: `${gaugePercent}% of target`,
          bannerBg: isLight ? '#EDF7F1' : 'rgba(118, 220, 185, 0.12)',
          pillBg: isLight ? '#DCF0E5' : 'rgba(118, 220, 185, 0.2)',
          accent: isLight ? '#087D42' : '#76DCB9',
        }
      : isBehind && gaugePercent >= 60
      ? {
          title: 'In progress',
          subtitle: 'left to reach plan',
          subtitleAmount: Math.abs(planDelta),
          pill: `${gaugePercent}% of target`,
          bannerBg: isLight ? '#EBF3FA' : 'rgba(96, 165, 250, 0.12)',
          pillBg: isLight ? '#DCEAF7' : 'rgba(96, 165, 250, 0.2)',
          accent: palette.brand,
        }
      : {
          title: 'Getting started',
          subtitle: plannedForPeriod > 0 ? 'left to reach plan' : 'Record payments to track progress',
          subtitleAmount: plannedForPeriod > 0 ? Math.abs(planDelta) : null,
          pill: plannedForPeriod > 0 ? `${gaugePercent}% of target` : 'No payment target',
          bannerBg: isLight ? '#FFF8E8' : 'rgba(245, 197, 99, 0.12)',
          pillBg: isLight ? '#FBECC8' : 'rgba(245, 197, 99, 0.2)',
          accent: appearanceColor('#F5C563', isLight),
        };

  const currentGoal = milestones.find(item => item.id === 'credit_util_30');
  // The Utilization pane is computed lazily. Use the milestone's own verification state here.
  const creditGoalLabel = currentGoal?.status === 'locked'
    ? creditCards.some(card => (card.creditLimit ?? 0) > 0) ? 'Balance changes pending' : 'Credit limits missing'
    : currentGoal?.status === 'completed' ? 'Within target · current state' : 'Above target · current state';
  const recorded = useMemo(
    () => milestones.filter(item => item.id !== 'credit_util_30' && item.status !== 'locked'),
    [milestones],
  );
  const trendMonths = useMemo(() => recentMonthKeys(currentMonth, 4), [currentMonth]);
  const needsDebtZeroMilestones = isMilestonesTab && trackingMode === 'debt' && isZeroDebtMode;
  const needsCashflowTrends = needsDebtZeroMilestones || needsLegacySnapshotOverview;
  const cashflowTrends = useMemo(
    () =>
      needsCashflowTrends
        ? calculateMonthlyCashflowTrends({
            months: trendMonths,
            monthlyIncome,
            transactions,
            debts,
            recurringBills,
            loanBillPairingByDebtId,
            archivedPaidOffDebtIds,
            historicalBillIdsByDebtId,
            currencyCode,
          })
        : EMPTY_TRENDS,
    [needsCashflowTrends, trendMonths, monthlyIncome, transactions, debts, recurringBills, loanBillPairingByDebtId, archivedPaidOffDebtIds, historicalBillIdsByDebtId, currencyCode],
  );
  const zeroDebtMilestones = useMemo(
    () =>
      needsDebtZeroMilestones
        ? calculateZeroDebtMilestones({
            trends: cashflowTrends,
            transactions,
            recurringBills,
            monthlyIncome,
            currentMonth,
          })
        : EMPTY_MILESTONES,
    [needsDebtZeroMilestones, cashflowTrends, transactions, recurringBills, monthlyIncome, currentMonth],
  );
  const activeMonthTrend = cashflowTrends.find(point => point.month === (selectedDate ? selectedPeriod : currentMonth))
    ?? cashflowTrends[cashflowTrends.length - 1];
  const trendMaxAmount = useMemo(
    () => Math.max(1, ...cashflowTrends.flatMap(point => [point.income, point.spending])),
    [cashflowTrends],
  );
  const displayedPathMilestones = useMemo(() => {
    if (!isMilestonesTab) return EMPTY_MILESTONES;
    if (!isZeroDebtMode) return recorded;
    const completedDebtMilestones = recorded.filter(item => item.status === 'completed');
    return [...zeroDebtMilestones, ...completedDebtMilestones];
  }, [isMilestonesTab, isZeroDebtMode, recorded, zeroDebtMilestones]);
  const earnedCount = displayedPathMilestones.filter(item => item.status === 'completed').length;
  const inProgressCount = isZeroDebtMode
    ? displayedPathMilestones.filter(item => item.status === 'in_progress').length
    : milestones.filter(item => item.status === 'in_progress').length;
  const lockedHistory = milestones.filter(item => item.id !== 'credit_util_30' && item.status === 'locked');
  const lockedCount = isZeroDebtMode
    ? displayedPathMilestones.filter(item => item.status === 'locked').length
    : milestones.filter(item => item.status === 'locked').length;
  const nextUnlock = displayedPathMilestones.find(item => item.status === 'in_progress');
  const titleFor = (item: typeof milestones[number]) =>
    item.id === 'first_1000' ? 'First ' + formatCurrency(item.targetValue, currencySymbol) + ' paydown' : item.title;
  const milestoneProgress = (item: typeof milestones[number]) => {
    if (item.status === 'locked') return 'Unavailable';
    if (item.id.startsWith('progress_')) return `${item.currentValue}% reduced · ${item.targetValue}% target`;
    if (item.id === 'first_debt_cleared') return 'No payoff recorded';
    return item.id === 'first_payment' ? 'No payment recorded' : item.description;
  };

  useEffect(() => {
    if ((uiPreferences.progressSection as string) === 'Overview') {
      setUiPreferences(current => ({ ...current, progressSection: 'Snapshot' }));
      return;
    }
    if (hideUtilization && tab === 'Utilization') {
      setUiPreferences(current => ({ ...current, progressSection: 'Snapshot' }));
    }
  }, [hideUtilization, tab, setUiPreferences, uiPreferences.progressSection]);

  const needsNonDebtMilestones = isMilestonesTab && trackingMode !== 'debt';
  const needsScopedProgress = isZeroDebtSnapshot || needsNonDebtMilestones;

  const scopedAssetsBills = useMemo(() => {
    if (!needsScopedProgress || trackingMode !== 'assets') return EMPTY_BILLS;
    const excludedBillIds = new Set<string>();
    for (const bill of recurringBills) {
      if (bill.paymentMethod === 'credit') excludedBillIds.add(bill.id);
    }
    for (const billId of Object.keys(linkedDebtByBillId(loanBillPairingByDebtId))) {
      excludedBillIds.add(billId);
    }
    for (const aliasIds of Object.values(historicalBillIdsByDebtId)) {
      for (const billId of aliasIds) excludedBillIds.add(billId);
    }
    const audit = auditLegacyLoanPairings({ debts, recurringBills, pairings: loanBillPairingByDebtId, currencyCode });
    for (const div of audit.divergentLinks) excludedBillIds.add(div.bill.id);
    for (const inv of audit.invalidLinks) {
      if (inv.billId) excludedBillIds.add(inv.billId);
      if (inv.bill?.id) excludedBillIds.add(inv.bill.id);
    }
    return recurringBills.filter(bill => !excludedBillIds.has(bill.id));
  }, [needsScopedProgress, trackingMode, debts, recurringBills, loanBillPairingByDebtId, historicalBillIdsByDebtId, currencyCode]);

  const scopedProgressTransactions = useMemo(
    () =>
      needsScopedProgress
        ? filterTransactionsForFocus(transactions, trackingMode, {
            debts,
            archivedPaidOffDebtIds,
            recurringBills,
            loanBillPairingByDebtId,
            historicalBillIdsByDebtId,
            currencyCode,
          })
        : EMPTY_TRANSACTIONS,
    [needsScopedProgress, transactions, trackingMode, debts, archivedPaidOffDebtIds, recurringBills, loanBillPairingByDebtId, historicalBillIdsByDebtId, currencyCode],
  );
  const scopedProgressBills = useMemo(
    () => (trackingMode === 'assets' ? scopedAssetsBills : recurringBills),
    [trackingMode, scopedAssetsBills, recurringBills],
  );
  const scopedProgressDebts = useMemo(
    () => (trackingMode === 'assets' ? EMPTY_DEBTS : debts),
    [trackingMode, debts],
  );

  const outflowPeriod: 'month' | 'year' | 'lifetime' = lifetime ? 'lifetime' : selectedDate ? 'month' : 'year';
  const periodExpense = useMemo(() => {
    if (!isZeroDebtSnapshot) return { cashOutflow: 0, debtPayments: 0 };
    const summarizeMonth = (month: string) =>
      summarizeMonthlyExpenses({
        month,
        currencyCode,
        bucketByCycleMonth: false,
        transactions: scopedProgressTransactions,
        debts: scopedProgressDebts,
        recurringBills: scopedProgressBills,
        loanBillPairingByDebtId,
        archivedPaidOffDebtIds,
        historicalBillIdsByDebtId,
      });
    if (outflowPeriod === 'month') {
      const { cashOutflow, totalDebtPayments } = summarizeMonth(selectedPeriod);
      return { cashOutflow, debtPayments: totalDebtPayments };
    }
    const months = new Set<string>();
    for (const tx of scopedProgressTransactions) {
      if (tx.deletedAt !== null || tx.isPending || tx.date.length < 7) continue;
      if (outflowPeriod === 'year' && !tx.date.startsWith(`${selectedPeriod}-`)) continue;
      months.add(tx.date.slice(0, 7));
    }
    let total = makeMoney(currencyCode, 0);
    for (const month of months) {
      total = addMoney(total, moneyFromMajor(summarizeMonth(month).cashOutflow, currencyCode));
    }
    return { cashOutflow: moneyToMajor(total), debtPayments: 0 };
  }, [
    isZeroDebtSnapshot,
    outflowPeriod,
    selectedPeriod,
    currencyCode,
    scopedProgressTransactions,
    scopedProgressDebts,
    scopedProgressBills,
    loanBillPairingByDebtId,
    archivedPaidOffDebtIds,
    historicalBillIdsByDebtId,
  ]);

  const outflowState = useMemo(
    () =>
      resolveProgressOutflowState({
        period: outflowPeriod,
        plannedMonthlyIncome: monthlyIncome,
        incomeConfigured,
        cashOutflow: periodExpense.cashOutflow,
        debtPayments: periodExpense.debtPayments,
        currencyCode,
      }),
    [outflowPeriod, monthlyIncome, incomeConfigured, periodExpense, currencyCode],
  );

  const extraDebtPayments = useMemo(() => {
    if (!isZeroDebtSnapshot || outflowPeriod !== 'month' || periodExpense.debtPayments <= 0) return 0;
    return Math.min(periodExpense.debtPayments, calculateActualExtraCardPaymentsForMonth({
      month: selectedPeriod,
      debts: scopedProgressDebts,
      transactions: scopedProgressTransactions,
      currencyCode,
      bucketByPostingMonth: true,
    }));
  }, [isZeroDebtSnapshot, outflowPeriod, selectedPeriod, periodExpense.debtPayments, scopedProgressDebts, scopedProgressTransactions, currencyCode]);

  const scopedTrends = useMemo(
    () =>
      needsScopedProgress
        ? calculateMonthlyCashflowTrends({
            months: trendMonths,
            monthlyIncome: incomeConfigured ? monthlyIncome : 0,
            bucketByCycleMonth: false,
            transactions: scopedProgressTransactions,
            debts: scopedProgressDebts,
            recurringBills: scopedProgressBills,
            loanBillPairingByDebtId,
            archivedPaidOffDebtIds,
            historicalBillIdsByDebtId,
            currencyCode,
          })
        : EMPTY_TRENDS,
    [
      needsScopedProgress,
      trendMonths,
      incomeConfigured,
      monthlyIncome,
      scopedProgressTransactions,
      scopedProgressDebts,
      scopedProgressBills,
      loanBillPairingByDebtId,
      archivedPaidOffDebtIds,
      historicalBillIdsByDebtId,
      currencyCode,
    ],
  );
  const eligibleScopedTrends = useMemo(
    () => scopedTrends.filter(point => point.totalOutflow > 0),
    [scopedTrends],
  );
  const scopedTrendMaxAmount = useMemo(
    () => Math.max(1, ...eligibleScopedTrends.flatMap(point => [point.income, point.totalOutflow])),
    [eligibleScopedTrends],
  );

  const hasLiquidCashAccount = useMemo(
    () => cashAccounts.some(account => isLiquidCashType(account.accountType)),
    [cashAccounts],
  );
  const needsScopedRunway = isZeroDebtSnapshot && hasLiquidCashAccount;
  const hasRunwayPairingIssue = useMemo(
    () =>
      needsScopedRunway &&
      trackingMode === 'all' &&
      hasUnresolvedLegacyLoanLinks(
        auditLegacyLoanPairings({ debts, recurringBills, pairings: loanBillPairingByDebtId, currencyCode }),
      ),
    [needsScopedRunway, trackingMode, debts, recurringBills, loanBillPairingByDebtId, currencyCode],
  );
  const scopedRunway = useMemo(
    () =>
      needsScopedRunway
        ? calculateEmergencyFundRunway({
            cashAccounts,
            recurringBills: scopedProgressBills,
            debts: scopedProgressDebts,
            loanBillPairingByDebtId,
            archivedPaidOffDebtIds,
            irregularBillScheduleByBillId,
            currencyCode,
          })
        : EMPTY_RUNWAY,
    [
      needsScopedRunway,
      cashAccounts,
      scopedProgressBills,
      scopedProgressDebts,
      loanBillPairingByDebtId,
      archivedPaidOffDebtIds,
      irregularBillScheduleByBillId,
      currencyCode,
    ],
  );

  const allHasPending = useMemo(() => {
    if (trackingMode !== 'all') return false;
    const trackedDebtIds = new Set(
      debts
        .filter(
          debt =>
            debt.category === 'Credit card' ||
            debt.category === 'Personal loan' ||
            debt.category === 'Auto loan' ||
            debt.category === 'Mortgage',
        )
        .map(debt => debt.id),
    );
    return transactions.some(
      tx => tx.isPending && tx.deletedAt === null && tx.accountId !== null && trackedDebtIds.has(tx.accountId),
    );
  }, [trackingMode, debts, transactions]);

  const needsAllBalanceActivity = isZeroDebtSnapshot && trackingMode === 'all';
  const {
    allActiveBalanceDebts,
    allAccountActivities,
    allBalanceActivity,
  } = useMemo(() => {
    if (!needsAllBalanceActivity) {
      return {
        allActiveBalanceDebts: EMPTY_DEBTS,
        allAccountActivities: EMPTY_ACTIVITIES,
        allBalanceActivity: EMPTY_ALL_BALANCE_ACTIVITY,
      };
    }
    const nextDebts = debts.filter(
      debt =>
        debt.category === 'Credit card' ||
        debt.category === 'Personal loan' ||
        debt.category === 'Auto loan' ||
        debt.category === 'Mortgage',
    );
    const nextDebtIds = new Set(nextDebts.map(debt => debt.id));
    const nextActive = nextDebts.filter(debt => !isPaidOffAccountArchived(debt, archivedPaidOffDebtIds));
    const nextTxs = transactions.filter(tx => tx.accountId !== null && nextDebtIds.has(tx.accountId));
    const nextActivities = calculateAccountActivities({
      transactions: nextTxs,
      debts: nextActive,
      period: selectedPeriod,
      today,
      currencyCode,
    });
    const periodFilteredTxs = selectedDate ? nextTxs : filterTransactionsByPeriod(nextTxs, selectedPeriod, today);
    const nextSummary = summarizeAllBalanceActivity({
      month: selectedDate ? selectedPeriod : 'lifetime',
      transactions: periodFilteredTxs,
      debts: nextDebts,
      archivedPaidOffDebtIds,
      currencyCode,
    });
    return {
      allActiveBalanceDebts: nextActive,
      allAccountActivities: nextActivities,
      allBalanceActivity: nextSummary,
    };
  }, [needsAllBalanceActivity, debts, archivedPaidOffDebtIds, transactions, selectedPeriod, selectedDate, today, currencyCode]);

  const activeSavingsGoals = useMemo(
    () => (isMilestonesTab ? savingsGoals.filter(goal => goal.active) : EMPTY_SAVINGS_GOALS),
    [isMilestonesTab, savingsGoals],
  );
  const nonDebtMilestones = useMemo(() => {
    if (!needsNonDebtMilestones) return EMPTY_MILESTONES;
    const verifiedZero = calculateZeroDebtMilestones({
      trends: scopedTrends,
      transactions: scopedProgressTransactions,
      recurringBills: scopedProgressBills,
      monthlyIncome: incomeConfigured ? monthlyIncome : 0,
      currentMonth,
    }).filter(item => item.id === 'first_budget_month');
    if (trackingMode === 'assets') {
      return verifiedZero;
    }
    const debtItems = isZeroDebtMode ? recorded.filter(item => item.status === 'completed') : recorded;
    return debts.length > 0 || debtItems.some(item => item.status === 'completed')
      ? [...verifiedZero, ...debtItems]
      : verifiedZero;
  }, [
    needsNonDebtMilestones,
    scopedTrends,
    scopedProgressTransactions,
    scopedProgressBills,
    incomeConfigured,
    monthlyIncome,
    currentMonth,
    trackingMode,
    isZeroDebtMode,
    recorded,
    debts.length,
  ]);
  const effectivePathMilestones = trackingMode === 'debt' ? displayedPathMilestones : nonDebtMilestones;
  const effectiveEarnedCount = effectivePathMilestones.filter(item => item.status === 'completed').length;
  const effectiveInProgressCount =
    trackingMode === 'debt'
      ? inProgressCount
      : effectivePathMilestones.filter(item => item.status === 'in_progress').length;
  const effectiveLockedCount =
    trackingMode === 'debt'
      ? lockedCount
      : trackingMode === 'assets'
        ? effectivePathMilestones.filter(item => item.status === 'locked').length
        : effectivePathMilestones.filter(item => item.status === 'locked').length +
          (debts.length > 0 ? lockedHistory.length : 0);
  const effectiveNextUnlock = effectivePathMilestones.find(item => item.status === 'in_progress');
  const pathRows = effectivePathMilestones.filter(item => !item.id.startsWith('progress_') || item.status === 'completed');
  const progressTargets = milestones.filter(item => item.id.startsWith('progress_'));
  const otherLocked = lockedHistory.filter(item => !item.id.startsWith('progress_'));
  const balancePending = lockedHistory.length > 0 && transactions.some(tx => tx.isPending && tx.deletedAt === null && tx.accountId !== null);
  const progressReference = progressTargets.find(item => item.status !== 'locked');
  const targetLabel = balancePending ? 'Changes pending'
    : !progressReference ? (debts.some(debt => (debt.originalBalance ?? 0) > 0) ? 'History incomplete' : 'Starting balance missing')
    : `${progressReference.currentValue}% reduced`;
  const nextTarget = progressTargets.find(item => item.status === 'in_progress');
  const payoffTargets = isMilestonesTab && trackingMode !== 'assets' && debts.length > 0 && (progressTargets.length > 0 || otherLocked.length > 0) ? (
    <Card style={{ gap: 12, padding: 14, borderRadius: 16 }}>
      <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }]}>
        <Text accessibilityRole="header" style={ui.heading}>Payoff milestones</Text>
        <Text style={[ui.small, { fontWeight: '600' }]}>{targetLabel}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {progressTargets.map(item => {
          const met = item.status === 'completed';
          const next = item === nextTarget;
          const label = met ? 'Met' : next ? 'Next' : item.status === 'locked' ? 'Unverified' : 'Target';
          const ink = met ? palette.posInk : next ? palette.accentInk : palette.muted;
          return (
            <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.title}, ${label}`}
              onPress={() => showTarget(item.title, item.description)}
              style={{ flexGrow: 1, flexBasis: item.status === 'locked' || stackUtilization ? '45%' : 60, minHeight: 48, alignItems: 'center', justifyContent: 'center',
                gap: 4, paddingVertical: 9, borderRadius: 12, borderWidth: 1, borderColor: next ? palette.accentInk : palette.cardBorder,
                backgroundColor: met ? palette.posSoft : next ? palette.selection : palette.raised }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: met || next ? ink : palette.text }}>{item.targetValue}%</Text>
              <View style={[ui.row, { alignItems: 'center', gap: 2 }]}>
                <AppIcon name={met ? 'check' : next ? 'flag' : 'info'} size={12} color={ink} />
                <Text style={{ color: ink, fontSize: 11, fontWeight: '600' }}>{label}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      {otherLocked.map(item => (
        <View key={item.id} style={[ui.row, { gap: 6 }]}>
          <Text style={[ui.text, { flex: 1 }]}>{item.title}</Text>
          <InfoButton label={item.title} detail={item.description} />
        </View>
      ))}
    </Card>
  ) : null;
  const advisor = useMemo(
    () => (isUtilizationTab ? calculateUtilizationAdvisor(creditCards, currencyCode) : null),
    [isUtilizationTab, creditCards, currencyCode],
  );
  const utilTargetCap = utilization.totalLimit * 0.3;
  const toReach30 = Math.max(0, utilization.totalUsed - utilTargetCap);
  const overallUtilStatus =
    utilization.statusBand === 'optimal' || utilization.statusBand === 'good'
      ? 'Healthy'
      : utilization.statusBand === 'moderate'
      ? 'Watch'
      : utilization.statusBand === 'high'
      ? 'High'
      : 'Unavailable';
  const usedArcColor = utilizationBadgeColors(utilization.statusBand, isLight, palette.muted, palette.raised, palette.border).barColor;
  const availTrackColor = palette.raised;
  const donutCircumference = 2 * Math.PI * 55;
  const donutPercent = Math.max(0, Math.min(100, utilization.utilizationPercent));

  const effectiveHasPending =
    trackingMode === 'assets'
      ? false
      : trackingMode === 'all'
        ? allHasPending
        : hasPending;

  const pendingNotice = effectiveHasPending ? (
    <View style={ui.row}>
      <Text style={[ui.small, { color: appearanceColor('#F5C563', isLight), flex: 1 }]}>
        Balances provisional - payments pending
      </Text>
      <InfoButton
        label="Pending changes"
        detail="Displayed balances are provisional while debt changes await confirmation. Unconfirmed payments are excluded from recorded activity and payment milestones."
      />
    </View>
  ) : null;

  return (
    <>
    <FinancialScreen
      title="Progress"
      segments={hideUtilization ? ['Snapshot', 'Milestones'] : ['Snapshot', 'Utilization', 'Milestones']}
      selected={hideUtilization && tab === 'Utilization' ? 'Snapshot' : tab}
      onSelect={value => setTab(value === 'Utilization' || value === 'Milestones' ? value : 'Snapshot')}
      onSettings={onSettings}
      renderSegment={segment => (
        <>
          {pendingNotice}
          {segment === 'Snapshot' ? (() => {
            if (trackingMode !== 'debt' && isZeroDebtMode) {
              const isMonthPeriod = outflowPeriod === 'month';
              const marginValue = outflowState.planMargin ?? 0;
              const showDebtPaid = periodExpense.debtPayments > 0;
              const marginColor = !incomeConfigured || outflowState.tone === 'paydown'
                ? palette.muted
                : marginValue > 0
                  ? palette.posInk
                  : marginValue === 0
                    ? appearanceColor('#F5C563', isLight)
                    : palette.neg;
              const marginStatusLabel = !incomeConfigured
                ? 'No income'
                : marginValue > 0
                  ? 'Available'
                  : marginValue === 0
                    ? 'Tight'
                    : 'Over plan';
              const signedMarginText = !incomeConfigured
                ? 'Not set'
                : `${marginValue >= 0 ? '+' : '-'}${formatCurrency(Math.abs(marginValue), currencySymbol)}`;

              const v21OverviewCards: EditableCardItem[] = [
                {
                  id: 'overview_hero',
                  title: 'Cashflow',
                  canHide: false,
                  render: () => (
                    <Card style={{ padding: 14, borderRadius: 20, gap: 12 }}>
                      <InspireCornerArt kind="hero-overview" borderRadius={20} />
                      <View style={[ui.row, { justifyContent: 'space-between', gap: 8 }]}>
                        <Text accessibilityRole="header" style={{ color: palette.text, fontSize: 14, fontWeight: '800', letterSpacing: 0.5 }}>CASHFLOW</Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Date, ${dateLabel}`}
                          accessibilityState={{ expanded: showDate }}
                          onPress={() => setShowDate(true)}
                          hitSlop={5}
                          style={[ui.row, { minHeight: 34, borderRadius: 22, paddingHorizontal: 12, gap: 8, backgroundColor: palette.raised, borderColor: palette.cardBorder, borderWidth: isInspire ? 1.5 : 1 }]}
                        >
                          <Text style={[ui.small, { color: palette.text, fontWeight: '700' }]}>{dateLabel}</Text>
                          <AppIcon name="chevronDown" size={12} color={palette.text} />
                        </Pressable>
                      </View>
                      {isMonthPeriod ? (
                        <>
                          <View style={{ paddingVertical: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                              <View style={[ui.row, { gap: 5, alignItems: 'center' }]}>
                                {showDebtPaid ? <AppIcon name="check" size={15} color={palette.posInk} /> : null}
                                <Text style={[ui.small, { flexShrink: 1, fontWeight: '700', color: showDebtPaid ? palette.posInk : palette.muted }]}>
                                  {extraDebtPayments > 0 ? 'Extra Debt Paid' : showDebtPaid ? 'Debt Paid' : 'Plan Margin'}
                                </Text>
                              </View>
                              <AmountText
                                style={[ui.title, { fontSize: 28, fontWeight: '800', letterSpacing: -0.5, color: showDebtPaid ? palette.posInk : marginColor }]}
                                value={showDebtPaid ? formatCurrency(extraDebtPayments || periodExpense.debtPayments, currencySymbol) : signedMarginText}
                              />
                            </View>
                            {outflowState.outflowPercent !== null ? (
                              <ProgressSpeedometer percent={outflowState.outflowPercent} variant="outflow" outflowTone={outflowState.tone} />
                            ) : null}
                          </View>
                          <View style={[ui.row, { gap: 8, alignItems: 'stretch' }]}>
                            {[
                              {
                                label: 'Planned',
                                value: incomeConfigured ? formatCurrency(monthlyIncome, currencySymbol) : 'Not set',
                                color: incomeConfigured ? palette.text : palette.muted,
                              },
                              {
                                label: 'Outflow',
                                value: formatCurrency(outflowState.recordedOutflow, currencySymbol),
                                color: palette.text,
                              },
                              {
                                label: showDebtPaid ? (incomeConfigured && marginValue < 0 ? 'Over Plan' : 'Plan Margin') : 'Status',
                                value: showDebtPaid ? (incomeConfigured && marginValue < 0 ? formatCurrency(Math.abs(marginValue), currencySymbol) : signedMarginText) : marginStatusLabel,
                                color: marginColor,
                              },
                            ].map(metric => (
                              <View key={metric.label} style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                <Text style={[ui.small, { fontWeight: '700' }]}>{metric.label}</Text>
                                <AmountText style={[ui.heading, { color: metric.color, fontSize: 15.5, fontWeight: '800' }]} value={metric.value} />
                              </View>
                            ))}
                          </View>
                        </>
                      ) : (
                        <View style={{ paddingVertical: 4, gap: 4 }}>
                          <Text style={[ui.small, { fontWeight: '700' }]}>Recorded Outflow</Text>
                          <AmountText
                            style={[ui.title, { fontSize: 28, fontWeight: '800', letterSpacing: -0.5, color: palette.text }]}
                            value={formatCurrency(outflowState.recordedOutflow, currencySymbol)}
                          />
                          <Text style={ui.small}>
                            {trackingMode === 'assets' ? 'Debit cash outflow' : 'Total cash outflow'}
                          </Text>
                        </View>
                      )}
                    </Card>
                  ),
                },
                ...(incomeConfigured && monthlyIncome > 0 && eligibleScopedTrends.length > 0
                  ? [
                      {
                        id: 'current_plan_vs_outflow',
                        title: 'Current Plan vs Outflow',
                        render: () => (
                          <Card style={{ padding: 14, gap: 10 }}>
                            <View style={{ gap: 4 }}>
                              <Text accessibilityRole="header" style={[ui.heading, { fontSize: 17 }]}>Current Plan vs Outflow</Text>
                              <Text style={ui.small}>Last 4 months · Current plan</Text>
                            </View>
                            <View style={{ gap: 10 }}>
                              {eligibleScopedTrends.map(point => {
                                const monthDate = new Date(`${point.month}-01T12:00:00Z`);
                                const label = Number.isNaN(monthDate.getTime()) ? point.month : monthOnlyFmt.format(monthDate);
                                const incomePct = point.income > 0 ? Math.round((point.income / scopedTrendMaxAmount) * 100) : 0;
                                const outflowPct = point.totalOutflow > 0 ? Math.round((point.totalOutflow / scopedTrendMaxAmount) * 100) : 0;
                                 const { outflowPercent: ratioPercent, tone } = resolveProgressOutflowState({
                                   period: 'month', plannedMonthlyIncome: point.income, incomeConfigured: true,
                                   cashOutflow: point.totalOutflow, debtPayments: point.debtPaydown, currencyCode,
                                 });
                                const barColor =
                                   tone === 'red'
                                    ? palette.neg
                                     : tone === 'amber'
                                      ? appearanceColor('#F5C563', isLight)
                                      : palette.brand;
                                const badgeBg =
                                   tone === 'red'
                                    ? (isLight ? 'rgba(217, 68, 54, 0.12)' : 'rgba(240, 139, 120, 0.18)')
                                     : tone === 'amber'
                                      ? (isLight ? 'rgba(217, 119, 6, 0.12)' : 'rgba(245, 197, 99, 0.18)')
                                       : tone === 'paydown' ? palette.selection : palette.posSoft;
                                const badgeTextColor =
                                   tone === 'red'
                                    ? palette.neg
                                     : tone === 'amber'
                                      ? appearanceColor('#F5C563', isLight)
                                       : tone === 'paydown' ? palette.selectionInk : palette.posInk;
                                return (
                                  <View key={point.month} style={{ gap: 4 }}>
                                    <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                                      <Text style={[ui.small, { fontWeight: '700', color: palette.text }]}>{label}</Text>
                                       <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[ui.small, { flex: 1, minWidth: 0 }]}>
                                        {`Plan ${formatCurrency(point.income, currencySymbol)} · Out ${formatCurrency(point.totalOutflow, currencySymbol)}`}
                                      </Text>
                                      <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: badgeBg }}>
                                        <Text style={{ fontSize: 11.5, fontWeight: '700', color: badgeTextColor }}>
                                           {ratioPercent === null ? '—' : `${ratioPercent}%`}
                                        </Text>
                                      </View>
                                    </View>
                                    <Bar percent={incomePct} color={palette.posInk} />
                                    <Bar percent={outflowPct} color={barColor} />
                                  </View>
                                );
                              })}
                            </View>
                          </Card>
                        ),
                      },
                    ]
                  : []),
                ...(hasLiquidCashAccount && (hasRunwayPairingIssue || scopedRunway.monthlyCoreEssentials > 0)
                  ? [
                      {
                        id: 'emergency_runway',
                        title: 'Emergency Runway',
                        render: () => (
                          <Card style={{ padding: 14, gap: 10 }}>
                            <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                              <Text accessibilityRole="header" style={[ui.heading, { fontSize: 17 }]}>Emergency Runway</Text>
                              <Text style={ui.small}>
                                {trackingMode === 'assets' ? 'Scoped bills' : 'Bills & minimums'}
                              </Text>
                            </View>
                            <View style={[ui.row, { gap: 8, alignItems: 'stretch' }]}>
                              <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                <Text style={[ui.small, { fontWeight: '700' }]}>Runway</Text>
                                <Text style={[ui.heading, { fontSize: 18, color: hasRunwayPairingIssue ? palette.muted : palette.text }]}>
                                  {hasRunwayPairingIssue || scopedRunway.runwayMonths === null
                                    ? 'Unavailable'
                                    : `${scopedRunway.runwayMonths.toFixed(1)} mo`}
                                </Text>
                              </View>
                              <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                <Text style={[ui.small, { fontWeight: '700' }]}>Liquid Cash</Text>
                                <AmountText style={[ui.heading, { fontSize: 18, color: palette.posInk }]} value={formatCurrency(scopedRunway.liquidCash, currencySymbol)} />
                              </View>
                              <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                <Text style={[ui.small, { fontWeight: '700' }]}>Monthly Core</Text>
                                <AmountText
                                  style={[ui.heading, { fontSize: 18, color: hasRunwayPairingIssue ? palette.muted : palette.text }]}
                                  value={hasRunwayPairingIssue ? '—' : formatCurrency(scopedRunway.monthlyCoreEssentials, currencySymbol)}
                                />
                              </View>
                            </View>
                          </Card>
                        ),
                      },
                    ]
                  : []),
                ...(trackingMode === 'all' &&
                (allActiveBalanceDebts.length > 0 ||
                  allAccountActivities.length > 0 ||
                  allBalanceActivity.totalPayments > 0 ||
                  allBalanceActivity.netBalanceChange !== 0)
                  ? [
                      {
                        id: 'balance_activity',
                        title: 'Balance Activity',
                        render: () => {
                          const principalTag =
                            allBalanceActivity.principalStatus === 'confirmed'
                              ? 'Confirmed'
                              : allBalanceActivity.principalStatus === 'partial'
                                ? 'Known Principal · Partial'
                                : 'Unavailable';
                          const netChange = allBalanceActivity.netBalanceChange;
                          const netColor =
                            netChange < 0 ? palette.posInk : netChange > 0 ? palette.neg : palette.text;
                          return (
                            <View style={{ gap: 8 }}>
                              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: 2 }]}>
                                <Text style={[ui.heading, { fontSize: 17 }]}>Balance Activity</Text>
                                <Text style={[ui.small, { fontSize: 13, color: palette.posInk, fontWeight: '700' }]}>
                                  {allAccountActivities.length + (allAccountActivities.length === 1 ? ' account' : ' accounts')}
                                </Text>
                              </View>
                              <Card style={{ gap: 10 }}>
                                <View style={[ui.row, { gap: 8, alignItems: 'stretch' }]}>
                                  <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                    <Text style={[ui.small, { fontWeight: '700' }]}>Payments</Text>
                                    <AmountText style={[ui.heading, { fontSize: 16, color: palette.posInk }]} value={formatCurrency(allBalanceActivity.totalPayments, currencySymbol)} />
                                  </View>
                                  <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                    <Text style={[ui.small, { fontWeight: '700' }]}>Applied Principal</Text>
                                    <AmountText
                                      style={[ui.heading, { fontSize: 16, color: allBalanceActivity.principalStatus === 'unavailable' ? palette.muted : palette.text }]}
                                      value={allBalanceActivity.principalStatus === 'unavailable' ? 'Unavailable' : formatCurrency(allBalanceActivity.appliedPrincipal, currencySymbol)}
                                    />
                                    <Text numberOfLines={1} style={[ui.small, { fontSize: 10.5 }]}>{principalTag}</Text>
                                  </View>
                                  <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                    <Text style={[ui.small, { fontWeight: '700' }]}>Net Change</Text>
                                    <AmountText
                                      style={[ui.heading, { fontSize: 16, color: netColor }]}
                                      value={`${netChange > 0 ? '↑ ' : netChange < 0 ? '↓ ' : ''}${formatCurrency(Math.abs(netChange), currencySymbol)}`}
                                    />
                                  </View>
                                </View>
                                {allAccountActivities.length ? (
                                  <View>
                                    {allAccountActivities.map((item, idx) => {
                                      const acctNet = item.netChange === 0 ? 0 : item.netChange;
                                      return (
                                        <View
                                          key={item.accountId}
                                          style={[
                                            ui.row,
                                            {
                                              minHeight: 56,
                                              paddingVertical: 8,
                                              borderBottomWidth: idx < allAccountActivities.length - 1 ? StyleSheet.hairlineWidth : 0,
                                              borderColor: palette.border,
                                              gap: 12,
                                            },
                                          ]}
                                        >
                                          <AccountMark name={item.accountName} category={item.category} />
                                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                            <Text numberOfLines={1} style={[ui.heading, { fontSize: 16 }]}>
                                              {item.accountName}
                                            </Text>
                                            <Text style={[ui.small, { fontSize: 13 }]}>
                                              {item.transactionCount + (item.transactionCount === 1 ? ' entry' : ' entries')}
                                            </Text>
                                          </View>
                                          <AmountText
                                            style={[
                                              ui.value,
                                              {
                                                fontSize: 16,
                                                fontWeight: '700',
                                                maxWidth: '48%',
                                                textAlign: 'right',
                                                color:
                                                  acctNet > 0
                                                    ? appearanceColor('#F08B78', isLight)
                                                    : acctNet < 0
                                                      ? appearanceColor('#76DCB9', isLight)
                                                      : palette.text,
                                              },
                                            ]}
                                            value={(acctNet > 0 ? '↑ ' : acctNet < 0 ? '↓ ' : '') + formatCurrency(Math.abs(acctNet), currencySymbol)}
                                          />
                                        </View>
                                      );
                                    })}
                                  </View>
                                ) : null}
                              </Card>
                            </View>
                          );
                        },
                      },
                    ]
                  : []),
                ...(monthlyCheckIn && (monthlyIncome > 0 || transactions.length > 0 || savingsGoals.length > 0 || hasCashAccounts)
                  ? [
                      {
                        id: 'monthly_check_in',
                        title: 'Monthly Check-In',
                        render: () => (
                          <MonthlyCheckInCard
                            summary={monthlyCheckIn}
                            currencySymbol={currencySymbol}
                            currencyCode={currencyCode}
                            onOpenBudget={onOpenBudget}
                          />
                        ),
                      },
                    ]
                  : []),
              ];
              return (
                <EditableCardStack
                  tab="progress"
                  ownerKey={scopedCardLayoutOwnerKey(ownerKey, trackingMode)}
                  hapticsEnabled={hapticsEnabled}
                  cards={v21OverviewCards}
                />
              );
            }
            const overviewCards: EditableCardItem[] = [
              ...(isZeroDebtMode
                ? [
                    {
                      id: 'cashflow_hero',
                      title: 'Cashflow & Savings',
                      canHide: false,
                      render: () => (
                        <Card style={{ padding: 14, borderRadius: 20, gap: 10 }}>
                          <InspireCornerArt kind="hero-overview" borderRadius={20} />
                          <View style={[ui.row, { justifyContent: 'space-between', gap: 8 }]}>
                            <Text accessibilityRole="header" style={{ color: palette.text, fontSize: 14, fontWeight: '800', letterSpacing: 0.5 }}>CASHFLOW & SAVINGS</Text>
                            <View style={[ui.row, { minHeight: 30, borderRadius: 22, paddingHorizontal: 10, backgroundColor: palette.posSoft }]}>
                              <Text style={[ui.small, { color: palette.posInk, fontWeight: '700' }]}>$0 DEBT OWED</Text>
                            </View>
                          </View>
                          <View style={{ paddingVertical: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                              <Text style={[ui.title, { fontSize: 26, fontWeight: '800', letterSpacing: -0.45 }]}>
                                {activeMonthTrend && activeMonthTrend.income > 0
                                  ? (activeMonthTrend.savingsRatePercent !== null && activeMonthTrend.savingsRatePercent >= 0
                                      ? `${activeMonthTrend.savingsRatePercent}% saved`
                                      : 'Over income')
                                  : 'Add income'}
                              </Text>
                              <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600' }}>
                                {activeMonthTrend && activeMonthTrend.income > 0
                                  ? `${formatCurrency(Math.abs(activeMonthTrend.netSaved), currencySymbol)} ${activeMonthTrend.netSaved >= 0 ? 'available' : 'above income'} this month`
                                  : 'Set monthly income in Budget to track your savings rate'}
                              </Text>
                            </View>
                            {activeMonthTrend && activeMonthTrend.income > 0 ? (
                              <ProgressSpeedometer percent={Math.max(0, Math.min(100, activeMonthTrend.savingsRatePercent ?? 0))} />
                            ) : null}
                          </View>
                        </Card>
                      ),
                    },
                    {
                      id: 'cashflow_metrics',
                      title: 'Income, Spending & Net Saved',
                      render: () => (
                        <View style={[ui.row, { gap: 8, alignItems: 'stretch' }]}>
                          {[
                            { label: 'Income', amount: activeMonthTrend?.income ?? 0, color: palette.posInk },
                            { label: 'Spending', amount: activeMonthTrend?.spending ?? 0, color: palette.text },
                            { label: 'Net Saved', amount: activeMonthTrend?.netSaved ?? 0, color: (activeMonthTrend?.netSaved ?? 0) >= 0 ? palette.posInk : palette.neg },
                          ].map(metric => (
                            <Card key={metric.label} style={{ flex: 1, minWidth: 0, padding: 10, gap: 5 }}>
                              <Text style={[ui.small, { fontWeight: '700' }]}>{metric.label}</Text>
                              <AmountText style={[ui.heading, { color: metric.color, fontSize: 18, fontWeight: '800' }]} value={formatCurrency(metric.amount, currencySymbol)} />
                            </Card>
                          ))}
                        </View>
                      ),
                    },
                  ]
                : [
                    {
                      id: 'overview_hero',
                      title: 'Progress Overview',
                      canHide: false,
                      render: () => (
                        <Card style={{ padding: 14, borderRadius: 20, gap: 10 }}>
                          <InspireCornerArt kind="hero-overview" borderRadius={20} />
                          <View style={[ui.row, { justifyContent: 'flex-end', gap: 8 }]}>
                            <Pressable accessibilityRole="button" accessibilityLabel={`Date, ${dateLabel}`} accessibilityState={{ expanded: showDate }} onPress={() => setShowDate(true)}
                              hitSlop={5} style={[ui.row, { minHeight: 34, borderRadius: 22, paddingHorizontal: 12, gap: 8, backgroundColor: palette.raised, borderColor: palette.cardBorder, borderWidth: isInspire ? 1.5 : 1 }]}>
                              <Text style={[ui.small, { color: palette.text, fontWeight: '700' }]}>{dateLabel}</Text>
                              <AppIcon name="chevronDown" size={12} color={palette.text} />
                            </Pressable>
                          </View>
                          <View style={{
                              paddingVertical: 6,
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                            }}
                          >
                            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                              <Text style={[ui.title, { fontSize: 26, fontWeight: '800', letterSpacing: -0.45 }]}>{statusMeta.title}</Text>
                              <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600' }}>
                                {statusMeta.subtitleAmount !== null ? (
                                  <>
                                    <AmountText
                                      style={{ color: isAhead ? palette.posInk : palette.text, fontSize: 14, fontWeight: '600' }}
                                      value={formatCurrency(statusMeta.subtitleAmount, currencySymbol)}
                                    />
                                    {' '}{statusMeta.subtitle}
                                  </>
                                ) : statusMeta.subtitle}
                              </Text>
                              <View
                                style={{
                                  alignSelf: 'flex-start',
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 5,
                                  paddingHorizontal: 10,
                                  paddingVertical: 5,
                                  borderRadius: 999,
                                  backgroundColor: isInspire ? palette.selection : statusMeta.pillBg,
                                  borderWidth: isInspire ? 1.5 : 0,
                                  borderColor: palette.cardBorder,
                                  marginTop: 2,
                                }}
                              >
                                <AppIcon name="brandRise" size={14} color={statusMeta.accent} />
                                <Text style={{ color: palette.text, fontSize: 12, fontWeight: '700' }}>{statusMeta.pill}</Text>
                              </View>
                            </View>
                            {!lifetime && plannedForPeriod > 0 ? <ProgressSpeedometer percent={gaugePercent} /> : null}
                          </View>
                        </Card>
                      ),
                    },
                    {
                      id: 'overview_metrics',
                      title: 'Payments, Budgeted & Charges',
                      render: () => (
                        <View style={[ui.row, { gap: 8, alignItems: 'stretch' }]}>
                          {[
                            { label: 'Payments', amount: summary.totalPayments, color: palette.posInk },
                            { label: 'Budgeted', amount: lifetime ? null : plannedForPeriod, color: palette.text },
                            { label: 'Charges', amount: summary.newSpending + summary.totalInterestAndFees, color: palette.neg },
                          ].map(metric => (
                            <Card key={metric.label} style={{ flex: 1, minWidth: 0, padding: 10, gap: 5 }}>
                               <Text style={[ui.small, { fontWeight: '700' }]}>{metric.label}</Text>
                               <AmountText style={[ui.heading, { color: metric.color, fontSize: 19, fontWeight: '800' }]}
                                value={metric.amount === null ? '—' : formatCurrency(metric.amount, currencySymbol)} />
                            </Card>
                          ))}
                        </View>
                      ),
                    },
                    {
                      id: 'net_balance_change',
                      title: 'Net Balance Change',
                      render: () => (
                        <Card style={[ui.row, { padding: 14, gap: 10, justifyContent: 'space-between' }]}>
                          <View style={{ flex: 1, gap: 3 }}>
                            <Text style={ui.heading}>Net balance change</Text>
                            <Text style={ui.small}>{movementTotal < 0 ? 'Net debt reduction' : movementTotal > 0 ? 'Net debt increase' : 'No net change'}</Text>
                          </View>
                           <AmountText style={[ui.heading, { maxWidth: '55%', textAlign: 'right', fontSize: 23, fontWeight: '800', color: movementTotal < 0 ? palette.posInk : movementTotal > 0 ? palette.neg : palette.text }]}
                            value={`${movementTotal < 0 ? '↓ ' : movementTotal > 0 ? '↑ ' : ''}${formatCurrency(Math.abs(movementTotal), currencySymbol)}`} />
                        </Card>
                      ),
                    },
                  ]),
              ...(isZeroDebtMode
                ? [
                    {
                      id: 'net_worth_goals',
                      title: 'Net Worth & Goals',
                      render: () => {
                        const netWorth = calculateNetWorth({ cashAccounts, debts, archivedPaidOffDebtIds, currencyCode });
                        const runway = calculateEmergencyFundRunway({
                          cashAccounts, recurringBills, debts, loanBillPairingByDebtId, archivedPaidOffDebtIds,
                          irregularBillScheduleByBillId, currencyCode,
                        });
                        const activeGoals = savingsGoals.filter(g => g.active);
                        const totalGoalSaved = savingsGoals.reduce((sum, g) => sum + Math.max(0, g.savedAmount), 0);
                        const totalGoalTarget = savingsGoals.reduce((sum, g) => sum + Math.max(0, g.targetAmount), 0);
                        const runwayLabel =
                          runway.status === 'available' && runway.runwayMonths !== null
                            ? `${runway.runwayMonths.toFixed(1)} mo`
                            : runway.status === 'no_essentials'
                              ? (runway.liquidCash > 0 ? 'Add essentials' : '—')
                              : '0.0 mo';
                        return (
                          <Card style={{ padding: 14, gap: 10 }}>
                            <View style={{ gap: 4 }}>
                              <Text accessibilityRole="header" style={[ui.heading, { fontSize: 17 }]}>Net Worth & Goals</Text>
                              <Text style={ui.small}>
                                {`Assets ${formatCurrency(netWorth.totalAssets, currencySymbol)} · Debt ${formatCurrency(netWorth.totalDebt, currencySymbol)}`}
                              </Text>
                            </View>
                            <View style={[ui.row, { gap: 8, alignItems: 'stretch' }]}>
                              <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                <Text style={[ui.small, { fontWeight: '700' }]}>Net Worth</Text>
                                <AmountText
                                  style={[ui.heading, { fontSize: 18, color: netWorth.netWorth >= 0 ? palette.posInk : palette.neg }]}
                                  value={`${netWorth.netWorth < 0 ? '-' : ''}${formatCurrency(Math.abs(netWorth.netWorth), currencySymbol)}`}
                                />
                              </View>
                              <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                <Text style={[ui.small, { fontWeight: '700' }]}>Liquid Runway</Text>
                                <Text style={[ui.heading, { fontSize: 18, color: palette.text }]}>{runwayLabel}</Text>
                              </View>
                              <View style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, backgroundColor: palette.raised, gap: 3 }}>
                                <Text style={[ui.small, { fontWeight: '700' }]}>Saved Goals</Text>
                                <AmountText
                                  style={[ui.heading, { fontSize: 18, color: palette.brand }]}
                                  value={formatCurrency(totalGoalSaved, currencySymbol)}
                                />
                              </View>
                            </View>
                            {activeGoals.length > 0 ? (
                              <View style={{ gap: 8, paddingTop: 4 }}>
                                <Text style={[ui.small, { fontWeight: '700' }]}>
                                  {`Active savings goals (${activeGoals.length} · ${formatCurrency(totalGoalSaved, currencySymbol)} / ${formatCurrency(totalGoalTarget, currencySymbol)})`}
                                </Text>
                                {activeGoals.slice(0, 4).map(goal => {
                                  const proj = calculateGoalProjection(goal, today, currencyCode);
                                  return (
                                    <View key={goal.id} style={{ gap: 4 }}>
                                      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
                                        <Text numberOfLines={1} style={[ui.small, { flex: 1, color: palette.text, fontWeight: '600' }]}>
                                          {goal.name.trim().toLowerCase() === SAVINGS_GOAL_CATEGORY_LABELS[goal.category].toLowerCase()
                                            ? goal.name
                                            : `${goal.name} · ${SAVINGS_GOAL_CATEGORY_LABELS[goal.category]}`}
                                        </Text>
                                        <Text style={[ui.small, { fontWeight: '700', color: proj.isComplete ? palette.posInk : palette.text }]}>
                                          {`${proj.progressPercent}% (${formatCurrency(goal.savedAmount, currencySymbol)})`}
                                        </Text>
                                      </View>
                                      <Bar percent={proj.progressPercent} color={proj.isComplete ? palette.posInk : palette.brand} />
                                    </View>
                                  );
                                })}
                              </View>
                            ) : null}
                          </Card>
                        );
                      },
                    },
                  ]
                : []),
              ...(isZeroDebtMode && (monthlyIncome > 0 || transactions.length > 0 || savingsGoals.length > 0 || hasCashAccounts) && monthlyCheckIn
                ? [
                    {
                      id: 'monthly_check_in',
                      title: 'Monthly Check-In',
                      render: () => <MonthlyCheckInCard summary={monthlyCheckIn} currencySymbol={currencySymbol} currencyCode={currencyCode} onOpenBudget={onOpenBudget} />,
                    },
                  ]
                : []),
              ...(isZeroDebtMode
                ? [
                    {
                      id: 'income_vs_spending',
                      title: 'Income vs. Spending',
                      render: () => (
                        <Card style={{ padding: 14, gap: 10 }}>
                          <View style={{ gap: 4 }}>
                            <Text accessibilityRole="header" style={[ui.heading, { fontSize: 17 }]}>Income vs. Spending</Text>
                            <Text style={ui.small}>Last 4 months · Savings rate</Text>
                          </View>
                          <View style={{ gap: 10 }}>
                            {cashflowTrends.map(point => {
                              const monthDate = new Date(`${point.month}-01T12:00:00Z`);
                              const label = Number.isNaN(monthDate.getTime()) ? point.month : monthOnlyFmt.format(monthDate);
                              const incomePct = point.income > 0 ? Math.round((point.income / trendMaxAmount) * 100) : 0;
                              const spendingPct = point.spending > 0 ? Math.round((point.spending / trendMaxAmount) * 100) : 0;
                              const extraPaydown = point.netSaved < 0 && point.livingSpending <= point.income && point.debtPaydown > 0;
                              const positiveRate = extraPaydown || (point.savingsRatePercent ?? 0) >= 0;
                              return (
                                <View key={point.month} style={{ gap: 4 }}>
                                  <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                                    <Text style={[ui.small, { fontWeight: '700', color: palette.text }]}>{label}</Text>
                                    <Text style={ui.small}>
                                      {`In ${formatCurrency(point.income, currencySymbol)} · Out ${formatCurrency(point.spending, currencySymbol)}`}
                                    </Text>
                                    <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: point.savingsRatePercent === null ? palette.raised : positiveRate ? palette.posSoft : (isLight ? 'rgba(217, 68, 54, 0.12)' : 'rgba(240, 139, 120, 0.18)') }}>
                                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: point.savingsRatePercent === null ? palette.muted : positiveRate ? palette.posInk : palette.neg }}>
                                        {point.savingsRatePercent === null ? '—' : `${point.savingsRatePercent}%`}
                                      </Text>
                                    </View>
                                  </View>
                                  <Bar percent={incomePct} color={palette.posInk} />
                                  <Bar percent={spendingPct} color={point.spending > point.income && point.income > 0 && !extraPaydown ? palette.neg : palette.brand} />
                                </View>
                              );
                            })}
                          </View>
                        </Card>
                      ),
                    },
                  ]
                : []),
              ...((!isZeroDebtMode || accountActivities.length > 0)
                ? [
                    {
                      id: 'balance_activity',
                      title: 'Balance activity',
                      render: () => (
                        <View style={{ gap: 8 }}>
                          <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: 2 }]}>
                            <Text style={[ui.heading, { fontSize: 17 }]}>Balance activity</Text>
                            <Text style={[ui.small, { fontSize: 13, color: palette.posInk, fontWeight: '700' }]}>
                              {accountActivities.length + (accountActivities.length === 1 ? ' account' : ' accounts')}
                            </Text>
                          </View>
                          <Card style={{ gap: 10 }}>
                            {accountActivities.length ? (
                              <View>
                                {accountActivities.map((item, idx) => {
                                  const netChange = item.netChange === 0 ? 0 : item.netChange;
                                  return (
                                    <View
                                      key={item.accountId}
                                      style={[
                                        ui.row,
                                        {
                                          minHeight: 56,
                                          paddingVertical: 8,
                                          borderBottomWidth: idx < accountActivities.length - 1 ? StyleSheet.hairlineWidth : 0,
                                          borderColor: palette.border,
                                          gap: 12,
                                        },
                                      ]}
                                    >
                                      <AccountMark name={item.accountName} category={item.category} />
                                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                        <Text numberOfLines={1} style={[ui.heading, { fontSize: 16 }]}>
                                          {item.accountName}
                                        </Text>
                                        <Text style={[ui.small, { fontSize: 13 }]}>
                                          {item.transactionCount + (item.transactionCount === 1 ? ' entry' : ' entries')}
                                        </Text>
                                      </View>
                                      <AmountText
                                        style={[
                                          ui.value,
                                          {
                                            fontSize: 16,
                                            fontWeight: '700',
                                            maxWidth: '48%',
                                            textAlign: 'right',
                                            color:
                                              netChange > 0
                                                ? appearanceColor('#F08B78', isLight)
                                                : netChange < 0
                                                ? appearanceColor('#76DCB9', isLight)
                                                : palette.text,
                                          },
                                        ]}
                                        value={(netChange > 0 ? '↑ ' : netChange < 0 ? '↓ ' : '') + formatCurrency(Math.abs(netChange), currencySymbol)}
                                      />
                                    </View>
                                  );
                                })}
                              </View>
                            ) : (
                              <Text style={[ui.text, { paddingVertical: 10 }]}>No accounts tracked. Add a debt account in Accounts to see balance activity.</Text>
                            )}
                          </Card>
                        </View>
                      ),
                    },
                  ]
                : []),
            ];
            return (
              <View style={{ gap: 12 }}>
                {trackingMode !== 'debt' && isZeroDebtMode ? (
                  <>
                  <EditableCardStack
                    tab="progress"
                    ownerKey={scopedCardLayoutOwnerKey(ownerKey, trackingMode)}
                    hapticsEnabled={hapticsEnabled}
                    cards={overviewCards.filter(card => card.id !== 'net_worth_goals')}
                  />

                  </>
                ) : (
                  <MonthlyRecapView
                    debts={debts}
                    transactions={transactions}
                    strategy={strategy ?? 'avalanche'}
                    currencyCode={currencyCode}
                    currencySymbol={currencySymbol}
                    currentMonth={currentMonth}
                    today={today}
                    recurringBills={recurringBills}
                    loanBillPairingByDebtId={recapLoanBillPairing}
                    historicalBillIdsByDebtId={historicalBillIdsByDebtId}
                    archivedPaidOffDebtIds={archivedPaidOffDebtIds}
                    plannedMonthlyPayment={plannedMonthlyPayment}
                    extraMonthlyPayment={extraMonthlyPayment}
                    plannedMonthlyIncome={incomeConfigured && monthlyIncome > 0 ? monthlyIncome : null}
                    milestones={milestones}
                    onOpenAccountTransactions={onOpenAccountTransactions}
                    onOpenMonthTransactions={onOpenMonthTransactions}
                    onOpenScheduled={onOpenScheduled}
                  />
                )}
              </View>
            );
          })() : segment === 'Utilization' ? (
        <View style={{ gap: 12 }}>
          <Card style={{ padding: 18, borderRadius: 20, gap: 10 }}>
            <InspireCornerArt kind="hero-utilization" borderRadius={20} />
            {utilization.trackedCardsCount ? (
              <View style={[ui.row, { gap: 16, flexDirection: stackUtilization ? 'column-reverse' : 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
                <View style={stackUtilization ? { alignSelf: 'stretch' } : { flex: 1, minWidth: 0 }}>
                  {[
                    { label: 'Total limit', value: formatCurrency(utilization.totalLimit, currencySymbol) },
                    { label: 'Used credit', value: formatCurrency(utilization.totalUsed, currencySymbol) },
                    { label: 'Available credit', value: formatCurrency(utilization.availableCredit, currencySymbol) },
                    { label: 'Target utilization', value: '30%' },
                    { label: 'Paydown to target', value: toReach30 > 0 ? formatCurrency(toReach30, currencySymbol) : 'Target met' },
                  ].map((row, idx, arr) => (
                    <View
                      key={row.label}
                      style={{
                        paddingVertical: 10,
                        borderBottomWidth: idx < arr.length - 1 ? StyleSheet.hairlineWidth : 0,
                        borderBottomColor: palette.border,
                        gap: 2,
                      }}
                    >
                      <Text style={[ui.small, { fontSize: 13 }]}>{row.label}</Text>
                      <AmountText style={[ui.heading, { fontSize: 18 }]} value={row.value} />
                    </View>
                  ))}
                </View>

                <View style={{ width: 156, alignItems: 'center', gap: 10, flexShrink: 0 }}>
                  <View style={{ alignSelf: 'flex-end', marginBottom: -8 }}>
                    <InfoButton
                      label="Credit utilization"
                      detail="The line marks 30% of the combined limit. Cards without a positive limit are excluded."
                    />
                  </View>
                  <View
                    accessible
                    accessibilityLabel={`Overall utilization ${utilization.utilizationPercent}%, ${overallUtilStatus}, target 30%`}
                    style={{ width: 142, height: 142, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Svg width={142} height={142} viewBox="0 0 142 142" style={{ position: 'absolute' }}>
                      {isInspire ? <Circle cx={71} cy={71} r={55} stroke={palette.graphOutline} strokeWidth={19} fill="none" /> : null}
                      <Circle cx={71} cy={71} r={55} stroke={availTrackColor} strokeWidth={16} fill="none" />
                      {isInspire && donutPercent > 0 ? (
                        <Circle cx={71} cy={71} r={55} stroke={palette.graphOutline} strokeWidth={19} strokeLinecap="round"
                          fill="none" strokeDasharray={`${(donutCircumference * donutPercent) / 100} ${donutCircumference}`} rotation={-90} origin="71, 71" />
                      ) : null}
                      {donutPercent > 0 ? (
                        <Circle
                          cx={71}
                          cy={71}
                          r={55}
                          stroke={usedArcColor}
                          strokeWidth={16}
                          strokeLinecap="round"
                          fill="none"
                          strokeDasharray={`${(donutCircumference * donutPercent) / 100} ${donutCircumference}`}
                          rotation={-90}
                          origin="71, 71"
                        />
                      ) : null}
                      <Line x1={71} x2={71} y1={5} y2={27} rotation={108} origin="71, 71" stroke={palette.surface} strokeWidth={5} strokeLinecap="round" />
                      <Line x1={71} x2={71} y1={5} y2={27} rotation={108} origin="71, 71" stroke={palette.text} strokeWidth={2} strokeLinecap="round" />
                    </Svg>
                    <Text style={{ color: palette.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.5, lineHeight: 28 }}>
                      {`${utilization.utilizationPercent}%`}
                    </Text>
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ color: palette.muted, fontSize: 10, fontWeight: '600', lineHeight: 12, marginTop: 1, maxWidth: 82, textAlign: 'center' }}>Utilization</Text>
                  </View>
                  <Text style={[ui.heading, { fontSize: 17 }]}>{overallUtilStatus}</Text>
                  <View style={[ui.row, { gap: 12, justifyContent: 'center' }]}>
                    <View style={[ui.row, { gap: 5 }]}>
                      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: usedArcColor }} />
                      <Text style={[ui.small, { fontSize: 12 }]}>Used</Text>
                    </View>
                    <View style={[ui.row, { gap: 5 }]}>
                      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: availTrackColor }} />
                      <Text style={[ui.small, { fontSize: 12 }]}>Available</Text>
                    </View>
                  </View>
                </View>
              </View>
            ) : (
              <Text style={ui.heading}>{creditCards.length ? 'Credit limits missing' : 'No credit cards'}</Text>
            )}
          </Card>

          <View style={[ui.row, { gap: 10, alignItems: 'stretch' }]}>
            {creditCards.length - utilization.trackedCardsCount > 0 ? (
              <Card style={{ flex: 1, padding: 14, borderRadius: 16, gap: 6 }}>
                <InspireCornerArt kind="corner-wave" />
                <Text style={[ui.small, { fontSize: 13 }]}>Missing credit limits</Text>
                <Text style={[ui.heading, { fontSize: 19 }]}>{creditCards.length - utilization.trackedCardsCount}</Text>
              </Card>
            ) : null}
            <Card style={{ flex: 1, padding: 14, borderRadius: 16, gap: 6 }}>
              <InspireCornerArt kind="corner-ridge" />
              <Text style={[ui.small, { fontSize: 13 }]}>Cards tracked</Text>
              <Text style={[ui.heading, { fontSize: 19 }]}>{utilization.trackedCardsCount}</Text>
            </Card>
          </View>

          {advisor ? (
            <Card style={{ padding: 16, borderRadius: 18, gap: 8 }}>
              <Text style={[ui.small, { fontSize: 11, fontWeight: '700' }]}>INDIVIDUAL CARD</Text>
              <Text style={ui.heading}>{`${advisor.cardName} · ${advisor.currentPercent.toFixed(1)}% → 30%`}</Text>
              <View style={[ui.row, { flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 }]}>
                <Text style={ui.small}>Paydown to target</Text>
                <AmountText style={ui.heading} value={formatCurrency(advisor.paydownTo30, currencySymbol)} />
              </View>
              <Text style={ui.small}>{`Overall estimate ${advisor.projectedOverallPercent.toFixed(1)}%`}</Text>
              <Pressable accessibilityRole="button" onPress={() => onSimulateExtra ? onSimulateExtra(advisor.paydownTo30) : onOpenStrategy?.()} style={{ alignSelf: 'flex-start', backgroundColor: palette.brand, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 }}>
                <Text style={{ color: palette.onBrand, fontWeight: '700' }}>Simulate</Text>
              </Pressable>
            </Card>
          ) : null}

          {creditCards.length ? (
            <View style={{ gap: 12 }}>
              <View style={[ui.row, { justifyContent: 'space-between' }]}><Text accessibilityRole="header" style={ui.heading}>Utilization by card</Text><Text style={ui.small}>30% target</Text></View>
              {creditCards.map(debt => {
                const card = calculateCreditUtilization([debt], currencyCode);
                const known = card.trackedCardsCount > 0;
                const paydown = known ? Math.max(0, Math.max(0, debt.balance) - (debt.creditLimit ?? 0) * 0.3) : 0;
                const cardColors = utilizationBadgeColors(
                  card.statusBand,
                  isLight,
                  palette.muted,
                  palette.raised,
                  palette.border,
                );
                const fillWidth = `${Math.max(0, Math.min(100, card.utilizationPercent))}%` as DimensionValue;

                return (
                  <Pressable
                    key={debt.id}
                    accessibilityRole="button"
                    disabled={!onSelectDebt}
                    accessibilityLabel={
                      debt.name +
                      ': ' +
                      (known
                        ? formatCurrency(card.totalUsed, currencySymbol) +
                          ' used, ' +
                          card.utilizationPercent +
                          '% utilization, ' + (card.utilizationPercent > 100 ? 'over limit' : cardColors.label) + '; target 30%'
                        : 'credit limit unavailable')
                    }
                    onPress={() => onSelectDebt?.(debt.id)}
                  >
                    <Card style={{ padding: 16, borderRadius: 18, gap: 12 }}>
                      <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'center', gap: 8 }]}>
                        <View style={[ui.row, { flexGrow: 1, flexBasis: 120, minWidth: 0, gap: 8 }]}>
                          <AccountMark name={debt.name} category={debt.category} />
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <Text style={[ui.heading, { fontSize: 16 }]}>
                              {debt.name}
                            </Text>
                            <Text numberOfLines={1} style={[ui.small, { fontSize: 13 }]}>
                              {`${debt.apr.toFixed(2)}% APR`}
                            </Text>
                          </View>
                        </View>
                        <View style={[ui.row, { gap: 6, alignItems: 'center', marginLeft: 'auto' }]}>
                          {known ? (
                            <View style={[ui.row, { flexWrap: 'wrap', alignItems: 'center', gap: 6 }]}>
                              <Text style={{ color: palette.text, fontSize: 15, fontWeight: '800' }}>{card.utilizationPercent}%</Text>
                              <View style={[ui.row, { alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 5, borderRadius: 12, backgroundColor: cardColors.bg }]}>
                                <AppIcon size={14} color={cardColors.color} name={cardColors.label === 'Good' ? 'check' : cardColors.label === 'Watch' ? 'flag' : 'warning'} />
                                <Text style={{ color: cardColors.color, fontSize: 12, fontWeight: '700' }}>{card.utilizationPercent > 100 ? 'Over limit' : cardColors.label}</Text>
                              </View>
                            </View>
                          ) : <Text style={ui.small}>No limit</Text>}
                          <AppIcon name="chevronRight" size={16} color={palette.brand} />
                        </View>
                      </View>

                      {known ? <View style={{ gap: 6 }}>
                        <View
                          style={{
                            height: 12,
                            borderRadius: 6,
                            backgroundColor: palette.raised,
                            borderWidth: isInspire ? 1 : 0,
                            borderColor: palette.graphOutline,
                            position: 'relative',
                          }}
                        >
                            <View
                              style={{
                                width: fillWidth,
                                height: '100%',
                                borderRadius: 6,
                                backgroundColor: cardColors.barColor,
                                borderWidth: isInspire ? 1 : 0,
                                borderColor: palette.graphOutline,
                              }}
                            />
                          <View
                            style={{
                              position: 'absolute',
                              left: '30%',
                              top: -4,
                              height: 20,
                              width: 2,
                              backgroundColor: palette.text,
                              borderRadius: 1,
                            }}
                          />
                        </View>
                      </View> : null}

                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {[
                          { label: 'Balance', value: formatCurrency(Math.max(0, debt.balance), currencySymbol) },
                          { label: 'Limit', value: known ? formatCurrency(card.totalLimit, currencySymbol) : '—' },
                          { label: 'Available', value: known ? formatCurrency(card.availableCredit, currencySymbol) : '—' },
                        ].map(({ label, value }) => (
                          <View key={label} style={{ flexGrow: 1, flexBasis: stackUtilization ? '100%' : 85,
                            flexDirection: stackUtilization ? 'row' : 'column', flexWrap: 'wrap', justifyContent: 'space-between', gap: 3 }}>
                            <Text style={[ui.small, { fontSize: 12 }]}>{label}</Text>
                            <AmountText style={[ui.heading, { fontSize: 14 }]} value={value} />
                          </View>
                        ))}
                      </View>

                      <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 4, paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }]}>
                        <Text style={ui.small}>{known && paydown > 0 ? 'To reach 30%' : '30% target'}</Text>
                        <Text style={{ fontSize: 13, fontWeight: '700', color: !known ? palette.muted : paydown > 0 ? cardColors.color : palette.posInk }}>
                          {!known ? 'Add credit limit' : paydown > 0 ? formatCurrency(paydown, currencySymbol) : 'Target met'}
                        </Text>
                      </View>
                    </Card>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Card style={{ padding: 14, borderRadius: 16 }}>
              <Text style={ui.text}>No credit cards tracked.</Text>
            </Card>
          )}
        </View>
      ) : trackingMode !== 'debt' ? (
        <View style={{ gap: 10 }}>
          <Card style={{ paddingHorizontal: 16, paddingVertical: 14, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <InspireCornerArt kind="hero-milestones" borderRadius={18} />
            <AwardSeal earned={effectiveEarnedCount > 0} size={68} />
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text style={[ui.small, { fontSize: 12, fontWeight: '700', letterSpacing: 0.5 }]}>YOUR PROGRESS</Text>
              <Text style={[ui.title, { fontSize: 26, lineHeight: 30 }]}>
                {`${effectiveEarnedCount} `}
                <Text style={{ fontSize: 17, fontWeight: '500' }}>{effectiveEarnedCount === 1 ? 'achievement' : 'achievements'}</Text>
              </Text>
              <Text style={ui.small}>{effectiveInProgressCount + ' in progress' + (effectiveLockedCount ? ' · ' + effectiveLockedCount + ' locked' : '')}</Text>
            </View>
          </Card>

          {activeSavingsGoals.length > 0 ? (
            <Card style={{ padding: 14, gap: 10 }}>
              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                <Text accessibilityRole="header" style={[ui.heading, { fontSize: 17 }]}>Savings Goals</Text>
                <Text style={[ui.small, { fontWeight: '700', color: palette.brand }]}>
                  {`${activeSavingsGoals.length} active`}
                </Text>
              </View>
              <View style={{ gap: 10 }}>
                {activeSavingsGoals.map(goal => {
                  const proj = calculateGoalProjection(goal, today, currencyCode);
                  return (
                    <View key={goal.id} style={{ gap: 5 }}>
                      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                        <Text numberOfLines={1} style={[ui.heading, { flex: 1, fontSize: 15 }]}>
                          {goal.name}
                        </Text>
                        <AmountText
                          style={[ui.small, { fontWeight: '700', color: proj.isComplete ? palette.posInk : palette.text }]}
                          value={`${formatCurrency(goal.savedAmount, currencySymbol)} / ${formatCurrency(goal.targetAmount, currencySymbol)}`}
                        />
                      </View>
                      <Bar percent={proj.progressPercent} color={proj.isComplete ? palette.posInk : palette.brand} />
                    </View>
                  );
                })}
              </View>
            </Card>
          ) : null}

          {trackingMode === 'all' ? <PaidOffAccounts debts={paidOffDebts} currencySymbol={currencySymbol} /> : null}

          <Card style={{ padding: 16, borderRadius: 18, gap: 12 }}>
            <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
              <Text style={ui.heading}>Your path</Text>
              <View style={{ marginVertical: -12 }}>
                <InfoButton
                  label="Milestone evidence"
                  detail={
                    trackingMode === 'assets'
                      ? 'Verified milestones reflect active monthly income paired with tracked bills or confirmed expenses.'
                      : 'Recorded achievements use confirmed payments, excluding pending and reconciliation entries. Payment balance reduction does not infer principal from unallocated loan payments. Utilization is a current-state goal and can change; it is not a historical award. Payoff milestones need recorded payoff events and complete history coverage.'
                  }
                />
              </View>
            </View>
            <View>
              {pathRows.map((item, index) => {
                const isLast = index === pathRows.length - 1;
                const isNonDebtMilestone = item.id === 'first_budget_month';
                return (
                  <View key={item.id} style={{ flexDirection: 'row', gap: 12 }}>
                    <View style={{ width: 34, alignItems: 'center' }}>
                      <View
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 17,
                          backgroundColor:
                            item.status === 'completed'
                              ? appearanceColor('#76DCB9', isLight)
                              : appearanceColor('#1E2C28', isLight),
                          borderWidth: 1,
                          borderColor: appearanceColor('#76DCB9', isLight),
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <AppIcon
                          name={item.status === 'completed' ? 'check' : 'bolt'}
                          size={17}
                          color={
                            item.status === 'completed'
                              ? isLight
                                ? '#FFFFFF'
                                : '#0C0E0D'
                              : appearanceColor('#76DCB9', isLight)
                          }
                        />
                      </View>
                      {!isLast ? (
                        <View style={{ flex: 1, width: 1.5, minHeight: 16, backgroundColor: palette.border, marginVertical: 4 }} />
                      ) : null}
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 4, paddingBottom: isLast ? 0 : 14, paddingTop: 2 }}>
                      {effectiveNextUnlock?.id === item.id ? (
                        <Text style={[ui.small, { fontSize: 12, fontWeight: '700' }]}>NEXT UNLOCK</Text>
                      ) : null}
                      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                        <Text style={[ui.heading, { flex: 1, fontSize: 16 }]}>{titleFor(item)}</Text>
                        <View style={{ marginVertical: -12 }}>
                          <InfoButton label={titleFor(item)} detail={item.description} />
                        </View>
                      </View>
                      <Text style={ui.small}>
                        {isNonDebtMilestone
                          ? item.description
                          : item.status === 'completed'
                            ? (isZeroDebtMode ? item.description : 'Recorded' + (item.earnedDate ? ' · ' + formatShortDate(item.earnedDate) : ''))
                            : item.id === 'first_1000'
                              ? formatCurrency(item.currentValue, currencySymbol) +
                                ' of ' +
                                formatCurrency(item.targetValue, currencySymbol) +
                                ' · ' +
                                Math.max(0, item.percent) +
                                '%'
                              : isZeroDebtMode
                                ? item.description
                                : milestoneProgress(item)}
                      </Text>
                      {item.status === 'in_progress' && item.id === 'first_1000' ? (
                        <>
                          <Bar percent={item.percent} />
                          <View
                            style={{
                              alignSelf: 'flex-start',
                              marginTop: 4,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                              borderRadius: 6,
                              backgroundColor: isLight ? '#E6F4F0' : 'rgba(118, 220, 185, 0.15)',
                            }}
                          >
                            <Text style={{ color: appearanceColor('#76DCB9', isLight), fontSize: 12, fontWeight: '700' }}>
                              {Math.max(0, item.percent)}%
                            </Text>
                          </View>
                        </>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          </Card>

          {trackingMode === 'all' && !hideUtilization && currentGoal
            ? (() => {
                const goalBand =
                  currentGoal.status === 'completed'
                    ? 'good'
                    : currentGoal.currentValue > 50
                    ? 'high'
                    : currentGoal.status === 'locked'
                    ? 'unavailable'
                    : 'moderate';
                const goalBadge = utilizationBadgeColors(
                  goalBand,
                  isLight,
                  palette.muted,
                  palette.raised,
                  palette.border,
                );
                return (
                  <Card style={{ padding: 14, borderRadius: 16, gap: 4 }}>
                    <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
                      <Text style={[ui.small, { fontSize: 12, fontWeight: '700', letterSpacing: 0.4 }]}>
                        {effectiveNextUnlock?.id === currentGoal.id ? 'NEXT UNLOCK · CURRENT GOAL' : 'CURRENT GOAL'}
                      </Text>
                      <View
                        style={{
                          backgroundColor: goalBadge.bg,
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                          borderRadius: 6,
                          borderWidth: 1,
                          borderColor: goalBadge.border,
                        }}
                      >
                        <Text style={{ color: goalBadge.color, fontSize: 12, fontWeight: '700' }}>
                          {currentGoal.status === 'locked' ? 'Unavailable' : `${currentGoal.currentValue}%`}
                        </Text>
                      </View>
                    </View>
                    <Text style={[ui.heading, { fontSize: 16 }]}>Credit utilization ≤ 30%</Text>
                    <Text style={ui.small}>{creditGoalLabel}</Text>
                  </Card>
                );
              })()
            : null}

          {payoffTargets}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <Card style={{ paddingHorizontal: 16, paddingVertical: 14, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <InspireCornerArt kind="hero-milestones" borderRadius={18} />
            <AwardSeal earned={earnedCount > 0} size={68} />
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text style={[ui.small, { fontSize: 12, fontWeight: '700', letterSpacing: 0.5 }]}>YOUR PROGRESS</Text>
              <Text style={[ui.title, { fontSize: 26, lineHeight: 30 }]}>
                {`${earnedCount} `}
                <Text style={{ fontSize: 17, fontWeight: '500' }}>{earnedCount === 1 ? 'achievement' : 'achievements'}</Text>
              </Text>
              <Text style={ui.small}>{inProgressCount + ' in progress' + (lockedCount ? ' · ' + lockedCount + ' locked' : '')}</Text>
            </View>
          </Card>

          <PaidOffAccounts debts={paidOffDebts} currencySymbol={currencySymbol} />

          <Card style={{ padding: 16, borderRadius: 18, gap: 12 }}>
            <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
              <Text style={ui.heading}>Your path</Text>
              <View style={{ marginVertical: -12 }}>
                <InfoButton
                  label="Milestone evidence"
                  detail="Recorded achievements use confirmed payments, excluding pending and reconciliation entries. Payment balance reduction does not infer principal from unallocated loan payments. Utilization is a current-state goal and can change; it is not a historical award. Payoff milestones need recorded payoff events and complete history coverage."
                />
              </View>
            </View>
            <View>
              {pathRows.map((item, index) => {
                const isLast = index === pathRows.length - 1;
                return (
                  <View key={item.id} style={{ flexDirection: 'row', gap: 12 }}>
                    <View style={{ width: 34, alignItems: 'center' }}>
                      <View
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 17,
                          backgroundColor:
                            item.status === 'completed'
                              ? appearanceColor('#76DCB9', isLight)
                              : appearanceColor('#1E2C28', isLight),
                          borderWidth: 1,
                          borderColor: appearanceColor('#76DCB9', isLight),
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <AppIcon
                          name={item.status === 'completed' ? 'check' : 'bolt'}
                          size={17}
                          color={
                            item.status === 'completed'
                              ? isLight
                                ? '#FFFFFF'
                                : '#0C0E0D'
                              : appearanceColor('#76DCB9', isLight)
                          }
                        />
                      </View>
                      {!isLast ? (
                        <View style={{ flex: 1, width: 1.5, minHeight: 16, backgroundColor: palette.border, marginVertical: 4 }} />
                      ) : null}
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 4, paddingBottom: isLast ? 0 : 14, paddingTop: 2 }}>
                      {nextUnlock?.id === item.id ? (
                        <Text style={[ui.small, { fontSize: 12, fontWeight: '700' }]}>NEXT UNLOCK</Text>
                      ) : null}
                      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                        <Text style={[ui.heading, { flex: 1, fontSize: 16 }]}>{titleFor(item)}</Text>
                        <View style={{ marginVertical: -12 }}>
                          <InfoButton label={titleFor(item)} detail={item.description} />
                        </View>
                      </View>
                      <Text style={ui.small}>
                        {item.status === 'completed'
                          ? (isZeroDebtMode ? item.description : 'Recorded' + (item.earnedDate ? ' · ' + formatShortDate(item.earnedDate) : ''))
                          : item.id === 'first_1000'
                          ? formatCurrency(item.currentValue, currencySymbol) +
                            ' of ' +
                            formatCurrency(item.targetValue, currencySymbol) +
                            ' · ' +
                            Math.max(0, item.percent) +
                            '%'
                          : isZeroDebtMode
                            ? item.description
                            : milestoneProgress(item)}
                      </Text>
                      {item.status === 'in_progress' && (item.id === 'first_1000' || item.id === 'positive_cashflow_streak' || item.id === 'savings_rate_20') ? (
                        <>
                          <Bar percent={item.percent} />
                          <View
                            style={{
                              alignSelf: 'flex-start',
                              marginTop: 4,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                              borderRadius: 6,
                              backgroundColor: isLight ? '#E6F4F0' : 'rgba(118, 220, 185, 0.15)',
                            }}
                          >
                            <Text style={{ color: appearanceColor('#76DCB9', isLight), fontSize: 12, fontWeight: '700' }}>
                              {Math.max(0, item.percent)}%
                            </Text>
                          </View>
                        </>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          </Card>

          {currentGoal
            ? (() => {
                const goalBand =
                  currentGoal.status === 'completed'
                    ? 'good'
                    : currentGoal.currentValue > 50
                    ? 'high'
                    : currentGoal.status === 'locked'
                    ? 'unavailable'
                    : 'moderate';
                const goalBadge = utilizationBadgeColors(
                  goalBand,
                  isLight,
                  palette.muted,
                  palette.raised,
                  palette.border,
                );
                return (
                  <Card style={{ padding: 14, borderRadius: 16, gap: 4 }}>
                    <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
                      <Text style={[ui.small, { fontSize: 12, fontWeight: '700', letterSpacing: 0.4 }]}>
                        {nextUnlock?.id === currentGoal.id ? 'NEXT UNLOCK · CURRENT GOAL' : 'CURRENT GOAL'}
                      </Text>
                      <View
                        style={{
                          backgroundColor: goalBadge.bg,
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                          borderRadius: 6,
                          borderWidth: 1,
                          borderColor: goalBadge.border,
                        }}
                      >
                        <Text style={{ color: goalBadge.color, fontSize: 12, fontWeight: '700' }}>
                          {currentGoal.status === 'locked' ? 'Unavailable' : `${currentGoal.currentValue}%`}
                        </Text>
                      </View>
                    </View>
                    <Text style={[ui.heading, { fontSize: 16 }]}>Credit utilization ≤ 30%</Text>
                    <Text style={ui.small}>{creditGoalLabel}</Text>
                  </Card>
                );
              })()
            : null}

          {payoffTargets}
        </View>
      )}
        </>
      )}
    />
    {targetSheet}
    {showDate ? <PeriodDateSheet value={selectedPeriod} currentYear={currentYear} earliestYear={earliestYear}
      onSelect={setPeriod} onClose={() => setShowDate(false)} /> : null}
    </>
  );
});
