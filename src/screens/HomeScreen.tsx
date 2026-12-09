import { settingsFailureSnapshot } from '../settings-contract';
import { BitLessMark } from '../components/BitLessMark';
import React, { memo, useState, useRef, useEffect, useCallback, useMemo, type ReactNode, type ComponentRef } from 'react';
import {
  AppState,
  Keyboard,
  ScrollView as NativeScrollView,
  Platform,
  StyleSheet,
  TouchableWithoutFeedback,
} from 'react-native';
import { Pressable, ScrollView, Text, TextInput, View, useNativeAppearance } from '../components/NativeAppearance';
import Svg, { Path } from 'react-native-svg';
import * as ExpoCrypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import type { Session } from '@supabase/supabase-js';
import { AppIcon, type NavigationTabIconName } from '../components/AppIcon';
import { AccountMark } from '../components/AccountMark';
import { AmountText } from '../components/AmountText';
import { EditableCardStack, type EditableCardItem } from '../components/EditableCardStack';
import { scopedCardLayoutOwnerKey } from '../components/card-layout';
import { HeroGradient } from '../components/HeroGradient';
import { payActionColors } from '../components/appearance-theme';
import { PullToRefreshScrollView } from '../components/PullToRefreshScrollView';
import { type DropdownOption } from '../components/SelectDropdown';
import {
  Bar,
  Card,
  SnapshotCard,
  ui,
} from '../components/FinancialScreen';
import { FiveTabShell, HomePaneVisibilityContext } from '../FiveTabShell';
import { useTabScrollReset } from '../components/TabShellContext';
import { DebtScreen } from './DebtScreen';
import { AccountAddTransactionSheet, TransactionDetailsSheet, TransactionsScreen } from './TransactionsScreen';
import { formatDayOrdinal } from '../finance/ordinals';
import { BudgetScreen } from './BudgetScreen';
import { ProgressScreen } from './ProgressScreen';
import { SettingsScreen } from './SettingsScreen';
import { WelcomeSheet } from '../components/WelcomeSheet';
import { PaydaySimulateSheet } from '../components/PaydaySimulateSheet';
import { useCapability } from '../entitlements';
import { buildForecastPaydayWindows } from '../finance/forecast';
import type { HouseholdV5ExtensionsSnapshot, PromoShieldEntry } from '../finance/v5-extensions';
import type { V5ExtensionsStatus } from '../v5-extensions-storage';
import { ObligationPaySheet, type PayNowTarget } from '../components/ObligationPaySheet';
import { SheetFormHeader, SheetModal } from '../components/SheetModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { AdaptiveModal } from '../components/ModalOverlay';
import { CalendarDatePickerModal, DueDayPickerModal, formatShortDate } from '../components/DatePickerModal';
import { InformationButton } from '../components/InformationSheet';
import { InspireCornerArt, InspireHorizonBackground, InspireQuote } from '../components/InspireArt';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bottomInsetPadding } from '../components/bottom-inset';
import {
  acceptAprEdit,
  acceptMoneyEdit,
  activeDebts,
  calculateBalanceSnapshot,
  calculatePayoffPlan,
  calculateTotalMonthlyIncome,
  estimateMinimumPayment,
  validateLoanPaymentBreakdownDraft,
  formatCurrency,
  formatEditableMoney,
  homeDebtFreeEstimateDate,
  parseMoneyInput,
  parsePercentInput,
  type DebtCategory,
  type DebtItem,
  type FlowStage,
  type PayoffPlanResult,
  type PayoffStrategy,
  type PromoRateTerms,
  type UserOnboardingData,
  type VariableCategoryRolloverSetting,
} from '../onboarding-domain';
import {
  deleteUserDebt,
  upsertUserDebt,
  saveUserOnboardingSettingsPatch,
  markZeroBalanceDebtPaid,
  loadUserOnboardingData,
} from '../onboarding-storage';
import { type LedgerTransaction, type ReconciliationAnchor, classifyCategoryDirection, isPaidOffAccountArchived } from '../finance/ledger';
import { formatPurchaseTagLabel, resolveTransactionPurchaseTag } from '../finance/purchase-tags';
import { transactionHasBillId } from '../finance/bill-identity';
import { type RecurringBill } from '../finance/recurring-bills';
import {
  calculateBillMonthlyReserveSafe,
  calculateCategoryBreakdown,
  calculateMonthlyCashflow,
  calculateMonthlyCategoryRollovers,
  calculateSafeExtraToday,
  calculateSafeExtraVariableCapOverage,
  calculateSafeToSpendSummary,
  resolveSafeToSpendDisplay,
  selectDebtPlanCommitment,
  summarizeMonthlyExpenses,
  summarizeSinglePurchases,
} from '../finance/budget';
import {
  calculateGoalProjection,
  calculateNetWorth,
  isLiquidCashType,
  type CashAccount,
  type SavingsGoal,
} from '../finance/cash-accounts';
import { filterTransactionsForFocus, isIncomeConfigured, resolveHomeHeroState } from '../finance/focus-scope';
import { calculateMonthlyCashflowTrends } from '../finance/progress';
import { loadIncomeExplicitZero, subscribeIncomeExplicitZero } from '../tracking-mode';
import { syncAndroidHomeWidget } from '../widget-bridge';
import type { AppLockConfig } from '../app-lock';
import {
  unifiedLoanRuntime,
  selectUnifiedBudgetLoans,
  unifiedExcludedBillIds,
  uniqueHistoricalBillIdByDebtId,
  canEditDebtCategoryWithPairings,
  validateDivergentLinkResolution,
  loansWithIncompleteSchedule,
  validatedLoanBillLinks,
  hasUnresolvedLegacyLoanLinks,
  type DivergentLoanBillLink,
} from '../finance/loan-bill-pairing';
import { prepareUnifiedLoanSettings } from '../finance/unified-loan';
import { moneyFromMajor, moneyToMajor, parseMoney, type Money } from '../finance/money';
import { getCurrency } from '../finance/currencies';
import { addCalendarDays, type DateOnly, currentHouseholdDate, parseDateOnly } from '../finance/calendar';
import {
  chooseObligationDueDateEdit,
  confirmObligationPaidToday,
  obligationFirstDueDate,
  prepareObligationEditorSchedule,
  removeObligationEditorSchedule,
  shouldAskPaidToday,
  saveObligationEditorSchedule,
} from '../finance/obligation-editor';
import { obligationScheduleKey } from '../finance/obligation-schedule';
import type { ObligationSchedule, ObligationScheduleKey } from '../finance/obligation-schedule';
import {
  calculateOverdueObligations,
  getScheduledObligationRows,
} from '../finance/payment-matching';
import { getPlannedDebtInstallments, resolveUnifiedDebtSplitPlans } from '../finance/debt-payment-split';
import {
  canEditHousehold,
  type HouseholdMembershipSummary,
} from '../household-context';

export const DEBT_CATEGORY_DROPDOWN_OPTIONS: readonly DropdownOption<DebtCategory>[] = [
  { value: 'Mortgage', label: 'Mortgage', subtitle: 'Home loan with separate escrow tracking', icon: 'homeLoan' },
  { value: 'Credit card', label: 'Credit card', subtitle: 'Revolving line of credit', icon: 'creditCard' },
  { value: 'Auto loan', label: 'Auto loan', subtitle: 'Vehicle financing', icon: 'auto' },
  { value: 'Student loan', label: 'Student loan', subtitle: 'Higher education loan', icon: 'debt' },
  { value: 'Personal loan', label: 'Personal loan', subtitle: 'Unsecured installment loan', icon: 'debt' },
  { value: 'Home equity loan', label: 'Home equity loan', subtitle: 'Fixed-term home equity loan', icon: 'homeLoan' },
  { value: 'Small business loan', label: 'Small business loan', subtitle: 'Business installment loan', icon: 'debt' },
  { value: 'Credit builder loan', label: 'Credit builder loan', subtitle: 'Credit-building installment loan', icon: 'debt' },
  { value: 'Medical debt', label: 'Medical debt', subtitle: 'Healthcare balance', icon: 'debt' },
  { value: 'Other loan', label: 'Other loan', subtitle: 'General debt obligation', icon: 'debt' },
];

export type DebtDetailsDraft = {
  category: DebtCategory;
  name: string;
  balance: string;
  originalBalance: string;
  apr: string;
  minimumPayment: string;
  minimumMode: 'auto' | 'manual';
  mortgageEscrow: string;
  defaultPrincipal?: string;
  defaultInterest?: string;
  dueDay: string;
  creditLimit: string;
  annualFeeAmount: string;
  annualFeeNextDate: string;
};

const EMPTY_PAIRINGS: NonNullable<UserOnboardingData['loanBillPairingByDebtId']> = {};
const EMPTY_ARCHIVED_IDS: readonly string[] = [];
const EMPTY_CASH_ACCOUNTS: CashAccount[] = [];
const EMPTY_SAVINGS_GOALS: SavingsGoal[] = [];
const DEVICE_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const SHORT_ACTIVITY_DATE_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const INSPIRE_BAR_COLORS = ['#14B8A6', '#06B6D4', '#38BDF8', '#60A5FA', '#A78BFA', '#F472B6', '#FBBF24'] as const;
const INSPIRE_STRATEGY_ROWS_LIGHT = [
  { bg: '#FFF8E5', border: '#F3E0B2' },
  { bg: '#F3EEFF', border: '#DFD3FA' },
  { bg: '#E8F8FC', border: '#CBE6EC' },
] as const;
const INSPIRE_STRATEGY_ROWS_DARK = [
  { bg: '#21231B', border: '#3B3822' },
  { bg: '#1C1B2F', border: '#302C4D' },
  { bg: '#123240', border: '#224658' },
] as const;

function formatShortActivityDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const parsed = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return SHORT_ACTIVITY_DATE_FMT.format(parsed);
}

export type HomeScreenProps = {
  session: Session | null;
  onboardingData: UserOnboardingData;
  householdSummaries?: HouseholdMembershipSummary[];
  onSwitchHousehold?: (householdId: string) => Promise<void>;
  onRefreshHouseholdContexts?: () => Promise<HouseholdMembershipSummary[]>;
  onAcceptHouseholdInvite?: (tokenOrUrl: string) => Promise<void>;
  onUpdateOnboardingData: (data: UserOnboardingData) => void;
  transactions: LedgerTransaction[];
  recurringBills: RecurringBill[];
  reconciliationAnchors: ReconciliationAnchor[];
  cashAccounts?: CashAccount[];
  savingsGoals?: SavingsGoal[];
  currencyCode: string;
  currencySymbol: string;
  onSignOut: () => void | Promise<void>;
  onDeleteAccount?: () => Promise<void>;
  accountDeletionEnabled?: boolean;
  onChangeStage: (stage: FlowStage) => void;
  onAddTransaction: (tx: LedgerTransaction) => unknown;
  onUpdateTransaction?: (tx: LedgerTransaction) => unknown;
  onDeleteTransaction?: (txId: string) => unknown;
  onRecordBillPayment: (bill: RecurringBill, dueCycle: DateOnly, amount?: Money) => unknown;
  onConfirmAnnualFee: (debtId: string, renewalDate: DateOnly) => Promise<{ outcome: 'confirmed' | 'pending' }>;
  onReconcileDebt: (
    item: DebtItem,
    verifiedBalance: number,
    reason: 'interest_adjustment' | 'balance_adjustment' | 'credit_adjustment',
  ) => unknown;
  onAddRecurringBill: (bill: RecurringBill) => Promise<{ outcome: 'confirmed' | 'pending' } | void> | { outcome: 'confirmed' | 'pending' } | void;
  onDeleteRecurringBill: (billId: string, expectedSnapshotToken: string) => Promise<{
    status: 'confirmed' | 'pending' | 'partial';
    deletedTransactions: number;
    totalTransactions: number;
    billDeleted?: boolean;
    message?: string;
  }>;
  onSaveObligationSchedule: (key: ObligationScheduleKey, schedule: ObligationSchedule) => Promise<void>;
  onUpsertCashAccount?: (account: CashAccount) => Promise<unknown>;
  onDeleteCashAccount?: (accountId: string) => Promise<unknown>;
  onReconcileCashAccount?: (account: CashAccount, verifiedBalance: number, note?: string) => Promise<unknown>;
  onUpsertSavingsGoal?: (goal: SavingsGoal) => Promise<unknown>;
  onDeleteSavingsGoal?: (goalId: string) => Promise<unknown>;
  onUpdateTransactions?: (txs: LedgerTransaction[]) => void;
  onUpdateRecurringBills?: (bills: RecurringBill[]) => void;
  onUpdateReconciliationAnchors?: (anchors: ReconciliationAnchor[]) => void;
  onUpdateCashAccounts?: (accounts: CashAccount[]) => void;
  onUpdateSavingsGoals?: (goals: SavingsGoal[]) => void;
  authBusy?: boolean;
  onReload: () => Promise<void>;
  reloading: boolean;
  financeRecordsVerified?: boolean;
  reloadFeedback?: { kind: 'success' | 'warning' | 'error'; message: string } | null;
  householdMemberCount?: number;
  onAppLockConfigChange?: (config: AppLockConfig) => void;
  pendingAddExpenseNonce?: number;
  onConsumePendingAddExpense?: () => void;
  v5Snapshot?: HouseholdV5ExtensionsSnapshot | null;
  v5Status?: V5ExtensionsStatus | 'loading';
  onSavePromoShieldEntry?: (debtId: string, entry: PromoShieldEntry | null) => Promise<void>;
  onSaveMonthlyFollowThrough?: (
    month: string,
    entry:
      | { goalKind: 'debt_extra'; targetMinorUnits: number }
      | { goalKind: 'savings_goal'; targetMinorUnits: number; savingsGoalId: string | null }
      | null,
  ) => Promise<void>;
  onSavePrimaryIncomeWithPayday?: (
    patch: Pick<UserOnboardingData, 'primaryIncomeName' | 'primaryIncomeAmount' | 'primaryGrossIncomeAmount' | 'primaryPayFrequency' | 'primaryMonthlyIncome' | 'primaryPaydayDate' | 'primarySemiMonthlyDays' | 'additionalIncomes'>,
    options?: { persistLocalPrimaryPayday?: boolean; incomeExplicitZero?: boolean },
  ) => Promise<void>;
};

function HomeTabScrollResetEffect({ scrollRef }: { scrollRef: { current: ComponentRef<typeof NativeScrollView> | null } }) {
  const tabScrollReset = useTabScrollReset();
  useEffect(() => {
    if (tabScrollReset === 0) return;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    const rafId = requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    });
    return () => cancelAnimationFrame(rafId);
  }, [tabScrollReset, scrollRef]);
  return null;
}

export function HomeScreen({
  session,
  onboardingData,
  householdSummaries = [],
  onSwitchHousehold,
  onRefreshHouseholdContexts,
  onAcceptHouseholdInvite,
  onUpdateOnboardingData,
  transactions,
  recurringBills,
  reconciliationAnchors,
  cashAccounts = EMPTY_CASH_ACCOUNTS,
  savingsGoals = EMPTY_SAVINGS_GOALS,
  currencyCode,
  currencySymbol,
  onSignOut,
  onDeleteAccount,
  accountDeletionEnabled = false,
  onAddTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  onRecordBillPayment,
  onConfirmAnnualFee,
  onReconcileDebt,
  onAddRecurringBill,
  onDeleteRecurringBill,
  onUpsertCashAccount,
  onDeleteCashAccount,
  onReconcileCashAccount,
  onUpsertSavingsGoal,
  onDeleteSavingsGoal,
  onUpdateTransactions,
  onUpdateRecurringBills,
  onUpdateReconciliationAnchors,
  onUpdateCashAccounts,
  onUpdateSavingsGoals,
  authBusy = false,
  onReload,
  reloading,
  financeRecordsVerified = false,
  reloadFeedback = null,
  householdMemberCount,
  onAppLockConfigChange,
  pendingAddExpenseNonce = 0,
  onConsumePendingAddExpense,
  v5Snapshot = null,
  v5Status,
  onSavePromoShieldEntry,
  onSaveMonthlyFollowThrough,
  onSavePrimaryIncomeWithPayday,
}: HomeScreenProps) {
  const { trackingMode } = useNativeAppearance();
  const paydayConfidenceEnabled = useCapability('payday_confidence');
  const canEdit = session
    ? (onboardingData.householdContext ? canEditHousehold(onboardingData.householdContext) : false)
    : true;
  const reloadRef = useRef(onReload);
  const reloadingRef = useRef(reloading);
  const refreshPromiseRef = useRef<Promise<void> | null>(null);
  const refreshOwnerKey = `${session?.user.id ?? 'offline'}:${onboardingData.userId}:${onboardingData.householdId}:${currencyCode}`;
  const refreshOwnerRef = useRef(refreshOwnerKey);
  useEffect(() => {
    if (refreshOwnerRef.current !== refreshOwnerKey) {
      refreshOwnerRef.current = refreshOwnerKey;
      refreshPromiseRef.current = null;
    }
  }, [refreshOwnerKey]);
  const REFRESH_SAFETY_TIMEOUT_MS = 16_000;
  useEffect(() => {
    reloadRef.current = onReload;
    reloadingRef.current = reloading;
  }, [onReload, reloading]);
  useEffect(() => () => {
    refreshPromiseRef.current = null;
  }, []);
  const [dismissedReloadFeedback, setDismissedReloadFeedback] = useState<HomeScreenProps['reloadFeedback']>(null);
  const refreshAccountData = useCallback((): Promise<void> => {
    if (refreshPromiseRef.current) return refreshPromiseRef.current;
    if (reloadingRef.current) return Promise.resolve();
    const requestedOwner = refreshOwnerRef.current;
    const reload = reloadRef.current;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const promise = new Promise<void>((resolve, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error('Refresh timed out.'));
      }, REFRESH_SAFETY_TIMEOUT_MS);
      Promise.resolve()
        .then(() => {
          if (refreshOwnerRef.current === requestedOwner) return reload();
          return undefined;
        })
        .then(resolve, reject);
    }).finally(() => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (refreshPromiseRef.current === promise) refreshPromiseRef.current = null;
    });
    refreshPromiseRef.current = promise;
    return promise;
  }, []);
  const greetingName = [session?.user.user_metadata?.full_name, session?.user.user_metadata?.name, session?.user.user_metadata?.user_name]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim().split(/\s+/)[0] || 'there';
  const [saving, setSaving] = useState(false);
  const [strategyBoostAmount, setStrategyBoostAmount] = useState<number | null>(null);
  const [localError, setLocalError] = useState('');
  const [settingsUncertain, setSettingsUncertain] = useState(false);
  const [checkingSettings, setCheckingSettings] = useState(false);
  const settingsUncertainRef = useRef(false);
  const markSettingsUncertain = useCallback(() => {
    settingsUncertainRef.current = true;
    setSettingsUncertain(true);
  }, []);
  const requireConfirmedSettings = useCallback(() => {
    if (settingsUncertainRef.current) throw new Error('Check the unconfirmed settings save before making another settings change.');
  }, []);

  const [showSettings, setShowSettings] = useState(false);
  const cardLayoutOwnerKey = `${session?.user.id ?? onboardingData.userId ?? 'local'}:${onboardingData.householdId ?? 'default'}`;
  const [incomeExplicitZero, setIncomeExplicitZero] = useState(false);
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeIncomeExplicitZero(cardLayoutOwnerKey, value => {
      if (active) setIncomeExplicitZero(value);
    });
    void loadIncomeExplicitZero(cardLayoutOwnerKey)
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
  }, [cardLayoutOwnerKey, showSettings, onboardingData]);
  const hapticsPrefUserId = (session?.user.id ?? onboardingData.userId ?? 'local').replace(/[^a-zA-Z0-9._-]/g, '_');
  const hapticsPrefKey = `debtfree-pref-haptics.${hapticsPrefUserId}`;
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(hapticsPrefKey)
      .then(value => {
        if (active) setHapticsEnabled(value === null ? true : value !== 'false');
      })
      .catch(() => {
        if (active) setHapticsEnabled(true);
      });
    return () => {
      active = false;
    };
  }, [hapticsPrefKey, showSettings]);
  const [homeScrollBlocked, setHomeScrollBlocked] = useState(false);
  const [homeInformationOpen, setHomeInformationOpen] = useState(false);
  const homeScrollRef = useRef<ComponentRef<typeof NativeScrollView>>(null);
  const pairingReviewY = useRef(0);
  const upcomingSectionY = useRef(0);
  const [payUpcomingTarget, setPayUpcomingTarget] = useState<PayNowTarget | null>(null);
  const [welcomePending, setWelcomePending] = useState(false);
  const welcomeShownRef = useRef(false);
  const [appActive, setAppActive] = useState(AppState.currentState == null || AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setAppActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);
  const savingRef = useRef(false);
  const latestOnboardingRef = useRef(onboardingData);
  useEffect(() => {
    latestOnboardingRef.current = onboardingData;
  }, [onboardingData]);
  const [pairingBusy, setPairingBusy] = useState(false);

  // Add/Edit Debt form state (draft inputs isolated inside DebtEditorModal)
  const draftDebtIdRef = useRef<string | null>(null);
  const draftDebtPaidTodayRef = useRef<Record<string, boolean>>({});
  const debtEditorKeyRef = useRef(0);
  const [debtEditorSession, setDebtEditorSession] = useState<{
    key: number;
    editingDebt: DebtItem | null;
    initialDraft: DebtDetailsDraft;
    initialShowMoreDetails: boolean;
  } | null>(null);
  const showDebtForm = debtEditorSession !== null;
  const editingDebtId = debtEditorSession?.editingDebt?.id ?? null;

  const householdTimeZone = onboardingData?.householdTimeZone || DEVICE_TIME_ZONE;
  const todayKey = currentHouseholdDate(householdTimeZone);
  const archivedPaidOffIds = onboardingData.archivedPaidOffDebtIds ?? EMPTY_ARCHIVED_IDS;
  const stableLoanBillPairings = onboardingData.loanBillPairingByDebtId ?? EMPTY_PAIRINGS;

  const plan: PayoffPlanResult = useMemo(
    () =>
      calculatePayoffPlan(
        onboardingData.debts,
        onboardingData.strategy,
        onboardingData.extraMonthlyPayment,
        new Date(),
        currencyCode,
        householdTimeZone,
        archivedPaidOffIds,
        0, 0, 1, onboardingData.promoTermsByDebtId, onboardingData.customPayoffOrder,
      ),
    // Invalidate on household date rollover alongside inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onboardingData.debts, onboardingData.strategy, onboardingData.extraMonthlyPayment, currencyCode, householdTimeZone, archivedPaidOffIds, todayKey, onboardingData.promoTermsByDebtId, onboardingData.customPayoffOrder],
  );

  const progressDebts = useMemo(
    () =>
      onboardingData.debts.filter(
        item => (item.category === 'Credit card' || item.category === 'Personal loan') && !isPaidOffAccountArchived(item, archivedPaidOffIds),
      ),
    [onboardingData.debts, archivedPaidOffIds],
  );

  const progressPayoffPlan: PayoffPlanResult = useMemo(
    () =>
      calculatePayoffPlan(
        progressDebts,
        onboardingData.strategy,
        onboardingData.extraMonthlyPayment,
        new Date(),
        currencyCode,
        householdTimeZone,
        archivedPaidOffIds,
        0, 0, 1, onboardingData.promoTermsByDebtId, onboardingData.customPayoffOrder,
      ),
    // Invalidate on household date rollover alongside inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [progressDebts, onboardingData.strategy, onboardingData.extraMonthlyPayment, currencyCode, householdTimeZone, archivedPaidOffIds, todayKey, onboardingData.promoTermsByDebtId, onboardingData.customPayoffOrder],
  );

  const loanRuntime = useMemo(() => unifiedLoanRuntime({ debts: onboardingData.debts, bills: recurringBills, pairings: onboardingData.loanBillPairingByDebtId, archived: onboardingData.archivedPaidOffDebtIds, currency: currencyCode }), [onboardingData.debts, recurringBills, onboardingData.loanBillPairingByDebtId, onboardingData.archivedPaidOffDebtIds, currencyCode]);
  const loanBillPairs = loanRuntime.legacyPairs;
  const historicalLoanBillIds = loanRuntime.aliases;
  const canonicalPlanAliases = useMemo(() => Object.fromEntries(Object.entries(loanRuntime.aliases).filter(([id]) => !loanRuntime.legacyPairs[id] && !loanRuntime.excludedDebtIds.includes(id))), [loanRuntime]);
  const effectiveDebtSplitPlans = useMemo(() => resolveUnifiedDebtSplitPlans(onboardingData.debtPaymentSplitPlansByDebtId, onboardingData.billPaymentSplitPlansByBillId, canonicalPlanAliases), [onboardingData.debtPaymentSplitPlansByDebtId, onboardingData.billPaymentSplitPlansByBillId, canonicalPlanAliases]);
  const identityLoanBillPairs = useMemo(
    () => uniqueHistoricalBillIdByDebtId(onboardingData.loanBillPairingByDebtId),
    [onboardingData.loanBillPairingByDebtId],
  );
  const pairingAudit = loanRuntime.audit;
  const scheduledDebtAccounts = useMemo(() => onboardingData.debts.filter(debt => !loanRuntime.excludedDebtIds.includes(debt.id)), [onboardingData.debts, loanRuntime]);
  const incompleteLoanSchedules = useMemo(
    () => loansWithIncompleteSchedule(onboardingData.debts, archivedPaidOffIds),
    [onboardingData.debts, archivedPaidOffIds],
  );
  const debtById = useMemo(
    () => new Map(onboardingData.debts.map(debt => [debt.id, debt])),
    [onboardingData.debts],
  );
  const cashAccountById = useMemo(
    () => new Map(cashAccounts.map(account => [account.id, account])),
    [cashAccounts],
  );
  const linkedDebtByBillId = useMemo(
    () => new Map(Object.entries(identityLoanBillPairs).map(([debtId, billId]) => [billId, debtById.get(debtId)])),
    [identityLoanBillPairs, debtById],
  );
  const archivedLinkedBillIds = loanRuntime.excludedBillIds;
  const windowEndKey = addCalendarDays(todayKey, 10);
  const safeExtraWindowEndKey = addCalendarDays(todayKey, 14);
  const criticalEndKey = addCalendarDays(todayKey, 3);

  const currencyScale = getCurrency(currencyCode).scale;

  type HomeUpcomingItem = {
    id: string;
    name: string;
    dueDate: DateOnly;
    amount: number;
    isDebtItem: boolean;
    isPartiallyPaid: boolean;
    isPastDue: boolean;
    isCritical: boolean;
    totalPaid: number;
    settlementStatus: 'unpaid' | 'partially_paid' | 'pending_confirmation';
    isPendingConfirmation: boolean;
    pendingAmount: number;
    category?: string;
    installmentLabel?: string;
    payTarget: PayNowTarget;
  };

  const scheduledRows = useMemo(
    () =>
      getScheduledObligationRows({
        debts: scheduledDebtAccounts,
        recurringBills,
        transactions,
        asOfDate: todayKey,
        currencyCode,
        schedules: onboardingData.obligationSchedules,
        loanBillPairs,
        historicalBillIdsByDebtId: historicalLoanBillIds,
        excludedBillIds: archivedLinkedBillIds,
      }),
    [scheduledDebtAccounts, recurringBills, transactions, todayKey, currencyCode, onboardingData.obligationSchedules, loanBillPairs, historicalLoanBillIds, archivedLinkedBillIds],
  );

  const plannedInstallments = useMemo(
    () =>
      getPlannedDebtInstallments({
        rows: scheduledRows,
        plans: effectiveDebtSplitPlans,
        billPlans: onboardingData.billPaymentSplitPlansByBillId,
      historicalBillIdsByDebtId: historicalLoanBillIds,
        transactions,
        asOfDate: todayKey,
      }),
    [scheduledRows, effectiveDebtSplitPlans, onboardingData.billPaymentSplitPlansByBillId, historicalLoanBillIds, transactions, todayKey],
  );

  const { futureUpcomingItems, sortedUpcomingItems, safeExtraUpcomingItems } = useMemo(() => {
    const installmentsByRowId = new Map<string, typeof plannedInstallments>();
    for (const event of plannedInstallments) {
      const existing = installmentsByRowId.get(event.obligationId);
      if (existing) existing.push(event);
      else installmentsByRowId.set(event.obligationId, [event]);
    }

    const allUpcomingCandidates: HomeUpcomingItem[] = [];
    for (const row of scheduledRows) {
      const match = row.state.confirmedMatch;
      if (row.state.status === 'paid' || match.isSatisfied) continue;
      const linkedDebt = row.kind === 'bill' && row.bill ? linkedDebtByBillId.get(row.bill.id) : undefined;
      const baseName = row.kind === 'debt'
        ? (row.debt?.name ?? row.name.replace(/\s+minimum$/i, ''))
        : (linkedDebt?.name ?? row.bill?.name ?? row.name);
      const category = row.kind === 'debt' ? row.debt?.category : (linkedDebt?.category ?? row.bill?.category);
      const accountId = row.kind === 'debt' ? row.debt?.id : row.bill?.creditAccountId;
      const totalPaidMajor = moneyToMajor(match.totalPaid);
      const pendingAmountMajor = moneyToMajor(row.state.pendingAmount);
      const isPendingConfirmation = row.state.status === 'pending_confirmation';
      const settlementStatus = row.state.status as 'unpaid' | 'partially_paid' | 'pending_confirmation';
      const rowEvents = installmentsByRowId.get(row.id) ?? [];

      if (rowEvents.length > 0) {
        const confirmedPaidMinor = Math.max(0, row.requiredAmount.minorUnits - match.remainingAmount.minorUnits);
        for (const event of rowEvents) {
          if (event.status === 'covered') continue;
          if (event.date > safeExtraWindowEndKey) continue;
          const neededForTargetMinor = Math.max(0, event.cumulativeTargetMinor - confirmedPaidMinor);
          const installmentRemainingMinor = Math.min(event.amountMinor, match.remainingAmount.minorUnits, neededForTargetMinor);
          if (installmentRemainingMinor <= 0 && event.status !== 'pending') continue;
          const isPastDue = event.date < todayKey;
          const isCritical = isPastDue || event.date <= criticalEndKey;
          const installmentAmountMajor = installmentRemainingMinor / 10 ** currencyScale;
          const installmentPaidMinor = Math.max(0, event.amountMinor - installmentRemainingMinor);
          const installmentPartial = installmentPaidMinor > 0 && installmentRemainingMinor > 0;
          allUpcomingCandidates.push({
            id: `${row.id}:inst:${event.installment}`,
            name: baseName,
            dueDate: event.date,
            amount: installmentAmountMajor,
            isDebtItem: row.kind === 'debt' || Boolean(linkedDebt),
            isPartiallyPaid: installmentPartial || match.isPartiallyPaid,
            isPastDue,
            isCritical,
            totalPaid: installmentPartial ? installmentPaidMinor / 10 ** currencyScale : totalPaidMajor,
            settlementStatus: event.status === 'pending' ? 'pending_confirmation' : (installmentPartial || match.isPartiallyPaid) ? 'partially_paid' : 'unpaid',
            isPendingConfirmation: event.status === 'pending' || isPendingConfirmation,
            pendingAmount: pendingAmountMajor,
            category,
            installmentLabel: `Installment ${event.installment}`,
            payTarget: {
              type: row.kind,
              name: baseName,
              dueDate: row.dueDate,
              requiredAmount: moneyToMajor(row.requiredAmount),
              overridePayAmount: installmentAmountMajor,
              installmentLabel: `Installment ${event.installment} (${event.date})`,
              accountId,
              bill: row.bill,
              debt: row.debt,
            },
          });
        }
        continue;
      }

      if (row.dueDate > safeExtraWindowEndKey) continue;
      const isPastDue = row.dueDate < todayKey;
      const isCritical = isPastDue || row.dueDate <= criticalEndKey;
      allUpcomingCandidates.push({
        id: row.id,
        name: baseName,
        dueDate: row.dueDate,
        amount: moneyToMajor(match.remainingAmount),
        isDebtItem: row.kind === 'debt' || Boolean(linkedDebt),
        isPartiallyPaid: match.isPartiallyPaid,
        isPastDue,
        isCritical,
        totalPaid: totalPaidMajor,
        settlementStatus,
        isPendingConfirmation,
        pendingAmount: pendingAmountMajor,
        category,
        payTarget: {
          type: row.kind,
          name: baseName,
          dueDate: row.dueDate,
          requiredAmount: moneyToMajor(row.requiredAmount),
          accountId,
          bill: row.bill,
          debt: row.debt,
        },
      });
    }

    const visible = allUpcomingCandidates.filter(item => item.dueDate <= windowEndKey);
    const future = visible.filter(item => !item.isPastDue);
    const sorted = visible.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
    return { futureUpcomingItems: future, sortedUpcomingItems: sorted, safeExtraUpcomingItems: allUpcomingCandidates };
  }, [scheduledRows, plannedInstallments, linkedDebtByBillId, windowEndKey, safeExtraWindowEndKey, todayKey, criticalEndKey, currencyScale]);
  const safeExtra = useMemo(() => {
    if (!financeRecordsVerified || pairingAudit.divergentLinks.length || pairingAudit.invalidLinks.length) return null;
    const excludedBills = new Set(unifiedExcludedBillIds(onboardingData.loanBillPairingByDebtId, recurringBills, onboardingData.debts, archivedPaidOffIds));
    const reserveBills = recurringBills.filter(bill => !excludedBills.has(bill.id)).map(bill => ({
      ...bill, amount: calculateBillMonthlyReserveSafe(bill.amount, onboardingData.irregularBillScheduleByBillId?.[bill.id]?.frequency ?? 'monthly'),
    }));
    const unifiedLoans = selectUnifiedBudgetLoans(onboardingData.debts, archivedPaidOffIds);
    const month = todayKey.slice(0, 7);
    const expenses = summarizeMonthlyExpenses({ month, currencyCode, transactions, debts: onboardingData.debts, recurringBills, loanBillPairingByDebtId: onboardingData.loanBillPairingByDebtId, customCategoryLabelsByBillId: onboardingData.recurringBillCategoryLabelByBillId, archivedPaidOffDebtIds: archivedPaidOffIds, historicalBillIdsByDebtId: historicalLoanBillIds });
    const rollovers = calculateMonthlyCategoryRollovers({
      targetMonth: month,
      variableCategoryCaps: onboardingData.variableCategoryCaps,
      variableCategoryRollovers: onboardingData.variableCategoryRollovers,
      transactions,
      debts: onboardingData.debts,
      recurringBills,
      loanBillPairingByDebtId: onboardingData.loanBillPairingByDebtId,
      customCategoryLabelsByBillId: onboardingData.recurringBillCategoryLabelByBillId,
      archivedPaidOffDebtIds: archivedPaidOffIds,
      historicalBillIdsByDebtId: historicalLoanBillIds,
      currencyCode,
    });
    const singlePurchases = summarizeSinglePurchases(transactions, month, currencyCode);
    const variableCapOverage = calculateSafeExtraVariableCapOverage({
      categories: expenses.categories, variableCategoryCaps: onboardingData.variableCategoryCaps,
      rolloverSummaries: rollovers, singlePurchaseTxIds: new Set(singlePurchases.items.map(tx => tx.id)), currencyCode,
    });
    const goalContributions = trackingMode === 'debt'
      ? 0
      : savingsGoals
          .filter(goal => goal.active)
          .reduce((sum, goal) => sum + Math.max(0, goal.monthlyContributionTarget), 0);
    const cashflow = calculateMonthlyCashflow({
      monthlyIncome: calculateTotalMonthlyIncome(onboardingData.primaryIncomeAmount, onboardingData.primaryPayFrequency, onboardingData.additionalIncomes, currencyCode),
      recurringBills: reserveBills,
      monthlyDebtPlanPayment: plan.monthlyTotalPayment,
      unifiedLoans,
      pairedDebtMinimums: unifiedLoans.filter(loan => loan.category === 'Auto loan').reduce((sum, loan) => sum + loan.minimumPayment, 0),
      singlePurchasesTotal: singlePurchases.total,
      currencyCode,
    });
    return calculateSafeExtraToday({ remainingMonthlyCashflow: cashflow.remainingFreeCashflow, unsettled14dObligations: safeExtraUpcomingItems.reduce((sum, item) => sum + item.amount, 0), variableCapOverage, goalContributions, currencyCode });
  }, [financeRecordsVerified, pairingAudit, onboardingData, recurringBills, archivedPaidOffIds, todayKey, currencyCode, transactions, historicalLoanBillIds, plan.monthlyTotalPayment, safeExtraUpcomingItems, savingsGoals, trackingMode]);
  const monthlyIncomeTotal = useMemo(
    () => calculateTotalMonthlyIncome(onboardingData.primaryIncomeAmount, onboardingData.primaryPayFrequency, onboardingData.additionalIncomes, currencyCode),
    [onboardingData.primaryIncomeAmount, onboardingData.primaryPayFrequency, onboardingData.additionalIncomes, currencyCode],
  );
  const currentMonthCashflowTrend = useMemo(
    () => calculateMonthlyCashflowTrends({
      months: [todayKey.slice(0, 7)],
      monthlyIncome: monthlyIncomeTotal,
      transactions,
      debts: onboardingData.debts,
      recurringBills,
      loanBillPairingByDebtId: onboardingData.loanBillPairingByDebtId,
      archivedPaidOffDebtIds: archivedPaidOffIds,
      historicalBillIdsByDebtId: historicalLoanBillIds,
      currencyCode,
    })[0],
    [todayKey, monthlyIncomeTotal, transactions, onboardingData.debts, recurringBills, onboardingData.loanBillPairingByDebtId, archivedPaidOffIds, historicalLoanBillIds, currencyCode],
  );
  const isZeroDebtVerified = useMemo(
    () =>
      Boolean(financeRecordsVerified) &&
      onboardingData.debts.every(d => d.balance <= 0 || isPaidOffAccountArchived(d, archivedPaidOffIds)),
    [financeRecordsVerified, onboardingData.debts, archivedPaidOffIds],
  );
  const zeroDebtSavingsRate = useMemo(() => {
    if (monthlyIncomeTotal <= 0) return null;
    return currentMonthCashflowTrend?.savingsRatePercent ?? null;
  }, [monthlyIncomeTotal, currentMonthCashflowTrend]);
  const [addExpenseTrigger, setAddExpenseTrigger] = useState(0);
  const [externalNavRequest, setExternalNavRequest] = useState<{ nonce: number; tab: NavigationTabIconName; section?: string } | undefined>(undefined);
  const [showPaydaySimulate, setShowPaydaySimulate] = useState(false);
  const [homeStrategyDraftHandoff, setHomeStrategyDraftHandoff] = useState<{ nonce: number; monthlyExtra: number; oneTimeExtraAmount: number; oneTimeExtraDate: string } | null>(null);
  const handoffNonceRef = useRef(0);
  const handleOpenPaydaySimulate = useCallback(() => setShowPaydaySimulate(true), []);
  const handleClosePaydaySimulate = useCallback(() => setShowPaydaySimulate(false), []);
  const handleOpenPaydayInStrategy = useCallback((handoff: { monthlyExtra: number; oneTimeExtraAmount: number; oneTimeExtraDate: string }) => {
    setHomeStrategyDraftHandoff({ nonce: ++handoffNonceRef.current, ...handoff });
    setExternalNavRequest(prev => ({ nonce: (prev?.nonce ?? 0) + 1, tab: 'debt', section: 'Strategy' }));
  }, []);
  const homeForecast = useMemo(
    () => buildForecastPaydayWindows({
      todayDate: todayKey,
      horizonDays: 30,
      primaryIncomeAmount: onboardingData.primaryIncomeAmount ?? 0,
      primaryIncomeName: onboardingData.primaryIncomeName,
      primaryPayFrequency: onboardingData.primaryPayFrequency,
      primaryPaydayDate: onboardingData.primaryPaydayDate,
      primarySemiMonthlyDays: onboardingData.primarySemiMonthlyDays,
      additionalIncomes: onboardingData.additionalIncomes,
      recurringBills,
      debts: onboardingData.debts,
      transactions,
      currencyCode,
      irregularBillScheduleByBillId: onboardingData.irregularBillScheduleByBillId,
      obligationSchedules: onboardingData.obligationSchedules,
      loanBillPairingByDebtId: onboardingData.loanBillPairingByDebtId,
      archivedPaidOffDebtIds: archivedPaidOffIds,
      historicalBillIdsByDebtId: historicalLoanBillIds,
      excludedObligationDebtIds: loanRuntime.excludedDebtIds,
      excludedObligationBillIds: archivedLinkedBillIds,
    }),
    [
      todayKey,
      onboardingData.primaryIncomeAmount,
      onboardingData.primaryIncomeName,
      onboardingData.primaryPayFrequency,
      onboardingData.primaryPaydayDate,
      onboardingData.primarySemiMonthlyDays,
      onboardingData.additionalIncomes,
      recurringBills,
      onboardingData.debts,
      transactions,
      currencyCode,
      onboardingData.irregularBillScheduleByBillId,
      onboardingData.obligationSchedules,
      onboardingData.loanBillPairingByDebtId,
      archivedPaidOffIds,
      historicalLoanBillIds,
      loanRuntime.excludedDebtIds,
      archivedLinkedBillIds,
    ],
  );
  const nearestPaydayWindow = useMemo(() => {
    const prePaydayWindow = homeForecast.windows.find(
      w => w.kind === 'before_first_payday' || w.kind === 'previous_payday',
    );
    const nextPayday = homeForecast.windows.find(w => w.kind === 'payday')?.paydayDate ?? '';
    if (!prePaydayWindow && !nextPayday) return null;
    return {
      dueBeforeNextPayday: prePaydayWindow ? prePaydayWindow.billsTotal : 0,
      projectedInMinusOut: homeForecast.projectedInMinusOut,
      nextPaydayDate: nextPayday,
    };
  }, [homeForecast]);
  const dueBeforeNextPaydayMinorUnits = useMemo(
    () => nearestPaydayWindow ? moneyFromMajor(nearestPaydayWindow.dueBeforeNextPayday, currencyCode).minorUnits : null,
    [nearestPaydayWindow, currencyCode],
  );
  const liquidCashTotal = useMemo(() => {
    const liquid = cashAccounts.filter(account => isLiquidCashType(account.accountType));
    if (!liquid.length) return null;
    return liquid.reduce((sum, account) => sum + account.balance, 0);
  }, [cashAccounts]);
  const lastAddExpenseNonceRef = useRef(0);
  useEffect(() => {
    if (pendingAddExpenseNonce === 0) {
      lastAddExpenseNonceRef.current = 0;
      return;
    }
    if (pendingAddExpenseNonce > lastAddExpenseNonceRef.current) {
      lastAddExpenseNonceRef.current = pendingAddExpenseNonce;
      setShowSettings(false);
      setExternalNavRequest(prev => ({ nonce: (prev?.nonce ?? 0) + 1, tab: 'transactions', section: 'History' }));
      setAddExpenseTrigger(value => value + 1);
      onConsumePendingAddExpense?.();
    }
  }, [pendingAddExpenseNonce, onConsumePendingAddExpense]);

  useEffect(() => {
    if (!financeRecordsVerified) return;
    const safeToSpendText =
      monthlyIncomeTotal > 0 && safeExtra
        ? formatCurrency(safeExtra.safeExtraAmount, currencySymbol)
        : formatCurrency(0, currencySymbol);
    const subtitleText =
      monthlyIncomeTotal <= 0
        ? 'Add monthly income in Budget'
        : safeExtra?.status === 'deficit'
          ? 'Over planned budget'
          : safeExtra?.status === 'tight'
            ? 'Tight cashflow · 14d bills covered'
            : 'Available after bills & 14d due';
    syncAndroidHomeWidget({
      safeToSpendText,
      subtitleText,
      statusLabel: 'Safe to Spend',
      updatedAtText: `Updated ${todayKey}`,
    });
  }, [financeRecordsVerified, monthlyIncomeTotal, safeExtra, currencySymbol, todayKey]);
  const assetsExcludedBillIds = useMemo(() => {
    const excluded = new Set<string>(archivedLinkedBillIds);
    for (const bill of recurringBills) {
      if (bill.paymentMethod === 'credit') excluded.add(bill.id);
    }
    for (const billId of linkedDebtByBillId.keys()) excluded.add(billId);
    for (const aliasIds of Object.values(historicalLoanBillIds)) {
      for (const billId of aliasIds) excluded.add(billId);
    }
    for (const link of pairingAudit.divergentLinks) excluded.add(link.bill.id);
    for (const item of pairingAudit.invalidLinks) {
      if (item.billId) excluded.add(item.billId);
      if (item.bill?.id) excluded.add(item.bill.id);
    }
    return excluded;
  }, [archivedLinkedBillIds, recurringBills, linkedDebtByBillId, historicalLoanBillIds, pairingAudit]);

  const isAssetsVisibleBill = useCallback(
    (bill: RecurringBill | undefined) =>
      !bill || (bill.paymentMethod !== 'credit' && !assetsExcludedBillIds.has(bill.id)),
    [assetsExcludedBillIds],
  );

  const displaySortedUpcomingItems = useMemo(
    () =>
      trackingMode === 'assets'
        ? sortedUpcomingItems.filter(item => !item.isDebtItem && isAssetsVisibleBill(item.payTarget.bill))
        : sortedUpcomingItems,
    [trackingMode, sortedUpcomingItems, isAssetsVisibleBill],
  );
  const displayFutureUpcomingItems = useMemo(
    () =>
      trackingMode === 'assets'
        ? futureUpcomingItems.filter(item => !item.isDebtItem && isAssetsVisibleBill(item.payTarget.bill))
        : futureUpcomingItems,
    [trackingMode, futureUpcomingItems, isAssetsVisibleBill],
  );
  const upcomingItems = useMemo(
    () => displaySortedUpcomingItems.slice(0, 4),
    [displaySortedUpcomingItems],
  );

  const overdueItems = useMemo(
    () =>
      calculateOverdueObligations({
        debts: scheduledDebtAccounts,
        recurringBills,
        transactions,
        asOfDate: todayKey,
        currencyCode,
        schedules: onboardingData.obligationSchedules,
        loanBillPairs,
        historicalBillIdsByDebtId: historicalLoanBillIds,
        excludedBillIds: archivedLinkedBillIds,
      }),
    [
      scheduledDebtAccounts,
      recurringBills,
      transactions,
      todayKey,
      currencyCode,
      onboardingData.obligationSchedules,
      loanBillPairs,
      historicalLoanBillIds,
      archivedLinkedBillIds,
    ],
  );
  const displayOverdueItems = useMemo(
    () =>
      trackingMode === 'assets'
        ? overdueItems.filter(item => item.kind !== 'debt' && isAssetsVisibleBill(item.bill))
        : overdueItems,
    [trackingMode, overdueItems, isAssetsVisibleBill],
  );
  const pendingTxCount = useMemo(
    () => transactions.filter(tx => tx.isPending && !tx.deletedAt).length,
    [transactions],
  );
  const displayPendingTxCount = useMemo(
    () => (trackingMode === 'assets'
      ? transactions.filter(tx => tx.isPending && !tx.deletedAt && classifyCategoryDirection(tx.category) === 'cash_only').length
      : pendingTxCount),
    [trackingMode, transactions, pendingTxCount],
  );
  const scopedFocusTransactions = useMemo(
    () =>
      filterTransactionsForFocus(transactions, trackingMode, {
        debts: onboardingData.debts,
        archivedPaidOffDebtIds: archivedPaidOffIds,
        recurringBills,
        loanBillPairingByDebtId: onboardingData.loanBillPairingByDebtId,
        historicalBillIdsByDebtId: historicalLoanBillIds,
        currencyCode,
      }),
    [
      transactions,
      trackingMode,
      onboardingData.debts,
      archivedPaidOffIds,
      recurringBills,
      onboardingData.loanBillPairingByDebtId,
      historicalLoanBillIds,
      currencyCode,
    ],
  );
  const recentTxs = useMemo(
    () =>
      scopedFocusTransactions
        .filter(t => t.deletedAt === null)
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
        .slice(0, 3),
    [scopedFocusTransactions],
  );
  const homeActiveDebts = useMemo(
    () => onboardingData.debts.filter(item => !isPaidOffAccountArchived(item, archivedPaidOffIds)),
    [onboardingData.debts, archivedPaidOffIds],
  );
  const incomeConfigured = useMemo(
    () =>
      isIncomeConfigured({
        primaryIncomeAmount: onboardingData.primaryIncomeAmount,
        primaryMonthlyIncome: onboardingData.primaryMonthlyIncome,
        additionalIncomes: onboardingData.additionalIncomes,
        incomeExplicitZero,
      }),
    [onboardingData.primaryIncomeAmount, onboardingData.primaryMonthlyIncome, onboardingData.additionalIncomes, incomeExplicitZero],
  );
  const netWorthSummary = useMemo(
    () => calculateNetWorth({ cashAccounts, debts: onboardingData.debts, archivedPaidOffDebtIds: archivedPaidOffIds, currencyCode }),
    [cashAccounts, onboardingData.debts, archivedPaidOffIds, currencyCode],
  );
  const homeHero = useMemo(() => {
    const hasPairingIssue = trackingMode === 'all' && hasUnresolvedLegacyLoanLinks(pairingAudit);
    const divergentDebtIds = [
      ...pairingAudit.divergentLinks.map(link => link.debt.id),
      ...pairingAudit.invalidLinks.map(item => item.debtId),
    ];
    const excludedBillIdSet = new Set(
      unifiedExcludedBillIds(
        onboardingData.loanBillPairingByDebtId,
        recurringBills,
        onboardingData.debts,
        archivedPaidOffIds,
        divergentDebtIds,
      ),
    );
    const activeBills = recurringBills.filter(
      bill => !excludedBillIdSet.has(bill.id) && (trackingMode !== 'assets' || bill.paymentMethod !== 'credit'),
    );
    const reserveBills = activeBills.map(bill => ({
      ...bill,
      amount: calculateBillMonthlyReserveSafe(
        bill.amount,
        onboardingData.irregularBillScheduleByBillId?.[bill.id]?.frequency ?? 'monthly',
      ),
    }));
    const unifiedLoans =
      trackingMode === 'assets'
        ? []
        : selectUnifiedBudgetLoans(homeActiveDebts, archivedPaidOffIds, divergentDebtIds);
    const month = todayKey.slice(0, 7);
    const debtCommitment =
      trackingMode === 'assets'
        ? { accounts: [], cards: [], extra: 0, total: 0 }
        : selectDebtPlanCommitment(homeActiveDebts, onboardingData.extraMonthlyPayment, currencyCode);
    const scopedDebts = trackingMode === 'assets' ? [] : onboardingData.debts;
    const scopedBillsForExpenses = trackingMode === 'assets' ? activeBills : recurringBills;
    const expenses = summarizeMonthlyExpenses({
      month,
      currencyCode,
      transactions: scopedFocusTransactions,
      debts: scopedDebts,
      recurringBills: scopedBillsForExpenses,
      loanBillPairingByDebtId: onboardingData.loanBillPairingByDebtId,
      customCategoryLabelsByBillId: onboardingData.recurringBillCategoryLabelByBillId,
      archivedPaidOffDebtIds: archivedPaidOffIds,
      historicalBillIdsByDebtId: historicalLoanBillIds,
    });
    const rollovers = calculateMonthlyCategoryRollovers({
      targetMonth: month,
      variableCategoryCaps: onboardingData.variableCategoryCaps,
      variableCategoryRollovers: onboardingData.variableCategoryRollovers,
      transactions: scopedFocusTransactions,
      debts: scopedDebts,
      recurringBills: scopedBillsForExpenses,
      loanBillPairingByDebtId: onboardingData.loanBillPairingByDebtId,
      customCategoryLabelsByBillId: onboardingData.recurringBillCategoryLabelByBillId,
      archivedPaidOffDebtIds: archivedPaidOffIds,
      historicalBillIdsByDebtId: historicalLoanBillIds,
      currencyCode,
    });
    const categoryBreakdown = calculateCategoryBreakdown({
      recurringBills: reserveBills,
      customCategoryLabelsByBillId: onboardingData.recurringBillCategoryLabelByBillId,
      monthlyIncome: monthlyIncomeTotal,
      monthlyDebtPlanPayment: debtCommitment.total,
      unifiedLoans,
      currencyCode,
    });
    const cashflow = calculateMonthlyCashflow({
      monthlyIncome: monthlyIncomeTotal,
      recurringBills: reserveBills,
      monthlyDebtPlanPayment: debtCommitment.total,
      unifiedLoans,
      currencyCode,
    });
    const goalContributionsTotal = trackingMode === 'debt'
      ? 0
      : savingsGoals
          .filter(goal => goal.active)
          .reduce((sum, goal) => sum + Math.max(0, goal.monthlyContributionTarget), 0);
    const safeToSpendSummary = calculateSafeToSpendSummary({
      monthlyIncome: monthlyIncomeTotal,
      billsAndDebtCommitments: cashflow.totalCommitments,
      categoryCommitmentsByKey: Object.fromEntries(categoryBreakdown.map(c => [c.categoryKey, c.amount])),
      variableCategoryCaps: onboardingData.variableCategoryCaps,
      rolloverSummaries: rollovers,
      actualSpendingByKey: Object.fromEntries(expenses.categories.map(c => [c.categoryKey, c.amount])),
      goalContributionsTotal,
      currencyCode,
    });
    const safeToSpendDisplay = resolveSafeToSpendDisplay(
      safeToSpendSummary,
      incomeConfigured && !hasPairingIssue,
      currencyCode,
    );
    const hasLiquidAccounts = cashAccounts.some(account => isLiquidCashType(account.accountType));
    return resolveHomeHeroState({
      trackingMode,
      netWorthSummary,
      hasAssetAccounts: cashAccounts.length > 0,
      hasActiveDebt: netWorthSummary.activeDebtCount > 0,
      hasLiquidAccounts,
      safeToSpendDisplay,
      incomeConfigured,
    });
  }, [
    trackingMode,
    pairingAudit,
    onboardingData,
    recurringBills,
    archivedPaidOffIds,
    homeActiveDebts,
    currencyCode,
    todayKey,
    scopedFocusTransactions,
    historicalLoanBillIds,
    monthlyIncomeTotal,
    savingsGoals,
    incomeConfigured,
    cashAccounts,
    netWorthSummary,
  ]);
  const featuredSavingsGoal = useMemo(() => {
    const active = savingsGoals.filter(goal => goal.active);
    if (active.length === 0) return null;
    const rankBucket = (goal: SavingsGoal) => {
      if (goal.targetDate && goal.targetDate >= todayKey) return 0;
      if (goal.targetDate) return 1;
      return 2;
    };
    return [...active].sort((a, b) => {
      const bucketDiff = rankBucket(a) - rankBucket(b);
      if (bucketDiff !== 0) return bucketDiff;
      if (a.targetDate && b.targetDate && a.targetDate !== b.targetDate) {
        return a.targetDate.localeCompare(b.targetDate);
      }
      return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
    })[0];
  }, [savingsGoals, todayKey]);
  const pairingReviewCount = pairingAudit.divergentLinks.length + pairingAudit.invalidLinks.length;
  const hasWelcomeAttention = displayOverdueItems.length > 0 || displaySortedUpcomingItems.length > 0 || displayPendingTxCount > 0 || (trackingMode !== 'assets' && pairingReviewCount > 0);

  useEffect(() => {
    if (!financeRecordsVerified || welcomeShownRef.current) return;
    const id = setTimeout(() => {
      if (welcomeShownRef.current) return;
      welcomeShownRef.current = true;
      if (hasWelcomeAttention) {
        setWelcomePending(true);
      }
    }, 0);
    return () => clearTimeout(id);
  }, [financeRecordsVerified, hasWelcomeAttention]);

  const clearErrors = useCallback(() => setLocalError(''), []);

  const openSettings = useCallback(() => {
    clearErrors();
    setShowSettings(true);
  }, [clearErrors]);

  const closeSettings = useCallback(() => {
    setShowSettings(false);
  }, []);

  const startNewAccountDraft = useCallback(() => {
    if (savingRef.current) return false;
    clearErrors();
    draftDebtIdRef.current = null;
    draftDebtPaidTodayRef.current = {};
    return true;
  }, [clearErrors]);

  const openNewDebtEditor = useCallback((
    category: DebtCategory = 'Credit card',
    prefill?: { name?: string; minimumPayment?: string; dueDay?: string },
  ) => {
    if (!startNewAccountDraft()) return;
    debtEditorKeyRef.current += 1;
    setDebtEditorSession({
      key: debtEditorKeyRef.current,
      editingDebt: null,
      initialDraft: {
        category,
        name: prefill?.name ?? '',
        balance: '',
        originalBalance: '',
        apr: '',
        minimumPayment: prefill?.minimumPayment ?? '',
        minimumMode: prefill?.minimumPayment?.trim() ? 'manual' : 'auto',
        mortgageEscrow: '',
        defaultPrincipal: '',
        defaultInterest: '',
        dueDay: prefill?.dueDay ?? '',
        creditLimit: '',
        annualFeeAmount: '',
        annualFeeNextDate: '',
      },
      initialShowMoreDetails: false,
    });
  }, [startNewAccountDraft]);

  const openEditDebtEditor = useCallback((item: DebtItem) => {
    clearErrors();
    draftDebtIdRef.current = null;
    draftDebtPaidTodayRef.current = {};
    debtEditorKeyRef.current += 1;
    setDebtEditorSession({
      key: debtEditorKeyRef.current,
      editingDebt: item,
      initialDraft: {
        category: item.category,
        name: item.name,
        balance: formatEditableMoney(item.balance, currencyCode),
        originalBalance: item.originalBalance !== null ? formatEditableMoney(item.originalBalance, currencyCode) : '',
        apr: String(item.apr),
        minimumPayment: formatEditableMoney(item.minimumPayment, currencyCode),
        minimumMode: 'manual',
        mortgageEscrow: onboardingData.mortgageEscrowByDebtId?.[item.id] !== undefined
          ? formatEditableMoney(onboardingData.mortgageEscrowByDebtId[item.id], currencyCode)
          : '',
        defaultPrincipal: onboardingData.loanPaymentBreakdownByDebtId?.[item.id]?.principal !== undefined
          ? formatEditableMoney(onboardingData.loanPaymentBreakdownByDebtId[item.id].principal, currencyCode)
          : '',
        defaultInterest: onboardingData.loanPaymentBreakdownByDebtId?.[item.id]?.interest !== undefined
          ? formatEditableMoney(onboardingData.loanPaymentBreakdownByDebtId[item.id].interest, currencyCode)
          : '',
        dueDay: item.dueDay !== null ? String(item.dueDay) : '',
        creditLimit: item.creditLimit !== null ? formatEditableMoney(item.creditLimit, currencyCode) : '',
        annualFeeAmount: item.annualFeeAmount != null ? formatEditableMoney(item.annualFeeAmount, currencyCode) : '',
        annualFeeNextDate: item.annualFeeNextDueDate ?? '',
      },
      initialShowMoreDetails:
        item.originalBalance !== null ||
        item.creditLimit !== null ||
        item.annualFeeAmount != null ||
        Boolean(item.annualFeeNextDueDate),
    });
  }, [clearErrors, currencyCode, onboardingData.mortgageEscrowByDebtId, onboardingData.loanPaymentBreakdownByDebtId]);

  const closeDebtEditor = useCallback(() => {
    clearErrors();
    setDebtEditorSession(null);
    draftDebtIdRef.current = null;
    draftDebtPaidTodayRef.current = {};
  }, [clearErrors]);

  const saveDebtRecord = useCallback(async (
    targetDebtId: string | null,
    draft: DebtDetailsDraft,
    { isDraftFlow }: { isDraftFlow: boolean },
  ): Promise<boolean> => {
    requireConfirmedSettings();
    if (savingRef.current) throw new Error('Another change is still saving. Try again in a moment.');
    const currentData = latestOnboardingRef.current;
    const existingDebt = targetDebtId ? currentData.debts.find(d => d.id === targetDebtId) : undefined;
    if (targetDebtId) {
      const allowed = canEditDebtCategoryWithPairings(currentData.loanBillPairingByDebtId, targetDebtId, draft.category, recurringBills);
      if (!allowed.valid) throw new Error(allowed.error);
    }
    const balanceNum = parseMoneyInput(draft.balance, currencyCode, true);
    const aprNum = parsePercentInput(draft.apr);
    const studentRepaymentUnset = draft.category === 'Student loan' && !draft.dueDay.trim();
    const minNum = balanceNum === null || aprNum === null
      ? null
      : draft.minimumMode === 'auto'
        ? estimateMinimumPayment(balanceNum, aprNum, currencyCode)
        : parseMoneyInput(studentRepaymentUnset && !draft.minimumPayment.trim() ? '0' : draft.minimumPayment, currencyCode);
    const escrowNum = draft.category === 'Mortgage' && draft.mortgageEscrow.trim()
      ? parseMoneyInput(draft.mortgageEscrow, currencyCode)
      : null;

    if (!draft.name.trim()) {
      throw new Error('Please enter a name for this debt account.');
    }
    if (balanceNum === null) {
      throw new Error('Please enter a valid balance.');
    }
    if (aprNum === null || aprNum < 0 || aprNum > 100) {
      throw new Error('Please enter a valid APR percentage between 0% and 100%.');
    }
    if (minNum === null || minNum < 0 || (!studentRepaymentUnset && balanceNum > 0 && minNum <= 0)) {
      throw new Error(balanceNum > 0
        ? 'Please enter a minimum monthly payment greater than zero for a positive balance.'
        : 'Please enter a valid minimum monthly payment.');
    }
    if (draft.category === 'Mortgage' && draft.mortgageEscrow.trim() && (escrowNum === null || escrowNum < 0 || escrowNum > minNum)) {
      throw new Error('Mortgage escrow must be a valid amount between zero and the monthly payment.');
    }
    const breakdownValidation = validateLoanPaymentBreakdownDraft({
      category: draft.category,
      minimumPayment: minNum,
      principalInput: draft.defaultPrincipal ?? '',
      interestInput: draft.defaultInterest ?? '',
      escrowInput: draft.mortgageEscrow,
      currencyCode,
    });
    if (!breakdownValidation.valid) {
      throw new Error(breakdownValidation.error);
    }

    const dueDayNum = draft.dueDay.trim() ? Number(draft.dueDay.trim()) : null;
    if (dueDayNum !== null && (!Number.isInteger(dueDayNum) || dueDayNum < 1 || dueDayNum > 31)) {
      throw new Error('Due day must be between 1 and 31.');
    }
    if (!existingDebt && balanceNum > 0 && (draft.category === 'Mortgage' || draft.category === 'Auto loan') && dueDayNum === null) {
      throw new Error('Please select a due day for this loan.');
    }

    const origNum = draft.originalBalance.trim() ? parseMoneyInput(draft.originalBalance, currencyCode) : null;
    if (draft.originalBalance.trim() && (origNum === null || origNum <= 0)) {
      throw new Error('Please enter a valid original balance greater than zero.');
    }
    const isCreditCard = draft.category === 'Credit card';
    const limitNum = isCreditCard && draft.creditLimit.trim() ? parseMoneyInput(draft.creditLimit, currencyCode) : null;
    if (isCreditCard && draft.creditLimit.trim() && (limitNum === null || limitNum <= 0)) {
      throw new Error('Please enter a valid credit limit greater than zero.');
    }
    const annualFeeNum = isCreditCard && draft.annualFeeAmount.trim() ? parseMoneyInput(draft.annualFeeAmount, currencyCode) : null;
    let annualFeeDate: DateOnly | null = null;
    if (isCreditCard && draft.annualFeeAmount.trim() && (annualFeeNum === null || annualFeeNum <= 0)) {
      throw new Error('Enter a valid annual fee amount greater than zero.');
    }
    if (isCreditCard && (annualFeeNum == null) !== !draft.annualFeeNextDate.trim()) {
      throw new Error('Enter both the annual fee amount and next renewal date, or clear both.');
    }
    if (isCreditCard && draft.annualFeeNextDate.trim()) {
      try { annualFeeDate = parseDateOnly(draft.annualFeeNextDate.trim()); }
      catch { throw new Error('Enter the next annual-fee date as YYYY-MM-DD.'); }
    }

    const debtId = existingDebt?.id ?? (isDraftFlow ? (draftDebtIdRef.current ??= ExpoCrypto.randomUUID()) : targetDebtId!);
    const isDraftDebt = isDraftFlow && draftDebtIdRef.current === debtId;
    const today = currentHouseholdDate(householdTimeZone);
    const key = obligationScheduleKey('debt', debtId);
    const priorSchedule = currentData.obligationSchedules?.[key];
    let paidToday = isDraftFlow ? (draftDebtPaidTodayRef.current[debtId] ?? false) : false;
    savingRef.current = true;
    setSaving(true);

    try {
      if (dueDayNum !== null && (!isDraftFlow || draftDebtPaidTodayRef.current[debtId] === undefined) && shouldAskPaidToday({
        dueDay: dueDayNum, today, isNew: isDraftDebt, legacyDueDay: existingDebt?.dueDay, hasSchedule: Boolean(priorSchedule),
      })) {
        const answer = await confirmObligationPaidToday();
        if (answer === null) return false;
        paidToday = answer;
        if (isDraftFlow) draftDebtPaidTodayRef.current[debtId] = answer;
      }
      const dateEdit = existingDebt && dueDayNum !== null ? await chooseObligationDueDateEdit({
        current: currentData, today, dueDay: dueDayNum, currencyCode, transactions, recurringBills, debt: existingDebt,
      }) : undefined;
      const debtInput = {
        id: debtId,
        name: draft.name.trim(),
        category: draft.category,
        balance: balanceNum,
        originalBalance: origNum,
        apr: aprNum,
        minimumPayment: minNum,
        dueDay: dueDayNum,
        creditLimit: limitNum,
        annualFeeAmount: annualFeeNum,
        annualFeeNextDueDate: annualFeeDate,
        serverVersion: existingDebt?.serverVersion,
      };
      const unified = draft.category === 'Mortgage' || draft.category === 'Auto loan';
      const loanSettings = unified ? prepareUnifiedLoanSettings({
        current: currentData,
        debt: {
          ...debtInput,
          createdAt: existingDebt?.createdAt ?? new Date().toISOString(),
          updatedAt: existingDebt?.updatedAt ?? existingDebt?.createdAt ?? new Date().toISOString(),
        },
        bills: recurringBills,
        today,
        currency: currencyCode,
        paidToday,
        dateEdit,
        escrow: escrowNum,
        paymentBreakdown: breakdownValidation.breakdown,
      }) : undefined;
      const legacyBill = recurringBills.find(bill => bill.id === currentData.loanBillPairingByDebtId?.[debtId]?.billId);
      const updated = await upsertUserDebt(currentData, debtInput, loanSettings, legacyBill);
      latestOnboardingRef.current = updated;
      onUpdateOnboardingData(updated);
      let settingsData = updated;
      if (!unified) {
      if (dueDayNum !== null) {
        const schedule = prepareObligationEditorSchedule({
          kind: 'debt', id: debtId, today, timeZone: householdTimeZone,
          dueDay: dueDayNum, amount: parseMoney(String(minNum), currencyCode),
          legacyDueDay: existingDebt?.dueDay ?? undefined,
          legacyAmount: existingDebt?.dueDay !== null && existingDebt?.dueDay !== undefined
            ? parseMoney(String(existingDebt.minimumPayment), currencyCode)
            : undefined,
          createdAt: existingDebt?.createdAt ?? settingsData.debts.find(d => d.id === debtId)?.createdAt ?? new Date().toISOString(),
          isNew: isDraftDebt, paidToday, existing: priorSchedule, ...dateEdit,
        });
        const savedSettings = await saveObligationEditorSchedule({ current: settingsData, key, schedule, session });
        settingsData = savedSettings;
        latestOnboardingRef.current = savedSettings;
        onUpdateOnboardingData(savedSettings);
      } else if (priorSchedule) {
        const savedSettings = await removeObligationEditorSchedule({ current: settingsData, key, session });
        settingsData = savedSettings;
        latestOnboardingRef.current = savedSettings;
        onUpdateOnboardingData(savedSettings);
      }
      }
      if (isDraftFlow) {
        draftDebtIdRef.current = null;
        delete draftDebtPaidTodayRef.current[debtId];
      }
      return true;
    } catch (error) {
      if (error instanceof Error && (error.name === 'FinancialSettingsUncertainError' || error.name === 'DebtWriteUncertainError' || error.name === 'DebtWriteConflictError')) markSettingsUncertain();
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [requireConfirmedSettings, recurringBills, currencyCode, householdTimeZone, transactions, session, onUpdateOnboardingData, markSettingsUncertain]);

  const handleSaveDebt = useCallback(async (targetDebtId: string | null, draft: DebtDetailsDraft): Promise<boolean> => {
    clearErrors();
    try {
      const saved = await saveDebtRecord(targetDebtId, draft, { isDraftFlow: true });
      if (saved) {
        setDebtEditorSession(null);
      }
      return saved;
    } catch (err) {
      setLocalError(err instanceof Error && err.message ? err.message : 'Unable to save debt account.');
      return false;
    }
  }, [clearErrors, saveDebtRecord]);

  const handleSaveNewDebt = useCallback(async (draft: DebtDetailsDraft): Promise<boolean> => {
    clearErrors();
    const saved = await saveDebtRecord(null, draft, { isDraftFlow: true });
    if (saved) setDebtEditorSession(null);
    return saved;
  }, [clearErrors, saveDebtRecord]);

  const handleDeleteDebt = useCallback(async (debtId: string) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    clearErrors();
    try {
      const currentData = latestOnboardingRef.current;
      const localBillId = validatedLoanBillLinks(currentData.loanBillPairingByDebtId, recurringBills, currentData.debts)[debtId] ?? null;
      const relation = currentData.loanBillPairingByDebtId?.[debtId];
      if (relation?.status === 'linked' && relation.billId !== localBillId) throw new Error('This loan has historical bill references that cannot be safely validated for deletion. No records were removed.');
      const { data: updated, receipt } = await deleteUserDebt(currentData, debtId, localBillId);
      latestOnboardingRef.current = updated;
      onUpdateOnboardingData(updated);
      if (receipt) {
        const removedTransactionIds = new Set(transactions.filter(transaction =>
          transaction.accountId === debtId || Boolean(receipt.billId && transactionHasBillId(transaction, receipt.billId)),
        ).map(transaction => transaction.id));
        onUpdateTransactions?.(transactions.filter(transaction =>
          transaction.accountId !== debtId && !(receipt.billId && transactionHasBillId(transaction, receipt.billId)),
        ));
        if (receipt.billId) {
          onUpdateRecurringBills?.(recurringBills.filter(bill => bill.id !== receipt.billId));
        }
        onUpdateReconciliationAnchors?.(reconciliationAnchors.filter(anchor =>
          anchor.accountId !== debtId && !(anchor.createdAdjustmentId && removedTransactionIds.has(anchor.createdAdjustmentId)),
        ));
      }
      if (editingDebtId === debtId) {
        setDebtEditorSession(null);
        draftDebtIdRef.current = null;
        delete draftDebtPaidTodayRef.current[debtId];
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to delete debt account.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [clearErrors, recurringBills, transactions, onUpdateOnboardingData, onUpdateTransactions, onUpdateRecurringBills, onUpdateReconciliationAnchors, reconciliationAnchors, editingDebtId]);

  const reconcileSettingsSave = useCallback(async () => {
    if (!session || checkingSettings) return;
    setCheckingSettings(true);
    try {
      const fresh = await loadUserOnboardingData(session, { householdId: onboardingData.householdId });
      if (fresh.userId !== onboardingData.userId || fresh.householdId !== onboardingData.householdId) throw new Error('The active household changed.');
      latestOnboardingRef.current = fresh;
      onUpdateOnboardingData(fresh);
      settingsUncertainRef.current = false;
      setSettingsUncertain(false);
      setLocalError('');
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Unable to check this save. Try again when connected.');
    } finally { setCheckingSettings(false); }
  }, [session, checkingSettings, onboardingData.householdId, onboardingData.userId, onUpdateOnboardingData]);

  const handleToggleHomeStrategy = useCallback(async (nextStrategy: PayoffStrategy) => {
    requireConfirmedSettings();
    const currentData = latestOnboardingRef.current;
    if (currentData.strategy === nextStrategy) return;
    if (savingRef.current) {
      const error = new Error('Another change is still saving. Try again in a moment.');
      setLocalError(error.message);
      throw error;
    }
    const priorData = currentData;
    const optimistic = { ...priorData, strategy: nextStrategy };
    latestOnboardingRef.current = optimistic;
    // Optimistic update for responsive, instant UI feedback
    onUpdateOnboardingData(optimistic);
    clearErrors();
    savingRef.current = true;
    setSaving(true);
    try {
      const updated = await saveUserOnboardingSettingsPatch(priorData, { strategy: nextStrategy }, session);
      latestOnboardingRef.current = updated;
      onUpdateOnboardingData(updated);
    } catch (err) {
      // Revert optimistic update on failure
      const outcome = settingsFailureSnapshot(err, priorData);
      if (outcome.uncertain) markSettingsUncertain();
      const reconciled = outcome.data;
      latestOnboardingRef.current = reconciled;
      onUpdateOnboardingData(reconciled);
      setLocalError(err instanceof Error ? err.message : 'Unable to update your strategy.');
      throw err;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [requireConfirmedSettings, clearErrors, session, onUpdateOnboardingData, markSettingsUncertain]);

  const handleSaveExtra = useCallback(async (amount: number) => {
    requireConfirmedSettings();
    if (savingRef.current) {
      const error = new Error('Another change is still saving. Try again in a moment.');
      setLocalError(error.message);
      throw error;
    }
    const priorData = latestOnboardingRef.current;
    const optimistic = { ...priorData, extraMonthlyPayment: amount };
    latestOnboardingRef.current = optimistic;
    onUpdateOnboardingData(optimistic);
    clearErrors();
    savingRef.current = true;
    setSaving(true);
    setLocalError('');
    try {
      const updated = await saveUserOnboardingSettingsPatch(priorData, { extraMonthlyPayment: amount }, session);
      latestOnboardingRef.current = updated;
      onUpdateOnboardingData(updated);
    } catch (err) {
      const outcome = settingsFailureSnapshot(err, priorData);
      if (outcome.uncertain) markSettingsUncertain();
      const reconciled = outcome.data;
      latestOnboardingRef.current = reconciled;
      onUpdateOnboardingData(reconciled);
      setLocalError(err instanceof Error ? err.message : 'Unable to update extra payment.');
      throw err;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [requireConfirmedSettings, clearErrors, session, onUpdateOnboardingData, markSettingsUncertain]);

  const handleSaveMortgageExtra = useCallback(async (debtId: string, amount: number) => {
    requireConfirmedSettings();
    if (savingRef.current) throw new Error('Another change is still saving. Try again in a moment.');
    const priorData = latestOnboardingRef.current;
    const candidate = {
      ...priorData,
      mortgageExtraPaymentByDebtId: { ...(priorData.mortgageExtraPaymentByDebtId ?? {}), [debtId]: amount },
    };
    savingRef.current = true;
    setSaving(true);
    try {
      const updated = await saveUserOnboardingSettingsPatch(priorData, { mortgageExtraPaymentByDebtId: candidate.mortgageExtraPaymentByDebtId }, session);
      latestOnboardingRef.current = updated;
      onUpdateOnboardingData(updated);
    } catch (error) {
      const outcome = settingsFailureSnapshot(error, latestOnboardingRef.current);
      if (outcome.uncertain) markSettingsUncertain();
      const reconciled = outcome.data;
      latestOnboardingRef.current = reconciled; onUpdateOnboardingData(reconciled);
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [requireConfirmedSettings, session, onUpdateOnboardingData, markSettingsUncertain]);

  const saveBudgetSettings = useCallback(async (patch: Partial<UserOnboardingData>, options?: { persistLocalPrimaryPayday?: boolean }) => {
    requireConfirmedSettings();
    if (savingRef.current) throw new Error('Another settings change is saving. Try again shortly.');
    savingRef.current = true;
    setSaving(true);
    try {
      const updated = await saveUserOnboardingSettingsPatch(latestOnboardingRef.current, patch, session, options);
      latestOnboardingRef.current = updated;
      onUpdateOnboardingData(updated);
    } catch (error) {
      const outcome = settingsFailureSnapshot(error, latestOnboardingRef.current);
      if (outcome.uncertain) markSettingsUncertain();
      const reconciled = outcome.data;
      latestOnboardingRef.current = reconciled; onUpdateOnboardingData(reconciled);
      throw error;
    } finally { savingRef.current = false; setSaving(false); }
  }, [requireConfirmedSettings, session, onUpdateOnboardingData, markSettingsUncertain]);

  const handleSaveObligationSchedule = useCallback(async (key: ObligationScheduleKey, schedule: ObligationSchedule) => {
    requireConfirmedSettings();
    if (savingRef.current) throw new Error('Another settings change is saving. Try again shortly.');
    savingRef.current = true;
    setSaving(true);
    try {
      const saved = await saveObligationEditorSchedule({ current: latestOnboardingRef.current, key, schedule, session });
      latestOnboardingRef.current = saved;
      onUpdateOnboardingData(saved);
    } catch (error) {
      const outcome = settingsFailureSnapshot(error, latestOnboardingRef.current);
      if (outcome.uncertain) markSettingsUncertain();
      const reconciled = outcome.data;
      latestOnboardingRef.current = reconciled;
      onUpdateOnboardingData(reconciled);
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [requireConfirmedSettings, session, onUpdateOnboardingData, markSettingsUncertain]);

  const handleSavePromoTerms = useCallback(async (debtId: string, terms: PromoRateTerms | null) => {
    const promoTermsByDebtId = { ...latestOnboardingRef.current.promoTermsByDebtId };
    if (terms) promoTermsByDebtId[debtId] = terms; else delete promoTermsByDebtId[debtId];
    await saveBudgetSettings({ promoTermsByDebtId });
  }, [saveBudgetSettings]);
  const handleSaveDebtDetails = useCallback(async (debtId: string, draft: DebtDetailsDraft): Promise<boolean> => {
    clearErrors();
    const saved = await saveDebtRecord(debtId, draft, { isDraftFlow: false });
    if (saved && draft.category !== 'Credit card' && latestOnboardingRef.current.promoTermsByDebtId?.[debtId]) {
      await handleSavePromoTerms(debtId, null);
    }
    return saved;
  }, [clearErrors, saveDebtRecord, handleSavePromoTerms]);
  const handleSaveCustomPayoffOrder = useCallback(async (customPayoffOrder: string[]) => {
    await saveBudgetSettings({ customPayoffOrder });
  }, [saveBudgetSettings]);
  const handleSaveMinimumMode = useCallback(async (debtId: string, mode: 'manual' | 'auto') => {
    await saveBudgetSettings({ minimumModeByDebtId: { ...latestOnboardingRef.current.minimumModeByDebtId, [debtId]: mode } });
  }, [saveBudgetSettings]);
  const handleSaveVariableCategoryCaps = useCallback(async (variableCategoryCaps: NonNullable<UserOnboardingData['variableCategoryCaps']>) => {
    await saveBudgetSettings({ variableCategoryCaps });
  }, [saveBudgetSettings]);
  const handleSaveVariableCategoryRollovers = useCallback(async (variableCategoryRollovers: Record<string, VariableCategoryRolloverSetting>) => {
    await saveBudgetSettings({ variableCategoryRollovers });
  }, [saveBudgetSettings]);
  const handleSaveVariableCategoryCapSettings = useCallback(async (patch: { variableCategoryCaps: Record<string, number>; variableCategoryRollovers: Record<string, VariableCategoryRolloverSetting> }) => {
    await saveBudgetSettings(patch);
  }, [saveBudgetSettings]);
  const handleSaveIrregularBillSchedules = useCallback(async (irregularBillScheduleByBillId: NonNullable<UserOnboardingData['irregularBillScheduleByBillId']>) => {
    await saveBudgetSettings({ irregularBillScheduleByBillId });
  }, [saveBudgetSettings]);

  const handleMarkDebtPaid = useCallback(async (debtId: string) => {
    if (!canEdit) throw new Error('You need household edit access to archive an account.');
    requireConfirmedSettings();
    if (savingRef.current) throw new Error('Another change is still saving. Try again shortly.');
    const prior = latestOnboardingRef.current;
    const debt = prior.debts.find(item => item.id === debtId);
    if (!debt || debt.balance !== 0) throw new Error('Only a saved zero-balance account can be marked paid.');
    if ((prior.archivedPaidOffDebtIds ?? []).includes(debtId)) return;

    savingRef.current = true;
    setSaving(true);
    clearErrors();
    try {
      const updated = await markZeroBalanceDebtPaid(prior, debtId);
      latestOnboardingRef.current = updated;
      onUpdateOnboardingData(updated);
    } catch (error) {
      const outcome = settingsFailureSnapshot(error, prior);
      if (outcome.uncertain) markSettingsUncertain();
      latestOnboardingRef.current = outcome.data;
      onUpdateOnboardingData(outcome.data);
      setLocalError(error instanceof Error ? error.message : 'Unable to archive this paid-off account.');
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [canEdit, requireConfirmedSettings, clearErrors, onUpdateOnboardingData, markSettingsUncertain]);

  const handleSaveBudgetIncome = useCallback(async (patch: Pick<UserOnboardingData, 'primaryIncomeName' | 'primaryIncomeAmount' | 'primaryGrossIncomeAmount' | 'primaryPayFrequency' | 'primaryMonthlyIncome' | 'primaryPaydayDate' | 'primarySemiMonthlyDays' | 'additionalIncomes'>, options?: { persistLocalPrimaryPayday?: boolean }) => {
    if (options?.persistLocalPrimaryPayday && onSavePrimaryIncomeWithPayday) {
      await onSavePrimaryIncomeWithPayday(patch, { ...options, incomeExplicitZero: patch.primaryIncomeAmount === 0 });
      return;
    }
    await saveBudgetSettings(patch, options);
  }, [saveBudgetSettings, onSavePrimaryIncomeWithPayday]);

  const handleSaveLoanBillPairings = useCallback(async (loanBillPairingByDebtId: NonNullable<UserOnboardingData['loanBillPairingByDebtId']>) => {
    for (const [id, relation] of Object.entries(latestOnboardingRef.current.loanBillPairingByDebtId ?? {})) {
      if (relation?.status === 'linked' && (loanBillPairingByDebtId[id]?.status !== 'linked' || loanBillPairingByDebtId[id]?.billId !== relation.billId)) throw new Error('Historical loan identity cannot be detached. Use the shared loan editor.');
    }
    await saveBudgetSettings({ loanBillPairingByDebtId });
  }, [saveBudgetSettings]);
  const handleSaveRecurringBillCategoryLabels = useCallback(async (recurringBillCategoryLabelByBillId: NonNullable<UserOnboardingData['recurringBillCategoryLabelByBillId']>) => {
    await saveBudgetSettings({ recurringBillCategoryLabelByBillId });
  }, [saveBudgetSettings]);
  const handleSaveDebtPaymentSplitPlans = useCallback(async (debtPaymentSplitPlansByDebtId: NonNullable<UserOnboardingData['debtPaymentSplitPlansByDebtId']>) => {
    const billPaymentSplitPlansByBillId = { ...(latestOnboardingRef.current.billPaymentSplitPlansByBillId ?? {}) };
    for (const billIds of Object.values(canonicalPlanAliases)) for (const id of billIds) delete billPaymentSplitPlansByBillId[id];
    await saveBudgetSettings({ debtPaymentSplitPlansByDebtId, billPaymentSplitPlansByBillId });
  }, [canonicalPlanAliases, saveBudgetSettings]);
  const handleSaveBillPaymentSplitPlans = useCallback(async (billPaymentSplitPlansByBillId: NonNullable<UserOnboardingData['billPaymentSplitPlansByBillId']>) => {
    await saveBudgetSettings({ billPaymentSplitPlansByBillId });
  }, [saveBudgetSettings]);

  const handleResolveDivergentLink = useCallback(async (link: DivergentLoanBillLink, mode: 'use_loan' | 'use_bill') => {
    if (!canEdit || pairingBusy || savingRef.current) return;
    if (settingsUncertainRef.current) { setLocalError('Check the unconfirmed settings save before resolving another loan.'); return; }
    clearErrors();
    const current = latestOnboardingRef.current;
    const liveDebt = current.debts.find(item => item.id === link.debt.id);
    const liveBill = recurringBills.find(item => item.id === link.bill.id);
    if (!liveDebt || !liveBill) { setLocalError('Reload to review the current loan terms.'); return; }
    const validation = validateDivergentLinkResolution({ link: { ...link, debt: liveDebt, bill: liveBill }, mode, currencyCode, mortgageEscrowByDebtId: current.mortgageEscrowByDebtId });
    if (!validation.valid) { setLocalError(validation.error); return; }
    setPairingBusy(true);
    savingRef.current = true;
    try {
      const debt = { ...liveDebt, minimumPayment: validation.minimumPayment, dueDay: validation.dueDay };
      const settings = prepareUnifiedLoanSettings({ current, debt, bills: recurringBills, today: currentHouseholdDate(householdTimeZone), currency: currencyCode, resolveLegacy: true });
      const updated = await upsertUserDebt(current, debt, settings, liveBill);
      latestOnboardingRef.current = updated;
      onUpdateOnboardingData(updated);
    } catch (error) {
      if (error instanceof Error && (error.name === 'FinancialSettingsUncertainError' || error.name === 'DebtWriteUncertainError' || error.name === 'DebtWriteConflictError')) markSettingsUncertain();
      setLocalError(error instanceof Error ? error.message : 'Unable to verify the loan conversion.');
    }
    finally { savingRef.current = false; setPairingBusy(false); }
  }, [canEdit, pairingBusy, clearErrors, recurringBills, currencyCode, householdTimeZone, onUpdateOnboardingData, markSettingsUncertain]);

  const debtEditor: ReactNode = debtEditorSession ? (
    <DebtEditorModal
      key={debtEditorSession.key}
      editingDebt={debtEditorSession.editingDebt}
      initialDraft={debtEditorSession.initialDraft}
      initialShowMoreDetails={debtEditorSession.initialShowMoreDetails}
      debts={onboardingData.debts}
      recurringBills={recurringBills}
      identityLoanBillPairs={identityLoanBillPairs}
      currencyCode={currencyCode}
      currencySymbol={currencySymbol}
      householdTimeZone={householdTimeZone}
      canEdit={canEdit}
      saving={saving}
      localError={localError}
      onClose={closeDebtEditor}
      onSave={handleSaveDebt}
      onDelete={handleDeleteDebt}
    />
  ) : null;

  const handleCheckSettingsSave = useCallback(() => {
    void reconcileSettingsSave();
  }, [reconcileSettingsSave]);

  const settingsSaveWarning = useMemo(
    () => (settingsUncertain ? { checking: checkingSettings, onCheck: handleCheckSettingsSave } : undefined),
    [settingsUncertain, checkingSettings, handleCheckSettingsSave],
  );

  const handleAddCreditCard = useCallback(() => openNewDebtEditor('Credit card'), [openNewDebtEditor]);

  const handleRemoveDebtItem = useCallback((item: DebtItem) => {
    void handleDeleteDebt(item.id);
  }, [handleDeleteDebt]);

  const closeWelcome = useCallback(() => setWelcomePending(false), []);
  const closePaySheet = useCallback(() => setPayUpcomingTarget(null), []);

  const { hasAutoDebt, displayEstimateDate, freedomPercent } = useMemo(() => {
    const nonMortgageDebts = activeDebts(onboardingData.debts);
    const activeAccountDebts = nonMortgageDebts.filter(
      item => !isPaidOffAccountArchived(item, archivedPaidOffIds),
    );
    const nextHasAutoDebt = activeAccountDebts.some(d => d.category === 'Auto loan');
    const rawEstimateDate = homeDebtFreeEstimateDate(plan.debtFreeDateLabel);
    const nextDisplayEstimateDate = /^[A-Za-z]{3}\s+\d{4}$/.test(rawEstimateDate)
      ? rawEstimateDate.toUpperCase()
      : rawEstimateDate;
    const activeBalanceStats = calculateBalanceSnapshot(nonMortgageDebts);
    const nextFreedomPercent =
      nonMortgageDebts.length > 0 && activeBalanceStats.balance === 0
        ? 100
        : Math.max(0, Math.min(100, activeBalanceStats.percent));
    return {
      hasAutoDebt: nextHasAutoDebt,
      displayEstimateDate: nextDisplayEstimateDate,
      freedomPercent: nextFreedomPercent,
    };
  }, [onboardingData.debts, archivedPaidOffIds, plan.debtFreeDateLabel]);

  const renderSettings = useCallback((close: () => void) => (
    <SettingsScreen
      session={session}
      onboardingData={onboardingData}
      householdSummaries={householdSummaries}
      onSwitchHousehold={onSwitchHousehold}
      onRefreshHouseholdContexts={onRefreshHouseholdContexts}
      onAcceptHouseholdInvite={onAcceptHouseholdInvite}
      transactions={transactions}
      recurringBills={recurringBills}
      reconciliationAnchors={reconciliationAnchors}
      cashAccounts={cashAccounts}
      savingsGoals={savingsGoals}
      currencyCode={currencyCode}
      currencySymbol={currencySymbol}
      authBusy={authBusy}
      onClose={close}
      onUpdateOnboardingData={onUpdateOnboardingData}
      settingsUncertain={settingsUncertain}
      onSettingsUncertain={markSettingsUncertain}
      onUpdateTransactions={onUpdateTransactions}
      onUpdateRecurringBills={onUpdateRecurringBills}
      onUpdateReconciliationAnchors={onUpdateReconciliationAnchors}
      onUpdateCashAccounts={onUpdateCashAccounts}
      onUpdateSavingsGoals={onUpdateSavingsGoals}
      onSignOut={onSignOut}
      onDeleteAccount={onDeleteAccount}
      onAppLockConfigChange={onAppLockConfigChange}
      accountDeletionEnabled={accountDeletionEnabled}
    />
  ), [
    session,
    onboardingData,
    householdSummaries,
    onSwitchHousehold,
    onRefreshHouseholdContexts,
    onAcceptHouseholdInvite,
    transactions,
    recurringBills,
    reconciliationAnchors,
    cashAccounts,
    savingsGoals,
    currencyCode,
    currencySymbol,
    authBusy,
    onUpdateOnboardingData,
    settingsUncertain,
    markSettingsUncertain,
    onUpdateTransactions,
    onUpdateRecurringBills,
    onUpdateReconciliationAnchors,
    onUpdateCashAccounts,
    onUpdateSavingsGoals,
    onSignOut,
    onDeleteAccount,
    onAppLockConfigChange,
    accountDeletionEnabled,
  ]);

  const renderTransactionDetails = useCallback((tx: LedgerTransaction, close: () => void) => (
    <TransactionDetailsSheet
      key={tx.id}
      tx={tx}
      debts={onboardingData.debts}
      cashAccounts={cashAccounts}
      transactions={transactions}
      cashAccountCount={cashAccounts.length}
      recurringBills={recurringBills}
      obligationSchedules={onboardingData.obligationSchedules}
      loanBillPairs={loanBillPairs}
      historicalBillIdsByDebtId={historicalLoanBillIds}
      mortgageEscrowByDebtId={onboardingData.mortgageEscrowByDebtId ?? {}}
      currencyCode={currencyCode}
      currencySymbol={currencySymbol}
      householdTimeZone={householdTimeZone}
      canEdit={canEdit}
      onClose={close}
      onUpdateTransaction={onUpdateTransaction}
      onDeleteTransaction={onDeleteTransaction}
    />
  ), [onboardingData.debts, cashAccounts, transactions, recurringBills, onboardingData.obligationSchedules, loanBillPairs, historicalLoanBillIds, onboardingData.mortgageEscrowByDebtId, currencyCode, currencySymbol, householdTimeZone, canEdit, onUpdateTransaction, onDeleteTransaction]);

  const renderAccountAddTransaction = useCallback((account: DebtItem, close: () => void) => (
    <AccountAddTransactionSheet key={account.id} initialAccountId={account.id}
      debts={onboardingData.debts} cashAccounts={cashAccounts} recurringBills={recurringBills}
      transactions={transactions} loanBillPairs={loanBillPairs}
      mortgageEscrowByDebtId={onboardingData.mortgageEscrowByDebtId ?? {}}
      obligationSchedules={onboardingData.obligationSchedules} historicalBillIdsByDebtId={historicalLoanBillIds}
      currencyCode={currencyCode} currencySymbol={currencySymbol} householdTimeZone={householdTimeZone}
      onAddTransaction={onAddTransaction} onClose={close} />
  ), [onboardingData.debts, onboardingData.mortgageEscrowByDebtId, onboardingData.obligationSchedules, cashAccounts, recurringBills, transactions, loanBillPairs, historicalLoanBillIds, currencyCode, currencySymbol, householdTimeZone, onAddTransaction]);

  const renderDebt = useCallback((
    targetDebtId: string | null,
    clearTarget: () => void,
    section: string,
  ) => (
    <DebtScreen
      key={refreshOwnerKey}
      debts={onboardingData.debts}
      archivedPaidOffDebtIds={archivedPaidOffIds}
      initialSelectedId={targetDebtId}
      initialSection={section}
      onDismiss={() => { clearTarget(); closeDebtEditor(); }}
      plan={plan}
      promoTermsByDebtId={onboardingData.promoTermsByDebtId}
      onSavePromoTerms={handleSavePromoTerms}
      promoShieldTermsByDebtId={v5Status === 'available' ? v5Snapshot?.data.promoShieldTermsByDebtId : undefined}
      v5Available={v5Status === 'available'}
      onSavePromoShieldEntry={onSavePromoShieldEntry}
      customPayoffOrder={onboardingData.customPayoffOrder}
      onCustomPayoffOrder={handleSaveCustomPayoffOrder}
      minimumModeByDebtId={onboardingData.minimumModeByDebtId}
      onSaveMinimumMode={handleSaveMinimumMode}
      initialStrategyBoostAmount={strategyBoostAmount}
      homeStrategyDraftHandoff={homeStrategyDraftHandoff}
      currencySymbol={currencySymbol}
      currencyCode={currencyCode}
      transactions={transactions}
      reconciliationAnchors={reconciliationAnchors}
      editor={null}
      editorOpen={showDebtForm}
      error={localError}
      canEdit={canEdit}
      onAdd={handleAddCreditCard}
      onEdit={openEditDebtEditor}
      onSaveDebtDetails={handleSaveDebtDetails}
      onMarkPaid={handleMarkDebtPaid}
      onRemove={handleRemoveDebtItem}
      onReconcile={onReconcileDebt}
      onSettings={openSettings}
      strategy={onboardingData.strategy}
      extraMonthlyPayment={onboardingData.extraMonthlyPayment}
      onStrategy={handleToggleHomeStrategy}
      onExtra={handleSaveExtra}
      mortgageEscrowByDebtId={onboardingData.mortgageEscrowByDebtId}
      loanPaymentBreakdownByDebtId={onboardingData.loanPaymentBreakdownByDebtId}
      mortgageExtraPaymentByDebtId={onboardingData.mortgageExtraPaymentByDebtId}
      onMortgageExtra={handleSaveMortgageExtra}
      recurringBills={recurringBills}
      loanBillPairings={stableLoanBillPairings}
      onSaveLoanBillPairings={handleSaveLoanBillPairings}
      obligationSchedules={onboardingData.obligationSchedules}
      householdTimeZone={householdTimeZone}
      onAddTransaction={onAddTransaction}
      onRecordBillPayment={onRecordBillPayment}
      renderTransactionDetails={renderTransactionDetails}
      renderAccountAddTransaction={renderAccountAddTransaction}
      cashAccounts={cashAccounts}
      savingsGoals={savingsGoals}
      irregularBillScheduleByBillId={onboardingData.irregularBillScheduleByBillId}
      onUpsertCashAccount={onUpsertCashAccount}
      onDeleteCashAccount={onDeleteCashAccount}
      onReconcileCashAccount={onReconcileCashAccount}
      onStartNewAccount={startNewAccountDraft}
      onSaveNewDebt={handleSaveNewDebt}
      cardLayoutOwnerKey={cardLayoutOwnerKey}
      hapticsEnabled={hapticsEnabled}
      primaryIncomeAmount={onboardingData.primaryIncomeAmount}
      primaryPayFrequency={onboardingData.primaryPayFrequency}
      primaryPaydayDate={onboardingData.primaryPaydayDate}
      primarySemiMonthlyDays={onboardingData.primarySemiMonthlyDays}
      additionalIncomes={onboardingData.additionalIncomes}
    />
  ), [
    refreshOwnerKey,
    onboardingData.debts,
    onboardingData.primaryIncomeAmount,
    onboardingData.primaryPayFrequency,
    onboardingData.primaryPaydayDate,
    onboardingData.primarySemiMonthlyDays,
    onboardingData.additionalIncomes,
    archivedPaidOffIds,
    closeDebtEditor,
    plan,
    onboardingData.promoTermsByDebtId, onboardingData.customPayoffOrder, onboardingData.minimumModeByDebtId,
    handleSavePromoTerms, handleSaveCustomPayoffOrder, handleSaveMinimumMode, strategyBoostAmount,
    homeStrategyDraftHandoff, v5Status, v5Snapshot, onSavePromoShieldEntry,
    currencySymbol,
    currencyCode,
    transactions,
    reconciliationAnchors,
    showDebtForm,
    localError,
    canEdit,
    handleAddCreditCard,
    openEditDebtEditor,
    handleSaveDebtDetails,
    handleMarkDebtPaid,
    handleRemoveDebtItem,
    onReconcileDebt,
    openSettings,
    onboardingData.strategy,
    onboardingData.extraMonthlyPayment,
    handleToggleHomeStrategy,
    handleSaveExtra,
    onboardingData.mortgageEscrowByDebtId,
    onboardingData.loanPaymentBreakdownByDebtId,
    onboardingData.mortgageExtraPaymentByDebtId,
    handleSaveMortgageExtra,
    recurringBills,
    stableLoanBillPairings,
    handleSaveLoanBillPairings,
    onboardingData.obligationSchedules,
    householdTimeZone,
    onAddTransaction,
    onRecordBillPayment,
    cashAccounts,
    savingsGoals,
    onboardingData.irregularBillScheduleByBillId,
    onUpsertCashAccount,
    onDeleteCashAccount,
    onReconcileCashAccount,
    startNewAccountDraft,
    handleSaveNewDebt,
    renderTransactionDetails,
    renderAccountAddTransaction,
    cardLayoutOwnerKey,
    hapticsEnabled,
  ]);

  const renderTransactions = useCallback((
    targetTransactionId: string | null,
    clearTarget: () => void,
    section: string,
    navigate: (tab: NavigationTabIconName, section?: string) => void,
  ) => (
    <TransactionsScreen
      userId={session?.user.id}
      householdContext={onboardingData.householdContext}
      initialTransactionId={targetTransactionId}
      initialSection={section}
      openAddTrigger={addExpenseTrigger}
      onEditDismiss={clearTarget}
      debts={onboardingData.debts}
      cashAccounts={cashAccounts}
      savingsGoals={savingsGoals}
      primaryIncomeName={onboardingData.primaryIncomeName}
      primaryIncomeAmount={onboardingData.primaryIncomeAmount}
      primaryMonthlyIncome={onboardingData.primaryMonthlyIncome}
      primaryPayFrequency={onboardingData.primaryPayFrequency}
      primaryPaydayDate={onboardingData.primaryPaydayDate}
      primarySemiMonthlyDays={onboardingData.primarySemiMonthlyDays}
      additionalIncomes={onboardingData.additionalIncomes}
      cardLayoutOwnerKey={cardLayoutOwnerKey}
      onOpenCashAccounts={() => navigate('debt', 'Accounts')}
      archivedPaidOffDebtIds={archivedPaidOffIds}
      mortgageEscrowByDebtId={onboardingData.mortgageEscrowByDebtId}
      transactions={transactions}
      recurringBills={recurringBills}
      obligationSchedules={onboardingData.obligationSchedules}
      irregularBillScheduleByBillId={onboardingData.irregularBillScheduleByBillId}
      debtPaymentSplitPlansByDebtId={effectiveDebtSplitPlans}
      onSaveDebtPaymentSplitPlans={handleSaveDebtPaymentSplitPlans}
      billPaymentSplitPlansByBillId={onboardingData.billPaymentSplitPlansByBillId}
      onSaveBillPaymentSplitPlans={handleSaveBillPaymentSplitPlans}
      loanBillPairs={loanBillPairs}
      identityLoanBillPairs={identityLoanBillPairs}
      loanBillPairingByDebtId={stableLoanBillPairings}
      historicalBillIdsByDebtId={historicalLoanBillIds}
      excludedObligationDebtIds={loanRuntime.excludedDebtIds}
      excludedObligationBillIds={archivedLinkedBillIds}
      householdTimeZone={householdTimeZone}
      currencySymbol={currencySymbol}
      currencyCode={currencyCode}
      canEdit={canEdit}
      onRecordBillPayment={onRecordBillPayment}
      onConfirmAnnualFee={onConfirmAnnualFee}
      onAddTransaction={onAddTransaction}
      onUpdateTransaction={onUpdateTransaction}
      onUpdateTransactions={onUpdateTransactions}
      onDeleteTransaction={onDeleteTransaction}
      onCreateBillFromCandidate={() => navigate('budget')}
      onSettings={openSettings}
    />
  ), [
    onboardingData.debts,
    onboardingData.householdContext,
    cashAccounts,
    savingsGoals,
    onboardingData.primaryIncomeName,
    onboardingData.primaryIncomeAmount,
    onboardingData.primaryMonthlyIncome,
    onboardingData.primaryPayFrequency,
    onboardingData.primaryPaydayDate,
    onboardingData.primarySemiMonthlyDays,
    onboardingData.additionalIncomes,
    cardLayoutOwnerKey,
    archivedPaidOffIds,
    onboardingData.mortgageEscrowByDebtId,
    transactions,
    recurringBills,
    onboardingData.obligationSchedules,
    onboardingData.irregularBillScheduleByBillId,
    effectiveDebtSplitPlans,
    handleSaveDebtPaymentSplitPlans,
    onboardingData.billPaymentSplitPlansByBillId,
    handleSaveBillPaymentSplitPlans,
    loanBillPairs,
    identityLoanBillPairs,
    stableLoanBillPairings,
    historicalLoanBillIds,
    loanRuntime.excludedDebtIds,
    archivedLinkedBillIds,
    householdTimeZone,
    currencySymbol,
    currencyCode,
    canEdit,
    onRecordBillPayment,
    onConfirmAnnualFee,
    onAddTransaction,
    onUpdateTransaction,
    onUpdateTransactions,
    onDeleteTransaction,
    openSettings,
    session?.user.id,
    addExpenseTrigger,
  ]);

  const renderBudget = useCallback((navigate: (tab: NavigationTabIconName, section?: string) => void) => (
    <BudgetScreen
      key={refreshOwnerKey}
      data={onboardingData}
      currencySymbol={currencySymbol}
      currencyCode={currencyCode}
      householdTimeZone={householdTimeZone}
      transactions={transactions}
      recurringBills={recurringBills}
      historicalBillIdsByDebtId={historicalLoanBillIds}
      excludedObligationDebtIds={loanRuntime.excludedDebtIds}
      excludedObligationBillIds={archivedLinkedBillIds}
      canEdit={canEdit}
      onAddRecurringBill={onAddRecurringBill}
      onDeleteRecurringBill={onDeleteRecurringBill}
      onOpenStrategy={() => navigate('debt', 'Strategy')}
      onSaveObligationSchedule={handleSaveObligationSchedule}
      onEditDebt={debtId => navigate('debt', debtId)}
      onOpenLoanDetails={debtId => navigate('debt', `detail:${debtId}`)}
      onStartNewAccount={startNewAccountDraft}
      onSaveNewDebt={handleSaveNewDebt}
      onUpsertCashAccount={onUpsertCashAccount}
      onEditLoan={openEditDebtEditor}
      renderTransactionDetails={renderTransactionDetails}
      onSaveIncome={handleSaveBudgetIncome}
      onSaveVariableCategoryCaps={handleSaveVariableCategoryCaps}
      onSaveVariableCategoryRollovers={handleSaveVariableCategoryRollovers}
      onSaveVariableCategoryCapSettings={handleSaveVariableCategoryCapSettings}
      onSaveIrregularBillSchedules={handleSaveIrregularBillSchedules}
      onSaveLoanBillPairings={handleSaveLoanBillPairings}
      onSaveRecurringBillCategoryLabels={handleSaveRecurringBillCategoryLabels}
      cashAccounts={cashAccounts}
      savingsGoals={savingsGoals}
      onUpsertSavingsGoal={onUpsertSavingsGoal}
      onDeleteSavingsGoal={onDeleteSavingsGoal}
      onRecordGoalTransaction={onAddTransaction}
      onSettings={openSettings}
      error={localError}
      cardLayoutOwnerKey={cardLayoutOwnerKey}
      hapticsEnabled={hapticsEnabled}
    />
  ), [
    refreshOwnerKey,
    onboardingData,
    currencySymbol,
    currencyCode,
    householdTimeZone,
    transactions,
    recurringBills,
    historicalLoanBillIds,
    loanRuntime.excludedDebtIds,
    archivedLinkedBillIds,
    canEdit,
    onAddRecurringBill,
    onDeleteRecurringBill,
    handleSaveObligationSchedule,
    startNewAccountDraft,
    handleSaveNewDebt,
    onUpsertCashAccount,
    openEditDebtEditor,
    renderTransactionDetails,
    handleSaveBudgetIncome,
    handleSaveVariableCategoryCaps, handleSaveVariableCategoryRollovers, handleSaveVariableCategoryCapSettings, handleSaveIrregularBillSchedules,
    handleSaveLoanBillPairings,
    handleSaveRecurringBillCategoryLabels,
    cashAccounts,
    savingsGoals,
    onUpsertSavingsGoal,
    onDeleteSavingsGoal,
    onAddTransaction,
    openSettings,
    localError,
    cardLayoutOwnerKey,
    hapticsEnabled,
  ]);

  const renderProgress = useCallback((navigate: (tab: NavigationTabIconName, section?: string) => void) => (
    <ProgressScreen
      debts={onboardingData.debts}
      cashAccounts={cashAccounts}
      savingsGoals={savingsGoals}
      archivedPaidOffDebtIds={archivedPaidOffIds}
      transactions={transactions}
      recurringBills={recurringBills}
      irregularBillScheduleByBillId={onboardingData.irregularBillScheduleByBillId}
      monthlyIncome={monthlyIncomeTotal}
      primaryIncomeAmount={onboardingData.primaryIncomeAmount}
      primaryMonthlyIncome={onboardingData.primaryMonthlyIncome}
      additionalIncomes={onboardingData.additionalIncomes}
      loanBillPairingByDebtId={onboardingData.loanBillPairingByDebtId}
      historicalBillIdsByDebtId={historicalLoanBillIds}
      financeRecordsVerified={Boolean(financeRecordsVerified)}
      currencySymbol={currencySymbol}
      currencyCode={currencyCode}
      strategy={plan.strategy}
      plannedMonthlyPayment={progressPayoffPlan.monthlyTotalPayment}
      householdTimeZone={householdTimeZone}
      onSettings={openSettings}
      onSelectDebt={debtId => navigate('debt', debtId)}
      onOpenStrategy={() => navigate('debt', 'Strategy')}
      onSimulateExtra={amount => { setStrategyBoostAmount(amount); navigate('debt', 'Strategy'); }}
      householdMemberCount={householdMemberCount ?? (onboardingData.managesWithPartner ? 2 : 1)}
      householdName={onboardingData.householdName}
      onOpenBudget={() => navigate('budget', 'Budget')}
      onOpenAccountTransactions={() => navigate('transactions', 'History')}
      onOpenMonthTransactions={() => navigate('transactions', 'History')}
      onOpenScheduled={() => navigate('transactions', 'Scheduled')}
      cardLayoutOwnerKey={cardLayoutOwnerKey}
      hapticsEnabled={hapticsEnabled}
      monthlyFollowThroughByMonth={v5Status === 'available' ? v5Snapshot?.data.monthlyFollowThroughByMonth : undefined}
      v5Status={v5Status === 'loading' ? undefined : v5Status}
      canEdit={canEdit}
      dueBeforeNextPaydayMinorUnits={dueBeforeNextPaydayMinorUnits}
      onSaveMonthlyFollowThrough={onSaveMonthlyFollowThrough}
    />
  ), [
    onboardingData.debts,
    cashAccounts,
    savingsGoals,
    archivedPaidOffIds,
    transactions,
    recurringBills,
    onboardingData.irregularBillScheduleByBillId,
    monthlyIncomeTotal,
    onboardingData.primaryIncomeAmount,
    onboardingData.primaryMonthlyIncome,
    onboardingData.additionalIncomes,
    onboardingData.loanBillPairingByDebtId,
    historicalLoanBillIds,
    financeRecordsVerified,
    currencySymbol,
    currencyCode,
    plan.strategy,
    progressPayoffPlan.monthlyTotalPayment,
    householdTimeZone,
    openSettings,
    householdMemberCount,
    onboardingData.managesWithPartner,
    onboardingData.householdName,
    cardLayoutOwnerKey,
    hapticsEnabled,
    v5Status,
    v5Snapshot,
    canEdit,
    dueBeforeNextPaydayMinorUnits,
    onSaveMonthlyFollowThrough,
  ]);

  const renderHome = useCallback((navigate: (tab: NavigationTabIconName, section?: string) => void) => (
    <HomeAppearance>{({ palette, isLight, isInspire }) => {
      const payColors = payActionColors(palette, isLight);
      const inspireStrategyRows = isLight ? INSPIRE_STRATEGY_ROWS_LIGHT : INSPIRE_STRATEGY_ROWS_DARK;
      const criticalColor = palette.neg;
      const criticalBg = isLight ? 'rgba(217, 68, 54, 0.10)' : 'rgba(240, 139, 120, 0.14)';
      return (
        <View style={[styles.root, { backgroundColor: isInspire ? 'transparent' : palette.canvas }]}>
          <HomeTabScrollResetEffect scrollRef={homeScrollRef} />
          <HomePaneVisibilityContext.Consumer>
            {homeVisible => <WelcomeSheet
            visible={welcomePending && homeVisible && appActive && !showSettings && !showDebtForm && !homeInformationOpen && payUpcomingTarget === null}
            onClose={closeWelcome}
            name={greetingName}
            timeZone={householdTimeZone}
            currencySymbol={currencySymbol}
            overdue={displayOverdueItems.map(item => ({ ...item, amount: moneyToMajor(item.remainingAmount) }))}
            upcoming={displayFutureUpcomingItems}
            pendingCount={displayPendingTxCount}
            status={reloading ? 'Refreshing your data...' : localError || (reloadFeedback?.kind !== 'success' ? reloadFeedback?.message : '') || (!financeRecordsVerified ? 'Financial data is not yet verified. Attention items may be incomplete.' : '')}
            dataVerified={financeRecordsVerified}
            pairingCount={trackingMode === 'assets' ? 0 : pairingReviewCount}
            onUpcoming={() => {
              setWelcomePending(false);
              if (displaySortedUpcomingItems.length > 0) {
                homeScrollRef.current?.scrollTo({ y: upcomingSectionY.current, animated: true });
              } else {
                navigate('transactions', 'Scheduled');
              }
            }}
            onPending={() => { setWelcomePending(false); navigate('transactions', 'History'); }}
            onPairing={() => { setWelcomePending(false); homeScrollRef.current?.scrollTo({ y: pairingReviewY.current, animated: true }); }}
            />}
          </HomePaneVisibilityContext.Consumer>
          <ObligationPaySheet
            target={payUpcomingTarget}
            onClose={closePaySheet}
            transactions={transactions}
            debts={onboardingData.debts}
            mortgageEscrowByDebtId={onboardingData.mortgageEscrowByDebtId}
            loanBillPairs={loanBillPairs}
            historicalBillIdsByDebtId={historicalLoanBillIds}
            householdTimeZone={householdTimeZone}
            currencyCode={currencyCode}
            currencySymbol={currencySymbol}
            onRecordBillPayment={onRecordBillPayment}
            onAddTransaction={onAddTransaction}
            onUpdateTransaction={onUpdateTransaction}
            readOnly={!canEdit}
          />
          <View style={[ui.header, { backgroundColor: 'transparent', borderWidth: 0, borderBottomWidth: 0, elevation: 0, shadowOpacity: 0 }]}>
            <View style={[ui.row, { justifyContent: 'space-between' }]}><View style={[ui.row, { gap: 10 }]} accessible accessibilityRole="header" accessibilityLabel="BitLess">
              <BitLessMark />
              <Text style={[styles.logoText, { color: palette.text, fontSize: 16, fontWeight: '700' }]}>BitLess</Text>
            </View>
            <View style={styles.homeHeaderActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open settings"
                hitSlop={6}
                style={[ui.iconButton, { backgroundColor: palette.surface, borderColor: palette.cardBorder, borderWidth: isInspire ? 1.5 : 1, width: 32, height: 32, borderRadius: 16 }]}
                onPress={openSettings}
              >
                <AppIcon name="settings" size={18} color={isInspire ? palette.accentInk : palette.muted} />
              </Pressable>
            </View>
            </View>
          </View>

          <PullToRefreshScrollView scrollViewRef={homeScrollRef} contentContainerStyle={styles.homeContent} showsVerticalScrollIndicator={false} scrollEnabled={!homeScrollBlocked} refreshing={reloading} onRefresh={refreshAccountData}>
            <View style={{ marginBottom: 2 }}>
              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
                <Text style={[ui.title, { fontSize: 18, letterSpacing: -0.3, fontWeight: '700', color: palette.text }]}>
                  {`Hi, ${greetingName}`}
                </Text>
                {!canEdit ? (
                  <View style={[ui.badge, { backgroundColor: palette.surface, borderColor: palette.cardBorder, borderWidth: 1 }]}>
                    <Text style={[ui.badgeText, { color: palette.muted }]}>View-only</Text>
                  </View>
                ) : null}
              </View>
              <InspireQuote slot="greeting" color={palette.quoteInk} style={{ marginTop: 2 }} />
            </View>
            {localError ? (
              <View accessibilityRole="alert" style={{ marginTop: 4, padding: 12, borderRadius: 12, backgroundColor: 'rgba(240, 139, 120, 0.12)' }}>
                <Text style={[ui.small, { color: '#F08B78' }]}>{localError}</Text>
              </View>
            ) : null}
            {reloadFeedback && reloadFeedback.kind !== 'success' && dismissedReloadFeedback !== reloadFeedback ? (
              <View
                accessibilityRole={reloadFeedback.kind === 'error' ? 'alert' : 'text'}
                style={{ marginTop: 4, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: palette.cardBorder, backgroundColor: palette.surface }}
              >
                <Text style={[ui.small, { color: reloadFeedback.kind === 'error' ? '#F08B78' : '#F2C94C' }]}>
                  {reloadFeedback.message}
                </Text>
                <View style={[ui.row, { gap: 16, marginTop: 8 }]}>
                  <Pressable accessibilityRole="button" onPress={() => { setDismissedReloadFeedback(null); void refreshAccountData().catch(() => {}); }}><Text style={{ color: palette.accentInk }}>Retry</Text></Pressable>
                  <Pressable accessibilityRole="button" onPress={() => setDismissedReloadFeedback(reloadFeedback)}><Text style={{ color: palette.muted }}>Dismiss</Text></Pressable>
                </View>
              </View>
            ) : null}
            {(() => {
              const homeStackCards: EditableCardItem[] = [
                ...(trackingMode !== 'debt'
                  ? [
                      {
                        id: 'hero',
                        title: homeHero.title,
                        canHide: false,
                        render: () => {
                          const heroPrimaryText = homeHero.isNotSet
                            ? 'Not set'
                            : formatCurrency(homeHero.amount ?? 0, currencySymbol);
                          const heroInfoDetail =
                            trackingMode === 'assets'
                              ? 'Shows your total liquid cash or total assets and your planned monthly budget buffer.'
                              : 'Shows your net worth (assets minus debt) and your planned monthly budget buffer.';
                          const footerCta = homeHero.isNotSet
                            ? { label: 'Add account', accessibilityLabel: 'Add an account in Accounts', onPress: () => navigate('debt') }
                            : !incomeConfigured
                              ? { label: 'Add income', accessibilityLabel: 'Add monthly income in Budget', onPress: () => navigate('budget') }
                              : null;
                          const footerStatusText = homeHero.isNotSet
                            ? 'No accounts added'
                            : !incomeConfigured
                              ? 'Income not set'
                              : homeHero.statusPill === 'AVAILABLE'
                                ? 'Monthly budget available'
                                : homeHero.statusPill === 'TIGHT'
                                  ? 'Balanced monthly plan'
                                  : homeHero.statusPill === 'SHORTFALL'
                                    ? 'Over planned budget'
                                    : 'Resolve loan link';
                          return (
                            <Card style={{ padding: 16, gap: 7, borderRadius: 20, overflow: 'hidden', backgroundColor: palette.hero, borderWidth: isInspire ? 1.5 : 1, borderColor: palette.homeBorder }}>
                              {isInspire ? (
                                <InspireHorizonBackground borderRadius={20} />
                              ) : (
                                <>
                                  <HeroGradient home borderRadius={20} />
                                  <View pointerEvents="none" accessible={false} style={{ position: 'absolute', right: -78, top: -90, width: 220, height: 220, borderRadius: 110, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.28)' }} />
                                  <View pointerEvents="none" accessible={false} style={{ position: 'absolute', right: -98, top: -110, width: 260, height: 260, borderRadius: 130, borderWidth: 16, borderColor: 'rgba(255,255,255,0.06)' }} />
                                </>
                              )}
                              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'flex-start' }]}>
                                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                                  <View style={[ui.row, { gap: 4, alignItems: 'center' }]}>
                                    <Text accessibilityRole="header" style={[ui.heading, { fontSize: 18, color: palette.homeInk }]}>
                                      {homeHero.title}
                                    </Text>
                                    <InformationButton
                                      color={palette.homeInk}
                                      onVisibilityChange={setHomeInformationOpen}
                                      label={homeHero.title}
                                      detail={heroInfoDetail}
                                    />
                                  </View>
                                  <Text style={[ui.small, { color: palette.homeSecondary, fontWeight: '600' }]}>
                                    {homeHero.subtitle.replace(/\s*\u00b7\s*/g, '  ')}
                                  </Text>
                                </View>
                                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                                  <View style={{
                                    paddingHorizontal: 10,
                                    paddingVertical: 4,
                                    borderRadius: 999,
                                    backgroundColor: palette.homePillBg,
                                    borderWidth: isInspire ? 1.5 : 1,
                                    borderColor: isInspire ? palette.brand : palette.homeBorder,
                                  }}>
                                    <Text style={{ color: palette.homeInk, fontSize: 11, fontWeight: '700', letterSpacing: 0.6 }}>
                                      {homeHero.statusPill}
                                    </Text>
                                  </View>
                                  <InspireQuote slot="heroCorner" tiltDeg={-2.2} color={palette.homeQuote} style={{ textAlign: 'right', fontSize: 11.5, lineHeight: 14, marginBottom: 6 }} />
                                </View>
                              </View>

                              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 12 }]}>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                  <AmountText value={heroPrimaryText} style={{ color: palette.homeInk, fontSize: 31, fontWeight: '800', letterSpacing: -0.7 }} />
                                </View>
                                <View style={{
                                  minWidth: 88,
                                  paddingHorizontal: 12,
                                  paddingVertical: 6,
                                  borderRadius: 12,
                                  backgroundColor: isInspire ? (isLight ? 'rgba(255,255,255,0.72)' : 'rgba(7,19,26,0.48)') : 'rgba(255,255,255,0.20)',
                                  borderWidth: isInspire ? 1.5 : 1,
                                  borderColor: palette.homeBorder,
                                  borderLeftWidth: isInspire ? 3 : 1,
                                  borderLeftColor: isInspire ? palette.brand : palette.homeBorder,
                                  alignItems: 'flex-start',
                                }}>
                                  <Text style={{ color: palette.homeInk, fontSize: 23, fontWeight: '800', lineHeight: 25 }}>
                                    {homeHero.bufferPercent !== null ? `${homeHero.bufferPercent}%` : '—'}
                                  </Text>
                                  <Text style={{ color: palette.homeSecondary, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.5, lineHeight: 13, marginTop: 2 }}>
                                    BUFFER
                                  </Text>
                                </View>
                              </View>

                              <View style={{ flexDirection: 'row', gap: 6 }}>
                                {[0, 1, 2, 3, 4, 5, 6].map(segmentIdx => {
                                  const segFill = segmentIdx < homeHero.segmentFillCount ? 1 : 0;
                                  const segColor = isInspire ? INSPIRE_BAR_COLORS[segmentIdx % INSPIRE_BAR_COLORS.length] : palette.homeFill;
                                  return (
                                    <View
                                      key={segmentIdx}
                                      style={{
                                        flex: 1,
                                        height: 9,
                                        borderRadius: 999,
                                        backgroundColor: palette.homeTrack,
                                        borderWidth: isInspire ? 1.2 : 0,
                                        borderColor: palette.graphOutline,
                                        overflow: 'hidden',
                                      }}
                                    >
                                      {segFill > 0 ? (
                                        <View style={{ width: '100%', height: '100%', backgroundColor: segColor, borderRadius: 999 }} />
                                      ) : null}
                                    </View>
                                  );
                                })}
                              </View>

                              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
                                {isInspire ? (
                                  <InspireQuote slot="heroFooter" color={palette.homeQuote} style={{ flex: 1, fontSize: 12 }} />
                                ) : (
                                  <Text style={[ui.small, { flex: 1, color: palette.homeSecondary, fontSize: 11.5 }]}>
                                    {footerStatusText}
                                  </Text>
                                )}
                                {footerCta ? (
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={footerCta.accessibilityLabel}
                                    style={[
                                      ui.row,
                                      isInspire
                                        ? { gap: 4, alignItems: 'center', paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, backgroundColor: palette.homePillBg, borderWidth: 1.5, borderColor: palette.brand }
                                        : { gap: 4, alignItems: 'center', paddingVertical: 4 },
                                    ]}
                                    onPress={footerCta.onPress}
                                  >
                                    <Text style={{ color: isInspire ? palette.homeCta : palette.homeInk, fontSize: 13, fontWeight: '700' }}>
                                      {footerCta.label}
                                    </Text>
                                    <AppIcon name="chevronRight" size={14} color={isInspire ? palette.homeCta : palette.homeInk} />
                                  </Pressable>
                                ) : null}
                              </View>
                            </Card>
                          );
                        },
                      },
                    ]
                  : [
                      {
                        id: 'hero',
                        title: isZeroDebtVerified ? 'Debt-Free ($0 owed)' : 'Debt-Free Date',
                        canHide: false,
                        render: () => (
                    <Card style={{ padding: 16, gap: 7, borderRadius: 20, overflow: 'hidden', backgroundColor: palette.hero, borderWidth: isInspire ? 1.5 : 1, borderColor: palette.homeBorder }}>
                      {isInspire ? (
                        <InspireHorizonBackground borderRadius={20} />
                      ) : (
                        <>
                          <HeroGradient home borderRadius={20} />
                          <View pointerEvents="none" accessible={false} style={{ position: 'absolute', right: -78, top: -90, width: 220, height: 220, borderRadius: 110, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.28)' }} />
                          <View pointerEvents="none" accessible={false} style={{ position: 'absolute', right: -98, top: -110, width: 260, height: 260, borderRadius: 130, borderWidth: 16, borderColor: 'rgba(255,255,255,0.06)' }} />
                        </>
                      )}
                      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'flex-start' }]}>
                        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                          <View style={[ui.row, { gap: 4, alignItems: 'center' }]}>
                            <Text accessibilityRole="header" style={[ui.heading, { fontSize: 18, color: palette.homeInk }]}>
                              {isZeroDebtVerified ? 'Debt-Free ($0 owed)' : 'Debt-Free Date'}
                            </Text>
                            <InformationButton
                              color={palette.homeInk}
                              onVisibilityChange={setHomeInformationOpen}
                              label={isZeroDebtVerified ? 'Safe to Spend & Savings Rate' : 'Debt-Free Estimate'}
                              detail={
                                isZeroDebtVerified
                                  ? 'Your verified accounts currently have $0 debt owed. Safe to Spend reflects monthly income minus recurring bills, cap overages, active savings goal contributions, and unsettled 14-day obligations.'
                                  : 'Your estimated debt-free date based on your current balances, APRs, and repayment strategy.'
                              }
                            />
                          </View>
                          <Text style={[ui.small, { color: palette.homeSecondary, fontWeight: '600' }]}>
                            {isZeroDebtVerified ? 'Safe to Spend · Available' : hasAutoDebt ? 'Cards / Loans & Auto' : 'Cards & Loans'}
                          </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 6 }}>
                          <View style={{
                            paddingHorizontal: 10,
                            paddingVertical: 4,
                            borderRadius: 999,
                            backgroundColor: palette.homePillBg,
                            borderWidth: isInspire ? 1.5 : 1,
                            borderColor: isInspire ? palette.brand : palette.homeBorder,
                          }}>
                            <Text style={{ color: palette.homeInk, fontSize: 11, fontWeight: '700', letterSpacing: 0.6 }}>
                              {isZeroDebtVerified ? '$0 OWED' : 'ESTIMATE'}
                            </Text>
                          </View>
                          <InspireQuote slot="heroCorner" tiltDeg={-2.2} color={palette.homeQuote} style={{ textAlign: 'right', fontSize: 11.5, lineHeight: 14, marginBottom: 6 }} />
                        </View>
                      </View>

                      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 12 }]}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={{ color: palette.homeInk, fontSize: 31, fontWeight: '800', letterSpacing: -0.7 }} numberOfLines={2}>
                            {isZeroDebtVerified
                              ? (monthlyIncomeTotal > 0 && safeExtra ? formatCurrency(safeExtra.safeExtraAmount, currencySymbol) : 'Add income')
                              : displayEstimateDate}
                          </Text>
                        </View>
                        <View style={{
                          minWidth: 88,
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 12,
                          backgroundColor: isInspire ? (isLight ? 'rgba(255,255,255,0.72)' : 'rgba(7,19,26,0.48)') : 'rgba(255,255,255,0.20)',
                          borderWidth: isInspire ? 1.5 : 1,
                          borderColor: palette.homeBorder,
                          borderLeftWidth: isInspire ? 3 : 1,
                          borderLeftColor: isInspire ? palette.brand : palette.homeBorder,
                          alignItems: 'flex-start',
                        }}>
                          <Text style={{ color: palette.homeInk, fontSize: 23, fontWeight: '800', lineHeight: 25 }}>
                            {isZeroDebtVerified ? (zeroDebtSavingsRate !== null ? `${zeroDebtSavingsRate}%` : '—') : (plan.monthsToPayoff ?? '—')}
                          </Text>
                          <Text style={{ color: palette.homeSecondary, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.5, lineHeight: 13, marginTop: 2 }}>
                            {isZeroDebtVerified ? 'SAVINGS\nRATE' : 'MONTHS\nTO GO'}
                          </Text>
                        </View>
                      </View>

                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {[0, 1, 2, 3, 4, 5, 6].map(segmentIdx => {
                          const barPercent = isZeroDebtVerified ? Math.max(0, Math.min(100, zeroDebtSavingsRate ?? 0)) : freedomPercent;
                          const segFill = Math.max(0, Math.min(1, (barPercent / 100) * 7 - segmentIdx));
                          const segColor = isInspire ? INSPIRE_BAR_COLORS[segmentIdx % INSPIRE_BAR_COLORS.length] : palette.homeFill;
                          return (
                            <View
                              key={segmentIdx}
                              style={{
                                flex: 1,
                                height: 9,
                                borderRadius: 999,
                                backgroundColor: palette.homeTrack,
                                borderWidth: isInspire ? 1.2 : 0,
                                borderColor: palette.graphOutline,
                                overflow: 'hidden',
                              }}
                            >
                              {segFill > 0 ? (
                                <View style={{ width: `${segFill * 100}%`, height: '100%', backgroundColor: segColor, borderRadius: 999 }} />
                              ) : null}
                            </View>
                          );
                        })}
                      </View>

                      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
                        {isInspire ? (
                          <InspireQuote slot="heroFooter" color={palette.homeQuote} style={{ flex: 1, fontSize: 12 }} />
                        ) : (
                          <Text style={[ui.small, { flex: 1, color: palette.homeSecondary, fontSize: 11.5 }]}>
                            {isZeroDebtVerified ? 'Keep your monthly savings growing.' : 'Keep building your freedom.'}
                          </Text>
                        )}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={isZeroDebtVerified
                            ? (monthlyIncomeTotal > 0 ? 'Open Budget' : 'Add monthly income in Budget')
                            : `Change payoff strategy. Currently ${onboardingData.strategy === 'avalanche' ? 'Avalanche' : onboardingData.strategy === 'custom' ? 'Custom' : 'Snowball'}`}
                          style={[
                            ui.row,
                            isInspire
                              ? { gap: 4, alignItems: 'center', paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, backgroundColor: palette.homePillBg, borderWidth: 1.5, borderColor: palette.brand }
                              : palette.homeInk.toUpperCase() === '#FFFFFF'
                                ? { gap: 4, alignItems: 'center', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(9, 13, 20, 0.44)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.22)' }
                                : { gap: 4, alignItems: 'center', paddingVertical: 4 },
                          ]}
                          onPress={() => navigate(isZeroDebtVerified ? 'budget' : 'debt', isZeroDebtVerified ? undefined : 'Strategy')}
                        >
                          <Text style={{ color: isInspire ? palette.homeCta : palette.homeInk, fontSize: 13, fontWeight: '700' }}>
                            {isZeroDebtVerified
                              ? (monthlyIncomeTotal > 0 ? 'Budget' : 'Add income')
                              : (onboardingData.strategy === 'avalanche' ? 'Avalanche' : onboardingData.strategy === 'custom' ? 'Custom' : 'Snowball')}
                          </Text>
                          <AppIcon name="chevronRight" size={14} color={isInspire ? palette.homeCta : palette.homeInk} />
                        </Pressable>
                      </View>
                    </Card>
                  ),
                },
                    ]),
                ...(trackingMode !== 'assets' && (pairingAudit.divergentLinks.length > 0 || pairingAudit.invalidLinks.length > 0)
                  ? [
                      {
                        id: 'pairing_review',
                        title: 'Legacy loan links',
                        render: () => (
                          <View onLayout={event => { pairingReviewY.current = event.nativeEvent.layout.y; }}>
                            <Card>
                              <Text style={ui.heading}>Legacy loan links to review</Text>
                              <Text style={ui.text}>Review mismatched or stale loan links.</Text>
                              {!canEdit ? (
                                <Text style={ui.small}>Only household members or owners can resolve legacy loan links.</Text>
                              ) : (
                                <>
                                  {pairingAudit.divergentLinks.map(link => (
                                    <View key={`div:${link.debt.id}`} style={[ui.divider, { gap: 8 }]}>
                                      <Text style={ui.heading}>{link.debt.name} · {link.debt.category}</Text>
                                      <Text style={ui.small}>
                                        {`Loan: ${formatCurrency(link.debt.minimumPayment, currencySymbol)} / month${link.debt.dueDay !== null ? ` · due day ${link.debt.dueDay}` : ' · no due day'}`}
                                      </Text>
                                      <Text style={ui.small}>
                                        {`Legacy bill (${link.bill.name}): ${formatCurrency(moneyToMajor(link.bill.amount), currencySymbol)} / month · due day ${link.bill.dueDay}`}
                                      </Text>
                                      <View style={[ui.row, { flexWrap: 'wrap', gap: 8 }]}>
                                        {link.debt.dueDay !== null && link.debt.minimumPayment > 0 ? (
                                          <Pressable
                                            accessibilityRole="button"
                                            disabled={!canEdit || pairingBusy}
                                            onPress={() => void handleResolveDivergentLink(link, 'use_loan')}
                                            style={ui.button}
                                          >
                                            <Text style={[ui.buttonText, { color: palette.brand }]}>Use loan terms</Text>
                                          </Pressable>
                                        ) : null}
                                        <Pressable
                                          accessibilityRole="button"
                                          disabled={!canEdit || pairingBusy}
                                          onPress={() => void handleResolveDivergentLink(link, 'use_bill')}
                                          style={ui.button}
                                        >
                                          <Text style={[ui.buttonText, { color: palette.brand }]}>Use bill terms</Text>
                                        </Pressable>
                                      </View>
                                    </View>
                                  ))}
                                  {pairingAudit.invalidLinks.map(item => (
                                    <View key={`inv:${item.debtId}`} style={[ui.divider, { gap: 8 }]}>
                                      <Text style={ui.heading}>{item.debt?.name ?? item.bill?.name ?? 'Saved loan link'}</Text>
                                      <Text style={ui.small}>
                                        {item.reason === 'missing_debt'
                                          ? 'This legacy link points to a loan account that is no longer available.'
                                          : item.reason === 'missing_bill' || item.reason === 'inactive_bill'
                                            ? 'This legacy link points to a recurring bill that is missing or ended.'
                                            : item.reason === 'duplicate_bill'
                                              ? 'Multiple loans point to the same legacy recurring bill and cannot be unified automatically.'
                                              : 'This legacy link points to an incompatible recurring item.'}
                                      </Text>
                                    </View>
                                  ))}
                                </>
                              )}
                            </Card>
                          </View>
                        ),
                      },
                    ]
                  : []),
                ...(trackingMode !== 'assets' && incompleteLoanSchedules.length > 0
                  ? [
                      {
                        id: 'incomplete_loans',
                        title: 'Loan due dates needed',
                        render: () => (
                          <Card>
                            <Text style={ui.heading}>Loan due dates needed</Text>
                            <Text style={ui.small}>These accounts are included in Budget but cannot appear in payment reminders until a due day is set.</Text>
                            {incompleteLoanSchedules.map(debt => (
                              <Pressable key={debt.id} accessibilityRole="button" disabled={!canEdit} onPress={() => openEditDebtEditor(debt)} style={ui.button}>
                                <Text style={ui.buttonText}>{debt.name} - Set due day</Text>
                              </Pressable>
                            ))}
                          </Card>
                        ),
                      },
                    ]
                  : []),
                ...(trackingMode !== 'assets' && !isZeroDebtVerified && homeActiveDebts.length > 0
                  ? [
                      {
                        id: 'snapshot',
                        title: 'Balance Snapshot',
                        render: () => (
                          <SnapshotCard
                            debts={homeActiveDebts}
                            referenceDebts={onboardingData.debts}
                            mortgageEscrowByDebtId={onboardingData.mortgageEscrowByDebtId}
                            transactions={transactions}
                            loanBillPairs={loanBillPairs}
                            historicalBillIdsByDebtId={historicalLoanBillIds}
                            todayDate={todayKey}
                            currencyCode={currencyCode}
                            currencySymbol={currencySymbol}
                            onInformationVisibilityChange={setHomeInformationOpen}
                          />
                        ),
                      },
                    ]
                  : []),
                ...(upcomingItems.length > 0
                  ? [
                      {
                        id: 'upcoming',
                        title: 'Upcoming',
                        render: () => (
                          <View onLayout={event => { upcomingSectionY.current = event.nativeEvent.layout.y; }}>
                            <Card style={{ padding: 16, gap: 2, borderRadius: 18, overflow: 'hidden' }}>
                              {isInspire ? <InspireCornerArt kind="corner-ridge" borderRadius={18} /> : null}
                              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }]}>
                                <Text accessibilityRole="header" style={ui.heading}>Upcoming</Text>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel="Open Forecast in Budget"
                                  style={[ui.row, { gap: 4, alignItems: 'center', paddingVertical: 4, backgroundColor: 'transparent', borderWidth: 0 }]}
                                  onPress={() => navigate('budget', 'Forecast')}
                                >
                                  <Text style={[ui.buttonText, { color: isInspire ? palette.accentInk : palette.brand, fontWeight: '700' }]}>
                                    Forecast
                                  </Text>
                                  <AppIcon name="chevronRight" size={14} color={isInspire ? palette.accentInk : palette.brand} />
                                </Pressable>
                              </View>
                              {upcomingItems.map((item, idx) => {
                                const isPrimaryPay = !item.isPendingConfirmation && (isLight || idx === 0);
                                const statusLabel = item.settlementStatus === 'pending_confirmation'
                                  ? 'Pending'
                                  : item.isPartiallyPaid
                                    ? `Partial - ${formatCurrency(item.totalPaid, currencySymbol)}`
                                    : 'Unpaid';
                                return (
                                  <Pressable
                                    key={item.id}
                                    accessibilityRole={canEdit ? 'button' : undefined}
                                    accessibilityLabel={`Pay ${item.name} due ${item.dueDate}`}
                                    disabled={!canEdit}
                                    onPress={() => { if (canEdit) setPayUpcomingTarget(item.payTarget); }}
                                    style={[
                                      idx > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border } : null,
                                      ui.row,
                                      { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 11, gap: 10 },
                                    ]}
                                  >
                                    <View style={[ui.row, { flex: 1, minWidth: 0, alignItems: 'center', gap: 12 }]}>
                                      <AccountMark name={item.name} category={item.category} size={38} />
                                      <View style={{ flex: 1, minWidth: 0 }}>
                                        <View style={[ui.row, { gap: 6, alignItems: 'center', flexWrap: 'wrap' }]}>
                                          <Text style={[ui.heading, { fontSize: 15.5 }]} numberOfLines={1}>{item.name}</Text>
                                          {item.isCritical ? (
                                            <View style={[ui.badge, { backgroundColor: criticalBg, borderColor: criticalColor, borderWidth: 1, paddingVertical: 2, paddingHorizontal: 6 }]}>
                                              <Text style={[ui.badgeText, { color: criticalColor, fontSize: 11.5 }]}>
                                                {item.isPastDue ? 'Past Due' : 'Due Soon'}
                                              </Text>
                                            </View>
                                          ) : null}
                                        </View>
                                        <Text style={[ui.small, item.isCritical ? { color: criticalColor } : null]}>
                                          {`${formatShortActivityDate(item.dueDate)}${item.installmentLabel ? ` · ${item.installmentLabel}` : ''} · `}
                                          <Text style={statusLabel === 'Unpaid' ? { color: palette.neg } : undefined}>{statusLabel}</Text>
                                        </Text>
                                      </View>
                                    </View>
                                    <View style={{ alignItems: 'flex-end', gap: 6, flexShrink: 0 }}>
                                      <View style={{ alignItems: 'flex-end' }}>
                                        <AmountText
                                          value={formatCurrency(item.amount, currencySymbol)}
                                          style={[ui.value, { fontSize: 15.5 }, item.isCritical ? { color: criticalColor } : { color: palette.text }]}
                                        />
                                        {item.isPartiallyPaid ? (
                                          <Text style={[ui.small, { color: palette.posInk }]}>remaining</Text>
                                        ) : null}
                                      </View>
                                      {canEdit ? (
                                        <Pressable
                                          accessibilityRole="button"
                                          accessibilityLabel={`Pay ${item.name}`}
                                          onPress={() => setPayUpcomingTarget(item.payTarget)}
                                          hitSlop={4}
                                          style={{
                                            backgroundColor: isPrimaryPay ? payColors.background : palette.tint,
                                            borderColor: isPrimaryPay ? (isInspire ? (isLight ? 'rgba(255,255,255,0.42)' : 'rgba(9,13,20,0.3)') : payColors.background) : item.isPendingConfirmation ? palette.cardBorder : palette.brand,
                                            borderWidth: isInspire ? 1.5 : 1,
                                            minHeight: 34,
                                            paddingHorizontal: 14,
                                            paddingVertical: 5,
                                            borderRadius: 999,
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                          }}
                                        >
                                          <Text style={{ color: isPrimaryPay ? payColors.text : palette.accentInk, fontWeight: '700', fontSize: 13 }}>
                                            {item.isPendingConfirmation ? 'Details' : 'Pay'}
                                          </Text>
                                        </Pressable>
                                      ) : null}
                                    </View>
                                  </Pressable>
                                );
                              })}
                            </Card>
                          </View>
                        ),
                      },
                    ]
                  : []),
                ...(trackingMode !== 'debt' && featuredSavingsGoal
                  ? [
                      {
                        id: 'savings_goal',
                        title: 'Savings Goal',
                        render: () => {
                          const goalProj = calculateGoalProjection(featuredSavingsGoal, todayKey, currencyCode);
                          return (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Open savings goal ${featuredSavingsGoal.name} in Budget`}
                              onPress={() => navigate('budget')}
                            >
                              <Card style={{ padding: 16, gap: 10, borderRadius: 18, overflow: 'hidden' }}>
                                <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
                                  <Text accessibilityRole="header" style={ui.heading}>Savings Goal</Text>
                                  <View style={[ui.row, { gap: 4, alignItems: 'center' }]}>
                                    <Text style={[ui.buttonText, { color: isInspire ? palette.accentInk : palette.muted, fontWeight: isInspire ? '700' : '600' }]}>Budget</Text>
                                    <AppIcon name="chevronRight" size={14} color={isInspire ? palette.accentInk : palette.muted} />
                                  </View>
                                </View>
                                <View style={{ gap: 6 }}>
                                  <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                                    <Text numberOfLines={1} style={[ui.heading, { flex: 1, fontSize: 15.5 }]}>
                                      {featuredSavingsGoal.name}
                                    </Text>
                                    <AmountText
                                      style={[ui.small, { fontWeight: '700', color: goalProj.isComplete ? palette.posInk : palette.text }]}
                                      value={`${formatCurrency(featuredSavingsGoal.savedAmount, currencySymbol)} / ${formatCurrency(featuredSavingsGoal.targetAmount, currencySymbol)}`}
                                    />
                                  </View>
                                  <Bar percent={goalProj.progressPercent} color={goalProj.isComplete ? palette.posInk : palette.brand} />
                                </View>
                              </Card>
                            </Pressable>
                          );
                        },
                      },
                    ]
                  : []),
                ...(trackingMode !== 'assets' && !isZeroDebtVerified && homeActiveDebts.length > 0
                  ? [
                      {
                        id: 'payoff_strategy',
                        title: 'Payoff Strategy',
                        render: () => (
                          <Card style={{ padding: 16, gap: isInspire ? 6 : 2, borderRadius: 18, overflow: 'hidden' }}>
                            {isInspire ? <InspireCornerArt kind="corner-leaf" borderRadius={18} /> : null}
                            <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }]}>
                              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                <Text accessibilityRole="header" style={ui.heading}>Payoff Strategy</Text>
                                <Text style={ui.small}>
                                  {`${onboardingData.strategy === 'avalanche' ? 'Avalanche' : 'Snowball'} · Cards & Loans`}
                                </Text>
                              </View>
                              <Pressable accessibilityRole="button" accessibilityLabel="See all payoff strategy details" style={[ui.row, { gap: 4, alignItems: 'center', paddingVertical: 4, backgroundColor: 'transparent', borderWidth: 0 }]} onPress={() => navigate('debt', 'Strategy')}>
                                <Text style={[ui.buttonText, { color: isInspire ? palette.accentInk : palette.brand, fontWeight: '700' }]}>See all</Text>
                                <AppIcon name="chevronRight" size={14} color={isInspire ? palette.accentInk : palette.muted} />
                              </Pressable>
                            </View>
                            {plan.payoffOrder.length ? plan.payoffOrder.slice(0, 3).map((item, idx) => {
                              const rowTone = inspireStrategyRows[idx % inspireStrategyRows.length];
                              return (
                                <Pressable
                                  key={item.id}
                                  accessibilityRole="button"
                                  accessibilityLabel={`Open payoff strategy details for ${item.name}`}
                                  onPress={() => navigate('debt', 'Strategy')}
                                  style={[
                                    !isInspire && idx > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border } : null,
                                    ui.row,
                                    isInspire
                                      ? { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 10, borderRadius: 12, backgroundColor: rowTone.bg, borderWidth: 1.5, borderColor: rowTone.border }
                                      : { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 11 },
                                  ]}
                                >
                                  <View style={[ui.row, { flex: 1, minWidth: 0, alignItems: 'center', gap: 10 }]}>
                                    <View style={{
                                      width: 28,
                                      height: 28,
                                      borderRadius: 8,
                                      backgroundColor: isInspire ? palette.surface : palette.raised,
                                      borderWidth: isInspire ? 1.5 : 0,
                                      borderColor: palette.cardBorder,
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                    }}>
                                      <Text style={{ color: isInspire ? palette.accentInk : palette.text, fontSize: 13, fontWeight: '700' }}>{idx + 1}</Text>
                                    </View>
                                    <AccountMark name={item.name} category={item.category} size={38} />
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                      <Text style={[ui.heading, { fontSize: 15.5 }]} numberOfLines={1}>{item.name}</Text>
                                      <Text style={ui.small}><Text style={{ color: item.apr < 15 ? palette.posInk : palette.neg }}>{item.apr.toFixed(2)}%</Text> APR</Text>
                                    </View>
                                  </View>
                                  <View style={{
                                    backgroundColor: isInspire ? palette.surface : palette.selection,
                                    borderWidth: isInspire ? 1.5 : 0,
                                    borderColor: palette.cardBorder,
                                    paddingHorizontal: 10,
                                    paddingVertical: 5,
                                    borderRadius: 9,
                                  }}>
                                    <Text style={{ color: palette.selectionInk, fontSize: 12.5, fontWeight: '700' }}>{item.projectedPayoffLabel}</Text>
                                  </View>
                                </Pressable>
                              );
                            }) : <Text style={[ui.small, { paddingVertical: 10 }]}>Add an active debt account to see its payoff order.</Text>}
                            {!isZeroDebtVerified && homeActiveDebts.length > 0 && monthlyIncomeTotal > 0 && safeExtra !== null && paydayConfidenceEnabled ? (
                              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', marginTop: 8, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border, gap: 10 }]}>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                  <Text style={[ui.small, { fontWeight: '700' }]}>Safe Extra</Text>
                                  <Text style={[ui.heading, { fontSize: 16 }]}>{formatCurrency(safeExtra.safeExtraAmount, currencySymbol)}</Text>
                                </View>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel="Simulate extra payment"
                                  onPress={handleOpenPaydaySimulate}
                                  style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: palette.brand }}
                                >
                                  <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' }}>Simulate extra</Text>
                                </Pressable>
                              </View>
                            ) : null}
                          </Card>
                        ),
                      },
                    ]
                  : []),
                ...((trackingMode !== 'debt' ? recentTxs.length > 0 : transactions.length > 0)
                  ? [
                      {
                        id: 'recent_activity',
                        title: 'Recent Activity',
                        render: () => (
                          <Card style={{ padding: 16, gap: 2, borderRadius: 18, overflow: 'hidden' }}>
                            {isInspire ? <InspireCornerArt kind="corner-wave" borderRadius={18} /> : null}
                            <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }]}>
                              <Text accessibilityRole="header" style={ui.heading}>Recent Activity</Text>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="See all recent activity"
                                style={[ui.row, { gap: 4, alignItems: 'center', paddingVertical: 4, backgroundColor: 'transparent', borderWidth: 0 }]}
                                onPress={() => navigate('transactions')}
                              >
                                <Text style={[ui.buttonText, { color: isInspire ? palette.accentInk : palette.brand, fontWeight: '700' }]}>See all</Text>
                                <AppIcon name="chevronRight" size={14} color={isInspire ? palette.accentInk : palette.muted} />
                              </Pressable>
                            </View>
                            {recentTxs.length === 0 ? (
                              <Text style={ui.text}>No recorded activity yet. Tap + in Transactions to record a payment or purchase.</Text>
                            ) : (
                              recentTxs.map((tx, idx) => {
                                const dir = classifyCategoryDirection(tx.category);
                                const isCashOnly = dir === 'cash_only';
                                const isCashInflow = tx.category === 'cash_deposit' || tx.category === 'goal_withdrawal';
                                const isCashTransfer = tx.category === 'transfer';
                                const isPayment = dir === 'decrease_debt';
                                const purchaseTag = resolveTransactionPurchaseTag(tx, debtById);
                                const txDebt = tx.accountId ? debtById.get(tx.accountId) : undefined;
                                const txCash = tx.cashAccountId ? cashAccountById.get(tx.cashAccountId) : undefined;
                                const rawAccountLabel = txDebt?.name ?? txCash?.name;
                                const isPaymentLikePayee = isPayment && (!tx.payee || /^Payment\b/i.test(tx.payee) || tx.category === 'payment');
                                const isBalanceAdj = tx.category === 'credit_adjustment' || tx.category === 'balance_adjustment' || /^Reconciliation credit adjustment$/i.test(tx.payee || '');
                                const cashFallbackTitle =
                                  tx.category === 'cash_deposit'
                                    ? 'Deposit'
                                    : tx.category === 'cash_withdrawal'
                                      ? 'Withdrawal'
                                      : tx.category === 'transfer'
                                        ? 'Transfer'
                                        : tx.category === 'goal_contribution'
                                          ? 'Goal Contribution'
                                          : tx.category === 'goal_withdrawal'
                                            ? 'Goal Withdrawal'
                                            : tx.category === 'debit_bill'
                                              ? 'Bill Payment'
                                              : 'Expense';
                                const titleLabel = isCashOnly
                                  ? (tx.payee || cashFallbackTitle)
                                  : isPaymentLikePayee
                                    ? 'Payment'
                                    : isBalanceAdj
                                      ? 'Balance Adjustment'
                                      : (tx.payee || (isPayment ? 'Payment' : 'Charge'));
                                const subtitleLabel = rawAccountLabel || (isCashOnly
                                  ? (tx.category === 'goal_contribution' || tx.category === 'goal_withdrawal' ? 'Savings Goal' : 'Cash')
                                  : (isPayment ? 'Payment' : 'Charge'));
                                const isPositiveTone = isCashOnly ? isCashInflow : isPayment;
                                const amountColor = isCashOnly && isCashTransfer
                                  ? palette.text
                                  : isPositiveTone
                                    ? palette.posInk
                                    : palette.neg;
                                const amountDisplay = isCashOnly
                                  ? (isCashInflow
                                    ? `+${formatCurrency(moneyToMajor(tx.amount), currencySymbol)}`
                                    : isCashTransfer
                                      ? formatCurrency(moneyToMajor(tx.amount), currencySymbol)
                                      : `−${formatCurrency(moneyToMajor(tx.amount), currencySymbol)}`)
                                  : (isPayment
                                    ? `−${formatCurrency(moneyToMajor(tx.amount), currencySymbol)}`
                                    : `+${formatCurrency(moneyToMajor(tx.amount), currencySymbol)}`);
                                return (
                                  <Pressable
                                    key={tx.id}
                                    accessibilityRole="button"
                                    accessibilityLabel={`View transaction ${titleLabel}`}
                                    onPress={() => navigate('transactions')}
                                    style={[
                                      idx > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border } : null,
                                      ui.row,
                                      { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 11 },
                                    ]}
                                  >
                                    <View style={[ui.row, { flex: 1, minWidth: 0, alignItems: 'center', gap: 12 }]}>
                                      {txDebt ? (
                                        <AccountMark name={txDebt.name} category={txDebt.category} size={38} />
                                      ) : (
                                        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: isCashOnly && isCashTransfer ? palette.raised : isPositiveTone ? palette.posSoft : (isLight ? 'rgba(217, 68, 54, 0.12)' : 'rgba(240, 139, 120, 0.14)'), borderWidth: isInspire ? 1 : 0, borderColor: palette.cardBorder, alignItems: 'center', justifyContent: 'center' }}>
                                          <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={amountColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                                            <Path d={isPositiveTone ? 'M12 5v14M18 13l-6 6-6-6' : 'M12 19V5M6 11l6-6 6 6'} />
                                          </Svg>
                                        </View>
                                      )}
                                      <View style={{ flex: 1, minWidth: 0 }}>
                                        <View style={[ui.row, { gap: 6, alignItems: 'center', flexWrap: 'wrap' }]}>
                                          <Text style={[ui.heading, { fontSize: 15.5 }]} numberOfLines={1}>{titleLabel}</Text>
                                          {purchaseTag ? <View style={ui.badge}><Text style={ui.badgeText}>{formatPurchaseTagLabel(purchaseTag)}</Text></View> : null}
                                          {tx.isPending ? (
                                            <View style={[ui.badge, { backgroundColor: isLight ? '#FEF3C7' : '#2D2514', borderColor: isLight ? '#F59E0B' : '#FBBF24', borderWidth: 1, paddingVertical: 2, paddingHorizontal: 6 }]}>
                                              <Text style={[ui.badgeText, { color: isLight ? '#B45309' : '#FBBF24', fontSize: 11.5 }]}>Pending</Text>
                                            </View>
                                          ) : null}
                                        </View>
                                        <Text style={ui.small} numberOfLines={1}>{subtitleLabel}</Text>
                                      </View>
                                    </View>
                                    <View style={{ alignItems: 'flex-end', minWidth: 0, flexShrink: 0, gap: 2 }}>
                                      <AmountText
                                        value={amountDisplay}
                                        style={[ui.value, { fontSize: 15.5, color: amountColor }]}
                                      />
                                      <Text style={ui.small}>{formatShortActivityDate(tx.date)}</Text>
                                    </View>
                                  </Pressable>
                                );
                              })
                            )}
                          </Card>
                        ),
                      },
                    ]
                  : []),
              ];
              return (
                <EditableCardStack
                  tab="home"
                  ownerKey={scopedCardLayoutOwnerKey(cardLayoutOwnerKey, trackingMode)}
                  hapticsEnabled={hapticsEnabled}
                  onDragActiveChange={setHomeScrollBlocked}
                  cards={homeStackCards}
                />
              );
            })()}
          </PullToRefreshScrollView>
        </View>
      );
    }}</HomeAppearance>
  ), [
    trackingMode,
    homeHero,
    incomeConfigured,
    featuredSavingsGoal,
    welcomePending,
    appActive,
    showSettings,
    showDebtForm,
    homeInformationOpen,
    payUpcomingTarget,
    closeWelcome,
    greetingName,
    householdTimeZone,
    displayOverdueItems,
    displayFutureUpcomingItems,
    displayPendingTxCount,
    reloading,
    localError,
    reloadFeedback,
    dismissedReloadFeedback,
    financeRecordsVerified,
    pairingReviewCount,
    displaySortedUpcomingItems.length,
    closePaySheet,
    transactions,
    loanBillPairs,
    historicalLoanBillIds,
    currencyCode,
    currencySymbol,
    onRecordBillPayment,
    onAddTransaction,
    onUpdateTransaction,
    canEdit,
    openSettings,
    refreshAccountData,
    hasAutoDebt,
    displayEstimateDate,
    plan.monthsToPayoff,
    safeExtra,
    plan.payoffOrder,
    freedomPercent,
    onboardingData.strategy,
    onboardingData.debts,
    onboardingData.mortgageEscrowByDebtId,
    pairingAudit.divergentLinks,
    pairingAudit.invalidLinks,
    pairingBusy,
    handleResolveDivergentLink,
    incompleteLoanSchedules,
    openEditDebtEditor,
    homeActiveDebts,
    upcomingItems,
    recentTxs,
    debtById,
    cashAccountById,
    todayKey,
    isZeroDebtVerified,
    monthlyIncomeTotal,
    zeroDebtSavingsRate,
    homeScrollBlocked,
    cardLayoutOwnerKey,
    hapticsEnabled,
    paydayConfidenceEnabled,
    handleOpenPaydaySimulate,
  ]);

  return (
    <FiveTabShell
      userId={session?.user.id ?? onboardingData.userId}
      key={session?.user.id ?? onboardingData.userId}
      onRefresh={refreshAccountData}
      refreshing={reloading}
      refreshFeedback={reloadFeedback}
      settingsSaveWarning={settingsSaveWarning}
      settingsVisible={showSettings}
      onCloseSettings={closeSettings}
      overlay={(
        <>
          {debtEditor}
          {showPaydaySimulate && safeExtra ? (
            <PaydaySimulateSheet
              visible
              onClose={handleClosePaydaySimulate}
              debts={onboardingData.debts}
              strategy={onboardingData.strategy}
              customPayoffOrder={onboardingData.customPayoffOrder}
              extraMonthlyPayment={onboardingData.extraMonthlyPayment}
              promoTermsByDebtId={onboardingData.promoTermsByDebtId}
              archivedPaidOffDebtIds={archivedPaidOffIds}
              currencyCode={currencyCode}
              currencySymbol={currencySymbol}
              householdTimeZone={householdTimeZone}
              todayKey={todayKey}
              safeExtraAmount={safeExtra.safeExtraAmount}
              nearestPaydayWindow={nearestPaydayWindow}
              liquidCashTotal={liquidCashTotal}
              onOpenInStrategy={handleOpenPaydayInStrategy}
            />
          ) : null}
        </>
      )}
      settings={renderSettings}
      debt={renderDebt}
      transactions={renderTransactions}
      budget={renderBudget}
      progress={renderProgress}
      home={renderHome}
      externalNavigationRequest={externalNavRequest}
    />
  );
}

function HomeAppearance({ children }: { children: (appearance: ReturnType<typeof useNativeAppearance>) => ReactNode }) {
  return <>{children(useNativeAppearance())}</>;
}

const DebtEditorModal = memo(function DebtEditorModal({
  editingDebt,
  initialDraft,
  initialShowMoreDetails,
  debts,
  recurringBills,
  identityLoanBillPairs,
  currencyCode,
  currencySymbol,
  householdTimeZone,
  canEdit,
  saving,
  localError,
  onClose,
  onSave,
  onDelete,
}: {
  editingDebt: DebtItem | null;
  initialDraft: DebtDetailsDraft;
  initialShowMoreDetails: boolean;
  debts: DebtItem[];
  recurringBills: RecurringBill[];
  identityLoanBillPairs: Record<string, string>;
  currencyCode: string;
  currencySymbol: string;
  householdTimeZone: string;
  canEdit: boolean;
  saving: boolean;
  localError: string;
  onClose: () => void;
  onSave: (targetDebtId: string | null, draft: DebtDetailsDraft) => Promise<boolean>;
  onDelete: (debtId: string) => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const { isLight, palette, ctaBg, ctaFg } = useNativeAppearance();
  const [debtCategory, setDebtCategory] = useState<DebtCategory>(initialDraft.category);
  const [debtName, setDebtName] = useState(initialDraft.name);
  const [debtBalance, setDebtBalance] = useState(initialDraft.balance);
  const [debtOriginalBalance, setDebtOriginalBalance] = useState(initialDraft.originalBalance);
  const [debtApr, setDebtApr] = useState(initialDraft.apr);
  const [debtMinimum, setDebtMinimum] = useState(initialDraft.minimumPayment);
  const [debtMinimumMode, setDebtMinimumMode] = useState<'auto' | 'manual'>(initialDraft.minimumMode);
  const [mortgageEscrow, setMortgageEscrow] = useState(initialDraft.mortgageEscrow);
  const [debtDueDay, setDebtDueDay] = useState(initialDraft.dueDay);
  const [debtCreditLimit, setDebtCreditLimit] = useState(initialDraft.creditLimit);
  const [debtAnnualFeeAmount, setDebtAnnualFeeAmount] = useState(initialDraft.annualFeeAmount);
  const [debtAnnualFeeNextDate, setDebtAnnualFeeNextDate] = useState(initialDraft.annualFeeNextDate);
  const [showDebtMoreDetails, setShowDebtMoreDetails] = useState(initialShowMoreDetails);
  const [showDebtDuePicker, setShowDebtDuePicker] = useState(false);
  const [showDebtRenewalPicker, setShowDebtRenewalPicker] = useState(false);
  const [showDebtCategoryPicker, setShowDebtCategoryPicker] = useState(false);
  const [confirmLoanDeletion, setConfirmLoanDeletion] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const actionBusyRef = useRef(false);

  const busy = saving || submitting || deleting;
  const editingDebtId = editingDebt?.id ?? null;
  const parsedDraftBalance = parseMoneyInput(debtBalance, currencyCode, true);
  const parsedDraftApr = parsePercentInput(debtApr);
  const autoEstimatedMin = parsedDraftBalance !== null && parsedDraftBalance > 0
    ? estimateMinimumPayment(parsedDraftBalance, parsedDraftApr !== null && parsedDraftApr >= 0 ? parsedDraftApr : 0, currencyCode)
    : 0;
  const parsedDebtDueDay = debtDueDay.trim() ? Number(debtDueDay.trim()) : null;
  const isCreditCardDebt = debtCategory === 'Credit card' || debts.find(item => item.id === editingDebtId)?.category === 'Credit card';
  const editingLoan = editingDebt && (editingDebt.category === 'Mortgage' || editingDebt.category === 'Auto loan') ? editingDebt : undefined;
  const deletingLoanBill = confirmLoanDeletion && editingLoan
    ? recurringBills.find(bill => bill.id === identityLoanBillPairs[editingLoan.id])
    : undefined;

  const groupedCardStyle = {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: isLight ? palette.canvas : palette.raised,
    paddingHorizontal: 14,
  };
  const rowStyle = {
    minHeight: 50,
    paddingVertical: 8,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 12,
  };
  const rowBorderStyle = { borderBottomWidth: 1, borderBottomColor: palette.border };
  const inlineInputStyle = {
    minHeight: 40,
    paddingVertical: 6,
    paddingHorizontal: 0,
    textAlign: 'right' as const,
    color: palette.text,
    fontSize: 15,
    fontWeight: '600' as const,
  };

  const handleSavePress = () => {
    if (busy || actionBusyRef.current) return;
    actionBusyRef.current = true;
    setSubmitting(true);
    void onSave(editingDebtId, {
      category: debtCategory,
      name: debtName,
      balance: debtBalance,
      originalBalance: debtOriginalBalance,
      apr: debtApr,
      minimumPayment: debtMinimum,
      minimumMode: debtMinimumMode,
      mortgageEscrow,
      dueDay: debtDueDay,
      creditLimit: debtCreditLimit,
      annualFeeAmount: debtAnnualFeeAmount,
      annualFeeNextDate: debtAnnualFeeNextDate,
    }).finally(() => {
      actionBusyRef.current = false;
      setSubmitting(false);
    });
  };

  return (
    <SheetModal
      visible
      onClose={onClose}
      contentSized
      closeLabel="Close debt editor"
      footer={(
        <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface, gap: 8 }}>
          {!!localError ? (
            <Text style={[styles.errorText, { marginTop: 0, textAlign: 'center' }]} accessibilityRole="alert">
              {localError}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save debt account"
            disabled={busy}
            style={{
              minHeight: 48,
              borderRadius: 12,
              backgroundColor: ctaBg,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: busy ? 0.5 : 1,
            }}
            onPress={handleSavePress}
          >
            <Text style={{ color: ctaFg, fontSize: 15, fontWeight: '700' }}>
              {submitting || saving ? 'Saving\u2026' : 'Save'}
            </Text>
          </Pressable>
        </View>
      )}
    >
      <View style={{ gap: 14 }}>
        <SheetFormHeader
          centered
          title={editingDebtId ? 'Edit Debt Account' : 'Add Debt Account'}
          subtitle={currencyCode}
          closeLabel="Close debt editor"
          onClose={onClose}
        />

        <View style={groupedCardStyle}>
          <View style={[rowStyle, rowBorderStyle, { minHeight: 44 }]}>
            <Text style={[ui.heading, { fontSize: 15 }]}>Debt details</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Account type: ${debtCategory}`}
            onPress={() => {
              Keyboard.dismiss();
              setShowDebtCategoryPicker(true);
            }}
            style={[rowStyle, rowBorderStyle]}
          >
            <Text style={[ui.text, { color: palette.muted }]}>Account type *</Text>
            <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
              <Text style={[ui.text, { color: palette.text, fontWeight: '600' }]}>{debtCategory}</Text>
              <AppIcon name="chevronDown" size={16} color={palette.brand} />
            </View>
          </Pressable>
          <View style={rowStyle}>
            <Text style={[ui.text, { color: palette.muted }]}>Account name *</Text>
            <TextInput
              accessibilityLabel="Debt name"
              accessibilityHint="Required"
              style={[inlineInputStyle, { flex: 1, minWidth: 110 }]}
              value={debtName}
              onChangeText={setDebtName}
              placeholder="e.g., Chase Sapphire"
              placeholderTextColor={palette.muted}
            />
          </View>
        </View>

        <View style={groupedCardStyle}>
          <View style={[rowStyle, rowBorderStyle, { minHeight: 44 }]}>
            <Text style={[ui.heading, { fontSize: 15 }]}>Payment & Terms</Text>
          </View>
          <View style={[rowStyle, rowBorderStyle]}>
            <Text style={[ui.text, { color: palette.muted }]}>Current balance *</Text>
            <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
              <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
              <TextInput
                accessibilityLabel="Current balance"
                accessibilityHint="Required"
                style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
                keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
                value={debtBalance}
                onChangeText={text => setDebtBalance(prev => acceptMoneyEdit(prev, text, currencyCode, true))}
                placeholder="0.00"
                placeholderTextColor={palette.muted}
              />
            </View>
          </View>
          <View style={[rowStyle, rowBorderStyle]}>
            <Text style={[ui.text, { color: palette.muted }]}>Original balance</Text>
            <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
              <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
              <TextInput
                accessibilityLabel="Original balance"
                style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
                keyboardType="decimal-pad"
                value={debtOriginalBalance}
                onChangeText={text => setDebtOriginalBalance(prev => acceptMoneyEdit(prev, text, currencyCode))}
                placeholder="Optional"
                placeholderTextColor={palette.muted}
              />
            </View>
          </View>
          <View style={[rowStyle, rowBorderStyle]}>
            <Text style={[ui.text, { color: palette.muted }]}>APR *</Text>
            <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
              <TextInput
                accessibilityLabel="APR percentage"
                accessibilityHint="Required"
                style={[inlineInputStyle, { flex: 1, minWidth: 72 }]}
                keyboardType="decimal-pad"
                value={debtApr}
                onChangeText={text => setDebtApr(prev => acceptAprEdit(prev, text))}
                placeholder="0.00"
                placeholderTextColor={palette.muted}
              />
              <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>%</Text>
            </View>
          </View>
          <View style={[{ paddingVertical: 10, gap: 8 }, rowBorderStyle]}>
            <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
              <Text style={[ui.text, { color: palette.muted }]}>Minimum payment *</Text>
              <View style={[ui.row, { gap: 4, padding: 3, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border }]}>
                {(['auto', 'manual'] as const).map(mode => {
                  const active = debtMinimumMode === mode;
                  return (
                    <Pressable
                      key={mode}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`Minimum payment ${mode}`}
                      onPress={() => {
                        if (mode === 'manual' && !debtMinimum.trim() && autoEstimatedMin > 0) {
                          setDebtMinimum(formatEditableMoney(autoEstimatedMin, currencyCode));
                        }
                        setDebtMinimumMode(mode);
                      }}
                      style={{
                        minHeight: 32,
                        paddingHorizontal: 10,
                        borderRadius: 7,
                        justifyContent: 'center',
                        backgroundColor: active ? palette.tint : 'transparent',
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: active ? palette.brand : palette.muted }}>
                        {mode === 'auto' ? 'Auto' : 'Manual'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            {debtMinimumMode === 'auto' ? (
              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', minHeight: 32 }]}>
                <Text style={[ui.small, { color: palette.muted }]}>Estimated minimum</Text>
                <Text style={[ui.text, { color: palette.text, fontWeight: '700' }]}>
                  {autoEstimatedMin > 0 ? formatCurrency(autoEstimatedMin, currencySymbol) : formatCurrency(0, currencySymbol)}
                </Text>
              </View>
            ) : (
              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', minHeight: 40 }]}>
                <Text style={[ui.small, { color: palette.muted }]}>Monthly minimum</Text>
                <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
                  <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                  <TextInput
                    accessibilityLabel="Minimum monthly payment"
                    accessibilityHint="Required"
                    style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
                    keyboardType="decimal-pad"
                    value={debtMinimum}
                    onChangeText={text => setDebtMinimum(prev => acceptMoneyEdit(prev, text, currencyCode))}
                    placeholder="0.00"
                    placeholderTextColor={palette.muted}
                  />
                </View>
              </View>
            )}
          </View>
          {debtCategory === 'Mortgage' ? (
            <View style={[rowStyle, rowBorderStyle]}>
              <Text style={[ui.text, { color: palette.muted }]}>Monthly escrow</Text>
              <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
                <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                <TextInput
                  accessibilityLabel="Mortgage monthly escrow"
                  style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
                  keyboardType="decimal-pad"
                  value={mortgageEscrow}
                  onChangeText={text => setMortgageEscrow(prev => acceptMoneyEdit(prev, text, currencyCode))}
                  placeholder="Optional"
                  placeholderTextColor={palette.muted}
                />
              </View>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={parsedDebtDueDay ? `Due date: ${formatDayOrdinal(parsedDebtDueDay)}` : 'Due date: Choose date'}
            onPress={() => {
              Keyboard.dismiss();
              setShowDebtDuePicker(true);
            }}
            style={rowStyle}
          >
            <Text style={[ui.text, { color: palette.muted }]}>Due date</Text>
            <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
              <Text style={[ui.text, { color: parsedDebtDueDay ? palette.text : palette.brand, fontWeight: '600' }]}>
                {parsedDebtDueDay ? formatDayOrdinal(parsedDebtDueDay) : 'Choose date'}
              </Text>
              <AppIcon name="calendar" size={16} color={palette.brand} />
            </View>
          </Pressable>
          {!editingDebtId && parsedDebtDueDay !== null && Number.isInteger(parsedDebtDueDay) && parsedDebtDueDay >= 1 && parsedDebtDueDay <= 31 ? (
            <Text style={[ui.small, { color: palette.muted, paddingBottom: 10 }]}>
              {`First due date: ${obligationFirstDueDate(parsedDebtDueDay, currentHouseholdDate(householdTimeZone), currencyCode)}`}
            </Text>
          ) : null}
        </View>

        {isCreditCardDebt ? (
          <View style={{ gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showDebtMoreDetails }}
              onPress={() => setShowDebtMoreDetails(prev => !prev)}
              style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 }}
            >
              <Text style={{ color: palette.brand, fontSize: 14, fontWeight: '600' }}>More details</Text>
              <AppIcon name={showDebtMoreDetails ? 'chevronDown' : 'chevronRight'} size={15} color={palette.brand} />
            </Pressable>

            {showDebtMoreDetails ? (
              <View style={groupedCardStyle}>
                <View style={[rowStyle, rowBorderStyle]}>
                  <Text style={[ui.text, { color: palette.muted }]}>Credit limit</Text>
                  <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
                    <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                    <TextInput
                      accessibilityLabel="Credit limit"
                      style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
                      keyboardType="decimal-pad"
                      value={debtCreditLimit}
                      onChangeText={text => setDebtCreditLimit(prev => acceptMoneyEdit(prev, text, currencyCode))}
                      placeholder="Optional"
                      placeholderTextColor={palette.muted}
                    />
                  </View>
                </View>
                <View style={[rowStyle, rowBorderStyle]}>
                  <Text style={[ui.text, { color: palette.muted }]}>Annual fee</Text>
                  <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
                    <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                    <TextInput
                      accessibilityLabel="Annual credit-card fee"
                      style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
                      keyboardType="decimal-pad"
                      value={debtAnnualFeeAmount}
                      onChangeText={text => setDebtAnnualFeeAmount(prev => acceptMoneyEdit(prev, text, currencyCode))}
                      placeholder="Optional"
                      placeholderTextColor={palette.muted}
                    />
                  </View>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={debtAnnualFeeNextDate ? `Next renewal: ${formatShortDate(debtAnnualFeeNextDate)}` : 'Next renewal: Choose date'}
                  onPress={() => {
                    Keyboard.dismiss();
                    setShowDebtRenewalPicker(true);
                  }}
                  style={rowStyle}
                >
                  <Text style={[ui.text, { color: palette.muted }]}>Next renewal</Text>
                  <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
                    <Text style={[ui.text, { color: debtAnnualFeeNextDate ? palette.text : palette.brand, fontWeight: '600' }]}>
                      {debtAnnualFeeNextDate ? formatShortDate(debtAnnualFeeNextDate) : 'Choose date'}
                    </Text>
                    <AppIcon name="calendar" size={16} color={palette.brand} />
                  </View>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

        {canEdit && editingLoan ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Delete ${editingLoan.name}`}
            disabled={busy}
            onPress={() => {
              Keyboard.dismiss();
              setConfirmLoanDeletion(true);
            }}
            style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.5 : 1 }}
          >
            <Text style={{ color: '#F08B78', fontSize: 15, fontWeight: '600' }}>
              {deleting ? 'Deleting\u2026' : 'Delete account'}
            </Text>
          </Pressable>
        ) : null}

        <AdaptiveModal visible={showDebtCategoryPicker} transparent animationType="fade" onRequestClose={() => setShowDebtCategoryPicker(false)}>
          <TouchableWithoutFeedback onPress={() => setShowDebtCategoryPicker(false)}>
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end' }}>
              <TouchableWithoutFeedback>
                <View style={{ backgroundColor: palette.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderColor: palette.border, maxHeight: '72%', paddingBottom: bottomInsetPadding(insets.bottom, 16) }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: palette.border }}>
                    <Text style={{ fontSize: 17, fontWeight: '700', color: palette.text }}>Select Debt Category</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel="Close picker" onPress={() => setShowDebtCategoryPicker(false)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                      <AppIcon name="close" size={20} color={palette.muted} />
                    </Pressable>
                  </View>
                  <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ padding: 16, gap: 6 }} keyboardShouldPersistTaps="handled">
                    {DEBT_CATEGORY_DROPDOWN_OPTIONS.map(option => {
                      const selected = option.value === debtCategory;
                      return (
                        <Pressable
                          key={option.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          onPress={() => {
                            setDebtCategory(option.value);
                            if (option.value !== 'Credit card') {
                              setDebtCreditLimit('');
                              setDebtAnnualFeeAmount('');
                              setDebtAnnualFeeNextDate('');
                              setShowDebtMoreDetails(false);
                            }
                            setShowDebtCategoryPicker(false);
                          }}
                          style={{
                            minHeight: 52,
                            paddingHorizontal: 14,
                            paddingVertical: 10,
                            borderRadius: 12,
                            borderWidth: 1,
                            borderColor: selected ? palette.brand : 'transparent',
                            backgroundColor: selected ? palette.tint : 'transparent',
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                          }}
                        >
                          <View style={[ui.row, { gap: 10, flex: 1 }]}>
                            {option.icon ? <AppIcon name={option.icon} size={18} color={selected ? palette.brand : palette.muted} /> : null}
                            <View style={{ flex: 1 }}>
                              <Text style={{ color: selected ? palette.brand : palette.text, fontSize: 15, fontWeight: '600' }}>{option.label}</Text>
                              {option.subtitle ? <Text style={[ui.small, { color: palette.muted }]}>{option.subtitle}</Text> : null}
                            </View>
                          </View>
                          {selected ? <AppIcon name="check" size={18} color={palette.brand} /> : null}
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              </TouchableWithoutFeedback>
            </View>
          </TouchableWithoutFeedback>
        </AdaptiveModal>

        <DueDayPickerModal
          visible={showDebtDuePicker}
          value={parsedDebtDueDay}
          title="Select due date"
          subtitle="Monthly payment due date"
          allowClear
          onSelect={day => setDebtDueDay(day === null ? '' : String(day))}
          onClose={() => setShowDebtDuePicker(false)}
        />

        <CalendarDatePickerModal
          visible={showDebtRenewalPicker}
          value={debtAnnualFeeNextDate}
          timeZone={householdTimeZone}
          title="Annual fee next renewal"
          allowClear
          onSelect={date => setDebtAnnualFeeNextDate(date)}
          onClose={() => setShowDebtRenewalPicker(false)}
        />
        {canEdit && editingLoan ? (
          <ConfirmModal
            insideSheet
            visible={confirmLoanDeletion}
            title="Delete account and history?"
            message={`Once deleted, ${editingLoan.name} and its recorded transaction and reconciliation history can never be retrieved.${deletingLoanBill ? ` The linked recurring item “${deletingLoanBill.name}” and its recorded history will also be permanently deleted.` : ''}`}
            confirmLabel="Delete account & history"
            busy={busy}
            onConfirm={() => {
              if (busy || actionBusyRef.current) return;
              actionBusyRef.current = true;
              setDeleting(true);
              void onDelete(editingLoan.id).finally(() => {
                actionBusyRef.current = false;
                setDeleting(false);
                setConfirmLoanDeletion(false);
              });
            }}
            onCancel={() => setConfirmLoanDeletion(false)}
          />
        ) : null}
      </View>
    </SheetModal>
  );
});

const styles = StyleSheet.create({
  quietSection: { paddingHorizontal: 16, paddingVertical: 10, borderWidth: 0, borderRadius: 0, backgroundColor: 'transparent', elevation: 0, shadowOpacity: 0 },
  root: {
    flex: 1,
    backgroundColor: '#0C0E0D',
  },
  estimateCard: {
    backgroundColor: '#141816',
    borderColor: '#222A25',
  },
  estimateDate: {
    fontSize: 30,
    letterSpacing: -0.9,
  },
  flex1: {
    flex: 1,
  },
  homeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: '#121614',
    borderBottomWidth: 1,
    borderBottomColor: '#222A25',
  },
  logoBrand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandMark: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: '#1C2721',
    borderWidth: 1,
    borderColor: '#28372E',
    justifyContent: 'center',
    alignItems: 'center',
  },
  logoText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#F1F5F2',
    letterSpacing: -0.3,
  },
  logoTextAccent: {
    color: '#76DCB9',
  },
  homeHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: '#1C2420',
    borderWidth: 1,
    borderColor: '#28372E',
  },
  headerActionPillText: {
    color: '#76DCB9',
    fontSize: 12,
    fontWeight: '600',
  },
  homeContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 32,
    gap: 12,
  },
  inlineEditorCard: {
    backgroundColor: '#141816',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#222A25',
    padding: 14,
    marginTop: 8,
    marginBottom: 4,
  },
  fieldLabelSmall: {
    color: '#A6B2AA',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 8,
    marginBottom: 4,
  },
  textInputField: {
    fontSize: 14,
  },
  choiceGrid2: {
    flexDirection: 'row',
    gap: 8,
  },
  subtleActionBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#28372E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtleActionBtnText: {
    color: '#A6B2AA',
    fontSize: 14,
    fontWeight: '600',
  },
  saveInlineBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#76DCB9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveInlineBtnText: {
    color: '#0C0E0D',
    fontSize: 14,
    fontWeight: '700',
  },
  errorText: {
    color: '#F08B78',
    fontSize: 12,
    marginTop: 6,
  },
  disabledButton: {
    opacity: 0.5,
  },
});
