import { StatementCatchUpModal } from '../components/StatementCatchUpModal';
import type { HouseholdContext } from '../household-context';
import { PeriodDateSheet } from '../components/PeriodDateSheet';
import { AdaptiveModal } from '../components/ModalOverlay';
import { ConfirmModal } from '../components/ConfirmModal';
import { extractBillIdFromTxId, extractBillIdsFromMemo, transactionHasBillId } from '../finance/bill-identity';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { Alert, StyleSheet, TouchableWithoutFeedback } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable, ScrollView, Text, TextInput, View, appearanceColor, useNativeAppearance } from '../components/NativeAppearance';
import { payActionColors } from '../components/appearance-theme';
import { AppIcon } from '../components/AppIcon';
import { AccountMark } from '../components/AccountMark';
import { AmountText } from '../components/AmountText';
import { Card, FinancialScreen, ui } from '../components/FinancialScreen';
import { InspireCornerArt } from '../components/InspireArt';
import { ObligationCalendar } from '../components/ObligationCalendar';
import { ObligationPaySheet, type PayNowTarget } from '../components/ObligationPaySheet';
import { SubscriptionCreepCard } from '../components/SubscriptionCreepCard';
import { auditLegacyLoanPairings, linkedDebtByBillId, type LoanBillPairingMap } from '../finance/loan-bill-pairing';
import { filterTransactionsForFocus, summarizeAssetsHistoryTiles } from '../finance/focus-scope';
import { calculateSubscriptionCreepSummary, checkEntryPriceHike } from '../finance/phase-c';
import { SelectDropdown, type DropdownOption } from '../components/SelectDropdown';
import { SheetFormHeader, SheetModal } from '../components/SheetModal';
import { CalendarDatePickerModal } from '../components/DatePickerModal';
import { formatCurrency, acceptMoneyEdit, canSuggestLoanPaymentSplit, formatEditableMoney, parseMoneyInput, resolveAutoLoanSplitSuggestion, suggestLoanPaymentSplit, type DebtItem, type IrregularBillSchedule, type PayFrequency, type AdditionalIncomeSource } from '../onboarding-domain';
import {
  classifyCategoryDirection,
  calculateTransactionBalanceDelta,
  isNonSpendingTransferCategory,
  isPaidOffAccountArchived,
  type LedgerTransaction,
  type TransactionCategory,
} from '../finance/ledger';
import type { CashAccount, SavingsGoal } from '../finance/cash-accounts';
import { makeMoney, moneyFromMajor, moneyToMajor, parseMoney, addMoney, type Money } from '../finance/money';
import { currentHouseholdDate, currentHouseholdMonth, getNextMonthString, getPreviousMonthString, parseDateOnly, type DateOnly } from '../finance/calendar';
import { resolveRecurringBillDate, type RecurringBill } from '../finance/recurring-bills';
import { autoTagTransactionForBills, findUnassignedPaymentsForObligation, getScheduledObligationRows, getTransactionCycleDate, resolveEffectiveDebtSchedule, shiftMonthString, sortScheduledObligationRows, type ScheduledObligationRow } from '../finance/payment-matching';
import { getTransactionVisibleInterestAndFeesMinor } from '../finance/recap';
import { getObligationCycle, type ObligationSchedules } from '../finance/obligation-schedule';
import { AnnualFeeSchedule, getAnnualFeeRows } from '../components/AnnualFeeSchedule';
import { clampDate, firstEligibleSplitTerm, getPlannedDebtInstallments, resolveDebtSplitPlanState, type DebtPaymentSplitPlansByDebtId, type BillPaymentSplitPlansByBillId, type PlannedDebtInstallment } from '../finance/debt-payment-split';
import { getCurrency } from '../finance/currencies';
import { detectRecurringCandidates, buildSplitTransactionPayloads } from '../finance/csv';
import {
  EMPTY_PAYEE_MEMORY_STATE,
  lookupPayeeMemory,
  recordPayeeMemory,
  type PayeeMemoryEntry,
  type PayeeMemoryStoreState,
} from '../finance/payee-memory';
import { loadPayeeMemoryState, savePayeeMemoryState } from '../payee-memory-storage';
import { bottomInsetPadding } from '../components/bottom-inset';
import { DEFAULT_TAB_UI_PREFERENCES, useSetTabUiPreferences, useTransactionsUiPreferences, type HistorySortOption, type HistoryTransactionTypeFilter, type TabUiPreferences, type TransactionsDateFilter } from '../components/TabShellContext';
import { formatHistoryPeriodLabel, formatTransactionCategoryLabel, sortHistoryTransactions } from '../finance/transaction-history-filter';
import {
  PURCHASE_TAG_OPTIONS,
  formatPurchaseTagLabel,
  isPurchaseTag,
  resolveTransactionPurchaseTag,
  transactionHasAnyBillMarker,
  type PurchaseTag,
} from '../finance/purchase-tags';

const SHORT_MONTH_DAY_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const SHORT_MONTH_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
const HISTORY_DATE_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const LONG_MONTH_FMT = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const HISTORY_DATE_CACHE = new Map<string, string>();
const HISTORY_PAGE_SIZE = 30;
const EMPTY_BILL_ID_SET = new Set<string>();
const EMPTY_SCHEDULED_ROWS: ScheduledObligationRow[] = [];
const EMPTY_PLANNED_INSTALLMENTS: ReturnType<typeof getPlannedDebtInstallments> = [];
const EMPTY_RECURRING_CANDIDATES: ReturnType<typeof detectRecurringCandidates> = [];

const formatHistoryDate = (isoDate: string): string => {
  let formatted = HISTORY_DATE_CACHE.get(isoDate);
  if (formatted !== undefined) return formatted;
  formatted = HISTORY_DATE_FMT.format(new Date(`${isoDate}T12:00:00`));
  if (HISTORY_DATE_CACHE.size > 2000) HISTORY_DATE_CACHE.clear();
  HISTORY_DATE_CACHE.set(isoDate, formatted);
  return formatted;
};

const normalizeDisplayName = (text: string) =>
  text.replace(/\b([A-Z]{4,})\b/g, w => w[0] + w.slice(1).toLowerCase());

const formatShortMonthDay = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return isoDate;
  return SHORT_MONTH_DAY_FMT.format(new Date(Date.UTC(year, month - 1, day)));
};

const formatTransactionSourceLabel = (source?: string, memo?: string | null): string => {
  if (source === 'recurring_bill') {
    return memo?.startsWith('Auto-recorded recurring bill') ? 'Auto-Bill' : 'Bill Payment';
  }
  if (source === 'reconciliation') return 'Reconciliation';
  if (source === 'manual') return 'Manual';
  return source ? source.replace(/_/g, ' ') : 'Manual';
};

type CategoryChoice = {
  label: string;
  category: TransactionCategory;
  isDebt: boolean;
  purchaseTag?: PurchaseTag;
};

const CATEGORY_CHOICES: CategoryChoice[] = [
  { label: 'Payment', category: 'payment', isDebt: true },
  { label: 'Purchase', category: 'purchase', isDebt: true },
  { label: 'Utilities', category: 'utilities', isDebt: true },
  { label: 'Subscription', category: 'subscription', isDebt: true },
  { label: 'Interest', category: 'interest', isDebt: true },
  { label: 'Fee', category: 'fee', isDebt: true },
  { label: 'Refund', category: 'refund', isDebt: true },
  { label: 'Transfer', category: 'transfer', isDebt: false },
  { label: 'Cash / Debit', category: 'debit_spending', isDebt: false },
  { label: 'Groceries', category: 'debit_spending', isDebt: false, purchaseTag: 'groceries' },
  { label: 'Shopping', category: 'debit_spending', isDebt: false, purchaseTag: 'shopping' },
];

type BulkAddRow = {
  id: string;
  category: TransactionCategory;
  accountId: string;
  cashAccountId: string;
  toCashAccountId: string;
  amount: string;
  date: string;
  payee: string;
  memo: string;
  purchaseTag?: PurchaseTag | null;
  detailsOpen: boolean;
};

function isFormPurchaseTagEligible(
  category: TransactionCategory,
  debt?: Pick<DebtItem, 'category'> | null,
): boolean {
  if (category === 'debit_spending') return true;
  if (category === 'purchase') return debt?.category === 'Credit card';
  return false;
}

function parseSpendingAccountSelection(
  selection: string,
  debtById: ReadonlyMap<string, DebtItem>,
  cashAccountById: ReadonlyMap<string, CashAccount>,
): { isCreditCard: boolean; accountId: string | null; cashAccountId: string | null; debt?: DebtItem } {
  if (selection.startsWith('debt:')) {
    const debt = debtById.get(selection.slice(5));
    if (debt?.category === 'Credit card') {
      return { isCreditCard: true, accountId: debt.id, cashAccountId: null, debt };
    }
  }
  if (selection.startsWith('cash:')) {
    const cashId = selection.slice(5);
    if (cashId && cashAccountById.has(cashId)) {
      return { isCreditCard: false, accountId: null, cashAccountId: cashId };
    }
  }
  return { isCreditCard: false, accountId: null, cashAccountId: null };
}

function resolveDefaultSpendAccountSelection(
  selectedDebt: Pick<DebtItem, 'id' | 'category'> | undefined,
  cashAccounts: readonly Pick<CashAccount, 'id'>[],
  includeCreditCards: boolean,
): string {
  if (includeCreditCards && selectedDebt?.category === 'Credit card') {
    return `debt:${selectedDebt.id}`;
  }
  if (cashAccounts[0]) {
    return `cash:${cashAccounts[0].id}`;
  }
  return 'cash:';
}

const PURCHASE_TAG_CHOICES: readonly { value: PurchaseTag | null; label: string }[] = [
  { value: null, label: 'None' },
  ...PURCHASE_TAG_OPTIONS.map(option => ({ value: option.value, label: option.label })),
];

function PurchaseTagPills({
  value,
  onChange,
  disabled = false,
}: {
  value: PurchaseTag | null;
  onChange: (next: PurchaseTag | null) => void;
  disabled?: boolean;
}) {
  const { palette } = useNativeAppearance();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}>
      {PURCHASE_TAG_CHOICES.map(option => {
        const isSelected = value === option.value;
        return (
          <Pressable
            key={option.value ?? 'none'}
            accessibilityRole="button"
            accessibilityLabel={`Tag: ${option.label}`}
            accessibilityState={{ selected: isSelected, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={{
              minHeight: 32,
              paddingHorizontal: 11,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: isSelected ? palette.brand : palette.border,
              backgroundColor: isSelected ? palette.tint : palette.surface,
              justifyContent: 'center',
              opacity: disabled ? 0.55 : 1,
            }}
          >
            <Text style={{ color: isSelected ? palette.brand : palette.muted, fontSize: 12.5, fontWeight: isSelected ? '700' : '600' }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const EMPTY_TRANSACTIONS: LedgerTransaction[] = [];
const EMPTY_DEBTS: DebtItem[] = [];
const EMPTY_BILLS: RecurringBill[] = [];
const EMPTY_STRING_LIST: readonly string[] = [];
const EMPTY_CASH_ACCOUNTS: CashAccount[] = [];
const EMPTY_SAVINGS_GOALS: SavingsGoal[] = [];

const TYPE_FILTER_OPTIONS: readonly {
  key: HistoryTransactionTypeFilter;
  label: string;
  categories: readonly TransactionCategory[];
}[] = [
  { key: 'payments', label: 'Payments', categories: ['payment'] },
  { key: 'bills', label: 'Bills', categories: ['debit_bill', 'subscription', 'utilities'] },
  { key: 'purchases', label: 'Purchases', categories: ['purchase', 'debit_spending'] },
  { key: 'transfers', label: 'Transfers & Goals', categories: ['transfer', 'cash_deposit', 'cash_withdrawal', 'goal_contribution', 'goal_withdrawal'] },
  { key: 'interest_fees', label: 'Interest & fees', categories: ['interest', 'fee', 'annual_fee'] },
  { key: 'refunds_adjustments', label: 'Refunds & adj.', categories: ['refund', 'credit_adjustment', 'balance_adjustment', 'interest_adjustment'] },
];

type AccountTypeKey = 'credit_cards' | 'home' | 'auto' | 'subscriptions' | 'utilities' | 'insurance' | 'other' | 'paid_off';
type AccountQuickGroupKey = 'credit_cards' | 'home' | 'auto' | 'bills' | 'other' | 'paid_off';
type AccountTypeOption = { id: string; label: string };
type AccountTypeGroup = { key: AccountTypeKey; label: string; options: AccountTypeOption[] };
type AccountQuickGroup = { key: AccountQuickGroupKey; label: string; options: AccountTypeOption[] };

const TransactionHistoryRow = memo(function TransactionHistoryRow({
  tx,
  targetDebt,
  debtById,
  cashAccountById,
  savingsGoalById,
  identifiedBillName,
  linkedDebtName,
  currencySymbol,
  isLight,
  mutedColor,
  textColor,
  canEdit,
  onPress,
}: {
  tx: LedgerTransaction;
  targetDebt: DebtItem | undefined;
  debtById: Map<string, DebtItem>;
  cashAccountById: Map<string, CashAccount>;
  savingsGoalById: Map<string, SavingsGoal>;
  identifiedBillName: string | undefined;
  linkedDebtName: string | undefined;
  currencySymbol: string;
  isLight: boolean;
  mutedColor: string;
  textColor: string;
  canEdit: boolean;
  onPress: (tx: LedgerTransaction) => void;
}) {
  const { palette } = useNativeAppearance();
  const dir = classifyCategoryDirection(tx.category);
  const fromCashName = tx.cashAccountId ? cashAccountById.get(tx.cashAccountId)?.name : undefined;
  const toCashName = tx.toCashAccountId ? cashAccountById.get(tx.toCashAccountId)?.name : undefined;
  const goalName = tx.savingsGoalId ? savingsGoalById.get(tx.savingsGoalId)?.name : undefined;
  const accountLabel = tx.category === 'transfer'
    ? (fromCashName && toCashName ? `${fromCashName} → ${toCashName}` : 'Internal Transfer')
    : tx.category === 'goal_contribution' || tx.category === 'goal_withdrawal'
      ? (goalName ?? 'Savings Goal')
      : tx.accountId === null
        ? fromCashName ?? linkedDebtName ?? identifiedBillName ?? 'Checking'
        : targetDebt?.name || 'Debt Account';
  const isPayment = dir === 'decrease_debt';
  const isCharge = dir === 'increase_debt';
  const isPaymentLikePayee = isPayment && (!tx.payee || /^Payment\b/i.test(tx.payee) || tx.category === 'payment');
  const isBalanceAdj = tx.category === 'credit_adjustment' || tx.category === 'balance_adjustment' || /^Reconciliation credit adjustment$/i.test(tx.payee || '');
  const primaryLabel = isPaymentLikePayee ? accountLabel : isBalanceAdj ? 'Balance Adjustment' : (tx.payee || accountLabel);
  const categoryLabel = formatTransactionCategoryLabel(tx.category);
  const amountFormatted = formatCurrency(moneyToMajor(tx.amount), currencySymbol);
  const cycleDate = getTransactionCycleDate(tx);
  const appliesTag = cycleDate ? ` · For ${formatShortMonthDay(cycleDate)}` : '';
  const detail = primaryLabel === accountLabel ? categoryLabel : `${accountLabel} · ${categoryLabel}`;
  const purchaseTag = resolveTransactionPurchaseTag(tx, debtById);
  const showMemo = Boolean(tx.memo && !tx.memo.includes('[bill:') && tx.source !== 'recurring_bill'
    && !(cycleDate && tx.memo === `Payment for ${cycleDate}` && tx.category === 'payment'));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${canEdit ? 'Edit' : 'View'} transaction ${primaryLabel}, ${detail}${appliesTag}${tx.isPending ? ', Pending' : ''}`}
      onPress={() => onPress(tx)}
    >
      <View style={{ paddingHorizontal: 14, paddingVertical: 10 }}>
        <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }]}>
          <View style={[ui.row, { gap: 9, flexGrow: 1, flexBasis: 145, minWidth: 0, alignItems: 'center' }]}>
            <AccountMark name={accountLabel} category={targetDebt?.category} size={34} />
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <View style={[ui.row, { gap: 6, flexWrap: 'wrap', alignItems: 'center' }]}>
                <Text numberOfLines={2} style={[ui.heading, { fontSize: 14.5, fontWeight: '700', flexShrink: 1 }]}>{primaryLabel}</Text>
                {purchaseTag ? (
                  <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: palette.tint, borderWidth: 1, borderColor: palette.border }}>
                    <Text style={{ color: palette.brand, fontSize: 10.5, lineHeight: 13, fontWeight: '700', includeFontPadding: false }}>
                      {formatPurchaseTagLabel(purchaseTag)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={cycleDate ? undefined : 2} style={[ui.small, { fontSize: 12, color: mutedColor }]}>
                {`${detail}${appliesTag}`}
              </Text>
              {showMemo ? (
                <Text numberOfLines={1} style={[ui.small, { fontSize: 11.5, lineHeight: 15, color: mutedColor, includeFontPadding: false }]}>
                  {tx.memo}
                </Text>
              ) : null}
            </View>
          </View>
          <View style={[ui.row, { gap: 6, alignItems: 'center', maxWidth: '100%', marginLeft: 'auto' }]}>
            <View style={{ alignItems: 'flex-end', gap: 1 }}>
              <AmountText
                style={[ui.value, { fontSize: 15, fontWeight: '700', textAlign: 'right', color: isPayment ? palette.posInk : isCharge ? palette.neg : textColor }]}
                value={isPayment ? `−${amountFormatted}` : isCharge ? `+${amountFormatted}` : amountFormatted}
              />
              {tx.isPending ? (
                <Text style={{ color: isLight ? '#C6840C' : '#FBBF24', fontSize: 11, lineHeight: 14, fontWeight: '600', includeFontPadding: false }}>Pending</Text>
              ) : tx.source === 'recurring_bill' ? (
                <View style={[ui.row, { gap: 3 }]}>
                  <AppIcon name="check" size={12} color={palette.posInk} />
                  <Text style={{ color: mutedColor, fontSize: 11, lineHeight: 14, fontWeight: '500', includeFontPadding: false }}>
                    {formatTransactionSourceLabel(tx.source, tx.memo)}
                  </Text>
                </View>
              ) : tx.source === 'reconciliation' ? (
                <Text style={{ color: palette.neg, fontSize: 11, lineHeight: 14, fontWeight: '500', includeFontPadding: false }}>Reconciled</Text>
              ) : null}
            </View>
            <AppIcon name="chevronRight" size={15} color={mutedColor} />
          </View>
        </View>
      </View>
    </Pressable>
  );
});

type HistoryTransactionRowEntry = {
  tx: LedgerTransaction;
  targetDebt: DebtItem | undefined;
  identifiedBillName: string | undefined;
  linkedDebtName: string | undefined;
};

type HistoryTransactionGroup = {
  key: string;
  dateLabel: string;
  rows: HistoryTransactionRowEntry[];
};

const historyListStyles = StyleSheet.create({
  groupCard: {
    padding: 0,
    borderRadius: 16,
    overflow: 'hidden',
  },
  groupDateHeader: {
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 2,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '600',
    color: '#A6B2AA',
    includeFontPadding: false,
  },
  rowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#28372e',
  },
  showMoreButton: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 4,
  },
  showMoreText: {
    fontWeight: '600',
  },
});

const HistoryTransactionList = memo(function HistoryTransactionList({
  groupedHistoryRows,
  remainingCount,
  isInspire,
  isLight,
  debtById,
  cashAccountById,
  savingsGoalById,
  currencySymbol,
  mutedColor,
  textColor,
  brandColor,
  canEdit,
  onPressRow,
  onShowMore,
}: {
  groupedHistoryRows: readonly HistoryTransactionGroup[];
  remainingCount: number;
  isInspire: boolean;
  isLight: boolean;
  debtById: Map<string, DebtItem>;
  cashAccountById: Map<string, CashAccount>;
  savingsGoalById: Map<string, SavingsGoal>;
  currencySymbol: string;
  mutedColor: string;
  textColor: string;
  brandColor: string;
  canEdit: boolean;
  onPressRow: (tx: LedgerTransaction) => void;
  onShowMore: () => void;
}) {
  return (
    <>
      {groupedHistoryRows.map((group, groupIndex) => (
        <Card key={group.key} style={historyListStyles.groupCard}>
          {isInspire ? <InspireCornerArt kind={groupIndex % 2 === 0 ? 'corner-wave' : 'corner-leaf'} borderRadius={16} /> : null}
          <Text accessibilityRole="header" style={historyListStyles.groupDateHeader}>
            {group.dateLabel}
          </Text>
          {group.rows.map(({ tx, targetDebt, identifiedBillName, linkedDebtName }, rowIndex) => (
            <View key={tx.id} style={rowIndex > 0 ? historyListStyles.rowDivider : undefined}>
              <TransactionHistoryRow
                tx={tx}
                targetDebt={targetDebt}
                debtById={debtById}
                cashAccountById={cashAccountById}
                savingsGoalById={savingsGoalById}
                identifiedBillName={identifiedBillName}
                linkedDebtName={linkedDebtName}
                currencySymbol={currencySymbol}
                isLight={isLight}
                mutedColor={mutedColor}
                textColor={textColor}
                canEdit={canEdit}
                onPress={onPressRow}
              />
            </View>
          ))}
        </Card>
      ))}
      {remainingCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Show more transactions, ${remainingCount} remaining`}
          onPress={onShowMore}
          style={[ui.button, historyListStyles.showMoreButton]}
        >
          <Text style={[ui.buttonText, historyListStyles.showMoreText, { color: brandColor }]}>
            {`Show more (${remainingCount} more)`}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
});

const ScheduledObligationRowItem = memo(function ScheduledObligationRowItem({
  row,
  showTopBorder,
  todayStr,
  currencyCode,
  currencySymbol,
  scale,
  canEdit,
  transactions,
  linkedDebtNameByBillId,
  debtPaymentSplitPlansByDebtId,
  billPaymentSplitPlansByBillId,
  scheduledPlannedEvents,
  isExpanded,
  onToggleExpanded,
  onOpenSplit,
  onOpenPaySheet,
  canPayDebt,
  canPayBill,
  canSaveDebtSplit,
  canSaveBillSplit,
  mutedPaid = false,
}: {
  row: ScheduledObligationRow;
  showTopBorder: boolean;
  todayStr: DateOnly;
  currencyCode: string;
  currencySymbol: string;
  scale: number;
  canEdit: boolean;
  transactions: readonly LedgerTransaction[];
  linkedDebtNameByBillId: Map<string, string | undefined>;
  debtPaymentSplitPlansByDebtId: DebtPaymentSplitPlansByDebtId;
  billPaymentSplitPlansByBillId: BillPaymentSplitPlansByBillId;
  scheduledPlannedEvents: readonly PlannedDebtInstallment[];
  isExpanded: boolean;
  onToggleExpanded: (rowId: string) => void;
  onOpenSplit: (row: ScheduledObligationRow) => void;
  onOpenPaySheet: (target: PayNowTarget) => void;
  canPayDebt: boolean;
  canPayBill: boolean;
  canSaveDebtSplit: boolean;
  canSaveBillSplit: boolean;
  mutedPaid?: boolean;
}) {
  const { isLight, isInspire, palette } = useNativeAppearance();
  const { background: payBackground, text: payText } = payActionColors(palette, isLight);
  const { bill, debt, dueDate: due, state } = row;
  const match = state.confirmedMatch;
  const isPending = state.status === 'pending_confirmation';
  const isPastDue = due < todayStr && state.status !== 'paid';
  const displayName = normalizeDisplayName(
    row.kind === 'debt'
      ? (debt?.name ?? row.name.replace(/\s+minimum$/i, ''))
      : ((bill?.id ? linkedDebtNameByBillId.get(bill.id) : undefined) ?? bill?.name ?? row.name),
  );
  const entityId = row.kind === 'debt' ? debt?.id : bill?.id;
  const hasPlan = Boolean(entityId && (row.kind === 'debt' ? debtPaymentSplitPlansByDebtId[entityId] : billPaymentSplitPlansByBillId[entityId]));
  const canSplit = canEdit && ((row.kind === 'debt' && debt && canSaveDebtSplit) || (row.kind === 'bill' && bill && canSaveBillSplit));
  const rowEvents = useMemo(
    () => scheduledPlannedEvents.filter(event => event.obligationId === row.id),
    [scheduledPlannedEvents, row.id],
  );
  const confirmedPaidMinor = Math.max(0, row.requiredAmount.minorUnits - match.remainingAmount.minorUnits);
  const rightAmountMoney = match.isPartiallyPaid ? match.remainingAmount : row.requiredAmount;
  const canPayRow = row.kind === 'debt' ? canPayDebt : canPayBill;
  const accountId = row.kind === 'debt' ? debt?.id : bill?.creditAccountId;
  const hasMatchCandidates = canEdit && !match.isSatisfied && !isPending
    ? findUnassignedPaymentsForObligation(match.obligation, transactions).length > 0
    : false;
  const buildPayTarget = (overridePayAmount?: number, installmentLabel?: string): PayNowTarget => ({
    type: row.kind,
    name: displayName,
    dueDate: due,
    requiredAmount: moneyToMajor(row.requiredAmount),
    overridePayAmount,
    installmentLabel,
    accountId,
    bill,
    debt,
  });

  const statusText = match.isSatisfied
    ? 'Paid'
    : isPending
      ? `Awaiting confirmation · ${formatCurrency(moneyToMajor(state.pendingAmount), currencySymbol)} pending`
      : match.isPartiallyPaid
        ? `Partial - ${formatCurrency(moneyToMajor(makeMoney(currencyCode, confirmedPaidMinor)), currencySymbol)}`
        : isPastDue
          ? 'Past due · Unpaid'
          : 'Unpaid';
  const statusColor = match.isSatisfied
    ? palette.posInk
    : isPending
      ? (isLight ? '#C6840C' : '#FBBF24')
      : isPastDue
        ? palette.neg
        : match.isPartiallyPaid
          ? (isLight ? '#C6840C' : '#FBBF24')
          : palette.neg;

  return (
    <View style={[showTopBorder ? { borderTopWidth: 1, borderTopColor: palette.border } : undefined, mutedPaid ? { opacity: 0.78 } : undefined]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 12, paddingVertical: 12, gap: 10 }}>
        <View accessible accessibilityLabel={`Due ${formatShortMonthDay(due)}`}
          style={{ minWidth: 40, alignItems: 'center', paddingHorizontal: 5, paddingVertical: 6, borderRadius: 12, backgroundColor: palette.raised }}>
          <Text style={{ color: palette.muted, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' }}>
            {SHORT_MONTH_FMT.format(new Date(`${due}T00:00:00Z`))}
          </Text>
          <Text style={{ color: isPastDue ? palette.neg : palette.text, fontSize: 17, fontWeight: '800' }}>{Number(due.slice(-2))}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', justifyContent: 'space-between', gap: 4 }}>
            <Text style={[ui.heading, { flexBasis: 105, flexGrow: 1, fontSize: 15 }, mutedPaid ? { color: palette.muted } : undefined]}>{displayName}</Text>
            <View style={{ alignItems: 'flex-end', maxWidth: '100%', marginLeft: 'auto' }}>
              <AmountText style={[ui.value, { fontSize: 16, textAlign: 'right' }, mutedPaid ? { color: palette.muted } : undefined]} value={formatCurrency(moneyToMajor(rightAmountMoney), currencySymbol)} />
              {match.isPartiallyPaid ? <Text style={[ui.small, { color: palette.posInk }]}>remaining</Text> : null}
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <View style={{ flexBasis: 83, flexGrow: 1, gap: 2 }}>
              <Text style={[ui.small, { fontSize: 12 }]}>{row.kind === 'debt' ? 'Minimum payment' : bill?.paymentMethod === 'credit' ? 'Credit Card' : 'Debit Card'}</Text>
              <Text style={{ color: statusColor, fontSize: 12, fontWeight: '600' }}>{statusText}</Text>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 6, marginLeft: 'auto' }}>
              {canEdit && !match.isSatisfied && !isPending ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${hasMatchCandidates ? 'Match or pay' : 'Pay'} ${displayName} due ${due}`}
                  disabled={!canPayRow}
                  onPress={() => onOpenPaySheet(buildPayTarget())}
                  style={{
                    backgroundColor: payBackground,
                    borderColor: isInspire ? (isLight ? 'rgba(255,255,255,0.42)' : 'rgba(9,13,20,0.3)') : payBackground,
                    borderWidth: isInspire ? 1.5 : 1,
                    minHeight: 44,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ color: payText, fontSize: 13, fontWeight: '700', textAlign: 'center' }}>
                    {hasMatchCandidates ? 'Match / Pay' : 'Pay'}
                  </Text>
                </Pressable>
              ) : null}
              {canSplit && !hasPlan ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Split payment plan for ${displayName}`}
                  onPress={() => onOpenSplit(row)}
                  style={{
                    backgroundColor: isInspire ? palette.surface : palette.tint,
                    borderColor: palette.brand,
                    borderWidth: 1.5,
                    minHeight: 44,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ color: palette.accentInk, fontSize: 13, fontWeight: '700', textAlign: 'center' }}>
                    Split
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </View>

      {rowEvents.length > 0 ? (
        <View style={{ marginHorizontal: 14, marginBottom: 12, borderRadius: 12, borderWidth: isInspire ? 1.5 : 1, borderColor: palette.cardBorder, backgroundColor: isLight ? palette.canvas : palette.raised, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8 }}>
            <Pressable
              accessibilityRole={canSplit ? 'button' : undefined}
              accessibilityLabel={`Edit split plan for ${displayName}`}
              disabled={!canSplit}
              onPress={() => { if (canSplit) onOpenSplit(row); }}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 }}
            >
              <Text style={[ui.small, { color: palette.text, fontWeight: '700' }]}>
                {`${rowEvents.length} installments`}
              </Text>
              {canSplit ? <AppIcon name="edit" size={13} color={palette.accentInk} /> : null}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: isExpanded }}
              accessibilityLabel={`${isExpanded ? 'Hide' : 'Show'} ${displayName} installments`}
              onPress={() => onToggleExpanded(row.id)}
              hitSlop={6}
              style={{ paddingHorizontal: 6, paddingVertical: 2 }}
            >
              <Text style={[ui.small, { color: palette.accentInk, fontWeight: '600' }]}>
                {isExpanded ? 'Hide' : 'Show'}
              </Text>
            </Pressable>
          </View>
          {isExpanded ? rowEvents.map(event => {
            const neededForTargetMinor = Math.max(0, event.cumulativeTargetMinor - confirmedPaidMinor);
            const installmentPayMinor = Math.min(event.amountMinor, match.remainingAmount.minorUnits, neededForTargetMinor);
            const canPayInstallment = canEdit && !match.isSatisfied && event.status !== 'covered' && event.status !== 'pending' && installmentPayMinor > 0;
            const instStatusLabel = event.status === 'covered'
              ? 'Paid'
              : event.status === 'pending'
                ? 'Pending'
                : event.status === 'behind_plan'
                  ? 'Behind plan'
                  : 'Planned';
            const instStatusColor = event.status === 'covered'
              ? palette.posInk
              : event.status === 'pending'
                ? (isLight ? '#C6840C' : '#FBBF24')
                : event.status === 'behind_plan'
                  ? palette.neg
                  : palette.muted;
            return (
              <Pressable
                key={`${event.date}:${event.installment}`}
                accessibilityRole={canSplit ? 'button' : undefined}
                accessibilityLabel={`Edit split plan for ${displayName}`}
                disabled={!canSplit}
                onPress={() => { if (canSplit) onOpenSplit(row); }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  gap: 10,
                  borderTopWidth: 1,
                  borderTopColor: palette.border,
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[ui.text, { fontSize: 14, fontWeight: '600', color: palette.text }]}>
                    {`Installment ${event.installment}`}
                  </Text>
                  <Text style={[ui.small, { color: instStatusColor }]}>
                    {`${formatShortMonthDay(event.date)} · ${instStatusLabel}`}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <AmountText style={[ui.value, { fontSize: 14 }]} value={formatCurrency(event.amountMinor / 10 ** scale, currencySymbol)} />
                  {canPayInstallment ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Pay installment ${event.installment} for ${displayName}`}
                      disabled={!canPayRow}
                      onPress={eventPress => {
                        eventPress?.stopPropagation?.();
                        onOpenPaySheet(buildPayTarget(installmentPayMinor / 10 ** scale, `Installment ${event.installment} (${event.date})`));
                      }}
                      style={{
                        backgroundColor: payBackground,
                        borderColor: isInspire ? (isLight ? 'rgba(255,255,255,0.42)' : 'rgba(9,13,20,0.3)') : payBackground,
                        borderWidth: isInspire ? 1.5 : 1,
                        minHeight: 28,
                        paddingHorizontal: 12,
                        paddingVertical: 4,
                        borderRadius: 999,
                        justifyContent: 'center',
                        alignItems: 'center',
                      }}
                    >
                      <Text style={{ color: payText, fontSize: 12, fontWeight: '700', textAlign: 'center' }}>
                        {hasMatchCandidates ? 'Match / Pay' : 'Pay'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </Pressable>
            );
          }) : null}
        </View>
      ) : null}
    </View>
  );
});

const ScheduledSegment = memo(function ScheduledSegment({
  debts,
  recurringBills,
  transactions,
  scheduledAllRows,
  scheduledPlannedEvents,
  todayStr,
  currentMonthStr,
  currencyCode,
  currencySymbol,
  obligationSchedules,
  irregularBillScheduleByBillId,
  loanBillPairingByDebtId,
  historicalBillIdsByDebtId,
  debtPaymentSplitPlansByDebtId,
  billPaymentSplitPlansByBillId,
  linkedDebtNameByBillId,
  scheduledMonthOffset,
  onChangeMonthOffset,
  scheduledDate,
  onSelectDate,
  canEdit,
  billError,
  canPayDebt,
  canPayBill,
  canSaveDebtSplit,
  canSaveBillSplit,
  onOpenPaySheet,
  onConfirmAnnualFee,
  onOpenSplit,
}: {
  debts: readonly DebtItem[];
  recurringBills: readonly RecurringBill[];
  transactions: readonly LedgerTransaction[];
  scheduledAllRows: readonly ScheduledObligationRow[];
  scheduledPlannedEvents: readonly PlannedDebtInstallment[];
  todayStr: DateOnly;
  currentMonthStr: string;
  currencyCode: string;
  currencySymbol: string;
  obligationSchedules?: ObligationSchedules;
  irregularBillScheduleByBillId?: Readonly<Record<string, IrregularBillSchedule>>;
  loanBillPairingByDebtId?: LoanBillPairingMap;
  historicalBillIdsByDebtId: Readonly<Record<string, readonly string[]>>;
  debtPaymentSplitPlansByDebtId: DebtPaymentSplitPlansByDebtId;
  billPaymentSplitPlansByBillId: BillPaymentSplitPlansByBillId;
  linkedDebtNameByBillId: Map<string, string | undefined>;
  scheduledMonthOffset: number;
  onChangeMonthOffset: (next: number | ((current: number) => number)) => void;
  scheduledDate: string | null;
  onSelectDate: (next: string | null) => void;
  canEdit: boolean;
  billError: string;
  canPayDebt: boolean;
  canPayBill: boolean;
  canSaveDebtSplit: boolean;
  canSaveBillSplit: boolean;
  onOpenPaySheet: (target: PayNowTarget) => void;
  onConfirmAnnualFee?: (debtId: string, renewalDate: DateOnly) => Promise<{ outcome: 'confirmed' | 'pending' } | void> | { outcome: 'confirmed' | 'pending' } | void;
  onOpenSplit: (row: ScheduledObligationRow) => void;
}) {
  const { isLight, isInspire, palette, trackingMode } = useNativeAppearance();
  const [expandedPlans, setExpandedPlans] = useState<Record<string, boolean>>({});
  const toggleExpanded = useCallback((rowId: string) => {
    setExpandedPlans(previous => ({ ...previous, [rowId]: !(previous[rowId] ?? true) }));
  }, []);

  const selectedMonth = useMemo(
    () => shiftMonthString(currentMonthStr, scheduledMonthOffset),
    [currentMonthStr, scheduledMonthOffset],
  );

  const {
    calendarRows,
    plannedDates,
    annualFeeDates,
    monthRows,
    unpaidVisibleRows,
    paidVisibleRows,
    sortedVisibleRows,
    visibleAnnualFeeRows,
    monthLabel,
    paidCyclesCount,
    unpaidCyclesCount,
    pendingCyclesCount,
  } = useMemo(() => {
    const plannedEvents = scheduledPlannedEvents.filter(event => event.date.slice(0, 7) === selectedMonth);
    const plannedObligationIdsInMonth = new Set(plannedEvents.map(event => event.obligationId));
    const currentMonthRows = scheduledAllRows.filter(row => row.dueCycleMonth === selectedMonth || plannedObligationIdsInMonth.has(row.id));
    const calRows = scheduledAllRows.filter(row => row.dueCycleMonth === selectedMonth);
    const annualFees = trackingMode === 'assets' ? [] : getAnnualFeeRows(debts, transactions).filter(row => row.dueDate.slice(0, 7) === selectedMonth);
    const visibleAnnual = scheduledDate ? annualFees.filter(row => row.dueDate === scheduledDate) : annualFees;
    const matchingPlanObligationIdsOnDate = scheduledDate
      ? new Set(plannedEvents.filter(event => event.date === scheduledDate).map(event => event.obligationId))
      : null;
    const overdueRows = !scheduledDate && selectedMonth === currentMonthStr
      ? scheduledAllRows.filter(row => row.dueCycleMonth < selectedMonth && row.state.status !== 'paid' && !plannedObligationIdsInMonth.has(row.id))
      : [];
    const visibleRows = scheduledDate
      ? currentMonthRows.filter(row => row.dueDate === scheduledDate || Boolean(matchingPlanObligationIdsOnDate?.has(row.id)))
      : [...overdueRows, ...currentMonthRows];
    const grouped = sortScheduledObligationRows(visibleRows);
    let paid = 0;
    let unpaid = 0;
    let pending = 0;
    for (const row of currentMonthRows) {
      if (row.state.status === 'paid') paid += 1;
      else if (row.state.status === 'pending_confirmation') pending += 1;
      else unpaid += 1;
    }
    return {
      calendarRows: calRows,
      plannedDates: plannedEvents.map(event => event.date),
      annualFeeDates: annualFees.map(row => row.dueDate),
      monthRows: currentMonthRows,
      unpaidVisibleRows: grouped.unpaid,
      paidVisibleRows: grouped.paid,
      sortedVisibleRows: grouped.ordered,
      visibleAnnualFeeRows: visibleAnnual,
      monthLabel: overdueRows.length ? 'Scheduled items' : LONG_MONTH_FMT.format(new Date(`${selectedMonth}-01T12:00:00`)),
      paidCyclesCount: paid,
      unpaidCyclesCount: unpaid,
      pendingCyclesCount: pending,
    };
  }, [scheduledAllRows, scheduledPlannedEvents, selectedMonth, currentMonthStr, trackingMode, debts, transactions, scheduledDate]);

  const nextDue = scheduledDate ? undefined : unpaidVisibleRows.find(row =>
    row.state.status !== 'pending_confirmation' && row.dueCycleMonth === selectedMonth && row.dueDate.startsWith(selectedMonth),
  );
  const visibleUnpaid = unpaidVisibleRows.filter(row => row.state.status !== 'pending_confirmation').length;

  const scheduledSubscriptionSummary = useMemo(
    () =>
      calculateSubscriptionCreepSummary({
        recurringBills,
        debts,
        transactions,
        irregularBillScheduleByBillId,
        obligationSchedules,
        asOfDate: todayStr,
        currencyCode,
      }),
    [recurringBills, debts, transactions, irregularBillScheduleByBillId, obligationSchedules, todayStr, currencyCode],
  );

  const hasSubscriptionCardContent =
    scheduledSubscriptionSummary.subscriptionCount > 0 ||
    scheduledSubscriptionSummary.upcomingRenewals30d.length > 0 ||
    scheduledSubscriptionSummary.priceHikes.length > 0;
  const scale = getCurrency(currencyCode).scale;

  return (
    <Card style={{ padding: 0, gap: 0, borderWidth: 0, borderRadius: 0, backgroundColor: 'transparent', shadowOpacity: 0, elevation: 0, paddingBottom: 104 }}>
      {!canEdit ? (
        <View style={{ marginBottom: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.tint }}>
          <Text style={[ui.small, { color: palette.text, fontWeight: '600' }]}>View-only access · Payment recording and split plans are disabled for Viewers.</Text>
        </View>
      ) : null}
      {!!billError ? <Text accessibilityRole="alert" style={[ui.small, { color: appearanceColor('#F08B78', isLight), marginBottom: 8 }]}>{billError}</Text> : null}
      <View style={{ alignSelf: 'center', height: 36, borderRadius: 999, borderWidth: 1, borderColor: palette.cardBorder, backgroundColor: palette.surface, flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" disabled={scheduledMonthOffset <= -12} onPress={() => { onSelectDate(null); onChangeMonthOffset(value => Math.max(-12, value - 1)); }} style={{ paddingHorizontal: 12, opacity: scheduledMonthOffset <= -12 ? 0.4 : 1 }}><AppIcon name="chevronLeft" size={16} color={palette.text} /></Pressable>
        <Text style={[ui.heading, { fontSize: 13 }]}>{LONG_MONTH_FMT.format(new Date(`${selectedMonth}-01T12:00:00`))}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" disabled={scheduledMonthOffset >= 11} onPress={() => { onSelectDate(null); onChangeMonthOffset(value => Math.min(11, value + 1)); }} style={{ paddingHorizontal: 12, opacity: scheduledMonthOffset >= 11 ? 0.4 : 1 }}><AppIcon name="chevronRight" size={16} color={palette.text} /></Pressable>
      </View>
      <ObligationCalendar
        month={selectedMonth}
        rows={calendarRows}
        selectedDate={scheduledDate}
        onSelect={onSelectDate}
        plannedDates={plannedDates}
        annualFeeDates={annualFeeDates}
      />
      {monthRows.map(row => {
        const isDebt = row.kind === 'debt';
        const entityId = isDebt ? row.debt?.id : row.bill?.id;
        const plan = entityId ? (isDebt ? debtPaymentSplitPlansByDebtId[entityId] : billPaymentSplitPlansByBillId[entityId]) : undefined;
        if (!plan) return null;
        const state = resolveDebtSplitPlanState(plan, row);
        if (state?.status === 'needs_review') {
          const name = normalizeDisplayName(
            isDebt
              ? (row.debt?.name ?? row.name)
              : ((row.bill?.id ? linkedDebtNameByBillId.get(row.bill.id) : undefined) ?? row.bill?.name ?? row.name),
          );
          return <Text key={`split-review:${row.id}`} accessibilityRole="alert" style={[ui.small, { color: '#F5C563', marginTop: 8 }]}>{name}: plan needs review. Selected days no longer fit before the actual due date; the full obligation remains due {formatShortMonthDay(row.dueDate)}.</Text>;
        }
        return null;
      })}
      {!sortedVisibleRows.length && !visibleAnnualFeeRows.length ? (
        <View style={{ paddingVertical: 24, alignItems: 'center', gap: 6 }}>
          <AppIcon name="calendar" size={26} color={palette.muted} />
          <Text style={ui.heading}>{scheduledDate ? 'No items on this date' : 'Nothing scheduled this month'}</Text>
        </View>
      ) : null}
      {sortedVisibleRows.length > 0 ? (
        <View style={{ marginTop: 6, gap: 5 }}>
          <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, alignItems: 'center', paddingHorizontal: 12, minHeight: 44 }]}>
            <Text accessibilityRole="header" accessibilityLabel={`${monthLabel}, ${sortedVisibleRows.length} scheduled`} style={[ui.small, { fontWeight: '600' }]}>
              {scheduledDate ? formatShortMonthDay(scheduledDate) : `${sortedVisibleRows.length} scheduled`}
            </Text>
            <Text style={[ui.heading, { fontSize: 14 }]}>{scheduledDate
              ? `${sortedVisibleRows.length} ${sortedVisibleRows.length === 1 ? 'item' : 'items'}`
              : `${visibleUnpaid} unpaid`}</Text>
            {nextDue ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Next due, ${formatShortMonthDay(nextDue.dueDate)}`}
                onPress={() => onSelectDate(nextDue.dueDate)} style={[ui.row, { minHeight: 44, alignItems: 'center', gap: 3 }]}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: palette.accentInk }}>Next due</Text>
                <AppIcon name="chevronRight" size={14} color={palette.accentInk} />
              </Pressable>
            ) : null}
          </View>
          {unpaidVisibleRows.length > 0 ? (
            <Card style={{ padding: 0, gap: 0, borderRadius: 16, overflow: 'hidden' }}>
              {isInspire ? <InspireCornerArt kind="corner-ridge" borderRadius={16} /> : null}
              {unpaidVisibleRows.map((row, index) => (
                <ScheduledObligationRowItem
                  key={row.id}
                  row={row}
                  showTopBorder={index > 0}
                  todayStr={todayStr}
                  currencyCode={currencyCode}
                  currencySymbol={currencySymbol}
                  scale={scale}
                  canEdit={canEdit}
                  transactions={transactions}
                  linkedDebtNameByBillId={linkedDebtNameByBillId}
                  debtPaymentSplitPlansByDebtId={debtPaymentSplitPlansByDebtId}
                  billPaymentSplitPlansByBillId={billPaymentSplitPlansByBillId}
                  scheduledPlannedEvents={scheduledPlannedEvents}
                  isExpanded={expandedPlans[row.id] ?? true}
                  onToggleExpanded={toggleExpanded}
                  onOpenSplit={onOpenSplit}
                  onOpenPaySheet={onOpenPaySheet}
                  canPayDebt={canPayDebt}
                  canPayBill={canPayBill}
                  canSaveDebtSplit={canSaveDebtSplit}
                  canSaveBillSplit={canSaveBillSplit}
                />
              ))}
            </Card>
          ) : null}
          {paidVisibleRows.length > 0 ? (
            <View style={{ gap: 6 }}>
              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16 }]}>
                <Text style={[ui.small, { fontWeight: '800', color: palette.muted, letterSpacing: 0.3 }]}>
                  {`PAID · ${paidVisibleRows.length}`}
                </Text>
              </View>
              <Card style={{ padding: 0, gap: 0, borderRadius: 16, overflow: 'hidden', backgroundColor: isLight ? 'rgba(127,141,156,0.06)' : 'rgba(127,141,156,0.08)' }}>
                {paidVisibleRows.map((row, index) => (
                  <ScheduledObligationRowItem
                    key={row.id}
                    row={row}
                    showTopBorder={index > 0}
                    todayStr={todayStr}
                    currencyCode={currencyCode}
                    currencySymbol={currencySymbol}
                    scale={scale}
                    canEdit={canEdit}
                    transactions={transactions}
                    linkedDebtNameByBillId={linkedDebtNameByBillId}
                    debtPaymentSplitPlansByDebtId={debtPaymentSplitPlansByDebtId}
                    billPaymentSplitPlansByBillId={billPaymentSplitPlansByBillId}
                    scheduledPlannedEvents={scheduledPlannedEvents}
                    isExpanded={expandedPlans[row.id] ?? true}
                    onToggleExpanded={toggleExpanded}
                    onOpenSplit={onOpenSplit}
                    onOpenPaySheet={onOpenPaySheet}
                    canPayDebt={canPayDebt}
                    canPayBill={canPayBill}
                    canSaveDebtSplit={canSaveDebtSplit}
                    canSaveBillSplit={canSaveBillSplit}
                    mutedPaid
                  />
                ))}
              </Card>
            </View>
          ) : null}
        </View>
      ) : null}
      {trackingMode !== 'assets' ? (
        <AnnualFeeSchedule debts={debts} transactions={transactions} mode="scheduled" currencySymbol={currencySymbol} currentDate={todayStr} selectedMonth={selectedMonth} selectedDate={scheduledDate} onConfirmAnnualFee={onConfirmAnnualFee} readOnly={!canEdit} />
      ) : null}
      <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: palette.border, gap: 8 }}>
        <Text style={ui.heading}>This month</Text>
        {[
          ['Paid cycles', paidCyclesCount],
          ['Unpaid cycles', unpaidCyclesCount],
          ['Pending cycles', pendingCyclesCount],
        ].map(([label, count]) => <View key={label} style={[ui.row, { justifyContent: 'space-between' }]}><Text style={[ui.text, label === 'Unpaid cycles' && { color: palette.neg }]}>{label}</Text><Text style={ui.value}>{count}</Text></View>)}
      </View>
      {hasSubscriptionCardContent ? (
        <View style={{ marginTop: 14 }}>
          <SubscriptionCreepCard summary={scheduledSubscriptionSummary} currencySymbol={currencySymbol} />
        </View>
      ) : null}
    </Card>
  );
});

export const TransactionsScreen = memo(function TransactionsScreen({
  userId,
  householdContext,
  debts,
  cashAccounts = EMPTY_CASH_ACCOUNTS,
  savingsGoals = EMPTY_SAVINGS_GOALS,
  mortgageEscrowByDebtId = {},
  transactions = EMPTY_TRANSACTIONS,
  currencySymbol = '$',
  currencyCode = 'USD',
  onSettings,
  onAddTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  recurringBills = EMPTY_BILLS,
  obligationSchedules,
  irregularBillScheduleByBillId,
  debtPaymentSplitPlansByDebtId = {},
  onSaveDebtPaymentSplitPlans,
  billPaymentSplitPlansByBillId = {},
  onSaveBillPaymentSplitPlans,
  loanBillPairs = {}, identityLoanBillPairs = {}, loanBillPairingByDebtId,
  historicalBillIdsByDebtId = {}, excludedObligationDebtIds = EMPTY_STRING_LIST,
  archivedPaidOffDebtIds = EMPTY_STRING_LIST,
  excludedObligationBillIds = EMPTY_STRING_LIST,
  householdTimeZone,
  canEdit = true,
  onRecordBillPayment,
  onConfirmAnnualFee,
  initialTransactionId,
  initialSection = 'History',
  openAddTrigger = 0,
  onEditDismiss,
  onCreateBillFromCandidate,
}: {
  primaryIncomeName?: string;
  primaryIncomeAmount?: number;
  primaryMonthlyIncome?: number;
  primaryPayFrequency?: PayFrequency;
  primaryPaydayDate?: DateOnly | null;
  primarySemiMonthlyDays?: [number, number] | null;
  additionalIncomes?: readonly AdditionalIncomeSource[];
  onOpenCashAccounts?: () => void;
  cardLayoutOwnerKey?: string;
  userId?: string;
  householdContext?: HouseholdContext;
  initialTransactionId?: string | null;
  initialSection?: string;
  openAddTrigger?: number;
  onEditDismiss?: () => void;
  debts: DebtItem[];
  cashAccounts?: CashAccount[];
  savingsGoals?: SavingsGoal[];
  mortgageEscrowByDebtId?: Record<string, number>;
  transactions?: LedgerTransaction[];
  currencySymbol?: string;
  currencyCode?: string;
  onSettings: () => void;
  onAddTransaction?: (tx: LedgerTransaction) => unknown;
  onCreateBillFromCandidate?: (candidate: { payee: string; amountMajor: number }) => void;
  onUpdateTransaction?: (tx: LedgerTransaction) => unknown;
  onUpdateTransactions?: (txs: LedgerTransaction[]) => unknown;
  onDeleteTransaction?: (txId: string) => unknown;
  recurringBills?: RecurringBill[];
  obligationSchedules?: ObligationSchedules;
  irregularBillScheduleByBillId?: Readonly<Record<string, IrregularBillSchedule>>;
  debtPaymentSplitPlansByDebtId?: DebtPaymentSplitPlansByDebtId;
  onSaveDebtPaymentSplitPlans?: (plans: DebtPaymentSplitPlansByDebtId) => Promise<void>;
  billPaymentSplitPlansByBillId?: BillPaymentSplitPlansByBillId;
  onSaveBillPaymentSplitPlans?: (plans: BillPaymentSplitPlansByBillId) => Promise<void>;
  loanBillPairs?: Readonly<Record<string, string>>;
  loanBillPairingByDebtId?: LoanBillPairingMap;
  identityLoanBillPairs?: Readonly<Record<string, string>>;
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  archivedPaidOffDebtIds?: readonly string[];
  excludedObligationDebtIds?: readonly string[];
  excludedObligationBillIds?: readonly string[];
  householdTimeZone?: string;
  canEdit?: boolean;
  onRecordBillPayment?: (bill: RecurringBill, dueCycle: DateOnly, amount?: Money) => unknown;
  onConfirmAnnualFee?: (debtId: string, renewalDate: DateOnly) => Promise<{ outcome: 'confirmed' | 'pending' } | void> | { outcome: 'confirmed' | 'pending' } | void;
}) {
  const { isLight, isInspire, palette, ctaBg, ctaFg, trackingMode } = useNativeAppearance();
  const insets = useSafeAreaInsets();
  const [showStatementImport, setShowStatementImport] = useState(false);
  const todayStr = useMemo(() => currentHouseholdDate(householdTimeZone), [householdTimeZone]);
  const currentMonthStr = useMemo(() => currentHouseholdMonth(householdTimeZone), [householdTimeZone]);
  const currentYear = todayStr.slice(0, 4);
  const scopedTransactions = useMemo<LedgerTransaction[]>(
    () =>
      trackingMode === 'assets'
        ? [
            ...filterTransactionsForFocus(transactions, trackingMode, {
              debts,
              archivedPaidOffDebtIds,
              recurringBills,
              loanBillPairingByDebtId,
              historicalBillIdsByDebtId,
              currencyCode,
            }),
          ]
        : transactions,
    [transactions, trackingMode, debts, archivedPaidOffDebtIds, recurringBills, loanBillPairingByDebtId, historicalBillIdsByDebtId, currencyCode],
  );
  const [dismissedCandidates, setDismissedCandidates] = useState<string[]>([]);
  const transactionsUi = useTransactionsUiPreferences();
  const shellSetUiPreferences = useSetTabUiPreferences();
  const [localUiPreferences, setLocalUiPreferences] = useState<TabUiPreferences>(() => ({
    ...DEFAULT_TAB_UI_PREFERENCES,
    transactionsSection: initialSection === 'Upcoming' || initialSection === 'Scheduled' ? 'Scheduled' : 'History',
  }));
  const uiPreferences = transactionsUi ?? localUiPreferences;
  const setUiPreferences = shellSetUiPreferences ?? setLocalUiPreferences;
  const updateUiPreferences = useCallback(
    (updates: Partial<TabUiPreferences>) => setUiPreferences(current => ({ ...current, ...updates })),
    [setUiPreferences],
  );
  const initialEditingTx = initialTransactionId
    ? transactions.find(tx => tx.id === initialTransactionId && tx.deletedAt === null) ?? null
    : null;
  const rawTab = uiPreferences.transactionsSection;
  const tab: 'History' | 'Scheduled' = rawTab === 'Scheduled' ? 'Scheduled' : 'History';
  const setTab = (value: 'History' | 'Scheduled') => updateUiPreferences({ transactionsSection: value });
  useEffect(() => {
    const legacyTab = rawTab as string;
    if (legacyTab === 'Upcoming' || legacyTab === 'Forecast') updateUiPreferences({ transactionsSection: legacyTab === 'Upcoming' ? 'Scheduled' : 'History' });
  }, [rawTab, updateUiPreferences]);
  const recurringCandidates = useMemo(
    () => (tab === 'History' ? detectRecurringCandidates(scopedTransactions, recurringBills) : EMPTY_RECURRING_CANDIDATES),
    [tab, scopedTransactions, recurringBills],
  );
  const recurringCandidate = recurringCandidates.find(candidate => !dismissedCandidates.includes(candidate.payee.trim().toLowerCase()));
  const [scheduledMonthOffset, setScheduledMonthOffset] = useState(0);
  const [scheduledDate, setScheduledDate] = useState<string | null>(null);
  const transactionsTypeFilters = uiPreferences.transactionsTypeFilters;
  const transactionsAccountGroups = uiPreferences.transactionsAccountGroups;
  const transactionsAccountIds = uiPreferences.transactionsAccountIds;
  const dateFilter = uiPreferences.transactionsDateFilter;
  const externalSearchQuery = uiPreferences.transactionsSearchQuery;
  const [searchInput, setSearchInput] = useState(externalSearchQuery);
  const [prevExternalSearchQuery, setPrevExternalSearchQuery] = useState(externalSearchQuery);
  const [searchDirty, setSearchDirty] = useState(false);
  if (externalSearchQuery !== prevExternalSearchQuery) {
    setPrevExternalSearchQuery(externalSearchQuery);
    if (!searchDirty && searchInput !== externalSearchQuery) {
      setSearchInput(externalSearchQuery);
    }
  }
  const search = useDeferredValue(searchInput);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushSearch = useCallback((value: string) => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    setSearchDirty(false);
    setUiPreferences(current => current.transactionsSearchQuery === value ? current : { ...current, transactionsSearchQuery: value });
  }, [setUiPreferences]);
  useEffect(() => () => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  }, []);
  const searchOpen = uiPreferences.transactionsSearchOpen;
  const sort = uiPreferences.transactionsSort;
  const setSort = (value: HistorySortOption) => updateUiPreferences({ transactionsSort: value });
  const setDateFilter = (value: TransactionsDateFilter) => updateUiPreferences({ transactionsDateFilter: value });
  const setSearch = (value: string) => {
    setSearchInput(value);
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    if (value === '') {
      flushSearch('');
      return;
    }
    setSearchDirty(true);
    searchTimerRef.current = setTimeout(() => flushSearch(value), 180);
  };
  const clearSearch = () => {
    setSearchInput('');
    flushSearch('');
  };
  const setSearchOpen = (value: boolean) => updateUiPreferences({ transactionsSearchOpen: value });
  const [draftAccountIds, setDraftAccountIds] = useState<string[]>([]);
  const [draftAccountGroups, setDraftAccountGroups] = useState<AccountQuickGroupKey[]>([]);
  const [draftTypes, setDraftTypes] = useState<HistoryTransactionTypeFilter[]>([]);
  const [showFilters, setShowFilters] = useState(false);
  const [showSpecificAccountPicker, setShowSpecificAccountPicker] = useState(false);
  const [specificAccountSearch, setSpecificAccountSearch] = useState('');
  const [showSortSheet, setShowSortSheet] = useState(false);
  const [showHistoryDatePicker, setShowHistoryDatePicker] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const lastOpenAddTriggerRef = useRef(0);
  useEffect(() => {
    if (openAddTrigger > 0 && openAddTrigger > lastOpenAddTriggerRef.current) {
      lastOpenAddTriggerRef.current = openAddTrigger;
      updateUiPreferences({ transactionsSection: 'History' });
      setShowAddForm(true);
    }
  }, [openAddTrigger, updateUiPreferences]);
  const bulkActiveDebts = useMemo(
    () => debts.filter(debt => !isPaidOffAccountArchived(debt, archivedPaidOffDebtIds)),
    [debts, archivedPaidOffDebtIds],
  );
  const createBulkRow = useCallback((): BulkAddRow => ({
    id: `tx:${Crypto.randomUUID()}`,
    category: trackingMode !== 'assets' && bulkActiveDebts.length > 0 ? 'payment' : 'debit_spending',
    accountId: bulkActiveDebts[0]?.id ?? '',
    cashAccountId: '',
    toCashAccountId: cashAccounts.find(account => account.id !== cashAccounts[0]?.id)?.id ?? '',
    amount: '',
    date: todayStr,
    payee: '',
    memo: '',
    purchaseTag: null,
    detailsOpen: false,
  }), [trackingMode, bulkActiveDebts, cashAccounts, todayStr]);
  const [showBulkAdd, setShowBulkAdd] = useState(false);
  const [bulkRows, setBulkRows] = useState<BulkAddRow[]>(() => [createBulkRow(), createBulkRow()]);
  const [bulkDatePickerRowId, setBulkDatePickerRowId] = useState<string | null>(null);
  const [bulkRemaining, setBulkRemaining] = useState<LedgerTransaction[] | null>(null);
  const [bulkError, setBulkError] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  const bulkSavingRef = useRef(false);
  const [bulkPicker, setBulkPicker] = useState<{ rowId: string; kind: 'category' | 'debt' | 'cash' | 'toCash' } | null>(null);
  const openAddTransaction = useCallback(() => setShowAddForm(true), []);
  const openBulkAdd = useCallback(() => {
    setBulkRows([createBulkRow(), createBulkRow()]);
    setBulkDatePickerRowId(null);
    setBulkRemaining(null);
    setBulkError('');
    setShowBulkAdd(true);
  }, [createBulkRow]);
  const [payeeMemoryState, setPayeeMemoryState] = useState<{
    ownerId: string | undefined;
    data: PayeeMemoryStoreState;
  }>({ ownerId: userId, data: EMPTY_PAYEE_MEMORY_STATE });
  const activePayeeMemory = payeeMemoryState.ownerId === userId ? payeeMemoryState.data : EMPTY_PAYEE_MEMORY_STATE;
  const payeeMemoryOwnerRef = useRef(userId);
  useEffect(() => {
    payeeMemoryOwnerRef.current = userId;
    let active = true;
    void loadPayeeMemoryState(userId).then(loaded => {
      if (active && payeeMemoryOwnerRef.current === userId) {
        setPayeeMemoryState({ ownerId: userId, data: loaded });
      }
    });
    return () => { active = false; };
  }, [userId]);
  const updatePayeeMemoryState = useCallback((updater: (current: PayeeMemoryStoreState) => PayeeMemoryStoreState) => {
    const expectedOwner = userId;
    setPayeeMemoryState(current => {
      const base = current.ownerId === expectedOwner ? current.data : EMPTY_PAYEE_MEMORY_STATE;
      return { ownerId: expectedOwner, data: updater(base) };
    });
    void savePayeeMemoryState(expectedOwner, updater)
      .then(saved => {
        if (payeeMemoryOwnerRef.current === expectedOwner) {
          setPayeeMemoryState({ ownerId: expectedOwner, data: saved });
        }
      })
      .catch(() => {
        void loadPayeeMemoryState(expectedOwner).then(persisted => {
          if (payeeMemoryOwnerRef.current === expectedOwner) {
            setPayeeMemoryState({ ownerId: expectedOwner, data: persisted });
          }
        });
      });
  }, [userId]);
  const [billError, setBillError] = useState('');
  const [payTarget, setPayTarget] = useState<PayNowTarget | null>(null);
  const [splitPlanState, setSplitPlanState] = useState<{
    row: ScheduledObligationRow;
    candidateRows: ScheduledObligationRow[];
  } | null>(null);
  const splitPlanRow = splitPlanState?.row ?? null;
  const [splitCount, setSplitCount] = useState<2 | 3 | 4>(2);
  const [extraDays, setExtraDays] = useState(['20', '25']);
  const [extraOffsets, setExtraOffsets] = useState<(0 | -1)[]>([0, 0]);
  const [splitDay1, setSplitDay1] = useState('1');
  const [splitDay2, setSplitDay2] = useState('15');
  const [splitMonthOffset1, setSplitMonthOffset1] = useState<0 | -1>(0);
  const [splitMonthOffset2, setSplitMonthOffset2] = useState<0 | -1>(0);
  const [savingSplitPlan, setSavingSplitPlan] = useState(false);

  const openSplitPlanModal = useCallback((row: ScheduledObligationRow, candidateRows: ScheduledObligationRow[]) => {
    if (!canEdit) return;
    setBillError('');
    setSplitPlanState({ row, candidateRows });
    const isDebt = row.kind === 'debt';
    const entityId = isDebt ? row.debt?.id : row.bill?.id;
    const plan = entityId ? (isDebt ? debtPaymentSplitPlansByDebtId[entityId] : billPaymentSplitPlansByBillId[entityId]) : undefined;
    const existing = [...(plan?.terms ?? [])].reverse().find(term => term.effectiveMonth <= row.dueCycleMonth);
    setSplitCount(existing?.count ?? 2);
    setExtraDays([String(existing?.day3 ?? 20), String(existing?.day4 ?? 25)]);
    setExtraOffsets([existing?.monthOffset3 ?? 0, existing?.monthOffset4 ?? 0]);
    if (existing) {
      setSplitDay1(String(existing.day1));
      setSplitDay2(String(existing.day2));
      setSplitMonthOffset1(existing.monthOffset1 ?? 0);
      setSplitMonthOffset2(existing.monthOffset2 ?? 0);
    } else {
      const dueDayNum = Number(row.dueDate.slice(8, 10)) || 15;
      if (dueDayNum <= 10) {
        setSplitMonthOffset1(-1);
        setSplitDay1('20');
        setSplitMonthOffset2(0);
        setSplitDay2(String(Math.max(1, dueDayNum - 2)));
      } else {
        setSplitMonthOffset1(0);
        setSplitDay1('1');
        setSplitMonthOffset2(0);
        setSplitDay2(String(Math.max(2, Math.min(15, dueDayNum - 1))));
      }
    }
  }, [canEdit, debtPaymentSplitPlansByDebtId, billPaymentSplitPlansByBillId]);

  // Edit Transaction Modal Selection & Delete State
  const [editingTx, setEditingTx] = useState<LedgerTransaction | null>(initialEditingTx);
  const [confirmRemoveSplitRow, setConfirmRemoveSplitRow] = useState<ScheduledObligationRow | null>(null);

  const assetExcludedBillIds = useMemo(() => {
    const excluded = new Set<string>(Object.values(identityLoanBillPairs));
    for (const billId of Object.values(loanBillPairs)) {
      excluded.add(billId);
    }
    for (const billId of Object.keys(linkedDebtByBillId(loanBillPairingByDebtId ?? {}))) {
      excluded.add(billId);
    }
    for (const aliasIds of Object.values(historicalBillIdsByDebtId)) {
      for (const billId of aliasIds) {
        excluded.add(billId);
      }
    }
    const audit = auditLegacyLoanPairings({
      debts,
      recurringBills,
      pairings: loanBillPairingByDebtId ?? {},
      currencyCode,
    });
    for (const divergent of audit.divergentLinks) {
      excluded.add(divergent.bill.id);
    }
    for (const invalid of audit.invalidLinks) {
      if (invalid.billId) excluded.add(invalid.billId);
      if (invalid.bill?.id) excluded.add(invalid.bill.id);
    }
    return excluded;
  }, [identityLoanBillPairs, loanBillPairs, loanBillPairingByDebtId, historicalBillIdsByDebtId, debts, recurringBills, currencyCode]);

  const scopedDebts = trackingMode === 'assets' ? EMPTY_DEBTS : debts;
  const scopedRecurringBills = useMemo(
    () =>
      trackingMode === 'assets'
        ? recurringBills.filter(bill => bill.paymentMethod !== 'credit' && !assetExcludedBillIds.has(bill.id))
        : recurringBills,
    [trackingMode, recurringBills, assetExcludedBillIds],
  );
  const scheduledAllRows = useMemo(
    () =>
      tab === 'Scheduled'
        ? getScheduledObligationRows({
            debts: scopedDebts.filter(debt => !excludedObligationDebtIds.includes(debt.id)),
            recurringBills: scopedRecurringBills,
            transactions: scopedTransactions,
            asOfDate: todayStr,
            currencyCode,
            schedules: obligationSchedules,
            loanBillPairs,
            historicalBillIdsByDebtId,
            excludedBillIds: excludedObligationBillIds,
            pastMonths: 12,
          })
        : EMPTY_SCHEDULED_ROWS,
    [tab, scopedDebts, scopedRecurringBills, scopedTransactions, todayStr, currencyCode, obligationSchedules, loanBillPairs, historicalBillIdsByDebtId, excludedObligationDebtIds, excludedObligationBillIds],
  );

  const scheduledPlannedEvents = useMemo(
    () =>
      tab === 'Scheduled' && scheduledAllRows.length > 0
        ? getPlannedDebtInstallments({
            rows: scheduledAllRows,
            plans: debtPaymentSplitPlansByDebtId,
            billPlans: billPaymentSplitPlansByBillId,
            historicalBillIdsByDebtId,
            transactions: scopedTransactions,
            asOfDate: todayStr,
          })
        : EMPTY_PLANNED_INSTALLMENTS,
    [tab, scheduledAllRows, debtPaymentSplitPlansByDebtId, billPaymentSplitPlansByBillId, historicalBillIdsByDebtId, scopedTransactions, todayStr],
  );

  const openSplitForRow = useCallback((row: ScheduledObligationRow) => {
    const isDebt = row.kind === 'debt';
    const entityId = isDebt ? row.debt?.id : row.bill?.id;
    const candidateRows = entityId
      ? scheduledAllRows.filter(item => item.kind === row.kind && (isDebt ? item.debt?.id === entityId : item.bill?.id === entityId))
      : [];
    openSplitPlanModal(row, candidateRows);
  }, [scheduledAllRows, openSplitPlanModal]);

  const dateFilterLabel = useMemo(
    () => formatHistoryPeriodLabel(dateFilter, currentMonthStr),
    [dateFilter, currentMonthStr],
  );
  const openHistoryDatePicker = () => {
    setShowHistoryDatePicker(true);
  };

  const debtById = useMemo(() => new Map(debts.map(debt => [debt.id, debt])), [debts]);
  const debtNamesById = useMemo(() => new Map(debts.map(debt => [debt.id, debt.name])), [debts]);
  const billNameById = useMemo(() => new Map(recurringBills.map(bill => [bill.id, bill.name])), [recurringBills]);
  const linkedDebtNameByBillId = useMemo(
    () => new Map<string, string | undefined>(Object.entries(identityLoanBillPairs).map(([debtId, billId]) => [billId, debtNamesById.get(debtId)] as const)),
    [identityLoanBillPairs, debtNamesById],
  );
  const identityLoanBillEntries = useMemo(() => Object.entries(identityLoanBillPairs), [identityLoanBillPairs]);

  const accountTypeGroups = useMemo(() => {
    const pairedBillIds = new Set(Object.values(identityLoanBillPairs));
    const archived = new Set(debts.filter(debt => isPaidOffAccountArchived(debt, archivedPaidOffDebtIds)).map(debt => debt.id));
    const debtOptions = (matches: (debt: DebtItem) => boolean): AccountTypeOption[] =>
      trackingMode === 'assets'
        ? []
        : debts
            .filter(debt => !archived.has(debt.id) && matches(debt))
            .map(debt => ({ label: debt.name, id: `debt:${debt.id}` }));
    const archivedOptions =
      trackingMode === 'assets'
        ? []
        : debts.filter(debt => archived.has(debt.id)).map(debt => ({ label: debt.name, id: `debt:${debt.id}` }));
    const billOptions = (matches: (bill: RecurringBill) => boolean): AccountTypeOption[] =>
      (trackingMode === 'assets' ? scopedRecurringBills : recurringBills)
        .filter(bill => !pairedBillIds.has(bill.id) && matches(bill))
        .map(bill => ({ label: bill.name, id: `bill:${bill.id}` }));
    return ([
      { key: 'credit_cards', label: 'Credit cards', options: debtOptions(debt => debt.category === 'Credit card') },
      { key: 'home', label: 'Home', options: [...debtOptions(debt => debt.category === 'Mortgage'), ...billOptions(bill => bill.category === 'housing')] },
      { key: 'auto', label: 'Auto', options: debtOptions(debt => debt.category === 'Auto loan') },
      { key: 'subscriptions', label: 'Subscriptions', options: billOptions(bill => bill.category === 'subscription') },
      { key: 'utilities', label: 'Utilities', options: billOptions(bill => bill.category === 'utilities') },
      { key: 'insurance', label: 'Insurance', options: billOptions(bill => bill.category === 'insurance') },
      { key: 'other', label: 'Other', options: [...debtOptions(debt => ['Personal loan', 'Student loan', 'Medical debt', 'Home equity loan', 'Small business loan', 'Credit builder loan', 'Other loan'].includes(debt.category)), ...billOptions(bill => bill.category === 'other_bill')] },
      { key: 'paid_off', label: 'Paid off accounts', options: archivedOptions },
    ] satisfies AccountTypeGroup[]).filter(group => group.options.length > 0);
  }, [debts, recurringBills, scopedRecurringBills, identityLoanBillPairs, archivedPaidOffDebtIds, trackingMode]);

  const accountQuickGroups = useMemo(() => {
    const pairedBillIds = new Set(Object.values(identityLoanBillPairs));
    const archived = new Set(debts.filter(debt => isPaidOffAccountArchived(debt, archivedPaidOffDebtIds)).map(debt => debt.id));
    const activeDebtOptions = (matches: (debt: DebtItem) => boolean): AccountTypeOption[] =>
      trackingMode === 'assets'
        ? []
        : debts.filter(debt => !archived.has(debt.id) && matches(debt)).map(debt => ({ label: debt.name, id: `debt:${debt.id}` }));
    const unpairedBillOptions = (matches: (bill: RecurringBill) => boolean): AccountTypeOption[] =>
      (trackingMode === 'assets' ? scopedRecurringBills : recurringBills)
        .filter(bill => !pairedBillIds.has(bill.id) && matches(bill))
        .map(bill => ({ label: bill.name, id: `bill:${bill.id}` }));
    return ([
      { key: 'credit_cards', label: 'Credit cards', options: activeDebtOptions(debt => debt.category === 'Credit card') },
      { key: 'home', label: 'Home', options: [...activeDebtOptions(debt => debt.category === 'Mortgage'), ...unpairedBillOptions(bill => bill.category === 'housing')] },
      { key: 'auto', label: 'Auto', options: activeDebtOptions(debt => debt.category === 'Auto loan') },
      { key: 'bills', label: 'Bills', options: unpairedBillOptions(bill => ['subscription', 'utilities', 'insurance', 'other_bill'].includes(bill.category)) },
      { key: 'other', label: 'Other', options: activeDebtOptions(debt => ['Personal loan', 'Student loan', 'Medical debt', 'Home equity loan', 'Small business loan', 'Credit builder loan', 'Other loan'].includes(debt.category)) },
      { key: 'paid_off', label: 'Paid off', options: trackingMode === 'assets' ? [] : debts.filter(debt => archived.has(debt.id)).map(debt => ({ label: debt.name, id: `debt:${debt.id}` })) },
    ] satisfies AccountQuickGroup[]).filter(group => group.options.length > 0);
  }, [debts, recurringBills, scopedRecurringBills, identityLoanBillPairs, archivedPaidOffDebtIds, trackingMode]);

  const validAccountIds = useMemo(() => new Set(accountTypeGroups.flatMap(group => group.options.map(option => option.id))), [accountTypeGroups]);
  const resolveAccountIds = useCallback((groups: readonly string[], ids: readonly string[]) => [...new Set([
    ...accountQuickGroups.filter(group => groups.includes(group.key)).flatMap(group => group.options.map(option => option.id)),
    ...ids.filter(id => validAccountIds.has(id)),
  ])], [accountQuickGroups, validAccountIds]);
  const typeFilterOptions = useMemo(
    () =>
      trackingMode === 'assets'
        ? TYPE_FILTER_OPTIONS.filter(option => option.key !== 'payments' && option.key !== 'interest_fees')
        : TYPE_FILTER_OPTIONS,
    [trackingMode],
  );
  const effectiveTypes = useMemo(
    () => transactionsTypeFilters.filter(type => typeFilterOptions.some(option => option.key === type)),
    [transactionsTypeFilters, typeFilterOptions],
  );
  const effectiveAccountGroups = useMemo(
    () => transactionsAccountGroups.filter(group => accountQuickGroups.some(option => option.key === group)),
    [transactionsAccountGroups, accountQuickGroups],
  );
  const openFilters = () => {
    setDraftAccountIds(transactionsAccountIds.filter(id => validAccountIds.has(id)));
    setDraftAccountGroups(effectiveAccountGroups as AccountQuickGroupKey[]);
    setDraftTypes(effectiveTypes);
    setShowSpecificAccountPicker(false);
    setShowFilters(true);
  };
  const filterChip = (label: string, selected: boolean, onPress: () => void, key: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress}
      style={{ minHeight: 36, paddingHorizontal: 13, borderRadius: 18, borderWidth: 1, borderColor: selected ? (label === 'All' ? ctaBg : palette.brand) : palette.cardBorder, backgroundColor: selected ? (label === 'All' ? ctaBg : palette.tint) : palette.surface, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={[ui.small, { color: selected ? (label === 'All' ? ctaFg : palette.brand) : palette.text, fontWeight: selected ? '700' : '600' }]}>{label}</Text>
    </Pressable>
  );

  // Older manual payees may actually be notes, so reuse only the account and category.
  const editorOptions = useTransactionEditorOptions(
    debts,
    cashAccounts,
    cashAccounts.length,
    currencySymbol,
    trackingMode !== 'assets',
  );
  const { categoryDropdownOptions, debtAccountDropdownOptions, spendAccountDropdownOptions } = editorOptions;

  const cashAccountById = useMemo(
    () => new Map(cashAccounts.map(acc => [acc.id, acc])),
    [cashAccounts],
  );
  const savingsGoalById = useMemo(
    () => new Map(savingsGoals.map(goal => [goal.id, goal])),
    [savingsGoals],
  );

  const searchIndexByTxId = useMemo(() => new Map(scopedTransactions.map(tx => {
    const purchaseTag = resolveTransactionPurchaseTag(tx, debtById);
    const fields = [tx.payee, tx.category, tx.memo, purchaseTag && formatPurchaseTagLabel(purchaseTag),
      tx.accountId && debtById.get(tx.accountId)?.name,
      tx.cashAccountId && cashAccountById.get(tx.cashAccountId)?.name,
      tx.toCashAccountId && cashAccountById.get(tx.toCashAccountId)?.name,
      tx.savingsGoalId && savingsGoalById.get(tx.savingsGoalId)?.name];
    if (tx.accountId === null && (tx.id.startsWith('bill:') || tx.memo?.includes('bill:'))) {
      const ids = new Set(tx.memo?.includes('bill:') ? extractBillIdsFromMemo(tx.memo) : EMPTY_BILL_ID_SET);
      const id = extractBillIdFromTxId(tx.id);
      if (id) ids.add(id);
      for (const billId of ids) {
        fields.push(billNameById.get(billId), linkedDebtNameByBillId.get(billId));
        // Preserve search for every linked debt even if several share a bill ID.
        for (const [debtId, linkedBillId] of identityLoanBillEntries) {
          if (linkedBillId === billId) fields.push(debtById.get(debtId)?.name);
        }
      }
    }
    return [tx.id, fields.filter((field): field is string => typeof field === 'string').map(field => field.toLowerCase()).join('\0')] as const;
  })), [scopedTransactions, debtById, cashAccountById, savingsGoalById, billNameById, linkedDebtNameByBillId, identityLoanBillEntries]);


  const filterHistoryTransactions = useCallback((
    types: readonly HistoryTransactionTypeFilter[], groups: readonly string[], ids: readonly string[], period: TransactionsDateFilter, query: string,
  ) => {
    const accountIds = resolveAccountIds(groups, ids);
    const selectedMonth = period.value || currentMonthStr;
    const trimmedSearch = query.trim().toLowerCase();
    const matchesIdentity = (tx: LedgerTransaction, id: string): boolean => {
      if (id.startsWith('debt:')) {
        const targetDebtId = id.slice(5);
        if (tx.accountId === targetDebtId) return true;
        const pairedBillId = identityLoanBillPairs[targetDebtId];
        return tx.accountId === null && [pairedBillId, ...(historicalBillIdsByDebtId[targetDebtId] ?? [])].some(billId => Boolean(billId && transactionHasBillId(tx, billId)));
      }
      return id.startsWith('bill:') && transactionHasBillId(tx, id.slice(5));
    };
    const matchesSearch = (tx: LedgerTransaction): boolean => {
      return !trimmedSearch || Boolean(searchIndexByTxId.get(tx.id)?.includes(trimmedSearch));
    };
    return scopedTransactions.filter(tx => {
      if (tx.deletedAt !== null) return false;
      if (period.scope === 'month' && !tx.date.startsWith(selectedMonth)) return false;
      if (period.scope === 'year' && !tx.date.startsWith(period.value)) return false;
      if (accountIds.length && !accountIds.some(id => matchesIdentity(tx, id))) return false;
      if (types.length && !types.some(type => TYPE_FILTER_OPTIONS.find(option => option.key === type)?.categories.includes(tx.category))) return false;
      if (!matchesSearch(tx)) return false;
      return true;
    });
  }, [resolveAccountIds, currentMonthStr, identityLoanBillPairs, historicalBillIdsByDebtId, scopedTransactions, searchIndexByTxId]);

  const filtered = useMemo(
    () => (tab === 'History' ? filterHistoryTransactions(effectiveTypes, effectiveAccountGroups, transactionsAccountIds, dateFilter, search) : EMPTY_TRANSACTIONS),
    [tab, filterHistoryTransactions, effectiveTypes, effectiveAccountGroups, transactionsAccountIds, dateFilter, search],
  );
  const { totalPaymentsMinor, totalInterestFeesMinor } = useMemo(() => {
    let payments = 0;
    let interestFees = 0;
    for (let i = 0; i < filtered.length; i += 1) {
      const tx = filtered[i];
      if (tx.category === 'payment') {
        payments += tx.amount.minorUnits;
      }
      interestFees += getTransactionVisibleInterestAndFeesMinor(tx, currencyCode);
    }
    return { totalPaymentsMinor: payments, totalInterestFeesMinor: interestFees };
  }, [filtered, currencyCode]);
  const assetsTiles = useMemo(
    () => summarizeAssetsHistoryTiles(filtered, currencyCode),
    [filtered, currencyCode],
  );
  const showAssetsHistoryTiles =
    trackingMode === 'assets' || (trackingMode === 'all' && totalPaymentsMinor === 0 && totalInterestFeesMinor === 0);
  const draftMatchCount = useMemo(
    () => (showFilters ? filterHistoryTransactions(draftTypes, draftAccountGroups, draftAccountIds, dateFilter, search).length : filtered.length),
    [showFilters, filterHistoryTransactions, draftTypes, draftAccountGroups, draftAccountIds, dateFilter, search, filtered.length],
  );
  const accountFiltersActive = effectiveAccountGroups.length > 0 || transactionsAccountIds.some(id => validAccountIds.has(id));
  const typeFiltersActive = effectiveTypes.length > 0;
  const activeFilterCount = Number(typeFiltersActive) + Number(accountFiltersActive);
  const clearHistoryFilters = useCallback(
    () => updateUiPreferences({ transactionsTypeFilters: [], transactionsAccountGroups: [], transactionsAccountIds: [] }),
    [updateUiPreferences],
  );
  const activeFilterChips = useMemo<{ key: string; label: string; remove: () => void }[]>(() => [
    ...effectiveTypes.map(type => {
      const option = TYPE_FILTER_OPTIONS.find(item => item.key === type)!;
      return { key: `type:${type}`, label: option.label, remove: () => updateUiPreferences({ transactionsTypeFilters: effectiveTypes.filter(value => value !== type) }) };
    }),
    ...effectiveAccountGroups.map(groupKey => {
      const group = accountQuickGroups.find(item => item.key === groupKey)!;
      return { key: `group:${groupKey}`, label: group.label, remove: () => updateUiPreferences({ transactionsAccountGroups: effectiveAccountGroups.filter(value => value !== groupKey) }) };
    }),
    ...transactionsAccountIds.filter(id => validAccountIds.has(id)).map(id => {
      const option = accountTypeGroups.flatMap(group => group.options).find(item => item.id === id);
      return { key: id, label: option?.label ?? id, remove: () => updateUiPreferences({ transactionsAccountIds: transactionsAccountIds.filter(value => value !== id) }) };
    }),
  ], [effectiveTypes, effectiveAccountGroups, transactionsAccountIds, validAccountIds, accountQuickGroups, accountTypeGroups, updateUiPreferences]);

  const sorted = useMemo(
    () => (tab === 'History' ? sortHistoryTransactions(filtered, sort) : EMPTY_TRANSACTIONS),
    [tab, filtered, sort],
  );

  const historyFilterKey = `${dateFilter.scope}|${dateFilter.value}|${effectiveAccountGroups.join(',')}|${transactionsAccountIds.join(',')}|${effectiveTypes.join(',')}|${search}|${sort}`;
  const [visibleState, setVisibleState] = useState<{ filterKey: string; limit: number }>(() => ({
    filterKey: historyFilterKey,
    limit: HISTORY_PAGE_SIZE,
  }));
  const visibleLimit = visibleState.filterKey === historyFilterKey ? visibleState.limit : HISTORY_PAGE_SIZE;

  const visibleHistoryRows = useMemo(
    () => sorted.slice(0, visibleLimit),
    [sorted, visibleLimit],
  );

  const groupedHistoryRows = useMemo<HistoryTransactionGroup[]>(() => {
    const groups: HistoryTransactionGroup[] = [];
    let currentDate: string | null = null;
    for (const tx of visibleHistoryRows) {
      const targetDebt = tx.accountId ? debtById.get(tx.accountId) : undefined;
      let identifiedBillName: string | undefined;
      let linkedDebtName: string | undefined;
      if (tx.accountId === null && (tx.id.startsWith('bill:') || tx.memo?.includes('bill:'))) {
        const idBillId = extractBillIdFromTxId(tx.id);
        const memoBillIds = tx.memo && tx.memo.includes('bill:') ? extractBillIdsFromMemo(tx.memo) : EMPTY_BILL_ID_SET;
        if (idBillId) {
          identifiedBillName = billNameById.get(idBillId);
          linkedDebtName = linkedDebtNameByBillId.get(idBillId);
        }
        if ((!identifiedBillName || !linkedDebtName) && memoBillIds.size > 0) {
          for (const billId of memoBillIds) {
            if (!identifiedBillName) identifiedBillName = billNameById.get(billId);
            if (!linkedDebtName) linkedDebtName = linkedDebtNameByBillId.get(billId);
            if (identifiedBillName && linkedDebtName) break;
          }
        }
      }
      const entry: HistoryTransactionRowEntry = { tx, targetDebt, identifiedBillName, linkedDebtName };
      if (currentDate === tx.date && groups.length > 0) {
        groups[groups.length - 1].rows.push(entry);
      } else {
        currentDate = tx.date;
        groups.push({ key: tx.id, dateLabel: formatHistoryDate(tx.date), rows: [entry] });
      }
    }
    return groups;
  }, [visibleHistoryRows, debtById, billNameById, linkedDebtNameByBillId]);

  const handleShowMore = useCallback(() => {
    setVisibleState(current => {
      const baseLimit = current.filterKey === historyFilterKey ? current.limit : HISTORY_PAGE_SIZE;
      return { filterKey: historyFilterKey, limit: baseLimit + HISTORY_PAGE_SIZE };
    });
  }, [historyFilterKey]);

  const handleSegmentScrollNearEnd = useCallback(
    (segment: string) => {
      if (segment === 'History') {
        setVisibleState(current => {
          const baseLimit = current.filterKey === historyFilterKey ? current.limit : HISTORY_PAGE_SIZE;
          if (baseLimit >= sorted.length) {
            return current.filterKey === historyFilterKey ? current : { filterKey: historyFilterKey, limit: baseLimit };
          }
          return { filterKey: historyFilterKey, limit: baseLimit + HISTORY_PAGE_SIZE };
        });
      }
    },
    [historyFilterKey, sorted.length],
  );

  const saveTransactionBatch = useCallback(async (rows: LedgerTransaction[], updateRemaining: (rows: LedgerTransaction[]) => void) => {
    if (!canEdit || !onAddTransaction) throw new Error('Transaction saving is unavailable');
    let pendingCount = 0;
    try {
      for (let index = 0; index < rows.length; index++) {
        const result = await onAddTransaction(rows[index]);
        if (result && (result as { outcome?: string }).outcome === 'pending') pendingCount++;
        updateRemaining(rows.slice(index + 1));
      }
    } finally {
      if (pendingCount) Alert.alert('Saved locally', `${pendingCount} transaction(s) pending confirmation.`);
    }
  }, [canEdit, onAddTransaction]);

  const hasBulkRowInput = (row: BulkAddRow) => Boolean(row.amount.trim() || row.payee.trim() || row.memo.trim());
  const getBulkRowError = (row: BulkAddRow): string | null => {
    if (!hasBulkRowInput(row)) return null;
    const amount = parseMoneyInput(row.amount, currencyCode, false);
    if (amount === null || !Number.isFinite(amount) || amount <= 0) return 'Enter a valid amount';
    try { parseDateOnly(row.date); } catch { return 'Use a valid YYYY-MM-DD date'; }
    const choice = CATEGORY_CHOICES.find(item => !item.purchaseTag && item.category === row.category);
    if (!choice || (trackingMode === 'assets' && choice.isDebt)) return 'Choose a category';
    if (choice.isDebt && !bulkActiveDebts.some(debt => debt.id === row.accountId)) return 'Choose a debt account';
    if (choice.category === 'transfer' && (
      cashAccounts.length < 2 ||
      !cashAccounts.some(account => account.id === row.cashAccountId) ||
      !cashAccounts.some(account => account.id === row.toCashAccountId) ||
      row.cashAccountId === row.toCashAccountId
    )) return 'Choose two different cash accounts';
    return null;
  };
  const bulkValidCount = bulkRows.filter(row => hasBulkRowInput(row) && !getBulkRowError(row)).length;
  const submitBulkAdd = async () => {
    if (bulkSavingRef.current) return;
    setBulkError('');
    const retryIds = bulkRemaining ? new Set(bulkRemaining.map(row => row.id)) : null;
    const rowsToSave = bulkRows.filter(row => hasBulkRowInput(row) && (!retryIds || retryIds.has(row.id)));
    if (!rowsToSave.length) {
      setBulkError('Add an amount to save');
      return;
    }
    const firstError = rowsToSave.map(getBulkRowError).find((error): error is string => Boolean(error));
    if (firstError) {
      setBulkError(firstError);
      return;
    }
    const createdAt = new Date().toISOString();
    let payloads: LedgerTransaction[];
    try {
      payloads = rowsToSave.map(row => {
        const choice = CATEGORY_CHOICES.find(item => !item.purchaseTag && item.category === row.category)!;
        const rowDebt = choice.isDebt ? bulkActiveDebts.find(debt => debt.id === row.accountId) : undefined;
        const rowTagEligible = isFormPurchaseTagEligible(choice.category, rowDebt);
        return {
          id: row.id,
          accountId: choice.isDebt ? row.accountId : null,
          cashAccountId: row.category === 'transfer' || row.category === 'debit_spending' || row.category === 'payment'
            ? row.cashAccountId || null
            : null,
          toCashAccountId: row.category === 'transfer' ? row.toCashAccountId : null,
          date: parseDateOnly(row.date),
          appliesToDate: null,
          amount: parseMoney(row.amount, currencyCode),
          category: choice.category,
          payee: row.payee.trim() || choice.label,
          memo: row.memo.trim() || undefined,
          purchaseTag: rowTagEligible ? (row.purchaseTag ?? null) : null,
          source: 'manual',
          reconciled: false,
          isPending: false,
          createdAt,
          deletedAt: null,
        };
      });
    } catch {
      setBulkError('Check the amount and date');
      return;
    }
    bulkSavingRef.current = true;
    setBulkSaving(true);
    setBulkRemaining(payloads);
    try {
      await saveTransactionBatch(payloads, remaining => {
        setBulkRemaining(remaining);
        const remainingIds = new Set(remaining.map(row => row.id));
        setBulkRows(current => current.filter(row => remainingIds.has(row.id)));
      });
      setShowBulkAdd(false);
      setBulkDatePickerRowId(null);
      setBulkRows([createBulkRow(), createBulkRow()]);
      setBulkRemaining(null);
      setBulkError('');
    } catch {
      setBulkError('Could not save remaining transactions. Retry.');
    } finally {
      bulkSavingRef.current = false;
      setBulkSaving(false);
    }
  };

  const handleAddTxRecord = useCallback(async (tx: LedgerTransaction) => {
    if (!canEdit) return;
    if (onAddTransaction) {
      const taggedTx = autoTagTransactionForBills(tx, recurringBills, obligationSchedules);
      const res = await onAddTransaction(taggedTx);
      if (res && (res as { outcome?: string }).outcome === 'pending') {
        Alert.alert(
          'Saved Locally (Pending Confirmation)',
          'Transaction recorded locally. Confirmation will be verified upon connecting to the server.',
        );
      }
    }
    setShowAddForm(false);
  }, [canEdit, obligationSchedules, onAddTransaction, recurringBills]);

  const closeAddForm = useCallback(() => {
    setShowAddForm(false);
  }, []);

  const handleOpenEdit = useCallback((tx: LedgerTransaction) => {
    setEditingTx(tx);
  }, []);

  const lastAppliedInitialTxIdRef = useRef<string | null>(initialTransactionId ?? null);
  useEffect(() => {
    if (!initialTransactionId) {
      lastAppliedInitialTxIdRef.current = null;
      return;
    }
    if (lastAppliedInitialTxIdRef.current === initialTransactionId) return;
    const target = transactions.find(tx => tx.id === initialTransactionId && tx.deletedAt === null);
    if (!target) return;
    const frameId = requestAnimationFrame(() => {
      lastAppliedInitialTxIdRef.current = initialTransactionId;
      handleOpenEdit(target);
    });
    return () => cancelAnimationFrame(frameId);
  }, [initialTransactionId, transactions, handleOpenEdit]);

  const closeTransactionDetails = useCallback(() => {
    setEditingTx(null);
    onEditDismiss?.();
  }, [onEditDismiss]);

  const handleRememberPayee = useCallback((entry: { payee: string; category: TransactionCategory; accountId?: string | null }) => {
    if (!entry.payee.trim()) return;
    updatePayeeMemoryState(current => ({
      ...current,
      payees: recordPayeeMemory(current.payees, entry),
    }));
  }, [updatePayeeMemoryState]);

  const addTransactionModal = canEdit && showAddForm ? (
    <AddTransactionModal
      debts={debts}
      cashAccounts={cashAccounts}
      recurringBills={recurringBills}
      transactions={transactions}
      loanBillPairs={loanBillPairs}
      mortgageEscrowByDebtId={mortgageEscrowByDebtId}
      obligationSchedules={obligationSchedules}
      historicalBillIdsByDebtId={historicalBillIdsByDebtId}
      payeeMemory={activePayeeMemory.payees}
      onRememberPayee={handleRememberPayee}
      todayStr={todayStr}
      currentMonthStr={currentMonthStr}
      currencyCode={currencyCode}
      currencySymbol={currencySymbol}
      householdTimeZone={householdTimeZone}
      categoryDropdownOptions={categoryDropdownOptions}
      debtAccountDropdownOptions={debtAccountDropdownOptions}
      spendAccountDropdownOptions={spendAccountDropdownOptions}
      onSave={handleAddTxRecord}
      onSaveBatch={async (rows, update) => { await saveTransactionBatch(rows, update); setShowAddForm(false); }}
      onClose={closeAddForm}
    />
  ) : null;

  const canPayDebt = Boolean(onAddTransaction || onUpdateTransaction);
  const canPayBill = Boolean(onRecordBillPayment || onAddTransaction || onUpdateTransaction);
  const canSaveDebtSplit = Boolean(onSaveDebtPaymentSplitPlans);
  const canSaveBillSplit = Boolean(onSaveBillPaymentSplitPlans);
  const canShowTransactionActions = canEdit && tab === 'History' && !showAddForm && !showBulkAdd && !showStatementImport;

  return (
    <FinancialScreen
      title="Transactions"
      segments={['History', 'Scheduled']}
      selected={tab}
      onSelect={nextTab => {
        const resolvedTab: 'History' | 'Scheduled' = nextTab === 'Scheduled' ? 'Scheduled' : 'History';
        if (resolvedTab !== tab) {
          setScheduledDate(null);
          if (resolvedTab === 'Scheduled') setScheduledMonthOffset(0);
        }
        setTab(resolvedTab);
        if (resolvedTab !== 'History') closeAddForm();
      }}
      onSettings={onSettings}
      addMenuItems={canShowTransactionActions ? [
        { key: 'import-statement', label: 'Import Statement', icon: 'layers', onPress: () => setShowStatementImport(true) },
        { key: 'bulk-add', label: 'Bulk Add', icon: 'calendar', onPress: openBulkAdd },
        { key: 'add-transaction', label: 'Add Transaction', icon: 'creditCard', onPress: openAddTransaction },
      ] : undefined}
      addLabel="Add transaction options"
      onSegmentScrollNearEnd={handleSegmentScrollNearEnd}
      renderSegment={segment => (segment === 'Scheduled' ? (
        <ScheduledSegment
          debts={scopedDebts}
          recurringBills={scopedRecurringBills}
          transactions={scopedTransactions}
          scheduledAllRows={scheduledAllRows}
          scheduledPlannedEvents={scheduledPlannedEvents}
          todayStr={todayStr}
          currentMonthStr={currentMonthStr}
          currencyCode={currencyCode}
          currencySymbol={currencySymbol}
          obligationSchedules={obligationSchedules}
          irregularBillScheduleByBillId={irregularBillScheduleByBillId}
          loanBillPairingByDebtId={loanBillPairingByDebtId}
          historicalBillIdsByDebtId={historicalBillIdsByDebtId}
          debtPaymentSplitPlansByDebtId={debtPaymentSplitPlansByDebtId}
          billPaymentSplitPlansByBillId={billPaymentSplitPlansByBillId}
          linkedDebtNameByBillId={linkedDebtNameByBillId}
          scheduledMonthOffset={scheduledMonthOffset}
          onChangeMonthOffset={setScheduledMonthOffset}
          scheduledDate={scheduledDate}
          onSelectDate={setScheduledDate}
          canEdit={canEdit}
          billError={billError}
          canPayDebt={canPayDebt}
          canPayBill={canPayBill}
          canSaveDebtSplit={canSaveDebtSplit}
          canSaveBillSplit={canSaveBillSplit}
          onOpenPaySheet={setPayTarget}
          onConfirmAnnualFee={onConfirmAnnualFee}
          onOpenSplit={openSplitForRow}
        />
      ) : (
        <>
          {!canEdit ? (
            <View style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.tint }}>
              <Text style={[ui.small, { color: palette.text, fontWeight: '600' }]}>View-only access · You can review transaction history, while edits and deletions are disabled for Viewers.</Text>
            </View>
          ) : null}
          <View style={[ui.row, { gap: 10, marginVertical: 4 }]}>
            {showAssetsHistoryTiles ? (
              <>
                <Card style={{ flex: 1, padding: 15, borderRadius: 15, gap: 5, overflow: 'hidden' }}>
                  {isInspire ? <InspireCornerArt kind="tile-pay" borderRadius={15} /> : null}
                  <View style={[ui.row, { gap: 5 }]}>
                    <AppIcon name="check" size={14} color={palette.muted} />
                    <Text numberOfLines={1} style={ui.small}>Bills Paid</Text>
                  </View>
                  <AmountText style={[ui.heading, { fontSize: 20, color: palette.text }]} value={formatCurrency(assetsTiles.billsPaid, currencySymbol)} />
                </Card>
                <Card style={{ flex: 1, padding: 15, borderRadius: 15, gap: 5, overflow: 'hidden' }}>
                  {isInspire ? <InspireCornerArt kind="tile-chg" borderRadius={15} /> : null}
                  <View style={[ui.row, { gap: 5 }]}>
                    <AppIcon name="cash" size={14} color={palette.muted} />
                    <Text numberOfLines={1} style={ui.small}>Debit Spending</Text>
                  </View>
                  <AmountText style={[ui.heading, { fontSize: 20, color: palette.text }]} value={formatCurrency(assetsTiles.debitSpending, currencySymbol)} />
                </Card>
              </>
            ) : (
              <>
                <Card style={{ flex: 1, padding: 15, borderRadius: 15, gap: 5, overflow: 'hidden' }}>
                  {isInspire ? <InspireCornerArt kind="tile-pay" borderRadius={15} /> : null}
                  <View style={[ui.row, { gap: 5 }]}>
                    <AppIcon name="trendDown" size={14} color={palette.posInk} />
                    <Text numberOfLines={1} style={ui.small}>Payments</Text>
                  </View>
                  <AmountText style={[ui.heading, { fontSize: 20, color: palette.posInk }]} value={formatCurrency(moneyToMajor(makeMoney(currencyCode, totalPaymentsMinor)), currencySymbol)} />
                </Card>
                <Card style={{ flex: 1, padding: 15, borderRadius: 15, gap: 5, overflow: 'hidden' }}>
                  {isInspire ? <InspireCornerArt kind="tile-chg" borderRadius={15} /> : null}
                  <View style={[ui.row, { gap: 5 }]}>
                    <AppIcon name="brandRise" size={14} color={palette.neg} />
                    <Text numberOfLines={1} style={ui.small}>Interest & Fees</Text>
                  </View>
                  <AmountText style={[ui.heading, { fontSize: 20, color: palette.neg }]} value={formatCurrency(moneyToMajor(makeMoney(currencyCode, totalInterestFeesMinor)), currencySymbol)} />
                </Card>
              </>
            )}
          </View>

          <View style={[ui.row, { gap: 6, marginVertical: 2 }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Select transaction date range, ${dateFilterLabel}`}
              onPress={openHistoryDatePicker}
              style={[
                ui.button,
                {
                  flex: 1,
                  minWidth: 0,
                  minHeight: 36,
                  borderRadius: 999,
                  paddingHorizontal: 11,
                  backgroundColor: palette.surface,
                  borderWidth: isInspire ? 1.5 : 1,
                  borderColor: palette.cardBorder,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                },
              ]}
            >
              <View style={[ui.row, { gap: 8, flex: 1, minWidth: 0 }]}>
                <AppIcon name="calendar" size={17} color={palette.accentInk} />
                <Text numberOfLines={1} style={[ui.buttonText, { color: palette.text, flex: 1, textAlign: 'left', fontWeight: '700' }]}>{dateFilterLabel}</Text>
              </View>
              <AppIcon name="chevronDown" size={16} color={palette.muted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Search transactions"
              accessibilityState={{ expanded: searchOpen }}
              onPress={() => { if (searchOpen) { setSearchOpen(false); clearSearch(); } else setSearchOpen(true); }}
              style={[
                ui.button,
                {
                  width: 42,
                  height: 42,
                  minHeight: 42,
                  borderRadius: 21,
                  backgroundColor: searchOpen ? palette.tint : palette.surface,
                  borderWidth: isInspire ? 1.5 : 1,
                  borderColor: searchOpen ? palette.brand : palette.cardBorder,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 0,
                },
              ]}
            >
              <AppIcon name="search" size={18} color={searchOpen ? palette.brand : palette.accentInk} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Filters"
              accessibilityState={{ expanded: showFilters }}
              onPress={openFilters}
              style={[
                ui.button,
                {
                  width: 42,
                  height: 42,
                  minHeight: 42,
                  borderRadius: 21,
                  backgroundColor: activeFilterCount > 0 ? palette.tint : palette.surface,
                  borderWidth: isInspire ? 1.5 : 1,
                  borderColor: activeFilterCount > 0 ? palette.brand : palette.cardBorder,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 0,
                },
              ]}
            >
              <AppIcon name="filter" size={18} color={activeFilterCount > 0 ? palette.brand : palette.accentInk} />
              {activeFilterCount > 0 ? <View style={{ position: 'absolute', top: -4, right: -4, minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, backgroundColor: ctaBg, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: ctaFg, fontSize: 10, lineHeight: 13, fontWeight: '700' }}>{activeFilterCount}</Text></View> : null}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sort"
              accessibilityState={{ expanded: showSortSheet, selected: sort !== 'newest' }}
              onPress={() => setShowSortSheet(true)}
              style={[
                ui.button,
                {
                  width: 42,
                  height: 42,
                  minHeight: 42,
                  borderRadius: 21,
                  backgroundColor: sort !== 'newest' ? palette.tint : palette.surface,
                  borderWidth: isInspire ? 1.5 : 1,
                  borderColor: sort !== 'newest' ? palette.brand : palette.cardBorder,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 0,
                },
              ]}
            >
              <AppIcon name="sort" size={18} color={sort !== 'newest' ? palette.brand : palette.accentInk} />
            </Pressable>
          </View>
          {searchOpen ? (
            <View style={[ui.inputWrap, { marginVertical: 2, paddingHorizontal: 12 }]}>
              <AppIcon name="search" size={16} color={palette.muted} />
              <TextInput
                accessibilityLabel="Search transactions"
                placeholder="Search transactions"
                placeholderTextColor={palette.muted}
                value={searchInput}
                onChangeText={setSearch}
                onBlur={() => flushSearch(searchInput)}
                onSubmitEditing={() => flushSearch(searchInput)}
                autoFocus
                style={[ui.input, { borderWidth: 0, paddingHorizontal: 0, paddingVertical: 8, flex: 1, fontSize: 15 }]}
              />
              <Pressable accessibilityRole="button" accessibilityLabel="Close transaction search" hitSlop={8} onPress={() => { setSearchOpen(false); clearSearch(); }} style={{ width: 32, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                <AppIcon name="close" size={16} color={palette.muted} />
              </Pressable>
            </View>
          ) : null}

          {activeFilterChips.length > 0 ? <View accessibilityLabel="Active transaction filters" style={[ui.row, { flexWrap: 'wrap', gap: 7, marginTop: 2, marginBottom: 4 }]}>
            {activeFilterChips.map(chip => <Pressable key={chip.key} accessibilityRole="button" accessibilityLabel={`Remove ${chip.label} filter`} onPress={chip.remove} style={{ minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, borderRadius: 15, borderWidth: 1, borderColor: palette.cardBorder, backgroundColor: palette.tint }}>
              <Text style={[ui.small, { color: palette.brand, fontWeight: '600' }]}>{chip.label} ×</Text>
            </Pressable>)}
            <Pressable accessibilityRole="button" accessibilityLabel="Clear all filters" onPress={clearHistoryFilters} style={{ minHeight: 30, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' }}><Text style={[ui.small, { color: palette.muted, fontWeight: '600' }]}>Clear all</Text></Pressable>
          </View> : null}

          {canEdit && recurringCandidate ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 12, backgroundColor: palette.tint }}>
              <Text numberOfLines={1} style={[ui.small, { flex: 1, color: palette.text }]}>{recurringCandidate.payee} · {formatCurrency(moneyToMajor(recurringCandidate.amount), currencySymbol)}</Text>
              <Pressable accessibilityRole="button" onPress={() => onCreateBillFromCandidate ? onCreateBillFromCandidate({ payee: recurringCandidate.payee, amountMajor: moneyToMajor(recurringCandidate.amount) }) : Alert.alert('Repeat?', 'Add this bill in Scheduled.')}><Text style={{ color: palette.brand }}>Repeat?</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Dismiss recurring suggestion" onPress={() => setDismissedCandidates(current => [...current, recurringCandidate.payee.trim().toLowerCase()])}><Text style={{ color: palette.muted }}>×</Text></Pressable>
            </View>
          ) : null}
          {sorted.length === 0 ? (
            <Card>
              <Text style={ui.heading}>
                {scopedTransactions.length === 0
                  ? 'No transactions yet'
                  : searchInput.trim() || activeFilterChips.length > 0
                    ? 'No matching transactions'
                    : 'No transactions in this period'}
              </Text>
              <Text style={ui.text}>
                {scopedTransactions.length === 0
                  ? 'Tap + to record your first payment or purchase. BitLess does not connect to banks.'
                  : searchInput.trim() || activeFilterChips.length > 0
                    ? 'No transactions match your search and filters. Clear them to see more activity.'
                    : 'No transactions in this period. Tap + to record one.'}
              </Text>
            </Card>
          ) : (
            <HistoryTransactionList
              groupedHistoryRows={groupedHistoryRows}
              remainingCount={sorted.length - visibleHistoryRows.length}
              isInspire={isInspire}
              isLight={isLight}
              debtById={debtById}
              cashAccountById={cashAccountById}
              savingsGoalById={savingsGoalById}
              currencySymbol={currencySymbol}
              mutedColor={palette.muted}
              textColor={palette.text}
              brandColor={palette.brand}
              canEdit={canEdit}
              onPressRow={handleOpenEdit}
              onShowMore={handleShowMore}
            />
          )}
        </>
      ))}
    >
      {addTransactionModal}
      {showBulkAdd ? (() => {
        const pickerRow = bulkPicker ? bulkRows.find(row => row.id === bulkPicker.rowId) : undefined;
        const pickerCategory = pickerRow ? CATEGORY_CHOICES.find(choice => !choice.purchaseTag && choice.category === pickerRow.category) : undefined;
        const categoryOptions = CATEGORY_CHOICES.filter(choice => !choice.purchaseTag && (trackingMode !== 'assets' || !choice.isDebt) && (choice.category !== 'transfer' || cashAccounts.length >= 2));
        const accountOptions = bulkPicker && pickerRow
          ? (bulkPicker.kind === 'debt'
            ? bulkActiveDebts.map(debt => ({ id: debt.id, label: debt.name }))
            : cashAccounts
              .filter(account => bulkPicker.kind !== 'toCash' || account.id !== pickerRow.cashAccountId)
              .map(account => ({ id: account.id, label: account.name })))
          : [];
        const chooseCategory = (category: TransactionCategory) => {
          if (!pickerRow) return;
          const choice = CATEGORY_CHOICES.find(item => !item.purchaseTag && item.category === category)!;
          setBulkRows(current => current.map(row => {
            if (row.id !== pickerRow.id) return row;
            const nextAccountId = choice.isDebt && !bulkActiveDebts.some(debt => debt.id === row.accountId) ? bulkActiveDebts[0]?.id ?? '' : row.accountId;
            const nextDebt = choice.isDebt ? bulkActiveDebts.find(debt => debt.id === nextAccountId) : undefined;
            const nextEligible = isFormPurchaseTagEligible(category, nextDebt);
            return {
              ...row,
              category,
              accountId: nextAccountId,
              cashAccountId: category === 'transfer' ? (row.cashAccountId || cashAccounts[0]?.id || '') : row.cashAccountId,
              toCashAccountId: category === 'transfer' ? (row.toCashAccountId || cashAccounts.find(account => account.id !== row.cashAccountId)?.id || '') : row.toCashAccountId,
              purchaseTag: nextEligible ? (row.purchaseTag ?? null) : null,
            };
          }));
          setBulkPicker(null);
        };
        const chooseAccount = (accountId: string) => {
          if (!pickerRow || !bulkPicker) return;
          setBulkRows(current => current.map(row => {
            if (row.id !== pickerRow.id) return row;
            if (bulkPicker.kind === 'debt') {
              const nextDebt = bulkActiveDebts.find(debt => debt.id === accountId);
              const nextEligible = isFormPurchaseTagEligible(row.category, nextDebt);
              return { ...row, accountId, purchaseTag: nextEligible ? (row.purchaseTag ?? null) : null };
            }
            if (bulkPicker.kind === 'toCash') return { ...row, toCashAccountId: accountId };
            const toCashAccountId = row.toCashAccountId === accountId ? cashAccounts.find(account => account.id !== accountId)?.id ?? '' : row.toCashAccountId;
            return { ...row, cashAccountId: accountId, toCashAccountId };
          }));
          setBulkPicker(null);
        };
        const isPicking = Boolean(bulkPicker && pickerRow);
        const isCategoryPicker = bulkPicker?.kind === 'category';
        const closeBulkAdd = () => {
          if (isPicking) { setBulkPicker(null); return; }
          if (!bulkSaving) {
            setShowBulkAdd(false);
            setBulkDatePickerRowId(null);
          }
        };
        return (
        <SheetModal
          visible
          onClose={closeBulkAdd}
          height="88%"
          closeLabel={isPicking ? 'Back to bulk add' : 'Close bulk add'}
          footer={isPicking ? undefined : (
            <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: bottomInsetPadding(insets.bottom, 12), borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface }}>
              {bulkError ? <Text accessibilityRole="alert" style={{ color: palette.neg, fontSize: 13, marginBottom: 8 }}>{bulkError}</Text> : null}
              <Pressable accessibilityRole="button" accessibilityLabel={`Save ${bulkValidCount} transactions`} disabled={bulkSaving || !canEdit} onPress={() => { void submitBulkAdd(); }} style={[ui.button, { minHeight: 48, backgroundColor: ctaBg, borderColor: ctaBg, justifyContent: 'center', alignItems: 'center', opacity: bulkSaving ? 0.65 : 1 }]}>
                <Text style={[ui.buttonText, { color: ctaFg, fontWeight: '700' }]}>{bulkSaving ? 'Saving' : bulkValidCount === 1 ? 'Save 1 transaction' : bulkValidCount ? `Save ${bulkValidCount} transactions` : 'Save transactions'}</Text>
              </Pressable>
            </View>
          )}
        >
          {isPicking && pickerRow && bulkPicker ? (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 4 }} keyboardShouldPersistTaps="handled">
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <Pressable accessibilityRole="button" accessibilityLabel="Back to bulk add" onPress={() => setBulkPicker(null)} hitSlop={8} style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: palette.raised }}>
                  <AppIcon name="chevronLeft" size={16} color={palette.text} />
                </Pressable>
                <Text style={ui.heading}>{isCategoryPicker ? 'Category' : bulkPicker.kind === 'debt' ? 'Debt account' : 'Cash account'}</Text>
              </View>
              {isCategoryPicker ? categoryOptions.map(choice => (
                <Pressable key={choice.category} accessibilityRole="button" accessibilityState={{ selected: choice.category === pickerRow.category }} onPress={() => chooseCategory(choice.category)} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: palette.border }}>
                  <Text style={{ color: choice.category === pickerRow.category ? palette.brand : palette.text, fontSize: 15, fontWeight: choice.category === pickerRow.category ? '700' : '500' }}>{choice.label}</Text>
                  {choice.category === pickerRow.category ? <AppIcon name="check" size={16} color={palette.brand} /> : null}
                </Pressable>
              )) : (
                <>
                  {bulkPicker.kind === 'cash' && pickerCategory?.category !== 'transfer' ? <Pressable accessibilityRole="button" onPress={() => chooseAccount('')} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: palette.border }}><Text style={{ color: !pickerRow.cashAccountId ? palette.brand : palette.text, fontSize: 15 }}>No cash account</Text></Pressable> : null}
                  {accountOptions.map(option => {
                    const selected = bulkPicker.kind === 'debt' ? pickerRow.accountId === option.id : bulkPicker.kind === 'toCash' ? pickerRow.toCashAccountId === option.id : pickerRow.cashAccountId === option.id;
                    return <Pressable key={option.id} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => chooseAccount(option.id)} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: palette.border }}><Text numberOfLines={1} style={{ flex: 1, color: selected ? palette.brand : palette.text, fontSize: 15, fontWeight: selected ? '700' : '500' }}>{option.label}</Text>{selected ? <AppIcon name="check" size={16} color={palette.brand} /> : null}</Pressable>;
                  })}
                </>
              )}
            </ScrollView>
          ) : (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 10 }} keyboardShouldPersistTaps="handled">
            <SheetFormHeader title="Bulk add" centered onClose={closeBulkAdd} closeLabel="Close bulk add" />
            {bulkRows.map((row, index) => {
              const category = CATEGORY_CHOICES.find(choice => !choice.purchaseTag && choice.category === row.category);
              const selectedDebt = bulkActiveDebts.find(debt => debt.id === row.accountId);
              const selectedCash = cashAccounts.find(account => account.id === row.cashAccountId);
              const selectedToCash = cashAccounts.find(account => account.id === row.toCashAccountId);
              const accountLabel = category?.isDebt ? selectedDebt?.name ?? 'Select account' : selectedCash?.name ?? 'Select account';
              const accountPickerKind = category?.isDebt ? 'debt' as const : 'cash' as const;
              const selectorStyle = { flex: 1, minWidth: '46%' as const, minHeight: 48, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, borderWidth: 1, borderColor: palette.inputBorder, backgroundColor: palette.surface };
              return (
                <View key={row.id} style={{ padding: 12, borderRadius: 16, borderWidth: 1, borderColor: palette.cardBorder, backgroundColor: palette.surface, gap: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={{ color: palette.muted, fontSize: 12, fontWeight: '700' }}>Item #{index + 1}</Text>
                    {bulkRows.length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove item ${index + 1}`} onPress={() => { setBulkRows(current => current.filter(item => item.id !== row.id)); setBulkRemaining(current => current?.filter(item => item.id !== row.id) ?? null); }} hitSlop={6} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: palette.raised }}><AppIcon name="close" size={14} color={palette.muted} /></Pressable> : null}
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Category: ${category?.label ?? 'Select'}`} onPress={() => setBulkPicker({ rowId: row.id, kind: 'category' })} style={selectorStyle}>
                      <Text style={{ flex: 1, flexShrink: 1, color: palette.text, fontSize: 13, fontWeight: '600' }}>{category?.label ?? 'Category'}</Text>
                      <AppIcon name="chevronDown" size={14} color={palette.muted} />
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Account: ${accountLabel}`} onPress={() => setBulkPicker({ rowId: row.id, kind: accountPickerKind })} style={selectorStyle}>
                      <Text style={{ flex: 1, flexShrink: 1, color: accountLabel === 'Select account' ? palette.muted : palette.text, fontSize: 13, fontWeight: '600' }}>{accountLabel}</Text>
                      <AppIcon name="chevronDown" size={14} color={palette.muted} />
                    </Pressable>
                  </View>
                  {row.category === 'transfer' ? <View style={{ flexDirection: 'row' }}><Pressable accessibilityRole="button" accessibilityLabel={`To account: ${selectedToCash?.name ?? 'Select account'}`} onPress={() => setBulkPicker({ rowId: row.id, kind: 'toCash' })} style={selectorStyle}><Text style={{ flex: 1, flexShrink: 1, color: selectedToCash ? palette.text : palette.muted, fontSize: 13, fontWeight: '600' }}>To: {selectedToCash?.name ?? 'Select account'}</Text><AppIcon name="chevronDown" size={14} color={palette.muted} /></Pressable></View> : null}
                  {row.category === 'payment' && cashAccounts.length > 0 ? <View style={{ flexDirection: 'row' }}><Pressable accessibilityRole="button" accessibilityLabel={`Cash account: ${selectedCash?.name ?? 'Optional'}`} onPress={() => setBulkPicker({ rowId: row.id, kind: 'cash' })} style={selectorStyle}><Text style={{ flex: 1, flexShrink: 1, color: selectedCash ? palette.text : palette.muted, fontSize: 13, fontWeight: '600' }}>Cash: {selectedCash?.name ?? 'Optional'}</Text><AppIcon name="chevronDown" size={14} color={palette.muted} /></Pressable></View> : null}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1.1, minWidth: 0, minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 11, borderRadius: 12, borderWidth: 1, borderColor: palette.inputBorder, backgroundColor: palette.surface }}>
                      <Text style={{ color: palette.muted, fontSize: 14 }}>{currencySymbol}</Text>
                      <TextInput accessibilityLabel={`Amount ${index + 1}`} keyboardType="decimal-pad" value={row.amount} onChangeText={value => setBulkRows(current => current.map(item => item.id === row.id ? { ...item, amount: acceptMoneyEdit(item.amount, value, currencyCode) } : item))} placeholder="0.00" placeholderTextColor={palette.muted} style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 5, paddingVertical: 6, color: palette.text, fontSize: 15, fontWeight: '600' }} />
                    </View>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Date: ${formatHistoryDate(row.date)}`} disabled={bulkSaving} onPress={() => setBulkDatePickerRowId(row.id)} style={{ flex: 1, minWidth: 0, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 5, paddingHorizontal: 9, borderRadius: 12, borderWidth: 1, borderColor: palette.inputBorder, backgroundColor: palette.surface }}>
                      <AppIcon name="calendar" size={15} color={palette.brand} />
                      <Text style={{ flex: 1, flexShrink: 1, color: palette.text, fontSize: 12.5, fontWeight: '600' }}>{formatHistoryDate(row.date)}</Text>
                      <AppIcon name="chevronDown" size={14} color={palette.muted} />
                    </Pressable>
                  </View>
                  {isFormPurchaseTagEligible(row.category, selectedDebt) ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ color: palette.muted, fontSize: 12.5, fontWeight: '600' }}>Tag</Text>
                      <PurchaseTagPills
                        value={row.purchaseTag ?? null}
                        disabled={bulkSaving}
                        onChange={nextTag => setBulkRows(current => current.map(item => item.id === row.id ? { ...item, purchaseTag: nextTag } : item))}
                      />
                    </View>
                  ) : null}
                  <Pressable accessibilityRole="button" accessibilityLabel="Payee and note (Optional)" accessibilityState={{ expanded: row.detailsOpen }} onPress={() => setBulkRows(current => current.map(item => item.id === row.id ? { ...item, detailsOpen: !item.detailsOpen } : item))} style={{ alignSelf: 'flex-start', minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <AppIcon name={row.detailsOpen ? 'chevronDown' : 'plus'} size={14} color={palette.brand} />
                    <Text style={{ color: palette.brand, fontSize: 12.5, fontWeight: '700' }}>Payee & note (Optional)</Text>
                  </Pressable>
                  {row.detailsOpen ? (
                    <View style={{ gap: 6 }}>
                      <TextInput accessibilityLabel={`Payee (Optional) ${index + 1}`} value={row.payee} onChangeText={value => setBulkRows(current => current.map(item => item.id === row.id ? { ...item, payee: value } : item))} placeholder="Payee (Optional)" placeholderTextColor={palette.muted} autoCapitalize="words" style={[ui.input, { minHeight: 42, paddingVertical: 8, color: palette.text, borderColor: palette.inputBorder }]} />
                      <TextInput accessibilityLabel={`Note (Optional) ${index + 1}`} value={row.memo} onChangeText={value => setBulkRows(current => current.map(item => item.id === row.id ? { ...item, memo: value } : item))} placeholder="Note (Optional)" placeholderTextColor={palette.muted} style={[ui.input, { minHeight: 42, paddingVertical: 8, color: palette.text, borderColor: palette.inputBorder }]} />
                    </View>
                  ) : null}
                </View>
              );
            })}
            <Pressable accessibilityRole="button" disabled={bulkSaving} onPress={() => setBulkRows(current => [...current, createBulkRow()])} style={{ alignSelf: 'flex-start', minHeight: 48, paddingHorizontal: 9, justifyContent: 'center' }}>
              <Text style={{ color: palette.brand, fontSize: 13, fontWeight: '700' }}>Add another item</Text>
            </Pressable>
          </ScrollView>
          )}
        </SheetModal>
        );
      })() : null}
      {showBulkAdd && bulkDatePickerRowId !== null ? <CalendarDatePickerModal
        visible
        value={bulkRows.find(row => row.id === bulkDatePickerRowId)?.date ?? todayStr}
        defaultDate={todayStr}
        timeZone={householdTimeZone}
        title="Transaction date"
        onSelect={value => {
          if (value && bulkDatePickerRowId) {
            setBulkRows(current => current.map(row => row.id === bulkDatePickerRowId ? { ...row, date: value } : row));
          }
          setBulkDatePickerRowId(null);
        }}
        onClose={() => setBulkDatePickerRowId(null)}
      /> : null}

      {showFilters ? (
        <SheetModal visible onClose={() => { setShowFilters(false); setShowSpecificAccountPicker(false); }} height={showSpecificAccountPicker ? '88%' : '72%'} closeLabel="Close filters" footer={(
          <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface }}>
            {showSpecificAccountPicker ? (() => {
              const pickerDoneLabel = draftAccountIds.length > 0
                ? `Done (${draftAccountIds.length} selected)`
                : draftAccountGroups.length > 0
                  ? 'Done'
                  : 'Done (All accounts)';
              return (
                <Pressable accessibilityRole="button" accessibilityLabel={pickerDoneLabel} onPress={() => setShowSpecificAccountPicker(false)} style={[ui.button, { minHeight: 46, backgroundColor: ctaBg, borderColor: ctaBg, justifyContent: 'center', alignItems: 'center' }]}>
                  <Text style={[ui.buttonText, { color: ctaFg, fontWeight: '700' }]}>{pickerDoneLabel}</Text>
                </Pressable>
              );
            })() : (
              <Pressable accessibilityRole="button" accessibilityLabel="Apply filters" onPress={() => {
                updateUiPreferences({ transactionsTypeFilters: draftTypes, transactionsAccountGroups: draftAccountGroups, transactionsAccountIds: draftAccountIds });
                setShowFilters(false);
              }} style={[ui.button, { minHeight: 46, backgroundColor: ctaBg, borderColor: ctaBg, justifyContent: 'center', alignItems: 'center' }]}>
                <Text style={[ui.buttonText, { color: ctaFg, fontWeight: '700' }]}>{`Show ${draftMatchCount} ${draftMatchCount === 1 ? 'transaction' : 'transactions'}`}</Text>
              </Pressable>
            )}
          </View>
        )}>
          {showSpecificAccountPicker ? (
            <>
              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }]}>
                <Pressable accessibilityRole="button" accessibilityLabel="‹ Accounts & bills" onPress={() => setShowSpecificAccountPicker(false)} style={[ui.row, { minHeight: 44, gap: 6, flex: 1 }]}>
                  <Text style={[ui.title, { color: palette.brand }]}>‹</Text><Text style={[ui.buttonText, { color: palette.brand }]}>Accounts & bills</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Clear specific accounts" onPress={() => { setDraftAccountGroups([]); setDraftAccountIds([]); }} style={{ minHeight: 40, paddingHorizontal: 10, justifyContent: 'center' }}>
                  <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>Clear</Text>
                </Pressable>
              </View>
              <View style={[ui.inputWrap, { marginBottom: 10, paddingHorizontal: 12 }]}>
                <AppIcon name="search" size={16} color={palette.muted} />
                <TextInput accessibilityLabel="Search accounts or bills" placeholder="Search accounts or bills" placeholderTextColor={palette.muted} value={specificAccountSearch} onChangeText={setSpecificAccountSearch} style={[ui.input, { borderWidth: 0, paddingHorizontal: 0, paddingVertical: 8, flex: 1, fontSize: 15 }]} />
              </View>
              {accountTypeGroups.map(group => {
                const query = specificAccountSearch.trim().toLowerCase();
                const options = group.options.filter(option => !query || option.label.toLowerCase().includes(query) || group.label.toLowerCase().includes(query));
                if (!options.length) return null;
                const groupIds = options.map(option => option.id);
                const allSelected = groupIds.every(id => draftAccountIds.includes(id));
                return (
                  <View key={group.key} style={{ marginBottom: 8 }}>
                    <View style={[ui.row, { minHeight: 34, justifyContent: 'space-between' }]}>
                      <Text accessibilityRole="header" style={[ui.small, { color: palette.muted, fontWeight: '700' }]}>{group.label}</Text>
                      {options.length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel={allSelected ? `Deselect ${group.label}` : `Select all ${group.label}`} onPress={() => {
                        setDraftAccountGroups([]);
                        setDraftAccountIds(ids => allSelected ? ids.filter(id => !groupIds.includes(id)) : [...new Set([...ids, ...groupIds])]);
                      }}><Text style={[ui.small, { color: palette.brand, fontWeight: '600' }]}>{allSelected ? 'Deselect' : 'Select all'}</Text></Pressable> : null}
                    </View>
                    {options.map(option => {
                      const checked = draftAccountIds.includes(option.id);
                      return <Pressable key={option.id} accessibilityRole="checkbox" accessibilityLabel={option.label} accessibilityState={{ checked }} onPress={() => {
                        setDraftAccountGroups([]);
                        setDraftAccountIds(ids => ids.includes(option.id) ? ids.filter(id => id !== option.id) : [...ids, option.id]);
                      }} style={{ minHeight: 42, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 10, backgroundColor: checked ? palette.tint : 'transparent' }}>
                        <View style={{ width: 20, height: 20, borderRadius: 4, borderWidth: 2, borderColor: checked ? ctaBg : palette.muted, alignItems: 'center', justifyContent: 'center', backgroundColor: checked ? ctaBg : 'transparent' }}>{checked ? <AppIcon name="check" size={14} color={ctaFg} /> : null}</View>
                        <Text style={[ui.text, { flex: 1 }]}>{option.label}</Text>
                      </Pressable>;
                    })}
                  </View>
                );
              })}
              {specificAccountSearch.trim() && !accountTypeGroups.some(group => group.options.some(option => option.label.toLowerCase().includes(specificAccountSearch.trim().toLowerCase()) || group.label.toLowerCase().includes(specificAccountSearch.trim().toLowerCase()))) ? (
                <Text style={[ui.small, { color: palette.muted, textAlign: 'center', marginTop: 12 }]}>No matching accounts or bills.</Text>
              ) : null}
            </>
          ) : (
            <>
              <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }]}>
                <Text accessibilityRole="header" style={ui.title}>Filters</Text>
                <View style={[ui.row, { gap: 6 }]}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Reset filters" accessibilityState={{ disabled: draftTypes.length === 0 && draftAccountGroups.length === 0 && draftAccountIds.length === 0 }} disabled={draftTypes.length === 0 && draftAccountGroups.length === 0 && draftAccountIds.length === 0} onPress={() => { setDraftTypes([]); setDraftAccountGroups([]); setDraftAccountIds([]); }} style={{ minHeight: 42, paddingHorizontal: 8, justifyContent: 'center', opacity: draftTypes.length === 0 && draftAccountGroups.length === 0 && draftAccountIds.length === 0 ? 0.45 : 1 }}><Text style={[ui.small, { color: draftTypes.length === 0 && draftAccountGroups.length === 0 && draftAccountIds.length === 0 ? palette.muted : palette.brand, fontWeight: '700' }]}>Reset</Text></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="Close filters" onPress={() => setShowFilters(false)} style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }}><AppIcon name="close" size={20} color={palette.muted} /></Pressable>
                </View>
              </View>
              <Text accessibilityRole="header" style={[ui.heading, { marginTop: 4 }]}>Transaction type</Text>
              <View style={[ui.row, { flexWrap: 'wrap', gap: 8, marginTop: 8 }]}>
                {filterChip('All', draftTypes.length === 0, () => setDraftTypes([]), 'type:all')}
                {typeFilterOptions.map(option => filterChip(option.label, draftTypes.includes(option.key), () => setDraftTypes(types => types.includes(option.key) ? types.filter(type => type !== option.key) : [...types, option.key]), `type:${option.key}`))}
              </View>
              <Text accessibilityRole="header" style={[ui.heading, { marginTop: 18 }]}>Accounts & bills</Text>
              <View style={[ui.row, { flexWrap: 'wrap', gap: 8, marginTop: 8 }]}>
                {filterChip('All', draftAccountGroups.length === 0 && draftAccountIds.length === 0, () => { setDraftAccountGroups([]); setDraftAccountIds([]); }, 'accounts:all')}
                {accountQuickGroups.map(group => filterChip(group.label, draftAccountGroups.includes(group.key), () => {
                  setDraftAccountIds([]);
                  setDraftAccountGroups(groups => groups.includes(group.key) ? groups.filter(key => key !== group.key) : [...groups, group.key]);
                }, `accounts:${group.key}`))}
              </View>
              {(() => {
                const selectedNames = accountTypeGroups.flatMap(group => group.options).filter(option => draftAccountIds.includes(option.id)).map(option => option.label);
                const selectedSummary = selectedNames.length ? selectedNames.length > 2 ? `${selectedNames.length} selected` : selectedNames.join(', ') : draftAccountGroups.length ? `All in ${accountQuickGroups.filter(group => draftAccountGroups.includes(group.key)).map(group => group.label).join(', ')}` : 'All accounts & bills';
                return <Pressable accessibilityRole="button" accessibilityLabel="Choose specific accounts" onPress={() => { setSpecificAccountSearch(''); setShowSpecificAccountPicker(true); }} style={{ minHeight: 58, marginTop: 10, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: draftAccountIds.length ? palette.brand : palette.cardBorder, backgroundColor: draftAccountIds.length ? palette.tint : palette.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[ui.text, { fontWeight: '700', color: draftAccountIds.length ? palette.brand : palette.text }]}>Choose specific accounts</Text>
                    <Text numberOfLines={1} style={[ui.small, { marginTop: 2, color: draftAccountIds.length ? palette.brand : palette.muted }]}>{selectedSummary}</Text>
                  </View>
                  <AppIcon name="chevronRight" size={18} color={draftAccountIds.length ? palette.brand : palette.muted} />
                </Pressable>;
              })()}
            </>
          )}
        </SheetModal>
      ) : null}

      {showSortSheet ? (
        <SheetModal visible onClose={() => setShowSortSheet(false)} contentSized closeLabel="Close sort options">
          <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }]}>
            <Text accessibilityRole="header" style={ui.title}>Sort by</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close sort options" onPress={() => setShowSortSheet(false)} style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }}><AppIcon name="close" size={20} color={palette.muted} /></Pressable>
          </View>
          {([
            ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['highest_amount', 'Highest amount'], ['lowest_amount', 'Lowest amount'],
          ] as const).map(([value, label]) => {
            const selected = sort === value;
            return <Pressable key={value} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={() => { setSort(value); setShowSortSheet(false); }} style={[ui.row, { minHeight: 48, paddingHorizontal: 10, borderRadius: 10, backgroundColor: selected ? palette.tint : 'transparent', justifyContent: 'space-between' }]}>
              <Text style={[ui.text, { color: selected ? palette.brand : palette.text, fontWeight: selected ? '700' : '500' }]}>{label}</Text>{selected ? <AppIcon name="check" size={18} color={palette.brand} /> : null}
            </Pressable>;
          })}
        </SheetModal>
      ) : null}

      {showHistoryDatePicker ? (() => {
        let earliestYearNum = Number(currentYear) || new Date().getFullYear();
        for (let i = 0; i < scopedTransactions.length; i += 1) {
          const tx = scopedTransactions[i];
          if (tx.deletedAt !== null) continue;
          const txYear = Number(tx.date.slice(0, 4));
          if (Number.isInteger(txYear) && txYear >= 1970 && txYear < earliestYearNum) {
            earliestYearNum = txYear;
          }
        }
        const currentYearNum = Number(currentYear) || new Date().getFullYear();
        return <PeriodDateSheet
          value={dateFilter.scope === 'lifetime' ? 'lifetime' : dateFilter.value || currentMonthStr}
          currentYear={currentYearNum} earliestYear={earliestYearNum}
          onSelect={value => setDateFilter(value === 'lifetime' ? { scope: 'lifetime', value: '' } : { scope: value.length === 4 ? 'year' : 'month', value })}
          onClose={() => setShowHistoryDatePicker(false)} />;
      })() : null}

      {canEdit && splitPlanState && splitPlanRow ? (
        <SheetModal visible onClose={() => setSplitPlanState(null)} contentSized>
          <SheetFormHeader
            title={`Plan ${normalizeDisplayName(splitPlanRow.kind === 'debt' ? (splitPlanRow.debt?.name ?? splitPlanRow.name.replace(/\s+minimum$/i, '')) : ((splitPlanRow.bill?.id ? linkedDebtNameByBillId.get(splitPlanRow.bill.id) : undefined) ?? splitPlanRow.bill?.name ?? splitPlanRow.name))} split`}
            onClose={() => setSplitPlanState(null)}
            closeLabel="Close split plan"
          />
          <View accessibilityRole="radiogroup" style={[ui.row, { gap: 8, marginTop: 8 }]}>{([2, 3, 4] as const).map(count => <Pressable key={count} accessibilityRole="radio" accessibilityLabel={`${count} installments`} accessibilityState={{ checked: splitCount === count }} onPress={() => setSplitCount(count)} style={[ui.button, { flex: 1, backgroundColor: splitCount === count ? ctaBg : palette.surface, borderColor: splitCount === count ? ctaBg : palette.border }]}><Text style={[ui.buttonText, { color: splitCount === count ? ctaFg : palette.text }]}>{count}x</Text></Pressable>)}</View>
          {!!billError ? <Text accessibilityRole="alert" style={[ui.small, { color: '#F08B78', marginTop: 8 }]}>{billError}</Text> : null}
          {(() => {
            const isDebt = splitPlanRow.kind === 'debt';
            const entityId = isDebt ? splitPlanRow.debt?.id : splitPlanRow.bill?.id;
            const cycleMonth = splitPlanRow.dueCycleMonth;
            const prevMonth = getPreviousMonthString(cycleMonth);
            const days = [splitDay1, splitDay2, ...extraDays].slice(0, splitCount);
            const offsets = [splitMonthOffset1, splitMonthOffset2, ...extraOffsets].slice(0, splitCount);
            const previews = days.map((day, i) => { const n = Number(day); return day && Number.isInteger(n) && n >= 1 && n <= 31 ? clampDate(offsets[i] === -1 ? prevMonth : cycleMonth, n) : null; });
            const baseAmount = Math.floor(splitPlanRow.requiredAmount.minorUnits / splitCount);
            const scale = getCurrency(currencyCode).scale;
            const hasExisting = Boolean(entityId && (isDebt ? debtPaymentSplitPlansByDebtId[entityId] : billPaymentSplitPlansByBillId[entityId]));
            const datesInOrder = previews.every((date, i) => date !== null && (i === 0 || date > previews[i - 1]!));
            const datesBeforeDue = previews.every(date => date !== null && date <= splitPlanRow.dueDate);

            return (
              <>
                <View style={{ marginTop: 12, gap: 12 }}>
                  {days.map((day, i) => <View key={i} style={{ gap: 6 }}>
                    <Text style={[ui.small, { fontWeight: '600' }]}>Installment {i + 1}</Text>
                    <View style={[ui.row, { gap: 8 }]}>
                      {([-1, 0] as const).map(offset => <Pressable key={offset} accessibilityRole="button" accessibilityLabel={`Installment ${i + 1} ${offset === -1 ? 'previous month' : 'due month'}`} onPress={() => { if (i === 0) setSplitMonthOffset1(offset); else if (i === 1) setSplitMonthOffset2(offset); else setExtraOffsets(values => values.map((value, j) => j === i - 2 ? offset : value)); }} style={[ui.button, { flex: 1, backgroundColor: offsets[i] === offset ? ctaBg : palette.surface, borderColor: offsets[i] === offset ? ctaBg : palette.border }]}><Text style={[ui.buttonText, { color: offsets[i] === offset ? ctaFg : palette.text }]}>{['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number((offset === -1 ? prevMonth : cycleMonth).slice(5, 7)) - 1]}</Text></Pressable>)}
                      <TextInput accessibilityLabel={`Installment ${i + 1} calendar day`} placeholder="Day" keyboardType="number-pad" value={day} onChangeText={value => { if (i === 0) setSplitDay1(value); else if (i === 1) setSplitDay2(value); else setExtraDays(values => values.map ( (old, j) => j === i - 2 ? value : old)); }} maxLength={2} style={[ui.input, { width: 80, textAlign: 'center', color: palette.text, borderColor: palette.border }]} />
                    </View>
                  </View>)}
                </View>
                <View style={{ marginTop: 14, padding: 12, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border, gap: 6 }}>
                  <Text style={[ui.small, { fontWeight: '700' }]}>Actual installment schedule:</Text>
                  {previews.map((date, i) => <View key={i} style={[ui.row, { justifyContent: 'space-between' }]}><Text style={ui.small}>Installment {i + 1} ({formatCurrency((i === splitCount - 1 ? splitPlanRow.requiredAmount.minorUnits - baseAmount * (splitCount - 1) : baseAmount) / 10 ** scale, currencySymbol)}):</Text><Text style={ui.small}>{date ? formatShortMonthDay(date) : 'Invalid day'}</Text></View>)}
                  <View style={[ui.row, { justifyContent: 'space-between' }]}><Text style={ui.small}>Due date ({formatCurrency(splitPlanRow.requiredAmount.minorUnits / 10 ** scale, currencySymbol)}):</Text><Text style={ui.small}>{formatShortMonthDay(splitPlanRow.dueDate)}</Text></View>
                  {!datesInOrder || !datesBeforeDue ? <Text accessibilityRole="alert" style={[ui.small, { color: '#F08B78' }]}>Dates must be strictly increasing and on or before the due date.</Text> : null}
                </View>

                <Pressable
                  accessibilityRole="button"
                  disabled={savingSplitPlan || !datesInOrder || !datesBeforeDue}
                  onPress={async () => {
                    if (!splitPlanRow || !entityId) return;
                    const onSave = isDebt ? onSaveDebtPaymentSplitPlans : onSaveBillPaymentSplitPlans;
                    if (!onSave) return;
                    try {
                      const day1 = Number(splitDay1), day2 = Number(splitDay2);
                      const candidateRows = splitPlanState.candidateRows;
                      const term = firstEligibleSplitTerm({
                        debtId: isDebt ? entityId : undefined,
                        billId: !isDebt ? entityId : undefined,
                        day1,
                        day2,
                        monthOffset1: splitMonthOffset1,
                        monthOffset2: splitMonthOffset2,
                        current: splitPlanRow,
                        candidates: candidateRows,
                        today: todayStr,
                      });
                      const extendedTerm = splitCount === 2 ? term : { ...term, count: splitCount, day3: Number(extraDays[0]), monthOffset3: extraOffsets[0], ...(splitCount === 4 ? { day4: Number(extraDays[1]), monthOffset4: extraOffsets[1] } : {}) };
                      setSavingSplitPlan(true);
                      if (isDebt) {
                        const plans = { ...(debtPaymentSplitPlansByDebtId ?? {}) };
                        const existing = plans[entityId];
                        const terms = [...(existing?.terms ?? [])].filter(item => item.effectiveMonth !== term.effectiveMonth);
                        terms.push(extendedTerm);
                        terms.sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
                        await onSaveDebtPaymentSplitPlans?.({ ...plans, [entityId]: { terms } });
                      } else {
                        const plans = { ...(billPaymentSplitPlansByBillId ?? {}) };
                        const existing = plans[entityId];
                        const terms = [...(existing?.terms ?? [])].filter(item => item.effectiveMonth !== term.effectiveMonth);
                        terms.push(extendedTerm);
                        terms.sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
                        await onSaveBillPaymentSplitPlans?.({ ...plans, [entityId]: { terms } });
                      }
                      setSplitPlanState(null);
                    } catch (error) {
                      setBillError(error instanceof Error ? error.message : 'Unable to save split plan.');
                    } finally {
                      setSavingSplitPlan(false);
                    }
                  }}
                  style={[ui.button, { backgroundColor: ctaBg, borderColor: ctaBg, marginTop: 16, justifyContent: 'center' }]}
                >
                  <Text style={[ui.buttonText, { color: ctaFg, textAlign: 'center' }]}>{savingSplitPlan ? 'Saving…' : 'Save plan'}</Text>
                </Pressable>

                {hasExisting ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={savingSplitPlan}
                    onPress={() => {
                      if (splitPlanRow && entityId) {
                        setConfirmRemoveSplitRow(splitPlanRow);
                      }
                    }}
                    style={{ alignItems: 'center', padding: 12 }}
                  >
                    <Text style={[ui.buttonText, { color: '#F08B78', textAlign: 'center' }]}>Return to one monthly payment</Text>
                  </Pressable>
                ) : null}
              </>
            );
          })()}
        </SheetModal>
      ) : null}

      {/* Edit Transaction Modal */}
      {editingTx !== null ? (
        <TransactionDetailsSheet
          key={editingTx.id}
          editorOptions={editorOptions}
          tx={editingTx}
          debts={debts}
          cashAccounts={cashAccounts}
          debtById={debtById}
          cashAccountById={cashAccountById}
          transactions={transactions}
          cashAccountCount={cashAccounts.length}
          recurringBills={recurringBills}
          obligationSchedules={obligationSchedules}
          loanBillPairs={loanBillPairs}
          historicalBillIdsByDebtId={historicalBillIdsByDebtId}
          mortgageEscrowByDebtId={mortgageEscrowByDebtId}
          currencyCode={currencyCode}
          currencySymbol={currencySymbol}
          householdTimeZone={householdTimeZone}
          canEdit={canEdit}
          onClose={closeTransactionDetails}
          onUpdateTransaction={onUpdateTransaction}
          onDeleteTransaction={onDeleteTransaction}
        />
      ) : null}

      {confirmRemoveSplitRow !== null ? (
        <ConfirmModal
          visible
          title="Return to one monthly payment?"
          message={`Remove the saved split plan for ${normalizeDisplayName(confirmRemoveSplitRow.name.replace(/\s+minimum$/i, ''))}? Its planned installments will be replaced by one monthly payment; the underlying obligation is unchanged.`}
          confirmLabel="Remove split plan"
          busy={savingSplitPlan}
          onCancel={() => setConfirmRemoveSplitRow(null)}
          onConfirm={() => {
            const targetRow = confirmRemoveSplitRow;
            if (!targetRow) return;
            const isDebt = targetRow.kind === 'debt';
            const entityId = isDebt ? targetRow.debt?.id : targetRow.bill?.id;
            if (!entityId) return;
            void (async () => {
              setSavingSplitPlan(true);
              try {
                if (isDebt) {
                  const plans = { ...(debtPaymentSplitPlansByDebtId ?? {}) };
                  delete plans[entityId];
                  await onSaveDebtPaymentSplitPlans?.(plans);
                } else {
                  const plans = { ...(billPaymentSplitPlansByBillId ?? {}) };
                  delete plans[entityId];
                  await onSaveBillPaymentSplitPlans?.(plans);
                }
                setConfirmRemoveSplitRow(null);
                setSplitPlanState(null);
              } catch (error) {
                setBillError(error instanceof Error ? error.message : 'Unable to remove split plan.');
                setConfirmRemoveSplitRow(null);
              } finally {
                setSavingSplitPlan(false);
              }
            })();
          }}
        />
      ) : null}
      {canEdit && showStatementImport ? <StatementCatchUpModal key={`${userId}:${householdContext?.householdId}:${householdContext?.membershipVersion}`} visible={showStatementImport} onClose={() => setShowStatementImport(false)} userId={userId} householdContext={householdContext} debts={debts} cashAccounts={cashAccounts} transactions={transactions} currencyCode={currencyCode} onAddTransaction={onAddTransaction} /> : null}
      {payTarget ? <ObligationPaySheet
        target={payTarget}
        onClose={() => setPayTarget(null)}
        transactions={scopedTransactions}
        debts={debts}
        mortgageEscrowByDebtId={mortgageEscrowByDebtId}
        loanBillPairs={loanBillPairs}
        historicalBillIdsByDebtId={historicalBillIdsByDebtId}
        householdTimeZone={householdTimeZone}
        currencyCode={currencyCode}
        currencySymbol={currencySymbol}
        onRecordBillPayment={onRecordBillPayment}
        onAddTransaction={onAddTransaction}
        onUpdateTransaction={onUpdateTransaction}
        readOnly={!canEdit}
      /> : null}
    </FinancialScreen>
  );
});

const AddTransactionModal = memo(function AddTransactionModal({
  debts,
  initialAccountId,
  cashAccounts = EMPTY_CASH_ACCOUNTS,
  recurringBills = [],
  transactions,
  loanBillPairs,
  mortgageEscrowByDebtId,
  obligationSchedules,
  historicalBillIdsByDebtId,
  payeeMemory,
  onRememberPayee,
  todayStr,
  currentMonthStr,
  currencyCode,
  currencySymbol,
  householdTimeZone,
  categoryDropdownOptions,
  debtAccountDropdownOptions,
  spendAccountDropdownOptions,
  onSave,
  onSaveBatch,
  onClose,
}: {
  debts: DebtItem[];
  initialAccountId?: string;
  cashAccounts?: CashAccount[];
  recurringBills?: readonly RecurringBill[];
  transactions: readonly LedgerTransaction[];
  loanBillPairs: Readonly<Record<string, string>>;
  mortgageEscrowByDebtId: Record<string, number>;
  obligationSchedules?: ObligationSchedules;
  historicalBillIdsByDebtId: Readonly<Record<string, readonly string[]>>;
  payeeMemory: Readonly<Record<string, PayeeMemoryEntry>>;
  onRememberPayee?: (entry: { payee: string; category: TransactionCategory; accountId?: string | null }) => void;
  todayStr: DateOnly;
  currentMonthStr: string;
  currencyCode: string;
  currencySymbol: string;
  householdTimeZone?: string;
  categoryDropdownOptions: readonly DropdownOption<number>[];
  debtAccountDropdownOptions: readonly DropdownOption<string>[];
  spendAccountDropdownOptions: readonly DropdownOption<string>[];
  onSave: (tx: LedgerTransaction) => Promise<void>;
  onSaveBatch: (rows: LedgerTransaction[], update: (rows: LedgerTransaction[]) => void) => Promise<void>;
  onClose: () => void;
}) {
  const { isLight, palette, ctaBg, ctaFg, trackingMode } = useNativeAppearance();
  const insets = useSafeAreaInsets();
  const [newPayee, setNewPayee] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const defaultCategoryIdx = trackingMode === 'assets'
    ? CATEGORY_CHOICES.findIndex(choice => choice.category === 'debit_spending' && !choice.purchaseTag)
    : 0;
  const [newCategoryIdx, setNewCategoryIdx] = useState(defaultCategoryIdx);
  const [categoryManuallyPicked, setCategoryManuallyPicked] = useState(false);
  // Reset the draft category when an external Focus change invalidates its default.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setNewCategoryIdx(defaultCategoryIdx); }, [defaultCategoryIdx]);
  const [rememberedMatchLabel, setRememberedMatchLabel] = useState('');
  const [newAccountId, setNewAccountId] = useState(initialAccountId ?? debts[0]?.id ?? '');
  const [newCashAccountId, setNewCashAccountId] = useState('');
  const [newToCashAccountId, setNewToCashAccountId] = useState('');
  const [newSpendAccount, setNewSpendAccount] = useState('');
  const [newDate, setNewDate] = useState(() => currentHouseholdDate(householdTimeZone));
  const [newAppliesToDate, setNewAppliesToDate] = useState('');
  const [newPrincipal, setNewPrincipal] = useState('');
  const [newInterest, setNewInterest] = useState('');
  const [newEscrow, setNewEscrow] = useState('');
  const [newFee, setNewFee] = useState('');
  const [savingTx, setSavingTx] = useState(false);
  const savingTxRef = useRef(false);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitParts, setSplitParts] = useState<{ amount: string; category: TransactionCategory; note: string }[]>([
    { amount: '', category: 'purchase', note: '' },
    { amount: '', category: 'purchase', note: '' },
  ]);
  const [splitRemaining, setSplitRemaining] = useState<LedgerTransaction[] | null>(null);
  const [addPicker, setAddPicker] = useState<'category' | 'debt' | 'account' | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [datePickerMonth, setDatePickerMonth] = useState(() => currentHouseholdMonth(householdTimeZone));
  const [formError, setFormError] = useState('');

  const debtById = useMemo(() => new Map(debts.map(debt => [debt.id, debt])), [debts]);
  const cashAccountById = useMemo(() => new Map(cashAccounts.map(acc => [acc.id, acc])), [cashAccounts]);
  const selectedDebtId = newAccountId || debts[0]?.id || '';
  const selectedDebt = useMemo(() => debts.find(debt => debt.id === selectedDebtId), [debts, selectedDebtId]);
  const catOption = CATEGORY_CHOICES[newCategoryIdx] ?? CATEGORY_CHOICES[defaultCategoryIdx];
  const isPurchaseTagCategory = Boolean(catOption.purchaseTag);
  const includeCreditCards = trackingMode !== 'assets';
  const rawSpendAccount = newSpendAccount || resolveDefaultSpendAccountSelection(selectedDebt, cashAccounts, includeCreditCards);
  const effectiveSpendAccount = !includeCreditCards && rawSpendAccount.startsWith('debt:')
    ? resolveDefaultSpendAccountSelection(selectedDebt, cashAccounts, false)
    : rawSpendAccount;
  const resolvedSpendAccount = useMemo(
    () => (isPurchaseTagCategory ? parseSpendingAccountSelection(effectiveSpendAccount, debtById, cashAccountById) : null),
    [isPurchaseTagCategory, effectiveSpendAccount, debtById, cashAccountById],
  );
  const selectedSpendOption = useMemo(
    () => (isPurchaseTagCategory
      ? spendAccountDropdownOptions.find(option => option.value === effectiveSpendAccount)
        ?? spendAccountDropdownOptions[spendAccountDropdownOptions.length - 1]
      : undefined),
    [isPurchaseTagCategory, spendAccountDropdownOptions, effectiveSpendAccount],
  );
  const resolvedCategory: TransactionCategory = isPurchaseTagCategory
    ? (resolvedSpendAccount?.isCreditCard ? 'purchase' : 'debit_spending')
    : catOption.category;
  const previewDebt = isPurchaseTagCategory
    ? resolvedSpendAccount?.debt
    : (catOption.isDebt ? selectedDebt : undefined);
  const dueCycleOptions = useMemo<readonly DropdownOption<string>[]>(() => {
    const selectedDebtSchedule = selectedDebt
      ? resolveEffectiveDebtSchedule(obligationSchedules, selectedDebt.id, historicalBillIdsByDebtId?.[selectedDebt.id])
      : undefined;
    return [
      { value: '', label: 'No due cycle', subtitle: 'Leave this payment unassigned to a due date' },
      ...(selectedDebt
        ? [0, 1, 2].flatMap(monthOffset => {
            let month = currentMonthStr;
            for (let offset = 0; offset < monthOffset; offset++) month = getNextMonthString(month);
            const cycle = selectedDebtSchedule ? getObligationCycle(selectedDebtSchedule, month) : undefined;
            if (cycle === null || (!selectedDebtSchedule && !selectedDebt.dueDay)) return [];
            const date = cycle?.dueDate ?? resolveRecurringBillDate(month, selectedDebt.dueDay!);
            const label = formatHistoryDate(date);
            return { value: date, label: `Due ${label}`, subtitle: selectedDebt.dueDay ? `Apply this payment to ${label}` : `Link this payment to the ${label} cycle` };
          })
        : []),
    ];
  }, [selectedDebt, obligationSchedules, historicalBillIdsByDebtId, currentMonthStr]);

  const handleSaveTransaction = async () => {
    if (savingTx || savingTxRef.current) return;
    setFormError('');
    if (splitRemaining) {
      savingTxRef.current = true; setSavingTx(true);
      try { await onSaveBatch(splitRemaining, setSplitRemaining); }
      catch (error) { setFormError((error as Error).message || 'Unable to save transactions'); }
      finally { savingTxRef.current = false; setSavingTx(false); }
      return;
    }
    const parsedNewAmount = parseMoneyInput(newAmount, currencyCode, false);
    if (!newAmount || parsedNewAmount === null || !Number.isFinite(parsedNewAmount) || parsedNewAmount <= 0) {
      setFormError('Please enter a valid amount');
      return;
    }

    let accountId: string | null = null;
    let cashAccountId: string | null = null;
    let toCashAccountId: string | null = null;

    if (isPurchaseTagCategory) {
      accountId = resolvedSpendAccount?.isCreditCard ? resolvedSpendAccount.accountId : null;
      cashAccountId = resolvedSpendAccount?.isCreditCard ? null : (resolvedSpendAccount?.cashAccountId ?? null);
    } else if (catOption.category === 'transfer') {
      if (cashAccounts.length < 2) {
        setFormError('Add at least 2 cash or savings accounts to record a transfer.');
        return;
      }
      const fromId = newCashAccountId || cashAccounts[0].id;
      const toId = newToCashAccountId || cashAccounts.find(a => a.id !== fromId)?.id || '';
      if (!fromId || !toId || fromId === toId) {
        setFormError('Choose two different cash accounts for this transfer.');
        return;
      }
      cashAccountId = fromId;
      toCashAccountId = toId;
    } else if (catOption.isDebt) {
      if (!selectedDebt) {
        setFormError(debts.length === 0 ? 'Please add a debt account on the Debt tab first' : 'Select a debt account for this transaction');
        return;
      }
      accountId = selectedDebt.id;
      if (catOption.category === 'payment' && newCashAccountId) {
        cashAccountId = newCashAccountId;
      }
    } else if (catOption.category === 'debit_spending' && newCashAccountId) {
      cashAccountId = newCashAccountId;
    }

    savingTxRef.current = true;
    setSavingTx(true);
    try {
      const actualDate = parseDateOnly(newDate.trim());
      const appliesToDate = newAppliesToDate.trim() ? parseDateOnly(newAppliesToDate.trim()) : null;
      const moneyAmount = parseMoney(newAmount, currencyCode);

      const principalAmount = newPrincipal.trim() ? parseMoney(newPrincipal.trim(), currencyCode) : null;
      const interestAmount = newInterest.trim() ? parseMoney(newInterest.trim(), currencyCode) : null;
      const escrowAmount = newEscrow.trim() ? parseMoney(newEscrow.trim(), currencyCode) : null;
      const feeAmount = newFee.trim() ? parseMoney(newFee.trim(), currencyCode) : null;

      const fromAccName = cashAccountId ? cashAccounts.find(a => a.id === cashAccountId)?.name : undefined;
      const toAccName = toCashAccountId ? cashAccounts.find(a => a.id === toCashAccountId)?.name : undefined;
      const defaultPayee =
        catOption.category === 'transfer' && fromAccName && toAccName
          ? `Transfer: ${fromAccName} → ${toAccName}`
          : catOption.category === 'payment'
            ? 'Payment'
            : catOption.label;

      const resolvedPurchaseTag: PurchaseTag | null = catOption.purchaseTag
        && isFormPurchaseTagEligible(resolvedCategory, previewDebt)
        ? catOption.purchaseTag
        : null;

      const tx: LedgerTransaction = {
        id: `tx:${Crypto.randomUUID()}`,
        accountId,
        cashAccountId,
        toCashAccountId,
        date: actualDate,
        appliesToDate,
        amount: moneyAmount,
        category: resolvedCategory,
        payee: newPayee.trim() || defaultPayee,
        memo: newNote.trim() || undefined,
        purchaseTag: resolvedPurchaseTag,
        source: 'manual',
        reconciled: false,
        createdAt: new Date().toISOString(),
        deletedAt: null,
        principalAmount,
        interestAmount,
        escrowAmount,
        feeAmount,
      };

      if (splitEnabled && (resolvedCategory === 'purchase' || resolvedCategory === 'debit_spending')) {
        const rows = splitRemaining ?? buildSplitTransactionPayloads(
          moneyAmount,
          splitParts.map(part => {
            const partCategory: TransactionCategory = catOption.purchaseTag
              ? resolvedCategory
              : catOption.isDebt
                ? part.category
                : 'debit_spending';
            const partPurchaseTag: PurchaseTag | null = catOption.purchaseTag
              && isFormPurchaseTagEligible(partCategory, previewDebt)
              ? catOption.purchaseTag
              : null;
            return {
              ...tx,
              id: `tx:${Crypto.randomUUID()}`,
              category: partCategory,
              amount: parseMoney(part.amount, currencyCode),
              memo: part.note.trim() || tx.memo,
              purchaseTag: partPurchaseTag,
            };
          }),
        );
        setSplitRemaining(rows);
        await onSaveBatch(rows, setSplitRemaining);
      } else await onSave(tx);
      if (newPayee.trim()) {
        onRememberPayee?.({ payee: newPayee.trim(), category: resolvedCategory, accountId });
      }
    } catch (e) {
      const msg = (e as Error).message || 'Unable to save transaction';
      setFormError(msg);
      if (msg.includes('conflict') || msg.includes('Conflict')) {
        Alert.alert('Save Conflict', msg);
      }
    } finally {
      savingTxRef.current = false;
      setSavingTx(false);
    }
  };

  return (
    <SheetModal
      visible
      onClose={onClose}
      contentSized
      closeLabel="Dismiss form"
      footer={(
        <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 18, borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface }}>
          <Pressable
            accessibilityRole="button"
            disabled={savingTx}
            onPress={() => { void handleSaveTransaction(); }}
            style={[ui.button, { minHeight: 46, backgroundColor: ctaBg, borderColor: ctaBg, justifyContent: 'center', opacity: savingTx ? 0.65 : 1 }]}
          >
            <Text style={[ui.buttonText, { color: ctaFg, fontSize: 15, fontWeight: '700', textAlign: 'center' }]}>
              {savingTx ? 'Saving\u2026' : 'Save Transaction'}
            </Text>
          </Pressable>
        </View>
      )}
    >
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
          <View style={{ width: 44, height: 44 }} accessible={false} />
          <Text accessibilityRole="header" style={{ color: palette.text, fontSize: 17, fontWeight: '700', textAlign: 'center', flex: 1 }}>Add Transaction</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss form"
            hitSlop={10}
            onPress={onClose}
            style={{ width: 44, height: 44, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name="close" size={20} color={palette.muted} />
          </Pressable>
        </View>

        {!!formError && (
          <Text accessibilityRole="alert" style={[ui.small, { color: appearanceColor('#F08B78', isLight) }]}>{formError}</Text>
        )}


        <View style={{ borderRadius: 16, borderWidth: 1, borderColor: palette.border, backgroundColor: isLight ? palette.surface : palette.raised, paddingHorizontal: 15, overflow: 'hidden' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Transaction category: ${CATEGORY_CHOICES[newCategoryIdx].label}`}
            accessibilityHint="Required"
            onPress={() => setAddPicker('category')}
            style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 8 }}
          >
            <Text style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>Transaction category *</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
              <Text numberOfLines={1} style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>{CATEGORY_CHOICES[newCategoryIdx].label}</Text>
              <AppIcon name="chevronDown" size={14} color={palette.muted} />
            </View>
          </Pressable>

          {CATEGORY_CHOICES[newCategoryIdx].category === 'transfer' && cashAccounts.length >= 2 ? (
            <>
              <View style={{ height: 1, backgroundColor: palette.border }} />
              <View style={{ paddingVertical: 8, gap: 6 }}>
                <SelectDropdown
                  label="From account *"
                  sheetTitle="Transfer from cash account"
                  value={newCashAccountId || cashAccounts[0].id}
                  options={cashAccounts.map(acc => ({
                    value: acc.id,
                    label: acc.name,
                    subtitle: `Balance ${formatCurrency(acc.balance, currencySymbol)}`,
                    icon: 'cash',
                  }))}
                  onSelect={value => {
                    setNewCashAccountId(value);
                    if ((newToCashAccountId || cashAccounts[1].id) === value) {
                      setNewToCashAccountId(cashAccounts.find(a => a.id !== value)?.id ?? '');
                    }
                  }}
                />
                <SelectDropdown
                  label="To account *"
                  sheetTitle="Transfer to cash account"
                  value={newToCashAccountId || cashAccounts.find(a => a.id !== (newCashAccountId || cashAccounts[0].id))?.id || ''}
                  options={cashAccounts
                    .filter(acc => acc.id !== (newCashAccountId || cashAccounts[0].id))
                    .map(acc => ({
                      value: acc.id,
                      label: acc.name,
                      subtitle: `Balance ${formatCurrency(acc.balance, currencySymbol)}`,
                      icon: 'cash',
                    }))}
                  onSelect={setNewToCashAccountId}
                />
              </View>
            </>
          ) : isPurchaseTagCategory ? (
            <>
              <View style={{ height: 1, backgroundColor: palette.border }} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Account: ${selectedSpendOption?.label ?? 'Cash / Debit'}`}
                accessibilityHint="Required"
                onPress={() => setAddPicker('account')}
                style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 8 }}
              >
                <Text style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>Account *</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                  <Text numberOfLines={1} style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>{selectedSpendOption?.label ?? 'Cash / Debit'}</Text>
                  <AppIcon name="chevronDown" size={14} color={palette.muted} />
                </View>
              </Pressable>
            </>
          ) : CATEGORY_CHOICES[newCategoryIdx].isDebt && debts.length > 0 ? (
            <>
              <View style={{ height: 1, backgroundColor: palette.border }} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Debt account: ${selectedDebt?.name ?? 'Select account'}`}
                accessibilityHint="Required"
                onPress={() => setAddPicker('debt')}
                style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 8 }}
              >
                <Text style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>Debt account *</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                  <Text numberOfLines={1} style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>{selectedDebt?.name ?? 'Select account'}</Text>
                  <AppIcon name="chevronDown" size={14} color={palette.muted} />
                </View>
              </Pressable>
            </>
          ) : null}

          <View style={{ height: 1, backgroundColor: palette.border }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Transaction date: ${newDate}`}
            accessibilityHint="Required"
            onPress={() => { setDatePickerMonth(newDate.slice(0, 7)); setShowDatePicker(true); }}
            style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 8 }}
          >
            <Text style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>Transaction date *</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <Text style={{ color: palette.brand, fontSize: 15, fontWeight: '600' }}>
                {formatHistoryDate(newDate)}
              </Text>
              <AppIcon name="calendar" size={16} color={palette.brand} />
            </View>
          </Pressable>

          <View style={{ height: 1, backgroundColor: palette.border }} />
          <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 2 }}>
            <Text style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>Amount *</Text>
            <TextInput
              accessibilityLabel="Transaction amount"
              accessibilityHint="Required"
              placeholder={formatEditableMoney(0, currencyCode)}
              placeholderTextColor={palette.muted}
              keyboardType="decimal-pad"
              textAlign="right"
              value={newAmount}
              onChangeText={val => setNewAmount(prev => acceptMoneyEdit(prev, val, currencyCode))}
              style={{ flex: 1, minWidth: 96, minHeight: 44, paddingVertical: 8, paddingHorizontal: 0, textAlign: 'right', color: palette.text, fontSize: 15, fontWeight: '600' }}
            />
          </View>

          <View style={{ height: 1, backgroundColor: palette.border }} />
          <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 2 }}>
            <Text style={{ color: palette.text, fontSize: 15, fontWeight: '500' }}>Payee (Optional)</Text>
            <TextInput
              accessibilityLabel="Payee (Optional)"
              placeholder="Payee (Optional)"
              placeholderTextColor={palette.muted}
              textAlign="right"
              value={newPayee}
              onChangeText={val => {
                setNewPayee(val);
                if (!categoryManuallyPicked) {
                  const matched = lookupPayeeMemory(payeeMemory, val);
                  if (matched) {
                    const matchedIdx = CATEGORY_CHOICES.findIndex(c => !c.purchaseTag && c.category === matched.category);
                    if (matchedIdx >= 0 && (matched.category === 'debit_spending' || (trackingMode !== 'assets' && debts.length > 0))) {
                      const matchedChoice = CATEGORY_CHOICES[matchedIdx];
                      setNewCategoryIdx(matchedIdx);
                      setRememberedMatchLabel(matchedChoice.label);
                      if (matched.accountId && debts.some(d => d.id === matched.accountId)) {
                        setNewAccountId(matched.accountId);
                      }
                    }
                  } else {
                    setRememberedMatchLabel('');
                  }
                }
              }}
              style={{ flex: 1, minWidth: 120, minHeight: 44, paddingVertical: 8, paddingHorizontal: 0, textAlign: 'right', color: palette.text, fontSize: 15, fontWeight: '500' }}
            />
          </View>
        </View>

        {rememberedMatchLabel ? (
          <Text style={[ui.small, { color: palette.brand }]}>{`Auto-selected ${rememberedMatchLabel} from payee memory`}</Text>
        ) : null}
        {(() => {
          const trimmedPayee = newPayee.trim().toLowerCase();
          const parsedCandidate = parseMoneyInput(newAmount.trim());
          if (!trimmedPayee || parsedCandidate === null || parsedCandidate <= 0) return null;
          const matchedBill = recurringBills.find(b => b.active && b.name.trim().toLowerCase() === trimmedPayee);
          if (!matchedBill) return null;
          const hike = checkEntryPriceHike({
            bill: matchedBill,
            candidateAmount: parsedCandidate,
            transactions,
            mode: 'transaction',
            currencyCode,
          });
          if (!hike) return null;
          const pct = hike.percentIncrease !== null ? ` (+${hike.percentIncrease.toFixed(0)}%)` : '';
          return (
            <View accessibilityRole="alert" style={{ paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: isLight ? '#F7DE9C' : 'rgba(245, 197, 99, 0.35)', backgroundColor: isLight ? '#FFF9E6' : 'rgba(245, 197, 99, 0.12)' }}>
              <Text style={[ui.small, { color: isLight ? '#9A5B00' : '#F5C563', fontWeight: '700' }]}>
                {`Price hike alert · ${matchedBill.name} is +${formatCurrency(hike.delta, currencySymbol)}${pct} above prior ${formatCurrency(hike.priorAmount, currencySymbol)}`}
              </Text>
            </View>
          );
        })()}


        {previewDebt && newAmount ? (() => {
          try {
            const amount = parseMoney(newAmount, currencyCode);
            if (moneyToMajor(amount) <= 0) return null;
            const preview: LedgerTransaction = {
              id: 'preview', accountId: previewDebt.id, date: todayStr,
              appliesToDate: null, amount, category: resolvedCategory,
              payee: '', memo: '', source: 'manual', reconciled: false, createdAt: '', deletedAt: null,
              principalAmount: newPrincipal.trim() ? parseMoney(newPrincipal, currencyCode) : null,
              interestAmount: newInterest.trim() ? parseMoney(newInterest, currencyCode) : null,
              escrowAmount: newEscrow.trim() ? parseMoney(newEscrow, currencyCode) : null,
              feeAmount: newFee.trim() ? parseMoney(newFee, currencyCode) : null,
            };
            const delta = calculateTransactionBalanceDelta(preview, previewDebt.category);
            const after = addMoney(moneyFromMajor(previewDebt.balance, currencyCode), delta);
            const isIncrease = delta.minorUnits > 0n;
            return <View style={[ui.row, { justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: isIncrease ? (isLight ? '#FFF0EB' : 'rgba(240, 139, 120, 0.14)') : palette.tint, borderWidth: isIncrease ? 1 : 0, borderColor: isLight ? '#F5C5B8' : 'rgba(240, 139, 120, 0.35)' }]}>
              <View><Text style={ui.small}>Current balance</Text><Text style={ui.heading}>{formatCurrency(previewDebt.balance, currencySymbol)}</Text></View>
              <AppIcon name="chevronRight" size={16} color={isIncrease ? palette.neg : palette.brand} />
              <View style={{ alignItems: 'flex-end' }}><Text style={ui.small}>After saving</Text><Text style={ui.heading}>{formatCurrency(moneyToMajor(after), currencySymbol)}</Text></View>
            </View>;
          } catch { return null; }
        })() : null}

        <View style={{ gap: 10 }}>
              <Text style={ui.small}>Note (Optional)</Text>
              <TextInput accessibilityLabel="Note (Optional)" placeholder="Note (Optional)" placeholderTextColor={palette.muted} value={newNote} onChangeText={setNewNote} style={[ui.input, { backgroundColor: palette.surface, borderColor: palette.inputBorder, color: palette.text }]} />
              {!isPurchaseTagCategory && (CATEGORY_CHOICES[newCategoryIdx].category === 'debit_spending' || CATEGORY_CHOICES[newCategoryIdx].category === 'payment') && cashAccounts.length > 0 ? (
                <SelectDropdown
                  label="Paid from cash account (optional)"
                  sheetTitle="Select funding cash account"
                  value={newCashAccountId}
                  options={[
                    { value: '', label: 'Do not link a cash account', subtitle: 'Record without updating a checking/cash balance' },
                    ...cashAccounts.map(acc => ({
                      value: acc.id,
                      label: acc.name,
                      subtitle: `Balance ${formatCurrency(acc.balance, currencySymbol)}`,
                      icon: 'cash' as const,
                    })),
                  ]}
                  onSelect={setNewCashAccountId}
                />
              ) : null}
              {['purchase', 'debit_spending'].includes(resolvedCategory) ? <View style={{ gap: 8 }}>
                <Pressable disabled={!!splitRemaining} onPress={() => setSplitEnabled(value => !value)}><Text style={{ color: palette.brand }}>{splitEnabled ? 'Remove split' : '+ Split'}</Text></Pressable>
                {splitEnabled ? splitParts.map((part, index) => {
                  return (
                    <View key={index} style={{ gap: 5 }}>
                      {CATEGORY_CHOICES[newCategoryIdx].isDebt ? (
                        <SelectDropdown
                          label={`Split ${index + 1} category`}
                          sheetTitle="Split category"
                          value={part.category}
                          options={(['purchase', 'subscription', 'utilities', 'fee'] as TransactionCategory[]).map(value => ({ label: value, value }))}
                          onSelect={value => setSplitParts(parts => parts.map((item, i) => i === index ? { ...item, category: value } : item))}
                        />
                      ) : null}
                      <TextInput editable={!splitRemaining} accessibilityLabel={`Split ${index + 1} amount`} placeholder="Amount" placeholderTextColor={palette.muted} keyboardType="decimal-pad" value={part.amount} onChangeText={value => setSplitParts(parts => parts.map((item, i) => i === index ? { ...item, amount: value } : item))} style={ui.input} />
                      <TextInput editable={!splitRemaining} accessibilityLabel={`Split ${index + 1} note (Optional)`} placeholder="Note (Optional)" placeholderTextColor={palette.muted} value={part.note} onChangeText={value => setSplitParts(parts => parts.map((item, i) => i === index ? { ...item, note: value } : item))} style={ui.input} />
                    </View>
                  );
                }) : null}
                {splitEnabled && !splitRemaining && splitParts.length < 4 ? <Pressable onPress={() => setSplitParts(parts => [...parts, { amount: '', category: 'purchase', note: '' }])}><Text style={{ color: palette.brand }}>Add split</Text></Pressable> : null}
                {splitEnabled && !splitRemaining && splitParts.length > 2 ? <Pressable onPress={() => setSplitParts(parts => parts.slice(0, -1))}><Text style={{ color: palette.brand }}>Remove last split</Text></Pressable> : null}
              </View> : null}
              {CATEGORY_CHOICES[newCategoryIdx].category === 'payment' ? <>
                <SelectDropdown
                  label="Applies to payment cycle (optional)"
                  sheetTitle="Choose Payment Due Cycle"
                  value={newAppliesToDate}
                  options={dueCycleOptions}
                  onSelect={setNewAppliesToDate}
                  placeholder="Choose a due cycle"
                />

                {selectedDebt && (selectedDebt.category === 'Mortgage' || selectedDebt.category === 'Auto loan') ? (
                  <View style={{ padding: 12, backgroundColor: palette.raised, borderRadius: 12, borderWidth: 1, borderColor: palette.border, gap: 6 }}>
                    <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
                      <Text style={[ui.small, { color: appearanceColor('#76DCB9', isLight), fontWeight: '700', flex: 1 }]}>PAYMENT BREAKDOWN (OPTIONAL)</Text>
                      {canSuggestLoanPaymentSplit(selectedDebt, selectedDebt.category === 'Mortgage' ? mortgageEscrowByDebtId[selectedDebt.id] : undefined) ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Suggest principal and interest split"
                          onPress={() => {
                            const parsedAmt = parseMoneyInput(newAmount, currencyCode, false);
                            const targetAmount = parsedAmt !== null && parsedAmt > 0 ? parsedAmt : selectedDebt.minimumPayment;
                            if (!Number.isFinite(targetAmount) || targetAmount <= 0) return;
                            if (parsedAmt === null || parsedAmt <= 0) {
                              setNewAmount(formatEditableMoney(targetAmount, currencyCode));
                            }
                            let suggestion;
                            if (selectedDebt.category === 'Auto loan') {
                              let paymentDate = todayStr;
                              try {
                                paymentDate = parseDateOnly(newDate.trim());
                              } catch {
                                // Fallback to today if draft date is invalid.
                              }
                              const linkedBillIds = Array.from(new Set([
                                loanBillPairs[selectedDebt.id],
                                ...(historicalBillIdsByDebtId[selectedDebt.id] ?? []),
                              ].filter((value): value is string => Boolean(value))));
                              suggestion = resolveAutoLoanSplitSuggestion({
                                debt: selectedDebt,
                                paymentAmount: targetAmount,
                                paymentDate,
                                transactions,
                                currencyCode,
                                linkedBillIds,
                              }).suggestion;
                            } else {
                              suggestion = suggestLoanPaymentSplit({
                                balance: selectedDebt.balance,
                                aprPercent: selectedDebt.apr,
                                paymentAmount: targetAmount,
                                escrowAmount: selectedDebt.category === 'Mortgage' ? mortgageEscrowByDebtId[selectedDebt.id] : undefined,
                                currencyCode,
                              });
                            }
                            setNewPrincipal(formatEditableMoney(suggestion.principal, currencyCode));
                            setNewInterest(formatEditableMoney(suggestion.interest, currencyCode));
                            if (selectedDebt.category === 'Mortgage') {
                              setNewEscrow(formatEditableMoney(suggestion.escrow, currencyCode));
                            }
                          }}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 999,
                            borderWidth: 1,
                            borderColor: palette.brand,
                            backgroundColor: palette.tint,
                          }}
                        >
                          <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>Suggest P/I split</Text>
                        </Pressable>
                      ) : selectedDebt.category === 'Mortgage' && mortgageEscrowByDebtId[selectedDebt.id] === undefined ? (
                        <Text style={[ui.small, { color: palette.muted }]}>Set monthly escrow to suggest split</Text>
                      ) : null}
                    </View>
                    <Text style={[ui.small, { color: palette.muted, marginBottom: 4 }]}>
                      If unknown, full payment is recorded in cashflow while loan principal remains unchanged.
                    </Text>
                    <Text style={ui.small}>Principal reduction</Text>
                    <TextInput
                      placeholder={formatEditableMoney(0, currencyCode)}
                      placeholderTextColor={palette.muted}
                      keyboardType="decimal-pad"
                      value={newPrincipal}
                      onChangeText={val => setNewPrincipal(prev => acceptMoneyEdit(prev, val, currencyCode))}
                      style={[ui.input, { backgroundColor: palette.surface, borderColor: palette.inputBorder, color: palette.text }]}
                    />
                    <Text style={[ui.small, { marginTop: 4 }]}>Interest paid</Text>
                    <TextInput
                      placeholder={formatEditableMoney(0, currencyCode)}
                      placeholderTextColor={palette.muted}
                      keyboardType="decimal-pad"
                      value={newInterest}
                      onChangeText={val => setNewInterest(prev => acceptMoneyEdit(prev, val, currencyCode))}
                      style={[ui.input, { backgroundColor: palette.surface, borderColor: palette.inputBorder, color: palette.text }]}
                    />
                    {selectedDebt.category === 'Mortgage' ? (
                      <>
                        <Text style={[ui.small, { marginTop: 4 }]}>Escrow (taxes & insurance)</Text>
                        <TextInput
                          placeholder={formatEditableMoney(0, currencyCode)}
                          placeholderTextColor={palette.muted}
                          keyboardType="decimal-pad"
                          value={newEscrow}
                          onChangeText={val => setNewEscrow(prev => acceptMoneyEdit(prev, val, currencyCode))}
                          style={[ui.input, { backgroundColor: palette.surface, borderColor: palette.inputBorder, color: palette.text }]}
                        />
                      </>
                    ) : null}
                    <Text style={[ui.small, { marginTop: 4 }]}>Fees</Text>
                    <TextInput
                      placeholder={formatEditableMoney(0, currencyCode)}
                      placeholderTextColor={palette.muted}
                      keyboardType="decimal-pad"
                      value={newFee}
                      onChangeText={val => setNewFee(prev => acceptMoneyEdit(prev, val, currencyCode))}
                      style={[ui.input, { backgroundColor: palette.surface, borderColor: palette.inputBorder, color: palette.text }]}
                    />
                  </View>
                ) : null}
              </> : null}
            </View>

        {addPicker !== null ? (
          <AdaptiveModal visible transparent animationType="fade" onRequestClose={() => setAddPicker(null)}>
            <TouchableWithoutFeedback onPress={() => setAddPicker(null)}>
              <View style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.72)', justifyContent: 'flex-end' }}>
                <TouchableWithoutFeedback>
                  <View style={{ backgroundColor: palette.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderColor: palette.border, maxHeight: '75%', paddingBottom: bottomInsetPadding(insets.bottom, 16) }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: palette.border }}>
                      <Text style={{ fontSize: 17, fontWeight: '700', color: palette.text }}>
                        {addPicker === 'category' ? 'Select Transaction Category' : addPicker === 'account' ? 'Select Account' : 'Select Target Debt Account'}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Close picker"
                        onPress={() => setAddPicker(null)}
                        style={{ width: 44, height: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <AppIcon name="close" size={20} color={palette.muted} />
                      </Pressable>
                    </View>
                    <ScrollView style={{ maxHeight: 400 }} contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 10 }} keyboardShouldPersistTaps="handled">
                      {addPicker === 'category'
                        ? categoryDropdownOptions.filter(option => trackingMode !== 'assets' || !CATEGORY_CHOICES[option.value]?.isDebt).map(option => {
                            const isSelected = option.value === newCategoryIdx;
                            return (
                              <Pressable
                                key={String(option.value)}
                                accessibilityRole="button"
                                accessibilityState={{ selected: isSelected }}
                                onPress={() => {
                                  const nextChoice = CATEGORY_CHOICES[option.value];
                                  if (nextChoice?.purchaseTag && (!catOption.purchaseTag || !newSpendAccount || (!includeCreditCards && newSpendAccount.startsWith('debt:')))) {
                                    setNewSpendAccount(resolveDefaultSpendAccountSelection(selectedDebt, cashAccounts, includeCreditCards));
                                  }
                                  setNewCategoryIdx(option.value);
                                  setCategoryManuallyPicked(true);
                                  setAddPicker(null);
                                }}
                                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderRadius: 12, marginVertical: 3, ...(isSelected ? { backgroundColor: palette.tint, borderWidth: 1, borderColor: palette.border } : {}) }}
                              >
                                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                                  {option.icon ? <AppIcon name={option.icon} size={20} color={isSelected ? palette.brand : palette.muted} style={{ marginRight: 12 }} /> : null}
                                  <View style={{ flex: 1 }}>
                                    <Text style={{ fontSize: 15, fontWeight: isSelected ? '700' : '500', color: isSelected ? palette.brand : palette.text }}>{option.label}</Text>
                                    {option.subtitle ? <Text style={{ fontSize: 12, color: palette.muted, marginTop: 2 }}>{option.subtitle}</Text> : null}
                                  </View>
                                </View>
                                {isSelected ? <AppIcon name="check" size={20} color={palette.brand} /> : null}
                              </Pressable>
                            );
                          })
                        : (addPicker === 'account' ? spendAccountDropdownOptions : debtAccountDropdownOptions).map(option => {
                            const isSelected = addPicker === 'account'
                              ? option.value === effectiveSpendAccount
                              : option.value === selectedDebtId;
                            return (
                              <Pressable
                                key={String(option.value)}
                                accessibilityRole="button"
                                accessibilityState={{ selected: isSelected }}
                                onPress={() => {
                                  if (addPicker === 'account') {
                                    setNewSpendAccount(option.value);
                                  } else {
                                    setNewAccountId(option.value);
                                    setNewAppliesToDate('');
                                  }
                                  setAddPicker(null);
                                }}
                                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderRadius: 12, marginVertical: 3, ...(isSelected ? { backgroundColor: palette.tint, borderWidth: 1, borderColor: palette.border } : {}) }}
                              >
                                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                                  {option.icon ? <AppIcon name={option.icon} size={20} color={isSelected ? palette.brand : palette.muted} style={{ marginRight: 12 }} /> : null}
                                  <View style={{ flex: 1 }}>
                                    <Text style={{ fontSize: 15, fontWeight: isSelected ? '700' : '500', color: isSelected ? palette.brand : palette.text }}>{option.label}</Text>
                                    {option.subtitle ? <Text style={{ fontSize: 12, color: palette.muted, marginTop: 2 }}>{option.subtitle}</Text> : null}
                                  </View>
                                </View>
                                {isSelected ? <AppIcon name="check" size={20} color={palette.brand} /> : null}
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

        {showDatePicker ? (
          <AdaptiveModal visible transparent animationType="slide" onRequestClose={() => setShowDatePicker(false)}>
            <TouchableWithoutFeedback onPress={() => setShowDatePicker(false)}>
              <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end' }}>
                <TouchableWithoutFeedback>
                  <View style={{ backgroundColor: palette.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderColor: palette.border, padding: 18, paddingBottom: bottomInsetPadding(insets.bottom, 16) }}>
                    <View style={[ui.row, { justifyContent: 'space-between', marginBottom: 16 }]}>
                      <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => {
                        const [year, month] = datePickerMonth.split('-').map(Number);
                        const previous = new Date(year, month - 2, 1);
                        setDatePickerMonth(`${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`);
                      }} style={ui.button}><AppIcon name="chevronLeft" size={17} color={palette.brand} /></Pressable>
                      <Text style={ui.heading}>{LONG_MONTH_FMT.format(new Date(`${datePickerMonth}-01T12:00:00`))}</Text>
                      <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => {
                        const [year, month] = datePickerMonth.split('-').map(Number);
                        const next = new Date(year, month, 1);
                        setDatePickerMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
                      }} style={ui.button}><AppIcon name="chevronRight" size={17} color={palette.brand} /></Pressable>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginBottom: 8 }}>
                      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => <Text key={`${day}-${index}`} style={[ui.small, { width: '13%', textAlign: 'center' }]}>{day}</Text>)}
                    </View>
                    {(() => {
                      const [year, month] = datePickerMonth.split('-').map(Number);
                      const offset = new Date(year, month - 1, 1).getDay();
                      const count = new Date(year, month, 0).getDate();
                      const cells: (number | null)[] = [...Array(offset).fill(null), ...Array.from({ length: count }, (_, index) => index + 1)];
                      while (cells.length % 7) cells.push(null);
                      const weeks = Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7));
                      return weeks.map((week, weekIndex) => (
                        <View key={`week-${weekIndex}`} style={{ flexDirection: 'row', justifyContent: 'space-around', marginBottom: 5 }}>
                          {week.map((day, dayIndex) => {
                            if (day === null) return <View key={`blank-${weekIndex}-${dayIndex}`} style={{ width: '13%', height: 42 }} />;
                            const value = `${datePickerMonth}-${String(day).padStart(2, '0')}`;
                            const selected = value === newDate;
                            return (
                              <Pressable key={value} accessibilityRole="button" accessibilityLabel={value} accessibilityState={{ selected }}
                                onPress={() => { setNewDate(parseDateOnly(value)); setShowDatePicker(false); }}
                                style={{ width: '13%', height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? palette.brand : 'transparent' }}>
                                <Text style={[ui.text, selected ? { color: palette.onBrand, fontWeight: '700' } : null]}>{day}</Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ));
                    })()}
                    <Pressable accessibilityRole="button" onPress={() => { setNewDate(todayStr); setShowDatePicker(false); }} style={[ui.button, { alignSelf: 'center', marginTop: 8 }]}>
                      <Text style={[ui.buttonText, { color: palette.brand, textAlign: 'center' }]}>Today</Text>
                    </Pressable>
                  </View>
                </TouchableWithoutFeedback>
              </View>
            </TouchableWithoutFeedback>
          </AdaptiveModal>
        ) : null}
      </View>
    </SheetModal>
  );
});

function useTransactionEditorOptions(
  debts: DebtItem[],
  cashAccounts: readonly CashAccount[],
  cashAccountCount: number,
  currencySymbol: string,
  includeCreditCards = true,
  provided?: TransactionEditorOptions,
) {
  const categoryDropdownOptions = useMemo<readonly DropdownOption<number>[]>(() => provided?.categoryDropdownOptions ?? CATEGORY_CHOICES.flatMap((choice, value) => {
    if (choice.category === 'transfer' && cashAccountCount < 2) return [];
    return [{
      value,
      label: choice.label,
      subtitle: choice.purchaseTag
        ? 'Credit card or debit/cash spending'
        : choice.category === 'transfer'
          ? 'Internal move between cash/savings accounts (excluded from spending)'
          : choice.isDebt
            ? 'Debt account transaction'
            : 'Checking cashflow ($0 debt)',
      icon: choice.purchaseTag
        ? 'box'
        : choice.category === 'transfer'
          ? 'reset'
          : choice.category === 'payment'
            ? 'check'
            : choice.isDebt
              ? 'creditCard'
              : 'calendar',
    }];
  }), [cashAccountCount, provided]);
  const debtAccountDropdownOptions = useMemo<readonly DropdownOption<string>[]>(() => provided?.debtAccountDropdownOptions ?? debts.map(debt => ({
    value: debt.id, label: debt.name, subtitle: `Balance: ${formatCurrency(debt.balance, currencySymbol)}`, icon: 'creditCard',
  })), [debts, currencySymbol, provided]);
  const spendAccountDropdownOptions = useMemo<readonly DropdownOption<string>[]>(() => provided?.spendAccountDropdownOptions ?? [
    ...(includeCreditCards
      ? debts
          .filter(debt => debt.category === 'Credit card')
          .map(debt => ({
            value: `debt:${debt.id}`,
            label: debt.name,
            subtitle: `Balance: ${formatCurrency(debt.balance, currencySymbol)}`,
            icon: 'creditCard' as const,
          }))
      : []),
    ...cashAccounts.map(acc => ({
      value: `cash:${acc.id}`,
      label: acc.name,
      subtitle: `Balance: ${formatCurrency(acc.balance, currencySymbol)}`,
      icon: 'cash' as const,
    })),
    {
      value: 'cash:',
      label: 'Cash / Debit',
      subtitle: 'Record spending without linking a cash account',
      icon: 'cash' as const,
    },
  ], [includeCreditCards, debts, cashAccounts, currencySymbol, provided]);
  return useMemo(() => provided ?? { categoryDropdownOptions, debtAccountDropdownOptions, spendAccountDropdownOptions }, [provided, categoryDropdownOptions, debtAccountDropdownOptions, spendAccountDropdownOptions]);
}

type TransactionEditorOptions = {
  categoryDropdownOptions: readonly DropdownOption<number>[];
  debtAccountDropdownOptions: readonly DropdownOption<string>[];
  spendAccountDropdownOptions: readonly DropdownOption<string>[];
};

export const AccountAddTransactionSheet = memo(function AccountAddTransactionSheet({
  initialAccountId, onAddTransaction, onClose, ...props
}: Omit<React.ComponentProps<typeof AddTransactionModal>, 'categoryDropdownOptions' | 'debtAccountDropdownOptions' | 'spendAccountDropdownOptions' | 'payeeMemory' | 'todayStr' | 'currentMonthStr' | 'onSave' | 'onSaveBatch' | 'onClose'> & {
  initialAccountId: string;
  onAddTransaction: (tx: LedgerTransaction) => unknown;
  onClose: () => void;
}) {
  const { trackingMode } = useNativeAppearance();
  const cashAccounts = props.cashAccounts ?? EMPTY_CASH_ACCOUNTS;
  const options = useTransactionEditorOptions(props.debts, cashAccounts, cashAccounts.length, props.currencySymbol, trackingMode !== 'assets');
  const onSave = async (tx: LedgerTransaction) => {
    const taggedTx = autoTagTransactionForBills(tx, props.recurringBills ?? [], props.obligationSchedules);
    const result = await onAddTransaction(taggedTx);
    if (result && (result as { outcome?: string }).outcome === 'pending') {
      Alert.alert('Saved Locally (Pending Confirmation)', 'Transaction recorded locally. Confirmation will be verified upon connecting to the server.');
    }
    onClose();
  };
  const onSaveBatch = async (rows: LedgerTransaction[], update: (remaining: LedgerTransaction[]) => void) => {
    let pendingCount = 0;
    try {
      for (let index = 0; index < rows.length; index++) {
        const result = await onAddTransaction(rows[index]);
        if (result && (result as { outcome?: string }).outcome === 'pending') pendingCount++;
        update(rows.slice(index + 1));
      }
      onClose();
    } finally {
      if (pendingCount) Alert.alert('Saved locally', `${pendingCount} transaction(s) pending confirmation.`);
    }
  };
  return <AddTransactionModal {...props} {...options} initialAccountId={initialAccountId}
    payeeMemory={{}} todayStr={currentHouseholdDate(props.householdTimeZone)}
    currentMonthStr={currentHouseholdMonth(props.householdTimeZone)} onSave={onSave} onSaveBatch={onSaveBatch} onClose={onClose} />;
});

export const TransactionDetailsSheet = memo(function TransactionDetailsSheet({
  cashAccounts = EMPTY_CASH_ACCOUNTS, cashAccountCount, recurringBills, obligationSchedules, debtById: debtByIdProp, cashAccountById: cashAccountByIdProp, editorOptions, onUpdateTransaction, onDeleteTransaction, ...editor
}: Omit<React.ComponentProps<typeof EditTransactionModal>, 'debtById' | 'cashAccountById' | 'deletingTx' | 'categoryDropdownOptions' | 'debtAccountDropdownOptions' | 'spendAccountDropdownOptions' | 'onSave' | 'onRequestDelete'> & {
  cashAccounts?: readonly CashAccount[];
  cashAccountCount?: number;
  recurringBills: readonly RecurringBill[];
  obligationSchedules?: ObligationSchedules;
  debtById?: Map<string, DebtItem>;
  cashAccountById?: Map<string, CashAccount>;
  editorOptions?: TransactionEditorOptions;
  onUpdateTransaction?: (tx: LedgerTransaction) => unknown;
  onDeleteTransaction?: (id: string) => unknown;
}) {
  const { trackingMode } = useNativeAppearance();
  const { tx, debts, currencySymbol, canEdit, onClose } = editor;
  const effectiveCashAccountCount = cashAccountCount ?? cashAccounts.length;
  const options = useTransactionEditorOptions(debts, cashAccounts, effectiveCashAccountCount, currencySymbol, trackingMode !== 'assets', editorOptions);
  const fallbackDebtById = useMemo(() => (debtByIdProp ? undefined : new Map(debts.map(debt => [debt.id, debt]))), [debtByIdProp, debts]);
  const fallbackCashAccountById = useMemo(() => (cashAccountByIdProp ? undefined : new Map(cashAccounts.map(acc => [acc.id, acc]))), [cashAccountByIdProp, cashAccounts]);
  const debtById = debtByIdProp ?? fallbackDebtById!;
  const cashAccountById = cashAccountByIdProp ?? fallbackCashAccountById!;
  const [confirmDelete, setConfirmDelete] = useState<LedgerTransaction | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);

  const save = async (updatedTx: LedgerTransaction) => {
    if (!canEdit || !onUpdateTransaction) return;
    const result = await onUpdateTransaction(autoTagTransactionForBills(updatedTx, recurringBills, obligationSchedules));
    if ((result as { outcome?: string } | undefined)?.outcome === 'pending') {
      Alert.alert('Updated Locally (Pending Confirmation)', 'Transaction update saved locally. Confirmation will be verified upon connecting to the server.');
    }
    onClose();
  };

  const remove = async () => {
    if (!canEdit || !confirmDelete || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      const result = onDeleteTransaction
        ? await onDeleteTransaction(confirmDelete.id)
        : await onUpdateTransaction?.({ ...confirmDelete, deletedAt: new Date().toISOString() });
      if ((result as { outcome?: string } | undefined)?.outcome === 'pending') {
        Alert.alert('Deleted Locally (Pending Confirmation)', 'Transaction deletion recorded locally. Confirmation will be verified upon connecting to the server.');
      }
      setConfirmDelete(null);
      onClose();
    } catch (error) {
      const message = (error as Error).message || 'Unable to delete transaction';
      setConfirmDelete(null);
      Alert.alert(/conflict/i.test(message) ? 'Delete Conflict' : 'Unable to delete transaction', message);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  return <>
    <EditTransactionModal {...editor} {...options} cashAccounts={cashAccounts} debtById={debtById} cashAccountById={cashAccountById} canEdit={canEdit && Boolean(onUpdateTransaction)} deletingTx={deleting} onSave={save} onRequestDelete={setConfirmDelete} />
    {confirmDelete ? <ConfirmModal
      visible title="Delete transaction?"
      message={`Delete ${tx.payee || 'this transaction'} dated ${tx.date}? This removes it from recorded activity and may change the account balance.`}
      confirmLabel="Delete transaction" busy={deleting}
      onConfirm={() => void remove()} onCancel={() => setConfirmDelete(null)}
    /> : null}
  </>;
});

const editTransactionStyles = StyleSheet.create({
  groupedCard: { borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, overflow: 'hidden' },
  row: { minHeight: 48, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  rowBorder: { borderBottomWidth: 1 },
  inlineInput: { minHeight: 40, paddingVertical: 6, paddingHorizontal: 0, textAlign: 'right', fontSize: 15, fontWeight: '600' },
  footer: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, borderTopWidth: 1, gap: 8 },
  footerRow: { flexDirection: 'row', gap: 10 },
  footerButton: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  deleteButton: { borderWidth: 1 },
  saveButton: { flex: 1 },
  footerButtonText: { fontSize: 15, fontWeight: '700' },
});

const EditTransactionModal = memo(function EditTransactionModal({
  tx,
  debts,
  cashAccounts = EMPTY_CASH_ACCOUNTS,
  debtById,
  cashAccountById,
  transactions,
  loanBillPairs,
  historicalBillIdsByDebtId,
  mortgageEscrowByDebtId,
  currencyCode,
  currencySymbol,
  householdTimeZone,
  canEdit,
  deletingTx,
  categoryDropdownOptions,
  debtAccountDropdownOptions,
  spendAccountDropdownOptions,
  onClose,
  onSave,
  onRequestDelete,
}: {
  tx: LedgerTransaction;
  debts: DebtItem[];
  cashAccounts?: readonly CashAccount[];
  debtById: Map<string, DebtItem>;
  cashAccountById: Map<string, CashAccount>;
  transactions: readonly LedgerTransaction[];
  loanBillPairs: Readonly<Record<string, string>>;
  historicalBillIdsByDebtId: Readonly<Record<string, readonly string[]>>;
  mortgageEscrowByDebtId: Record<string, number>;
  currencyCode: string;
  currencySymbol: string;
  householdTimeZone?: string;
  canEdit: boolean;
  deletingTx: boolean;
  categoryDropdownOptions: readonly DropdownOption<number>[];
  debtAccountDropdownOptions: readonly DropdownOption<string>[];
  spendAccountDropdownOptions: readonly DropdownOption<string>[];
  onClose: () => void;
  onSave: (updatedTx: LedgerTransaction) => Promise<void>;
  onRequestDelete: (tx: LedgerTransaction) => void;
}) {
  const { isLight, palette, ctaBg, ctaFg, trackingMode } = useNativeAppearance();
  const insets = useSafeAreaInsets();
  const includeCreditCards = trackingMode !== 'assets';
  const cycleDate = getTransactionCycleDate(tx);
  const isRecurringBillTx = tx.source === 'recurring_bill' || transactionHasAnyBillMarker(tx);
  const isPaymentLike = tx.category === 'payment' && (!tx.payee || /^Payment to\b/i.test(tx.payee));
  const isBalanceAdj = tx.category === 'credit_adjustment' || tx.category === 'balance_adjustment' || /^Reconciliation credit adjustment$/i.test(tx.payee || '');
  const [editPayee, setEditPayee] = useState(isPaymentLike ? 'Payment' : isBalanceAdj ? 'Balance Adjustment' : tx.payee);
  const [editAmount, setEditAmount] = useState(formatEditableMoney(moneyToMajor(tx.amount), currencyCode));
  const [editCategoryIdx, setEditCategoryIdx] = useState(() => {
    if (
      !isRecurringBillTx
      && isPurchaseTag(tx.purchaseTag)
      && isFormPurchaseTagEligible(tx.category, tx.accountId ? debtById.get(tx.accountId) : undefined)
    ) {
      const taggedIdx = CATEGORY_CHOICES.findIndex(item => item.purchaseTag === tx.purchaseTag);
      if (taggedIdx >= 0) return taggedIdx;
    }
    return CATEGORY_CHOICES.findIndex(item => item.category === tx.category && !item.purchaseTag);
  });
  const [editAccountId, setEditAccountId] = useState<string | null>(tx.accountId);
  const [editSpendAccount, setEditSpendAccount] = useState(() =>
    tx.accountId ? `debt:${tx.accountId}` : tx.cashAccountId ? `cash:${tx.cashAccountId}` : 'cash:'
  );
  const [editDate, setEditDate] = useState<string>(tx.date);
  const [showEditDatePicker, setShowEditDatePicker] = useState(false);
  const [editMemo, setEditMemo] = useState(tx.memo ?? '');
  const [editPrincipal, setEditPrincipal] = useState(tx.principalAmount ? formatEditableMoney(moneyToMajor(tx.principalAmount), currencyCode) : '');
  const [editInterest, setEditInterest] = useState(tx.interestAmount ? formatEditableMoney(moneyToMajor(tx.interestAmount), currencyCode) : '');
  const [editEscrow, setEditEscrow] = useState(tx.escrowAmount ? formatEditableMoney(moneyToMajor(tx.escrowAmount), currencyCode) : '');
  const [editFee, setEditFee] = useState(tx.feeAmount ? formatEditableMoney(moneyToMajor(tx.feeAmount), currencyCode) : '');
  const [editPicker, setEditPicker] = useState<'category' | 'debt' | 'account' | null>(null);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const savingEditRef = useRef(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const fields = [editPayee, editAmount, editCategoryIdx, editAccountId, editSpendAccount, editDate, editMemo, editPrincipal, editInterest, editEscrow, editFee];
  const [initialFields] = useState(() => fields);
  const saveDisabled = savingEdit || deletingTx || fields.every((value, index) => value === initialFields[index]);

  const isInternalFlow = isNonSpendingTransferCategory(tx.category);
  const editCatOption: CategoryChoice = !isInternalFlow && editCategoryIdx >= 0
    ? CATEGORY_CHOICES[editCategoryIdx]
    : {
        label: formatTransactionCategoryLabel(tx.category),
        category: tx.category,
        isDebt: classifyCategoryDirection(tx.category) !== 'cash_only',
      };
  const isEditPurchaseTagCategory = Boolean(editCatOption.purchaseTag);
  const editSpendResolved = isEditPurchaseTagCategory
    ? parseSpendingAccountSelection(editSpendAccount, debtById, cashAccountById)
    : null;
  const editResolvedCategory: TransactionCategory = isEditPurchaseTagCategory
    ? (editSpendResolved?.isCreditCard ? 'purchase' : 'debit_spending')
    : editCatOption.category;
  const editResolvedIsDebt = isEditPurchaseTagCategory
    ? Boolean(editSpendResolved?.isCreditCard)
    : editCatOption.isDebt;
  const targetEditDebt = isEditPurchaseTagCategory
    ? editSpendResolved?.debt
    : (editAccountId ? debtById.get(editAccountId) : undefined);
  const hasValidEditSpendAccount = !isEditPurchaseTagCategory
    || editSpendAccount === 'cash:'
    || spendAccountDropdownOptions.some(option => option.value === editSpendAccount)
    || Boolean(editSpendResolved?.debt);
  const selectedEditSpendOption = isEditPurchaseTagCategory
    ? spendAccountDropdownOptions.find(option => option.value === editSpendAccount)
      ?? (editSpendResolved?.debt
        ? {
            value: `debt:${editSpendResolved.debt.id}`,
            label: editSpendResolved.debt.name,
            subtitle: `Balance: ${formatCurrency(editSpendResolved.debt.balance, currencySymbol)}`,
            icon: 'creditCard' as const,
          }
        : undefined)
    : undefined;
  const editPurchaseTagEligible = !isRecurringBillTx
    && isFormPurchaseTagEligible(editResolvedCategory, targetEditDebt);
  const editCurrentBal = targetEditDebt ? targetEditDebt.balance : 0;
  let editAfterBal = editCurrentBal;

  if (targetEditDebt) {
    const curMoney = moneyFromMajor(targetEditDebt.balance, currencyCode);
    let previewMoney = curMoney;

    if (tx.accountId === targetEditDebt.id && tx.deletedAt === null) {
      const origDelta = calculateTransactionBalanceDelta(tx, targetEditDebt.category);
      previewMoney = addMoney(previewMoney, makeMoney(currencyCode, -origDelta.minorUnits));
    }

    const parsedAmt = parseFloat(editAmount);
    if (!Number.isNaN(parsedAmt) && parsedAmt > 0 && editResolvedIsDebt) {
      try {
        const newAmtMoney = parseMoney(editAmount, currencyCode);
        const pAmt = editPrincipal.trim() ? parseMoney(editPrincipal.trim(), currencyCode) : null;
        const iAmt = editInterest.trim() ? parseMoney(editInterest.trim(), currencyCode) : null;
        const eAmt = editEscrow.trim() ? parseMoney(editEscrow.trim(), currencyCode) : null;
        const fAmt = editFee.trim() ? parseMoney(editFee.trim(), currencyCode) : null;

        const candidateTx: LedgerTransaction = {
          ...tx,
          accountId: targetEditDebt.id,
          amount: newAmtMoney,
          category: editResolvedCategory,
          principalAmount: pAmt,
          interestAmount: iAmt,
          escrowAmount: eAmt,
          feeAmount: fAmt,
        };
        const newDelta = calculateTransactionBalanceDelta(candidateTx, targetEditDebt.category);
        previewMoney = addMoney(previewMoney, newDelta);
      } catch {
        // invalid input ignored for preview
      }
    }

    editAfterBal = moneyToMajor(previewMoney);
  }

  const handleSaveEdit = async () => {
    if (!canEdit || savingEdit || savingEditRef.current || deletingTx) return;
    setEditError('');
    const parsedAmt = parseMoneyInput(editAmount, currencyCode, false);
    if (parsedAmt === null || !Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setEditError('Please enter a valid amount');
      return;
    }
    if (isEditPurchaseTagCategory && !hasValidEditSpendAccount) {
      setEditError('Select an account for this transaction');
      return;
    }
    if (!isEditPurchaseTagCategory && editCatOption.isDebt && !editAccountId) {
      setEditError(debts.length === 0 ? 'Please add a debt account on the Debt tab first' : 'Select a debt account for this transaction');
      return;
    }

    savingEditRef.current = true;
    setSavingEdit(true);
    try {
      const actualDate = parseDateOnly(editDate.trim());
      const moneyAmount = parseMoney(editAmount, currencyCode);
      const principalAmount = editPrincipal.trim() ? parseMoney(editPrincipal.trim(), currencyCode) : null;
      const interestAmount = editInterest.trim() ? parseMoney(editInterest.trim(), currencyCode) : null;
      const escrowAmount = editEscrow.trim() ? parseMoney(editEscrow.trim(), currencyCode) : null;
      const feeAmount = editFee.trim() ? parseMoney(editFee.trim(), currencyCode) : null;

      const updatedTx: LedgerTransaction = {
        ...tx,
        accountId: isEditPurchaseTagCategory
          ? (editSpendResolved?.isCreditCard ? editSpendResolved.accountId : null)
          : (editCatOption.isDebt ? editAccountId : null),
        cashAccountId: isEditPurchaseTagCategory
          ? (editSpendResolved?.isCreditCard ? null : (editSpendResolved?.cashAccountId ?? null))
          : (tx.cashAccountId ?? null),
        toCashAccountId: tx.toCashAccountId ?? null,
        savingsGoalId: tx.savingsGoalId ?? null,
        date: actualDate,
        amount: moneyAmount,
        category: editResolvedCategory,
        payee: editPayee.trim() || (editResolvedCategory === 'payment' ? 'Payment' : editCatOption.label),
        memo: editMemo.trim() || undefined,
        purchaseTag: editPurchaseTagEligible && editCatOption.purchaseTag ? editCatOption.purchaseTag : null,
        principalAmount,
        interestAmount,
        escrowAmount,
        feeAmount,
      };

      await onSave(updatedTx);
    } catch (e) {
      const msg = (e as Error).message || 'Unable to save transaction';
      setEditError(msg);
      if (msg.includes('conflict') || msg.includes('Conflict')) {
        Alert.alert('Update Conflict', msg);
      }
    } finally {
      savingEditRef.current = false;
      setSavingEdit(false);
    }
  };

  const groupedCardStyle = [editTransactionStyles.groupedCard, { borderColor: palette.border, backgroundColor: isLight ? palette.surface : palette.raised }];
  const rowStyle = editTransactionStyles.row;
  const rowBorderStyle = [editTransactionStyles.rowBorder, { borderBottomColor: palette.border }];
  const inlineInputStyle = [editTransactionStyles.inlineInput, { color: palette.text }];

  return (
    <SheetModal
      visible
      onClose={onClose}
      contentSized
      closeLabel="Close edit form"
      footer={canEdit ? (
        <View style={[editTransactionStyles.footer, { borderTopColor: palette.border, backgroundColor: palette.surface }]}>
          {!!editError ? (
            <Text accessibilityRole="alert" style={[ui.small, { color: appearanceColor('#F08B78', isLight), textAlign: 'center' }]}>
              {editError}
            </Text>
          ) : null}
          <View style={editTransactionStyles.footerRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save Changes"
              disabled={saveDisabled}
              accessibilityState={{ disabled: saveDisabled, busy: savingEdit }}
              onPress={() => void handleSaveEdit()}
              style={[editTransactionStyles.footerButton, editTransactionStyles.saveButton, {
                backgroundColor: ctaBg,
                opacity: saveDisabled ? 0.55 : 1,
              }]}
            >
              <Text style={[editTransactionStyles.footerButtonText, { color: ctaFg }]}>
                {savingEdit ? 'Saving…' : 'Save'}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : undefined}
    >
      <View style={{ gap: 12 }}>
        <SheetFormHeader
          centered
          leading={canEdit ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Transaction actions"
              accessibilityState={{ expanded: actionsOpen }} onPress={() => setActionsOpen(open => !open)}
              style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="moreVertical" size={20} color={palette.text} />
            </Pressable>
          ) : undefined}
          title={canEdit ? 'Edit Transaction' : 'Transaction Details'}
          onClose={onClose}
          closeLabel="Close edit form"
        />
        {canEdit && actionsOpen ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Delete transaction"
            disabled={deletingTx || savingEdit} onPress={() => { setActionsOpen(false); onRequestDelete(tx); }}
            style={[editTransactionStyles.footerButton, editTransactionStyles.deleteButton, { borderColor: palette.neg }]}>
            <Text style={[editTransactionStyles.footerButtonText, { color: palette.neg }]}>
              {deletingTx ? 'Deleting…' : 'Delete transaction'}
            </Text>
          </Pressable>
        ) : null}
        {!canEdit ? (
          <View style={{ backgroundColor: palette.tint, borderColor: palette.border, borderWidth: 1, borderRadius: 10, padding: 10 }}>
            <Text style={ui.small}>View-only access: only household members or owners can edit or delete transactions.</Text>
          </View>
        ) : null}

        {tx.isPending ? (
          <View style={{ backgroundColor: isLight ? '#FFF3CD' : '#2D281E', borderColor: appearanceColor('#F5C563', isLight), borderWidth: 1, borderRadius: 10, padding: 10 }}>
            <Text style={[ui.small, { color: appearanceColor('#F5C563', isLight), fontWeight: '700' }]}>Pending Confirmation</Text>
            <Text style={[ui.small, { color: isLight ? '#8A6200' : '#D4C9A8' }]}>This transaction has not yet been confirmed by the server.</Text>
          </View>
        ) : null}

        <View style={groupedCardStyle}>
          <Pressable
            accessibilityRole="button"
            disabled={!canEdit || isInternalFlow}
            accessibilityLabel={`Category: ${editCatOption.label}`}
            onPress={() => { if (!isInternalFlow) setEditPicker('category'); }}
            style={[rowStyle, rowBorderStyle]}
          >
            <Text style={[ui.text, { color: palette.muted }]}>Category *</Text>
            <View style={[ui.row, { gap: 6, alignItems: 'center', flexShrink: 1 }]}>
              <Text numberOfLines={1} style={[ui.text, { color: palette.text, fontWeight: '600' }]}>{editCatOption.label}</Text>
              {canEdit && !isInternalFlow ? <AppIcon name="chevronDown" size={14} color={palette.muted} /> : null}
            </View>
          </Pressable>

          {isEditPurchaseTagCategory ? (
            <Pressable
              accessibilityRole="button"
              disabled={!canEdit}
              accessibilityLabel={`Account: ${selectedEditSpendOption?.label ?? 'Select account'}`}
              onPress={() => setEditPicker('account')}
              style={[rowStyle, rowBorderStyle]}
            >
              <Text style={[ui.text, { color: palette.muted }]}>Account *</Text>
              <View style={[ui.row, { gap: 6, alignItems: 'center', flexShrink: 1 }]}>
                <Text numberOfLines={1} style={[ui.text, { color: palette.text, fontWeight: '600' }]}>{selectedEditSpendOption?.label ?? 'Select account'}</Text>
                {canEdit ? <AppIcon name="chevronDown" size={14} color={palette.muted} /> : null}
              </View>
            </Pressable>
          ) : editCatOption.isDebt && debts.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              disabled={!canEdit}
              accessibilityLabel={`Debt account: ${targetEditDebt?.name ?? 'Select account'}`}
              onPress={() => setEditPicker('debt')}
              style={[rowStyle, rowBorderStyle]}
            >
              <Text style={[ui.text, { color: palette.muted }]}>Debt account *</Text>
              <View style={[ui.row, { gap: 6, alignItems: 'center', flexShrink: 1 }]}>
                <Text numberOfLines={1} style={[ui.text, { color: palette.text, fontWeight: '600' }]}>{targetEditDebt?.name ?? debts[0]?.name ?? 'Select account'}</Text>
                {canEdit ? <AppIcon name="chevronDown" size={14} color={palette.muted} /> : null}
              </View>
            </Pressable>
          ) : null}

          <View style={[rowStyle, rowBorderStyle]}>
            <Text style={[ui.text, { color: palette.muted }]}>Payee (Optional)</Text>
            <TextInput
              accessibilityLabel="Payee (Optional)"
              placeholder="Payee (Optional)"
              placeholderTextColor={palette.muted}
              editable={canEdit}
              value={editPayee}
              onChangeText={setEditPayee}
              style={[inlineInputStyle, { flex: 1, minWidth: 110 }]}
            />
          </View>

          <View style={[rowStyle, rowBorderStyle]}>
            <Text style={[ui.text, { color: palette.muted }]}>Amount *</Text>
            <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
              <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
              <TextInput
                accessibilityLabel="Transaction amount"
                accessibilityHint="Required"
                placeholder={formatEditableMoney(0, currencyCode)}
                placeholderTextColor={palette.muted}
                keyboardType="decimal-pad"
                editable={canEdit}
                value={editAmount}
                onChangeText={val => setEditAmount(prev => acceptMoneyEdit(prev, val, currencyCode))}
                style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
              />
            </View>
          </View>

          <View style={[rowStyle, rowBorderStyle, { flexWrap: 'wrap' }]}>
            <Text style={[ui.text, { color: palette.muted }]}>{isPaymentLike ? 'Payment date *' : 'Date *'}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Transaction date: ${formatHistoryDate(editDate)}`}
              accessibilityHint="Required"
              disabled={!canEdit}
              onPress={() => setShowEditDatePicker(true)}
              style={{ flexGrow: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 7 }}
            >
              <AppIcon name="calendar" size={16} color={canEdit ? palette.brand : palette.muted} />
              <Text style={{ color: canEdit ? palette.text : palette.muted, fontSize: 15, fontWeight: '600' }}>{formatHistoryDate(editDate)}</Text>
              {canEdit ? <AppIcon name="chevronDown" size={14} color={palette.muted} /> : null}
            </Pressable>
          </View>
          {cycleDate ? (
            <View style={[rowStyle, rowBorderStyle, { flexWrap: 'wrap' }]}>
              <Text style={[ui.text, { color: palette.muted }]}>Due cycle</Text>
              <Text style={[ui.text, { fontWeight: '600' }]}>{formatHistoryDate(cycleDate)}</Text>
            </View>
          ) : null}

          <View style={{ paddingHorizontal: 14, paddingVertical: 11, gap: 6 }}>
            <Text style={[ui.text, { color: palette.muted }]}>Note (Optional)</Text>
            <TextInput
              accessibilityLabel="Note (Optional)"
              placeholder="Note (Optional)"
              placeholderTextColor={palette.muted}
              editable={canEdit}
              multiline
              textAlignVertical="top"
              value={editMemo}
              onChangeText={setEditMemo}
              style={{ color: palette.text, fontSize: 15, lineHeight: 21, fontWeight: '500', textAlign: 'left', minHeight: 44, paddingVertical: 2, paddingHorizontal: 0 }}
            />
          </View>
        </View>

        {editCatOption.category === 'payment' && targetEditDebt && (targetEditDebt.category === 'Mortgage' || targetEditDebt.category === 'Auto loan') ? (
          <View style={groupedCardStyle}>
            <View style={[rowStyle, rowBorderStyle, { minHeight: 42 }]}>
              <Text style={[ui.small, { color: appearanceColor('#76DCB9', isLight), fontWeight: '700', flex: 1 }]}>PAYMENT BREAKDOWN (OPTIONAL)</Text>
              {canEdit && canSuggestLoanPaymentSplit(targetEditDebt, targetEditDebt.category === 'Mortgage' ? mortgageEscrowByDebtId[targetEditDebt.id] : undefined) ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Suggest principal and interest split"
                  onPress={() => {
                    const parsedAmt = parseMoneyInput(editAmount, currencyCode, false);
                    const targetAmount = parsedAmt !== null && parsedAmt > 0 ? parsedAmt : targetEditDebt.minimumPayment;
                    if (!Number.isFinite(targetAmount) || targetAmount <= 0) return;
                    if (parsedAmt === null || parsedAmt <= 0) {
                      setEditAmount(formatEditableMoney(targetAmount, currencyCode));
                    }
                    let suggestion;
                    if (targetEditDebt.category === 'Auto loan') {
                      let paymentDate = tx.date;
                      try {
                        paymentDate = parseDateOnly(editDate.trim());
                      } catch {
                        paymentDate = householdTimeZone ? currentHouseholdDate(householdTimeZone) : tx.date;
                      }
                      const linkedBillIds = Array.from(new Set([
                        loanBillPairs[targetEditDebt.id],
                        ...(historicalBillIdsByDebtId[targetEditDebt.id] ?? []),
                      ].filter((value): value is string => Boolean(value))));
                      suggestion = resolveAutoLoanSplitSuggestion({
                        debt: targetEditDebt,
                        paymentAmount: targetAmount,
                        paymentDate,
                        transactions,
                        currencyCode,
                        excludeTransactionId: tx.id,
                        linkedBillIds,
                      }).suggestion;
                    } else {
                      suggestion = suggestLoanPaymentSplit({
                        balance: targetEditDebt.balance,
                        aprPercent: targetEditDebt.apr,
                        paymentAmount: targetAmount,
                        escrowAmount: targetEditDebt.category === 'Mortgage' ? mortgageEscrowByDebtId[targetEditDebt.id] : undefined,
                        currencyCode,
                      });
                    }
                    setEditPrincipal(formatEditableMoney(suggestion.principal, currencyCode));
                    setEditInterest(formatEditableMoney(suggestion.interest, currencyCode));
                    if (targetEditDebt.category === 'Mortgage') {
                      setEditEscrow(formatEditableMoney(suggestion.escrow, currencyCode));
                    }
                  }}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: palette.brand,
                    backgroundColor: palette.tint,
                  }}
                >
                  <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>Suggest P/I split</Text>
                </Pressable>
              ) : canEdit && targetEditDebt.category === 'Mortgage' && mortgageEscrowByDebtId[targetEditDebt.id] === undefined ? (
                <Text style={[ui.small, { color: palette.muted }]}>Set monthly escrow to suggest split</Text>
              ) : null}
            </View>
            <View style={[rowStyle, rowBorderStyle]}>
              <Text style={[ui.text, { color: palette.muted }]}>Principal</Text>
              <TextInput
                placeholder={formatEditableMoney(0, currencyCode)}
                placeholderTextColor={palette.muted}
                keyboardType="decimal-pad"
                editable={canEdit}
                value={editPrincipal}
                onChangeText={val => setEditPrincipal(prev => acceptMoneyEdit(prev, val, currencyCode))}
                style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
              />
            </View>
            <View style={[rowStyle, rowBorderStyle]}>
              <Text style={[ui.text, { color: palette.muted }]}>Interest</Text>
              <TextInput
                placeholder={formatEditableMoney(0, currencyCode)}
                placeholderTextColor={palette.muted}
                keyboardType="decimal-pad"
                editable={canEdit}
                value={editInterest}
                onChangeText={val => setEditInterest(prev => acceptMoneyEdit(prev, val, currencyCode))}
                style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
              />
            </View>
            {targetEditDebt.category === 'Mortgage' ? (
              <View style={[rowStyle, rowBorderStyle]}>
                <Text style={[ui.text, { color: palette.muted }]}>Escrow</Text>
                <TextInput
                  placeholder={formatEditableMoney(0, currencyCode)}
                  placeholderTextColor={palette.muted}
                  keyboardType="decimal-pad"
                  editable={canEdit}
                  value={editEscrow}
                  onChangeText={val => setEditEscrow(prev => acceptMoneyEdit(prev, val, currencyCode))}
                  style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
                />
              </View>
            ) : null}
            <View style={rowStyle}>
              <Text style={[ui.text, { color: palette.muted }]}>Fees</Text>
              <TextInput
                placeholder={formatEditableMoney(0, currencyCode)}
                placeholderTextColor={palette.muted}
                keyboardType="decimal-pad"
                editable={canEdit}
                value={editFee}
                onChangeText={val => setEditFee(prev => acceptMoneyEdit(prev, val, currencyCode))}
                style={[inlineInputStyle, { flex: 1, minWidth: 90 }]}
              />
            </View>
          </View>
        ) : null}

        <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: palette.tint }]}>
          <View>
            <Text style={[ui.small, { fontWeight: '700', color: appearanceColor('#76DCB9', isLight) }]}>BALANCE PREVIEW</Text>
            <Text style={[ui.text, { fontWeight: '600' }]}>{targetEditDebt ? targetEditDebt.name : 'Checking / Cashflow'}</Text>
          </View>
          {targetEditDebt && editCurrentBal === editAfterBal ? (
            <AmountText style={[ui.value, { fontSize: 15 }]} value={formatCurrency(editCurrentBal, currencySymbol)} />
          ) : targetEditDebt ? (
            <Text style={[ui.value, { fontSize: 15 }]}>
              {formatCurrency(editCurrentBal, currencySymbol)} →{' '}
              <Text style={{ color: editAfterBal <= editCurrentBal ? appearanceColor('#76DCB9', isLight) : appearanceColor('#F08B78', isLight) }}>
                {formatCurrency(editAfterBal, currencySymbol)}
              </Text>
            </Text>
          ) : (
            <Text style={ui.small}>No debt impact</Text>
          )}
        </View>
      </View>

      {editPicker !== null ? (
        <AdaptiveModal visible transparent animationType="fade" onRequestClose={() => setEditPicker(null)}>
          <TouchableWithoutFeedback onPress={() => setEditPicker(null)}>
            <View style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.72)', justifyContent: 'flex-end' }}>
              <TouchableWithoutFeedback>
                <View style={{ backgroundColor: palette.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderColor: palette.border, maxHeight: '75%', paddingBottom: bottomInsetPadding(insets.bottom, 16) }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: palette.border }}>
                    <Text style={{ fontSize: 17, fontWeight: '700', color: palette.text }}>
                      {editPicker === 'category' ? 'Select Transaction Category' : editPicker === 'account' ? 'Select Account' : 'Select Target Debt Account'}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Close picker"
                      onPress={() => setEditPicker(null)}
                      style={{ width: 44, height: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <AppIcon name="close" size={20} color={palette.muted} />
                    </Pressable>
                  </View>
                  <ScrollView style={{ maxHeight: 400 }} contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 10 }} keyboardShouldPersistTaps="handled">
                    {editPicker === 'category'
                      ? categoryDropdownOptions
                          .filter(option => !isRecurringBillTx || !CATEGORY_CHOICES[option.value]?.purchaseTag)
                          .map(option => {
                          const isSelected = option.value === editCategoryIdx;
                          return (
                            <Pressable
                              key={String(option.value)}
                              accessibilityRole="button"
                              accessibilityState={{ selected: isSelected }}
                              onPress={() => {
                                const nextChoice = CATEGORY_CHOICES[option.value];
                                setEditCategoryIdx(option.value);
                                if (nextChoice?.purchaseTag && !spendAccountDropdownOptions.some(item => item.value === editSpendAccount)) {
                                  setEditSpendAccount(resolveDefaultSpendAccountSelection(targetEditDebt, cashAccounts, includeCreditCards));
                                }
                                if (nextChoice?.isDebt && !editAccountId) {
                                  setEditAccountId(editSpendResolved?.accountId ?? debts[0]?.id ?? null);
                                }
                                setEditPicker(null);
                              }}
                              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderRadius: 12, marginVertical: 3, ...(isSelected ? { backgroundColor: palette.tint, borderWidth: 1, borderColor: palette.border } : {}) }}
                            >
                              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                                {option.icon ? <AppIcon name={option.icon} size={20} color={isSelected ? palette.brand : palette.muted} style={{ marginRight: 12 }} /> : null}
                                <View style={{ flex: 1 }}>
                                  <Text style={{ fontSize: 15, fontWeight: isSelected ? '700' : '500', color: isSelected ? palette.brand : palette.text }}>{option.label}</Text>
                                  {option.subtitle ? <Text style={{ fontSize: 12, color: palette.muted, marginTop: 2 }}>{option.subtitle}</Text> : null}
                                </View>
                              </View>
                              {isSelected ? <AppIcon name="check" size={20} color={palette.brand} /> : null}
                            </Pressable>
                          );
                        })
                      : (editPicker === 'account' ? spendAccountDropdownOptions : debtAccountDropdownOptions).map(option => {
                          const isSelected = editPicker === 'account'
                            ? option.value === editSpendAccount
                            : option.value === (editAccountId || debts[0]?.id || '');
                          return (
                            <Pressable
                              key={String(option.value)}
                              accessibilityRole="button"
                              accessibilityState={{ selected: isSelected }}
                              onPress={() => {
                                if (editPicker === 'account') {
                                  setEditSpendAccount(option.value);
                                } else {
                                  setEditAccountId(option.value);
                                }
                                setEditPicker(null);
                              }}
                              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderRadius: 12, marginVertical: 3, ...(isSelected ? { backgroundColor: palette.tint, borderWidth: 1, borderColor: palette.border } : {}) }}
                            >
                              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                                {option.icon ? <AppIcon name={option.icon} size={20} color={isSelected ? palette.brand : palette.muted} style={{ marginRight: 12 }} /> : null}
                                <View style={{ flex: 1 }}>
                                  <Text style={{ fontSize: 15, fontWeight: isSelected ? '700' : '500', color: isSelected ? palette.brand : palette.text }}>{option.label}</Text>
                                  {option.subtitle ? <Text style={{ fontSize: 12, color: palette.muted, marginTop: 2 }}>{option.subtitle}</Text> : null}
                                </View>
                              </View>
                              {isSelected ? <AppIcon name="check" size={20} color={palette.brand} /> : null}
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
      {showEditDatePicker ? <CalendarDatePickerModal
        visible
        value={editDate}
        defaultDate={tx.date}
        title="Transaction date"
        onSelect={value => {
          if (value) setEditDate(value);
          setShowEditDatePicker(false);
        }}
        onClose={() => setShowEditDatePicker(false)}
      /> : null}
    </SheetModal>
  );
});
