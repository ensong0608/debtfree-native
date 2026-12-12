import { TRACKING_MODE_OPTIONS } from './tracking-mode';
import { resolveAuthenticatedStage } from './onboarding-domain';
import { isEmailPasswordAuthEnabled, validateEmailInput } from './auth';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  DeviceEventEmitter,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { View, Text, TextInput, Pressable, ScrollView, NativeAppearanceProvider, appearanceColor, useNativeAppearance, type AppearancePalette } from './components/NativeAppearance';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import type { Session } from '@supabase/supabase-js';
import {
  AI_REFERRAL_SOURCE,
  CURRENCY_OPTIONS, resolveCurrencyOption, acceptMoneyEdit, acceptAprEdit, formatEditableMoney,
  COUNTRY_OPTIONS,
  DEBT_CATEGORIES,
  PAY_FREQUENCY_OPTIONS,
  REFERRAL_SOURCES,
  SIGNUP_GOALS,
  calculateTotalMonthlyIncome,
  comparePayoffStrategies,
  formatCurrency,
  homeDebtFreeEstimateDate,
  normalizeMonthlyIncome,
  sanitizePaydayDate,
  sanitizeSemiMonthlyDays,
  parseMoneyInput,
  validateDebtDraft,
  validateDebtsStep,
  validateExtraPaymentInput,
  validateIncomeStep,
  validateSignUpStep2,
  validateSignUpStep3,
  validateSignUpStep4,
  type AdditionalIncomeSource,
  type CountryCode,
  type DebtCategory,
  type DebtItem,
  type FlowStage,
  type HomeOwnershipStatus,
  type PayFrequency,
  type PayoffStrategy,
  type UserOnboardingData,
  type VehicleOwnershipStatus,
} from './onboarding-domain';
import {
  deleteUserDebt,
  loadUserOnboardingData,
  persistedHouseholdSettings,
  saveUserOnboardingData,
  saveUserOnboardingSettingsPatch,
  upsertUserDebt,
} from './onboarding-storage';
import { SHARED_SETTINGS_FIELDS } from './settings-contract';
import { assertCurrencyChangeAllowed } from './debt-storage-domain';
import { AppIcon, type AppIconName } from './components/AppIcon';
import { AmountText } from './components/AmountText';
import { HeroGradient } from './components/HeroGradient';
import { OnboardingAssetsStep } from './components/OnboardingAssetsStep';
import { SelectDropdown, type DropdownOption } from './components/SelectDropdown';
import { HomeScreen } from './screens/HomeScreen';
import {
  executeAddTransaction,
  executeUpdateTransaction,
  executeDeleteTransaction,
  executeReconcileDebt,
  executeRecordBillPayment,
  executeAddRecurringBill,
  executeDeleteRecurringBill,
  executeUpsertCashAccount,
  executeDeleteCashAccount,
  executeReconcileCashAccount,
  executeUpsertSavingsGoal,
  executeDeleteSavingsGoal,
} from './finance/finance-commands';
import type { CashAccount, SavingsGoal } from './finance/cash-accounts';
import { type LedgerTransaction, type ReconciliationAnchor } from './finance/ledger';
import { transactionHasBillId } from './finance/bill-identity';
import { createRecurringBillDeletionPreview, type RecurringBill } from './finance/recurring-bills';
import { annualFeeTransactionId, createAnnualFeeTransaction, nextAnnualFeeRenewalDate } from './finance/annual-fees';
import { validatedLoanBillLinks, withoutDeletedBillPairings, withoutIncompatibleDebtPairing, canEditDebtCategoryWithPairings, unifiedLoanRuntime } from './finance/loan-bill-pairing';
import { prepareUnifiedLoanSettings } from './finance/unified-loan';
import { moneyFromMajor, parseMoney, type Money } from './finance/money';
import { type DateOnly, currentHouseholdDate } from './finance/calendar';
import {
  chooseObligationDueDateEdit,
  confirmObligationPaidToday,
  obligationFirstDueDate,
  prepareObligationEditorSchedule,
  shouldAskPaidToday,
  saveObligationEditorSchedule,
} from './finance/obligation-editor';
import { obligationScheduleKey } from './finance/obligation-schedule';
import { getScheduledObligationRows } from './finance/payment-matching';
import { buildMilestoneNotificationPayloads, buildObligationNotificationPayloads, clearActiveNotificationScope, clearScopeManagedNotifications, configureScopeAwareNotificationHandler, createScopedMilestoneController, getActiveNotificationScope, loadPromoShieldRemindersEnabled, setActiveNotificationScope, syncManagedNotifications, type ForegroundMilestone, type NotificationScope } from './notifications';
import { buildPromoShieldReminderPayloads } from './finance/promo-shield';
import { useCapability } from './entitlements';
import { adoptLegacyPrimaryPayday, canAdoptLegacyPrimaryPayday, readHouseholdV5Extensions, saveHouseholdV5Extensions, savePrimaryIncomeWithPayday, type V5ExtensionsStatus } from './v5-extensions-storage';
import type { HouseholdV5ExtensionsSnapshot, MonthlyFollowThroughEntry, PromoShieldEntry } from './finance/v5-extensions';
import { ForegroundMilestoneBanner } from './components/ForegroundMilestoneBanner';
import { calculateMilestones } from './finance/progress';
import type { ObligationSchedule, ObligationScheduleKey } from './finance/obligation-schedule';
import {
  loadFinanceRecords,
} from './finance-storage';
import {
  PROTOTYPE_RECURRING_BILLS,
  PROTOTYPE_TRANSACTIONS,
  PROTOTYPE_RECONCILIATION_ANCHORS,
} from './finance/prototype-loader';
import { canEditHousehold, type HouseholdMembershipSummary } from './household-context';
import type { AppLockConfig } from './app-lock';

type Props = {
  session: Session | null;
  onboardingData: UserOnboardingData | null;
  householdSummaries?: HouseholdMembershipSummary[];
  onSwitchHousehold?: (householdId: string) => Promise<void>;
  onRefreshHouseholdContexts?: () => Promise<HouseholdMembershipSummary[]>;
  onAcceptHouseholdInvite?: (tokenOrUrl: string) => Promise<void>;
  stage: FlowStage;
  onChangeStage: (next: FlowStage) => void;
  onUpdateOnboardingData: (next: UserOnboardingData) => void;
  onGoogleSignIn: () => Promise<Session | null>;
  onAppleSignIn: () => Promise<Session | null>;
  onEmailSignIn: (email: string, password: string) => Promise<boolean>;
  onEmailSignUp: (email: string, password: string) => Promise<boolean>;
  onResetPassword?: (email: string) => Promise<boolean>;
  onResendConfirmation?: (email: string) => Promise<boolean>;
  onSignOut: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  accountDeletionEnabled: boolean;
  onTestUserSignIn?: () => void;
  appleAvailable: boolean;
  configured: boolean;
  configProblem: string | null;
  authBusy: boolean;
  authError: string;
  authNotice: string;
  onClearAuthError: () => void;
  householdMemberCount?: number;
  onAppLockConfigChange?: (config: AppLockConfig) => void;
  pendingAddExpenseNonce?: number;
  onConsumePendingAddExpense?: () => void;
};

function AppleMark() {
  const styles = createStyles(useNativeAppearance().palette);
  return (
    <View style={styles.appleMarkBox}>
      <View style={styles.appleMarkLeaf} />
      <View style={styles.appleMarkBody}>
        <View style={styles.appleMarkLobeLeft} />
        <View style={styles.appleMarkLobeRight} />
        <View style={styles.appleMarkBite} />
      </View>
    </View>
  );
}

function ProgressHeader({
  label,
  step,
  total,
  hideProgress = false,
  onBack,
}: {
  label: string;
  step: number;
  total: number;
  hideProgress?: boolean;
  onBack?: () => void;
}) {
  const { palette } = useNativeAppearance();
  const styles = createStyles(palette);
  return (
    <View style={styles.topBar}>
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={12}
          style={styles.backButton}
          onPress={onBack}
        >
          <AppIcon name="back" size={22} color={palette.text} />
        </Pressable>
      ) : null}
      {!hideProgress ? (
        <>
          <Text style={styles.stepText} accessibilityRole="header">
            {`${label} ${step} of ${total}`}
          </Text>
          <View style={styles.progressRow} accessible accessibilityLabel={`${label} ${step} of ${total}`}>
            {Array.from({ length: total }, (_, idx) => (
              <View
                key={idx}
                style={[styles.progressSegment, idx < step && styles.progressSegmentDone]}
              />
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}

function ChoiceButton({
  label,
  selected,
  onPress,
  compact = false,
  flex = false,
  pill = false,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  compact?: boolean;
  flex?: boolean;
  pill?: boolean;
}) {
  const { palette } = useNativeAppearance();
  const styles = createStyles(palette);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      style={[
        styles.choice,
        compact && styles.choiceCompact,
        flex && styles.choiceFlex,
        pill && styles.choicePill,
        pill && selected && styles.choicePillSelected,
        selected && styles.choiceSelected,
      ]}
      onPress={onPress}
    >
      {selected ? (
        <View style={[styles.choiceCheck, compact && styles.choiceCheckCompact]}>
          <AppIcon name="check" size={compact ? 12 : 14} color={palette.brand} />
        </View>
      ) : null}
      <Text
        style={[
          styles.choiceText,
          compact && styles.choiceTextCompact,
          selected && styles.choiceTextSelected,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const DEBT_CATEGORY_META: Readonly<Record<DebtCategory, { icon: AppIconName; color: string; subtitle: string }>> = {
  'Credit card': { icon: 'creditCard', color: '#60A5FA', subtitle: 'Revolving card balance' },
  Mortgage: { icon: 'homeLoan', color: '#2DD4BF', subtitle: 'Home loan balance' },
  'Auto loan': { icon: 'auto', color: '#F5C563', subtitle: 'Vehicle loan' },
  'Personal loan': { icon: 'user', color: '#A78BFA', subtitle: 'Installment loan' },
  'Student loan': { icon: 'layers', color: '#76DCB9', subtitle: 'Education loan' },
  'Medical debt': { icon: 'shield', color: '#F08B78', subtitle: 'Healthcare balance' },
  'Home equity loan': { icon: 'homeLoan', color: '#38BDF8', subtitle: 'Fixed-term home equity loan' },
  'Small business loan': { icon: 'box', color: '#FBBF24', subtitle: 'Business installment loan' },
  'Credit builder loan': { icon: 'layers', color: '#34D399', subtitle: 'Credit-building installment loan' },
  'Other loan': { icon: 'box', color: '#94A3B8', subtitle: 'Other loan balance' },
};

const DEBT_CATEGORY_DROPDOWN_OPTIONS: readonly DropdownOption<DebtCategory>[] = [...DEBT_CATEGORIES, 'Mortgage' as DebtCategory].map(cat => ({
  value: cat,
  label: cat,
  icon: DEBT_CATEGORY_META[cat].icon,
  iconColor: DEBT_CATEGORY_META[cat].color,
  subtitle: DEBT_CATEGORY_META[cat].subtitle,
}));

export function DebtFreeFlow(props: Props) {
  return <NativeAppearanceProvider userId={props.session?.user.id}><DebtFreeFlowContent {...props} /></NativeAppearanceProvider>;
}

function DebtFreeFlowContent({
  session,
  onboardingData,
  householdSummaries = [],
  onSwitchHousehold,
  onRefreshHouseholdContexts,
  onAcceptHouseholdInvite,
  stage,
  onChangeStage,
  onUpdateOnboardingData,
  onGoogleSignIn,
  onAppleSignIn,
  onEmailSignIn,
  onEmailSignUp,
  onResetPassword,
  onResendConfirmation,
  onSignOut,
  onDeleteAccount,
  accountDeletionEnabled,
  onTestUserSignIn,
  appleAvailable,
  configured,
  configProblem,
  authBusy,
  authError,
  authNotice,
  onClearAuthError,
  householdMemberCount,
  onAppLockConfigChange,
  pendingAddExpenseNonce,
  onConsumePendingAddExpense,
}: Props) {
  const { palette, isLight, isInspire, accentColor, trackingMode, setTrackingMode } = useNativeAppearance();
  const styles = createStyles(palette);
  const categoryBadgeColors = useCallback((hex: string) => {
    const fg = appearanceColor(hex, isLight, accentColor, isInspire);
    return { fg, bg: `${fg}1F`, border: `${fg}45` };
  }, [isLight, accentColor, isInspire]);
  const [signInMode, setSignInMode] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState('');
  useEffect(() => { setPassword(''); setPendingConfirmationEmail(''); }, [session?.user.id]);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', event => setKeyboardHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const savingRef = useRef(false);
  const stepScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const debtFormYRef = useRef<number | null>(null);
  useEffect(() => {
    stepScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [stage]);
  const totalOnboardingSteps = trackingMode === 'all' ? 8 : 7;
  const [assetsFormOpen, setAssetsFormOpen] = useState(false);

  // Step 4 Country picker toggle
  const [showCountryPicker, setShowCountryPicker] = useState(false);
  const [showCurrencyPicker, setShowCurrencyPicker] = useState(false);
  const [currencySearch, setCurrencySearch] = useState('');

  // Onboarding Income local text state
  const [incomeInput, setIncomeInput] = useState(() =>
    onboardingData && onboardingData.primaryIncomeAmount > 0
      ? formatEditableMoney(onboardingData.primaryIncomeAmount, resolveCurrencyOption(onboardingData).code)
      : '',
  );
  const [showAddIncomeForm, setShowAddIncomeForm] = useState(false);
  const [extraIncomeName, setExtraIncomeName] = useState('');
  const [extraIncomeAmount, setExtraIncomeAmount] = useState('');
  const [extraIncomeFreq, setExtraIncomeFreq] = useState<PayFrequency>('monthly');

  // Onboarding Step 3 / Home (Add/Edit Debt) form state
  const [editingDebtId, setEditingDebtId] = useState<string | null>(null);
  // Keep a new debt's identity stable across failed/uncertain saves and retries.
  const draftDebtIdRef = useRef<string | null>(null);
  const draftDebtPaidTodayRef = useRef<Record<string, boolean>>({});
  const [showDebtForm, setShowDebtForm] = useState(false);
  const debtFormKeyRef = useRef(0);
  const [debtFormSeed, setDebtFormSeed] = useState<{ key: number; draft: OnboardingDebtDraft }>({
    key: 0,
    draft: {
      category: 'Credit card',
      name: '',
      balance: '',
      originalBalance: '',
      apr: '',
      minimum: '',
      dueDay: '',
      creditLimit: '',
    },
  });
  useEffect(() => {
    if (stage !== 'onboard_3' || !showDebtForm) return;
    const timer = setTimeout(() => {
      if (debtFormYRef.current !== null) {
        stepScrollRef.current?.scrollTo({ y: Math.max(0, debtFormYRef.current - 12), animated: true });
      } else {
        stepScrollRef.current?.scrollToEnd({ animated: true });
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [stage, showDebtForm, debtFormSeed.key]);

  // Onboarding Step 4 (Payoff strategy) extra monthly payment input
  const [extraPaymentInput, setExtraPaymentInput] = useState(() =>
    onboardingData ? formatEditableMoney(onboardingData.extraMonthlyPayment, resolveCurrencyOption(onboardingData).code) : '150',
  );

  const countryInfo = useMemo(() => {
    const code = onboardingData?.countryCode ?? 'US';
    return COUNTRY_OPTIONS.find(c => c.code === code) ?? COUNTRY_OPTIONS[0];
  }, [onboardingData?.countryCode]);

  const currency = resolveCurrencyOption(onboardingData);
  const currencySymbol = currency.symbol;
  const currencyCode = currency.code;

  // Transactions, Recurring Bills, and Reconciliation State (T-024, T-025, T-026)
  const isPrototypeHousehold = onboardingData?.householdId === 'hh-papi-mama' || onboardingData?.userId === 'test-user-preview';

  const [transactions, setTransactions] = useState<LedgerTransaction[]>(() =>
    isPrototypeHousehold ? PROTOTYPE_TRANSACTIONS : [],
  );

  const [recurringBills, setRecurringBills] = useState<RecurringBill[]>(() => {
    return isPrototypeHousehold ? PROTOTYPE_RECURRING_BILLS : [];
  });

  const [reconciliationAnchors, setReconciliationAnchors] = useState<ReconciliationAnchor[]>(() => {
    if (isPrototypeHousehold) {
      return PROTOTYPE_RECONCILIATION_ANCHORS;
    }
    return [];
  });
  const [cashAccounts, setCashAccounts] = useState<CashAccount[]>([]);
  const [savingsGoals, setSavingsGoals] = useState<SavingsGoal[]>([]);
  const [verifiedFinanceScope, setVerifiedFinanceScope] = useState('');
  const latestOnboardingDataRef = useRef(onboardingData);
  latestOnboardingDataRef.current = onboardingData;
  const latestTransactionsRef = useRef(transactions);
  latestTransactionsRef.current = transactions;
  const latestCashAccountsRef = useRef(cashAccounts);
  latestCashAccountsRef.current = cashAccounts;
  const latestSavingsGoalsRef = useRef(savingsGoals);
  latestSavingsGoalsRef.current = savingsGoals;
  const transactionCommitQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [reloadFeedback, setReloadFeedback] = useState<{
    kind: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const financeRecordsVerified = verifiedFinanceScope === `${session?.user?.id ?? 'offline'}:${onboardingData?.userId ?? 'none'}:${onboardingData?.householdId ?? 'none'}:${currencyCode}`;

  const [notificationRefresh, setNotificationRefresh] = useState(0);
  const [foregroundMilestone, setForegroundMilestone] = useState<{ scope: NotificationScope; milestone: ForegroundMilestone } | null>(null);
  const [v5Snapshot, setV5Snapshot] = useState<HouseholdV5ExtensionsSnapshot | null>(null);
  const [v5Status, setV5Status] = useState<V5ExtensionsStatus | 'loading'>('loading');
  const v5SnapshotRef = useRef(v5Snapshot);
  v5SnapshotRef.current = v5Snapshot;
  const v5MutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const paydayAdoptionAttemptsRef = useRef(new Set<string>());
  const [promoPreference, setPromoPreference] = useState<{ scope: string; refresh: number; enabled: boolean } | null>(null);
  const promoShieldCapability = useCapability('promo_shield');
  const householdContext = onboardingData?.householdContext;
  const scopeKey = stage === 'home' && financeRecordsVerified && session && householdContext && session.user.id === onboardingData?.userId
    && householdContext.userId === session.user.id && householdContext.householdId === onboardingData?.householdId
    ? `${session.user.id}:${householdContext.householdId}:${householdContext.membershipVersion}` : '';
  const notificationUserId = session?.user.id;
  const notificationHouseholdId = householdContext?.householdId;
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const v5RequestRef = useRef(0);
  const milestoneSyncRef = useRef<Promise<void>>(Promise.resolve());
  const milestoneCommitRef = useRef<(() => Promise<boolean>) | null>(null);
  const milestoneShownRef = useRef(false);

  useEffect(() => {
    void configureScopeAwareNotificationHandler();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setNotificationRefresh(value => value + 1);
    });
    const preferenceSubscription = DeviceEventEmitter.addListener('bitless.promoReminderChanged', () => setNotificationRefresh(value => value + 1));
    return () => { subscription.remove(); preferenceSubscription.remove(); };
  }, []);

  useLayoutEffect(() => {
    clearActiveNotificationScope();
    void clearScopeManagedNotifications();
    setForegroundMilestone(null);
    milestoneCommitRef.current = null;
    milestoneShownRef.current = false;
    v5SnapshotRef.current = null;
    setV5Snapshot(null);
    setV5Status('loading');
    setPromoPreference(null);
    if (!scopeKey || !notificationUserId || !notificationHouseholdId) return;
    setActiveNotificationScope({ userId: notificationUserId, householdId: notificationHouseholdId });
    const requestRef = v5RequestRef;
    return () => {
      ++requestRef.current;
      clearActiveNotificationScope();
      void clearScopeManagedNotifications();
    };
  }, [scopeKey, notificationUserId, notificationHouseholdId]);

  const refreshV5Extensions = useCallback(async () => {
    if (!scopeKey || !householdContext) return;
    const requestedScope = scopeKey;
    const request = ++v5RequestRef.current;
    v5SnapshotRef.current = null;
    setV5Snapshot(null);
    setV5Status('loading');
    const result = await readHouseholdV5Extensions(householdContext);
    if (scopeKeyRef.current !== requestedScope || request !== v5RequestRef.current) return;
    v5SnapshotRef.current = result.v5Status === 'available' ? result.snapshot : null;
    setV5Snapshot(v5SnapshotRef.current);
    setV5Status(result.v5Status);
    if (result.v5Status === 'available') {
      const current = latestOnboardingDataRef.current;
      const remoteData = result.snapshot.data;
      const hasRemotePayday = Object.hasOwn(remoteData, 'primaryPaydayDate') || Object.hasOwn(remoteData, 'primarySemiMonthlyDays');
      if (current && current.householdId === result.snapshot.householdId && (BigInt(result.snapshot.resetEpoch) > 0n || hasRemotePayday)) {
        const nextPaydayDate = remoteData.primaryPaydayDate ?? null;
        const nextSemiMonthlyDays = remoteData.primarySemiMonthlyDays ?? null;
        const curDays = current.primarySemiMonthlyDays ?? null;
        const sameDays = (curDays === null && nextSemiMonthlyDays === null)
          || (Array.isArray(curDays) && Array.isArray(nextSemiMonthlyDays) && curDays[0] === nextSemiMonthlyDays[0] && curDays[1] === nextSemiMonthlyDays[1]);
        if ((current.primaryPaydayDate ?? null) !== nextPaydayDate || !sameDays) {
          const synced = {
            ...current,
            primaryPaydayDate: nextPaydayDate ? sanitizePaydayDate(nextPaydayDate) : undefined,
            primarySemiMonthlyDays: nextSemiMonthlyDays ?? undefined,
          };
          latestOnboardingDataRef.current = synced;
          onUpdateOnboardingData(synced);
        }
      }
    }
  }, [scopeKey, householdContext, onUpdateOnboardingData]);
  useEffect(() => { void refreshV5Extensions(); }, [refreshV5Extensions]);

  const queueV5Mutation = useCallback(<T,>(run: () => Promise<T>): Promise<T> => {
    const next = v5MutationQueueRef.current.catch(() => {}).then(run);
    v5MutationQueueRef.current = next.then(() => {}, () => {});
    return next;
  }, []);

  const handleSavePromoShieldEntry = useCallback((debtId: string, entry: PromoShieldEntry | null) => queueV5Mutation(async () => {
    const context = latestOnboardingDataRef.current?.householdContext;
    const requestedScope = scopeKey;
    if (!requestedScope || scopeKeyRef.current !== requestedScope || v5Status !== 'available' || !context) throw new Error('Household data is unavailable.');
    // Refresh first so any settings/debt trigger bump (e.g. edited promo terms or turned-off promo) is observed before CAS.
    const latest = await readHouseholdV5Extensions(context);
    if (scopeKeyRef.current !== requestedScope) throw new Error('Household changed.');
    if (latest.v5Status !== 'available') { setV5Status(latest.v5Status); throw new Error('Household data is unavailable.'); }
    v5SnapshotRef.current = latest.snapshot;
    setV5Snapshot(latest.snapshot);
    if (entry === null && !latest.snapshot.data.promoShieldTermsByDebtId?.[debtId]) return;
    const result = await saveHouseholdV5Extensions(context, latest.snapshot.revision, { promoShieldTermsByDebtId: { [debtId]: entry } });
    if (scopeKeyRef.current !== requestedScope) throw new Error('Household changed.');
    if (result.status !== 'saved') { setV5Status(result.v5Status); throw new Error('Unable to save. Retry.'); }
    v5SnapshotRef.current = result.snapshot;
    setV5Snapshot(result.snapshot);
  }), [queueV5Mutation, scopeKey, v5Status]);

  const handleSaveMonthlyFollowThrough = useCallback((month: string, entry: { goalKind: 'debt_extra'; targetMinorUnits: number } | { goalKind: 'savings_goal'; targetMinorUnits: number; savingsGoalId: string | null } | null) => queueV5Mutation(async () => {
    const context = latestOnboardingDataRef.current?.householdContext;
    const snap = v5SnapshotRef.current;
    const requestedScope = scopeKey;
    if (!requestedScope || scopeKeyRef.current !== requestedScope || v5Status !== 'available' || !context || !snap || snap.householdId !== context.householdId || String(snap.membershipVersion) !== String(context.membershipVersion)) throw new Error('Household data is unavailable.');
    const goalId = entry?.goalKind === 'savings_goal' ? entry.savingsGoalId : null;
    const payload: MonthlyFollowThroughEntry | null = entry ? { ...entry, savingsGoalId: goalId, savingsGoalNameSnapshot: latestSavingsGoalsRef.current.find(goal => goal.id === goalId)?.name ?? null, agreedAt: new Date().toISOString(), agreedByUserId: context.userId } : null;
    const result = await saveHouseholdV5Extensions(context, snap.revision, { monthlyFollowThroughByMonth: { [month]: payload } });
    if (scopeKeyRef.current !== requestedScope) throw new Error('Household changed.');
    if (result.status !== 'saved') { setV5Status(result.v5Status); throw new Error('Unable to save. Retry.'); }
    v5SnapshotRef.current = result.snapshot;
    setV5Snapshot(result.snapshot);
  }), [queueV5Mutation, scopeKey, v5Status]);

  const handleSavePrimaryIncomeWithPayday = useCallback((patch: Partial<UserOnboardingData>, options?: { incomeExplicitZero?: boolean }) => queueV5Mutation(async () => {
    const current = latestOnboardingDataRef.current;
    if (!current) throw new Error('Settings are unavailable.');
    const context = current.householdContext;
    const snap = v5SnapshotRef.current;
    const requestedScope = scopeKey;
    if (v5Status === 'available') {
      if (!requestedScope || scopeKeyRef.current !== requestedScope || !context || !snap || snap.householdId !== context.householdId || String(snap.membershipVersion) !== String(context.membershipVersion)) throw new Error('Household data is unavailable.');
      const result = await savePrimaryIncomeWithPayday(context, {
        expectedSettingsRevision: String(current.settingsRevision ?? 0), expectedV5Revision: snap.revision,
        settings: persistedHouseholdSettings({ ...current, ...patch }),
        schedule: { primaryPaydayDate: patch.primaryPaydayDate ?? null, primarySemiMonthlyDays: patch.primarySemiMonthlyDays ?? null },
        incomeExplicitZero: options?.incomeExplicitZero,
        incomeExplicitZeroOwnerKey: `${session?.user.id ?? current.userId ?? 'local'}:${current.householdId ?? 'default'}`,
      });
      if (scopeKeyRef.current !== requestedScope) throw new Error('Household changed.');
      if (result.status === 'saved') {
        v5SnapshotRef.current = result.snapshot;
        setV5Snapshot(result.snapshot);
        const revision = result.settingsResult && typeof result.settingsResult === 'object' && 'revision' in result.settingsResult ? Number(result.settingsResult.revision) : NaN;
        const updated = { ...current, ...patch, settingsRevision: Number.isSafeInteger(revision) && revision >= 0 ? revision : (current.settingsRevision ?? 0) + 1 };
        latestOnboardingDataRef.current = updated;
        onUpdateOnboardingData(updated);
        return;
      }
      setV5Status(result.v5Status);
      if (result.v5Status !== 'unavailable') throw new Error('Unable to save income. Retry.');
    }
    const updated = await saveUserOnboardingSettingsPatch(current, patch, session, { persistLocalPrimaryPayday: true });
    if (scopeKeyRef.current !== requestedScope) throw new Error('Household changed.');
    latestOnboardingDataRef.current = updated;
    onUpdateOnboardingData(updated);
  }), [onUpdateOnboardingData, queueV5Mutation, scopeKey, session, v5Status]);

  const odHouseholdContext = onboardingData?.householdContext;
  const odPrimarySemiMonthlyDays = onboardingData?.primarySemiMonthlyDays;
  const odPrimaryPaydayDate = onboardingData?.primaryPaydayDate;
  const odPrimaryPayFrequency = onboardingData?.primaryPayFrequency;
  const odDebts = onboardingData?.debts;
  const odLoanBillPairingByDebtId = onboardingData?.loanBillPairingByDebtId;
  const odArchivedPaidOffDebtIds = onboardingData?.archivedPaidOffDebtIds;
  const odHouseholdTimeZone = onboardingData?.householdTimeZone;
  const odObligationSchedules = onboardingData?.obligationSchedules;
  const odHouseholdId = onboardingData?.householdId;
  const odPromoTermsByDebtId = onboardingData?.promoTermsByDebtId;
  const odNotifications = onboardingData?.notifications;
  const odMilestonesNotificationsEnabled = onboardingData?.notifications?.milestonesAndProgress;

  useEffect(() => {
    const context = odHouseholdContext;
    if (!scopeKey || v5Status !== 'available' || !v5Snapshot || !context || !canEditHousehold(context) || !canAdoptLegacyPrimaryPayday(v5Snapshot)) return;
    const days = sanitizeSemiMonthlyDays(odPrimarySemiMonthlyDays);
    const date = sanitizePaydayDate(odPrimaryPaydayDate);
    const frequency = odPrimaryPayFrequency;
    const schedule = frequency === 'twice_monthly' && days ? { primaryPaydayDate: null, primarySemiMonthlyDays: days }
      : (frequency === 'weekly' || frequency === 'biweekly' || frequency === 'monthly') && date ? { primaryPaydayDate: date, primarySemiMonthlyDays: null } : null;
    if (!schedule) return;
    const key = `${context.userId}:${context.householdId}`;
    if (paydayAdoptionAttemptsRef.current.has(key)) return;
    paydayAdoptionAttemptsRef.current.add(key);
    void queueV5Mutation(async () => {
      if (scopeKeyRef.current !== scopeKey || !v5SnapshotRef.current || !canAdoptLegacyPrimaryPayday(v5SnapshotRef.current)) return;
      const result = await adoptLegacyPrimaryPayday(context, schedule);
      if (scopeKeyRef.current !== scopeKey) return;
      if (result.status === 'saved' || result.status === 'already_initialized') {
        v5SnapshotRef.current = result.snapshot;
        setV5Snapshot(result.snapshot);
      }
    }).catch(() => {});
  }, [odHouseholdContext, odPrimarySemiMonthlyDays, odPrimaryPaydayDate, odPrimaryPayFrequency, queueV5Mutation, scopeKey, v5Snapshot, v5Status]);

  useEffect(() => {
    if (!scopeKey || !notificationUserId) return;
    let cancelled = false;
    void loadPromoShieldRemindersEnabled(notificationUserId).then(enabled => {
      if (!cancelled) setPromoPreference({ scope: scopeKey, refresh: notificationRefresh, enabled });
    }).catch(() => { if (!cancelled) setPromoPreference(null); });
    return () => { cancelled = true; };
  }, [scopeKey, notificationUserId, notificationRefresh]);

  useEffect(() => {
    const scope = getActiveNotificationScope();
    if (!scopeKey || !scope || !odDebts || !odNotifications) return;
    const runtime = unifiedLoanRuntime({ debts: odDebts, bills: recurringBills, pairings: odLoanBillPairingByDebtId, archived: odArchivedPaidOffDebtIds, currency: currencyCode });
    const archived = new Set(odArchivedPaidOffDebtIds ?? []);
    const rows = getScheduledObligationRows({
      debts: odDebts.filter(debt => !runtime.excludedDebtIds.includes(debt.id) && !archived.has(debt.id)),
      recurringBills, transactions, asOfDate: currentHouseholdDate(odHouseholdTimeZone), currencyCode,
      schedules: odObligationSchedules, loanBillPairs: runtime.legacyPairs,
      excludedBillIds: runtime.excludedBillIds, historicalBillIdsByDebtId: runtime.aliases,
    });
    const promos = v5Status === 'available' && v5Snapshot && odHouseholdId && v5Snapshot.householdId === odHouseholdId && promoPreference?.scope === scopeKey && promoPreference.refresh === notificationRefresh && promoPreference.enabled && promoShieldCapability
      ? odDebts.filter(debt => debt.category === 'Credit card' && !archived.has(debt.id) && odPromoTermsByDebtId?.[debt.id]).flatMap(debt => {
        try {
          return buildPromoShieldReminderPayloads({ debtId: debt.id, category: debt.category, active: true,
            debtBalanceMinorUnits: moneyFromMajor(debt.balance, currencyCode).minorUnits, debtBalanceVerified: true,
            dueDay: debt.dueDay, promo: odPromoTermsByDebtId?.[debt.id] ?? null,
            shieldEntry: v5Snapshot.data.promoShieldTermsByDebtId?.[debt.id] ?? null,
            schedule: odObligationSchedules?.[obligationScheduleKey('debt', debt.id)],
            householdTimeZone: odHouseholdTimeZone ?? 'UTC', currency: currencyCode });
        } catch { return []; }
      }) : [];
    void syncManagedNotifications({ scope, obligations: buildObligationNotificationPayloads(rows, odNotifications, new Date()), promos }).catch(() => {});
  }, [
    scopeKey,
    odDebts,
    odLoanBillPairingByDebtId,
    odArchivedPaidOffDebtIds,
    odHouseholdTimeZone,
    odObligationSchedules,
    odHouseholdId,
    odPromoTermsByDebtId,
    odNotifications,
    recurringBills,
    transactions,
    currencyCode,
    notificationRefresh,
    v5Status,
    v5Snapshot,
    promoPreference,
    promoShieldCapability,
  ]);

  useEffect(() => {
    const scope = getActiveNotificationScope();
    if (!scopeKey || !scope || !odDebts || odMilestonesNotificationsEnabled === undefined || AppState.currentState !== 'active' || foregroundMilestone || milestoneShownRef.current) return;
    let cancelled = false;
    const debtsSnapshot = odDebts;
    const archivedSnapshot = odArchivedPaidOffDebtIds;
    const milestonesEnabled = odMilestonesNotificationsEnabled;
    milestoneSyncRef.current = milestoneSyncRef.current.catch(() => {}).then(async () => {
      const encode = (value: string) => Array.from(value, char => char.codePointAt(0)!.toString(16)).join('-');
      const storageKey = `debtfree-notified-milestones.${encode(scope.userId)}.${encode(scope.householdId)}`;
      const stored = await SecureStore.getItemAsync(storageKey);
      const parsed: unknown = stored ? JSON.parse(stored) : [];
      const ids = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
      if (cancelled || scopeKeyRef.current !== scopeKey) return;
      const milestones = calculateMilestones({ debts: debtsSnapshot, transactions, currencyCode, archivedPaidOffDebtIds: archivedSnapshot });
      const milestone = buildMilestoneNotificationPayloads(milestones, ids, milestonesEnabled)[0];
      if (!milestone) return;
      const controller = createScopedMilestoneController({ activeScope: getActiveNotificationScope,
        present: item => milestoneShownRef.current && item.id === milestone.id && AppState.currentState === 'active',
        acknowledge: async (_scope, id) => { await SecureStore.setItemAsync(storageKey, JSON.stringify([...new Set([...ids, id])])); },
      });
      milestoneCommitRef.current = controller.hold(scope, milestone);
      setForegroundMilestone({ scope, milestone });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [scopeKey, odDebts, odArchivedPaidOffDebtIds, odMilestonesNotificationsEnabled, transactions, currencyCode, notificationRefresh, foregroundMilestone]);

  useEffect(() => {
    if (!foregroundMilestone || !scopeKey || AppState.currentState !== 'active') return;
    milestoneShownRef.current = true;
    void milestoneCommitRef.current?.().catch(() => {});
  }, [foregroundMilestone, scopeKey, notificationRefresh]);

  const financeScopeResetKey = `${session?.user?.id ?? 'offline'}:${onboardingData?.userId ?? 'none'}:${onboardingData?.householdId ?? 'none'}:${currencyCode}:${isPrototypeHousehold}`;
  const [prevFinanceScopeResetKey, setPrevFinanceScopeResetKey] = useState(financeScopeResetKey);
  if (prevFinanceScopeResetKey !== financeScopeResetKey) {
    setPrevFinanceScopeResetKey(financeScopeResetKey);
    if (!isPrototypeHousehold) {
      setVerifiedFinanceScope('');
      setReloadFeedback(null);
      setTransactions([]);
      setRecurringBills([]);
      setReconciliationAnchors([]);
      setCashAccounts([]);
      setSavingsGoals([]);
    }
  }

  // Load finance records from remote/cache on session/user ready
  const onboardingHouseholdContext = onboardingData?.householdContext;
  useEffect(() => {
    if (!onboardingData?.userId) return;
    let isCancelled = false;
    loadFinanceRecords({
      session,
      userId: onboardingData.userId,
      currency: currencyCode,
      householdContext: onboardingHouseholdContext,
    }).then(records => {
      if (isCancelled) return;
      if (records.syncStatus === 'synced' || records.syncStatus === 'cached_offline') {
        const completeSnapshot = records.snapshotStatus === 'authoritative';
        setVerifiedFinanceScope(completeSnapshot ? `${session?.user?.id ?? 'offline'}:${onboardingData.userId}:${onboardingData.householdId}:${currencyCode}` : '');
        if (records.snapshotStatus === 'authoritative') {
          setReloadFeedback(null);
        } else if (records.snapshotStatus === 'authoritative_with_pending_writes') {
          setReloadFeedback({ kind: 'warning', message: 'Server records loaded. Some local financial changes are still awaiting confirmation.' });
        } else {
          setReloadFeedback({
            kind: records.error ? 'error' : 'warning',
            message: records.error
              ? 'Unable to verify with the server. Showing saved data from this device.'
              : 'Showing saved offline data. This financial snapshot is not verified against the server.',
          });
        }
        if (isPrototypeHousehold) {
          if (records.transactions.length > 0) setTransactions(records.transactions);
          if (records.recurringBills.length > 0) setRecurringBills(records.recurringBills);
          if (records.reconciliationAnchors.length > 0) setReconciliationAnchors(records.reconciliationAnchors);
          if (records.cashAccounts) setCashAccounts(records.cashAccounts);
          if (records.savingsGoals) setSavingsGoals(records.savingsGoals);
        } else {
          setTransactions(records.transactions);
          setRecurringBills(records.recurringBills);
          setReconciliationAnchors(records.reconciliationAnchors);
          setCashAccounts(records.cashAccounts ?? []);
          setSavingsGoals(records.savingsGoals ?? []);
        }
      }
    }).catch(() => {
      if (!isCancelled) setReloadFeedback({ kind: 'error', message: 'Unable to load financial records. Existing data remains on this device.' });
    });
    return () => { isCancelled = true; };
  }, [session, onboardingData?.userId, onboardingData?.householdId, onboardingHouseholdContext, currencyCode, isPrototypeHousehold]);

  const [reloading, setReloading] = useState(false);
  const accountRefreshScopeKey = `${session?.user.id ?? 'offline'}:${onboardingData?.userId ?? 'none'}:${onboardingData?.householdId ?? 'none'}:${currencyCode}`;
  const accountRefreshScope = useMemo(() => ({ key: accountRefreshScopeKey }), [accountRefreshScopeKey]);
  const activeAccountRefresh = useRef<{ scope: { key: string } } | null>(null);
  const refreshMounted = useRef(true);
  useEffect(() => {
    refreshMounted.current = true;
    return () => { refreshMounted.current = false; activeAccountRefresh.current = null; };
  }, []);
  useEffect(() => {
    if (activeAccountRefresh.current?.scope !== accountRefreshScope) {
      activeAccountRefresh.current = null;
      setReloading(false);
    }
  }, [accountRefreshScope]);
  const handleReloadAppData = async () => {
    if (!onboardingData || (session && session.user.id !== onboardingData.userId)) return;
    const scope = accountRefreshScope;
    if (activeAccountRefresh.current?.scope === scope) return;
    const request = { scope };
    activeAccountRefresh.current = request;
    const isCurrent = () => refreshMounted.current && accountRefreshScope === scope && activeAccountRefresh.current === request;
    const REFRESH_TIMEOUT_MS = 15_000;
    const deadline = Date.now() + REFRESH_TIMEOUT_MS;
    class RefreshTimeoutError extends Error {}
    const withRefreshTimeout = <T,>(promise: Promise<T>): Promise<T> => {
      const remainingMs = Math.max(1000, deadline - Date.now());
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          reject(new RefreshTimeoutError('Refresh timed out. Please check your connection and try again.'));
        }, remainingMs);
      });
      return Promise.race([promise, timeoutPromise]).finally(() => {
        if (timeoutId !== null) clearTimeout(timeoutId);
      });
    };
    setReloading(true);
    setVerifiedFinanceScope('');
    setLocalError('');
    setReloadFeedback(null);
    try {
      let refreshedData = onboardingData;
      let settingsError: Error | null = null;
      if (session) {
        try {
          refreshedData = await withRefreshTimeout(
            loadUserOnboardingData(session, { householdId: onboardingData.householdId }),
          );
          if (!isCurrent()) return;
          if (refreshedData.userId !== onboardingData.userId || refreshedData.householdId !== onboardingData.householdId) {
            throw new Error('The signed-in account changed. Sign in again to reload.');
          }
          onUpdateOnboardingData(refreshedData);
        } catch (error) {
          if (!isCurrent()) return;
          if (error instanceof RefreshTimeoutError) throw error;
          if (error instanceof Error && error.message.includes('signed-in account changed')) throw error;
          settingsError = error instanceof Error ? error : new Error(String(error));
        }
      }
      if (!isCurrent()) return;
      const records = await withRefreshTimeout(
        loadFinanceRecords({ session, userId: refreshedData.userId, currency: resolveCurrencyOption(refreshedData).code, householdContext: refreshedData.householdContext }),
      );
      if (!isCurrent()) return;
      const hasServerSnapshot = records.snapshotStatus === 'authoritative' || records.snapshotStatus === 'authoritative_with_pending_writes';
      if (hasServerSnapshot) {
        setTransactions(records.transactions);
        setRecurringBills(records.recurringBills);
        setReconciliationAnchors(records.reconciliationAnchors);
        setCashAccounts(records.cashAccounts ?? []);
        setSavingsGoals(records.savingsGoals ?? []);
      }
      const completeSnapshot = records.snapshotStatus === 'authoritative' && settingsError === null;
      setVerifiedFinanceScope(completeSnapshot ? `${session?.user?.id ?? 'offline'}:${refreshedData.userId}:${refreshedData.householdId}:${resolveCurrencyOption(refreshedData).code}` : '');
      if (settingsError) {
        setReloadFeedback({ kind: 'error', message: 'Account data refresh was incomplete. Settings and debts could not be refreshed; existing financial records were kept unless a server snapshot was available.' });
      } else if (records.snapshotStatus === 'authoritative') {
        setReloadFeedback(null);
      } else if (records.snapshotStatus === 'authoritative_with_pending_writes') {
        setReloadFeedback({
          kind: 'warning',
          message: `${records.pendingWriteCount} local financial change${records.pendingWriteCount === 1 ? '' : 's'} still await confirmation. Server records were refreshed, but this snapshot is not fully verified.`,
        });
      } else if (records.error || records.failureKind) {
        setReloadFeedback({ kind: 'error', message: 'Account data refresh failed. Existing financial records remain on screen; saved offline data was not used to replace them.' });
      } else {
        setReloadFeedback({ kind: 'warning', message: 'Showing saved offline data. It has not been verified against the server.' });
      }
    } catch (err) {
      if (!isCurrent()) return;
      setReloadFeedback({
        kind: 'error',
        message: err instanceof Error
          ? `Account data refresh failed: ${err.message.replace(/[.!?]+$/, '')}. Existing financial records remain on screen.`
          : 'Account data refresh failed. Existing financial records remain on screen.',
      });
    } finally {
      if (activeAccountRefresh.current === request) {
        activeAccountRefresh.current = null;
      }
      if (refreshMounted.current && activeAccountRefresh.current === null) {
        setReloading(false);
      }
    }
  };

  const handleAddRecurringBill = async (bill: RecurringBill) => {
    if (!onboardingData) throw new Error('Onboarding settings are unavailable. Reload and retry.');
    if (Object.values(onboardingData.loanBillPairingByDebtId ?? {}).some(relation => relation?.status === 'linked' && relation.billId === bill.id)) throw new Error('Edit this loan from Accounts or Budget. Its historical bill is not independently editable.');
    try {
      const res = await executeAddRecurringBill({
        session,
        userId: onboardingData.userId,
        householdContext: onboardingData.householdContext,
        bill,
        currentBills: recurringBills,
      });
      setRecurringBills(res.bills);
      return { outcome: res.syncResult.outcome === 'confirmed' ? 'confirmed' as const : 'pending' as const };
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to add recurring bill.');
      throw err;
    }
  };

  const handleDeleteRecurringBill = useCallback(async (billId: string, expectedSnapshotToken: string) => {
    const currentOnboarding = latestOnboardingDataRef.current;
    if (!currentOnboarding) throw new Error('Onboarding settings are unavailable. Reload and retry.');
    if (!session || session.user.id !== currentOnboarding.userId) throw new Error('The signed-in owner could not be verified. Reconnect and review the bill before retrying; nothing was changed.');
    const initialCurrency = currencyCode;
    const [freshData, initialFreshRecords] = await Promise.all([
      loadUserOnboardingData(session),
      loadFinanceRecords({
        session,
        userId: currentOnboarding.userId,
        currency: initialCurrency,
        householdContext: currentOnboarding.householdContext,
      }),
    ]);
    if (freshData.userId !== session.user.id) throw new Error('The refreshed owner does not match this session. Review the bill again; nothing was changed.');
    if (Object.values(freshData.loanBillPairingByDebtId ?? {}).some(relation => relation?.status === 'linked' && relation.billId === billId)) throw new Error('This recurring item belongs to a loan history. Remove the loan through its account confirmation; no records were changed.');
    const freshCurrency = resolveCurrencyOption(freshData).code;
    const needsFreshRecordsReload =
      freshData.userId !== currentOnboarding.userId
      || freshCurrency !== initialCurrency
      || freshData.householdContext?.householdId !== currentOnboarding.householdContext?.householdId
      || freshData.householdContext?.membershipVersion !== currentOnboarding.householdContext?.membershipVersion;
    const freshRecords = needsFreshRecordsReload
      ? await loadFinanceRecords({ session, userId: freshData.userId, currency: freshCurrency, householdContext: freshData.householdContext })
      : initialFreshRecords;
    if (freshRecords.snapshotStatus !== 'authoritative' || freshRecords.pendingWriteCount !== 0 || freshRecords.syncStatus !== 'synced') {
      throw new Error('A complete authoritative finance snapshot is unavailable. Reload financial records and review the bill again; nothing was changed.');
    }
    const today = currentHouseholdDate(freshData.householdTimeZone);
    const freshBill = freshRecords.recurringBills.find(bill => bill.id === billId);
    if (!freshBill || !freshBill.active) throw new Error('This recurring item changed or is no longer active. Review the refreshed bill before retrying; nothing was changed.');
    const freshPreview = createRecurringBillDeletionPreview({
      transactions: freshRecords.transactions, bill: freshBill, debts: freshData.debts,
      ownerId: freshData.userId, asOfDate: today,
    });
    if (freshPreview.snapshotToken !== expectedSnapshotToken) {
      setTransactions(freshRecords.transactions);
      setRecurringBills(freshRecords.recurringBills);
      onUpdateOnboardingData(freshData);
      throw new Error('The bill, linked transactions, or debt revisions changed after confirmation. Nothing was deleted. Review the refreshed details and confirm again.');
    }
    if (freshPreview.hasPendingLinkedTransaction) throw new Error('A linked transaction is still awaiting confirmation. Reload financial records and review the bill again; nothing was changed.');
    const futureTransactions = freshPreview.transactionsToDelete;
    const preservedHistorySummary = `${freshPreview.preservedPrepayments.length} recorded prepayment(s) applied to future cycles and ${freshPreview.preservedFutureDatedPastCycle.length} future-dated item(s) assigned to past cycles were preserved; no balance effects were reversed.`;
    const unresolvedAccountTransaction = futureTransactions.find(tx => tx.accountId && !freshData.debts.some(debt => debt.id === tx.accountId));
    if (unresolvedAccountTransaction) {
      throw new Error(`The linked future transaction dated ${unresolvedAccountTransaction.date} refers to an account that is not loaded. Reload finance records before deletion; no rows were changed.`);
    }
    let currentData = freshData;
    let currentTransactions = freshRecords.transactions;
    if (futureTransactions.length > 0) {
      setTransactions(currentTransactions);
      setRecurringBills(freshRecords.recurringBills);
      onUpdateOnboardingData(currentData);
    }
    let confirmedTransactionCount = 0;
    try {
      for (const transaction of futureTransactions) {
        const result = await executeDeleteTransaction({
          session,
          onboardingData: currentData,
          transactionId: transaction.id,
          currentTransactions,
          currencyCode,
        });
        currentData = result.updatedOnboardingData ?? currentData;
        currentTransactions = result.transactions;
        setTransactions(currentTransactions);
        onUpdateOnboardingData(currentData);
        if (result.outcome !== 'confirmed') {
          return {
            status: confirmedTransactionCount > 0 ? 'partial' as const : 'pending' as const,
            deletedTransactions: confirmedTransactionCount,
            totalTransactions: futureTransactions.length,
            message: `${confirmedTransactionCount} of ${futureTransactions.length} future-dated linked ledger items were confirmed deleted. The ${transaction.date} item (${transaction.payee}) is awaiting server confirmation; the recurring item was not ended and no later rows were attempted. ${preservedHistorySummary} Unrelated transactions were preserved.`,
          };
        }
        confirmedTransactionCount += 1;
      }
      let latestData = freshData;
      let latestRecords = freshRecords;
      if (futureTransactions.length > 0) {
        // Re-read immediately before ending the bill. This catches transactions or
        // balance revisions that changed while the transaction deletions ran.
        const postLoopCurrency = resolveCurrencyOption(currentData).code;
        const [reloadedData, initialLatestRecords] = await Promise.all([
          loadUserOnboardingData(session),
          loadFinanceRecords({
            session,
            userId: currentData.userId,
            currency: postLoopCurrency,
            householdContext: currentData.householdContext,
          }),
        ]);
        const latestCurrency = resolveCurrencyOption(reloadedData).code;
        const needsLatestRecordsReload =
          reloadedData.userId !== currentData.userId
          || latestCurrency !== postLoopCurrency
          || reloadedData.householdContext?.householdId !== currentData.householdContext?.householdId
          || reloadedData.householdContext?.membershipVersion !== currentData.householdContext?.membershipVersion;
        latestData = reloadedData;
        latestRecords = needsLatestRecordsReload
          ? await loadFinanceRecords({ session, userId: latestData.userId, currency: latestCurrency, householdContext: latestData.householdContext })
          : initialLatestRecords;
        if (latestData.userId !== session.user.id || latestRecords.snapshotStatus !== 'authoritative' || latestRecords.pendingWriteCount !== 0 || latestRecords.syncStatus !== 'synced') {
          throw new Error('A complete authoritative finance snapshot is unavailable after processing linked transactions. The recurring item was not ended; reload and review again.');
        }
        const latestBill = latestRecords.recurringBills.find(bill => bill.id === billId);
        if (!latestBill || !latestBill.active) throw new Error('The recurring item changed while linked transactions were processed. Review the refreshed bill before retrying.');
        const expectedRemainder = createRecurringBillDeletionPreview({
          transactions: currentTransactions, bill: freshBill, debts: currentData.debts,
          ownerId: currentData.userId, asOfDate: today,
        });
        const latestRemainder = createRecurringBillDeletionPreview({
          transactions: latestRecords.transactions, bill: latestBill, debts: latestData.debts,
          ownerId: latestData.userId, asOfDate: today,
        });
        if (expectedRemainder.snapshotToken !== latestRemainder.snapshotToken) {
          setTransactions(latestRecords.transactions);
          setRecurringBills(latestRecords.recurringBills);
          onUpdateOnboardingData(latestData);
          throw new Error('Linked transactions, the bill revision, or a debt balance revision changed during processing. The recurring item was not ended; review the refreshed details and confirm again.');
        }
        currentData = latestData;
        currentTransactions = latestRecords.transactions;
        setTransactions(currentTransactions);
        setRecurringBills(latestRecords.recurringBills);
        onUpdateOnboardingData(currentData);
      }
      const result = await executeDeleteRecurringBill({
        session,
        userId: currentData.userId,
        householdContext: currentData.householdContext,
        billId,
        currentBills: latestRecords.recurringBills,
      });
      setRecurringBills(result.bills);
      if (futureTransactions.length === 0) {
        setTransactions(currentTransactions);
      }
      if (result.syncResult.outcome === 'confirmed') {
        const scheduleKey = obligationScheduleKey('bill', billId);
        const buildBillCleanupPatch = (source: UserOnboardingData): Partial<UserOnboardingData> => {
          const patch: Partial<UserOnboardingData> = {};
          if (source.obligationSchedules?.[scheduleKey]) {
            const obligationSchedules = { ...(source.obligationSchedules ?? {}) };
            delete obligationSchedules[scheduleKey];
            patch.obligationSchedules = obligationSchedules;
          }
          const loanBillPairingByDebtId = withoutDeletedBillPairings(source.loanBillPairingByDebtId, billId);
          if (Object.keys(loanBillPairingByDebtId).length !== Object.keys(source.loanBillPairingByDebtId ?? {}).length) {
            patch.loanBillPairingByDebtId = loanBillPairingByDebtId;
          }
          if (Object.prototype.hasOwnProperty.call(source.billPaymentSplitPlansByBillId ?? {}, billId)) {
            const billPaymentSplitPlansByBillId = { ...(source.billPaymentSplitPlansByBillId ?? {}) };
            delete billPaymentSplitPlansByBillId[billId];
            patch.billPaymentSplitPlansByBillId = billPaymentSplitPlansByBillId;
          }
          if (Object.prototype.hasOwnProperty.call(source.recurringBillCategoryLabelByBillId ?? {}, billId)) {
            const recurringBillCategoryLabelByBillId = { ...(source.recurringBillCategoryLabelByBillId ?? {}) };
            delete recurringBillCategoryLabelByBillId[billId];
            patch.recurringBillCategoryLabelByBillId = recurringBillCategoryLabelByBillId;
          }
          if (Object.prototype.hasOwnProperty.call(source.irregularBillScheduleByBillId ?? {}, billId)) {
            const irregularBillScheduleByBillId = { ...(source.irregularBillScheduleByBillId ?? {}) };
            delete irregularBillScheduleByBillId[billId];
            patch.irregularBillScheduleByBillId = irregularBillScheduleByBillId;
          }
          return patch;
        };
        const cleanupPatch = buildBillCleanupPatch(currentData);
        const cleanupFailures: string[] = [];
        if (Object.keys(cleanupPatch).length > 0) {
          try {
            const cleanupData = await saveUserOnboardingSettingsPatch(currentData, cleanupPatch, session!);
            onUpdateOnboardingData(cleanupData);
          } catch (error) {
            if (error instanceof Error && error.name === 'FinancialSettingsConflictError') {
              try {
                const freshForCleanup = await loadUserOnboardingData(session!);
                const retryPatch = buildBillCleanupPatch(freshForCleanup);
                if (Object.keys(retryPatch).length > 0) {
                  const retriedData = await saveUserOnboardingSettingsPatch(freshForCleanup, retryPatch, session!);
                  onUpdateOnboardingData(retriedData);
                } else {
                  onUpdateOnboardingData(freshForCleanup);
                }
              } catch (retryError) {
                cleanupFailures.push(`Metadata cleanup: ${retryError instanceof Error ? retryError.message : String(retryError)}`);
                if (futureTransactions.length === 0) onUpdateOnboardingData(currentData);
              }
            } else {
              cleanupFailures.push(`Metadata cleanup: ${error instanceof Error ? error.message : String(error)}`);
              if (futureTransactions.length === 0) onUpdateOnboardingData(currentData);
            }
          }
        } else if (futureTransactions.length === 0) {
          onUpdateOnboardingData(currentData);
        }
        if (cleanupFailures.length) {
          return {
            status: 'partial' as const,
            deletedTransactions: confirmedTransactionCount,
            totalTransactions: futureTransactions.length,
            billDeleted: true,
            message: `Recurring item deletion and ${confirmedTransactionCount} of ${futureTransactions.length} linked future transaction deletion(s) were confirmed. Cleanup was not atomic; ${cleanupFailures.join('; ')}. Remaining metadata is preserved in settings and backup for recovery. ${preservedHistorySummary}`,
          };
        }
        return { status: 'confirmed' as const, deletedTransactions: confirmedTransactionCount, totalTransactions: futureTransactions.length, billDeleted: true, message: `The recurring item ended. ${confirmedTransactionCount} future-cycle transaction(s) were confirmed deleted. ${preservedHistorySummary} Unrelated transactions were preserved.` };
      }
      if (futureTransactions.length === 0) onUpdateOnboardingData(currentData);
      return {
        status: 'pending' as const,
        deletedTransactions: confirmedTransactionCount,
        totalTransactions: futureTransactions.length,
        billDeleted: false,
        message: `${confirmedTransactionCount} of ${futureTransactions.length} future-dated linked ledger items were confirmed deleted. The recurring item's server deletion is pending; its schedule settings were kept for review. ${preservedHistorySummary} Unrelated transactions were preserved.`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to end recurring bill.';
      setLocalError(message);
      if (confirmedTransactionCount > 0) {
        return {
          status: 'partial' as const,
          deletedTransactions: confirmedTransactionCount,
          totalTransactions: futureTransactions.length,
          billDeleted: false,
          message: `${confirmedTransactionCount} of ${futureTransactions.length} future-dated linked ledger items were confirmed deleted. Processing stopped: ${message}. The recurring item remains active. ${preservedHistorySummary} Unrelated transactions were preserved.`,
        };
      }
      throw err;
    }
  }, [currencyCode, onUpdateOnboardingData, session]);

  const handleSaveObligationSchedule = async (key: ObligationScheduleKey, schedule: ObligationSchedule) => {
    if (!onboardingData) throw new Error('Onboarding settings are unavailable. Reload and retry.');
    const saved = await saveObligationEditorSchedule({ current: onboardingData, key, schedule, session });
    onUpdateOnboardingData(saved);
  };

  const handleAddTransaction = async (tx: LedgerTransaction) => {
    const run = async () => {
      const currentOnboarding = latestOnboardingDataRef.current;
      if (!currentOnboarding) return { outcome: 'rejected' as const, syncStatus: 'cached_offline' as const };
      try {
        const res = await executeAddTransaction({
          session,
          onboardingData: currentOnboarding,
          transaction: tx,
          currentTransactions: latestTransactionsRef.current,
          currencyCode,
          currentCashAccounts: latestCashAccountsRef.current,
          currentSavingsGoals: latestSavingsGoalsRef.current,
        });
        latestTransactionsRef.current = res.transactions;
        setTransactions(res.transactions);
        if (res.updatedCashAccounts) {
          latestCashAccountsRef.current = res.updatedCashAccounts;
          setCashAccounts(res.updatedCashAccounts);
        }
        if (res.updatedSavingsGoals) {
          latestSavingsGoalsRef.current = res.updatedSavingsGoals;
          setSavingsGoals(res.updatedSavingsGoals);
        }
        if (res.updatedOnboardingData) {
          latestOnboardingDataRef.current = res.updatedOnboardingData;
          onUpdateOnboardingData(res.updatedOnboardingData);
        }
        return { outcome: res.outcome, syncStatus: res.syncResult.syncStatus, updatedOnboardingData: res.updatedOnboardingData };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to record transaction.';
        setLocalError(msg);
        throw err;
      }
    };
    const next = transactionCommitQueueRef.current.catch(() => {}).then(run);
    transactionCommitQueueRef.current = next.then(() => {}, () => {});
    return next;
  };

  const handleConfirmAnnualFee = async (debtId: string, renewalDate: DateOnly): Promise<{ outcome: 'confirmed' | 'pending' }> => {
    if (!onboardingData) throw new Error('Financial data is unavailable. Reload and retry.');
    const debt = onboardingData.debts.find(item => item.id === debtId);
    if (!debt || debt.category !== 'Credit card' || debt.annualFeeNextDueDate !== renewalDate || debt.annualFeeAmount == null) {
      throw new Error('The annual-fee schedule changed. Reload and retry.');
    }
    const transactionId = annualFeeTransactionId(debtId, renewalDate);
    const matchingTransactions = transactions.filter(tx => tx.id === transactionId);
    if (matchingTransactions.some(tx => tx.deletedAt !== null)) {
      throw new Error('This renewal has a deleted fee record. Review the transaction history before recording it again.');
    }
    const existingTransaction = matchingTransactions.find(tx => tx.deletedAt === null);
    if (existingTransaction?.isPending) return { outcome: 'pending' };

    let currentData = onboardingData;
    if (!existingTransaction) {
      const transaction = createAnnualFeeTransaction({
        debt,
        renewalDate,
        actualDate: currentHouseholdDate(onboardingData.householdTimeZone),
        currencyCode,
      });
      const result = await executeAddTransaction({
        session,
        onboardingData,
        transaction,
        currentTransactions: transactions,
        currencyCode,
      });
      setTransactions(result.transactions);
      if (result.updatedOnboardingData) {
        currentData = result.updatedOnboardingData;
        onUpdateOnboardingData(currentData);
      }
      if (result.outcome !== 'confirmed') return { outcome: 'pending' };
    }

    const currentDebt = currentData.debts.find(item => item.id === debtId);
    if (!currentDebt) throw new Error('The credit-card account is unavailable. Reload and retry.');
    const nextDueDate = nextAnnualFeeRenewalDate(renewalDate);
    if (currentDebt.annualFeeNextDueDate === nextDueDate) return { outcome: 'confirmed' };
    if (currentDebt.annualFeeNextDueDate !== renewalDate) throw new Error('The annual-fee renewal date changed. Reload and retry.');
    const updated = await upsertUserDebt(currentData, { ...currentDebt, annualFeeNextDueDate: nextDueDate });
    onUpdateOnboardingData(updated);
    return { outcome: 'confirmed' };
  };

  const handleUpdateTransaction = async (tx: LedgerTransaction) => {
    if (!onboardingData) return { outcome: 'rejected' as const, syncStatus: 'cached_offline' as const };
    try {
      const res = await executeUpdateTransaction({
        session,
        onboardingData,
        transaction: tx,
        currentTransactions: transactions,
        currencyCode,
        currentCashAccounts: cashAccounts,
        currentSavingsGoals: savingsGoals,
      });
      setTransactions(res.transactions);
      if (res.updatedCashAccounts) setCashAccounts(res.updatedCashAccounts);
      if (res.updatedSavingsGoals) setSavingsGoals(res.updatedSavingsGoals);
      if (res.updatedOnboardingData) {
        onUpdateOnboardingData(res.updatedOnboardingData);
      }
      return { outcome: res.outcome, syncStatus: res.syncResult.syncStatus };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update transaction.';
      setLocalError(msg);
      throw err;
    }
  };

  const handleDeleteTransaction = async (txId: string) => {
    if (!onboardingData) return { outcome: 'rejected' as const, syncStatus: 'cached_offline' as const };
    try {
      const res = await executeDeleteTransaction({
        session,
        onboardingData,
        transactionId: txId,
        currentTransactions: transactions,
        currencyCode,
        currentCashAccounts: cashAccounts,
        currentSavingsGoals: savingsGoals,
      });
      setTransactions(res.transactions);
      if (res.updatedCashAccounts) setCashAccounts(res.updatedCashAccounts);
      if (res.updatedSavingsGoals) setSavingsGoals(res.updatedSavingsGoals);
      if (res.updatedOnboardingData) {
        onUpdateOnboardingData(res.updatedOnboardingData);
      }
      return { outcome: res.outcome, syncStatus: res.syncResult.syncStatus };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete transaction.';
      setLocalError(msg);
      throw err;
    }
  };

  const handleUpsertCashAccount = async (account: CashAccount) => {
    if (!onboardingData) throw new Error('Onboarding settings are unavailable. Reload and retry.');
    try {
      const res = await executeUpsertCashAccount({
        session,
        onboardingData,
        account,
        currentCashAccounts: cashAccounts,
        currencyCode,
      });
      setCashAccounts(res.cashAccounts);
      return res.account;
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to save cash account.');
      throw err;
    }
  };

  const handleDeleteCashAccount = async (accountId: string) => {
    if (!onboardingData) throw new Error('Onboarding settings are unavailable. Reload and retry.');
    try {
      const res = await executeDeleteCashAccount({
        session,
        onboardingData,
        accountId,
        currentCashAccounts: cashAccounts,
        currencyCode,
      });
      setCashAccounts(res.cashAccounts);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to delete cash account.');
      throw err;
    }
  };

  const handleReconcileCashAccount = async (account: CashAccount, verifiedBalance: number, note?: string) => {
    if (!onboardingData) throw new Error('Onboarding settings are unavailable. Reload and retry.');
    try {
      const res = await executeReconcileCashAccount({
        session,
        onboardingData,
        account,
        verifiedBalance,
        note,
        currencyCode,
        currentCashAccounts: cashAccounts,
        currentTransactions: transactions,
        householdTimeZone: onboardingData.householdTimeZone,
      });
      setCashAccounts(res.cashAccounts);
      setTransactions(res.transactions);
      return res.account;
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to reconcile cash account.');
      throw err;
    }
  };

  const handleUpsertSavingsGoal = async (goal: SavingsGoal) => {
    if (!onboardingData) throw new Error('Onboarding settings are unavailable. Reload and retry.');
    try {
      const res = await executeUpsertSavingsGoal({
        session,
        onboardingData,
        goal,
        currentSavingsGoals: savingsGoals,
        currencyCode,
      });
      setSavingsGoals(res.savingsGoals);
      return res.goal;
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to save savings goal.');
      throw err;
    }
  };

  const handleDeleteSavingsGoal = async (goalId: string) => {
    if (!onboardingData) throw new Error('Onboarding settings are unavailable. Reload and retry.');
    try {
      const res = await executeDeleteSavingsGoal({
        session,
        onboardingData,
        goalId,
        currentSavingsGoals: savingsGoals,
        currencyCode,
      });
      setSavingsGoals(res.savingsGoals);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to delete savings goal.');
      throw err;
    }
  };

  const handleRecordBillPayment = async (bill: RecurringBill, dueCycle: DateOnly, amount?: Money) => {
    if (!onboardingData) return { outcome: 'rejected' as const, syncStatus: 'cached_offline' as const };
    try {
      const res = await executeRecordBillPayment({
        session,
        onboardingData,
        bill,
        dueCycle,
        amount,
        currencyCode,
        currentTransactions: transactions,
        householdTimeZone: onboardingData.householdTimeZone,
      });
      setTransactions(res.transactions);
      if (res.updatedOnboardingData) {
        onUpdateOnboardingData(res.updatedOnboardingData);
      }
      return { outcome: res.outcome, syncStatus: res.syncResult.syncStatus };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to record bill payment.';
      setLocalError(msg);
      throw err;
    }
  };

  const handleReconcileDebt = async (
    item: DebtItem,
    verifiedBalance: number,
    reason: 'interest_adjustment' | 'balance_adjustment' | 'credit_adjustment',
  ) => {
    if (!onboardingData) return { outcome: 'rejected' as const, syncStatus: 'cached_offline' as const };
    try {
      const res = await executeReconcileDebt({
        session,
        onboardingData,
        item,
        verifiedBalance,
        reason,
        currencyCode,
        currencySymbol,
        currentTransactions: transactions,
        currentAnchors: reconciliationAnchors,
      });
      setTransactions(res.transactions);
      setReconciliationAnchors(res.reconciliationAnchors);
      onUpdateOnboardingData(res.updatedOnboardingData);
      return { outcome: res.outcome, syncStatus: res.syncStatus };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reconcile debt.';
      setLocalError(msg);
      throw err;
    }
  };

  const { payoffPlan, strategyComparison } = useMemo(() => {
    if (!onboardingData || stage === 'home') return { payoffPlan: null, strategyComparison: null };
    const parsedExtra = parseMoneyInput(extraPaymentInput, currencyCode);
    const effectiveExtra =
      stage === 'onboard_4' && parsedExtra !== null
        ? parsedExtra
        : onboardingData.extraMonthlyPayment;
    const tz = onboardingData.householdTimeZone ?? 'UTC';
    const comparison = comparePayoffStrategies(
      onboardingData.debts,
      onboardingData.strategy,
      effectiveExtra,
      new Date(),
      currencyCode,
      tz,
      onboardingData.archivedPaidOffDebtIds,
      0,
      1,
      onboardingData.promoTermsByDebtId,
      onboardingData.customPayoffOrder,
    );
    return { payoffPlan: comparison.activePlan, strategyComparison: comparison };
  }, [onboardingData, extraPaymentInput, stage, currencyCode]);

  const clearErrors = useCallback(() => {
    setLocalError('');
    if (authError) onClearAuthError();
  }, [authError, onClearAuthError]);

  const persistAndMove = async (
    patch: Partial<UserOnboardingData>,
    nextStage: FlowStage,
  ) => {
    if (!onboardingData || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setLocalError('');
    try {
      const isSharedMember = Boolean(onboardingData.householdContext && onboardingData.householdContext.role !== 'owner');
      const candidate = {
        ...onboardingData,
        ...patch,
        ...(isSharedMember ? { countryCode: onboardingData.countryCode, currencyCode: onboardingData.currencyCode } : {}),
        currentStage: nextStage,
      };
      const destination = resolveAuthenticatedStage(candidate);
      const updated = await saveUserOnboardingData({ ...candidate, currentStage: destination }, { personalOnly: isSharedMember });
      onUpdateOnboardingData(updated);
      onChangeStage(destination);
    } catch (err) {
      const reconciled = (err as { reconciledData?: UserOnboardingData })?.reconciledData;
      if (reconciled) onUpdateOnboardingData(reconciled);
      setLocalError(err instanceof Error ? err.message : 'Unable to save your progress. Please try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const openNewDebtEditor = (category: DebtCategory) => {
    clearErrors();
    const existingForUniqueType =
      category === 'Mortgage' || category === 'Auto loan'
        ? onboardingData?.debts.find(d => d.category === category)
        : undefined;

    if (existingForUniqueType) {
      openEditDebtEditor(existingForUniqueType);
      return;
    }

    setEditingDebtId(null);
    draftDebtIdRef.current = Crypto.randomUUID();
    draftDebtPaidTodayRef.current = {};
    debtFormKeyRef.current += 1;
    setDebtFormSeed({
      key: debtFormKeyRef.current,
      draft: {
        category,
        name:
          category === 'Mortgage'
            ? 'Home Mortgage'
            : category === 'Auto loan'
              ? 'Auto Loan'
              : '',
        balance: '',
        originalBalance: '',
        apr: '',
        minimum: '',
        dueDay: '',
        creditLimit: '',
      },
    });
    setShowDebtForm(true);
  };

  const openEditDebtEditor = (item: DebtItem) => {
    clearErrors();
    setEditingDebtId(item.id);
    draftDebtIdRef.current = null;
    draftDebtPaidTodayRef.current = {};
    debtFormKeyRef.current += 1;
    setDebtFormSeed({
      key: debtFormKeyRef.current,
      draft: {
        category: item.category,
        name: item.name,
        balance: formatEditableMoney(item.balance, currencyCode),
        originalBalance: item.originalBalance !== null ? formatEditableMoney(item.originalBalance, currencyCode) : '',
        apr: String(item.apr),
        minimum: formatEditableMoney(item.minimumPayment, currencyCode),
        dueDay: item.dueDay !== null ? String(item.dueDay) : '',
        creditLimit: item.creditLimit !== null ? formatEditableMoney(item.creditLimit, currencyCode) : '',
      },
    });
    setShowDebtForm(true);
  };

  const handleSaveDebt = useCallback(async (draft: OnboardingDebtDraft) => {
    if (!onboardingData || savingRef.current) return;
    clearErrors();
    const validation = validateDebtDraft({
      name: draft.name,
      category: draft.category,
      balanceRaw: draft.balance,
      originalBalanceRaw: draft.originalBalance,
      aprRaw: draft.apr,
      minimumPaymentRaw: draft.minimum,
      dueDayRaw: draft.dueDay,
      creditLimitRaw: draft.creditLimit,
    }, currencyCode);
    if (!validation.valid) {
      setLocalError(validation.error);
      return;
    }
    if (!editingDebtId && validation.debt.balance > 0 &&
        (validation.debt.category === 'Mortgage' || validation.debt.category === 'Auto loan') &&
        validation.debt.dueDay === null) {
      setLocalError('Please select a due day for this loan.');
      return;
    }

    const debtId = editingDebtId ?? (draftDebtIdRef.current ??= Crypto.randomUUID());
    const isDraftDebt = draftDebtIdRef.current === debtId;
    const existingDebt = onboardingData.debts.find(d => d.id === debtId);
    const dueDay = validation.debt.dueDay;
    if (existingDebt) {
      const allowed = canEditDebtCategoryWithPairings(onboardingData.loanBillPairingByDebtId, debtId, validation.debt.category, recurringBills);
      if (!allowed.valid) { setLocalError(allowed.error); return; }
    }
    // Prevent duplicate rapid creation of identical debt name + category when not editing
    if (
      !editingDebtId &&
      onboardingData.debts.some(
        d =>
          d.id !== debtId &&
          d.name.toLowerCase() === validation.debt.name.toLowerCase() &&
          d.category === validation.debt.category,
      )
    ) {
      setLocalError(`"${validation.debt.name}" is already in your debt list.`);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const today = currentHouseholdDate(onboardingData.householdTimeZone);
      const key = obligationScheduleKey('debt', debtId);
      const priorSchedule = onboardingData.obligationSchedules?.[key];
      let paidToday = draftDebtPaidTodayRef.current[debtId] ?? false;
      if (dueDay !== null && draftDebtPaidTodayRef.current[debtId] === undefined && shouldAskPaidToday({
        dueDay, today, isNew: isDraftDebt, legacyDueDay: existingDebt?.dueDay, hasSchedule: Boolean(priorSchedule),
      })) {
        const answer = await confirmObligationPaidToday();
        if (answer === null) return;
        paidToday = answer;
        draftDebtPaidTodayRef.current[debtId] = answer;
      }

      const dateEdit = existingDebt && dueDay !== null ? await chooseObligationDueDateEdit({
        current: onboardingData, today, dueDay, currencyCode, transactions, recurringBills, debt: existingDebt,
      }) : undefined;
      const debtUnchanged = Boolean(existingDebt && existingDebt.name === validation.debt.name &&
        existingDebt.category === validation.debt.category && existingDebt.balance === validation.debt.balance &&
        existingDebt.originalBalance === validation.debt.originalBalance && existingDebt.apr === validation.debt.apr &&
        existingDebt.minimumPayment === validation.debt.minimumPayment && existingDebt.dueDay === validation.debt.dueDay &&
        existingDebt.creditLimit === validation.debt.creditLimit);
      const debtInput = { id: debtId, ...validation.debt };
      const unified = debtInput.category === 'Mortgage' || debtInput.category === 'Auto loan';
      let workingData = onboardingData;
      if (unified) {
        const sharedPatch: Partial<UserOnboardingData> = {};
        for (const field of SHARED_SETTINGS_FIELDS) {
          const value = workingData[field];
          if (value !== undefined) {
            Object.assign(sharedPatch, { [field]: value });
          }
        }
        if (Object.keys(sharedPatch).length > 0) {
          workingData = await saveUserOnboardingSettingsPatch(workingData, sharedPatch, session);
          onUpdateOnboardingData(workingData);
        }
      }
      const existingWorkingDebt = workingData.debts.find(d => d.id === debtId) ?? existingDebt;
      const loanSettings = unified ? prepareUnifiedLoanSettings({
        current: workingData,
        debt: {
          ...debtInput,
          createdAt: existingWorkingDebt?.createdAt ?? new Date().toISOString(),
          updatedAt: existingWorkingDebt?.updatedAt ?? existingWorkingDebt?.createdAt ?? new Date().toISOString(),
        },
        bills: recurringBills,
        today,
        currency: currencyCode,
        paidToday,
        dateEdit,
      }) : undefined;
      const updated = !unified && debtUnchanged
        ? workingData
        : await upsertUserDebt(
            workingData,
            debtInput,
            loanSettings,
            recurringBills.find(bill => bill.id === workingData.loanBillPairingByDebtId?.[debtId]?.billId),
          );
      onUpdateOnboardingData(updated);
      let settingsData = updated;
      if (!unified) {
      const savedDebt = updated.debts.find(debt => debt.id === debtId);
      const nextPairings = savedDebt
        ? withoutIncompatibleDebtPairing(updated.loanBillPairingByDebtId, savedDebt, recurringBills)
        : updated.loanBillPairingByDebtId;
      if (JSON.stringify(nextPairings) !== JSON.stringify(updated.loanBillPairingByDebtId ?? {})) {
        try {
          if (!session) throw new Error('Signed-in session is unavailable for settings cleanup.');
          settingsData = await saveUserOnboardingSettingsPatch(updated, { loanBillPairingByDebtId: nextPairings }, session);
          onUpdateOnboardingData(settingsData);
        } catch (error) {
          setLocalError(`Debt account saved, but its now-incompatible loan/bill link could not be cleared: ${error instanceof Error ? error.message : String(error)}. It remains preserved in settings and backup for recovery.`);
        }
      }
      if (dueDay !== null) {
        const schedule = prepareObligationEditorSchedule({
          kind: 'debt', id: debtId, today, timeZone: onboardingData.householdTimeZone,
          dueDay, amount: parseMoney(String(validation.debt.minimumPayment), currencyCode),
          legacyDueDay: existingDebt?.dueDay ?? undefined,
          legacyAmount: existingDebt?.dueDay !== null && existingDebt?.dueDay !== undefined
            ? parseMoney(String(existingDebt.minimumPayment), currencyCode)
            : undefined,
          createdAt: existingDebt?.createdAt ?? settingsData.debts.find(d => d.id === debtId)?.createdAt ?? new Date().toISOString(),
          isNew: isDraftDebt, paidToday, existing: priorSchedule, ...dateEdit,
        });
        const settings = await saveObligationEditorSchedule({ current: settingsData, key, schedule, session });
        settingsData = settings;
        onUpdateOnboardingData(settings);
      }
      }
      setShowDebtForm(false);
      setEditingDebtId(null);
      draftDebtIdRef.current = null;
      delete draftDebtPaidTodayRef.current[debtId];
    } catch (err) {
      const reconciled = (err as { reconciledData?: UserOnboardingData })?.reconciledData;
      if (reconciled) onUpdateOnboardingData(reconciled);
      setLocalError(err instanceof Error ? err.message : 'Unable to save debt account.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [clearErrors, currencyCode, editingDebtId, onboardingData, onUpdateOnboardingData, recurringBills, session, transactions]);

  const handleDeleteDebt = async (debtId: string) => {
    if (!onboardingData || savingRef.current) return;
    clearErrors();
    savingRef.current = true;
    setSaving(true);
    try {
      const localBillId = validatedLoanBillLinks(onboardingData.loanBillPairingByDebtId, recurringBills, onboardingData.debts)[debtId] ?? null;
      const relation = onboardingData.loanBillPairingByDebtId?.[debtId];
      if (relation?.status === 'linked' && relation.billId !== localBillId) throw new Error('Historical bill ownership cannot be safely validated for deletion. No records were removed.');
      const { data: updated, receipt } = await deleteUserDebt(onboardingData, debtId, localBillId);
      onUpdateOnboardingData(updated);
      if (receipt) {
        const removedTransactionIds = new Set(transactions.filter(transaction =>
          transaction.accountId === debtId || Boolean(receipt.billId && transactionHasBillId(transaction, receipt.billId)),
        ).map(transaction => transaction.id));
        setTransactions(current => current.filter(transaction =>
          transaction.accountId !== debtId && !(receipt.billId && transactionHasBillId(transaction, receipt.billId)),
        ));
        if (receipt.billId) setRecurringBills(current => current.filter(bill => bill.id !== receipt.billId));
        setReconciliationAnchors(current => current.filter(anchor =>
          anchor.accountId !== debtId && !(anchor.createdAdjustmentId && removedTransactionIds.has(anchor.createdAdjustmentId)),
        ));
      }
      if (editingDebtId === debtId) {
        setShowDebtForm(false);
        setEditingDebtId(null);
        draftDebtIdRef.current = null;
        delete draftDebtPaidTodayRef.current[debtId];
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to remove debt account.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // ============================================================================
  // SCREEN 01: WELCOME SCREEN (signup_01.png)
  // ============================================================================
  if (stage === 'welcome') {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ScrollView contentContainerStyle={styles.welcomeScroll} showsVerticalScrollIndicator={false}>
          <View style={styles.logoRow}>
            <View style={styles.logoBrand} accessible accessibilityRole="header" accessibilityLabel="BitLess">
              <View style={styles.brandMark}>
                <AppIcon name="brandRise" size={16} color={palette.onBrand} />
              </View>
              <Text style={styles.logoText}>
                Bit<Text style={styles.logoTextAccent}>Less</Text>
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sign in"
              hitSlop={10}
              onPress={() => {
                clearErrors();
                setSignInMode(true);
                onChangeStage('signup_1');
              }}
            >
              <Text style={styles.topSignInLink}>SIGN IN</Text>
            </Pressable>
          </View>

          <View style={styles.heroSection}>
            <View style={[styles.floatingCard, styles.floatingCardLeft]}>
              <Text style={styles.floatingCardLabel}>Monthly payments</Text>
              <Text style={styles.floatingCardValue}>$1,250</Text>
            </View>

            <View style={styles.orbitContainer}>
              <View style={styles.orbitBase} />
              <View style={styles.orbitArcTeal} />
              <View style={styles.orbitArcTerracotta} />
              <View style={styles.orbitCenter}>
                <Text style={styles.heroBigText}>42%</Text>
                <Text style={styles.heroMiniText}>debt payoff progress</Text>
              </View>
            </View>

            <View style={[styles.floatingCard, styles.floatingCardRight]}>
              <Text style={styles.floatingCardLabel}>{"You're making progress"}</Text>
              <View style={styles.floatingCardValueRow}>
                <AppIcon name="trendDown" size={14} color="#86E3B8" />
                <Text style={[styles.floatingCardValue, { marginTop: 0 }]}>$325 this month</Text>
              </View>
            </View>
          </View>

          <View style={styles.welcomeCopy}>
            <View style={styles.badgeSmall}>
              <Text style={styles.badgeSmallText}>BUILT FOR CLARITY & CONTROL</Text>
            </View>
            <Text style={styles.welcomeTitle} accessibilityRole="header">
              {'Track spending.\nPay off debt.'}
            </Text>
            <Text style={styles.welcomeSubtitle}>
              Bring your budget, bills, and payoff plan together in one clear place.
            </Text>
          </View>

          <View style={styles.spacer} />

          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Get started"
              style={[styles.primaryButton, styles.primaryButtonHot]}
              onPress={() => {
                clearErrors();
                setSignInMode(false);
                onChangeStage('signup_1');
              }}
            >
              <Text style={styles.primaryButtonText}>Get started</Text>
            </Pressable>

            {onTestUserSignIn ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Preview app with prototype household"
                style={[styles.primaryButton, { backgroundColor: palette.tint, borderColor: palette.brand, borderWidth: 1, marginTop: 10 }]}
                onPress={onTestUserSignIn}
              >
                <Text style={[styles.primaryButtonText, { color: palette.brand }]}>
                  Preview Prototype Household (Skip Sign-in)
                </Text>
              </Pressable>
            ) : null}

            <View style={styles.footerInlineRow}>
              <Text style={[styles.footerNoteText, { marginTop: 0 }]}>Already have an account? </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sign in to existing account"
                onPress={() => {
                  clearErrors();
                  setSignInMode(true);
                  onChangeStage('signup_1');
                }}
              >
                <Text style={styles.linkText}>Sign in</Text>
              </Pressable>
            </View>

            {process.env.EXPO_PUBLIC_TERMS_URL && process.env.EXPO_PUBLIC_PRIVACY_URL ? (
              <View style={{ alignItems: 'center', marginTop: 14 }}>
                <Text style={styles.legalNote}>By continuing, you agree to our Terms and acknowledge our Privacy Policy.</Text>
                <View style={{ flexDirection: 'row', gap: 18, marginTop: 8 }}>
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel="Read Terms of Service"
                    onPress={() => { void WebBrowser.openBrowserAsync(process.env.EXPO_PUBLIC_TERMS_URL!).catch(() => setLocalError('Unable to open the Terms of Service page.')); }}
                  >
                    <Text style={styles.linkText}>Terms of Service</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel="Read Privacy Policy"
                    onPress={() => { void WebBrowser.openBrowserAsync(process.env.EXPO_PUBLIC_PRIVACY_URL!).catch(() => setLocalError('Unable to open the Privacy Policy page.')); }}
                  >
                    <Text style={styles.linkText}>Privacy Policy</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 02: SIGN-UP STEP 1 OF 4 — CREATE ACCOUNT / SIGN IN (signup_02.png)
  // ============================================================================
  if (stage === 'signup_1') {
    const googleDisabled = authBusy || !configured;
    const isSignedIn = Boolean(session?.user);

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={1}
          total={totalOnboardingSteps}
          hideProgress={signInMode}
          onBack={() => {
            clearErrors();
            onChangeStage('welcome');
          }}
        />
        <ScrollView ref={stepScrollRef} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} contentContainerStyle={[styles.stepContent, Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.introBox}>
            <Text style={styles.introTitle} accessibilityRole="header">
              {signInMode ? 'Welcome back' : 'Create your account'}
            </Text>
          </View>

          {!configured ? (
            <View style={styles.calloutOrange}>
              <Text style={styles.calloutOrangeText} accessibilityRole="alert">
                The sign-in service has not been configured yet.
              </Text>
              {__DEV__ && !!configProblem ? (
                <Text style={styles.helpText}>{configProblem}</Text>
              ) : null}
            </View>
          ) : null}

          {!!authNotice ? (
            <View style={styles.calloutTeal}>
              <Text style={styles.calloutTealText} accessibilityLiveRegion="polite">
                {authNotice}
              </Text>
            </View>
          ) : null}

          {(() => {
            const confirmationEmail = pendingConfirmationEmail || (/confirm your email/i.test(authError) && validateEmailInput(email) === null ? email.trim() : '');
            return configured && isEmailPasswordAuthEnabled() && !isSignedIn && confirmationEmail ? (
            <View style={styles.calloutOrange}>
              <Text style={styles.calloutOrangeTitle}>Check your email</Text>
              <Text style={styles.calloutOrangeText}>
                {`Confirm ${confirmationEmail} using the link we sent, then sign in.`}
              </Text>
              {onResendConfirmation ? (
                <View style={[styles.choiceGrid2, { marginTop: 10 }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Resend confirmation email"
                    disabled={authBusy}
                    style={[styles.subtleActionBtn, authBusy && styles.disabledButton]}
                    onPress={() => {
                      clearErrors();
                      void onResendConfirmation(confirmationEmail);
                    }}
                  >
                    <Text style={styles.subtleActionBtnText}>Resend confirmation</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Use a different email"
                    disabled={authBusy}
                    style={[styles.subtleActionBtn, authBusy && styles.disabledButton]}
                    onPress={() => {
                      clearErrors();
                      setPendingConfirmationEmail('');
                    }}
                  >
                    <Text style={styles.subtleActionBtnText}>Different email</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
            ) : null;
          })()}

          {configured && isEmailPasswordAuthEnabled() && !isSignedIn ? (
            <View>
              <Text style={styles.fieldLabel}>Email *</Text>
              <TextInput accessibilityLabel="Email" value={email} onChangeText={val => {
                setEmail(val);
                if (pendingConfirmationEmail && val.trim().toLowerCase() !== pendingConfirmationEmail.toLowerCase()) {
                  setPendingConfirmationEmail('');
                }
              }}
                autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="emailAddress"
                placeholder="you@example.com" placeholderTextColor={palette.muted}
                editable={!authBusy} style={styles.textInputField} />
              <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Password *</Text>
              <TextInput accessibilityLabel="Password" value={password} onChangeText={setPassword}
                autoCapitalize="none" autoCorrect={false} secureTextEntry textContentType="password"
                placeholder="Enter password" placeholderTextColor={palette.muted}
                editable={!authBusy} style={styles.textInputField} />
              {signInMode && onResetPassword ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Forgot password"
                  disabled={authBusy}
                  style={{ alignSelf: 'flex-end', marginTop: 8, paddingVertical: 4 }}
                  onPress={() => {
                    clearErrors();
                    const emailProblem = validateEmailInput(email);
                    if (emailProblem) {
                      setLocalError(emailProblem);
                      return;
                    }
                    void onResetPassword(email);
                  }}
                >
                  <Text style={styles.linkText}>Forgot password?</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel={signInMode ? 'Sign in' : 'Create account'}
                accessibilityState={{ disabled: authBusy, busy: authBusy }} disabled={authBusy}
                style={[styles.primaryButton, { marginTop: 16 }, authBusy && styles.disabledButton]}
                onPress={() => {
                  clearErrors();
                  const emailProblem = validateEmailInput(email);
                  if (emailProblem) {
                    setLocalError(emailProblem);
                    return;
                  }
                  if (!password.trim()) {
                    setLocalError('Enter your password.');
                    return;
                  }
                  const normalizedEmail = email.trim();
                  void (signInMode ? onEmailSignIn(email, password) : onEmailSignUp(email, password))
                    .then(success => {
                      if (success) {
                        setPassword('');
                        if (!signInMode && normalizedEmail) {
                          setPendingConfirmationEmail(normalizedEmail);
                          setSignInMode(true);
                        } else {
                          setPendingConfirmationEmail('');
                        }
                      }
                    });
                }}>
                <Text style={styles.primaryButtonText}>{signInMode ? 'Sign in' : 'Create account'}</Text>
              </Pressable>
              <View style={styles.hlineRow}><View style={styles.hlineBar} /><Text style={styles.hlineLabel}>OR</Text><View style={styles.hlineBar} /></View>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              authBusy
                ? 'Signing in with Google'
                : isSignedIn
                  ? 'Connected with Google — tap to switch account'
                  : 'Continue with Google'
            }
            accessibilityState={{ disabled: googleDisabled, busy: authBusy }}
            disabled={googleDisabled}
            style={[
              styles.providerButton,
              isSignedIn && styles.providerButtonConnected,
              googleDisabled && styles.disabledButton,
            ]}
            onPress={() => {
              clearErrors();
              void onGoogleSignIn();
            }}
          >
            {authBusy ? (
              <ActivityIndicator color={palette.brand} />
            ) : (
              <>
                <Text style={styles.googleLetterIcon}>G</Text>
                <Text style={styles.providerButtonText}>
                  {isSignedIn ? 'Connected with Google' : 'Continue with Google'}
                </Text>
              </>
            )}
          </Pressable>

          {appleAvailable && configured ? (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
              buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE_OUTLINE}
              cornerRadius={9}
              style={[styles.appleNativeButton, authBusy && styles.disabledButton]}
              onPress={() => {
                if (!authBusy) {
                  clearErrors();
                  void onAppleSignIn();
                }
              }}
            />
          ) : Platform.OS === 'ios' ? (
            <>
              <View style={[styles.providerButton, styles.providerButtonPassive]}>
                <AppleMark />
                <Text style={styles.providerButtonText}>Continue with Apple</Text>
              </View>
              <Text style={[styles.helpText, styles.textCenter]}>
                Apple sign-in appears only on supported devices.
              </Text>
            </>
          ) : null}

          {onTestUserSignIn ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Preview app with prototype household"
              style={[styles.providerButton, { backgroundColor: palette.tint, borderColor: palette.brand, borderWidth: 1, marginTop: 12 }]}
              onPress={onTestUserSignIn}
            >
              <AppIcon name="brandRise" size={16} color={palette.brand} />
              <Text style={[styles.providerButtonText, { color: palette.brand, fontWeight: 'bold' }]}>
                Preview Prototype Household (Skip Auth)
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.hlineRow}>
            <View style={styles.hlineBar} />
            <Text style={styles.hlineLabel}>SECURE SIGN-IN</Text>
            <View style={styles.hlineBar} />
          </View>

          <View style={[styles.footerInlineRow, { marginTop: 24 }]}>
            <Text style={[styles.helpText, { marginTop: 0 }]}>
              {signInMode ? 'Need to set up a new account? ' : 'Already have an account? '}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={signInMode ? 'Switch to Create account' : 'Switch to Sign in'}
              onPress={() => {
                clearErrors();
                setPassword('');
                setSignInMode(prev => !prev);
              }}
            >
              <Text style={styles.linkText}>{signInMode ? 'Create account' : 'Sign in'}</Text>
            </Pressable>
          </View>

          {!!authError || !!localError ? (
            <Text style={styles.errorText} accessibilityRole="alert" accessibilityLiveRegion="assertive">
              {localError || authError}
            </Text>
          ) : null}
        </ScrollView>

        {isSignedIn ? <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue"
            accessibilityState={{ disabled: googleDisabled, busy: authBusy }}
            disabled={googleDisabled}
            style={[styles.primaryButton, googleDisabled && styles.disabledButton]}
            onPress={() => {
              clearErrors();
              if (isSignedIn) {
                onChangeStage(
                  onboardingData ? resolveAuthenticatedStage(onboardingData) : 'signup_2',
                );
              } else {
                void onGoogleSignIn();
              }
            }}
          >
            <Text style={styles.primaryButtonText}>Continue</Text>
          </Pressable>
          <Text style={styles.footerNoteText}>
            Connect an account to continue. No bank connection required.
          </Text>
        </View> : null}
      </SafeAreaView>
    );
  }

  // Require loaded onboardingData for all authenticated steps (signup_2..home)
  if (!onboardingData) {
    return (
      <SafeAreaView style={[styles.root, styles.centered, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ActivityIndicator size="large" color={palette.brand} />
        <Text style={[styles.helpText, { marginTop: 12 }]}>Loading your account setup…</Text>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 03: SIGN-UP STEP 2 OF 4 — YOUR GOALS (signup_03.png)
  // ============================================================================
  if (stage === 'signup_2') {
    const toggleGoal = (goal: string) => {
      clearErrors();
      const exists = onboardingData.goals.includes(goal);
      const nextGoals = exists
        ? onboardingData.goals.filter(g => g !== goal)
        : [...onboardingData.goals, goal];
      onUpdateOnboardingData({ ...onboardingData, goals: nextGoals });
    };

    const handleContinueStep2 = () => {
      const err = validateSignUpStep2(onboardingData.goals);
      if (err) {
        setLocalError(err);
        return;
      }
      void persistAndMove({ goals: onboardingData.goals }, 'signup_4');
    };

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={2}
          total={totalOnboardingSteps}
          onBack={() => {
            clearErrors();
            onChangeStage('signup_1');
          }}
        />
        <ScrollView ref={stepScrollRef} contentContainerStyle={[styles.stepContent, Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.introBox}>
            <Text style={styles.introTitle} accessibilityRole="header">
              What brings you to BitLess?
            </Text>
          </View>

          {SIGNUP_GOALS.map(goal => (
            <ChoiceButton
              key={goal}
              label={goal}
              selected={onboardingData.goals.includes(goal)}
              onPress={() => toggleGoal(goal)}
            />
          ))}

          {!!localError ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {localError}
            </Text>
          ) : null}
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue"
            disabled={saving}
            style={[styles.primaryButton, saving && styles.disabledButton]}
            onPress={handleContinueStep2}
          >
            {saving ? (
              <ActivityIndicator color={palette.onBrand} />
            ) : (
              <Text style={styles.primaryButtonText}>Continue</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip goals"
            disabled={saving}
            style={[styles.subtleActionBtn, { marginTop: 10 }, saving && styles.disabledButton]}
            onPress={() => {
              clearErrors();
              void persistAndMove({ goals: [] }, 'signup_4');
            }}
          >
            <Text style={styles.subtleActionBtnText}>Skip for now</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 04: SIGN-UP STEP 3 OF 4 — HOW YOU FOUND US (signup_04.png)
  // ============================================================================
  if (stage === 'signup_3') {
    const isAiSelected = onboardingData.referralSource === AI_REFERRAL_SOURCE;

    const handleContinueStep3 = () => {
      const err = validateSignUpStep3(
        onboardingData.referralSource,
        onboardingData.consideredBeforeAi,
      );
      if (err) {
        setLocalError(err);
        return;
      }
      void persistAndMove(
        {
          referralSource: onboardingData.referralSource,
          consideredBeforeAi: isAiSelected ? onboardingData.consideredBeforeAi : null,
        },
        'signup_4',
      );
    };

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={3}
          total={4}
          onBack={() => {
            clearErrors();
            onChangeStage('signup_2');
          }}
        />
        <ScrollView contentContainerStyle={[styles.stepContent, Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={[styles.introBox, styles.introCompact]}>
            <Text style={[styles.introTitle, styles.introTitleCompact]} accessibilityRole="header">
              How did you hear about BitLess?
            </Text>
            <Text style={styles.introSubtitle}>Optional — skip anytime.</Text>
          </View>

          {REFERRAL_SOURCES.map(source => (
            <ChoiceButton
              key={source}
              label={source}
              selected={onboardingData.referralSource === source}
              onPress={() => {
                clearErrors();
                onUpdateOnboardingData({
                  ...onboardingData,
                  referralSource: source,
                  consideredBeforeAi:
                    source === AI_REFERRAL_SOURCE
                      ? onboardingData.consideredBeforeAi ?? 'no'
                      : null,
                });
              }}
            />
          ))}
          <ChoiceButton
            label="Prefer not to say"
            selected={onboardingData.referralSource === 'Prefer not to say'}
            onPress={() => {
              clearErrors();
              onUpdateOnboardingData({
                ...onboardingData,
                referralSource: 'Prefer not to say',
                consideredBeforeAi: null,
              });
            }}
          />

          {isAiSelected ? (
            <View style={styles.calloutOrange}>
              <Text style={styles.calloutOrangeTitle}>If you chose AI</Text>
              <Text style={styles.calloutOrangeText}>
                Were you considering BitLess before asking an AI assistant?
              </Text>
              <View style={[styles.choiceGrid2, { marginTop: 10 }]}>
                <ChoiceButton
                  label="Yes"
                  flex
                  selected={onboardingData.consideredBeforeAi === 'yes'}
                  onPress={() => {
                    clearErrors();
                    onUpdateOnboardingData({ ...onboardingData, consideredBeforeAi: 'yes' });
                  }}
                />
                <ChoiceButton
                  label="No"
                  flex
                  selected={onboardingData.consideredBeforeAi === 'no'}
                  onPress={() => {
                    clearErrors();
                    onUpdateOnboardingData({ ...onboardingData, consideredBeforeAi: 'no' });
                  }}
                />
              </View>
            </View>
          ) : null}

          {!!localError ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {localError}
            </Text>
          ) : null}
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue"
            disabled={saving}
            style={[styles.primaryButton, saving && styles.disabledButton]}
            onPress={handleContinueStep3}
          >
            {saving ? (
              <ActivityIndicator color={palette.onBrand} />
            ) : (
              <Text style={styles.primaryButtonText}>Continue</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip referral question"
            disabled={saving}
            style={[styles.subtleActionBtn, { marginTop: 10 }, saving && styles.disabledButton]}
            onPress={() => {
              clearErrors();
              void persistAndMove({ referralSource: '', consideredBeforeAi: null }, 'signup_4');
            }}
          >
            <Text style={styles.subtleActionBtnText}>Skip for now</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 05: SIGN-UP STEP 4 OF 4 — ABOUT YOU (signup_05.png)
  // ============================================================================
  if (stage === 'signup_4') {
    const handleStartOnboarding = () => {
      const err = validateSignUpStep4(
        onboardingData.managesWithPartner,
        onboardingData.worksWithProfessional,
      );
      if (err) {
        setLocalError(err);
        return;
      }
      void persistAndMove(
        {
          countryCode: onboardingData.countryCode,
          currencyCode,
          managesWithPartner: onboardingData.managesWithPartner,
          worksWithProfessional: onboardingData.worksWithProfessional,
          signupCompleted: true,
        },
        'onboard_1',
      );
    };

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={3}
          total={totalOnboardingSteps}
          onBack={() => {
            clearErrors();
            onChangeStage('signup_2');
          }}
        />
        <ScrollView ref={stepScrollRef} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} contentContainerStyle={[styles.stepContent, Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.introBox}>
            <Text style={styles.introTitle} accessibilityRole="header">
              Tell us about yourself
            </Text>
          </View>

          <View style={styles.choiceGrid2}>
            <View style={styles.flex1}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Country</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Country: ${countryInfo.label}`}
                style={styles.countrySelector}
                onPress={() => { setShowCurrencyPicker(false); setShowCountryPicker(prev => !prev); }}
              >
                <Text style={styles.countryFlagText}>{countryInfo.flag} {countryInfo.code}</Text>
                <AppIcon name="chevronDown" size={16} color={palette.brand} />
              </Pressable>
            </View>
            <View style={styles.flex1}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Currency</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Choose currency"
                style={styles.countrySelector}
                onPress={() => { setShowCountryPicker(false); setShowCurrencyPicker(prev => !prev); }}
              >
                <Text style={styles.choiceText}>{currency.code} ({currency.symbol})</Text>
                <AppIcon name="chevronDown" size={16} color={palette.brand} />
              </Pressable>
            </View>
          </View>

          {showCountryPicker ? (
            <View style={styles.countryDropdown}>
              {COUNTRY_OPTIONS.map(opt => (
                <ChoiceButton
                  key={opt.code}
                  label={`${opt.flag}  ${opt.label}`}
                  selected={onboardingData.countryCode === opt.code}
                  onPress={() => {
                    onUpdateOnboardingData({
                      ...onboardingData,
                      countryCode: opt.code as CountryCode,
                      currencyCode: onboardingData.currencyCode ?? (onboardingData.debts.length || onboardingData.primaryIncomeAmount || onboardingData.additionalIncomes.length || onboardingData.extraMonthlyPayment ? currencyCode : opt.currency),
                    });
                    setShowCountryPicker(false);
                  }}
                />
              ))}
            </View>
          ) : null}

          {showCurrencyPicker ? (
            <View style={styles.countryDropdown}>
              <TextInput accessibilityLabel="Search currencies" style={styles.textInputField} value={currencySearch} onChangeText={setCurrencySearch} placeholder="Search currency code" placeholderTextColor={palette.muted} />
              {CURRENCY_OPTIONS.filter(opt => (opt.code + ' ' + opt.label + ' ' + opt.symbol).toLowerCase().includes(currencySearch.toLowerCase())).map(opt => (
                <ChoiceButton key={opt.code} label={opt.code + ' (' + opt.symbol + ')'} selected={currencyCode === opt.code} onPress={() => { try { assertCurrencyChangeAllowed(onboardingData, opt.code, { transactions, recurringBills, reconciliationAnchors, complete: financeRecordsVerified }); onUpdateOnboardingData({ ...onboardingData, currencyCode: opt.code }); setLocalError(''); setShowCurrencyPicker(false); setCurrencySearch(''); } catch (error) { setLocalError(error instanceof Error ? error.message : 'Cannot change currency.'); } }} />
              ))}
            </View>
          ) : null}

          <Text style={styles.fieldLabel}>Do you manage finances with a partner? (Optional)</Text>
          <View style={styles.choiceGrid2}>
            <ChoiceButton
              label="Yes"
              flex
              selected={onboardingData.managesWithPartner === true}
              onPress={() => {
                clearErrors();
                onUpdateOnboardingData({ ...onboardingData, managesWithPartner: true });
              }}
            />
            <ChoiceButton
              label="No"
              flex
              selected={onboardingData.managesWithPartner === false}
              onPress={() => {
                clearErrors();
                onUpdateOnboardingData({ ...onboardingData, managesWithPartner: false });
              }}
            />
          </View>
          <ChoiceButton
            label="Prefer not to say"
            compact
            selected={onboardingData.managesWithPartner === null}
            onPress={() => {
              clearErrors();
              onUpdateOnboardingData({ ...onboardingData, managesWithPartner: null });
            }}
          />

          <Text style={[styles.fieldLabel, { marginTop: 24 }]}>
            Do you work with a financial professional? (Optional)
          </Text>
          <View style={styles.choiceGrid2}>
            <ChoiceButton
              label="Yes"
              flex
              selected={onboardingData.worksWithProfessional === true}
              onPress={() => {
                clearErrors();
                onUpdateOnboardingData({ ...onboardingData, worksWithProfessional: true });
              }}
            />
            <ChoiceButton
              label="No"
              flex
              selected={onboardingData.worksWithProfessional === false}
              onPress={() => {
                clearErrors();
                onUpdateOnboardingData({ ...onboardingData, worksWithProfessional: false });
              }}
            />
          </View>
          <ChoiceButton
            label="Prefer not to say"
            compact
            selected={onboardingData.worksWithProfessional === null}
            onPress={() => {
              clearErrors();
              onUpdateOnboardingData({ ...onboardingData, worksWithProfessional: null });
            }}
          />

          <View style={[styles.calloutTeal, { marginTop: 22 }]}>
            <Text style={styles.calloutTealText}>
              Next: up to four short steps to set up your plan.
            </Text>
          </View>

          {!!localError ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {localError}
            </Text>
          ) : null}
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Start onboarding"
            disabled={saving}
            style={[styles.primaryButton, saving && styles.disabledButton]}
            onPress={handleStartOnboarding}
          >
            {saving ? (
              <ActivityIndicator color={palette.onBrand} />
            ) : (
              <Text style={styles.primaryButtonText}>Start onboarding</Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 06: ONBOARDING SETUP 1 OF 5 — INCOME (onboard_01.png)
  // ============================================================================
  if (stage === 'onboard_1') {
    const parsedPrimary = parseMoneyInput(incomeInput, currencyCode) ?? 0;
    const primaryMonthly = normalizeMonthlyIncome(
      parsedPrimary,
      onboardingData.primaryPayFrequency,
      currencyCode,
    );
    const totalMonthlyIncome = calculateTotalMonthlyIncome(
      parsedPrimary,
      onboardingData.primaryPayFrequency,
      onboardingData.additionalIncomes,
      currencyCode,
    );

    const handleAddExtraIncome = () => {
      clearErrors();
      const nameTrimmed = extraIncomeName.trim();
      if (!nameTrimmed) {
        setLocalError('Enter a name for the additional income source (for example, Partner income).');
        return;
      }
      const parsedAmt = parseMoneyInput(extraIncomeAmount, currencyCode);
      if (parsedAmt === null || parsedAmt <= 0) {
        setLocalError('Enter an income amount greater than $0.');
        return;
      }
      const newSource: AdditionalIncomeSource = {
        id: Crypto.randomUUID(),
        name: nameTrimmed,
        amount: parsedAmt,
        frequency: extraIncomeFreq,
        monthlyAmount: normalizeMonthlyIncome(parsedAmt, extraIncomeFreq, currencyCode),
      };
      onUpdateOnboardingData({
        ...onboardingData,
        additionalIncomes: [...onboardingData.additionalIncomes, newSource],
      });
      setExtraIncomeName('');
      setExtraIncomeAmount('');
      setExtraIncomeFreq('monthly');
      setShowAddIncomeForm(false);
    };

    const handleRemoveExtraIncome = (id: string) => {
      clearErrors();
      onUpdateOnboardingData({
        ...onboardingData,
        additionalIncomes: onboardingData.additionalIncomes.filter(s => s.id !== id),
      });
    };

    const handleContinueIncome = () => {
      const check = validateIncomeStep(incomeInput, onboardingData.additionalIncomes, currencyCode);
      if (!check.valid) {
        setLocalError(check.error);
        return;
      }
      const monthly = normalizeMonthlyIncome(
        check.primaryAmount,
        onboardingData.primaryPayFrequency,
        currencyCode,
      );
      void persistAndMove(
        {
          primaryIncomeAmount: check.primaryAmount,
          primaryPayFrequency: onboardingData.primaryPayFrequency,
          primaryMonthlyIncome: monthly,
          additionalIncomes: onboardingData.additionalIncomes,
        },
        'onboard_3',
      );
    };

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={4}
          total={totalOnboardingSteps}
          onBack={() => {
            clearErrors();
            onChangeStage('signup_4');
          }}
        />
        <KeyboardAvoidingView
          style={styles.flex1}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView ref={stepScrollRef} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} contentContainerStyle={[styles.stepContent, Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.introBox}>
              <Text style={styles.introTitle} accessibilityRole="header">
                Let’s start with your income
              </Text>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 10 }}>
              <Text style={{ color: palette.text, flex: 1, fontWeight: '600' }}>Focus</Text>
              {TRACKING_MODE_OPTIONS.map(option => (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: trackingMode === option.value }}
                  onPress={() => {
                    clearErrors();
                    void setTrackingMode(option.value).catch(() => setLocalError('Unable to save focus mode.'));
                  }}
                  style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 9, borderWidth: 1, borderColor: trackingMode === option.value ? palette.brand : palette.border, backgroundColor: trackingMode === option.value ? palette.brand : palette.tint }}
                >
                  <Text style={{ color: trackingMode === option.value ? palette.onBrand : palette.text, fontWeight: trackingMode === option.value ? '700' : '600' }}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.fieldLabel}>
              {onboardingData.primaryPayFrequency === 'weekly'
                ? 'Weekly take-home income *'
                : onboardingData.primaryPayFrequency === 'biweekly'
                  ? 'Biweekly take-home income *'
                  : onboardingData.primaryPayFrequency === 'twice_monthly'
                    ? 'Twice-monthly take-home income *'
                    : 'Monthly take-home income *'}
            </Text>
            <View style={styles.bigFieldBox}>
              <Text style={styles.bigFieldPrefix}>{currencySymbol}</Text>
              <TextInput
                accessibilityLabel="Take-home income amount" accessibilityHint="Required"
                style={styles.bigFieldInput}
                keyboardType="decimal-pad"
                value={incomeInput}
                onChangeText={text => {
                  clearErrors();
                  setIncomeInput(prev => acceptMoneyEdit(prev, text, currencyCode));
                }}
                placeholder="0.00"
                placeholderTextColor={palette.muted}
              />
              <Text style={styles.fieldMutedUnit}>{currencyCode}</Text>
            </View>
            <Text style={styles.helpText}>
              {onboardingData.primaryPayFrequency === 'monthly'
                ? `Monthly equivalent: ${formatCurrency(primaryMonthly, currencyCode)}`
                : `${formatCurrency(parsedPrimary, currencyCode)} (${
                    PAY_FREQUENCY_OPTIONS.find(o => o.value === onboardingData.primaryPayFrequency)
                      ?.label ?? ''
                  }) = ${formatCurrency(primaryMonthly, currencyCode)} / month`}
            </Text>

            <Text style={styles.fieldLabel}>How often are you paid?</Text>
            <View style={styles.choiceGrid2}>
              {PAY_FREQUENCY_OPTIONS.slice(0, 2).map(opt => (
                <ChoiceButton
                  key={opt.value}
                  label={opt.label}
                  flex
                  selected={onboardingData.primaryPayFrequency === opt.value}
                  onPress={() => {
                    clearErrors();
                    onUpdateOnboardingData({
                      ...onboardingData,
                      primaryPayFrequency: opt.value,
                    });
                  }}
                />
              ))}
            </View>
            <View style={[styles.choiceGrid2, { marginTop: 8 }]}>
              {PAY_FREQUENCY_OPTIONS.slice(2, 4).map(opt => (
                <ChoiceButton
                  key={opt.value}
                  label={opt.label}
                  flex
                  selected={onboardingData.primaryPayFrequency === opt.value}
                  onPress={() => {
                    clearErrors();
                    onUpdateOnboardingData({
                      ...onboardingData,
                      primaryPayFrequency: opt.value,
                    });
                  }}
                />
              ))}
            </View>

            <Text style={styles.sectionTitle}>Other household income</Text>
            {onboardingData.additionalIncomes.map(source => (
              <View key={source.id} style={styles.addedItemCard}>
                <View style={styles.flex1}>
                  <Text style={styles.addedItemTitle}>{source.name}</Text>
                  <Text style={styles.addedItemSub}>
                    {`${formatCurrency(source.amount, currencyCode)} (${
                      PAY_FREQUENCY_OPTIONS.find(f => f.value === source.frequency)?.label ??
                      source.frequency
                    }) → ${formatCurrency(
                      normalizeMonthlyIncome(source.amount, source.frequency, currencyCode),
                      currencyCode,
                    )}/mo`}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${source.name}`}
                  onPress={() => handleRemoveExtraIncome(source.id)}
                >
                  <Text style={styles.removeActionText}>Remove</Text>
                </Pressable>
              </View>
            ))}

            {showAddIncomeForm ? (
              <View style={styles.inlineEditorCard}>
                <Text style={styles.inlineEditorTitle}>Add household income source</Text>
                <Text style={styles.fieldLabelSmall}>Source name *</Text>
                <TextInput
                  accessibilityLabel="Additional income source name" accessibilityHint="Required"
                  style={styles.textInputField}
                  value={extraIncomeName}
                  onChangeText={setExtraIncomeName}
                  placeholder="Partner salary or side income"
                  placeholderTextColor={palette.muted}
                />
                <Text style={styles.fieldLabelSmall}>Take-home amount *</Text>
                <TextInput
                  accessibilityLabel="Additional income amount" accessibilityHint="Required"
                  style={styles.textInputField}
                  keyboardType="decimal-pad"
                  value={extraIncomeAmount}
                  onChangeText={text => setExtraIncomeAmount(prev => acceptMoneyEdit(prev, text, currencyCode))}
                  placeholder="1500.00"
                  placeholderTextColor={palette.muted}
                />
                <Text style={styles.fieldLabelSmall}>Frequency</Text>
                <View style={styles.choiceGrid2}>
                  {PAY_FREQUENCY_OPTIONS.slice(0, 2).map(opt => (
                    <ChoiceButton
                      key={opt.value}
                      label={opt.label}
                      compact
                      flex
                      selected={extraIncomeFreq === opt.value}
                      onPress={() => setExtraIncomeFreq(opt.value)}
                    />
                  ))}
                </View>
                <View style={[styles.choiceGrid2, { marginTop: 6 }]}>
                  {PAY_FREQUENCY_OPTIONS.slice(2, 4).map(opt => (
                    <ChoiceButton
                      key={opt.value}
                      label={opt.label}
                      compact
                      flex
                      selected={extraIncomeFreq === opt.value}
                      onPress={() => setExtraIncomeFreq(opt.value)}
                    />
                  ))}
                </View>
                <View style={[styles.choiceGrid2, { marginTop: 12 }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Cancel adding income"
                    style={styles.subtleActionBtn}
                    onPress={() => setShowAddIncomeForm(false)}
                  >
                    <Text style={styles.subtleActionBtnText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Save income source"
                    style={styles.saveInlineBtn}
                    onPress={handleAddExtraIncome}
                  >
                    <Text style={styles.saveInlineBtnText}>Add income</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add another income source"
                style={styles.smallAddButton}
                onPress={() => {
                  clearErrors();
                  setShowAddIncomeForm(true);
                }}
              >
                <AppIcon name="add" size={18} color={palette.brand} />
                <Text style={styles.smallAddText}>Add another income source</Text>
              </Pressable>
            )}

            {onboardingData.additionalIncomes.length > 0 ? (
              <View style={styles.summaryRowBox}>
                <Text style={styles.summaryRowLabel}>Total monthly household income</Text>
                <Text style={styles.summaryRowValue}>
                  {formatCurrency(totalMonthlyIncome, currencyCode)}
                </Text>
              </View>
            ) : null}

            {!!localError ? (
              <Text style={styles.errorText} accessibilityRole="alert">
                {localError}
              </Text>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue"
            disabled={saving}
            style={[styles.primaryButton, saving && styles.disabledButton]}
            onPress={handleContinueIncome}
          >
            {saving ? (
              <ActivityIndicator color={palette.onBrand} />
            ) : (
              <Text style={styles.primaryButtonText}>Continue</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip income for now"
            disabled={saving}
            style={[styles.subtleActionBtn, { marginTop: 10 }, saving && styles.disabledButton]}
            onPress={() => {
              clearErrors();
              void persistAndMove(
                {
                  primaryIncomeAmount: 0,
                  primaryPayFrequency: onboardingData.primaryPayFrequency,
                  primaryMonthlyIncome: 0,
                  additionalIncomes: [],
                },
                'onboard_3',
              );
            }}
          >
            <Text style={styles.subtleActionBtnText}>Skip for now</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 08: ONBOARDING SETUP 2 OF 4 — ADD YOUR DEBTS (onboard_03.png)
  // ============================================================================
  if (stage === 'onboard_3') {
    const mortgageDebt = onboardingData.debts.find(d => d.category === 'Mortgage');
    const autoLoanDebt = onboardingData.debts.find(d => d.category === 'Auto loan');
    const otherDebts = onboardingData.debts.filter(
      d => d.category !== 'Mortgage' && d.category !== 'Auto loan',
    );

    const handleVehicleStatus = (status: VehicleOwnershipStatus) => {
      clearErrors();
      onUpdateOnboardingData({ ...onboardingData, vehicleStatus: status });
      if (status === 'Finance' && !autoLoanDebt) {
        openNewDebtEditor('Auto loan');
      }
    };

    const handleContinueDebts = () => {
      const err = validateDebtsStep(
        onboardingData.homeStatus,
        onboardingData.vehicleStatus,
        onboardingData.debts,
      );
      if (err) {
        setLocalError(err);
        return;
      }
      void persistAndMove(
        {
          homeStatus: onboardingData.homeStatus,
          vehicleStatus: onboardingData.vehicleStatus,
          debts: onboardingData.debts,
        },
        'onboard_4',
      );
    };

    const handleZeroDebtFinish = () => {
      const err = validateDebtsStep(
        onboardingData.homeStatus,
        onboardingData.vehicleStatus,
        onboardingData.debts,
        true,
      );
      if (err) {
        setLocalError(err);
        return;
      }
      clearErrors();
      if (trackingMode === 'all') {
        void persistAndMove(
          {
            homeStatus: onboardingData.homeStatus,
            vehicleStatus: onboardingData.vehicleStatus,
            debts: [],
          },
          'onboard_assets',
        );
        return;
      }
      void persistAndMove(
        {
          homeStatus: onboardingData.homeStatus,
          vehicleStatus: onboardingData.vehicleStatus,
          debts: [],
          onboardingCompleted: true,
          completedAt: new Date().toISOString(),
        },
        'home',
      );
    };

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={5}
          total={totalOnboardingSteps}
          onBack={() => {
            clearErrors();
            onChangeStage('onboard_1');
          }}
        />
        <KeyboardAvoidingView
          style={styles.flex1}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView ref={stepScrollRef} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} contentContainerStyle={[styles.stepContent, Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={[styles.introBox, styles.introCompact]}>
              <Text style={[styles.introTitle, styles.introTitleCompact]} accessibilityRole="header">
                Let’s add your debts
              </Text>
            </View>

            <Text style={styles.splitLabel}>Your home</Text>
            <View style={styles.splitGrid3}>
              {(['Own', 'Rent', 'Other'] as HomeOwnershipStatus[]).map(status => (
                <ChoiceButton
                  key={status}
                  label={status}
                  compact
                  flex
                  selected={onboardingData.homeStatus === status}
                  onPress={() => {
                    clearErrors();
                    onUpdateOnboardingData({ ...onboardingData, homeStatus: status });
                  }}
                />
              ))}
            </View>

            <Text style={[styles.splitLabel, { marginTop: 14 }]}>Your vehicle</Text>
            <View style={styles.splitGrid4}>
              {(['Finance', 'Lease', 'Own', 'None'] as VehicleOwnershipStatus[]).map(status => (
                <ChoiceButton
                  key={status}
                  label={status}
                  compact
                  flex
                  selected={onboardingData.vehicleStatus === status}
                  onPress={() => handleVehicleStatus(status)}
                />
              ))}
            </View>

            <Text style={styles.sectionTitle}>Accounts to add</Text>

            {/* Home / Mortgage Row */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Home mortgage — Balance, APR and payment"
              style={[styles.twoRowCard, Boolean(mortgageDebt) && styles.twoRowCardSelected]}
              onPress={() => openNewDebtEditor('Mortgage')}
            >
              <View style={styles.twoRowLeft}>
                {(() => {
                  const meta = DEBT_CATEGORY_META.Mortgage;
                  const badge = categoryBadgeColors(meta.color);
                  return (
                    <View style={[styles.iconCircle, { backgroundColor: badge.bg, borderWidth: 1, borderColor: badge.border }]}>
                      <AppIcon name={meta.icon} size={18} color={meta.color} />
                    </View>
                  );
                })()}
                <View style={styles.flex1}>
                  <Text style={styles.twoRowTitle}>Home / Mortgage</Text>
                  <Text style={styles.twoRowSub}>{mortgageDebt
                    ? `${mortgageDebt.name} · ${formatCurrency(mortgageDebt.balance, currencyCode)} · ${mortgageDebt.apr}% APR`
                    : 'Balance, APR & payment'}</Text>
                </View>
              </View>
              <View style={[styles.selectCircle, Boolean(mortgageDebt) && styles.selectCircleSelected]}>
                <AppIcon name={mortgageDebt ? 'check' : 'plus'} size={11} color={palette.onBrand} />
              </View>
            </Pressable>

            {/* Auto Loan Row */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Auto loan — Balance, APR and payment"
              style={[
                styles.twoRowCard,
                (onboardingData.vehicleStatus === 'Finance' || Boolean(autoLoanDebt)) &&
                  styles.twoRowCardSelected,
              ]}
              onPress={() => openNewDebtEditor('Auto loan')}
            >
              <View style={styles.twoRowLeft}>
                {(() => {
                  const meta = DEBT_CATEGORY_META['Auto loan'];
                  const badge = categoryBadgeColors(meta.color);
                  return (
                    <View style={[styles.iconCircle, { backgroundColor: badge.bg, borderWidth: 1, borderColor: badge.border }]}>
                      <AppIcon name={meta.icon} size={18} color={meta.color} />
                    </View>
                  );
                })()}
                <View style={styles.flex1}>
                  <Text style={styles.twoRowTitle}>Auto loan</Text>
                  <Text style={styles.twoRowSub}>
                    {autoLoanDebt
                      ? `${autoLoanDebt.name} · ${formatCurrency(autoLoanDebt.balance, currencyCode)} · ${autoLoanDebt.apr}% APR`
                      : 'Balance, APR & payment'}
                  </Text>
                </View>
              </View>
              <View
                style={[
                  styles.selectCircle,
                  (onboardingData.vehicleStatus === 'Finance' || Boolean(autoLoanDebt)) &&
                    styles.selectCircleSelected,
                ]}
              >
                <AppIcon
                  name={Boolean(autoLoanDebt) || onboardingData.vehicleStatus === 'Finance' ? 'check' : 'plus'}
                  size={11}
                  color={palette.onBrand}
                />
              </View>
            </Pressable>

            {/* Credit cards & other loans Row */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Credit cards and other loans — Add each account"
              style={[
                styles.twoRowCard,
                otherDebts.length > 0 && styles.twoRowCardSelected,
              ]}
              onPress={() => openNewDebtEditor('Credit card')}
            >
              <View style={styles.twoRowLeft}>
                {(() => {
                  const meta = DEBT_CATEGORY_META['Credit card'];
                  const badge = categoryBadgeColors(meta.color);
                  return (
                    <View style={[styles.iconCircle, { backgroundColor: badge.bg, borderWidth: 1, borderColor: badge.border }]}>
                      <AppIcon name={meta.icon} size={18} color={meta.color} />
                    </View>
                  );
                })()}
                <View style={styles.flex1}>
                  <Text style={styles.twoRowTitle}>Credit cards & other loans</Text>
                  <Text style={styles.twoRowSub}>
                    {otherDebts.length > 0
                      ? `${otherDebts.length} account${otherDebts.length === 1 ? '' : 's'} added`
                      : 'Cards, personal, student, medical'}
                  </Text>
                </View>
              </View>
              <AppIcon name="add" size={20} color={palette.brand} />
            </Pressable>

            {/* Inline Debt Form */}
            {showDebtForm ? (
              <View
                onLayout={e => {
                  debtFormYRef.current = e.nativeEvent.layout.y;
                }}
              >
                <OnboardingDebtFormCard
                  key={debtFormSeed.key}
                  initialDraft={debtFormSeed.draft}
                  editingDebtId={editingDebtId}
                  currencyCode={currencyCode}
                  currencySymbol={currencySymbol}
                  householdTimeZone={onboardingData.householdTimeZone}
                  saving={saving}
                  styles={styles}
                  mutedColor={palette.muted}
                  brandColor={palette.brand}
                  onBrandColor={palette.onBrand}
                  errorMessage={localError}
                  onCancel={() => {
                    clearErrors();
                    setShowDebtForm(false);
                    setEditingDebtId(null);
                    draftDebtIdRef.current = null;
                    draftDebtPaidTodayRef.current = {};
                  }}
                  onSave={handleSaveDebt}
                />
              </View>
            ) : null}

            {/* Added Debts List */}
            {onboardingData.debts.length > 0 ? (
              <View style={{ marginTop: 10 }}>
                <Text style={styles.sectionTitle}>
                  Added accounts ({onboardingData.debts.length})
                </Text>
                {onboardingData.debts.map(item => {
                  const meta = DEBT_CATEGORY_META[item.category] ?? DEBT_CATEGORY_META['Other loan'];
                  const badge = categoryBadgeColors(meta.color);
                  return (
                    <View key={item.id} style={styles.addedItemCard}>
                      <View style={[styles.iconCircle, { backgroundColor: badge.bg, borderWidth: 1, borderColor: badge.border }]}>
                        <AppIcon name={meta.icon} size={17} color={meta.color} />
                      </View>
                      <View style={styles.flex1}>
                        <Text style={styles.addedItemTitle}>
                          {`${item.name} · ${item.category}`}
                        </Text>
                        <Text style={styles.addedItemSub}>
                          {`${formatCurrency(item.balance, currencyCode)} · ${item.apr}% APR · ${formatCurrency(item.minimumPayment, currencyCode)}/mo${
                            item.dueDay ? ` · Due ${item.dueDay}` : ''
                          }`}
                        </Text>
                      </View>
                      <View style={styles.addedItemActions}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Edit ${item.name}`}
                          disabled={saving}
                          onPress={() => openEditDebtEditor(item)}
                        >
                          <Text style={styles.editActionText}>Edit</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${item.name}`}
                          disabled={saving}
                          onPress={() => void handleDeleteDebt(item.id)}
                        >
                          <Text style={[styles.removeActionText, saving && styles.disabledButton]}>Remove</Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : null}

            {!showDebtForm && !!localError ? (
              <Text style={styles.errorText} accessibilityRole="alert">
                {localError}
              </Text>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>

        {!showDebtForm ? (
          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continue"
              disabled={saving}
              style={[styles.primaryButton, saving && styles.disabledButton]}
              onPress={handleContinueDebts}
            >
              {saving ? (
                <ActivityIndicator color={palette.onBrand} />
              ) : (
                <Text style={styles.primaryButtonText}>Continue</Text>
              )}
            </Pressable>
            {onboardingData.debts.length === 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="I have no debts right now"
                disabled={saving}
                style={[styles.subtleActionBtn, { marginTop: 10 }, saving && styles.disabledButton]}
                onPress={handleZeroDebtFinish}
              >
                <Text style={styles.subtleActionBtnText}>I have no debts right now</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 09: ONBOARDING SETUP 3 OF 4 — PAYOFF STRATEGY (onboard_04.png)
  // ============================================================================
  if (stage === 'onboard_4') {
    const selectStrategy = (strategy: PayoffStrategy) => {
      clearErrors();
      onUpdateOnboardingData({ ...onboardingData, strategy });
    };

    const handleContinueStrategy = () => {
      const check = validateExtraPaymentInput(extraPaymentInput, currencyCode);
      if (!check.valid) {
        setLocalError(check.error);
        return;
      }
      void persistAndMove(
        {
          strategy: onboardingData.strategy,
          extraMonthlyPayment: check.extraMonthlyPayment,
        },
        trackingMode === 'all' ? 'onboard_assets' : 'onboard_5',
      );
    };

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={6}
          total={totalOnboardingSteps}
          onBack={() => {
            clearErrors();
            onChangeStage('onboard_3');
          }}
        />
        <KeyboardAvoidingView
          style={styles.flex1}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView ref={stepScrollRef} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} contentContainerStyle={[styles.stepContent, Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={[styles.introBox, styles.introCompact]}>
              <Text style={[styles.introTitle, styles.introTitleCompact]} accessibilityRole="header">
                Choose your payoff strategy
              </Text>
            </View>

            {/* Debt Snowball */}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: onboardingData.strategy === 'snowball' }}
              accessibilityLabel="Debt Snowball — Pay off the smallest balance first"
              style={[
                styles.twoRowCard,
                { padding: 14 },
                onboardingData.strategy === 'snowball' && styles.twoRowCardSelected,
              ]}
              onPress={() => selectStrategy('snowball')}
            >
              <View style={styles.twoRowLeft}>
                <View style={styles.iconCircle}>
                  <AppIcon name="snowball" size={18} color={palette.brand} />
                </View>
                <View style={styles.flex1}>
                  <Text style={styles.twoRowTitle}>Snowball</Text>
                  <Text style={styles.twoRowSub}>Pay off the smallest balance first</Text>
                </View>
              </View>
              <View
                style={[
                  styles.selectCircle,
                  onboardingData.strategy === 'snowball' && styles.selectCircleSelected,
                ]}
              >
                {onboardingData.strategy === 'snowball' ? (
                  <AppIcon name="check" size={11} color={palette.onBrand} />
                ) : null}
              </View>
            </Pressable>

            {/* Debt Avalanche */}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: onboardingData.strategy === 'avalanche' }}
              accessibilityLabel="Debt Avalanche — Target the highest interest rate"
              style={[
                styles.twoRowCard,
                { padding: 14 },
                onboardingData.strategy === 'avalanche' && styles.twoRowCardSelected,
              ]}
              onPress={() => selectStrategy('avalanche')}
            >
              <View style={styles.twoRowLeft}>
                <View style={styles.iconCircle}>
                  <AppIcon name="avalanche" size={18} color={palette.brand} />
                </View>
                <View style={styles.flex1}>
                  <Text style={styles.twoRowTitle}>Avalanche</Text>
                  <Text style={styles.twoRowSub}>Target the highest interest rate</Text>
                </View>
              </View>
              <View
                style={[
                  styles.selectCircle,
                  onboardingData.strategy === 'avalanche' && styles.selectCircleSelected,
                ]}
              >
                {onboardingData.strategy === 'avalanche' ? (
                  <AppIcon name="check" size={11} color={palette.onBrand} />
                ) : null}
              </View>
            </Pressable>

            <Text style={[styles.fieldLabel, { marginTop: 22 }]}>
              Estimated extra payment per month
            </Text>
            <View style={styles.bigFieldBox}>
              <Text style={styles.bigFieldPrefix}>{currencySymbol}</Text>
              <TextInput
                accessibilityLabel="Estimated extra payment per month"
                style={styles.bigFieldInput}
                keyboardType="decimal-pad"
                value={extraPaymentInput}
                onChangeText={text => {
                  clearErrors();
                  setExtraPaymentInput(prev => acceptMoneyEdit(prev, text, currencyCode));
                }}
                placeholder="150.00"
                placeholderTextColor={palette.muted}
              />
              <Text style={styles.fieldMutedUnit}>/ month</Text>
            </View>

            {payoffPlan && payoffPlan.payoffOrder.length > 0 ? (
              <View style={styles.visualPreviewCard}>
                <View style={styles.visualPreviewHeader}>
                  <View style={styles.visualPreviewTitleRow}>
                    <AppIcon
                      name={onboardingData.strategy === 'snowball' ? 'snowball' : 'avalanche'}
                      size={16}
                      color={palette.brand}
                    />
                    <Text style={styles.visualPreviewTitle}>
                      {onboardingData.strategy === 'snowball' ? 'Snowball Preview' : 'Avalanche Preview'}
                    </Text>
                  </View>
                  <View style={styles.estimatePill}>
                    <Text style={styles.estimatePillText}>ESTIMATE</Text>
                  </View>
                </View>

                <View style={styles.kpiTileCardFull}>
                  <Text style={styles.kpiTileLabel}>First Target</Text>
                  <View style={styles.kpiTargetRow}>
                    <Text style={[styles.kpiTileTitle, styles.flex1]}>
                      {payoffPlan.firstTarget?.name ?? '—'}
                    </Text>
                    <AmountText
                      value={`${formatCurrency(payoffPlan.firstTarget?.firstMonthPayment ?? 0, currencyCode)}/mo`}
                      style={[styles.kpiTileSubAmount, { color: palette.brand }]}
                    />
                  </View>
                </View>

                <View style={styles.kpiTileRow}>
                  <View style={styles.kpiTileCard}>
                    <Text style={styles.kpiTileLabel}>Monthly Plan</Text>
                    <AmountText
                      value={formatCurrency(payoffPlan.monthlyTotalPayment, currencyCode)}
                      style={[styles.kpiTileMainAmount, { color: palette.brand }]}
                    />
                    <Text style={styles.kpiTileSubText}>/ month</Text>
                  </View>

                  <View style={styles.kpiTileCard}>
                    <Text style={styles.kpiTileLabel}>Debt-Free</Text>
                    <Text numberOfLines={1} style={[styles.kpiTileTitle, { color: palette.posInk }]}>
                      {payoffPlan.monthsToPayoff === null
                        ? payoffPlan.debtFreeDateLabel
                        : homeDebtFreeEstimateDate(payoffPlan.debtFreeDateLabel)}
                    </Text>
                    <Text style={styles.kpiTileSubText}>
                      {payoffPlan.monthsToPayoff !== null ? `${payoffPlan.monthsToPayoff} mo` : '—'}
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}

            {!!localError ? (
              <Text style={styles.errorText} accessibilityRole="alert">
                {localError}
              </Text>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue"
            disabled={saving}
            style={[styles.primaryButton, saving && styles.disabledButton]}
            onPress={handleContinueStrategy}
          >
            {saving ? (
              <ActivityIndicator color={palette.onBrand} />
            ) : (
              <Text style={styles.primaryButtonText}>Continue</Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 9B: ONBOARDING ASSETS & SAVINGS GOALS
  // ============================================================================
  if (stage === 'onboard_assets') {
    const assetsStepNumber = 7;
    const handleContinueAssets = () => {
      clearErrors();
      void persistAndMove({}, 'onboard_5');
    };

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={assetsStepNumber}
          total={totalOnboardingSteps}
          onBack={() => {
            clearErrors();
            onChangeStage('onboard_4');
          }}
        />
        <KeyboardAvoidingView
          style={styles.flex1}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            ref={stepScrollRef}
            automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
            contentContainerStyle={[
              styles.stepContent,
              Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <OnboardingAssetsStep
              cashAccounts={cashAccounts}
              savingsGoals={savingsGoals}
              currencyCode={currencyCode}
              currencySymbol={currencySymbol}
              saving={saving}
              onUpsertCashAccount={handleUpsertCashAccount}
              onDeleteCashAccount={handleDeleteCashAccount}
              onUpsertSavingsGoal={handleUpsertSavingsGoal}
              onDeleteSavingsGoal={handleDeleteSavingsGoal}
              onFormOpenChange={setAssetsFormOpen}
            />
            {!!localError ? (
              <Text style={styles.errorText} accessibilityRole="alert">
                {localError}
              </Text>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>

        {!assetsFormOpen ? (
          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continue"
              disabled={saving}
              style={[styles.primaryButton, saving && styles.disabledButton]}
              onPress={handleContinueAssets}
            >
              {saving ? (
                <ActivityIndicator color={palette.onBrand} />
              ) : (
                <Text style={styles.primaryButtonText}>Continue</Text>
              )}
            </Pressable>
            {cashAccounts.length === 0 && savingsGoals.length === 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Skip cash and goals"
                disabled={saving}
                style={[styles.subtleActionBtn, { marginTop: 10 }, saving && styles.disabledButton]}
                onPress={handleContinueAssets}
              >
                <Text style={styles.subtleActionBtnText}>Skip for now</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN 10: ONBOARDING COMPLETE
  // ============================================================================
  if (stage === 'onboard_5') {
    const completeOnboarding = () => {
      if (savingRef.current) return;
      clearErrors();
      void persistAndMove(
        {
          onboardingCompleted: true,
          completedAt: new Date().toISOString(),
          notifications: {
            ...onboardingData.notifications,
            permissionRequested: false,
            osPermissionStatus: 'unavailable',
          },
        },
        'home',
      );
    };

    const totalMonthlyIncome = calculateTotalMonthlyIncome(
      onboardingData.primaryIncomeAmount,
      onboardingData.primaryPayFrequency,
      onboardingData.additionalIncomes,
      currencyCode,
    );
    const totalCashAssets = cashAccounts.reduce(
      (sum, acc) => sum + (Number.isFinite(acc.balance) ? acc.balance : 0),
      0,
    );
    const totalGoalSaved = savingsGoals.reduce((sum, g) => sum + Math.max(0, g.savedAmount), 0);
    const hasCashOrGoals = cashAccounts.length > 0 || savingsGoals.length > 0;
    const showAssetsLaunchpad = trackingMode === 'all' && (!payoffPlan || payoffPlan.payoffOrder.length === 0);
    const strategyLabel = onboardingData.strategy === 'avalanche' ? 'Avalanche' : 'Snowball';
    const ctaLabel = showAssetsLaunchpad ? 'Go to Dashboard' : 'Start My Plan';

    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.canvas }]} edges={['top', 'bottom', 'left', 'right']}>
        <ProgressHeader
          label="Step"
          step={totalOnboardingSteps}
          total={totalOnboardingSteps}
          onBack={() => {
            clearErrors();
            onChangeStage(trackingMode === 'debt' ? 'onboard_4' : 'onboard_assets');
          }}
        />
        <ScrollView
          ref={stepScrollRef}
          contentContainerStyle={[
            styles.stepContent,
            Platform.OS === 'android' && keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.introBox, styles.introCompact]}>
            <Text style={[styles.introTitle, styles.introTitleCompact]} accessibilityRole="header">
              {showAssetsLaunchpad ? 'Your setup is ready' : 'Your payoff plan is ready'}
            </Text>
          </View>

          {showAssetsLaunchpad ? (
            <View style={{ gap: 12 }}>
              <View style={[styles.heroLaunchCard, { backgroundColor: palette.hero, borderColor: palette.homeBorder }]}>
                <HeroGradient home borderRadius={20} />
                <View style={styles.heroTopRow}>
                  <View style={[styles.heroPill, { backgroundColor: palette.homePillBg, borderColor: palette.homeBorder }]}>
                    <AppIcon name="brandRise" size={13} color={palette.homeInk} />
                    <Text style={[styles.heroPillText, { color: palette.homeInk }]}>
                      All Focus
                    </Text>
                  </View>
                  <Text style={[styles.heroOverline, { color: palette.homeSecondary }]}>READY</Text>
                </View>

                <Text style={[styles.heroSubLabel, { color: palette.homeSecondary }]}>
                  {totalCashAssets > 0 ? 'Total Cash & Assets' : 'Monthly Income'}
                </Text>
                <AmountText
                  value={formatCurrency(totalCashAssets > 0 ? totalCashAssets : totalMonthlyIncome, currencyCode)}
                  style={[styles.heroBigAmount, { color: palette.homeInk }]}
                />

                <View style={styles.heroPillsWrap}>
                  <View style={[styles.heroStatPill, { backgroundColor: palette.homePillBg, borderColor: palette.homeBorder }]}>
                    <Text style={[styles.heroStatLabel, { color: palette.homeSecondary }]}>Monthly Income</Text>
                    <AmountText
                      value={`${formatCurrency(totalMonthlyIncome, currencyCode)}/mo`}
                      style={[styles.heroStatValue, { color: palette.homeInk }]}
                    />
                  </View>
                  <View style={[styles.heroStatPill, { backgroundColor: palette.homePillBg, borderColor: palette.homeBorder }]}>
                    <Text style={[styles.heroStatLabel, { color: palette.homeSecondary }]}>Savings Goals</Text>
                    <Text style={[styles.heroStatValue, { color: palette.homeInk }]}>
                      {`${savingsGoals.length}`}
                    </Text>
                  </View>
                </View>
              </View>

              {hasCashOrGoals ? (
                <View style={styles.assetsStripCard}>
                  <View style={styles.assetsStripTile}>
                    <View style={styles.assetsStripHeader}>
                      <AppIcon name="cash" size={15} color={palette.posInk} />
                      <Text style={styles.assetsStripLabel}>Cash Accounts</Text>
                    </View>
                    <Text style={styles.assetsStripCount}>{`${cashAccounts.length}`}</Text>
                    <AmountText
                      value={formatCurrency(totalCashAssets, currencyCode)}
                      style={[styles.assetsStripAmount, { color: palette.posInk }]}
                    />
                  </View>
                  <View style={styles.assetsStripDivider} />
                  <View style={styles.assetsStripTile}>
                    <View style={styles.assetsStripHeader}>
                      <AppIcon name="flag" size={15} color={palette.brand} />
                      <Text style={styles.assetsStripLabel}>Goals Saved</Text>
                    </View>
                    <Text style={styles.assetsStripCount}>{`${savingsGoals.length}`}</Text>
                    <AmountText
                      value={formatCurrency(totalGoalSaved, currencyCode)}
                      style={[styles.assetsStripAmount, { color: palette.brand }]}
                    />
                  </View>
                </View>
              ) : null}
            </View>
          ) : payoffPlan && strategyComparison ? (
            <View style={{ gap: 12 }}>
              <View
                accessibilityLabel="Payoff Plan Summary"
                style={[styles.heroLaunchCard, { backgroundColor: palette.hero, borderColor: palette.homeBorder }]}
              >
                <HeroGradient home borderRadius={20} />
                <View style={styles.heroTopRow}>
                  <View style={[styles.heroPill, { backgroundColor: palette.homePillBg, borderColor: palette.homeBorder }]}>
                    <AppIcon
                      name={onboardingData.strategy === 'avalanche' ? 'avalanche' : 'snowball'}
                      size={13}
                      color={palette.homeInk}
                    />
                    <Text style={[styles.heroPillText, { color: palette.homeInk }]} numberOfLines={1}>
                      {`${strategyLabel} Plan`}
                    </Text>
                  </View>
                  <View style={[styles.heroMonthsBadge, { backgroundColor: palette.homePillBg, borderColor: palette.homeBorder }]}>
                    <Text style={[styles.heroMonthsText, { color: palette.homeInk }]}>
                      {payoffPlan.monthsToPayoff !== null ? `${payoffPlan.monthsToPayoff} mo` : '—'}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.heroSubLabel, { color: palette.homeSecondary }]}>Debt-Free Date</Text>
                <Text style={[styles.heroBigDate, { color: palette.homeInk }]} numberOfLines={2}>
                  {payoffPlan.monthsToPayoff === null
                    ? payoffPlan.debtFreeDateLabel
                    : homeDebtFreeEstimateDate(payoffPlan.debtFreeDateLabel)}
                </Text>

                <View style={styles.heroPillsWrap}>
                  <View style={[styles.heroStatPill, { backgroundColor: palette.homePillBg, borderColor: palette.homeBorder }]}>
                    <Text style={[styles.heroStatLabel, { color: palette.homeSecondary }]}>Monthly Plan</Text>
                    <AmountText
                      value={`${formatCurrency(payoffPlan.monthlyTotalPayment, currencyCode)}/mo`}
                      style={[styles.heroStatValue, { color: palette.homeInk }]}
                    />
                  </View>
                  {strategyComparison.interestSavedVsMinimums !== null && strategyComparison.interestSavedVsMinimums > 0 ? (
                    <View style={[styles.heroStatPill, { backgroundColor: palette.homePillBg, borderColor: palette.homeBorder }]}>
                      <Text style={[styles.heroStatLabel, { color: palette.homeSecondary }]}>Interest Saved</Text>
                      <AmountText
                        value={formatCurrency(strategyComparison.interestSavedVsMinimums, currencyCode)}
                        style={[styles.heroStatValue, { color: palette.homeInk }]}
                      />
                    </View>
                  ) : null}
                  {strategyComparison.monthsSavedVsMinimums !== null && strategyComparison.monthsSavedVsMinimums > 0 ? (
                    <View style={[styles.heroStatPill, { backgroundColor: palette.homePillBg, borderColor: palette.homeBorder }]}>
                      <Text style={[styles.heroStatLabel, { color: palette.homeSecondary }]}>Faster Payoff</Text>
                      <Text style={[styles.heroStatValue, { color: palette.homeInk }]}>
                        {`${strategyComparison.monthsSavedVsMinimums} mo`}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {trackingMode === 'all' && hasCashOrGoals ? (
                <View style={styles.assetsStripCard}>
                  <View style={styles.assetsStripTile}>
                    <View style={styles.assetsStripHeader}>
                      <AppIcon name="cash" size={15} color={palette.posInk} />
                      <Text style={styles.assetsStripLabel}>{`Cash (${cashAccounts.length})`}</Text>
                    </View>
                    <AmountText
                      value={formatCurrency(totalCashAssets, currencyCode)}
                      style={[styles.assetsStripAmount, { color: palette.posInk }]}
                    />
                  </View>
                  <View style={styles.assetsStripDivider} />
                  <View style={styles.assetsStripTile}>
                    <View style={styles.assetsStripHeader}>
                      <AppIcon name="flag" size={15} color={palette.brand} />
                      <Text style={styles.assetsStripLabel}>{`Goals (${savingsGoals.length})`}</Text>
                    </View>
                    <AmountText
                      value={formatCurrency(totalGoalSaved, currencyCode)}
                      style={[styles.assetsStripAmount, { color: palette.brand }]}
                    />
                  </View>
                </View>
              ) : null}

              {payoffPlan.payoffOrder.length > 1 ? (
                <View style={styles.comparisonContainer}>
                  <View style={styles.comparisonHeader}>
                    <Text style={styles.comparisonTitle}>Snowball vs. Avalanche</Text>
                    {strategyComparison.avalancheInterestSavingsVsSnowball !== null && strategyComparison.avalancheInterestSavingsVsSnowball > 0 ? (
                      <View style={styles.estimatePill}>
                        <Text style={styles.estimatePillText}>
                          {`Avalanche saves ${formatCurrency(strategyComparison.avalancheInterestSavingsVsSnowball, currencyCode)}`}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.comparisonRow}>
                    {(['snowball', 'avalanche'] as const).map(method => {
                      const plan = method === 'snowball' ? strategyComparison.snowball : strategyComparison.avalanche;
                      const isSelected = onboardingData.strategy === method;
                      return (
                        <View
                          key={method}
                          style={[
                            styles.comparisonCard,
                            isSelected && styles.comparisonCardSelected,
                          ]}
                        >
                          <View style={styles.comparisonCardTop}>
                            <View style={styles.comparisonMethodRow}>
                              <AppIcon
                                name={method}
                                size={15}
                                color={isSelected ? palette.brand : palette.muted}
                              />
                              <Text style={styles.comparisonMethodName}>
                                {method === 'snowball' ? 'Snowball' : 'Avalanche'}
                              </Text>
                            </View>
                            {isSelected ? (
                              <View style={styles.comparisonCheckBadge}>
                                <AppIcon name="check" size={10} color={palette.onBrand} />
                              </View>
                            ) : null}
                          </View>

                          <Text numberOfLines={1} style={styles.comparisonDate}>
                            {plan.monthsToPayoff === null
                              ? plan.debtFreeDateLabel
                              : homeDebtFreeEstimateDate(plan.debtFreeDateLabel)}
                          </Text>
                          <Text style={styles.comparisonMonths}>
                            {plan.monthsToPayoff !== null ? `${plan.monthsToPayoff} mo` : '—'}
                          </Text>
                          <View style={styles.comparisonInterestRow}>
                            <AmountText
                              value={formatCurrency(plan.totalInterest, currencyCode)}
                              style={styles.comparisonInterestAmt}
                            />
                            <Text style={styles.comparisonInterestLabel}>interest</Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}

          {!!localError ? <Text style={styles.errorText} accessibilityRole="alert">{localError}</Text> : null}
        </ScrollView>
        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ctaLabel}
            disabled={saving}
            style={[styles.primaryButton, saving && styles.disabledButton]}
            onPress={completeOnboarding}
          >
            {saving ? <ActivityIndicator color={palette.onBrand} /> : <Text style={styles.primaryButtonText}>{ctaLabel}</Text>}
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }
  // ============================================================================
  // SCREEN 11: HOME DASHBOARD (stage === 'home')
  // ============================================================================
  return (
    <>
    <HomeScreen
      session={session}
      onboardingData={onboardingData}
      householdSummaries={householdSummaries}
      onSwitchHousehold={onSwitchHousehold}
      onRefreshHouseholdContexts={onRefreshHouseholdContexts}
      onAcceptHouseholdInvite={onAcceptHouseholdInvite}
      onUpdateOnboardingData={onUpdateOnboardingData}
      transactions={transactions}
      recurringBills={recurringBills}
      reconciliationAnchors={reconciliationAnchors}
      cashAccounts={cashAccounts}
      savingsGoals={savingsGoals}
      currencyCode={currencyCode}
      currencySymbol={currencySymbol}
      onSignOut={onSignOut}
      onDeleteAccount={onDeleteAccount}
      accountDeletionEnabled={accountDeletionEnabled}
      onChangeStage={onChangeStage}
      onAddTransaction={handleAddTransaction}
      onUpdateTransaction={handleUpdateTransaction}
      onDeleteTransaction={handleDeleteTransaction}
      onRecordBillPayment={handleRecordBillPayment}
      onConfirmAnnualFee={handleConfirmAnnualFee}
      onReconcileDebt={handleReconcileDebt}
      onAddRecurringBill={handleAddRecurringBill}
      onDeleteRecurringBill={handleDeleteRecurringBill}
      onSaveObligationSchedule={handleSaveObligationSchedule}
      onUpsertCashAccount={handleUpsertCashAccount}
      onDeleteCashAccount={handleDeleteCashAccount}
      onReconcileCashAccount={handleReconcileCashAccount}
      onUpsertSavingsGoal={handleUpsertSavingsGoal}
      onDeleteSavingsGoal={handleDeleteSavingsGoal}
      onUpdateTransactions={setTransactions}
      onUpdateRecurringBills={setRecurringBills}
      onUpdateReconciliationAnchors={setReconciliationAnchors}
      onUpdateCashAccounts={setCashAccounts}
      onUpdateSavingsGoals={setSavingsGoals}
      authBusy={authBusy}
      onReload={handleReloadAppData}
      reloading={reloading}
      financeRecordsVerified={financeRecordsVerified}
      reloadFeedback={reloadFeedback}
      householdMemberCount={householdMemberCount}
      onAppLockConfigChange={onAppLockConfigChange}
      pendingAddExpenseNonce={pendingAddExpenseNonce}
      onConsumePendingAddExpense={onConsumePendingAddExpense}
      v5Snapshot={v5Snapshot}
      v5Status={v5Status}
      onSavePromoShieldEntry={handleSavePromoShieldEntry}
      onSaveMonthlyFollowThrough={handleSaveMonthlyFollowThrough}
      onSavePrimaryIncomeWithPayday={handleSavePrimaryIncomeWithPayday}
    />
    {scopeKey && foregroundMilestone && foregroundMilestone.scope.userId === session?.user.id && foregroundMilestone.scope.householdId === onboardingData.householdId ? (
      <ForegroundMilestoneBanner milestone={foregroundMilestone.milestone} onDismiss={() => { milestoneShownRef.current = false; setForegroundMilestone(null); }} />
    ) : null}
    </>
  );
}

type OnboardingDebtDraft = {
  category: DebtCategory;
  name: string;
  balance: string;
  originalBalance: string;
  apr: string;
  minimum: string;
  dueDay: string;
  creditLimit: string;
};

const OnboardingDebtFormCard = memo(function OnboardingDebtFormCard({
  initialDraft,
  editingDebtId,
  currencyCode,
  currencySymbol,
  householdTimeZone,
  saving,
  styles,
  mutedColor,
  brandColor,
  onBrandColor,
  errorMessage,
  onCancel,
  onSave,
}: {
  initialDraft: OnboardingDebtDraft;
  editingDebtId: string | null;
  currencyCode: string;
  currencySymbol: string;
  householdTimeZone?: string;
  saving: boolean;
  styles: ReturnType<typeof createStyles>;
  mutedColor: string;
  brandColor: string;
  onBrandColor: string;
  errorMessage?: string;
  onCancel: () => void;
  onSave: (draft: OnboardingDebtDraft) => Promise<void>;
}) {
  const [debtCategory, setDebtCategory] = useState<DebtCategory>(initialDraft.category);
  const [debtName, setDebtName] = useState(initialDraft.name);
  const [debtBalance, setDebtBalance] = useState(initialDraft.balance);
  const [debtOriginalBalance, setDebtOriginalBalance] = useState(initialDraft.originalBalance);
  const [debtApr, setDebtApr] = useState(initialDraft.apr);
  const [debtMinimum, setDebtMinimum] = useState(initialDraft.minimum);
  const [debtDueDay, setDebtDueDay] = useState(initialDraft.dueDay);
  const [debtCreditLimit, setDebtCreditLimit] = useState(initialDraft.creditLimit);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const busy = saving || submitting;
  const dueDayRequired = debtCategory === 'Mortgage' || debtCategory === 'Auto loan';

  const handleSubmit = () => {
    if (busy || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    void onSave({
      category: debtCategory,
      name: debtName,
      balance: debtBalance,
      originalBalance: debtOriginalBalance,
      apr: debtApr,
      minimum: debtMinimum,
      dueDay: debtDueDay,
      creditLimit: debtCreditLimit,
    }).finally(() => {
      submittingRef.current = false;
      setSubmitting(false);
    });
  };

  return (
    <View style={styles.inlineEditorCard}>
      <Text style={styles.inlineEditorTitle}>
        {editingDebtId ? 'Edit debt account' : `Add ${debtCategory}`}
      </Text>

      <SelectDropdown
        label="Account category *"
        sheetTitle="Select Debt Category"
        value={debtCategory}
        options={DEBT_CATEGORY_DROPDOWN_OPTIONS}
        onSelect={setDebtCategory}
      />

      <Text style={styles.fieldLabelSmall}>Debt name *</Text>
      <TextInput
        accessibilityLabel="Debt name" accessibilityHint="Required"
        style={styles.textInputField}
        value={debtName}
        onChangeText={setDebtName}
        placeholder="e.g., Chase Freedom, Auto Loan"
        placeholderTextColor={mutedColor}
      />

      <View style={styles.choiceGrid2}>
        <View style={styles.flex1}>
          <Text style={styles.fieldLabelSmall}>Current balance ({currencySymbol}) *</Text>
          <TextInput
            accessibilityLabel="Current balance" accessibilityHint="Required"
            style={styles.textInputField}
            keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "numeric"}
            value={debtBalance}
            onChangeText={text => setDebtBalance(prev => acceptMoneyEdit(prev, text, currencyCode, true))}
            placeholder="4200.00"
            placeholderTextColor={mutedColor}
          />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.fieldLabelSmall}>APR (%) *</Text>
          <TextInput
            accessibilityLabel="APR percentage" accessibilityHint="Required"
            style={styles.textInputField}
            keyboardType="decimal-pad"
            value={debtApr}
            onChangeText={text => setDebtApr(prev => acceptAprEdit(prev, text))}
            placeholder="19.99"
            placeholderTextColor={mutedColor}
          />
        </View>
      </View>

      <View style={styles.choiceGrid2}>
        <View style={styles.flex1}>
          <Text style={styles.fieldLabelSmall}>Minimum payment ({currencySymbol}/mo) *</Text>
          <TextInput
            accessibilityLabel="Minimum monthly payment" accessibilityHint="Required"
            style={styles.textInputField}
            keyboardType="decimal-pad"
            value={debtMinimum}
            onChangeText={text => setDebtMinimum(prev => acceptMoneyEdit(prev, text, currencyCode))}
            placeholder="125.00"
            placeholderTextColor={mutedColor}
          />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.fieldLabelSmall}>
            {dueDayRequired ? 'Due date (1–31) *' : 'Due date (1–31, optional)'}
          </Text>
          <TextInput
            accessibilityLabel="Due date of month"
            accessibilityHint={dueDayRequired ? 'Required' : undefined}
            style={styles.textInputField}
            keyboardType="number-pad"
            value={debtDueDay}
            onChangeText={setDebtDueDay}
            placeholder="15"
            placeholderTextColor={mutedColor}
          />
        </View>
      </View>

      {!editingDebtId && Number.isInteger(Number(debtDueDay)) && Number(debtDueDay) >= 1 && Number(debtDueDay) <= 31 ? (
        <Text style={styles.fieldLabelSmall}>{`First due date: ${obligationFirstDueDate(Number(debtDueDay), currentHouseholdDate(householdTimeZone), currencyCode)}`}</Text>
      ) : null}

      <Text style={styles.fieldLabelSmall}>
        Original balance ({currencySymbol}, optional)
      </Text>
      <TextInput
        accessibilityLabel="Original balance"
        style={styles.textInputField}
        keyboardType="decimal-pad"
        value={debtOriginalBalance}
        onChangeText={text => setDebtOriginalBalance(prev => acceptMoneyEdit(prev, text, currencyCode))}
        placeholder="25000.00"
        placeholderTextColor={mutedColor}
      />

      {debtCategory === 'Credit card' ? (
        <>
          <Text style={styles.fieldLabelSmall}>Credit limit ({currencySymbol}, optional)</Text>
          <TextInput
            accessibilityLabel="Credit limit"
            style={styles.textInputField}
            keyboardType="decimal-pad"
            value={debtCreditLimit}
            onChangeText={text => setDebtCreditLimit(prev => acceptMoneyEdit(prev, text, currencyCode))}
            placeholder="10000.00"
            placeholderTextColor={mutedColor}
          />
        </>
      ) : null}

      {!!errorMessage ? (
        <Text style={[styles.errorText, { marginTop: 10, marginBottom: 0 }]} accessibilityRole="alert">
          {errorMessage}
        </Text>
      ) : null}

      <View style={[styles.choiceGrid2, { marginTop: 14 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel debt form"
          disabled={busy}
          style={[styles.subtleActionBtn, busy && styles.disabledButton]}
          onPress={onCancel}
        >
          <Text style={styles.subtleActionBtnText}>Cancel</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save debt account"
          disabled={busy}
          style={[styles.saveInlineBtn, { backgroundColor: brandColor }, busy && styles.disabledButton]}
          onPress={handleSubmit}
        >
          {busy ? (
            <ActivityIndicator color={onBrandColor} size="small" />
          ) : (
            <Text style={[styles.saveInlineBtnText, { color: onBrandColor }]}>Save debt</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
});

const createStyles = (palette: AppearancePalette) => StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: palette.canvas,
  },
  flex1: {
    flex: 1,
  },
  centered: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  spacer: {
    flex: 1,
    minHeight: 16,
  },
  textCenter: {
    textAlign: 'center',
  },
  // Top Bar & Segmented Progress
  topBar: {
    height: 74,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    paddingHorizontal: 24,
  },
  backButton: {
    position: 'absolute',
    left: 22,
    top: 18,
    width: 36,
    height: 36,
    justifyContent: 'center',
  },
  stepText: {
    fontSize: 14,
    fontWeight: '600',
    color: palette.text,
    letterSpacing: 0.1,
  },
  progressRow: {
    position: 'absolute',
    bottom: 2,
    left: 26,
    right: 26,
    height: 3,
    flexDirection: 'row',
    gap: 4,
  },
  progressSegment: {
    flex: 1,
    height: 3,
    borderRadius: 5,
    backgroundColor: palette.raised,
  },
  progressSegmentDone: {
    backgroundColor: palette.brand,
  },
  // Welcome Screen
  welcomeScroll: {
    flexGrow: 1,
    paddingBottom: 12,
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 28,
    paddingTop: 20,
  },
  logoBrand: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  brandMark: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: palette.raised,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 7,
  },
  logoText: {
    fontSize: 22,
    fontWeight: '800',
    color: palette.text,
    letterSpacing: -0.8,
  },
  logoTextAccent: {
    color: palette.muted,
  },
  topSignInLink: {
    color: palette.muted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  heroSection: {
    height: 280,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginTop: 8,
  },
  orbitContainer: {
    width: 164,
    height: 164,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  orbitBase: {
    position: 'absolute',
    width: 160,
    height: 160,
    borderRadius: 80,
    borderWidth: 16,
    borderColor: palette.border,
  },
  orbitArcTeal: {
    position: 'absolute',
    width: 160,
    height: 160,
    borderRadius: 80,
    borderWidth: 16,
    borderColor: 'transparent',
    borderTopColor: palette.border,
    borderRightColor: palette.border,
    transform: [{ rotate: '-28deg' }],
  },
  orbitArcTerracotta: {
    position: 'absolute',
    width: 160,
    height: 160,
    borderRadius: 80,
    borderWidth: 16,
    borderColor: 'transparent',
    borderBottomColor: palette.border,
    transform: [{ rotate: '-28deg' }],
  },
  orbitCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  heroBigText: {
    fontSize: 33,
    fontWeight: '800',
    color: palette.text,
    letterSpacing: -1,
  },
  heroMiniText: {
    fontSize: 11,
    color: palette.muted,
    marginTop: 2,
    textAlign: 'center',
  },
  floatingCard: {
    position: 'absolute',
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    zIndex: 2,
  },
  floatingCardLeft: {
    left: 24,
    top: 46,
  },
  floatingCardRight: {
    right: 18,
    bottom: 34,
  },
  floatingCardLabel: {
    fontSize: 11,
    color: palette.text,
  },
  floatingCardValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
  },
  floatingCardValue: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.muted,
    marginTop: 3,
  },
  welcomeCopy: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: 6,
  },
  badgeSmall: {
    backgroundColor: palette.surface,
    borderRadius: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginBottom: 16,
  },
  badgeSmallText: {
    fontSize: 10,
    fontWeight: '800',
    color: palette.muted,
    letterSpacing: 0.7,
  },
  welcomeTitle: {
    fontSize: 29,
    lineHeight: 34,
    fontWeight: '800',
    color: palette.text,
    textAlign: 'center',
    letterSpacing: -0.8,
    marginBottom: 12,
  },
  welcomeSubtitle: {
    fontSize: 14,
    lineHeight: 21,
    color: palette.muted,
    textAlign: 'center',
    maxWidth: 310,
  },
  // Step Content & Intro
  stepContent: {
    paddingHorizontal: 25,
    paddingTop: 22,
    paddingBottom: 24,
  },
  introBox: {
    alignItems: 'center',
    paddingTop: 6,
    paddingBottom: 22,
  },
  introCompact: {
    paddingTop: 2,
    paddingBottom: 18,
  },
  introTitle: {
    fontSize: 23,
    lineHeight: 29,
    fontWeight: '700',
    color: palette.text,
    textAlign: 'center',
    letterSpacing: -0.5,
    marginBottom: 11,
    alignSelf: 'stretch',
  },
  introTitleCompact: {
    fontSize: 22,
  },
  introSubtitle: {
    fontSize: 14,
    lineHeight: 21,
    color: palette.muted,
    textAlign: 'center',
    maxWidth: 310,
    alignSelf: 'stretch',
  },
  // Buttons & Footer
  footer: {
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 42,
    borderTopWidth: 1,
    borderTopColor: palette.border,
    backgroundColor: palette.canvas,
  },
  primaryButton: {
    minHeight: 51,
    borderRadius: 9,
    backgroundColor: palette.brand,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  primaryButtonHot: {
    backgroundColor: palette.brand,
  },
  primaryButtonText: {
    color: palette.onBrand,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  disabledButton: {
    opacity: 0.55,
  },
  footerInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 13,
  },
  footerNoteText: {
    fontSize: 11,
    color: palette.muted,
    textAlign: 'center',
    lineHeight: 16,
    marginTop: 11,
  },
  linkText: {
    fontSize: 12,
    color: palette.muted,
    fontWeight: '700',
  },
  inlineLinkWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legalNote: {
    fontSize: 11,
    color: palette.brand,
    textAlign: 'center',
    marginTop: 14,
  },
  // Provider buttons (Step 1 of 4)
  providerButton: {
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 11,
    marginBottom: 9,
    backgroundColor: palette.surface,
    paddingHorizontal: 14,
  },
  providerButtonConnected: {
    borderColor: palette.border,
    backgroundColor: palette.surface,
  },
  providerButtonPassive: {
    opacity: 0.85,
  },
  providerButtonText: {
    color: palette.text,
    fontSize: 13,
    fontWeight: '700',
  },
  googleLetterIcon: {
    fontSize: 17,
    fontWeight: '800',
    color: palette.muted,
  },
  appleMarkBox: {
    width: 18,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appleMarkLeaf: {
    width: 5,
    height: 5,
    backgroundColor: palette.text,
    borderTopLeftRadius: 5,
    borderBottomRightRadius: 5,
    marginLeft: 2,
    marginBottom: 1,
    transform: [{ rotate: '15deg' }],
  },
  appleMarkBody: {
    width: 15,
    height: 13,
    flexDirection: 'row',
    justifyContent: 'center',
    position: 'relative',
  },
  appleMarkLobeLeft: {
    width: 9,
    height: 13,
    backgroundColor: palette.text,
    borderRadius: 6,
    marginRight: -2,
  },
  appleMarkLobeRight: {
    width: 9,
    height: 13,
    backgroundColor: palette.text,
    borderRadius: 6,
  },
  appleMarkBite: {
    position: 'absolute',
    right: -2,
    top: 3,
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: palette.surface,
  },
  appleNativeButton: {
    width: '100%',
    height: 46,
    marginBottom: 9,
  },
  hlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 17,
  },
  hlineBar: {
    flex: 1,
    height: 1,
    backgroundColor: palette.raised,
  },
  hlineLabel: {
    color: palette.brand,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  // Choices & Grids
  choice: {
    minHeight: 43,
    width: '100%',
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    backgroundColor: palette.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: 12,
    marginBottom: 8,
    position: 'relative',
  },
  choiceCompact: {
    minHeight: 36,
    paddingVertical: 7,
    paddingHorizontal: 8,
    marginBottom: 0,
  },
  choiceFlex: {
    flex: 1,
    width: undefined,
    marginBottom: 0,
  },
  choicePill: {
    width: undefined,
    paddingHorizontal: 14,
    marginBottom: 0,
  },
  choicePillSelected: {
    paddingLeft: 24,
  },
  choiceSelected: {
    borderWidth: 1.5,
    borderColor: palette.brand,
    backgroundColor: palette.tint,
  },
  choiceCheck: {
    position: 'absolute',
    left: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceCheckCompact: {
    left: 7,
  },
  choiceText: {
    color: palette.text,
    fontWeight: '600',
    fontSize: 13,
    textAlign: 'center',
  },
  choiceTextCompact: {
    fontSize: 11,
  },
  choiceTextSelected: {
    color: palette.text,
  },
  choiceGrid2: {
    flexDirection: 'row',
    gap: 8,
  },
  splitLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.muted,
    marginTop: 6,
    marginBottom: 8,
  },
  splitGrid3: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12,
  },
  splitGrid4: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 14,
  },
  // Callouts
  calloutTeal: {
    padding: 12,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    marginTop: 13,
  },
  calloutTealText: {
    color: palette.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  calloutOrange: {
    padding: 12,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    marginTop: 13,
  },
  calloutOrangeTitle: {
    color: palette.text,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 3,
  },
  calloutOrangeText: {
    color: palette.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  // Fields & Labels
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.muted,
    marginTop: 16,
    marginBottom: 7,
  },
  fieldLabelSmall: {
    fontSize: 11,
    fontWeight: '700',
    color: palette.muted,
    marginTop: 10,
    marginBottom: 5,
  },
  countrySelector: {
    width: 112,
    minHeight: 54,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    backgroundColor: palette.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  countryFlagText: {
    fontSize: 22,
  },
  countryDropdown: {
    marginBottom: 12,
  },
  bigFieldBox: {
    width: '100%',
    minHeight: 60,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    backgroundColor: palette.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  bigFieldPrefix: {
    fontSize: 23,
    fontWeight: '700',
    color: palette.text,
    marginRight: 6,
  },
  bigFieldInput: {
    flex: 1,
    fontSize: 23,
    fontWeight: '700',
    color: palette.text,
    paddingVertical: 10,
  },
  fieldMutedUnit: {
    color: palette.muted,
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 8,
  },
  helpText: {
    marginTop: 8,
    fontSize: 11,
    lineHeight: 16,
    color: palette.muted,
  },
  sectionTitle: {
    fontSize: 13,
    color: palette.text,
    fontWeight: '700',
    marginTop: 18,
    marginBottom: 10,
  },
  smallAddButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: palette.border,
    borderRadius: 10,
    padding: 13,
  },
  smallAddText: {
    color: palette.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  // Two-Row Cards (Step 3 & Step 4)
  twoRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 13,
    backgroundColor: palette.surface,
    marginBottom: 9,
    minHeight: 56,
  },
  twoRowCardSelected: {
    borderWidth: 1.5,
    borderColor: palette.brand,
    backgroundColor: palette.tint,
  },
  twoRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    paddingRight: 8,
  },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: palette.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  twoRowTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.text,
  },
  twoRowSub: {
    fontSize: 11,
    color: palette.muted,
    marginTop: 3,
  },
  selectCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: palette.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectCircleSelected: {
    backgroundColor: palette.brand,
    borderColor: palette.brand,
  },
  // Inline Editor & Added Items
  inlineEditorCard: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 11,
    padding: 14,
    marginVertical: 10,
  },
  inlineEditorTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.text,
    marginBottom: 6,
  },
  categoryPillsRow: {
    gap: 6,
    paddingVertical: 4,
  },
  textInputField: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 8,
    backgroundColor: palette.surface,
    paddingHorizontal: 12,
    fontSize: 14,
    color: palette.text,
  },
  subtleActionBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 8,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtleActionBtnText: {
    color: palette.text,
    fontSize: 13,
    fontWeight: '600',
  },
  saveInlineBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 8,
    backgroundColor: palette.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveInlineBtnText: {
    color: palette.text,
    fontSize: 13,
    fontWeight: '700',
  },
  addedItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    padding: 12,
    marginBottom: 8,
    gap: 10,
  },
  addedItemTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.text,
  },
  addedItemSub: {
    fontSize: 11,
    color: palette.muted,
    marginTop: 3,
  },
  addedItemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  editActionText: {
    color: palette.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  removeActionText: {
    color: palette.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  summaryRowBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: palette.surface,
    borderRadius: 9,
    padding: 12,
    marginTop: 10,
  },
  summaryRowLabel: {
    fontSize: 12,
    color: palette.muted,
    fontWeight: '600',
  },
  summaryRowValue: {
    fontSize: 15,
    color: palette.text,
    fontWeight: '800',
  },
  // Strategy Preview (Step 4)
  strategyPreviewCard: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 9,
    padding: 12,
    marginTop: 14,
  },
  strategyPreviewHeading: {
    fontSize: 12,
    fontWeight: '800',
    color: palette.muted,
    marginBottom: 4,
  },
  strategyPreviewLine: {
    fontSize: 12,
    color: palette.text,
    lineHeight: 18,
  },
  // Visual Strategy Preview (Step 6)
  visualPreviewCard: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 14,
    padding: 14,
    marginTop: 16,
    gap: 12,
  },
  visualPreviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  visualPreviewTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  visualPreviewTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: palette.text,
  },
  estimatePill: {
    backgroundColor: palette.tint,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  estimatePillText: {
    fontSize: 10,
    fontWeight: '800',
    color: palette.accentInk,
    letterSpacing: 0.6,
  },
  kpiTileRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kpiTileCardFull: {
    backgroundColor: palette.raised,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 11,
    padding: 10,
    gap: 4,
  },
  kpiTargetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  kpiTileCard: {
    flex: 1,
    minWidth: 0,
    backgroundColor: palette.raised,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 11,
    padding: 10,
    gap: 3,
  },
  kpiTileLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: palette.muted,
  },
  kpiTileTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: palette.text,
  },
  kpiTileMainAmount: {
    fontSize: 15,
    fontWeight: '800',
  },
  kpiTileSubAmount: {
    fontSize: 11.5,
    fontWeight: '700',
    color: palette.muted,
  },
  kpiTileSubText: {
    fontSize: 11,
    fontWeight: '600',
    color: palette.muted,
  },
  // Visual Summary Launchpad (Final Step)
  heroLaunchCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    overflow: 'hidden',
    gap: 8,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 1,
  },
  heroPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  heroOverline: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  heroMonthsBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  heroMonthsText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  heroSubLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  heroBigDate: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  heroBigAmount: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.7,
  },
  heroPillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  heroStatPill: {
    flex: 1,
    minWidth: '45%',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 2,
  },
  heroStatLabel: {
    fontSize: 10,
    fontWeight: '700',
  },
  heroStatValue: {
    fontSize: 14,
    fontWeight: '800',
  },
  assetsStripCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 14,
    padding: 13,
  },
  assetsStripTile: {
    flex: 1,
    gap: 3,
  },
  assetsStripHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  assetsStripLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: palette.muted,
  },
  assetsStripCount: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.text,
  },
  assetsStripAmount: {
    fontSize: 16,
    fontWeight: '800',
  },
  assetsStripDivider: {
    width: 1,
    height: 36,
    backgroundColor: palette.border,
    marginHorizontal: 12,
  },
  comparisonContainer: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  comparisonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  comparisonTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: palette.text,
  },
  comparisonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  comparisonCard: {
    flex: 1,
    minWidth: 0,
    backgroundColor: palette.raised,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 12,
    padding: 11,
    gap: 4,
  },
  comparisonCardSelected: {
    borderWidth: 1.5,
    borderColor: palette.brand,
    backgroundColor: palette.tint,
  },
  comparisonCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  comparisonMethodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  comparisonMethodName: {
    fontSize: 12.5,
    fontWeight: '800',
    color: palette.text,
  },
  comparisonCheckBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: palette.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  comparisonDate: {
    fontSize: 14,
    fontWeight: '800',
    color: palette.text,
  },
  comparisonMonths: {
    fontSize: 11.5,
    fontWeight: '700',
    color: palette.muted,
  },
  comparisonInterestRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    marginTop: 2,
  },
  comparisonInterestAmt: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.text,
  },
  comparisonInterestLabel: {
    fontSize: 10.5,
    fontWeight: '600',
    color: palette.muted,
  },
  // Notifications (Step 5)
  notifyArtWrap: {
    alignItems: 'center',
    marginTop: 2,
    marginBottom: 12,
  },
  bellBox: {
    width: 72,
    height: 72,
    borderRadius: 22,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
    gap: 12,
  },
  toggleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.text,
  },
  toggleSub: {
    fontSize: 11,
    color: palette.muted,
    marginTop: 4,
    lineHeight: 16,
  },
  toggleTrack: {
    width: 39,
    height: 23,
    borderRadius: 12,
    backgroundColor: palette.raised,
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  toggleTrackOn: {
    backgroundColor: palette.raised,
  },
  toggleThumb: {
    width: 17,
    height: 17,
    borderRadius: 8.5,
    backgroundColor: palette.raised,
  },
  toggleThumbOn: {
    alignSelf: 'flex-end',
    backgroundColor: palette.raised,
  },
  // Error text
  errorText: {
    color: '#FF8A75',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 14,
    lineHeight: 18,
    fontWeight: '600',
  },
  // Home Dashboard
  homeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
  },
  homeHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
  },
  headerActionPillText: {
    color: palette.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  headerSignOutPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
  },
  headerSignOutPillText: {
    color: palette.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  homeContent: {
    paddingHorizontal: 22,
    paddingTop: 18,
    paddingBottom: 34,
  },
  homeHeroCard: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 14,
    padding: 16,
  },
  homeHeroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  overlineTeal: {
    fontSize: 10,
    fontWeight: '800',
    color: palette.muted,
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  homeTotalDebtAmount: {
    fontSize: 28,
    fontWeight: '800',
    color: palette.text,
    letterSpacing: -0.6,
  },
  homeHeroSub: {
    fontSize: 11,
    color: palette.muted,
    marginTop: 2,
  },
  homeProgressBadge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 4,
    borderColor: palette.border,
    backgroundColor: palette.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeProgressPercent: {
    fontSize: 16,
    fontWeight: '800',
    color: palette.text,
  },
  homeProgressCaption: {
    fontSize: 9,
    color: palette.muted,
  },
  homeStatsGrid: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  homeStatCell: {
    flex: 1,
    backgroundColor: palette.canvas,
    borderRadius: 9,
    padding: 10,
    borderWidth: 1,
    borderColor: palette.border,
  },
  homeStatLabel: {
    fontSize: 10,
    color: palette.muted,
    fontWeight: '600',
  },
  homeStatValue: {
    fontSize: 15,
    fontWeight: '800',
    color: palette.text,
    marginTop: 2,
  },
  homeStatMicro: {
    fontSize: 10,
    color: palette.muted,
    marginTop: 2,
  },
  priorityCard: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 12,
    padding: 14,
    marginTop: 16,
  },
  priorityTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: palette.text,
  },
  prioritySub: {
    fontSize: 11,
    color: palette.muted,
    marginTop: 3,
    marginBottom: 8,
  },
  priorityMetricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  priorityMetricLabel: {
    fontSize: 11,
    color: palette.muted,
  },
  priorityMetricValue: {
    fontSize: 12,
    fontWeight: '800',
    color: palette.text,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 18,
    marginBottom: 10,
  },
  homeDebtCard: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 11,
    padding: 13,
    marginBottom: 9,
  },
  homeDebtHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  priorityOrderPill: {
    backgroundColor: palette.surface,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  priorityOrderPillText: {
    color: palette.muted,
    fontSize: 11,
    fontWeight: '800',
  },
  homeDebtName: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.text,
  },
  homeDebtMeta: {
    fontSize: 11,
    color: palette.muted,
    marginTop: 2,
  },
  homeDebtBalance: {
    fontSize: 15,
    fontWeight: '800',
    color: palette.text,
  },
  homeDebtFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  homeDebtPlanText: {
    fontSize: 11,
    color: palette.muted,
    fontWeight: '600',
  },
});




