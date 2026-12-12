import { useCapability } from '../entitlements';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatPurchaseTagLabel, resolveTransactionPurchaseTag } from '../finance/purchase-tags';
import { AmountText } from '../components/AmountText';
import { Alert, Keyboard, StyleSheet, Switch, TouchableWithoutFeedback, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Pressable, ScrollView, Text, View, appearanceColor, useNativeAppearance } from '../components/NativeAppearance';
import { getAppearancePalette } from '../components/appearance-theme';
import * as Crypto from 'expo-crypto';
import { AppIcon, type AppIconName } from '../components/AppIcon';
import { Card, FinancialScreen, MultiBar, ui } from '../components/FinancialScreen';
import { ForecastTimeline } from '../components/ForecastTimeline';
import { SelectDropdown, type DropdownOption } from '../components/SelectDropdown';
import { CalendarDatePickerModal, DueDayPickerModal, formatShortDate } from '../components/DatePickerModal';
import { AdaptiveModal } from '../components/ModalOverlay';
import { DEFAULT_TAB_UI_PREFERENCES, useBudgetUiPreferences, useSetTabUiPreferences, type TabUiPreferences } from '../components/TabShellContext';
import { UnifiedAccountEditorModal, type UnifiedAccountEditorModalProps, type UnifiedAccountType } from '../components/UnifiedAccountEditorModal';
import { SavingsGoalsSection } from '../components/SavingsGoalsSection';
import { EditableCardStack } from '../components/EditableCardStack';
import { scopedCardLayoutOwnerKey } from '../components/card-layout';
import { isIncomeConfigured } from '../finance/focus-scope';
import { loadIncomeExplicitZero, saveIncomeExplicitZero, subscribeIncomeExplicitZero } from '../tracking-mode';
import {
  checkEntryPriceHike,
} from '../finance/phase-c';
import type { CashAccount, SavingsGoal, SavingsGoalCategory } from '../finance/cash-accounts';
import {
  calculateMonthIncomeForSource,
  calculateTotalMonthlyIncomeForMonth,
  acceptMoneyEdit,
  formatEditableMoney,
  formatCurrency,
  normalizeMonthlyIncome,
  normalizeSemiMonthlyDays,
  getNextPaydayDate,
  getPaydayCountInMonth,
  PAY_FREQUENCY_OPTIONS,
  type DebtItem,
  type UserOnboardingData,
  type PayFrequency,
  type LoanBillPairing,
  type IrregularBillSchedule,
  type AdditionalIncomeSource,
  type VariableCategoryRolloverSetting,
  parseMoneyInput,
} from '../onboarding-domain';
import {
  calculateMonthlyCashflow,
  calculateBillMonthlyReserveSafe,
  calculateCategoryBreakdown,
  calculateMonthlyCategoryRollovers,
  calculateSafeToSpendSummary,
  formatBillFrequencyLabel,
  nextIrregularBillSchedules,
  formatBudgetSubtypeLabel,
  getHousingBillBudgetSubtype,
  isSupportedBillFrequency,
  resolveCategoryRolloverSetting,
  resolveRecurringBillBudgetCategory,
  selectDebtPlanBreakdown,
  summarizeExpenseDebtPayments,
  summarizeMonthlyExpenses,
  SUPPORTED_BILL_FREQUENCIES,
  buildMonthlyBudgetBreakdown,
  resolveSafeToSpendDisplay,
  selectBudgetItemsForMonth,
  summarizeAnnualCardFeesMonthly,
  updateMonthlySpendingLimit,
  type CategoryRolloverSummary,
} from '../finance/budget';
import { formatDayOrdinal, formatDueDateSummary, formatDueDayOfMonth } from '../finance/ordinals';
import { FormField } from '../components/FormField';
import { makeMoney, moneyToMajor, parseMoney } from '../finance/money';
import { getCurrency } from '../finance/currencies';
import { createRecurringBillDeletionPreview, shouldDismissRecurringBillEditor, type RecurringBill, type RecurringBillCategory, type RecurringBillPaymentMethod } from '../finance/recurring-bills';
import { extractBillIdFromTxId, extractBillIdsFromMemo, getPaidMonthlyObligationKeys, getTransactionCycleDate } from '../finance/payment-matching';
import { currentHouseholdDate, currentHouseholdMonth, getNextMonthString, getPreviousMonthString, parseDateOnly } from '../finance/calendar';
import { buildForecastPaydayWindows } from '../finance/forecast';
import { calculateTransactionBalanceDelta, isPaidOffAccountArchived, type LedgerTransaction } from '../finance/ledger';
import {
  chooseObligationDueDateEdit,
  confirmObligationPaidToday,
  obligationFirstDueDate,
  prepareObligationEditorSchedule,
} from '../finance/obligation-editor';
import { obligationScheduleKey, type ObligationSchedule, type ObligationScheduleKey } from '../finance/obligation-schedule';
import { SheetFormHeader, SheetModal } from '../components/SheetModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { InspireCornerArt, InspireQuote } from '../components/InspireArt';
import {
  auditLegacyLoanPairings,
  selectUnifiedBudgetLoans,
  hasUnresolvedLegacyLoanLinks,
  uniqueHistoricalBillIdByDebtId,
  unifiedExcludedBillIds,
  unifiedLoanBudgetCategory,
  withoutIncompatibleBillPairings,
} from '../finance/loan-bill-pairing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bottomInsetPadding } from '../components/bottom-inset';

const BUDGET_CATEGORY_COLORS: Readonly<Record<string, string>> = {
  debt: '#76DCB9', other_debt: '#818CF8', housing: '#60A5FA', transportation: '#F5C563', auto: '#F5C563',
  utilities: '#2DD4BF', subscription: '#A78BFA', insurance: '#EC4899', purchases: '#F08B78', charges: '#F08B78', other_bill: '#94A3B8',
};
const budgetCategoryKey = (key: string) => {
  const norm = (key.startsWith('custom:') ? key.slice(7) : key).trim().toLowerCase();
  if (norm === 'other_debt' || norm === 'other debt') return 'other_debt';
  if (norm === 'debt' || norm === 'debt_payments' || norm === 'debt plan' || norm === 'card payments' || norm === 'cards' || norm.startsWith('debt')) return 'debt';
  if (norm === 'housing' || norm === 'rent' || norm === 'mortgage' || norm.startsWith('housing')) return 'housing';
  if (norm === 'transportation' || norm === 'auto' || norm.startsWith('trans')) return 'transportation';
  if (norm === 'utilities' || norm === 'utility' || norm.startsWith('util')) return 'utilities';
  if (norm === 'subscription' || norm === 'subscriptions' || norm.startsWith('subscript')) return 'subscription';
  if (norm === 'insurance' || norm.startsWith('insur')) return 'insurance';
  if (norm === 'charges' || norm === 'charge') return 'charges';
  if (norm === 'purchases' || norm === 'recorded purchases' || norm.startsWith('purch')) return 'purchases';
  if (norm === 'other_bill' || norm === 'other bills' || norm === 'other') return 'other_bill';
  return norm;
};
const budgetCategoryColor = (key: string) => BUDGET_CATEGORY_COLORS[budgetCategoryKey(key)] ?? BUDGET_CATEGORY_COLORS.other_bill;
const SHORT_MONTH_DAY_FMT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const isValidDateOnlyInput = (value: string) => {
  try {
    parseDateOnly(value);
    return true;
  } catch {
    return false;
  }
};

const SEMI_MONTHLY_DAY_OPTIONS: readonly DropdownOption<string>[] = Array.from({ length: 31 }, (_, index) => {
  const day = index + 1;
  const suffix = day % 100 >= 11 && day % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] ?? 'th';
  return { value: String(day), label: day === 31 ? 'Last' : `${day}${suffix}` };
});

const BILL_CATEGORIES: readonly DropdownOption<RecurringBillCategory>[] = [
  { value: 'utilities', label: 'Utilities', subtitle: 'Water, Electric, Gas, Internet', icon: 'calendar' },
  { value: 'subscription', label: 'Subscription', subtitle: 'Streaming, Software, Gym', icon: 'creditCard' },
  { value: 'housing', label: 'Home', subtitle: 'Rent, HOA, Maintenance', icon: 'homeLoan' },
  { value: 'insurance', label: 'Insurance', subtitle: 'Health, Auto, Home insurance', icon: 'calendar' },
  { value: 'other_bill', label: 'Other', subtitle: 'Name a reusable spending category', icon: 'calendar' },
];

type NewBillFormCopy = { title: string; nameLabel?: string; nameExample?: string; amountExample?: string };
const NEW_BILL_COPY: Record<RecurringBillCategory, NewBillFormCopy> = {
  housing: { title: 'Add home bill', nameLabel: 'Bill name', nameExample: 'e.g. HOA dues' },
  utilities: { title: 'Add utility bill', nameLabel: 'Utility name', nameExample: 'e.g. Electric bill' },
  subscription: { title: 'Add subscription', nameLabel: 'Subscription name', nameExample: 'e.g. Streaming subscription' },
  insurance: { title: 'Add insurance bill', nameLabel: 'Policy name', nameExample: 'e.g. Car insurance' },
  other_bill: { title: 'Add custom bill', nameLabel: 'Bill name', nameExample: 'e.g. Daycare' },
};

type BudgetBillPreset = 'hoa' | 'rent' | 'registration' | 'custom';
const BUDGET_BILL_PRESET_COPY: Record<BudgetBillPreset, NewBillFormCopy> = {
  hoa: { title: 'Add HOA dues', nameLabel: 'HOA name', nameExample: 'e.g. Oak Grove HOA', amountExample: 'e.g. 185.00' },
  rent: { title: 'Add rent', nameLabel: 'Rent name', nameExample: 'e.g. Apartment rent', amountExample: 'e.g. 1,450.00' },
  registration: { title: 'Add vehicle registration', nameLabel: 'Registration name', nameExample: 'e.g. Civic registration', amountExample: 'e.g. 180.00' },
  custom: { title: 'Add custom budget', amountExample: 'e.g. 120.00' },
};
type BudgetAddPage = 'categories' | 'housing' | 'transportation';
type BudgetAddAction =
  | { kind: 'account'; accountType: 'Mortgage' | 'Auto loan' }
  | { kind: 'bill'; category: RecurringBillCategory; preset?: BudgetBillPreset }
  | { kind: 'limit'; key: string }
  | { kind: 'page'; page: BudgetAddPage }
  | { kind: 'income' }
  | { kind: 'goal' };
type BudgetAddRow = { label: string; icon: AppIconName; action: BudgetAddAction; available?: boolean };

const SPENDING_LIMIT_CATEGORIES: readonly Readonly<{
  key: string; label: string; amountExample?: string; title?: string; rolloverByDefault?: boolean;
}>[] = [
  { key: 'purchases', label: 'Everyday spending' },
  { key: 'custom:groceries', label: 'Groceries', amountExample: 'e.g. 500.00' },
  { key: 'custom:shopping', label: 'Shopping', amountExample: 'e.g. 200.00' },
  { key: 'utilities', label: 'Utilities' },
  { key: 'subscription', label: 'Subscriptions' },
  { key: 'insurance', label: 'Insurance' },
  { key: 'other_bill', label: 'Other Bills' },
  { key: 'custom:gas / ev charging', label: 'Gas / EV charging', amountExample: 'e.g. 120.00' },
  { key: 'custom:maintenance & repairs', label: 'Maintenance & repairs', amountExample: 'e.g. 75.00', title: 'Maintenance & repairs monthly reserve', rolloverByDefault: true },
];

const SHORT_MONTH_YEAR_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
const SHORT_DATE_YEAR_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const DEVICE_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const EMPTY_TRANSACTIONS: LedgerTransaction[] = [];
const EMPTY_BILLS: RecurringBill[] = [];
const EMPTY_LOANS: DebtItem[] = [];
const EMPTY_HISTORICAL_BILL_IDS: Readonly<Record<string, readonly string[]>> = {};
const EMPTY_CASH_ACCOUNTS: CashAccount[] = [];
const EMPTY_SAVINGS_GOALS: SavingsGoal[] = [];
const EMPTY_EXCLUDED_OBLIGATION_IDS: readonly string[] = [];
const EMPTY_CUSTOM_LABELS: string[] = [];
const EMPTY_ROLLOVER_SUMMARIES: Record<string, CategoryRolloverSummary> = {};
const EMPTY_NUMBER_BY_KEY: Readonly<Record<string, number>> = {};
const EMPTY_DEBT_BY_ID: ReadonlyMap<string, DebtItem> = new Map();
const EMPTY_BILL_BY_ID: ReadonlyMap<string, RecurringBill> = new Map();
const EMPTY_ADD_ROWS: BudgetAddRow[] = [];

export const BudgetScreen = memo(BudgetScreenInner);

const BudgetCategoryAccordionItem = memo(function BudgetCategoryAccordionItem({ categoryKey, categoryLabel, expanded, onToggle, icon, catColor, percent, amount, count, isDebt, isOtherDebt, loanCount, budgetUnresolved, currencySymbol, graphOutlineColor }: {
  categoryKey: string; categoryLabel: string; expanded: boolean; onToggle: (key: string) => void;
  icon: AppIconName; catColor: string; percent: number; amount: number; count: number;
  isDebt: boolean; isOtherDebt: boolean; loanCount: number; budgetUnresolved: boolean;
  currencySymbol: string; graphOutlineColor: string | undefined;
}) {
  return <>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
      accessibilityLabel={`${categoryLabel}, ${expanded ? 'hide' : 'show'} line items`}
      onPress={() => onToggle(categoryKey)} style={styles.rowBetween8}>
      <View style={styles.rowGap8Flex1}>
        <View style={[styles.catIconCircle, { backgroundColor: catColor + '18' }]}><AppIcon name={icon} size={18} color={catColor} /></View>
        <View style={styles.flex1MinW0}>
          <View style={styles.rowGap6Nowrap}>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} ellipsizeMode="tail" style={styles.catTitleText}>{categoryLabel}</Text>
            <View style={[styles.catPctPill, { backgroundColor: catColor + '18' }]}><Text numberOfLines={1} style={[styles.catPctText, { color: catColor }]}>{budgetUnresolved ? 'N/A' : `${percent}%`}</Text></View>
          </View>
          <Text numberOfLines={1} style={ui.small}>{isDebt || isOtherDebt ? 'Minimums' : count > 0 ? (loanCount > 0 ? `${count} active ${count === 1 ? 'item' : 'items'}` : `${count} active bill${count > 1 ? 's' : ''}`) : 'No bills added yet · tap + to add one'}</Text>
        </View>
      </View>
      <View style={styles.alignEndShrink0}><AmountText style={[styles.valueRight, { color: catColor }]} value={budgetUnresolved ? 'Review needed' : formatCurrency(amount, currencySymbol)} /></View>
      <AppIcon name={expanded ? 'chevronDown' : 'chevronRight'} size={15} color="#AAB3AD" />
    </Pressable>
    <View accessibilityLabel={budgetUnresolved ? 'Percentage unavailable until loan review' : categoryLabel + ': ' + percent + '% of income'}
      style={graphOutlineColor ? [styles.catBarTrack, styles.catBarTrackOutlined, { borderColor: graphOutlineColor }] : styles.catBarTrack}>
      <View style={[styles.catBarFill, { backgroundColor: catColor, width: budgetUnresolved ? '0%' : `${Math.max(0, Math.min(100, percent))}%` }]} />
    </View>
  </>;
});

function BudgetScreenInner({
  data,
  paydaySafeExtraAmount,
  onOpenPaydaySimulate,
  currencySymbol,
  currencyCode,
  householdTimeZone,
  transactions = EMPTY_TRANSACTIONS,
  recurringBills = EMPTY_BILLS,
  onSaveIncome,
  onSaveLoanBillPairings,
  onSaveRecurringBillCategoryLabels,
  onSaveVariableCategoryCaps,
  onSaveVariableCategoryRollovers,
  onSaveVariableCategoryCapSettings,
  onSaveIrregularBillSchedules,
  onUpsertSavingsGoal,
  onDeleteSavingsGoal,
  onRecordGoalTransaction,
  cashAccounts = EMPTY_CASH_ACCOUNTS,
  savingsGoals = EMPTY_SAVINGS_GOALS,
  onSettings,
  onAddRecurringBill,
  onDeleteRecurringBill,
  onOpenStrategy,
  onSaveObligationSchedule,
  onEditDebt,
  onOpenLoanDetails,
  onStartNewAccount,
  onSaveNewDebt,
  onUpsertCashAccount,
  onEditLoan: _onEditLoan,
  renderTransactionDetails,
  historicalBillIdsByDebtId = EMPTY_HISTORICAL_BILL_IDS,
  excludedObligationDebtIds = EMPTY_EXCLUDED_OBLIGATION_IDS,
  excludedObligationBillIds = EMPTY_EXCLUDED_OBLIGATION_IDS,
  error: saveError,
  canEdit = true,
  cardLayoutOwnerKey,
  hapticsEnabled,
}: {
  paydaySafeExtraAmount?: number | null;
  onOpenPaydaySimulate?: () => void;
  cardLayoutOwnerKey?: string;
  hapticsEnabled?: boolean;
  data: UserOnboardingData;
  currencySymbol: string;
  currencyCode: string;
  householdTimeZone?: string;
  transactions?: LedgerTransaction[];
  recurringBills?: RecurringBill[];
  cashAccounts?: CashAccount[];
  savingsGoals?: SavingsGoal[];
  onSaveIncome: (patch: Pick<UserOnboardingData, 'primaryIncomeName' | 'primaryIncomeAmount' | 'primaryGrossIncomeAmount' | 'primaryPayFrequency' | 'primaryMonthlyIncome' | 'primaryPaydayDate' | 'primarySemiMonthlyDays' | 'additionalIncomes'>, options?: { persistLocalPrimaryPayday?: boolean }) => Promise<void>;
  onSaveLoanBillPairings: (pairings: Record<string, LoanBillPairing>) => Promise<void>;
  onSaveRecurringBillCategoryLabels: (labels: Record<string, string>) => Promise<void>;
  onSaveVariableCategoryCaps?: (caps: Record<string, number>) => Promise<void>;
  onSaveVariableCategoryRollovers?: (rollovers: Record<string, VariableCategoryRolloverSetting>) => Promise<void>;
  onSaveVariableCategoryCapSettings?: (patch: { variableCategoryCaps: Record<string, number>; variableCategoryRollovers: Record<string, VariableCategoryRolloverSetting> }) => Promise<void>;
  onSaveIrregularBillSchedules?: (schedules: Record<string, IrregularBillSchedule>) => Promise<void>;
  onUpsertSavingsGoal?: (goal: SavingsGoal) => Promise<unknown>;
  onDeleteSavingsGoal?: (goalId: string) => Promise<unknown>;
  onRecordGoalTransaction?: (tx: LedgerTransaction) => Promise<unknown> | unknown;
  onSettings: () => void;
  onAddRecurringBill: (bill: RecurringBill) => Promise<{ outcome: 'confirmed' | 'pending' } | void> | { outcome: 'confirmed' | 'pending' } | void;
  onDeleteRecurringBill?: (billId: string, expectedSnapshotToken: string) => Promise<{
    status: 'confirmed' | 'pending' | 'partial';
    deletedTransactions: number;
    totalTransactions: number;
    billDeleted?: boolean;
    message?: string;
  }>;
  onOpenStrategy?: () => void;
  onSaveObligationSchedule: (key: ObligationScheduleKey, schedule: ObligationSchedule) => Promise<void>;
  onEditDebt?: (debtId: string) => void;
  onOpenLoanDetails?: (debtId: string) => void;
  onStartNewAccount?: () => boolean;
  onSaveNewDebt?: UnifiedAccountEditorModalProps['onSaveNewDebt'];
  onUpsertCashAccount?: UnifiedAccountEditorModalProps['onUpsertCashAccount'];
  onEditLoan?: (debt: DebtItem) => void;
  renderTransactionDetails?: (tx: LedgerTransaction, close: () => void) => ReactNode;
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  excludedObligationDebtIds?: readonly string[];
  excludedObligationBillIds?: readonly string[];
  error: string;
  canEdit?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { isLight, isInspire, themeStyle, accentColor, palette, ctaBg, ctaFg, trackingMode } = useNativeAppearance();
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
  }, [ownerKey]);
  const { width: windowWidth } = useWindowDimensions();
  const { cardBorder: cardBorderColor, posInk: posInkColor, neg: negColor } = palette;
  const graphOutlineColor = isInspire ? palette.graphOutline : undefined;
  const budgetUi = useBudgetUiPreferences();
  const shellSetUiPreferences = useSetTabUiPreferences();
  const [localUiPreferences, setLocalUiPreferences] = useState<TabUiPreferences>(DEFAULT_TAB_UI_PREFERENCES);
  const uiPreferences = budgetUi ?? localUiPreferences;
  const setUiPreferences = shellSetUiPreferences ?? setLocalUiPreferences;
  const budgetSection = uiPreferences.budgetSection;
  const setBudgetSection = (value: 'Budget' | 'Expense' | 'Forecast') =>
    setUiPreferences(current => (current.budgetSection === value ? current : { ...current, budgetSection: value }));
  const [selectedSpendingMonth, setSpendingMonth] = useState<string | null>(null);
  const [currentMonth, setCurrentMonth] = useState(() => currentHouseholdMonth(householdTimeZone));
  useEffect(() => {
    const refresh = () => setCurrentMonth(currentHouseholdMonth(householdTimeZone));
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  }, [householdTimeZone]);
  const spendingMonth = selectedSpendingMonth ?? currentMonth;
  const effectiveTimeZone = householdTimeZone || DEVICE_TIME_ZONE;
  const [showAddBillModal, setShowAddBillModal] = useState(false);
  const [showIncomeModal, setShowIncomeModal] = useState(false);
  const [showIncomePaydayPicker, setShowIncomePaydayPicker] = useState(false);
  const [incomeExpanded, setIncomeExpanded] = useState(false);
  const [incomeEditorId, setIncomeEditorId] = useState<string | null>(null);
  const [incomeName, setIncomeName] = useState('');
  const [incomeAmount, setIncomeAmount] = useState('');
  const [incomeGrossAmount, setIncomeGrossAmount] = useState('');
  const [incomeFrequency, setIncomeFrequency] = useState<PayFrequency | ''>('');
  const [incomePaydayDate, setIncomePaydayDate] = useState('');
  const [incomeSemiMonthlyDay1, setIncomeSemiMonthlyDay1] = useState('1');
  const [incomeSemiMonthlyDay2, setIncomeSemiMonthlyDay2] = useState('15');
  const [incomeBusy, setIncomeBusy] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const handleToggleCategory = useCallback((categoryKey: string) => setExpandedCategory(curr => curr === categoryKey ? null : categoryKey), []);
  const [expandedExpenseCategory, setExpandedExpenseCategory] = useState<string | null>(null);
  const [paidEarlyExpanded, setPaidEarlyExpanded] = useState(false);
  const [expandedExpenseDebtAccountId, setExpandedExpenseDebtAccountId] = useState<string | null>(null);
  const [expenseTransaction, setExpenseTransaction] = useState<LedgerTransaction | null>(null);
  const onOpenPurchase = renderTransactionDetails ? setExpenseTransaction : undefined;

  const [capKey, setCapKey] = useState<string | null>(null);
  const [capAmount, setCapAmount] = useState('');
  const [capRollover, setCapRollover] = useState(false);
  const [capError, setCapError] = useState('');
  const [capBusy, setCapBusy] = useState(false);
  const [billFrequency, setBillFrequency] = useState<IrregularBillSchedule['frequency']>('monthly');
  const [showBillFrequencyOptions, setShowBillFrequencyOptions] = useState(false);
  const [budgetBillPreset, setBudgetBillPreset] = useState<BudgetBillPreset>();
  const [billNextDueDate, setBillNextDueDate] = useState('');
  const [showBillNextDuePicker, setShowBillNextDuePicker] = useState(false);
  const [goalAddRequest, setGoalAddRequest] = useState<{ category: SavingsGoalCategory }>();
  const [budgetLoanSheet, setBudgetLoanSheet] = useState<DebtItem | null>(null);
  const [budgetAddPage, setBudgetAddPage] = useState<BudgetAddPage | null>(null);
  const [newAccountType, setNewAccountType] = useState<UnifiedAccountType | null>(null);

  // New Recurring Bill Form State
  const [newBillName, setNewBillName] = useState('');
  const [newBillAmount, setNewBillAmount] = useState('');
  const [newBillCategory, setNewBillCategory] = useState<RecurringBillCategory | null>(null);
  const [newBillCustomCategory, setNewBillCustomCategory] = useState('');
  const [newBillDueDay, setNewBillDueDay] = useState('15');
  const [newBillPaymentMethod, setNewBillPaymentMethod] = useState<RecurringBillPaymentMethod>('debit');
  const [newBillCreditAccountId, setNewBillCreditAccountId] = useState<string>(
    data.debts.find(d => d.category === 'Credit card' && !isPaidOffAccountArchived(d, data.archivedPaidOffDebtIds))?.id ?? ''
  );
  const [editingBill, setEditingBill] = useState<RecurringBill | null>(null);
  const [showBillCategoryPicker, setShowBillCategoryPicker] = useState(false);
  const [showBillDuePicker, setShowBillDuePicker] = useState(false);
  const draftBillIdRef = useRef<string | null>(null);
  const draftBillPaidTodayRef = useRef<Record<string, boolean>>({});
  const billSaveBusyRef = useRef(false);
  const budgetSettingsSaveBusyRef = useRef(false);
  const draftIncomeIdRef = useRef<string | null>(null);

  const [addBillError, setAddBillError] = useState('');
  const [confirmEndBill, setConfirmEndBill] = useState<{ bill: RecurringBill; snapshotToken: string; message: string } | null>(null);
  const [endBillResult, setEndBillResult] = useState<{ title: string; summary: string; tone: 'success' | 'warning' } | null>(null);
  const [endingBillBusy, setEndingBillBusy] = useState(false);
  const [confirmRemoveIncome, setConfirmRemoveIncome] = useState(false);
  const isCustomBudget = !editingBill && budgetBillPreset === 'custom';
  const registrationDateRequired = !editingBill && budgetBillPreset === 'registration' && billFrequency !== 'monthly';

  const closeBillModal = () => {
    if (billSaveBusyRef.current) return;
    if (budgetAddPage !== null) setBudgetAddPage(null);
    setShowAddBillModal(false);
    setEditingBill(null);
    setShowBillCategoryPicker(false);
    setShowBillDuePicker(false);
    setShowBillNextDuePicker(false);
    draftBillIdRef.current = null;
    draftBillPaidTodayRef.current = {};
  };

  const closeEndBillResult = () => setEndBillResult(null);
  const closeIncomeEditor = () => {
    if (!incomeBusy && !budgetSettingsSaveBusyRef.current) {
      setShowIncomeModal(false);
      if (budgetAddPage !== null) setBudgetAddPage(null);
    }
  };
  const closeSpendingLimit = () => {
    if (!budgetSettingsSaveBusyRef.current) {
      setCapKey(null);
      if (budgetAddPage !== null) setBudgetAddPage(null);
    }
  };
  const dismissBudgetAddFlow = () => {
    setNewAccountType(null);
    setBudgetAddPage(null);
  };

  const completeBudgetAdd = (categoryKey?: string) => {
    if (budgetAddPage === null) return;
    setBudgetAddPage(null);
    setBudgetSection('Budget');
    if (categoryKey) {
      setSpendingMonth(null);
      setExpandedCategory(categoryKey);
    }
  };

  const incomes = useMemo(() => [
    {
      id: 'primary',
      name: data.primaryIncomeName ?? 'Income',
      amount: data.primaryIncomeAmount,
      frequency: data.primaryPayFrequency,
        grossAmount: data.primaryGrossIncomeAmount,
        paydayDate: data.primaryPaydayDate,
        semiMonthlyDays: data.primarySemiMonthlyDays,
    },
    ...data.additionalIncomes,
  ], [
    data.primaryIncomeName,
    data.primaryIncomeAmount,
    data.primaryPayFrequency,
    data.primaryGrossIncomeAmount,
      data.primaryPaydayDate,
      data.primarySemiMonthlyDays,
    data.additionalIncomes,
  ]);
  const budgetDebtAccounts = useMemo(
    () => selectBudgetItemsForMonth(data.debts, spendingMonth, effectiveTimeZone)
      .filter(debt => !isPaidOffAccountArchived(debt, data.archivedPaidOffDebtIds)),
    [data.debts, data.archivedPaidOffDebtIds, spendingMonth, effectiveTimeZone],
  );
  const budgetBills = useMemo(
    () => selectBudgetItemsForMonth(recurringBills, spendingMonth, effectiveTimeZone),
    [recurringBills, spendingMonth, effectiveTimeZone],
  );
  const {
    pairingAudit,
    budgetUnresolved,
    unifiedLoans,
    activeRecurringBills,
  } = useMemo(() => {
    const nextPairingAudit = auditLegacyLoanPairings({
      debts: data.debts,
      recurringBills,
      pairings: data.loanBillPairingByDebtId,
      currencyCode,
    });
    const nextBudgetUnresolved = hasUnresolvedLegacyLoanLinks(nextPairingAudit);
    const divergentDebtIds = [
      ...nextPairingAudit.divergentLinks.map(link => link.debt.id),
      ...nextPairingAudit.invalidLinks.map(item => item.debtId),
    ];
    const nextUnifiedLoans = selectUnifiedBudgetLoans(budgetDebtAccounts, data.archivedPaidOffDebtIds, divergentDebtIds);
    const excludedBillIdSet = new Set(unifiedExcludedBillIds(
      data.loanBillPairingByDebtId,
      recurringBills,
      data.debts,
      data.archivedPaidOffDebtIds,
      divergentDebtIds,
    ));
    const nextActiveRecurringBills = budgetBills.filter(bill => !excludedBillIdSet.has(bill.id));
    return {
      pairingAudit: nextPairingAudit,
      budgetUnresolved: nextBudgetUnresolved,
      unifiedLoans: nextUnifiedLoans,
      activeRecurringBills:
        trackingMode === 'assets'
          ? nextActiveRecurringBills.filter(bill => bill.paymentMethod !== 'credit')
          : nextActiveRecurringBills,
    };
  }, [data.debts, recurringBills, data.loanBillPairingByDebtId, data.archivedPaidOffDebtIds, budgetDebtAccounts, budgetBills, currencyCode, trackingMode]);
  const debtCommitment = useMemo(
    () => selectDebtPlanBreakdown(budgetDebtAccounts, 0, currencyCode),
    [budgetDebtAccounts, currencyCode],
  );
  const annualFeeReserve = useMemo(
    () => summarizeAnnualCardFeesMonthly(budgetDebtAccounts, currencyCode),
    [budgetDebtAccounts, currencyCode],
  );
  const hasOpenLoanSheet = budgetLoanSheet !== null;
  const { cardNames, allDebtById, allBillById } = useMemo(() => ({
    cardNames: new Map(data.debts.filter(debt => debt.category === 'Credit card').map(debt => [debt.id, debt.name])),
    allDebtById: budgetSection === 'Expense' ? new Map(data.debts.map(debt => [debt.id, debt])) : EMPTY_DEBT_BY_ID,
    allBillById: budgetSection === 'Expense' || showAddBillModal || hasOpenLoanSheet ? new Map(recurringBills.map(bill => [bill.id, bill])) : EMPTY_BILL_BY_ID,
  }), [budgetSection, showAddBillModal, hasOpenLoanSheet, data.debts, recurringBills]);
  const { billsByCategoryKey, loansByCategoryKey } = useMemo(() => {
    const nextBills = new Map<string, RecurringBill[]>();
    for (const bill of activeRecurringBills) {
      if (!bill.active) continue;
      const key = resolveRecurringBillBudgetCategory(bill, data.recurringBillCategoryLabelByBillId).categoryKey;
      const list = nextBills.get(key);
      if (list) list.push(bill);
      else nextBills.set(key, [bill]);
    }
    const nextLoans = new Map<string, DebtItem[]>();
    for (const loan of unifiedLoans) {
      const key = unifiedLoanBudgetCategory(loan.category);
      if (!key) continue;
      const list = nextLoans.get(key);
      if (list) list.push(loan);
      else nextLoans.set(key, [loan]);
    }
    return { billsByCategoryKey: nextBills, loansByCategoryKey: nextLoans };
  }, [activeRecurringBills, data.recurringBillCategoryLabelByBillId, unifiedLoans]);
  const hasActiveVariableCaps = useMemo(
    () => Object.values(data.variableCategoryCaps ?? {}).some(v => Number.isFinite(v) && v > 0),
    [data.variableCategoryCaps],
  );
  const paidObligations = useMemo(() => (
    budgetSection === 'Budget' && expandedCategory !== null
      ? getPaidMonthlyObligationKeys({
          month: spendingMonth,
          debts: [...unifiedLoans, ...debtCommitment.accounts],
          recurringBills: activeRecurringBills,
          transactions,
          currencyCode,
          schedules: data.obligationSchedules,
          historicalBillIdsByDebtId,
        })
      : null
  ), [
    budgetSection,
    expandedCategory,
    spendingMonth,
    unifiedLoans,
    debtCommitment.accounts,
    activeRecurringBills,
    transactions,
    currencyCode,
    data.obligationSchedules,
    historicalBillIdsByDebtId,
  ]);

  const monthlyIncome = useMemo(
    () => calculateTotalMonthlyIncomeForMonth(data, spendingMonth, currencyCode),
    [data, spendingMonth, currencyCode],
  );
  const incomeConfigured = useMemo(
    () => isIncomeConfigured({
      primaryIncomeAmount: data.primaryIncomeAmount,
      primaryMonthlyIncome: data.primaryMonthlyIncome,
      additionalIncomes: data.additionalIncomes,
      incomeExplicitZero,
    }),
    [data.primaryIncomeAmount, data.primaryMonthlyIncome, data.additionalIncomes, incomeExplicitZero],
  );

  const incomeHasEstimatedPaydays = useMemo(
    () => incomeConfigured && monthlyIncome > 0 && incomes.some(
      source => source.amount > 0 && source.frequency !== 'twice_monthly' && !source.paydayDate,
    ),
    [incomeConfigured, monthlyIncome, incomes],
  );

  const todayStr = currentHouseholdDate(effectiveTimeZone);
  const [forecastHorizon, setForecastHorizon] = useState<30 | 60 | 90>(30);
  const forecast = useMemo(
    () => (budgetSection === 'Forecast'
      ? buildForecastPaydayWindows({
          todayDate: todayStr,
          horizonDays: forecastHorizon,
          primaryIncomeAmount: data.primaryIncomeAmount ?? 0,
          primaryIncomeName: data.primaryIncomeName,
          primaryPayFrequency: data.primaryPayFrequency,
          primaryPaydayDate: data.primaryPaydayDate,
          primarySemiMonthlyDays: data.primarySemiMonthlyDays,
          additionalIncomes: data.additionalIncomes,
          recurringBills,
          debts: data.debts,
          transactions,
          currencyCode,
          irregularBillScheduleByBillId: data.irregularBillScheduleByBillId,
          obligationSchedules: data.obligationSchedules,
          loanBillPairingByDebtId: data.loanBillPairingByDebtId,
          archivedPaidOffDebtIds: data.archivedPaidOffDebtIds,
          historicalBillIdsByDebtId,
          excludedObligationDebtIds,
          excludedObligationBillIds,
        })
      : null),
    [budgetSection, todayStr, forecastHorizon, data.primaryIncomeAmount, data.primaryIncomeName, data.primaryPayFrequency, data.primaryPaydayDate, data.primarySemiMonthlyDays, data.additionalIncomes, recurringBills, data.debts, transactions, currencyCode, data.irregularBillScheduleByBillId, data.obligationSchedules, data.loanBillPairingByDebtId, data.archivedPaidOffDebtIds, historicalBillIdsByDebtId, excludedObligationDebtIds, excludedObligationBillIds],
  );
  const reserveBills = useMemo(() => activeRecurringBills.map(bill => ({ ...bill, amount: calculateBillMonthlyReserveSafe(bill.amount, data.irregularBillScheduleByBillId?.[bill.id]?.frequency ?? 'monthly') })), [activeRecurringBills, data.irregularBillScheduleByBillId]);
  const cashflow = useMemo(
    () => calculateMonthlyCashflow({
      monthlyIncome,
      recurringBills: reserveBills,
      monthlyDebtPlanPayment: debtCommitment.total,
      unifiedLoans,
      currencyCode,
    }),
    [monthlyIncome, reserveBills, debtCommitment.total, unifiedLoans, currencyCode],
  );
  const expenseSummary = useMemo(
    () => ((budgetSection === 'Expense' || hasActiveVariableCaps)
      ? summarizeMonthlyExpenses({
          month: spendingMonth,
          currencyCode,
          transactions,
          debts: data.debts,
          recurringBills,
          loanBillPairingByDebtId: data.loanBillPairingByDebtId,
          customCategoryLabelsByBillId: data.recurringBillCategoryLabelByBillId,
          archivedPaidOffDebtIds: data.archivedPaidOffDebtIds,
          historicalBillIdsByDebtId,
        })
      : null),
    [
      budgetSection,
      hasActiveVariableCaps,
      spendingMonth,
      currencyCode,
      transactions,
      data.debts,
      recurringBills,
      data.loanBillPairingByDebtId,
      data.recurringBillCategoryLabelByBillId,
      data.archivedPaidOffDebtIds,
      historicalBillIdsByDebtId,
    ],
  );

  const categoryBreakdown = useMemo(
    () => calculateCategoryBreakdown({
      recurringBills: reserveBills,
      customCategoryLabelsByBillId: data.recurringBillCategoryLabelByBillId,
      monthlyIncome,
      monthlyDebtPlanPayment: debtCommitment.cardsTotal,
      unifiedLoans,
      currencyCode,
      debtAccountCount: debtCommitment.cards.length,
      otherDebtPlanPayment: debtCommitment.otherDebtsTotal,
      otherDebtAccountCount: debtCommitment.otherDebts.length,
    }),
    [
      reserveBills,
      data.recurringBillCategoryLabelByBillId,
      monthlyIncome,
      debtCommitment.cardsTotal,
      debtCommitment.cards.length,
      debtCommitment.otherDebtsTotal,
      debtCommitment.otherDebts.length,
      unifiedLoans,
      currencyCode,
    ],
  );

  const creditCards = useMemo(
    () => budgetDebtAccounts.filter(d => d.category === 'Credit card'),
    [budgetDebtAccounts],
  );
  const reusableCustomCategoryLabels = useMemo(
    () => (showAddBillModal
      ? ['Auto', ...Object.entries(data.recurringBillCategoryLabelByBillId ?? {})
          .filter(([id, label]) => allBillById.get(id)?.category !== 'housing' || (label !== 'HOA' && label !== 'Rent'))
          .map(([, label]) => label)].reduce<string[]>((labels, value) => {
          const trimmed = value.trim();
          const label = trimmed.toLocaleLowerCase() === 'transportation' ? 'Auto' : trimmed;
          if (label && !labels.some(existing => existing.toLocaleLowerCase() === label.toLocaleLowerCase())) labels.push(label);
          return labels;
        }, [])
      : EMPTY_CUSTOM_LABELS),
    [showAddBillModal, allBillById, data.recurringBillCategoryLabelByBillId],
  );

  const displayBreakdown = useMemo(
    () => buildMonthlyBudgetBreakdown({
      categories: categoryBreakdown,
      hasActiveDebt: debtCommitment.accounts.length > 0 || debtCommitment.extra > 0,
      hasActiveCards: debtCommitment.cards.length > 0 || debtCommitment.cardsExtra > 0,
      hasOtherDebt: debtCommitment.otherDebts.length > 0 || debtCommitment.otherDebtsExtra > 0,
      monthlyIncome,
    }),
    [
      categoryBreakdown,
      debtCommitment.accounts.length,
      debtCommitment.cards.length,
      debtCommitment.cardsExtra,
      debtCommitment.otherDebts.length,
      debtCommitment.otherDebtsExtra,
      debtCommitment.extra,
      monthlyIncome,
    ],
  );

  const rolloverSummaries = useMemo(
    () => (hasActiveVariableCaps
      ? calculateMonthlyCategoryRollovers({
          targetMonth: spendingMonth,
          variableCategoryCaps: data.variableCategoryCaps,
          variableCategoryRollovers: data.variableCategoryRollovers,
          transactions,
          debts: data.debts,
          recurringBills,
          loanBillPairingByDebtId: data.loanBillPairingByDebtId,
          customCategoryLabelsByBillId: data.recurringBillCategoryLabelByBillId,
          archivedPaidOffDebtIds: data.archivedPaidOffDebtIds,
          historicalBillIdsByDebtId,
          currencyCode,
        })
      : EMPTY_ROLLOVER_SUMMARIES),
    [
      hasActiveVariableCaps,
      spendingMonth,
      data.variableCategoryCaps,
      data.variableCategoryRollovers,
      transactions,
      data.debts,
      recurringBills,
      data.loanBillPairingByDebtId,
      data.recurringBillCategoryLabelByBillId,
      data.archivedPaidOffDebtIds,
      historicalBillIdsByDebtId,
      currencyCode,
    ],
  );

  const budgetGoals = useMemo(
    () => selectBudgetItemsForMonth(savingsGoals, spendingMonth, effectiveTimeZone),
    [savingsGoals, spendingMonth, effectiveTimeZone],
  );
  const activeGoalContributionsTotal = useMemo(
    () => budgetGoals.filter(g => g.active).reduce((sum, g) => sum + Math.max(0, g.monthlyContributionTarget), 0),
    [budgetGoals],
  );
  const canAddBudgetGoal = trackingMode !== 'debt' && onUpsertSavingsGoal && onDeleteSavingsGoal && onRecordGoalTransaction;
  const showBudgetGoals = canAddBudgetGoal && (budgetGoals.length > 0 || canEdit);

  const safeToSpendSummary = useMemo(
    () => calculateSafeToSpendSummary({
      monthlyIncome,
      billsAndDebtCommitments: cashflow.totalCommitments,
      categoryCommitmentsByKey: Object.fromEntries(categoryBreakdown.map(c => [c.categoryKey, c.amount])),
      variableCategoryCaps: data.variableCategoryCaps,
      rolloverSummaries,
      actualSpendingByKey: expenseSummary ? Object.fromEntries(expenseSummary.categories.map(c => [c.categoryKey, c.amount])) : EMPTY_NUMBER_BY_KEY,
      goalContributionsTotal: activeGoalContributionsTotal,
      currencyCode,
    }),
    [
      monthlyIncome,
      cashflow.totalCommitments,
      categoryBreakdown,
      data.variableCategoryCaps,
      rolloverSummaries,
      expenseSummary,
      activeGoalContributionsTotal,
      currencyCode,
    ],
  );

  const openIncomeEditor = (id: string | null = null) => {
    if (!canEdit) return;
    draftIncomeIdRef.current = null;
    setIncomeEditorId(id ?? 'new');
    if (id === 'primary') {
      setIncomeName(data.primaryIncomeName ?? 'Income');
      setIncomeAmount(formatEditableMoney(data.primaryIncomeAmount, currencyCode));
      setIncomeGrossAmount(data.primaryGrossIncomeAmount == null ? '' : formatEditableMoney(data.primaryGrossIncomeAmount, currencyCode));
      setIncomeFrequency(data.primaryPayFrequency);
      setIncomePaydayDate(data.primaryPaydayDate ?? '');
      const semiMonthlyDays = normalizeSemiMonthlyDays(data.primarySemiMonthlyDays);
      setIncomeSemiMonthlyDay1(String(semiMonthlyDays[0]));
      setIncomeSemiMonthlyDay2(String(semiMonthlyDays[1]));
    } else {
      const source = id ? data.additionalIncomes.find(item => item.id === id) : null;
      setIncomeName(source?.name ?? '');
      setIncomeAmount(formatEditableMoney(source?.amount ?? 0, currencyCode));
      setIncomeGrossAmount(source?.grossAmount == null ? '' : formatEditableMoney(source.grossAmount, currencyCode));
      setIncomeFrequency(source?.frequency ?? '');
      setIncomePaydayDate(source?.paydayDate ?? '');
      const semiMonthlyDays = normalizeSemiMonthlyDays(source?.semiMonthlyDays);
      setIncomeSemiMonthlyDay1(String(semiMonthlyDays[0]));
      setIncomeSemiMonthlyDay2(String(semiMonthlyDays[1]));
    }
    setAddBillError('');
    setShowIncomeModal(true);
  };

  const saveIncome = async () => {
    if (!canEdit || incomeBusy || budgetSettingsSaveBusyRef.current) return;
    const allowZero = incomeEditorId === 'primary';
    const amount = parseMoneyInput(incomeAmount, currencyCode);
    if (amount === null || (allowZero ? amount < 0 : amount <= 0)) {
      setAddBillError(allowZero ? 'Enter an income amount of zero or greater.' : 'Enter an income amount greater than zero.');
      return;
    }
    const grossAmount = incomeGrossAmount.trim() ? parseMoneyInput(incomeGrossAmount, currencyCode) : null;
    if (incomeGrossAmount.trim() && (grossAmount === null || grossAmount <= 0)) { setAddBillError('Enter a gross amount greater than zero, or leave it blank.'); return; }
    if (!incomeName.trim()) { setAddBillError('Enter a name for this income source.'); return; }
    if (!incomeFrequency) { setAddBillError('Select a pay frequency.'); return; }
    const paydayDateInput = incomePaydayDate.trim();
    if (paydayDateInput && !isValidDateOnlyInput(paydayDateInput)) {
      setAddBillError('Choose a valid payday.');
      return;
    }
    const semiMonthlyDayValues = [incomeSemiMonthlyDay1, incomeSemiMonthlyDay2];
    const semiMonthlyDaysValid = semiMonthlyDayValues.every(value => /^\d{1,2}$/.test(value)
      && Number(value) >= 1 && Number(value) <= 31)
      && Number(incomeSemiMonthlyDay1) !== Number(incomeSemiMonthlyDay2);
    if (incomeFrequency === 'twice_monthly' && !semiMonthlyDaysValid) {
      setAddBillError('Use two different payday days from 1 to 31.');
      return;
    }
    const paydayDate = paydayDateInput ? parseDateOnly(paydayDateInput) : null;
    const semiMonthlyDays = semiMonthlyDaysValid
      ? normalizeSemiMonthlyDays([Number(incomeSemiMonthlyDay1), Number(incomeSemiMonthlyDay2)])
      : normalizeSemiMonthlyDays();
    budgetSettingsSaveBusyRef.current = true;
    setIncomeBusy(true);
    setAddBillError('');
    try {
      if (incomeEditorId === 'primary') {
        const nextExplicitZero = amount === 0;
        await onSaveIncome({ primaryIncomeName: incomeName.trim(), primaryIncomeAmount: amount, primaryPayFrequency: incomeFrequency,
          primaryGrossIncomeAmount: grossAmount,
          primaryMonthlyIncome: normalizeMonthlyIncome(amount, incomeFrequency, currencyCode),
          primaryPaydayDate: paydayDate, primarySemiMonthlyDays: semiMonthlyDays,
          additionalIncomes: data.additionalIncomes }, { persistLocalPrimaryPayday: true });
        setIncomeExplicitZero(nextExplicitZero);
        void saveIncomeExplicitZero(ownerKey, nextExplicitZero);
      } else {
        const sourceId = incomeEditorId === 'new' ? (draftIncomeIdRef.current ??= Crypto.randomUUID()) : incomeEditorId!;
        const existingSource = data.additionalIncomes.find(item => item.id === sourceId);
        const source: AdditionalIncomeSource = { ...existingSource, id: sourceId,
          name: incomeName.trim(), amount, frequency: incomeFrequency,
          monthlyAmount: normalizeMonthlyIncome(amount, incomeFrequency, currencyCode),
          grossAmount: grossAmount ?? undefined, paydayDate, semiMonthlyDays };
        const additionalIncomes = incomeEditorId === 'new' && !existingSource
          ? [...data.additionalIncomes, source]
          : data.additionalIncomes.map(item => item.id === source.id ? source : item);
        await onSaveIncome({ primaryIncomeAmount: data.primaryIncomeAmount, primaryPayFrequency: data.primaryPayFrequency,
          primaryMonthlyIncome: data.primaryMonthlyIncome, primaryPaydayDate: data.primaryPaydayDate,
          primarySemiMonthlyDays: data.primarySemiMonthlyDays, additionalIncomes });
      }
      if (budgetAddPage !== null) setIncomeExpanded(true);
      completeBudgetAdd();
      draftIncomeIdRef.current = null;
      setShowIncomeModal(false);
    } catch (error) { setAddBillError(error instanceof Error ? error.message : 'Unable to save income.'); }
    finally { budgetSettingsSaveBusyRef.current = false; setIncomeBusy(false); }
  };

  const removeIncome = async () => {
    if (!canEdit || !incomeEditorId || incomeEditorId === 'primary' || incomeEditorId === 'new') return;
    setIncomeBusy(true);
    try {
      const remainingAdditional = data.additionalIncomes.filter(item => item.id !== incomeEditorId);
      await onSaveIncome({ primaryIncomeAmount: data.primaryIncomeAmount, primaryPayFrequency: data.primaryPayFrequency,
        primaryMonthlyIncome: data.primaryMonthlyIncome, primaryPaydayDate: data.primaryPaydayDate,
        primarySemiMonthlyDays: data.primarySemiMonthlyDays, additionalIncomes: remainingAdditional });
      setShowIncomeModal(false);
    } catch (error) { setAddBillError(error instanceof Error ? error.message : 'Unable to remove income.'); }
    finally { setIncomeBusy(false); }
  };

  const openBillEditor = (bill: RecurringBill) => {
    const claimed = Object.values(data.loanBillPairingByDebtId ?? {}).some(relation => relation?.status === 'linked' && relation.billId === bill.id);
    if (claimed && !Object.values(uniqueHistoricalBillIdByDebtId(data.loanBillPairingByDebtId)).includes(bill.id)) { Alert.alert('Loan review required', 'Multiple saved identities claim this recurring item. Its history must be reviewed before editing.'); return; }
    const loanId = Object.entries(uniqueHistoricalBillIdByDebtId(data.loanBillPairingByDebtId)).find(([, id]) => id === bill.id)?.[0];
    if (loanId) {
      const loan = data.debts.find(item => item.id === loanId);
      if (loan && (loan.category === 'Mortgage' || loan.category === 'Auto loan')) {
        setBudgetLoanSheet(loan);
      } else if (loan && onEditDebt) {
        onEditDebt(loan.id);
      } else {
        Alert.alert('Loan history preserved', 'Edit this obligation from Accounts.');
      }
      return;
    }
    if (!canEdit) return;
    const savedSchedule = data.irregularBillScheduleByBillId?.[bill.id];
    const savedFrequency = savedSchedule?.frequency ?? 'monthly';
    setBudgetBillPreset(undefined);
    setShowBillFrequencyOptions(savedFrequency !== 'monthly');
    setBillFrequency(savedFrequency);
    setBillNextDueDate(savedSchedule?.nextDueDate ?? '');
    setEditingBill(bill);
    draftBillIdRef.current = bill.id;
    draftBillPaidTodayRef.current = {};
    setNewBillName(bill.name);
    setNewBillAmount(formatEditableMoney(moneyToMajor(bill.amount), currencyCode));
    setNewBillCategory(bill.category);
    setNewBillCustomCategory(bill.category === 'other_bill' ? data.recurringBillCategoryLabelByBillId?.[bill.id] ?? '' : '');
    setNewBillDueDay(String(bill.dueDay));
    setNewBillPaymentMethod(bill.paymentMethod);
    setNewBillCreditAccountId(bill.creditAccountId ?? '');
    setAddBillError('');
    setShowBillCategoryPicker(false);
    setShowBillDuePicker(false);
    setShowAddBillModal(true);
  };

  const requestEndBill = (bill: RecurringBill) => {
    if (!canEdit) return;
    const preview = createRecurringBillDeletionPreview({
      transactions, bill, debts: data.debts, ownerId: data.userId, asOfDate: todayStr,
    });
    if (preview.hasPendingLinkedTransaction) {
      setAddBillError('A linked transaction is still awaiting confirmation. Refresh financial records, review the updated details, and confirm again.');
      return;
    }
    const linkedFutureTransactions = preview.transactionsToDelete;
    const transactionLines = linkedFutureTransactions.length
      ? linkedFutureTransactions.map(tx => `• ${tx.date} · ${tx.payee} · ${formatCurrency(moneyToMajor(tx.amount), currencySymbol)}`).join('\n')
      : 'None.';
    const balanceEffects = new Map<string, number>();
    const unresolvedAccountIds = new Set<string>();
    for (const tx of linkedFutureTransactions) {
      const debt = tx.accountId ? data.debts.find(item => item.id === tx.accountId) : undefined;
      if (tx.accountId && !debt) { unresolvedAccountIds.add(tx.accountId); continue; }
      if (!debt) continue;
      const delta = calculateTransactionBalanceDelta(tx, debt.category);
      balanceEffects.set(debt.id, (balanceEffects.get(debt.id) ?? 0) - delta.minorUnits);
    }
    const balanceLines = [...balanceEffects.entries()].map(([debtId, minorUnits]) => {
      const debt = data.debts.find(item => item.id === debtId)!;
      const direction = minorUnits > 0 ? 'increase' : minorUnits < 0 ? 'decrease' : 'no change';
      return `• ${debt.name}: ${direction}${minorUnits === 0 ? '' : ` by ${formatCurrency(Math.abs(minorUnits) / 10 ** getCurrency(currencyCode).scale, currencySymbol)}`}`;
    }).join('\n');
    const message = [
      `End ${bill.name} and stop its future occurrences. The ${linkedFutureTransactions.length} future-dated linked ledger item(s) below, assigned to future cycles, will be processed one at a time with revision-checked deletion.`,
      transactionLines,
      balanceLines ? `Debt balance effects after confirmed deletions:\n${balanceLines}` : 'No linked debt-account balance effects.',
      unresolvedAccountIds.size ? 'At least one linked transaction refers to an account that is not loaded. The app will stop before making any changes and ask for a reload.' : '',
      `${preview.preservedPrepayments.length} payment${preview.preservedPrepayments.length === 1 ? '' : 's'} recorded on or before ${todayStr}${preview.preservedPrepayments.length ? ` (${preview.preservedPrepayments.map(tx => `${tx.date} · ${tx.payee}`).join(', ')})` : ''} and applied to future cycles will be preserved as history; their recorded balance effects will not be reversed.`,
      `${preview.preservedFutureDatedPastCycle.length} future-dated linked item(s) assigned to cycles on or before ${todayStr} will also be preserved. Past history and unrelated ledger items remain untouched.`,
      preview.hasPendingLinkedTransaction ? 'An unconfirmed linked transaction exists. Refresh financial records before ending this item.' : '',
      'This sequence is not atomic; a revision conflict or connection loss can leave a partial result, which the app will report.',
    ].filter(Boolean).join('\n\n');
    setConfirmEndBill({ bill, snapshotToken: preview.snapshotToken, message });
  };

  const handleSaveBill = async () => {
    if (editingBill && Object.values(data.loanBillPairingByDebtId ?? {}).some(relation => relation?.status === 'linked' && relation.billId === editingBill.id)) { setAddBillError('Edit this loan from Accounts so its history and schedule stay together.'); return; }
    if (!canEdit || billSaveBusyRef.current) return;
    setAddBillError('');
    const customCategory = newBillCustomCategory.trim();
    if (isCustomBudget && !customCategory) { setAddBillError('Please enter a custom category name.'); return; }
    const nameTrimmed = isCustomBudget ? customCategory : newBillName.trim();
    if (!nameTrimmed) {
      setAddBillError('Please enter a bill name.');
      return;
    }

    let parsedAmt = 0;
    try {
      const money = parseMoney(newBillAmount.trim(), currencyCode);
      parsedAmt = money.minorUnits;
      if (parsedAmt <= 0) throw new Error();
    } catch {
      setAddBillError('Please enter a valid bill amount greater than 0.');
      return;
    }

    if (registrationDateRequired && (!isValidDateOnlyInput(billNextDueDate) || billNextDueDate < todayStr)) {
      setAddBillError('Choose the next registration due date.');
      return;
    }
    const dayNum = Number(registrationDateRequired ? billNextDueDate.slice(-2) : newBillDueDay);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
      setAddBillError('Due date must be between 1 and 31.');
      return;
    }

    if (!newBillCategory) { setAddBillError('Please select a category.'); return; }
    if (newBillCategory === 'other_bill' && !newBillCustomCategory.trim()) { setAddBillError('Please enter a custom category name.'); return; }

    if (newBillPaymentMethod === 'credit' && !creditCards.some(cc => cc.id === newBillCreditAccountId)) {
      setAddBillError('Please select which active credit card this bill will be charged to.');
      return;
    }

    const newBill: RecurringBill = {
      id: editingBill?.id ?? (draftBillIdRef.current ??= Crypto.randomUUID()),
      name: nameTrimmed,
      category: newBillCategory,
      amount: makeMoney(currencyCode, parsedAmt),
      dueDay: dayNum,
      paymentMethod: newBillPaymentMethod,
      creditAccountId: newBillPaymentMethod === 'credit' ? newBillCreditAccountId : undefined,
      autoPost: editingBill?.autoPost ?? false, // Preserve the existing setting; new bills remain manual-confirmation only.
      active: true,
      createdAt: editingBill?.createdAt ?? new Date().toISOString(),
    };

    billSaveBusyRef.current = true;
    let billWriteConfirmed = false;
    let pairingCleanupWarning = '';
    try {
      const today = currentHouseholdDate(effectiveTimeZone);
      const key = obligationScheduleKey('bill', newBill.id);
      const priorSchedule = data.obligationSchedules?.[key];
      let paidToday = draftBillPaidTodayRef.current[newBill.id] ?? false;
      if (!editingBill && !priorSchedule && draftBillPaidTodayRef.current[newBill.id] === undefined &&
          (registrationDateRequired ? billNextDueDate : obligationFirstDueDate(dayNum, today, currencyCode)) === today) {
        const answer = await confirmObligationPaidToday();
        if (answer === null) return;
        paidToday = answer;
        draftBillPaidTodayRef.current[newBill.id] = answer;
      }
      const dateEdit = editingBill ? await chooseObligationDueDateEdit({
        current: data, today, dueDay: dayNum, currencyCode, transactions, recurringBills, bill: editingBill,
        amountOnlyMonthlyBillEdit: dayNum === editingBill.dueDay && parsedAmt !== editingBill.amount.minorUnits &&
          newBill.category === editingBill.category && newBill.paymentMethod === editingBill.paymentMethod &&
          (newBill.creditAccountId ?? null) === (editingBill.creditAccountId ?? null) &&
          billFrequency === 'monthly' && (data.irregularBillScheduleByBillId?.[editingBill.id]?.frequency ?? 'monthly') === 'monthly',
      }) : undefined;
      const schedule = prepareObligationEditorSchedule({
        kind: 'bill', id: newBill.id, today, timeZone: effectiveTimeZone,
        dueDay: dayNum, amount: newBill.amount,
        legacyDueDay: editingBill?.dueDay,
        legacyAmount: editingBill?.amount,
        createdAt: newBill.createdAt, isNew: !editingBill, paidToday, existing: priorSchedule, ...dateEdit,
      });
      // New bills persist the schedule first so a failed bill write can retry
      // under the same ID. Existing bill edits write their row first, then CAS
      // the future terms; a CAS failure leaves this editor open for retry.
      if (!editingBill) await onSaveObligationSchedule(key, schedule);
      const billResult = await onAddRecurringBill(newBill);
      billWriteConfirmed = billResult === undefined || billResult.outcome === 'confirmed';
      const categoryLabels = { ...(data.recurringBillCategoryLabelByBillId ?? {}) };
      const housingLabel = editingBill?.category === 'housing'
        ? categoryLabels[newBill.id] ?? getHousingBillBudgetSubtype(editingBill)
        : !editingBill && budgetBillPreset === 'hoa' ? 'HOA'
          : !editingBill && budgetBillPreset === 'rent' ? 'Rent' : undefined;
      const categoryLabel = newBill.category === 'housing' ? housingLabel
        : newBill.category === 'other_bill' ? customCategory : undefined;
      if (categoryLabel) categoryLabels[newBill.id] = categoryLabel;
      else delete categoryLabels[newBill.id];
      if (JSON.stringify(categoryLabels) !== JSON.stringify(data.recurringBillCategoryLabelByBillId ?? {})) {
        await onSaveRecurringBillCategoryLabels(categoryLabels);
      }
      let scheduleCleanupError = '';
      if (editingBill && billWriteConfirmed) {
        try { await onSaveObligationSchedule(key, schedule); }
        catch (error) { scheduleCleanupError = error instanceof Error ? error.message : String(error); }
        const pairings = withoutIncompatibleBillPairings(data.loanBillPairingByDebtId, newBill, data.debts);
        if (JSON.stringify(pairings) !== JSON.stringify(data.loanBillPairingByDebtId ?? {})) {
          try { await onSaveLoanBillPairings(pairings); }
          catch (error) {
            pairingCleanupWarning = `The bill change was saved, but its incompatible loan link could not be cleared: ${error instanceof Error ? error.message : String(error)}. The link remains preserved in settings and backup for recovery.`;
          }
        }
        if (scheduleCleanupError) {
          setAddBillError(`The bill change was confirmed, but its schedule update was not confirmed: ${scheduleCleanupError}.${pairingCleanupWarning ? ` ${pairingCleanupWarning}` : ''}`);
          return;
        }
      }
      if (!billWriteConfirmed) pairingCleanupWarning = 'The bill change is awaiting server confirmation. Its loan/bill link and schedule were preserved until that confirmation arrives.';
      if (onSaveIrregularBillSchedules) {
        const nextDueTrimmed = billNextDueDate.trim();
        const nextDueDate = nextDueTrimmed && isValidDateOnlyInput(nextDueTrimmed)
          ? parseDateOnly(nextDueTrimmed)
          : undefined;
        const result = nextIrregularBillSchedules(
          data.irregularBillScheduleByBillId ?? {}, newBill.id, billFrequency, nextDueDate,
        );
        if (result.changed) await onSaveIrregularBillSchedules(result.schedules);
      }
      if (!billWriteConfirmed && budgetAddPage !== null) {
        setAddBillError(pairingCleanupWarning);
        return;
      }
      completeBudgetAdd(resolveRecurringBillBudgetCategory(newBill, categoryLabels).categoryKey);
      setNewBillName('');
      setNewBillAmount('');
      setNewBillCustomCategory('');
      setEditingBill(null);
      draftBillIdRef.current = null;
      delete draftBillPaidTodayRef.current[newBill.id];
      setShowAddBillModal(false);
      if (pairingCleanupWarning) Alert.alert('Bill saved', pairingCleanupWarning);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save recurring bill.';
      setAddBillError(`${billWriteConfirmed ? 'The bill change was confirmed, but follow-up settings could not be confirmed. ' : ''}${message}${pairingCleanupWarning ? ` ${pairingCleanupWarning}` : ''}`);
    } finally {
      billSaveBusyRef.current = false;
    }
  };

  const spendingMonthLabel = useMemo(
    () => SHORT_MONTH_YEAR_FMT.format(new Date(`${spendingMonth}-01T12:00:00`)),
    [spendingMonth],
  );
  const statusNotices = (
    <>
      {!canEdit ? (
        <View style={styles.viewerNotice}>
          <Text style={styles.viewerNoticeText}>View-only access · You can inspect household income and budget categories, while edits are disabled for Viewers.</Text>
        </View>
      ) : null}

      {!!saveError && (
        <Text accessibilityRole="alert" style={ui.text}>
          {saveError}
        </Text>
      )}
    </>
  );

  const renderExpenseSegment = () => {
    if (!expenseSummary) return null;
    const { cashOutflow, totalDebtPayments, unpaidCharges, netBalanceChange } = expenseSummary;
    const visiblePlanBreakdown = trackingMode === 'assets'
      ? displayBreakdown.filter(item => budgetCategoryKey(item.categoryKey) !== 'debt')
      : displayBreakdown;
    const committedPlanTotal = trackingMode === 'assets'
      ? visiblePlanBreakdown.reduce((sum, item) => sum + item.amount, 0)
      : cashflow.totalCommitments;
    const plannedMonthlyTotal = committedPlanTotal
      + safeToSpendSummary.incrementalCaps
      + (trackingMode === 'debt' ? 0 : safeToSpendSummary.goalContributions)
      + safeToSpendSummary.capOverage;
    const cashCategories = expenseSummary.cashBreakdown
      .filter(item => item.categoryKey !== 'charges' && (trackingMode !== 'assets' || item.categoryKey !== 'debt') && item.amount > 0)
      .sort((a, b) => b.amount - a.amount)
      .map(item => ({
        ...item,
        details: expenseSummary.categories.find(category => category.categoryKey === item.categoryKey),
      }));
    const chargeItems = expenseSummary.categories.flatMap(category => category.items.filter(tx =>
      category.categoryKey === 'charges' || (resolveTransactionPurchaseTag(tx, allDebtById) !== null && tx.accountId !== null),
    ));
    const chargeCategory = chargeItems.length > 0
      ? { categoryKey: 'charges', subtitle: `${chargeItems.length} transactions`, items: chargeItems }
      : null;

    const expenseAccents = [
      getAppearancePalette(themeStyle, 'green', isLight).brand,
      getAppearancePalette(themeStyle, 'cobalt', isLight).brand,
      getAppearancePalette(themeStyle, 'amber', isLight).brand,
      getAppearancePalette(themeStyle, 'teal', isLight).brand,
      getAppearancePalette(themeStyle, 'cyan', isLight).brand,
      getAppearancePalette(themeStyle, 'indigo', isLight).brand,
      getAppearancePalette(themeStyle, 'violet', isLight).brand,
      getAppearancePalette(themeStyle, 'berry', isLight).brand,
      getAppearancePalette(themeStyle, 'coral', isLight).brand,
    ];
    const preferredAccentByCategory: Readonly<Record<string, string>> = {
      debt: expenseAccents[0],
      housing: expenseAccents[1],
      transportation: expenseAccents[2],
      utilities: expenseAccents[3],
      subscription: expenseAccents[6],
      insurance: expenseAccents[7],
      other_spending: expenseAccents[4],
      other_bill: expenseAccents[5],
    };
    const usedExpenseAccents = new Set<string>();
    const expenseColorByCategory = new Map<string, string>();
    for (const item of [...cashCategories].sort((a, b) => a.categoryKey.localeCompare(b.categoryKey))) {
      const preferred = preferredAccentByCategory[budgetCategoryKey(item.categoryKey)];
      const color = (preferred && !usedExpenseAccents.has(preferred) ? preferred : undefined)
        ?? expenseAccents.find(candidate => !usedExpenseAccents.has(candidate))
        ?? expenseAccents[usedExpenseAccents.size % expenseAccents.length];
      expenseColorByCategory.set(item.categoryKey, color);
      usedExpenseAccents.add(color);
    }

    const resolveExpenseTxDisplay = (tx: LedgerTransaction, accountOnly = false) => {
      const txDebt = tx.accountId ? allDebtById.get(tx.accountId) : undefined;
      const idBill = extractBillIdFromTxId(tx.id);
      const memoBills = extractBillIdsFromMemo(tx.memo);
      const txBill = (idBill ? allBillById.get(idBill) : undefined) ??
        [...memoBills].map(id => allBillById.get(id)).find(Boolean);
      const methodLabel = tx.accountId === null ? 'Checking / Debit' : (txDebt?.name ?? 'Account');
      const trimmedPayee = tx.payee.trim();
      const rowTitle = accountOnly ? methodLabel : txBill?.name
        ?? (trimmedPayee && !/^payment$/i.test(trimmedPayee) ? trimmedPayee : undefined)
        ?? txDebt?.name
        ?? (tx.accountId === null ? 'Checking / Debit' : 'Transaction');
      return { methodLabel, rowTitle };
    };

    const formatExpenseTransactionDate = (tx: LedgerTransaction) => {
      const dateLabel = formatShortDate(tx.date);
      const cycleDate = getTransactionCycleDate(tx);
      return cycleDate && cycleDate.slice(0, 7) !== tx.date.slice(0, 7)
        ? `${dateLabel} · For ${formatShortDate(cycleDate)}`
        : dateLabel;
    };

    const renderExpenseTransactions = (
      item: { categoryKey: string; items: readonly LedgerTransaction[] },
      paddingLeft = 40,
    ) => (
      <View style={{ paddingTop: 6, paddingLeft, paddingRight: 15 }}>
        {item.items.map(tx => {
          const accountOnly = item.categoryKey === 'debt' || item.categoryKey === 'charges';
          const { methodLabel, rowTitle } = resolveExpenseTxDisplay(tx, accountOnly);
          const dateLabel = formatExpenseTransactionDate(tx);
          const rowDetail = accountOnly ? dateLabel : methodLabel + ' · ' + dateLabel;

          return (
            <Pressable
              key={tx.id}
              accessibilityRole={onOpenPurchase ? 'button' : undefined}
              accessibilityLabel={onOpenPurchase ? 'Open ' + rowTitle + ' transaction' : rowTitle}
              disabled={!onOpenPurchase}
              onPress={() => onOpenPurchase?.(tx)}
              style={styles.lineItemRow}
            >
              <View style={styles.flex1MinW0}>
                <Text numberOfLines={1} style={ui.text}>{rowTitle}</Text>
                <Text numberOfLines={1} style={ui.small}>{rowDetail}</Text>
                {tx.memo ? <Text style={ui.small}>{tx.memo}</Text> : null}
                {resolveTransactionPurchaseTag(tx, allDebtById) ? <View style={ui.badge}><Text style={ui.badgeText}>{formatPurchaseTagLabel(resolveTransactionPurchaseTag(tx, allDebtById)!)}</Text></View> : null}
              </View>
              <AmountText style={ui.value} value={formatCurrency(moneyToMajor(tx.amount), currencySymbol)} />
              {!accountOnly && onOpenPurchase ? <AppIcon name="chevronRight" size={14} color={palette.brand} /> : null}
            </Pressable>
          );
        })}
      </View>
    );

    const renderExpenseDebtPayments = (
      item: { categoryKey: string; items: readonly LedgerTransaction[] },
      paddingLeft = 40,
    ) => {
      const debtExpenseBreakdown = summarizeExpenseDebtPayments({
        transactions: item.items,
        debts: data.debts,
        currencyCode,
      });
      return (
        <View style={{ paddingTop: 6, paddingLeft, paddingRight: 15 }}>
          {debtExpenseBreakdown.accounts.map(account => {
            const hasMultiple = account.transactions.length > 1;
            const isAccountExpanded = hasMultiple && expandedExpenseDebtAccountId === account.accountId;
            const subtitleText = hasMultiple
              ? `${account.transactions.length} payments`
              : formatShortDate(account.transactions[0].date);
            return (
              <View key={account.accountId} style={ui.divider}>
                <Pressable
                  accessibilityRole={hasMultiple || onOpenPurchase ? 'button' : undefined}
                  accessibilityState={hasMultiple ? { expanded: isAccountExpanded } : undefined}
                  accessibilityLabel={
                    hasMultiple
                      ? `${account.name}, ${isAccountExpanded ? 'hide' : 'show'} payments`
                      : onOpenPurchase
                        ? `Open ${account.name} transaction`
                        : account.name
                  }
                  disabled={!hasMultiple && !onOpenPurchase}
                  onPress={() => {
                    if (hasMultiple) {
                      setExpandedExpenseDebtAccountId(isAccountExpanded ? null : account.accountId);
                    } else if (account.transactions[0]) {
                      onOpenPurchase?.(account.transactions[0]);
                    }
                  }}
                  style={[ui.row, { justifyContent: 'space-between', paddingVertical: 8, gap: 8 }]}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={ui.text}>{account.name}</Text>
                    <Text numberOfLines={1} style={ui.small}>{subtitleText}</Text>
                    {account.category === 'Credit card' ? (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 }}>
                        <Text style={ui.small}>{`Min ${formatCurrency(account.minimumPayment, currencySymbol)}`}</Text>
                        {account.extraAmount > 0 ? (
                          <Text style={[ui.small, { color: posInkColor, fontWeight: '700' }]}>
                            {`Extra ${formatCurrency(account.extraAmount, currencySymbol)}`}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                  <View style={{ alignItems: 'flex-end', flexShrink: 0, gap: 1 }}>
                    <AmountText style={ui.value} value={formatCurrency(account.paidAmount, currencySymbol)} />
                  </View>
                  {hasMultiple ? <AppIcon name={isAccountExpanded ? 'chevronDown' : 'chevronRight'} size={13} color="#AAB3AD" /> : null}
                </Pressable>
                {isAccountExpanded ? (
                  <View style={{ paddingLeft: 12, paddingBottom: 6, gap: 2 }}>
                    {account.transactions.map(tx => (
                      <Pressable
                        key={tx.id}
                        accessibilityRole={onOpenPurchase ? 'button' : undefined}
                        accessibilityLabel={onOpenPurchase ? `Open ${account.name} transaction` : account.name}
                        disabled={!onOpenPurchase}
                        onPress={() => onOpenPurchase?.(tx)}
                        style={[ui.row, { justifyContent: 'space-between', paddingVertical: 5, gap: 8 }]}
                      >
                        <Text numberOfLines={1} style={ui.small}>
                          {formatExpenseTransactionDate(tx)}
                        </Text>
                        <AmountText style={ui.small} value={formatCurrency(moneyToMajor(tx.amount), currencySymbol)} />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
          {debtExpenseBreakdown.accounts.some(account => account.category === 'Credit card') ? (
            <View style={{ paddingTop: 8, paddingBottom: 4, gap: 4 }}>
              <View style={[ui.row, { justifyContent: 'space-between', gap: 8 }]}>
                <Text style={ui.text}>Actual Extra</Text>
                <AmountText
                  style={[
                    ui.value,
                    data.extraMonthlyPayment > 0 && debtExpenseBreakdown.actualExtra >= data.extraMonthlyPayment
                      ? { color: posInkColor }
                      : null,
                  ]}
                  value={formatCurrency(debtExpenseBreakdown.actualExtra, currencySymbol)}
                />
              </View>
              {data.extraMonthlyPayment > 0 ? (
                <View style={[ui.row, { justifyContent: 'space-between', gap: 8 }]}>
                  <Text style={ui.small}>Planned Extra</Text>
                  <AmountText
                    style={[ui.small, { color: palette.muted, fontWeight: '700' }]}
                    value={formatCurrency(data.extraMonthlyPayment, currencySymbol)}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      );
    };

    const chartWidth = Math.max(240, Math.min(360, windowWidth - 48));
    const arcRadius = Math.min(92, (chartWidth - 40) / 2);
    const arcCenterX = chartWidth / 2;
    const arcCenterY = 102;
    const arcPath = (startAngle: number, endAngle: number) => {
      const startX = arcCenterX + arcRadius * Math.cos(startAngle);
      const startY = arcCenterY + arcRadius * Math.sin(startAngle);
      const endX = arcCenterX + arcRadius * Math.cos(endAngle);
      const endY = arcCenterY + arcRadius * Math.sin(endAngle);
      const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
      return 'M ' + startX.toFixed(2) + ' ' + startY.toFixed(2) +
        ' A ' + arcRadius.toFixed(2) + ' ' + arcRadius.toFixed(2) + ' 0 ' +
        largeArc + ' 1 ' + endX.toFixed(2) + ' ' + endY.toFixed(2);
    };
    const cashArcTotal = cashCategories.reduce((sum, item) => sum + item.amount, 0);
    let arcProgress = 0;
    const cashArcs = cashCategories.map(item => {
      const fraction = cashArcTotal > 0 ? item.amount / cashArcTotal : 0;
      const gap = cashCategories.length > 1 ? Math.min(0.018, Math.PI * fraction * 0.28) : 0;
      const startAngle = Math.PI + arcProgress * Math.PI + gap / 2;
      arcProgress = Math.min(1, arcProgress + fraction);
      const endAngle = Math.PI + arcProgress * Math.PI - gap / 2;
      return {
        categoryKey: item.categoryKey,
        color: expenseColorByCategory.get(item.categoryKey) ?? palette.brand,
        path: arcPath(startAngle, endAngle),
      };
    });

    const netBadgeText = netBalanceChange < 0
      ? 'Net ↓ ' + formatCurrency(Math.abs(netBalanceChange), currencySymbol)
      : netBalanceChange > 0
        ? 'Net ↑ +' + formatCurrency(netBalanceChange, currencySymbol)
        : 'Net ' + formatCurrency(0, currencySymbol);
    const netBadgeColor = netBalanceChange < 0 ? posInkColor : netBalanceChange > 0 ? negColor : palette.text;
    const netBadgeBackground = netBalanceChange < 0
      ? (isLight ? '#E8F6EF' : 'rgba(34,197,94,0.14)')
      : netBalanceChange > 0
        ? (isLight ? '#FFF0ED' : 'rgba(240,111,96,0.15)')
        : palette.raised;
    return (
      <>
        <View style={[styles.monthSwitcher, styles.mb12]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous expense month" hitSlop={6} onPress={() => setSpendingMonth(getPreviousMonthString(spendingMonth))} style={styles.monthSwitcherButton}>
            <AppIcon name="chevronLeft" size={14} color={palette.text} />
          </Pressable>
          <Text style={styles.monthSwitcherLabel}>{spendingMonthLabel}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Next expense month" hitSlop={6} onPress={() => setSpendingMonth(getNextMonthString(spendingMonth))} style={styles.monthSwitcherButton}>
            <AppIcon name="chevronRight" size={14} color={palette.text} />
          </Pressable>
        </View>
        {statusNotices}
        {(pairingAudit.divergentLinks.length > 0 || pairingAudit.invalidLinks.length > 0) ? (
          <View accessibilityRole="alert" style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: '#F5C563', backgroundColor: isLight ? '#FFF9E6' : 'rgba(245, 197, 99, 0.12)', gap: 4 }}>
            <Text style={[ui.small, { color: appearanceColor('#F5C563', isLight, accentColor, isInspire), fontWeight: '700' }]}>Loan payment mismatch</Text>
            <Text style={[ui.small, { color: palette.text }]}>A recurring bill linked to a loan has a different payment or due date. Review it on Home so Budget and reminders match.</Text>
          </View>
        ) : null}
        <Card style={{ paddingHorizontal: 0, paddingVertical: 12, borderRadius: 20, overflow: 'hidden', borderColor: cardBorderColor }}>
          <InspireCornerArt kind="hero-expense" borderRadius={20} />
          <View style={{ height: 118, alignItems: 'center', justifyContent: 'flex-start' }}>
            <Svg width={chartWidth} height={118} viewBox={'0 0 ' + chartWidth + ' 118'} accessible={false}>
              <Path d={arcPath(Math.PI, 2 * Math.PI)} fill="none" stroke={palette.raised} strokeWidth={18} strokeLinecap="butt" />
              {cashArcs.map(arc => (
                <Path key={arc.categoryKey} d={arc.path} fill="none" stroke={arc.color} strokeWidth={18} strokeLinecap="butt" />
              ))}
            </Svg>
            <View pointerEvents="none" style={{ position: 'absolute', top: 52, left: 0, right: 0, alignItems: 'center', gap: 1 }}>
              <Text style={{ fontSize: 11, lineHeight: 14, letterSpacing: 1.1, fontWeight: '800', color: palette.muted }}>{spendingMonth >= currentMonth ? 'Spent so far' : 'Spent'}</Text>
              <AmountText style={{ fontSize: 24, lineHeight: 30, fontWeight: '800', color: palette.text, maxWidth: Math.round((arcRadius - 12) * 1.85), textAlign: 'center' }} value={formatCurrency(trackingMode === 'assets' ? cashArcTotal : cashOutflow, currencySymbol)} />
            </View>
          </View>
          <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: palette.border, marginHorizontal: 16, marginTop: 2, marginBottom: 2 }} />
          <View style={[ui.row, { paddingHorizontal: 16, paddingVertical: 10, gap: 8 }]}>
            <View style={{ flex: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border }}>
              <Text style={[ui.small, { color: palette.text, fontWeight: '700' }]}>Planned</Text>
              <AmountText style={[ui.value, { color: palette.text, marginTop: 2 }]} value={formatCurrency(plannedMonthlyTotal, currencySymbol)} />
            </View>
          </View>
          <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: palette.border, marginHorizontal: 16, marginTop: 2, marginBottom: 2 }} />
          {cashCategories.length === 0 ? (
            <View style={{ paddingHorizontal: 16, paddingVertical: 18 }}>
              <Text style={ui.small}>{'No confirmed cash outflows recorded for ' + spendingMonthLabel + '.'}</Text>
            </View>
          ) : (
            cashCategories.map((item, index) => {
              const category = item.details;
              const color = expenseColorByCategory.get(item.categoryKey) ?? palette.brand;
              const isExpanded = expandedExpenseCategory === item.categoryKey;
              const drilldown = category ?? { categoryKey: item.categoryKey, items: [] as readonly LedgerTransaction[] };
              const spendingLimit = data.variableCategoryCaps?.[item.categoryKey] ?? 0;
              return (
                <View key={item.categoryKey} style={index < cashCategories.length - 1 ? styles.expRowBorder : styles.expRow}>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: isExpanded }} accessibilityLabel={item.label + ', ' + (isExpanded ? 'hide' : 'show') + ' transactions'} onPress={() => setExpandedExpenseCategory(isExpanded ? null : item.categoryKey)} style={styles.rowBetween8}>
                    <View style={styles.rowGap9Flex1MinW0}>
                      <View style={[styles.expDot, { backgroundColor: color }]} />
                      <View style={styles.flex1MinW0}>
                        <Text style={styles.catTitleText} numberOfLines={1}>{category?.label ?? item.label}</Text>
                        <Text numberOfLines={1} style={styles.expSubtitle}>{category?.subtitle ?? 'Recorded transactions'}</Text>
                      </View>
                    </View>
                    <View style={styles.expRightCol}>
                      <AmountText style={styles.valueRight} value={formatCurrency(item.amount, currencySymbol)} />
                      <Text style={styles.expPct}>{((trackingMode === 'assets' ? cashArcTotal : cashOutflow) > 0 ? Math.round((item.amount / (trackingMode === 'assets' ? cashArcTotal : cashOutflow)) * 100) : 0) + '%'}</Text>
                    </View>
                    <AppIcon name={isExpanded ? 'chevronDown' : 'chevronRight'} size={15} color="#AAB3AD" />
                  </Pressable>
                  {spendingLimit > 0 ? (() => {
                    const rollover = rolloverSummaries[item.categoryKey];
                    const effectiveCap = rollover?.effectiveCap ?? spendingLimit;
                    const carryover = rollover?.carryover ?? 0;
                    const remaining = effectiveCap - item.amount;
                    return <View style={{ gap: 4 }}><Text style={[ui.small, { color: remaining >= 0 ? posInkColor : '#F08B78' }]}>{`${formatCurrency(item.amount, currencySymbol)} / ${formatCurrency(effectiveCap, currencySymbol)}${carryover > 0 ? ` (+${formatCurrency(carryover, currencySymbol)} rollover)` : ''} · ${remaining >= 0 ? formatCurrency(remaining, currencySymbol) + ' left' : '+' + formatCurrency(-remaining, currencySymbol)}`}</Text><View style={{ height: 6, borderRadius: 3, backgroundColor: palette.raised, overflow: 'hidden' }}><View style={{ height: '100%', width: `${Math.min(100, Math.max(0, item.amount / effectiveCap * 100))}%`, backgroundColor: remaining >= 0 ? posInkColor : '#F08B78' }} /></View></View>;
                  })() : null}
                  {isExpanded ? ((item.categoryKey === 'debt' || item.categoryKey === 'other_debt') ? renderExpenseDebtPayments(drilldown) : renderExpenseTransactions(drilldown)) : null}
                </View>
              );
            })
          )}
        </Card>

        {expenseSummary.paidEarlyForMonth.length > 0 ? (
          <Card style={{ paddingHorizontal: 16, paddingVertical: 14, marginTop: 10, borderRadius: 20, gap: 10, borderColor: isLight ? 'rgba(34,197,94,0.28)' : 'rgba(73,204,104,0.28)' }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Accounts Paid Early, toggle breakdown"
              accessibilityState={{ expanded: paidEarlyExpanded }}
              onPress={() => setPaidEarlyExpanded(prev => !prev)}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: isLight ? 'rgba(34,197,94,0.12)' : 'rgba(73,204,104,0.14)' }}>
                  <AppIcon name="check" size={18} color={posInkColor} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[ui.heading, { fontSize: 16 }]}>Accounts Paid Early</Text>
                  <Text style={[ui.small, { color: posInkColor, fontWeight: '700', marginTop: 1 }]}>Ahead of schedule</Text>
                </View>
              </View>
              <View style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: isLight ? 'rgba(34,197,94,0.12)' : 'rgba(73,204,104,0.14)' }}>
                <Text style={[ui.small, { color: posInkColor, fontWeight: '800' }]}>{`${expenseSummary.paidEarlyForMonth.length} ahead`}</Text>
              </View>
              <AppIcon name={paidEarlyExpanded ? 'chevronDown' : 'chevronRight'} size={15} color={palette.muted} />
            </Pressable>
            {paidEarlyExpanded ? expenseSummary.paidEarlyForMonth.map((entry, index) => {
              const { tx } = entry;
              const { rowTitle } = resolveExpenseTxDisplay(tx);
              const cycleDate = getTransactionCycleDate(tx);
              const compactMonthDay = (iso: string) => SHORT_MONTH_DAY_FMT.format(new Date(`${iso}T12:00:00`));
              const detail = `For ${compactMonthDay(cycleDate ?? tx.date)} · Paid ${compactMonthDay(tx.date)}`;
              return (
                <Pressable
                  key={tx.id}
                  accessibilityRole={onOpenPurchase ? 'button' : undefined}
                  accessibilityLabel={onOpenPurchase ? 'Open ' + rowTitle + ' transaction' : rowTitle}
                  disabled={!onOpenPurchase}
                  onPress={() => onOpenPurchase?.(tx)}
                  style={[
                    ui.row,
                    {
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: index > 0 ? 8 : 2,
                      paddingBottom: index < expenseSummary.paidEarlyForMonth.length - 1 ? 4 : 0,
                      borderTopWidth: index > 0 ? StyleSheet.hairlineWidth : 0,
                      borderTopColor: isLight ? 'rgba(34,197,94,0.18)' : 'rgba(73,204,104,0.18)',
                    },
                  ]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1, minWidth: 0 }}>
                    <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: isLight ? 'rgba(34,197,94,0.12)' : 'rgba(73,204,104,0.14)' }}>
                      <AppIcon name="check" size={12} color={posInkColor} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[ui.text, { color: palette.text, fontWeight: '700' }]}>{rowTitle}</Text>
                      <Text numberOfLines={1} style={[ui.small, { color: palette.muted, fontSize: 11 }]}>{detail}</Text>
                    </View>
                  </View>
                  <AmountText style={[ui.value, { color: palette.text, fontWeight: '700' }]} value={formatCurrency(moneyToMajor(tx.amount), currencySymbol)} />
                  {onOpenPurchase ? <AppIcon name="chevronRight" size={14} color={palette.muted} /> : null}
                </Pressable>
              );
            }) : null}
          </Card>
        ) : null}

        {trackingMode !== 'assets' ? <Card style={{ paddingHorizontal: 16, paddingVertical: 16, marginTop: 10, borderRadius: 20, gap: 16, borderColor: cardBorderColor }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <Text style={ui.heading}>Debt activity</Text>
              <Text style={[ui.small, { color: palette.muted, fontWeight: '700' }]}>{spendingMonthLabel}</Text>
          </View>
          <View style={[ui.row, { justifyContent: 'space-between', gap: 12 }]}>
            <Text style={[ui.small, { color: palette.muted, fontWeight: '600', flexShrink: 1 }]}>Payments</Text>
            <AmountText style={[ui.value, { color: posInkColor, textAlign: 'right' }]} value={(totalDebtPayments > 0 ? '-' : '') + formatCurrency(totalDebtPayments, currencySymbol)} />
          </View>
          <Pressable accessibilityRole={chargeCategory ? 'button' : undefined} accessibilityState={chargeCategory ? { expanded: expandedExpenseCategory === 'charges' } : undefined} accessibilityLabel={chargeCategory ? 'New Card Charges, ' + (expandedExpenseCategory === 'charges' ? 'hide' : 'show') + ' transactions' : 'New Card Charges'} disabled={!chargeCategory} onPress={() => setExpandedExpenseCategory(expandedExpenseCategory === 'charges' ? null : 'charges')} style={[ui.row, { justifyContent: 'space-between', gap: 12 }]}>
              <Text style={[ui.small, { color: palette.muted, fontWeight: '600', flexShrink: 1 }]}>New card charges</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <AmountText style={[ui.value, { color: negColor, textAlign: 'right' }]} value={(unpaidCharges > 0 ? '+' : '') + formatCurrency(unpaidCharges, currencySymbol)} />
                {chargeCategory ? <AppIcon name={expandedExpenseCategory === 'charges' ? 'chevronDown' : 'chevronRight'} size={14} color={negColor} /> : null}
              </View>
          </Pressable>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }}>
            <Text style={[ui.small, { color: palette.text, fontWeight: '700', flexShrink: 1 }]}>Balance change</Text>
            <View style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 15, backgroundColor: netBadgeBackground }}>
              <AmountText style={{ fontSize: 12, fontWeight: '800', color: netBadgeColor }} value={netBadgeText} />
            </View>
          </View>
          {chargeCategory && expandedExpenseCategory === 'charges' ? (
            <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border, paddingTop: 8 }}>
              <Text style={[ui.small, { color: palette.muted, paddingHorizontal: 2 }]}>{chargeCategory.subtitle}</Text>
              {renderExpenseTransactions(chargeCategory, 0)}
            </View>
          ) : null}
        </Card> : null}
        <View style={{ height: bottomInsetPadding(insets.bottom, 112) }} />
      </>
    );
  };

  const openNewBillModal = (category: RecurringBillCategory, preset?: BudgetBillPreset) => {
    setEditingBill(null);
    setBudgetBillPreset(preset);
    setShowBillFrequencyOptions(false);
    setBillFrequency(preset === 'registration' ? 'annual' : 'monthly');
    setBillNextDueDate('');
    setShowBillNextDuePicker(false);
    draftBillIdRef.current = Crypto.randomUUID();
    draftBillPaidTodayRef.current = {};
    setNewBillName('');
    setNewBillAmount('');
    setNewBillCustomCategory(preset === 'registration' ? 'Registration' : '');
    setNewBillDueDay('15');
    setNewBillCategory(category);
    setNewBillPaymentMethod('debit');
    setNewBillCreditAccountId(creditCards[0]?.id ?? '');
    setAddBillError('');
    setShowBillCategoryPicker(false);
    setShowBillDuePicker(false);
    setShowAddBillModal(true);
  };

  const selectedLimitCategory = SPENDING_LIMIT_CATEGORIES.find(option => option.key === capKey);

  const openLimitEditor = (key: string) => {
    const existing = data.variableCategoryCaps?.[key] ?? 0;
    setCapKey(key);
    setCapAmount(existing > 0 ? String(existing) : '');
    const savedRollover = data.variableCategoryRollovers?.[key];
    const defaultRollover = SPENDING_LIMIT_CATEGORIES.find(option => option.key === key)?.rolloverByDefault;
    setCapRollover(existing <= 0 && savedRollover === undefined && defaultRollover === true
      ? true : resolveCategoryRolloverSetting(savedRollover).enabled);
    setCapError('');
  };

  const saveSpendingLimit = async () => {
    if (!canEdit || !capKey || capBusy || budgetSettingsSaveBusyRef.current || (!onSaveVariableCategoryCaps && !onSaveVariableCategoryCapSettings)) return;
    const amount = capAmount.trim() ? parseMoneyInput(capAmount, currencyCode) : 0;
    if (amount == null || !Number.isFinite(amount) || amount < 0) {
      setCapError('Enter a valid amount.');
      return;
    }
    budgetSettingsSaveBusyRef.current = true;
    setCapBusy(true);
    try {
      const settings = updateMonthlySpendingLimit({
        categoryKey: capKey,
        amount,
        rolloverEnabled: capRollover,
        month: spendingMonth,
        variableCategoryCaps: data.variableCategoryCaps,
        variableCategoryRollovers: data.variableCategoryRollovers,
      });
      if (onSaveVariableCategoryCapSettings) {
        await onSaveVariableCategoryCapSettings(settings);
      } else {
        if (onSaveVariableCategoryCaps) await onSaveVariableCategoryCaps(settings.variableCategoryCaps);
        if (onSaveVariableCategoryRollovers) await onSaveVariableCategoryRollovers(settings.variableCategoryRollovers);
      }
      completeBudgetAdd();
      setCapKey(null);
    } catch (error) {
      setCapError(error instanceof Error ? error.message : 'Unable to save spending limit.');
    } finally {
      budgetSettingsSaveBusyRef.current = false;
      setCapBusy(false);
    }
  };

  const openBudgetAccount = (accountType: 'Mortgage' | 'Auto loan') => {
    if (onStartNewAccount?.() === false) return;
    setNewAccountType(accountType);
  };

  const saveBudgetAccount: NonNullable<UnifiedAccountEditorModalProps['onSaveNewDebt']> = async draft => {
    if (!onSaveNewDebt) return false;
    const saved = await onSaveNewDebt(draft);
    if (!saved) return false;
    completeBudgetAdd(unifiedLoanBudgetCategory(draft.category) ?? undefined);
    return true;
  };

  const closeBudgetAddPage = () => {
    setBudgetAddPage(budgetAddPage === 'categories' ? null : 'categories');
  };

  const handleBudgetAddAction = (action: BudgetAddAction) => {
    switch (action.kind) {
      case 'account': return openBudgetAccount(action.accountType);
      case 'bill': return openNewBillModal(action.category, action.preset);
      case 'limit': return openLimitEditor(action.key);
      case 'page': return setBudgetAddPage(action.page);
      case 'income': return openIncomeEditor();
      case 'goal':
        setBudgetAddPage(null);
        return setGoalAddRequest({ category: 'emergency_fund' });
    }
  };

  const canAddDebtAccount = Boolean(onSaveNewDebt);
  const canSetSpendingLimit = Boolean(onSaveVariableCategoryCaps || onSaveVariableCategoryCapSettings);
  const addBudgetCategories: BudgetAddRow[] = [
    { label: 'Housing', icon: 'homeLoan', action: { kind: 'page', page: 'housing' } },
    { label: 'Transportation', icon: 'auto', action: { kind: 'page', page: 'transportation' } },
    { label: 'Utilities', icon: 'bolt', action: { kind: 'bill', category: 'utilities' } },
    { label: 'Subscription', icon: 'calendar', action: { kind: 'bill', category: 'subscription' } },
    { label: 'Insurance', icon: 'shield', action: { kind: 'bill', category: 'insurance' } },
    { label: 'Other', icon: 'grid', action: { kind: 'bill', category: 'other_bill', preset: 'custom' } },
    { label: 'Income', icon: 'cash', action: { kind: 'income' } },
    { label: 'Savings Goal', icon: 'flag', action: { kind: 'goal' }, available: Boolean(showBudgetGoals) },
  ];
  const housingBudgetCategories: BudgetAddRow[] = [
    { label: 'Mortgage Loan', icon: 'homeLoan', action: { kind: 'account', accountType: 'Mortgage' }, available: canAddDebtAccount },
    { label: 'HOA', icon: 'calendar', action: { kind: 'bill', category: 'housing', preset: 'hoa' } },
    { label: 'Rent', icon: 'calendar', action: { kind: 'bill', category: 'housing', preset: 'rent' } },
  ];
  const transportationBudgetCategories: BudgetAddRow[] = [
    { label: 'Auto Loan', icon: 'auto', action: { kind: 'account', accountType: 'Auto loan' }, available: canAddDebtAccount },
    { label: 'Gas / EV charging', icon: 'bolt', action: { kind: 'limit', key: 'custom:gas / ev charging' }, available: canSetSpendingLimit },
    { label: 'Maintenance & repairs', icon: 'budget', action: { kind: 'limit', key: 'custom:maintenance & repairs' }, available: canSetSpendingLimit },
    { label: 'Registration', icon: 'calendar', action: { kind: 'bill', category: 'other_bill', preset: 'registration' }, available: Boolean(onSaveIrregularBillSchedules) },
  ];
  const budgetAddRows = budgetAddPage === null
    ? EMPTY_ADD_ROWS
    : (budgetAddPage === 'housing' ? housingBudgetCategories
      : budgetAddPage === 'transportation' ? transportationBudgetCategories : addBudgetCategories)
      .filter(row => row.available !== false);

  const paydayConfidenceEnabled = useCapability('payday_confidence');

  return (
    <FinancialScreen
      title="Budget"
      segments={['Budget', 'Expense', 'Forecast']}
      selected={budgetSection}
      onSelect={value => setBudgetSection(value === 'Expense' || value === 'Forecast' ? value : 'Budget')}
      onSettings={onSettings}
      onAdd={canEdit && budgetSection === 'Budget' && !showAddBillModal && !endBillResult && !budgetAddPage && !budgetLoanSheet && !newAccountType && !capKey && !showIncomeModal ? () => setBudgetAddPage('categories') : undefined}
      addLabel="Add Budget"
      renderSegment={segment => (segment === 'Forecast' ? (
        forecast ? (
          <ForecastTimeline
            forecast={forecast}
            safeExtraAmount={trackingMode !== 'assets' && paydayConfidenceEnabled && onOpenPaydaySimulate ? paydaySafeExtraAmount : null}
            onOpenPaydaySimulate={onOpenPaydaySimulate}
            currencySymbol={currencySymbol}
            onChangeHorizon={setForecastHorizon}
            onOpenBudgetMonth={month => {
              setSpendingMonth(month);
              setBudgetSection('Budget');
            }}
          />
        ) : null
      ) : segment === 'Expense' ? (budgetSection === 'Expense' && expenseSummary ? renderExpenseSegment() : null) : (
        <>
          {statusNotices}
          {(pairingAudit.divergentLinks.length > 0 || pairingAudit.invalidLinks.length > 0) ? (
            <View accessibilityRole="alert" style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: '#F5C563', backgroundColor: isLight ? '#FFF9E6' : 'rgba(245, 197, 99, 0.12)', gap: 4 }}>
              <Text style={[ui.small, { color: appearanceColor('#F5C563', isLight, accentColor, isInspire), fontWeight: '700' }]}>
                Loan payment mismatch
              </Text>
              <Text style={[ui.small, { color: palette.text }]}>
                A recurring bill linked to a loan has a different payment or due date. Review it on Home so Budget and reminders match.
              </Text>
            </View>
          ) : null}

          <EditableCardStack tab="budget" ownerKey={scopedCardLayoutOwnerKey(ownerKey, trackingMode)} hapticsEnabled={hapticsEnabled} cards={[
            { id: 'income', title: 'Planned income', render: () => (<Card style={{ padding: 0, borderRadius: 20, overflow: 'hidden', borderColor: cardBorderColor }}>
            <InspireCornerArt kind="hero-budget" borderRadius={20} />
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: incomeExpanded }}
              accessibilityLabel={`Planned income, ${incomeConfigured ? formatCurrency(monthlyIncome, currencySymbol) : 'Not set'}${incomeHasEstimatedPaydays ? ', Estimated' : ''}`}
              accessibilityHint={incomeExpanded ? 'Hide income sources' : 'Show income sources'}
              onPress={() => setIncomeExpanded(value => !value)} style={styles.incomeCardPress}>
              <View style={styles.incomeHeaderRow}>
                <View style={styles.flexShrink1}>
                  <View style={styles.incomeLabelWrap}>
                    <Text style={styles.cardTitleSmall}>{incomeExpanded || !incomeConfigured ? 'Planned income' : 'Income sources'}</Text>
                    {incomeHasEstimatedPaydays ? (
                      <View style={[styles.estimatedBadge, { backgroundColor: isLight ? 'rgba(245,197,99,0.22)' : 'rgba(245,197,99,0.16)' }]}>
                        <Text style={[styles.estimatedBadgeText, { color: isLight ? '#8A5600' : '#F5C563' }]}>Estimated</Text>
                      </View>
                    ) : null}
                    <View style={styles.incomeActionChip}>
                      <AppIcon name={incomeExpanded ? 'chevronDown' : canEdit ? 'edit' : 'chevronRight'} size={12} color={palette.text} />
                      <Text style={styles.incomeActionChipText}>
                        {incomeExpanded ? 'Done' : canEdit ? 'Edit income' : 'View sources'}
                      </Text>
                    </View>
                  </View>
                  {incomeExpanded || !incomeConfigured || budgetUnresolved ? (
                    <AmountText style={!incomeConfigured ? styles.incomeAmountUnset : styles.incomeAmount} value={incomeConfigured ? formatCurrency(monthlyIncome, currencySymbol) : 'Not set'} />
                  ) : null}
                </View>
                <InspireQuote slot="budgetIncome" tiltDeg={-3} style={styles.incomeQuote} />
              </View>
            </Pressable>

            {incomeExpanded ? (
              <View style={{ borderTopWidth: 1, borderTopColor: palette.border, marginHorizontal: 16, paddingTop: 10, paddingBottom: 16, gap: 4 }}>
                <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', minHeight: 40 }]}>
                  <Text style={[ui.heading, { fontSize: 15 }]}>Income sources</Text>
                  {canEdit ? (
                    <Pressable accessibilityRole="button" accessibilityLabel="Add income source" onPress={() => openIncomeEditor()} style={ui.button}>
                      <Text style={[ui.buttonText, { color: palette.brand }]}>Add income</Text>
                    </Pressable>
                  ) : null}
                </View>
                {incomes.map(i => {
                  const nextPayday = getNextPaydayDate(todayStr, i.frequency, i.paydayDate, i.semiMonthlyDays);
                  const paydayCount = getPaydayCountInMonth(spendingMonth, i.frequency, i.paydayDate, i.semiMonthlyDays);
                  const isEstimatedSource = i.amount > 0 && !nextPayday;
                  const paydayLabel = nextPayday
                    ? `Next payday · ${formatShortDate(nextPayday)}${(i.frequency === 'biweekly' && paydayCount > 2) || (i.frequency === 'weekly' && paydayCount > 4) ? ` · ${paydayCount} paydays` : ''}`
                    : isEstimatedSource
                      ? 'Estimated · Set payday'
                      : 'Set payday';
                  const netAmount = calculateMonthIncomeForSource(i.amount, i.frequency, spendingMonth, i.paydayDate, i.semiMonthlyDays, currencyCode);
                  const grossAmount = i.grossAmount != null && i.grossAmount > 0
                    ? calculateMonthIncomeForSource(i.grossAmount, i.frequency, spendingMonth, i.paydayDate, i.semiMonthlyDays, currencyCode)
                    : null;
                  return (
                    <Pressable key={i.id} accessibilityRole="button" accessibilityLabel={canEdit ? `Edit ${i.name}` : i.name} disabled={!canEdit} onPress={() => { if (canEdit) openIncomeEditor(i.id); }} style={[ui.divider, ui.row, { justifyContent: 'space-between', gap: 10 }]}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={ui.text}>{i.name}</Text>
                        <Text numberOfLines={1} style={[ui.small, !nextPayday ? { color: palette.brand, fontWeight: '600' } : null]}>{paydayLabel}</Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', maxWidth: '54%', minWidth: 0 }}>
                        <View style={[ui.row, { justifyContent: 'flex-end', gap: 8, alignItems: 'center' }]}>
                          <AmountText style={[ui.value, { textAlign: 'right' }]} value={formatCurrency(netAmount, currencySymbol)} />
                          {canEdit ? <AppIcon name="edit" size={14} color={palette.brand} /> : null}
                        </View>
                        {grossAmount !== null ? <Text numberOfLines={1} style={[ui.small, { textAlign: 'right' }]}>{`Gross ${formatCurrency(grossAmount, currencySymbol)}`}</Text> : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </Card>) },
            {id: 'breakdown', title: 'Budget breakdown', render: () => (<Card style={[styles.breakdownCard, { borderColor: cardBorderColor }]}>
            <View style={styles.breakdownHeader}>
              <View style={styles.flex1MinW0}>
                <Text style={ui.heading}>Budget breakdown</Text>
              </View>
              <View style={styles.monthSwitcher}>
                <Pressable accessibilityRole="button" accessibilityLabel="Previous spending month" onPress={() => setSpendingMonth(getPreviousMonthString(spendingMonth))} style={styles.monthSwitcherButton}><AppIcon name="chevronLeft" size={14} color={palette.text} /></Pressable>
                <Text style={styles.monthSwitcherLabel}>{spendingMonthLabel}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Next spending month" onPress={() => setSpendingMonth(getNextMonthString(spendingMonth))} style={styles.monthSwitcherButton}><AppIcon name="chevronRight" size={14} color={palette.text} /></Pressable>
              </View>
            </View>
            <View style={styles.breakdownSummaryWrap}>
              {(() => {
                if (budgetUnresolved) {
                  return (
                    <View accessibilityRole="alert" style={{ gap: 6 }}>
                      <Text style={ui.heading}>Budget and available amount unavailable</Text>
                      <Text style={ui.small}>Resolve the saved loan identities on Home to calculate these totals without counting the same obligation twice.</Text>
                    </View>
                  );
                }
                const visibleBreakdown = trackingMode === 'assets'
                  ? displayBreakdown.filter(item => budgetCategoryKey(item.categoryKey) !== 'debt')
                  : displayBreakdown;
                const committedOutflow = trackingMode === 'assets'
                  ? visibleBreakdown.reduce((sum, item) => sum + item.amount, 0)
                  : cashflow.totalCommitments;
                const effectiveGoalContributions = trackingMode === 'debt' ? 0 : safeToSpendSummary.goalContributions;
                const plannedOutflow = committedOutflow + safeToSpendSummary.incrementalCaps + effectiveGoalContributions + safeToSpendSummary.capOverage;
                const safeToSpendDisplay = resolveSafeToSpendDisplay(
                  {
                    ...safeToSpendSummary,
                    billsAndDebt: committedOutflow,
                    goalContributions: effectiveGoalContributions,
                  },
                  incomeConfigured,
                  currencyCode,
                );
                const tightColor = appearanceColor('#F5C563', isLight, accentColor, isInspire);
                const discretionaryColor =
                  safeToSpendDisplay.status === 'unavailable'
                    ? palette.muted
                    : safeToSpendDisplay.status === 'shortfall'
                      ? negColor
                      : safeToSpendDisplay.status === 'tight'
                        ? tightColor
                        : posInkColor;
                const statusLabel =
                  safeToSpendDisplay.status === 'unavailable'
                    ? 'Unavailable'
                    : safeToSpendDisplay.status === 'shortfall'
                      ? 'Shortfall'
                      : safeToSpendDisplay.status === 'tight'
                        ? 'Tight'
                        : 'Left to allocate';
                const statusValue =
                  safeToSpendDisplay.status === 'unavailable'
                    ? 'Not set'
                    : safeToSpendDisplay.status === 'shortfall'
                      ? `-${formatCurrency(safeToSpendDisplay.shortfallAmount, currencySymbol)}`
                      : formatCurrency(safeToSpendDisplay.safeToSpend, currencySymbol);
                const statusBoxStyle =
                  safeToSpendDisplay.status === 'unavailable'
                    ? { backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border }
                    : safeToSpendDisplay.status === 'shortfall'
                      ? { backgroundColor: isLight ? '#FFF0EB' : 'rgba(240, 139, 120, 0.12)', borderWidth: 1, borderColor: isLight ? '#F5C5B8' : 'rgba(240, 139, 120, 0.35)' }
                      : safeToSpendDisplay.status === 'tight'
                        ? { backgroundColor: isLight ? '#FFF9E6' : 'rgba(245, 197, 99, 0.12)', borderWidth: 1, borderColor: isLight ? '#F7DE9C' : 'rgba(245, 197, 99, 0.35)' }
                        : { backgroundColor: isLight ? '#E6F4F0' : 'rgba(118, 220, 185, 0.12)', borderWidth: 1, borderColor: isLight ? '#A3D9C9' : 'rgba(118, 220, 185, 0.35)' };
                const denom = Math.max(monthlyIncome, plannedOutflow);
                const barSegments = [
                  ...visibleBreakdown.filter(item => item.amount > 0).map(item => ({
                    percent: denom > 0 ? (item.amount / denom) * 100 : 0,
                    color: appearanceColor(budgetCategoryColor(item.categoryKey), isLight, accentColor, isInspire),
                  })),
                  ...(effectiveGoalContributions > 0 && denom > 0 ? [{
                    percent: (effectiveGoalContributions / denom) * 100,
                    color: palette.brand,
                  }] : []),
                  ...(safeToSpendDisplay.status === 'surplus' && safeToSpendDisplay.safeToSpend > 0 && denom > 0 ? [{
                    percent: (safeToSpendDisplay.safeToSpend / denom) * 100,
                    color: discretionaryColor,
                  }] : []),
                ];

                return (
                  <>
                    <View style={styles.plannedSummaryRow}>
                      <View style={[styles.statusBoxBase, statusBoxStyle]}>
                        <Text style={styles.statusBoxLabel}>{statusLabel}</Text>
                        <AmountText style={[styles.statusBoxValue, { color: discretionaryColor }]} value={statusValue} />
                      </View>
                      <View style={styles.plannedSummaryCol}>
                        <Text style={styles.cardTitleSmall}>Planned income</Text>
                        <AmountText style={styles.plannedAmountText} value={incomeConfigured ? formatCurrency(monthlyIncome, currencySymbol) : 'Not set'} />
                      </View>
                    </View>
                    <MultiBar segments={barSegments} />
                    <View style={{ gap: 4 }}>
                      <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }]}>
                        <Text style={styles.cardTitleSmall}>Planned</Text>
                        <AmountText style={ui.value} value={formatCurrency(plannedOutflow, currencySymbol)} />
                      </View>
                        {(effectiveGoalContributions > 0 || safeToSpendSummary.incrementalCaps > 0) ? (
                          <Text style={styles.plannedSubText}>
                            {`Bills ${formatCurrency(committedOutflow, currencySymbol)}${effectiveGoalContributions > 0 ? ` · Goals ${formatCurrency(effectiveGoalContributions, currencySymbol)}` : ''}${safeToSpendSummary.incrementalCaps > 0 ? ` · Caps ${formatCurrency(safeToSpendSummary.incrementalCaps, currencySymbol)}` : ''}`}
                          </Text>
                        ) : null}
                    </View>
                  </>
                );
              })()}
            </View>
            {/* Row event handlers call save functions after a tap; they do not read refs during render. */}
            {displayBreakdown.filter(item => trackingMode !== 'assets' || (budgetCategoryKey(item.categoryKey) !== 'debt' && budgetCategoryKey(item.categoryKey) !== 'other_debt')).map((item, idx) => {
              const key = budgetCategoryKey(item.categoryKey);
              const categoryLabel = item.categoryKey === 'housing' ? 'Housing'
                : item.categoryKey === 'custom:transportation' ? 'Transportation' : item.label;
              const isDebt = key === 'debt';
              const isOtherDebt = key === 'other_debt';
              const isHousing = key === 'housing';
              const isTransport = key === 'transportation' || key === 'auto';
              const isUtilities = key === 'utilities';
              const isSubscription = key === 'subscription';
              const isInsurance = key === 'insurance';

              const categoryBills = !isDebt && !isOtherDebt
                ? (billsByCategoryKey.get(item.categoryKey) ?? EMPTY_BILLS)
                : EMPTY_BILLS;
              const matchingUnifiedLoans = !isDebt && !isOtherDebt
                ? (loansByCategoryKey.get(item.categoryKey) ?? EMPTY_LOANS)
                : EMPTY_LOANS;

              const icon: AppIconName =
                isDebt
                  ? 'creditCard'
                  : isOtherDebt
                    ? 'debt'
                    : isHousing
                      ? 'homeLoan'
                      : isTransport
                        ? 'auto'
                        : isSubscription
                          ? 'creditCard'
                          : isUtilities
                            ? 'bolt'
                            : isInsurance
                              ? 'shield'
                              : 'calendar';

              const catColor = appearanceColor(budgetCategoryColor(item.categoryKey), isLight, accentColor, isInspire);

              return (
                <View key={item.categoryKey} style={idx < displayBreakdown.length - 1 || showBudgetGoals ? styles.catRowContainerBorder : styles.catRowContainer}>
                  <BudgetCategoryAccordionItem categoryKey={item.categoryKey} categoryLabel={categoryLabel}
                    expanded={expandedCategory === item.categoryKey} onToggle={handleToggleCategory}
                    icon={icon} catColor={catColor} percent={item.percentOfIncome} amount={item.amount} count={item.count}
                    isDebt={isDebt} isOtherDebt={isOtherDebt} loanCount={matchingUnifiedLoans.length}
                    budgetUnresolved={budgetUnresolved} currencySymbol={currencySymbol} graphOutlineColor={graphOutlineColor} />

                  {expandedCategory === item.categoryKey ? (
                    <View style={styles.catExpandedWrap}>
                      {isDebt ? (
                        <>
                          {debtCommitment.cards.map(debt => (
                            <Pressable
                              key={debt.id}
                              accessibilityRole={canEdit && onEditDebt ? 'button' : undefined}
                              accessibilityLabel={canEdit && onEditDebt ? `Edit ${debt.name}` : debt.name}
                              disabled={!canEdit || !onEditDebt}
                              onPress={() => { if (canEdit && onEditDebt) onEditDebt(debt.id); }}
                              style={styles.lineItemRow}
                            >
                               <View style={styles.flex1}>
                                 <Text style={ui.text}>{debt.name}</Text>
                                 {paidObligations?.has(obligationScheduleKey('debt', debt.id)) ? <Text style={styles.paidLabel}>Paid</Text> : null}
                               </View>
                              <View style={styles.rowGap8Center}>
                                <AmountText style={ui.value} value={formatCurrency(debt.minimumPayment, currencySymbol)} />
                                {canEdit && onEditDebt ? <AppIcon name="edit" size={14} color={palette.brand} /> : null}
                              </View>
                            </Pressable>
                          ))}
                          {onOpenStrategy ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel="Edit payoff plan"
                              onPress={() => onOpenStrategy()}
                              style={styles.editPayoffRow}
                            >
                              <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>Edit payoff plan →</Text>
                            </Pressable>
                          ) : null}
                          {!debtCommitment.cards.length ? <Text style={ui.small}>No active cards with balances.</Text> : null}
                        </>
                      ) : isOtherDebt ? (
                        <>
                          {debtCommitment.otherDebts.map(debt => (
                            <Pressable
                              key={debt.id}
                              accessibilityRole={canEdit && onEditDebt ? 'button' : undefined}
                              accessibilityLabel={canEdit && onEditDebt ? `Edit ${debt.name}` : debt.name}
                              disabled={!canEdit || !onEditDebt}
                              onPress={() => { if (canEdit && onEditDebt) onEditDebt(debt.id); }}
                              style={styles.lineItemRow}
                            >
                               <View style={styles.flex1}>
                                 <Text style={ui.text}>{debt.name}</Text>
                                 <Text style={ui.small}>{debt.category}</Text>
                                 {paidObligations?.has(obligationScheduleKey('debt', debt.id)) ? <Text style={styles.paidLabel}>Paid</Text> : null}
                               </View>
                              <View style={styles.rowGap8Center}>
                                <AmountText style={ui.value} value={formatCurrency(debt.minimumPayment, currencySymbol)} />
                                {canEdit && onEditDebt ? <AppIcon name="edit" size={14} color={palette.brand} /> : null}
                              </View>
                            </Pressable>
                          ))}
                        </>
                      ) : (
                        <>
                          {!matchingUnifiedLoans.length && !categoryBills.length ? (
                            <Text style={ui.small}>No active line items.</Text>
                          ) : null}
                          {matchingUnifiedLoans.map(loan => {
                            const loanLabel = formatBudgetSubtypeLabel(loan.category === 'Mortgage' ? 'Mortgage Loan' : 'Auto Loan', loan.name);
                            return (
                            <Pressable
                              key={`loan:${loan.id}`}
                              accessibilityRole="button"
                              accessibilityLabel={`View ${loanLabel} budget details`}
                              onPress={() => setBudgetLoanSheet(loan)}
                              style={styles.lineItemRow}
                            >
                              <View style={styles.flex1}>
                                <Text style={ui.text}>{loanLabel}</Text>
                                <Text style={ui.small}>
                                  {formatDueDateSummary(loan.dueDay)}
                                </Text>
                                {paidObligations?.has(obligationScheduleKey('debt', loan.id)) ? <Text style={styles.paidLabel}>Paid</Text> : null}
                              </View>
                              <View style={styles.rowGap8Center}>
                                <AmountText style={ui.value} value={formatCurrency(loan.minimumPayment, currencySymbol)} />
                                <AppIcon name="chevronRight" size={15} color={palette.muted} />
                              </View>
                            </Pressable>
                            );
                          })}
                          {categoryBills.map(bill => {
                            const billSubtype = getHousingBillBudgetSubtype(bill, data.recurringBillCategoryLabelByBillId?.[bill.id]);
                            const billLabel = formatBudgetSubtypeLabel(billSubtype, bill.name);
                            const billSchedule = data.irregularBillScheduleByBillId?.[bill.id];
                            const freq = billSchedule?.frequency ?? 'monthly';
                            const isIrregular = freq !== 'monthly';
                            const paymentSource = bill.paymentMethod === 'credit'
                              ? (cardNames.get(bill.creditAccountId ?? '') ?? 'Card unavailable')
                              : 'Checking / Debit';
                            const dueMajor = moneyToMajor(bill.amount);
                            const monthlyReserveMajor = moneyToMajor(calculateBillMonthlyReserveSafe(bill.amount, freq));
                            const freqLabel = formatBillFrequencyLabel(freq);
                            const subtitle = isIrregular
                              ? `${formatCurrency(dueMajor, currencySymbol)}${billSchedule?.nextDueDate ? ` due ${formatShortDate(billSchedule.nextDueDate)}` : ''} · ${freqLabel} · ${paymentSource}`
                              : `${formatDueDateSummary(bill.dueDay)} · ${paymentSource}`;
                            return (
                              <Pressable
                                key={bill.id}
                                accessibilityRole={canEdit ? 'button' : undefined}
                                accessibilityLabel={canEdit ? `Edit ${billLabel}` : billLabel}
                                disabled={!canEdit}
                                onPress={() => { if (canEdit) openBillEditor(bill); }}
                                style={styles.lineItemRow}
                              >
                                <View style={styles.flex1MinW0}>
                                  <Text style={ui.text}>{billLabel}</Text>
                                  <Text style={ui.small}>{subtitle}</Text>
                                  {paidObligations?.has(obligationScheduleKey('bill', bill.id)) ? <Text style={styles.paidLabel}>Paid</Text> : null}
                                </View>
                                <View style={styles.rowGap8Center}>
                                  <View style={styles.alignEnd}>
                                    <Text style={ui.value}>
                                      {isIrregular
                                        ? `${formatCurrency(monthlyReserveMajor, currencySymbol)}/mo`
                                        : formatCurrency(dueMajor, currencySymbol)}
                                    </Text>
                                    {isIrregular ? (
                                      <Text style={styles.smallRight}>set aside</Text>
                                    ) : null}
                                  </View>
                                  {canEdit ? <AppIcon name="edit" size={14} color={palette.brand} /> : null}
                                </View>
                              </Pressable>
                            );
                          })}
                        </>
                      )}
                    </View>
                  ) : null}
                </View>
              );
            })}
            {showBudgetGoals ? (
              <>
                <View style={[ui.row, { justifyContent: 'space-between', gap: 10, paddingHorizontal: 16, paddingVertical: 8 }]}>
                  <Text accessibilityRole="header" style={ui.heading}>Savings Goals</Text>
                  {canEdit ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Add savings goal"
                      onPress={() => setGoalAddRequest({ category: 'emergency_fund' })}
                      style={[ui.row, { gap: 4, minHeight: 44, paddingHorizontal: 8 }]}
                    >
                      <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>Add goal</Text>
                    </Pressable>
                  ) : null}
                </View>
                <SavingsGoalsSection
                  savingsGoals={budgetGoals}
                  cashAccounts={cashAccounts}
                  currencyCode={currencyCode}
                  currencySymbol={currencySymbol}
                  householdTimeZone={householdTimeZone}
                  canEdit={canEdit}
                  onUpsertSavingsGoal={onUpsertSavingsGoal}
                  onDeleteSavingsGoal={onDeleteSavingsGoal}
                  onRecordGoalTransaction={onRecordGoalTransaction}
                />
              </>
            ) : null}
            <InspireQuote slot="budgetFooter" color="#0B89A8" style={{ textAlign: 'center', paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10 }} />
          </Card>) },
            ...((canEdit && (onSaveVariableCategoryCaps || onSaveVariableCategoryCapSettings)) || Object.values(data.variableCategoryCaps ?? {}).some(v => v > 0) ? [{
              id: 'spending-limits',
              title: 'Spending limits',
              render: () => {
                const configuredCaps = Object.entries(data.variableCategoryCaps ?? {})
                  .filter(([, amount]) => Number.isFinite(amount) && amount > 0);
                const labelForCapKey = (key: string) => {
                  const preset = SPENDING_LIMIT_CATEGORIES.find(item => item.key === key);
                  if (preset) return preset.label;
                  return key.startsWith('custom:') ? key.slice('custom:'.length) : key;
                };
                const nextUnsetKey = SPENDING_LIMIT_CATEGORIES.find(item => (data.variableCategoryCaps?.[item.key] ?? 0) <= 0)?.key ?? SPENDING_LIMIT_CATEGORIES[0].key;
                return (
                  <Card style={{ paddingHorizontal: 16, paddingVertical: 14, borderRadius: 16, gap: 8, borderColor: cardBorderColor }}>
                    <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 10 }]}>
                      <Text style={[ui.heading, { fontSize: 15 }]}>Spending limits</Text>
                      {canEdit && (onSaveVariableCategoryCaps || onSaveVariableCategoryCapSettings) ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Set spending limit"
                          onPress={() => openLimitEditor(nextUnsetKey)}
                          style={[ui.row, { alignItems: 'center', paddingHorizontal: 10, minHeight: 44, borderRadius: 999, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border }]}
                        >
                          <Text style={{ color: palette.brand, fontSize: 12, fontWeight: '700' }}>Add limit</Text>
                        </Pressable>
                      ) : null}
                    </View>
                    {configuredCaps.length > 0 ? configuredCaps.map(([key, amount], index) => {
                      const rolloverOn = resolveCategoryRolloverSetting(data.variableCategoryRollovers?.[key]).enabled;
                      return (
                        <Pressable
                          key={key}
                          accessibilityRole={canEdit ? 'button' : undefined}
                          accessibilityLabel={`Edit spending limit for ${labelForCapKey(key)}`}
                          disabled={!canEdit}
                          onPress={() => openLimitEditor(key)}
                          style={[
                            ui.row,
                            {
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              paddingVertical: 8,
                              gap: 8,
                              borderTopWidth: index > 0 ? StyleSheet.hairlineWidth : 0,
                              borderTopColor: palette.border,
                            },
                          ]}
                        >
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={ui.text}>{labelForCapKey(key)}</Text>
                            {rolloverOn ? <Text style={ui.small}>Rollover on</Text> : null}
                          </View>
                          <View style={[ui.row, { gap: 8, alignItems: 'center' }]}>
                            <AmountText style={ui.value} value={`${formatCurrency(amount, currencySymbol)}/mo`} />
                            {canEdit ? <AppIcon name="edit" size={14} color={palette.brand} /> : null}
                          </View>
                        </Pressable>
                      );
                    }) : (
                      <Text style={ui.small}>None set</Text>
                    )}
                  </Card>
                );
              },
            }] : []),
            ...(annualFeeReserve.monthlySinkingReserve > 0 ? [{ id: 'annual-fees', title: 'Annual Fee Reserve', render: () => (<Card style={{ paddingHorizontal: 16, paddingVertical: 14, borderRadius: 16, gap: 4, borderColor: cardBorderColor }}>
              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 10 }]}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={[ui.heading, { fontSize: 15 }]}>Annual card fee reserve</Text>
                  <Text style={ui.small}>
                    {`${annualFeeReserve.cardCount} ${annualFeeReserve.cardCount === 1 ? 'card' : 'cards'} · ${formatCurrency(annualFeeReserve.totalAnnualFees, currencySymbol)}/yr · Not included in plan`}
                  </Text>
                </View>
                <AmountText
                  style={[ui.value, { fontSize: 16, color: palette.brand }]}
                  value={`${formatCurrency(annualFeeReserve.monthlySinkingReserve, currencySymbol)}/mo`}
                />
              </View>
            </Card>) }] : []),
          ]} />


        </>
      ))}
    >
          {expenseTransaction ? renderTransactionDetails?.(expenseTransaction, () => setExpenseTransaction(null)) : null}
          {onUpsertSavingsGoal && onDeleteSavingsGoal && onRecordGoalTransaction ? <SavingsGoalsSection modalsOnly
              openAddGoalRequest={goalAddRequest}
              savingsGoals={savingsGoals}
              cashAccounts={cashAccounts}
              currencyCode={currencyCode}
              currencySymbol={currencySymbol}
              householdTimeZone={householdTimeZone}
              canEdit={canEdit}
              onUpsertSavingsGoal={onUpsertSavingsGoal}
              onDeleteSavingsGoal={onDeleteSavingsGoal}
              onRecordGoalTransaction={onRecordGoalTransaction}
            /> : null}
      {/* Add recurring spending modal */}
      {(() => {
        const showBillSheet = showAddBillModal || endBillResult !== null;
        const showBudgetAddSheet = budgetAddPage !== null && !showAddBillModal && !endBillResult && !newAccountType && !capKey && !showIncomeModal;
        if (!showBillSheet && budgetLoanSheet === null && !showBudgetAddSheet) return null;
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
        const parsedBillDueDay = Number.isInteger(Number(newBillDueDay)) && Number(newBillDueDay) >= 1 && Number(newBillDueDay) <= 31
          ? Number(newBillDueDay)
          : null;
        const selectedBillCategoryLabel = BILL_CATEGORIES.find(option => option.value === newBillCategory)?.label;
        const newBillCopy = editingBill ? null : budgetBillPreset ? BUDGET_BILL_PRESET_COPY[budgetBillPreset]
          : newBillCategory ? NEW_BILL_COPY[newBillCategory] : null;
        const editedBillCategory = editingBill && (getHousingBillBudgetSubtype(
          editingBill, data.recurringBillCategoryLabelByBillId?.[editingBill.id],
        ) ?? (editingBill.category === 'housing' ? 'Housing'
          : editingBill.category === 'other_bill' ? resolveRecurringBillBudgetCategory(editingBill, data.recurringBillCategoryLabelByBillId).label
            : BILL_CATEGORIES.find(option => option.value === editingBill.category)?.label ?? 'Recurring Spending'));
        const suggestedCustomLabels = reusableCustomCategoryLabels
          .filter(label => label.toLocaleLowerCase() !== newBillCustomCategory.trim().toLocaleLowerCase())
          .slice(0, 6);
        const resultIsWarning = endBillResult?.tone === 'warning';
        const endBillResultContent = endBillResult && (
          <View style={{ alignItems: 'center', gap: 12, paddingTop: 8, paddingBottom: 4 }}>
            <View style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: resultIsWarning ? 'rgba(240,139,120,0.16)' : palette.tint,
            }}>
              <AppIcon name={resultIsWarning ? 'warning' : 'check'} size={24} color={resultIsWarning ? '#F08B78' : palette.brand} />
            </View>
            <Text accessibilityRole="header" style={[ui.heading, { fontSize: 18, textAlign: 'center' }]}>{endBillResult.title}</Text>
            <Text accessibilityLiveRegion="polite" style={[ui.small, { color: palette.muted, textAlign: 'center', paddingHorizontal: 8 }]}>
              {endBillResult.summary}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Done"
              onPress={closeEndBillResult}
              style={{
                width: '100%',
                minHeight: 46,
                borderRadius: 12,
                backgroundColor: ctaBg,
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: 6,
              }}
            >
              <Text style={{ color: ctaFg, fontSize: 15, fontWeight: '700' }}>Done</Text>
            </Pressable>
          </View>
        );

        return (
          <>
            {(showAddBillModal || endBillResult !== null) ? (
            <SheetModal
              visible={showAddBillModal || endBillResult !== null}
              onClose={endBillResult ? closeEndBillResult : closeBillModal}
              contentSized
              contentKey={endBillResult ? 'result' : 'editor'}
              closeLabel={endBillResult ? 'Close result' : 'Close recurring item editor'}
              footer={endBillResult ? undefined : (
                <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface, gap: 8 }}>
                  {!!addBillError ? (
                    <Text accessibilityRole="alert" style={[ui.small, { color: '#F08B78', textAlign: 'center' }]}>
                      {addBillError}
                    </Text>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Save recurring bill"
                    onPress={handleSaveBill}
                    style={{
                      minHeight: 48,
                      borderRadius: 12,
                      backgroundColor: ctaBg,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ color: ctaFg, fontSize: 15, fontWeight: '700' }}>Save</Text>
                  </Pressable>
                </View>
              )}
            >
              {endBillResultContent ?? <View style={{ gap: 14 }}>
                <SheetFormHeader
                  centered
                  title={editedBillCategory ? `Edit ${editedBillCategory} Budget` : newBillCopy?.title ?? 'Add recurring spending'}
                  subtitle={currencyCode}
                  closeLabel="Close recurring item editor"
                  onClose={closeBillModal}
                />

                <View style={groupedCardStyle}>
                  {!isCustomBudget ? <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                    <FormField
                      label={newBillCopy?.nameLabel ?? 'Name'}
                      required
                      accessibilityLabel={newBillCopy?.nameLabel ?? 'Bill name'}
                      placeholder={newBillCopy?.nameExample ?? 'e.g. Electric bill'}
                      value={newBillName}
                      onChangeText={setNewBillName}
                    />
                  </View> : null}

                  <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                    <FormField
                      label="Amount"
                      required
                      prefix={currencySymbol}
                      accessibilityLabel="Bill amount"
                      placeholder={newBillCopy?.amountExample ?? '0.00'}
                      keyboardType="decimal-pad"
                      value={newBillAmount}
                      onChangeText={t => setNewBillAmount(prev => acceptMoneyEdit(prev, t, currencyCode))}
                    />
                  </View>
                  {editingBill && (() => {
                    const parsed = parseMoneyInput(newBillAmount.trim());
                    const hike = parsed !== null && parsed > 0
                      ? checkEntryPriceHike({ bill: editingBill, candidateAmount: parsed, transactions, mode: 'bill_edit', currencyCode })
                      : null;
                    if (!hike) return null;
                    const pct = hike.percentIncrease !== null ? ` (+${hike.percentIncrease.toFixed(0)}%)` : '';
                    return (
                      <View accessibilityRole="alert" style={[rowBorderStyle, { paddingVertical: 8, gap: 2 }]}>
                        <Text style={[ui.small, { color: isLight ? '#9A5B00' : '#F5C563', fontWeight: '700' }]}>
                          {`Price hike alert · Up +${formatCurrency(hike.delta, currencySymbol)}${pct} from ${formatCurrency(hike.priorAmount, currencySymbol)}`}
                        </Text>
                      </View>
                    );
                  })()}

                  {onSaveIrregularBillSchedules ? (
                    <View style={[{ paddingVertical: 10, gap: 8 }, rowBorderStyle]}>
                      <View style={[ui.row, { justifyContent: 'space-between', gap: 8 }]}>
                        <View style={{ flex: 1 }}>
                          <Text style={[ui.text, { color: palette.muted }]}>Frequency</Text>
                          {!showBillFrequencyOptions ? <Text style={ui.small}>{formatBillFrequencyLabel(billFrequency)}</Text> : null}
                        </View>
                        <Switch
                          accessibilityLabel="Show frequency options"
                          value={showBillFrequencyOptions}
                          onValueChange={setShowBillFrequencyOptions}
                          trackColor={{ false: palette.border, true: ctaBg }}
                        />
                      </View>
                      {!isSupportedBillFrequency(billFrequency) ? (
                        <View style={[ui.row, { gap: 6, flexWrap: 'wrap', alignItems: 'center' }]}>
                          <View style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, backgroundColor: palette.brand }}>
                            <Text style={[ui.small, { color: ctaFg, fontWeight: '700' }]}>
                              {`Saved: ${formatBillFrequencyLabel(billFrequency)}`}
                            </Text>
                          </View>
                          <Text style={ui.small}>Preserved until changed</Text>
                        </View>
                      ) : null}
                      {showBillFrequencyOptions ? <View style={[ui.row, { gap: 6, flexWrap: 'wrap' }]}>
                        {SUPPORTED_BILL_FREQUENCIES.map(({ value, label }) => {
                          const selected = billFrequency === value;
                          return (
                            <Pressable
                              key={value}
                              accessibilityRole="button"
                              accessibilityState={{ selected }}
                              onPress={() => setBillFrequency(value)}
                              style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, backgroundColor: selected ? palette.brand : palette.raised, borderWidth: 1, borderColor: selected ? palette.brand : palette.border }}
                            >
                              <Text style={[ui.small, { color: selected ? ctaFg : palette.text, fontWeight: selected ? '700' : '600' }]}>{label}</Text>
                            </Pressable>
                          );
                        })}
                      </View> : null}
                      {billFrequency !== 'monthly' ? (() => {
                        const parsedBillAmt = parseMoneyInput(newBillAmount.trim(), currencyCode);
                        const reservePreview = parsedBillAmt !== null && parsedBillAmt > 0 && isSupportedBillFrequency(billFrequency)
                          ? moneyToMajor(calculateBillMonthlyReserveSafe(parseMoney(newBillAmount.trim(), currencyCode), billFrequency))
                          : null;
                        return (
                          <View style={{ gap: 6, paddingTop: 4 }}>
                            <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                              <Text style={[ui.small, { color: palette.muted }]}>
                                {registrationDateRequired ? 'Registration due date *' : 'Next due date (Optional)'}
                              </Text>
                              <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={billNextDueDate ? `Next due date: ${formatShortDate(billNextDueDate)}` : 'Next due date: Choose date'}
                                  onPress={() => {
                                    Keyboard.dismiss();
                                    setShowBillNextDuePicker(true);
                                  }}
                                  style={[ui.row, { gap: 6, alignItems: 'center', paddingVertical: 4 }]}
                                >
                                  <Text style={[ui.small, { color: billNextDueDate ? palette.text : palette.brand, fontWeight: '700' }]}>
                                    {billNextDueDate && isValidDateOnlyInput(billNextDueDate)
                                      ? SHORT_DATE_YEAR_FMT.format(new Date(`${billNextDueDate}T12:00:00`))
                                      : 'Choose date'}
                                  </Text>
                                  <AppIcon name="calendar" size={15} color={palette.brand} />
                                </Pressable>
                                {billNextDueDate && !registrationDateRequired ? (
                                  <Pressable accessibilityRole="button" accessibilityLabel="Clear next due date" onPress={() => setBillNextDueDate('')} style={{ paddingHorizontal: 6, paddingVertical: 4 }}>
                                    <Text style={[ui.small, { color: palette.muted, fontWeight: '700' }]}>Clear</Text>
                                  </Pressable>
                                ) : null}
                              </View>
                            </View>
                            {reservePreview !== null ? (
                              <Text style={[ui.small, { color: palette.muted }]}>
                                {`${formatCurrency(reservePreview, currencySymbol)}/mo set aside · ${formatCurrency(parsedBillAmt!, currencySymbol)} due${billNextDueDate && isValidDateOnlyInput(billNextDueDate) ? ` ${formatShortDate(billNextDueDate)}` : ` (${formatBillFrequencyLabel(billFrequency)})`}`}
                              </Text>
                            ) : null}
                          </View>
                        );
                      })() : null}
                    </View>
                  ) : null}
                  {!isCustomBudget && budgetBillPreset !== 'registration' ? <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={selectedBillCategoryLabel ? `Category: ${selectedBillCategoryLabel}` : 'Category: Choose category'}
                    onPress={() => {
                      Keyboard.dismiss();
                      setShowBillCategoryPicker(true);
                    }}
                    style={[rowStyle, rowBorderStyle]}
                  >
                    <Text style={[ui.text, { color: palette.muted }]}>Category *</Text>
                    <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
                      <Text style={[ui.text, { color: selectedBillCategoryLabel ? palette.text : palette.brand, fontWeight: '600' }]}>
                        {selectedBillCategoryLabel ?? 'Choose category'}
                      </Text>
                      <AppIcon name="chevronDown" size={16} color={palette.brand} />
                    </View>
                  </Pressable> : null}

                  {newBillCategory === 'other_bill' ? (
                    <View style={[{ paddingVertical: 10, gap: 8 }, rowBorderStyle]}>
                      <FormField
                        label="Custom category"
                        required
                        accessibilityLabel="Custom recurring spending category"
                        placeholder={isCustomBudget ? 'e.g. Childcare' : 'e.g. Auto'}
                        maxLength={40}
                        value={newBillCustomCategory}
                        onChangeText={setNewBillCustomCategory}
                      />
                      {suggestedCustomLabels.length ? (
                        <View style={[ui.row, { flexWrap: 'wrap', gap: 6 }]}>
                          {suggestedCustomLabels.map(label => (
                            <Pressable
                              key={label.toLocaleLowerCase()}
                              accessibilityRole="button"
                              accessibilityLabel={`Reuse ${label} category`}
                              onPress={() => setNewBillCustomCategory(label)}
                              style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: palette.tint, borderWidth: 1, borderColor: palette.border }}
                            >
                              <Text style={[ui.small, { color: palette.brand, fontWeight: '600' }]}>{label}</Text>
                            </Pressable>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {!registrationDateRequired ? <View style={rowBorderStyle}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={parsedBillDueDay ? `Due date: ${formatDayOrdinal(parsedBillDueDay)}` : 'Due date: Choose date'}
                      onPress={() => {
                        Keyboard.dismiss();
                        setShowBillDuePicker(true);
                      }}
                      style={rowStyle}
                    >
                      <Text style={[ui.text, { color: palette.muted }]}>Due date *</Text>
                      <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
                        <Text style={[ui.text, { color: parsedBillDueDay ? palette.text : palette.brand, fontWeight: '600' }]}>
                          {parsedBillDueDay ? formatDayOrdinal(parsedBillDueDay) : 'Choose date'}
                        </Text>
                        <AppIcon name="calendar" size={16} color={palette.brand} />
                      </View>
                    </Pressable>
                    {!editingBill && parsedBillDueDay !== null ? (
                      <Text style={[ui.small, { color: palette.muted, paddingBottom: 10 }]}>
                        {`First due date: ${formatShortDate(obligationFirstDueDate(parsedBillDueDay, currentHouseholdDate(effectiveTimeZone), currencyCode))}`}
                      </Text>
                    ) : null}
                  </View> : null}

                  <View style={[rowStyle, newBillPaymentMethod === 'credit' ? rowBorderStyle : undefined]}>
                    <Text style={[ui.text, { color: palette.muted }]}>Paid with *</Text>
                    <View style={[ui.row, { gap: 4, padding: 3, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border }]}>
                      {([
                        { value: 'debit', label: 'Debit', a11y: 'Checking / Debit' },
                        { value: 'credit', label: 'Credit card', a11y: 'Credit card' },
                      ] as const).map(option => {
                        const active = newBillPaymentMethod === option.value;
                        return (
                          <Pressable
                            key={option.value}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            accessibilityLabel={option.a11y}
                            onPress={() => {
                              setNewBillPaymentMethod(option.value);
                              if (option.value === 'credit' && !creditCards.some(cc => cc.id === newBillCreditAccountId)) {
                                setNewBillCreditAccountId(creditCards[0]?.id ?? '');
                              }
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
                              {option.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {newBillPaymentMethod === 'credit' ? (
                    <View style={{ paddingVertical: 10 }}>
                      {creditCards.length > 0 ? (
                        <SelectDropdown
                          label="Charge to Credit Card *"
                          sheetTitle="Select Credit Card"
                          value={newBillCreditAccountId}
                          options={creditCards.map(cc => ({
                            value: cc.id,
                            label: cc.name,
                            subtitle: `Balance: ${formatCurrency(cc.balance, currencySymbol)}`,
                            icon: 'creditCard',
                          }))}
                          onSelect={setNewBillCreditAccountId}
                        />
                      ) : (
                        <Text style={[ui.small, { color: '#F08B78' }]}>
                          No credit cards entered yet. Add one in the Accounts tab first.
                        </Text>
                      )}
                    </View>
                  ) : null}
                </View>

                {editingBill && (() => {
                  const linkedDebtId = Object.entries(data.loanBillPairingByDebtId ?? {}).find(([, relation]) => relation?.status === 'linked' && relation.billId === editingBill.id)?.[0];
                  const linkedDebt = linkedDebtId ? data.debts.find(debt => debt.id === linkedDebtId) : undefined;
                  if (!linkedDebtId) return null;
                  return (
                    <View style={[groupedCardStyle, { paddingVertical: 12, gap: 6 }]}>
                      <Text style={ui.heading}>Loan payment link</Text>
                      <Text style={ui.small}>{linkedDebt ? `${linkedDebt.name} · ${linkedDebt.category} · minimum ${formatCurrency(linkedDebt.minimumPayment, currencySymbol)} / month` : 'This recurring item has a saved loan link whose account is unavailable.'}</Text>
                      <Text style={ui.small}>This link changes Budget commitment/reminder grouping only. It does not create a payment or change a debt balance.</Text>

                    </View>
                  );
                })()}

                {editingBill && onDeleteRecurringBill ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`End recurring item ${editingBill.name}`}
                    onPress={() => requestEndBill(editingBill)}
                    style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Text style={{ color: '#F08B78', fontSize: 15, fontWeight: '600', textAlign: 'center' }}>End recurring item</Text>
                  </Pressable>
                ) : null}

                {showBillCategoryPicker ? (
                <AdaptiveModal visible={showBillCategoryPicker} transparent animationType="fade" onRequestClose={() => setShowBillCategoryPicker(false)}>
                  <TouchableWithoutFeedback onPress={() => setShowBillCategoryPicker(false)}>
                    <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end' }}>
                      <TouchableWithoutFeedback>
                        <View style={{ backgroundColor: palette.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderColor: palette.border, maxHeight: '72%', paddingBottom: bottomInsetPadding(insets.bottom, 16) }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: palette.border }}>
                            <Text style={{ fontSize: 17, fontWeight: '700', color: palette.text }}>Select Category</Text>
                            <Pressable accessibilityRole="button" accessibilityLabel="Close picker" onPress={() => setShowBillCategoryPicker(false)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                              <AppIcon name="close" size={20} color={palette.muted} />
                            </Pressable>
                          </View>
                          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ padding: 16, gap: 6 }} keyboardShouldPersistTaps="handled">
                             {BILL_CATEGORIES.map(option => {
                              const selected = option.value === newBillCategory;
                              return (
                                <Pressable
                                  key={option.value}
                                  accessibilityRole="button"
                                  accessibilityState={{ selected }}
                                  onPress={() => {
                                    setNewBillCategory(option.value);
                                    setShowBillCategoryPicker(false);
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
                                    <AppIcon name={option.icon ?? 'calendar'} size={18} color={selected ? palette.brand : palette.muted} />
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
                ) : null}

                {showBillDuePicker ? (
                <DueDayPickerModal
                  visible={showBillDuePicker}
                  value={parsedBillDueDay}
                  title="Select due date"
                  subtitle="Monthly recurring due date"
                  onSelect={day => {
                    if (day !== null) setNewBillDueDay(String(day));
                  }}
                  onClose={() => setShowBillDuePicker(false)}
                />
                ) : null}
                {showBillNextDuePicker ? (
                <CalendarDatePickerModal
                  visible={showBillNextDuePicker}
                  value={billNextDueDate}
                  defaultDate={todayStr}
                  timeZone={effectiveTimeZone}
                  title={registrationDateRequired ? 'Registration due date' : 'Next due date'}
                  allowClear={!registrationDateRequired}
                  onSelect={setBillNextDueDate}
                  onClose={() => setShowBillNextDuePicker(false)}
                />
                ) : null}
              </View>}
            </SheetModal>
            ) : null}

            {budgetLoanSheet !== null ? (
            <SheetModal
              visible={budgetLoanSheet !== null}
              onClose={() => setBudgetLoanSheet(null)}
              contentSized
              closeLabel="Close loan budget details"
              footer={budgetLoanSheet && (onOpenLoanDetails || onEditDebt) ? (
                <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Edit Details"
                    onPress={() => {
                      const targetId = budgetLoanSheet.id;
                      setBudgetLoanSheet(null);
                      (onOpenLoanDetails ?? onEditDebt)?.(targetId);
                    }}
                    style={{
                      minHeight: 48,
                      borderRadius: 12,
                      backgroundColor: ctaBg,
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexDirection: 'row',
                      gap: 6,
                    }}
                  >
                    <Text style={{ color: ctaFg, fontSize: 15, fontWeight: '700' }}>Edit Details →</Text>
                  </Pressable>
                </View>
              ) : undefined}
            >
              {budgetLoanSheet ? (() => {
                const isHomeLoan = budgetLoanSheet.category === 'Mortgage';
                const linkedBillId = uniqueHistoricalBillIdByDebtId(data.loanBillPairingByDebtId)[budgetLoanSheet.id];
                const linkedBill = linkedBillId ? allBillById.get(linkedBillId) : undefined;
                const paidFromLabel = linkedBill
                  ? (linkedBill.paymentMethod === 'credit'
                      ? (cardNames.get(linkedBill.creditAccountId ?? '') ?? undefined)
                      : 'Checking / Debit')
                  : undefined;
                const nextPaymentDate = budgetLoanSheet.dueDay !== null
                  ? obligationFirstDueDate(budgetLoanSheet.dueDay, todayStr, currencyCode)
                  : null;
                const rows: { label: string; value: string }[] = [
                  { label: 'Name', value: budgetLoanSheet.name },
                  { label: isHomeLoan ? 'Mort. Payment' : 'Monthly payment', value: formatCurrency(budgetLoanSheet.minimumPayment, currencySymbol) },
                  { label: 'Due', value: formatDueDayOfMonth(budgetLoanSheet.dueDay) },
                  ...(nextPaymentDate ? [{ label: 'Next payment', value: SHORT_DATE_YEAR_FMT.format(new Date(`${nextPaymentDate}T12:00:00`)) }] : []),
                  ...(paidFromLabel ? [{ label: 'Paid from', value: paidFromLabel }] : []),
                ];
                return (
                  <View style={{ gap: 14 }}>
                    <SheetFormHeader
                      centered
                      title={isHomeLoan ? 'Edit Mortgage Loan Budget' : 'Edit Auto Loan Budget'}
                      closeLabel="Close loan budget details"
                      onClose={() => setBudgetLoanSheet(null)}
                    />
                    <View style={groupedCardStyle}>
                      {rows.map((row, rowIndex) => (
                        <View
                          key={row.label}
                          style={[
                            rowStyle,
                            rowIndex < rows.length - 1 ? rowBorderStyle : undefined,
                          ]}
                        >
                          <Text style={[ui.text, { color: palette.muted }]}>{row.label}</Text>
                          <Text style={[ui.text, { fontWeight: '600', textAlign: 'right', flexShrink: 1 }]}>{row.value}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                );
              })() : null}
            </SheetModal>
            ) : null}

            {budgetAddPage !== null && !showAddBillModal && !endBillResult && !newAccountType && !capKey && !showIncomeModal ? (
            <SheetModal
              visible={budgetAddPage !== null && !showAddBillModal && !endBillResult && !newAccountType && !capKey && !showIncomeModal}
              onClose={dismissBudgetAddFlow}
              contentSized
              contentKey={budgetAddPage ?? undefined}
              closeLabel="Close Add Budget"
            >
              <View style={{ gap: 12 }}>
                {budgetAddPage === 'housing' || budgetAddPage === 'transportation' ? (
                  <View style={[ui.row, { gap: 8 }]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Back to Add Budget"
                      onPress={closeBudgetAddPage}
                      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <AppIcon name="chevronLeft" size={20} color={palette.text} />
                    </Pressable>
                    <Text accessibilityRole="header" style={[ui.heading, { flex: 1 }]}>{budgetAddPage === 'housing' ? 'Housing' : 'Transportation'}</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Close Add Budget"
                      onPress={dismissBudgetAddFlow}
                      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Text style={[ui.heading, { fontSize: 24 }]}>{"\u00d7"}</Text>
                    </Pressable>
                  </View>
                ) : (
                  <SheetFormHeader centered title="Add Budget" closeLabel="Close Add Budget" onClose={closeBudgetAddPage} />
                )}
                <View style={groupedCardStyle}>
                  {budgetAddRows.map(({ label, icon, action }, index) => (
                    <Pressable
                      key={label}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      onPress={() => handleBudgetAddAction(action)}
                      style={[rowStyle, index < budgetAddRows.length - 1 ? rowBorderStyle : undefined]}
                    >
                      <View style={[ui.row, { gap: 10, flex: 1 }]}>
                        <AppIcon name={icon} size={18} color={palette.brand} />
                        <Text style={[ui.text, { flex: 1, fontWeight: '600' }]}>{label}</Text>
                      </View>
                      <AppIcon name="chevronRight" size={16} color={palette.muted} />
                    </Pressable>
                  ))}
                </View>
              </View>
            </SheetModal>
            ) : null}
          </>
        );
      })()}

      {newAccountType ? (
        <UnifiedAccountEditorModal
          visible
          initialFilter="All"
          initialAccountType={newAccountType}
          lockAccountType
          activeDebtCount={data.debts.length}
          trackingMode={trackingMode}
          currencyCode={currencyCode}
          currencySymbol={currencySymbol}
          householdTimeZone={householdTimeZone}
          canEdit={canEdit}
          externalError={saveError}
          onClose={dismissBudgetAddFlow}
          onSaveNewDebt={saveBudgetAccount}
          onUpsertCashAccount={onUpsertCashAccount}
        />
      ) : null}

      {capKey !== null ? (
      <SheetModal visible={capKey !== null} onClose={closeSpendingLimit} contentSized>
        <View style={{ gap: 12 }}>
          <SheetFormHeader
            title={selectedLimitCategory?.title ?? (selectedLimitCategory?.amountExample ? `${selectedLimitCategory.label} monthly limit` : 'Monthly spending limit')}
            closeLabel="Close spending limit"
            onClose={closeSpendingLimit}
          />
          <View style={[ui.row, { gap: 6, flexWrap: 'wrap' }]}>
            {SPENDING_LIMIT_CATEGORIES.map(option => {
              const selected = capKey === option.key;
              return (
                <Pressable
                  key={option.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => openLimitEditor(option.key)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: 12,
                    backgroundColor: selected ? palette.brand : palette.raised,
                    borderWidth: 1,
                    borderColor: selected ? palette.brand : palette.border,
                  }}
                >
                  <Text style={[ui.small, { color: selected ? ctaFg : palette.text, fontWeight: selected ? '700' : '600' }]}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <FormField
            label="Monthly limit"
            prefix={currencySymbol}
            accessibilityLabel="Monthly limit amount"
            keyboardType="decimal-pad"
            value={capAmount}
            onChangeText={value => setCapAmount(previous => acceptMoneyEdit(previous, value, currencyCode))}
            placeholder={selectedLimitCategory?.amountExample ?? '0.00'}
            error={capError || null}
          />
          {(onSaveVariableCategoryRollovers || onSaveVariableCategoryCapSettings) ? (
            <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 }]}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={[ui.small, { color: palette.text, fontWeight: '700' }]}>Roll over unused amount</Text>
              </View>
              <Switch
                accessibilityLabel="Roll over unused amount"
                value={capRollover}
                onValueChange={setCapRollover}
                trackColor={{ false: isLight ? '#AAB5AE' : '#59645E', true: isLight ? '#49CC68' : '#84FB7F' }}
                thumbColor={capRollover ? (isLight ? '#FFFFFF' : '#0B120D') : (isLight ? '#F7F9F8' : '#D7DEDA')}
                ios_backgroundColor={isLight ? '#AAB5AE' : '#59645E'}
              />
            </View>
          ) : null}
          <Pressable accessibilityRole="button" disabled={capBusy} onPress={() => void saveSpendingLimit()} style={[ui.button, { backgroundColor: ctaBg, borderColor: ctaBg, alignItems: 'center', opacity: capBusy ? 0.45 : 1 }]}>
            <Text style={[ui.buttonText, { color: ctaFg }]}>{capBusy ? 'Saving…' : 'Save'}</Text>
          </Pressable>
        </View>
      </SheetModal>
      ) : null}
      {showIncomeModal ? (
      <SheetModal
        visible={showIncomeModal}
        onClose={closeIncomeEditor}
        contentSized
        footer={(() => {
          const parsedAmount = parseMoneyInput(incomeAmount, currencyCode);
          const amountInvalid = parsedAmount === null || (incomeEditorId === 'primary' ? parsedAmount < 0 : parsedAmount <= 0);
          const saveDisabled = incomeBusy || !incomeFrequency || !incomeName.trim() || amountInvalid;
          return (
            <View style={{ paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: palette.border, gap: 8 }}>
              <Pressable accessibilityRole="button" accessibilityLabel="Save income" disabled={saveDisabled} onPress={() => void saveIncome()} style={[ui.button, { backgroundColor: ctaBg, borderColor: ctaBg, alignItems: 'center', opacity: saveDisabled ? 0.45 : 1 }]}>
                <Text style={[ui.buttonText, { color: ctaFg }]}>{incomeBusy ? 'Saving…' : 'Save income'}</Text>
              </Pressable>
              {incomeEditorId !== 'primary' && incomeEditorId !== 'new' ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Remove income" disabled={incomeBusy} onPress={() => setConfirmRemoveIncome(true)} style={[ui.button, { alignItems: 'center', backgroundColor: 'transparent', borderColor: '#F08B78', opacity: incomeBusy ? 0.45 : 1 }]}>
                  <Text style={[ui.buttonText, { color: '#F08B78' }]}>Remove income</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })()}
      >
        <View style={{ gap: 12 }}>
          <SheetFormHeader title={incomeEditorId === 'new' ? 'Add income' : 'Edit Income Budget'} closeLabel="Close income editor" onClose={closeIncomeEditor} />

          <View style={{ padding: 14, gap: 12, borderRadius: 18, backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border }}>
            <Text style={[ui.heading, { fontSize: 15 }]}>Source & Schedule</Text>
            <FormField
              label="Income source name"
              required
              accessibilityLabel="Income source name"
              value={incomeName}
              onChangeText={setIncomeName}
              maxLength={512}
              placeholder="Salary, side income"
            />
            <View style={{ gap: 5 }}>
              <Text style={ui.small}>Pay frequency *</Text>
              <SelectDropdown accessibilityLabel="Pay frequency" sheetTitle="Select pay frequency" placeholder="Select frequency" value={incomeFrequency} options={PAY_FREQUENCY_OPTIONS.map(option => ({ value: option.value, label: option.label }))} onSelect={setIncomeFrequency} />
            </View>
            {incomeFrequency === 'weekly' || incomeFrequency === 'biweekly' || incomeFrequency === 'monthly' ? (
              <View style={{ gap: 5 }}>
                <Text style={ui.small}>Next payday (Optional)</Text>
                <View style={[ui.row, { gap: 8 }]}>
                  <Pressable accessibilityRole="button" accessibilityLabel={incomePaydayDate ? `Next payday ${formatShortDate(incomePaydayDate)}` : 'Select payday'} onPress={() => setShowIncomePaydayPicker(true)} style={[ui.button, { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minWidth: 0 }]}>
                    <View style={[ui.row, { gap: 8, flex: 1, minWidth: 0 }]}>
                      <AppIcon name="calendar" size={16} color={palette.brand} />
                      <Text numberOfLines={1} style={[ui.text, { color: incomePaydayDate ? palette.text : palette.muted, flex: 1 }]}>
                        {incomePaydayDate ? SHORT_DATE_YEAR_FMT.format(new Date(`${incomePaydayDate}T12:00:00`)) : 'Select payday'}
                      </Text>
                    </View>
                    <AppIcon name="chevronDown" size={15} color={palette.muted} />
                  </Pressable>
                  {incomePaydayDate ? (
                    <Pressable accessibilityRole="button" accessibilityLabel="Clear payday" onPress={() => setIncomePaydayDate('')} style={[ui.button, { minWidth: 52, justifyContent: 'center', paddingHorizontal: 10 }]}>
                      <Text style={[ui.small, { color: palette.muted, fontWeight: '700' }]}>Clear</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : null}
            {incomeFrequency === 'twice_monthly' ? (
              <View style={{ gap: 8 }}>
                <Text style={ui.small}>Paydays</Text>
                <View style={[ui.row, { flexWrap: 'wrap', gap: 6 }]}>
                  {[
                    { label: '1st & 15th', days: [1, 15] as const },
                    { label: '15th & Last', days: [15, 31] as const },
                  ].map(preset => {
                    const selected = Number(incomeSemiMonthlyDay1) === preset.days[0] && Number(incomeSemiMonthlyDay2) === preset.days[1];
                    return (
                      <Pressable key={preset.label} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => {
                        setIncomeSemiMonthlyDay1(String(preset.days[0]));
                        setIncomeSemiMonthlyDay2(String(preset.days[1]));
                      }} style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: selected ? palette.brand : palette.border, backgroundColor: selected ? palette.tint : palette.surface }}>
                        <Text style={[ui.small, { color: selected ? palette.brand : palette.text, fontWeight: '700' }]}>{preset.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={[ui.row, { gap: 8 }]}>
                  <View style={{ flex: 1, gap: 5 }}>
                    <Text style={ui.small}>Day 1</Text>
                    <SelectDropdown accessibilityLabel="Payday day 1" sheetTitle="Select first payday" value={incomeSemiMonthlyDay1} options={SEMI_MONTHLY_DAY_OPTIONS} onSelect={setIncomeSemiMonthlyDay1} />
                  </View>
                  <View style={{ flex: 1, gap: 5 }}>
                    <Text style={ui.small}>Day 2</Text>
                    <SelectDropdown accessibilityLabel="Payday day 2" sheetTitle="Select second payday" value={incomeSemiMonthlyDay2} options={SEMI_MONTHLY_DAY_OPTIONS} onSelect={setIncomeSemiMonthlyDay2} />
                  </View>
                </View>
              </View>
            ) : null}
          </View>

          <View style={{ padding: 14, gap: 12, borderRadius: 18, backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border }}>
            <Text style={[ui.heading, { fontSize: 15 }]}>Paycheck Amounts</Text>
            <FormField
              label="Net per pay period"
              required
              prefix={currencySymbol}
              accessibilityLabel="Net income per pay period"
              keyboardType="decimal-pad"
              value={incomeAmount}
              onChangeText={value => setIncomeAmount(previous => acceptMoneyEdit(previous, value, currencyCode))}
              placeholder="0.00"
            />
            <FormField
              label="Gross per pay period"
              optional
              prefix={currencySymbol}
              accessibilityLabel="Gross income per pay period"
              keyboardType="decimal-pad"
              value={incomeGrossAmount}
              onChangeText={value => setIncomeGrossAmount(previous => acceptMoneyEdit(previous, value, currencyCode))}
              placeholder="0.00"
            />
            {incomeFrequency ? (() => {
              const paydayDate = incomePaydayDate && isValidDateOnlyInput(incomePaydayDate) ? parseDateOnly(incomePaydayDate) : null;
              const semiMonthlyDays = normalizeSemiMonthlyDays([Number(incomeSemiMonthlyDay1), Number(incomeSemiMonthlyDay2)]);
              const paydayCount = getPaydayCountInMonth(spendingMonth, incomeFrequency, paydayDate, semiMonthlyDays);
              const net = calculateMonthIncomeForSource(parseMoneyInput(incomeAmount, currencyCode) ?? 0, incomeFrequency, spendingMonth, paydayDate, semiMonthlyDays, currencyCode);
              const grossInput = incomeGrossAmount.trim() ? parseMoneyInput(incomeGrossAmount, currencyCode) : null;
              const gross = grossInput !== null && grossInput > 0
                ? calculateMonthIncomeForSource(grossInput, incomeFrequency, spendingMonth, paydayDate, semiMonthlyDays, currencyCode)
                : null;
              return (
                <View style={{ padding: 11, borderRadius: 12, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border }}>
                  <View style={[ui.row, { justifyContent: 'space-between', gap: 8, marginBottom: 8 }]}>
                    <Text style={[ui.small, { color: palette.text, fontWeight: '700', flex: 1 }]}>{`${spendingMonthLabel} · ${paydayCount} ${paydayCount === 1 ? 'payday' : 'paydays'}`}</Text>
                    <Text style={[ui.small, { color: posInkColor, fontWeight: '800' }]}>Net {formatCurrency(net, currencySymbol)}</Text>
                  </View>
                  {gross !== null ? <Text style={[ui.small, { textAlign: 'right', color: palette.muted, fontWeight: '600' }]}>{`Gross ${formatCurrency(gross, currencySymbol)}`}</Text> : null}
                </View>
              );
            })() : null}
            {!!addBillError ? <Text accessibilityRole="alert" style={[ui.small, { color: '#F08B78' }]}>{addBillError}</Text> : null}
          </View>
        </View>
      </SheetModal>
      ) : null}
      {showIncomePaydayPicker ? (
      <CalendarDatePickerModal
        visible={showIncomePaydayPicker}
        value={incomePaydayDate}
        defaultDate={todayStr}
        timeZone={effectiveTimeZone}
        title="Next payday"
        allowClear
        onSelect={setIncomePaydayDate}
        onClose={() => setShowIncomePaydayPicker(false)}
      />
      ) : null}

      {confirmEndBill !== null ? (
      <ConfirmModal
        visible={confirmEndBill !== null}
        title="End recurring item and remove future entries?"
        message={confirmEndBill?.message ?? ''}
        confirmLabel="End recurring item"
        busy={endingBillBusy}
        onCancel={() => setConfirmEndBill(null)}
        onConfirm={() => {
          const target = confirmEndBill;
          if (!target || !onDeleteRecurringBill || billSaveBusyRef.current) return;
          billSaveBusyRef.current = true;
          setEndingBillBusy(true);
          setAddBillError('');
          void onDeleteRecurringBill(target.bill.id, target.snapshotToken).then(outcome => {
            setConfirmEndBill(null);
            if (outcome.status === 'pending') {
              setEndBillResult({
                title: 'Removal pending confirmation',
                summary: outcome.message ?? 'Server confirmation is still pending.',
                tone: 'warning',
              });
            } else if (outcome.status === 'partial') {
              setEndBillResult({
                title: 'Removal incomplete',
                summary: outcome.message ?? `${outcome.deletedTransactions} of ${outcome.totalTransactions} future ledger items were confirmed deleted. Some work remains.`,
                tone: 'warning',
              });
            } else if (outcome.status === 'confirmed') {
              setEndBillResult({
                title: 'Recurring item ended',
                summary: outcome.message ?? `${outcome.deletedTransactions} future-cycle transaction(s) were confirmed deleted. Recorded prepayments and their balance effects were preserved.`,
                tone: 'success',
              });
            }
            if (shouldDismissRecurringBillEditor(outcome)) {
              setShowAddBillModal(false);
              setEditingBill(null);
            }
          }).catch(err => {
            setConfirmEndBill(null);
            setAddBillError(err instanceof Error ? err.message : 'Unable to end this recurring item.');
          }).finally(() => {
            billSaveBusyRef.current = false;
            setEndingBillBusy(false);
          });
        }}
      />
      ) : null}



      {confirmRemoveIncome ? (
      <ConfirmModal
        visible={confirmRemoveIncome}
        title="Remove income source?"
        message={`Remove ${data.additionalIncomes.find(item => item.id === incomeEditorId)?.name ?? 'this income source'}? It will no longer be included in your income totals.`}
        confirmLabel="Remove source"
        busy={incomeBusy}
        onCancel={() => setConfirmRemoveIncome(false)}
        onConfirm={() => {
          setConfirmRemoveIncome(false);
          void removeIncome();
        }}
      />
      ) : null}
    </FinancialScreen>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  flex1MinW0: { flex: 1, minWidth: 0 },
  flexShrink1: { flexShrink: 1 },
  alignEnd: { alignItems: 'flex-end' },
  alignEndShrink0: { alignItems: 'flex-end', flexShrink: 0 },
  mb12: { marginBottom: 12 },
  rowBetween8: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowGap8Center: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowGap8Flex1: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  rowGap6Nowrap: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'nowrap' },
  rowGap9Flex1MinW0: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1, minWidth: 0 },
  viewerNotice: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#222A25',
    backgroundColor: '#1C2721',
  },
  viewerNoticeText: { color: '#F1F5F2', fontSize: 13, lineHeight: 18, fontWeight: '600' },
  monthSwitcher: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 4,
    borderRadius: 18,
    backgroundColor: '#141816',
    borderWidth: 1,
    borderColor: '#222A25',
  },
  monthSwitcherButton: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  monthSwitcherLabel: { color: '#F1F5F2', fontSize: 12, lineHeight: 18, fontWeight: '700', minWidth: 58, textAlign: 'center' },
  incomeCardPress: { padding: 16, gap: 12 },
  incomeHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  incomeLabelWrap: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  cardTitleSmall: { color: '#728078', fontSize: 14, lineHeight: 18, fontWeight: '600' },
  estimatedBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  estimatedBadgeText: { fontSize: 11, fontWeight: '700' },
  incomeActionChip: {
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#141816',
    borderWidth: 1,
    borderColor: '#222A25',
  },
  incomeActionChipText: { color: '#F1F5F2', fontSize: 12, fontWeight: '700' },
  incomeAmount: { color: '#F1F5F2', fontSize: 36, marginTop: 2, letterSpacing: -1, fontWeight: '800' },
  incomeAmountUnset: { color: '#728078', fontSize: 36, marginTop: 2, letterSpacing: -1, fontWeight: '800' },
  incomeQuote: { textAlign: 'right', maxWidth: 145, paddingTop: 4 },
  breakdownCard: { paddingHorizontal: 0, paddingTop: 14, paddingBottom: 6, borderRadius: 20, gap: 0 },
  breakdownHeader: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#222A25',
  },
  breakdownSummaryWrap: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#222A25',
  },
  plannedSummaryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'stretch' },
  plannedSummaryCol: { flexGrow: 1, flexBasis: 122, alignItems: 'flex-end', justifyContent: 'center' },
  plannedAmountText: { color: '#F1F5F2', fontSize: 18, fontWeight: '700', letterSpacing: -0.2, marginTop: 2 },
  plannedSubText: { color: '#728078', fontSize: 11.5, lineHeight: 18 },
  statusBoxBase: { flexGrow: 1, flexBasis: 148, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  statusBoxLabel: { color: '#F1F5F2', fontSize: 14, lineHeight: 18, fontWeight: '700' },
  statusBoxValue: { fontSize: 21, fontWeight: '800', letterSpacing: -0.2, marginTop: 2 },
  catRowContainer: { paddingVertical: 12, paddingHorizontal: 16, gap: 9 },
  catRowContainerBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#222A25',
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 9,
  },
  catIconCircle: { width: 34, height: 34, borderRadius: 17, borderWidth: 0, alignItems: 'center', justifyContent: 'center' },
  catTitleText: { color: '#F1F5F2', fontSize: 16, fontWeight: '800', letterSpacing: -0.2, flexShrink: 1 },
  catPctPill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, flexShrink: 0 },
  catPctText: { fontSize: 12, lineHeight: 18, fontWeight: '700' },
  valueRight: { color: '#F1F5F2', fontSize: 17, fontWeight: '700', textAlign: 'right' },
  catBarTrack: { height: 9, borderRadius: 5, overflow: 'hidden', backgroundColor: '#24302A' },
  catBarTrackOutlined: { borderWidth: 1 },
  catBarFill: { height: '100%', borderRadius: 5 },
  catExpandedWrap: { paddingTop: 6, paddingLeft: 40, paddingRight: 15 },
  lineItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#222A25',
    paddingTop: 10,
  },
  paidLabel: { color: '#86E3B8', fontSize: 13, lineHeight: 18, fontWeight: '800' },
  editPayoffRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, gap: 8 },
  smallRight: { color: '#728078', fontSize: 13, lineHeight: 18, textAlign: 'right' },
  expRow: { paddingVertical: 9, paddingHorizontal: 16, gap: 6 },
  expRowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#222A25', paddingVertical: 9, paddingHorizontal: 16, gap: 6 },
  expDot: { width: 10, height: 10, borderRadius: 5 },
  expSubtitle: { color: '#728078', fontSize: 13, lineHeight: 18, marginTop: 1 },
  expRightCol: { alignItems: 'flex-end', maxWidth: '42%', minWidth: 0 },
  expPct: { color: '#728078', fontSize: 13, lineHeight: 18, marginTop: 2 },
});
