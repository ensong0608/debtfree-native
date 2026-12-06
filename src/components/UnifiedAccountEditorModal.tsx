import { memo, useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { Keyboard, Platform, TouchableWithoutFeedback } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable, ScrollView, Text, View, useNativeAppearance } from './NativeAppearance';
import { FormField, type FormFieldProps } from './FormField';
import { AppIcon, type AppIconName } from './AppIcon';
import { AdaptiveModal } from './ModalOverlay';
import { SheetFormHeader, SheetModal } from './SheetModal';
import { CalendarDatePickerModal, DueDayPickerModal, formatShortDate } from './DatePickerModal';
import { formatDayOrdinal } from '../finance/ordinals';
import { bottomInsetPadding } from './bottom-inset';
import { ui } from './FinancialScreen';
import { currentHouseholdDate, parseDateOnly } from '../finance/calendar';
import { obligationFirstDueDate } from '../finance/obligation-editor';
import {
  CASH_ACCOUNT_TYPE_LABELS,
  validateCashAccount,
  type CashAccount,
  type CashAccountType,
} from '../finance/cash-accounts';
import {
  acceptAprEdit,
  acceptMoneyEdit,
  estimateMinimumPayment,
  suggestLoanPaymentSplit,
  validateLoanPaymentBreakdownDraft,
  formatCurrency,
  formatEditableMoney,
  parseMoneyInput,
  parsePercentInput,
  type DebtCategory,
} from '../onboarding-domain';
import type { DebtDetailsDraft } from '../screens/HomeScreen';
import type { AccountsCategoryFilter } from './TabShellContext';
import type { TrackingMode } from '../tracking-mode';

export type UnifiedAccountType =
  | 'Credit card'
  | 'Personal loan'
  | 'Auto loan'
  | 'Mortgage'
  | 'Student loan'
  | 'Home equity loan'
  | 'Small business loan'
  | 'Credit builder loan'
  | 'Other loan'
  | CashAccountType;

type AccountTypeOption = {
  label: string;
  subtitle: string;
  icon: AppIconName;
  group: 'debt' | 'cash';
} & (
  | { value: UnifiedAccountType; unavailable?: false }
  | { value: 'HELOC'; unavailable: true }
);

const DEBT_TYPE_OPTIONS: readonly AccountTypeOption[] = [
  { value: 'Credit card', label: 'Credit Card', subtitle: 'Revolving line of credit', icon: 'creditCard', group: 'debt' },
  { value: 'Auto loan', label: 'Auto Loan', subtitle: 'Vehicle financing', icon: 'auto', group: 'debt' },
  { value: 'Mortgage', label: 'Mortgage Loan', subtitle: 'Home loan with escrow tracking', icon: 'homeLoan', group: 'debt' },
  { value: 'Student loan', label: 'Student Loan', subtitle: 'Education financing', icon: 'debt', group: 'debt' },
  { value: 'Personal loan', label: 'Personal Loan', subtitle: 'Unsecured installment loan', icon: 'debt', group: 'debt' },
  { value: 'Home equity loan', label: 'Home Equity Loan', subtitle: 'Fixed-term home equity loan', icon: 'homeLoan', group: 'debt' },
  { value: 'HELOC', label: 'HELOC', subtitle: 'Unavailable', icon: 'homeLoan', group: 'debt', unavailable: true },
  { value: 'Small business loan', label: 'Small Business Loan', subtitle: 'Business installment loan', icon: 'debt', group: 'debt' },
  { value: 'Credit builder loan', label: 'Credit Builder Loan', subtitle: 'Credit-building installment loan', icon: 'debt', group: 'debt' },
  { value: 'Other loan', label: 'Other Loan', subtitle: 'Unlisted installment loan', icon: 'debt', group: 'debt' },
];

const CASH_TYPE_OPTIONS: readonly AccountTypeOption[] = [
  { value: 'checking', label: CASH_ACCOUNT_TYPE_LABELS.checking, subtitle: 'Everyday spending & bills (liquid cash)', icon: 'cash', group: 'cash' },
  { value: 'savings', label: CASH_ACCOUNT_TYPE_LABELS.savings, subtitle: 'Savings or high-yield account (liquid cash)', icon: 'shield', group: 'cash' },
  { value: 'cash', label: CASH_ACCOUNT_TYPE_LABELS.cash, subtitle: 'Physical cash on hand (liquid)', icon: 'cash', group: 'cash' },
  { value: 'investment_asset', label: CASH_ACCOUNT_TYPE_LABELS.investment_asset, subtitle: 'Tracked asset / manual investment (non-liquid)', icon: 'brandRise', group: 'cash' },
];

const ALL_TYPE_OPTIONS: readonly AccountTypeOption[] = [...DEBT_TYPE_OPTIONS, ...CASH_TYPE_OPTIONS];

const BUDGET_ACCOUNT_NAME_EXAMPLES: Record<UnifiedAccountType, string> = {
  'Credit card': 'e.g. Travel rewards card',
  'Auto loan': 'e.g. Car loan',
  Mortgage: 'e.g. Primary home mortgage',
  'Student loan': 'e.g. Federal student loan',
  'Personal loan': 'e.g. Credit union loan',
  'Home equity loan': 'e.g. Home renovation loan',
  'Small business loan': 'e.g. Equipment loan',
  'Credit builder loan': 'e.g. Credit builder loan',
  'Other loan': 'e.g. Installment loan',
  checking: 'e.g. Main checking',
  savings: 'e.g. High-yield savings',
  cash: 'e.g. Cash on hand',
  investment_asset: 'e.g. Brokerage account',
};

function InlineAccountField(props: FormFieldProps) {
  return (
    <FormField
      {...props}
      containerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
      labelStyle={{ flex: 1 }}
      boxStyle={{ width: '52%', minHeight: 40 }}
      inputStyle={{ textAlign: 'right', minHeight: 38, paddingVertical: 4 }}
    />
  );
}

function isCashAccountType(value: UnifiedAccountType): value is CashAccountType {
  return value === 'checking' || value === 'savings' || value === 'cash' || value === 'investment_asset';
}

export function resolveInitialUnifiedAccountType(
  filter: AccountsCategoryFilter,
  activeDebtCount: number,
  trackingMode: TrackingMode = 'all',
): UnifiedAccountType {
  if (filter === 'Auto') return 'Auto loan';
  if (filter === 'Home') return 'Mortgage';
  if (trackingMode === 'assets') return 'checking';
  if (trackingMode === 'debt') {
    if (filter === 'Personal Loans') return 'Personal loan';
    return 'Credit card';
  }
  if (filter === 'Cash & Assets') return 'checking';
  if (filter === 'Personal Loans') return 'Personal loan';
  if (filter === 'All' && activeDebtCount === 0) return 'checking';
  return 'Credit card';
}

function validateDebtDraft(draft: DebtDetailsDraft, currencyCode: string): string | null {
  const balanceNum = parseMoneyInput(draft.balance, currencyCode, true);
  const aprNum = parsePercentInput(draft.apr);
  const isStudentLoan = draft.category === 'Student loan';
  const minNum = balanceNum === null || aprNum === null
    ? null
    : draft.minimumMode === 'auto'
      ? estimateMinimumPayment(balanceNum, aprNum, currencyCode)
      : parseMoneyInput(isStudentLoan && !draft.minimumPayment.trim() ? '0' : draft.minimumPayment, currencyCode);
  const escrowNum = draft.category === 'Mortgage' && draft.mortgageEscrow.trim()
    ? parseMoneyInput(draft.mortgageEscrow, currencyCode)
    : null;

  if (!draft.name.trim()) return 'Please enter a name for this debt account.';
  if (balanceNum === null) return 'Please enter a valid balance.';
  if (aprNum === null || aprNum < 0 || aprNum > 100) {
    return 'Please enter a valid APR percentage between 0% and 100%.';
  }
  if (minNum === null || minNum < 0 || (!isStudentLoan && balanceNum > 0 && minNum <= 0)) {
    if (draft.category !== 'Credit card') return 'Please enter a valid monthly payment.';
    return balanceNum > 0
      ? 'Please enter a minimum monthly payment greater than zero for a positive balance.'
      : 'Please enter a valid minimum monthly payment.';
  }
  if (draft.category === 'Mortgage' && draft.mortgageEscrow.trim() && (escrowNum === null || escrowNum < 0 || escrowNum > minNum)) {
    return 'Mortgage escrow must be a valid amount between zero and the monthly payment.';
  }
  const breakdownCheck = validateLoanPaymentBreakdownDraft({
    category: draft.category,
    minimumPayment: minNum,
    principalInput: draft.defaultPrincipal ?? '',
    interestInput: draft.defaultInterest ?? '',
    escrowInput: draft.mortgageEscrow,
    currencyCode,
  });
  if (!breakdownCheck.valid) return breakdownCheck.error;

  const dueDayNum = draft.dueDay.trim() ? Number(draft.dueDay.trim()) : null;
  if (dueDayNum !== null && (!Number.isInteger(dueDayNum) || dueDayNum < 1 || dueDayNum > 31)) {
    return 'Due day must be between 1 and 31.';
  }
  if (isStudentLoan && (minNum > 0) !== (dueDayNum !== null)) {
    return 'Enter a monthly payment and due date, or leave both unset.';
  }
  if (balanceNum > 0 && draft.category !== 'Credit card' && !isStudentLoan && dueDayNum === null) {
    return 'Please select a due day for this loan.';
  }

  const origNum = draft.originalBalance.trim() ? parseMoneyInput(draft.originalBalance, currencyCode) : null;
  if (draft.originalBalance.trim() && (origNum === null || origNum <= 0)) {
    return 'Please enter a valid original balance greater than zero.';
  }

  if (draft.category === 'Credit card') {
    const limitNum = draft.creditLimit.trim() ? parseMoneyInput(draft.creditLimit, currencyCode) : null;
    if (draft.creditLimit.trim() && (limitNum === null || limitNum <= 0)) {
      return 'Please enter a valid credit limit greater than zero.';
    }
    const annualFeeNum = draft.annualFeeAmount.trim() ? parseMoneyInput(draft.annualFeeAmount, currencyCode) : null;
    if (draft.annualFeeAmount.trim() && (annualFeeNum === null || annualFeeNum <= 0)) {
      return 'Enter a valid annual fee amount greater than zero.';
    }
    if ((annualFeeNum == null) !== !draft.annualFeeNextDate.trim()) {
      return 'Enter both the annual fee amount and next renewal date, or clear both.';
    }
    if (draft.annualFeeNextDate.trim()) {
      try {
        parseDateOnly(draft.annualFeeNextDate.trim());
      } catch {
        return 'Enter the next annual-fee date as YYYY-MM-DD.';
      }
    }
  }
  return null;
}

export type UnifiedAccountEditorModalProps = {
  visible: boolean;
  initialFilter: AccountsCategoryFilter;
  initialAccountType?: UnifiedAccountType;
  lockAccountType?: boolean;
  activeDebtCount: number;
  trackingMode?: TrackingMode;
  currencyCode: string;
  currencySymbol: string;
  householdTimeZone?: string;
  canEdit?: boolean;
  externalError?: string;
  onClose: () => void;
  onSaveNewDebt?: (draft: DebtDetailsDraft) => Promise<boolean>;
  onFallbackDebtAdd?: () => void;
  onUpsertCashAccount?: (account: CashAccount) => Promise<unknown>;
};

export const UnifiedAccountEditorModal = memo(function UnifiedAccountEditorModal({
  visible,
  initialFilter,
  initialAccountType,
  lockAccountType = false,
  activeDebtCount,
  trackingMode = 'all',
  currencyCode,
  currencySymbol,
  householdTimeZone,
  canEdit = true,
  externalError = '',
  onClose,
  onSaveNewDebt,
  onFallbackDebtAdd,
  onUpsertCashAccount,
}: UnifiedAccountEditorModalProps) {
  const insets = useSafeAreaInsets();
  const { isLight, palette, ctaBg, ctaFg } = useNativeAppearance();

  const [accountType, setAccountType] = useState<UnifiedAccountType>(() =>
    initialAccountType ?? resolveInitialUnifiedAccountType(initialFilter, activeDebtCount, trackingMode),
  );
  const [name, setName] = useState('');
  const [balance, setBalance] = useState('');

  // Debt fields
  const [originalBalance, setOriginalBalance] = useState('');
  const [apr, setApr] = useState('');
  const [minimumPayment, setMinimumPayment] = useState('');
  const [minimumMode, setMinimumMode] = useState<'auto' | 'manual'>('auto');
  const [mortgageEscrow, setMortgageEscrow] = useState('');
  const [defaultPrincipal, setDefaultPrincipal] = useState('');
  const [defaultInterest, setDefaultInterest] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [annualFeeAmount, setAnnualFeeAmount] = useState('');
  const [annualFeeNextDate, setAnnualFeeNextDate] = useState('');
  const [showMoreDetails, setShowMoreDetails] = useState(false);

  // Cash & Asset fields
  const [institution, setInstitution] = useState('');
  const [apy, setApy] = useState('');
  const [note, setNote] = useState('');

  // Pickers & submission state
  const [showTypePicker, setShowTypePicker] = useState(false);
  const [primaryTypeRowsHeight, setPrimaryTypeRowsHeight] = useState<number | null>(null);
  const [showDuePicker, setShowDuePicker] = useState(false);
  const [showRenewalPicker, setShowRenewalPicker] = useState(false);
  const [localError, setLocalError] = useState('');
  const [saving, setSaving] = useState(false);
  const actionBusyRef = useRef(false);
  const prevVisibleRef = useRef(false);

  useEffect(() => {
    if (visible && !prevVisibleRef.current) {
      setAccountType(initialAccountType ?? resolveInitialUnifiedAccountType(initialFilter, activeDebtCount, trackingMode));
      setName('');
      setBalance('');
      setOriginalBalance('');
      setApr('');
      setMinimumPayment('');
      setMinimumMode('auto');
      setMortgageEscrow('');
      setDefaultPrincipal('');
      setDefaultInterest('');
      setDueDay('');
      setCreditLimit('');
      setAnnualFeeAmount('');
      setAnnualFeeNextDate('');
      setShowMoreDetails(false);
      setInstitution('');
      setApy('');
      setNote('');
      setShowTypePicker(false);
      setShowDuePicker(false);
      setShowRenewalPicker(false);
      setLocalError('');
      setSaving(false);
      actionBusyRef.current = false;
    }
    prevVisibleRef.current = visible;
  }, [visible, initialFilter, initialAccountType, activeDebtCount, trackingMode]);

  if (!visible) return null;

  const isCash = isCashAccountType(accountType);
  const AccountNameField = isCash ? FormField : InlineAccountField;
  const selectedTypeMeta = ALL_TYPE_OPTIONS.find(opt => opt.value === accountType) ?? ALL_TYPE_OPTIONS[0];
  const namePlaceholder = initialAccountType
    ? BUDGET_ACCOUNT_NAME_EXAMPLES[accountType]
    : isCash ? 'e.g., Main Checking' : 'e.g., Sapphire Card';
  const parsedBalance = parseMoneyInput(balance, currencyCode, true);
  const parsedApr = parsePercentInput(apr);
  const autoEstimatedMin = parsedBalance !== null && parsedBalance > 0
    ? estimateMinimumPayment(parsedBalance, parsedApr !== null && parsedApr >= 0 ? parsedApr : 0, currencyCode)
    : 0;
  const parsedDueDay = dueDay.trim() ? Number(dueDay.trim()) : null;
  const isCreditCard = accountType === 'Credit card';
  const isStudentLoan = accountType === 'Student loan';
  const isSplitLoan = accountType === 'Mortgage' || accountType === 'Auto loan';
  const requiresDueDay = !isCash && !isCreditCard && (isStudentLoan
    ? (parseMoneyInput(minimumPayment, currencyCode) ?? 0) > 0
    : (parsedBalance ?? 0) > 0);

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

  const handleSave = async () => {
    if (!canEdit || saving || actionBusyRef.current) return;
    Keyboard.dismiss();

    if (isCash) {
      if (!onUpsertCashAccount) {
        setLocalError('Cash account saving is unavailable.');
        return;
      }
      const trimmedName = name.trim();
      const parsedCashBalance = balance.trim() === '' ? 0 : parseMoneyInput(balance, currencyCode, true);
      if (!trimmedName) {
        setLocalError('Enter an account name.');
        return;
      }
      if (parsedCashBalance === null || !Number.isFinite(parsedCashBalance)) {
        setLocalError('Enter a valid balance.');
        return;
      }
      let parsedApy: number | null = null;
      if (apy.trim() !== '') {
        const apyVal = parsePercentInput(apy);
        if (apyVal === null || apyVal < 0 || apyVal > 100) {
          setLocalError('APY must be between 0 and 100.');
          return;
        }
        parsedApy = apyVal;
      }
      const now = new Date().toISOString();
      const candidate: CashAccount = {
        id: Crypto.randomUUID(),
        name: trimmedName,
        accountType,
        balance: parsedCashBalance,
        institution: institution.trim() ? institution.trim() : null,
        note: note.trim() ? note.trim() : null,
        apy: parsedApy,
        lastReconciledAt: null,
        createdAt: now,
        updatedAt: now,
      };
      try {
        validateCashAccount(candidate, currencyCode);
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : 'Invalid cash account details.');
        return;
      }
      actionBusyRef.current = true;
      setSaving(true);
      setLocalError('');
      try {
        await onUpsertCashAccount(candidate);
        onClose();
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : 'Unable to save cash account.');
      } finally {
        actionBusyRef.current = false;
        setSaving(false);
      }
      return;
    }

    if (!onSaveNewDebt) {
      if (onFallbackDebtAdd) {
        onClose();
        onFallbackDebtAdd();
      } else {
        setLocalError('Debt account saving is unavailable.');
      }
      return;
    }

    const draft: DebtDetailsDraft = {
      category: accountType as DebtCategory,
      name,
      balance,
      originalBalance,
      apr,
      minimumPayment,
      minimumMode: isCreditCard ? minimumMode : 'manual',
      mortgageEscrow: accountType === 'Mortgage' ? mortgageEscrow : '',
      defaultPrincipal: isSplitLoan ? defaultPrincipal : '',
      defaultInterest: isSplitLoan ? defaultInterest : '',
      dueDay,
      creditLimit,
      annualFeeAmount,
      annualFeeNextDate,
    };
    const validationError = validateDebtDraft(draft, currencyCode);
    if (validationError) {
      setLocalError(validationError);
      return;
    }

    actionBusyRef.current = true;
    setSaving(true);
    setLocalError('');
    try {
      const ok = await onSaveNewDebt(draft);
      if (ok) {
        onClose();
      } else {
        setLocalError(externalError || 'Unable to save debt account.');
      }
    } catch (err) {
      setLocalError(err instanceof Error && err.message ? err.message : 'Unable to save debt account.');
    } finally {
      actionBusyRef.current = false;
      setSaving(false);
    }
  };

  const displayedError = localError || externalError;
  const requestClose = () => {
    if (!lockAccountType || !actionBusyRef.current) onClose();
  };

  return (
    <SheetModal
      visible={visible}
      onClose={requestClose}
      contentSized
      closeLabel="Close add account"
      footer={(
        <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface, gap: 8 }}>
          {displayedError ? (
            <Text style={[ui.small, { color: palette.neg, textAlign: 'center', fontWeight: '600' }]} accessibilityRole="alert">
              {displayedError}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save account"
            disabled={saving}
            style={{
              minHeight: 48,
              borderRadius: 12,
              backgroundColor: ctaBg,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: saving ? 0.5 : 1,
            }}
            onPress={() => void handleSave()}
          >
            <Text style={{ color: ctaFg, fontSize: 15, fontWeight: '700' }}>
              {saving ? 'Saving\u2026' : 'Save'}
            </Text>
          </Pressable>
        </View>
      )}
    >
      <View style={{ gap: 14 }}>
        <SheetFormHeader
          centered
          title={initialAccountType ? `Add ${selectedTypeMeta.label}` : 'Add Account'}
          subtitle={currencyCode}
          closeLabel="Close add account"
          onClose={requestClose}
        />

        <View style={groupedCardStyle}>
          <View style={[rowStyle, rowBorderStyle, { minHeight: 44 }]}>
            <Text style={[ui.heading, { fontSize: 15 }]}>Account details</Text>
          </View>
          {!lockAccountType ? <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Account type: ${selectedTypeMeta.label}`}
            onPress={() => {
              Keyboard.dismiss();
              setShowTypePicker(true);
            }}
            style={[rowStyle, rowBorderStyle]}
          >
            <Text style={[ui.text, { color: palette.muted }]}>Account type *</Text>
            <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
              <Text style={[ui.text, { color: palette.text, fontWeight: '600' }]}>{selectedTypeMeta.label}</Text>
              <AppIcon name="chevronDown" size={16} color={palette.brand} />
            </View>
          </Pressable> : null}
          <View style={{ paddingVertical: 10 }}>
            <AccountNameField
              label="Account name"
              required
              accessibilityLabel="Account name"
              accessibilityHint="Required"
              value={name}
              onChangeText={value => {
                setName(value);
                if (localError) setLocalError('');
              }}
              placeholder={namePlaceholder}
              maxLength={120}
            />
          </View>
        </View>

        {isCash ? (
          <View style={groupedCardStyle}>
            <View style={[rowStyle, rowBorderStyle, { minHeight: 44 }]}>
              <Text style={[ui.heading, { fontSize: 15 }]}>Account Details</Text>
            </View>
            <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
              <FormField
                label="Current balance"
                required
                prefix={currencySymbol}
                accessibilityLabel="Current balance"
                accessibilityHint="Required"
                keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
                value={balance}
                onChangeText={text => {
                  setBalance(prev => acceptMoneyEdit(prev, text, currencyCode, true));
                  if (localError) setLocalError('');
                }}
                placeholder="0.00"
              />
            </View>
            <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
              <FormField
                label="Institution"
                optional
                accessibilityLabel="Institution name"
                value={institution}
                onChangeText={setInstitution}
                placeholder="Ally, Chase..."
                maxLength={120}
              />
            </View>
            <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
              <FormField
                label="APY"
                optional
                suffix="%"
                accessibilityLabel="Annual percentage yield"
                keyboardType="decimal-pad"
                value={apy}
                onChangeText={text => setApy(prev => acceptAprEdit(prev, text))}
                placeholder="0.00"
              />
            </View>
            <View style={{ paddingVertical: 10 }}>
              <FormField
                label="Note"
                optional
                accessibilityLabel="Account note"
                value={note}
                onChangeText={setNote}
                placeholder="Optional note"
                maxLength={500}
              />
            </View>
          </View>
        ) : (
          <>
            <View style={groupedCardStyle}>
              <View style={[rowStyle, rowBorderStyle, { minHeight: 44 }]}>
                <Text style={[ui.heading, { fontSize: 15 }]}>Payment & Terms</Text>
              </View>
              <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                <InlineAccountField
                  label="Current balance"
                  required
                  prefix={currencySymbol}
                  accessibilityLabel="Current balance"
                  accessibilityHint="Required"
                  keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
                  value={balance}
                  onChangeText={text => {
                    setBalance(prev => acceptMoneyEdit(prev, text, currencyCode, true));
                    if (localError) setLocalError('');
                  }}
                  placeholder="0.00"
                />
              </View>
              <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                <InlineAccountField
                  label="Original balance"
                  optional
                  prefix={currencySymbol}
                  accessibilityLabel="Original balance"
                  keyboardType="decimal-pad"
                  value={originalBalance}
                  onChangeText={text => setOriginalBalance(prev => acceptMoneyEdit(prev, text, currencyCode))}
                  placeholder="0.00"
                />
              </View>
              <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                <InlineAccountField
                  label="APR"
                  required
                  suffix="%"
                  accessibilityLabel="APR percentage"
                  accessibilityHint="Required"
                  keyboardType="decimal-pad"
                  value={apr}
                  onChangeText={text => {
                    setApr(prev => acceptAprEdit(prev, text));
                    if (localError) setLocalError('');
                  }}
                  placeholder="0.00"
                />
              </View>
              {isCreditCard ? (
              <View style={[{ paddingVertical: 10, gap: 8 }, rowBorderStyle]}>
                <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
                  <Text style={[ui.text, { color: palette.muted }]}>Minimum payment *</Text>
                  <View style={[ui.row, { gap: 4, padding: 3, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border }]}>
                    {(['auto', 'manual'] as const).map(mode => {
                      const active = minimumMode === mode;
                      return (
                        <Pressable
                          key={mode}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          accessibilityLabel={`Minimum payment ${mode}`}
                          onPress={() => {
                            if (mode === 'manual' && !minimumPayment.trim() && autoEstimatedMin > 0) {
                              setMinimumPayment(formatEditableMoney(autoEstimatedMin, currencyCode));
                            }
                            setMinimumMode(mode);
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
                {minimumMode === 'auto' ? (
                  <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', minHeight: 32 }]}>
                    <Text style={[ui.small, { color: palette.muted }]}>Estimated minimum</Text>
                    <Text style={[ui.text, { color: palette.text, fontWeight: '700' }]}>
                      {formatCurrency(autoEstimatedMin > 0 ? autoEstimatedMin : 0, currencySymbol)}
                    </Text>
                  </View>
                ) : (
                  <InlineAccountField
                    label="Monthly minimum"
                    prefix={currencySymbol}
                    accessibilityLabel="Minimum monthly payment"
                    accessibilityHint="Required"
                    keyboardType="decimal-pad"
                    value={minimumPayment}
                    onChangeText={text => setMinimumPayment(prev => acceptMoneyEdit(prev, text, currencyCode))}
                    placeholder="0.00"
                  />
                )}
              </View>
              ) : (
                <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                  <InlineAccountField
                    label="Monthly payment"
                    required={!isStudentLoan}
                    optional={isStudentLoan}
                    prefix={currencySymbol}
                    accessibilityLabel="Monthly payment"
                    accessibilityHint={isStudentLoan ? undefined : 'Required'}
                    keyboardType="decimal-pad"
                    value={minimumPayment}
                    onChangeText={text => setMinimumPayment(prev => acceptMoneyEdit(prev, text, currencyCode))}
                    placeholder="0.00"
                  />
                </View>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={parsedDueDay ? `Due date: ${formatDayOrdinal(parsedDueDay)}` : 'Due date: Choose date'}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowDuePicker(true);
                }}
                style={rowStyle}
              >
                <Text style={[ui.text, { color: palette.muted }]}>
                  {requiresDueDay ? 'Due date *' : 'Due date'}
                </Text>
                <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
                  <Text style={[ui.text, { color: parsedDueDay ? palette.text : palette.brand, fontWeight: '600' }]}>
                    {parsedDueDay ? formatDayOrdinal(parsedDueDay) : 'Choose date'}
                  </Text>
                  <AppIcon name="calendar" size={16} color={palette.brand} />
                </View>
              </Pressable>
              {parsedDueDay !== null && Number.isInteger(parsedDueDay) && parsedDueDay >= 1 && parsedDueDay <= 31 ? (
                <Text style={[ui.small, { color: palette.muted, paddingBottom: 10 }]}>
                  {`First due date: ${formatShortDate(obligationFirstDueDate(parsedDueDay, currentHouseholdDate(householdTimeZone), currencyCode))}`}
                </Text>
              ) : null}
            </View>

            {isSplitLoan ? (
              <View style={{ gap: 8 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Advanced payment breakdown"
                  accessibilityState={{ expanded: showMoreDetails }}
                  onPress={() => setShowMoreDetails(prev => !prev)}
                  style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 }}
                >
                  <Text style={{ color: palette.brand, fontSize: 14, fontWeight: '600' }}>Advanced · Payment breakdown (Optional)</Text>
                  <AppIcon name={showMoreDetails ? 'chevronDown' : 'chevronRight'} size={15} color={palette.brand} />
                </Pressable>

                {showMoreDetails ? (() => {
                  const effMin = parseMoneyInput(minimumPayment, currencyCode) ?? 0;
                  const effEscrow = accountType === 'Mortgage' && mortgageEscrow.trim() ? (parseMoneyInput(mortgageEscrow, currencyCode) ?? 0) : 0;
                  const estSplit = parsedBalance !== null && parsedBalance > 0 && effMin > 0 && parsedApr !== null && parsedApr >= 0
                    ? suggestLoanPaymentSplit({ balance: parsedBalance, aprPercent: parsedApr, paymentAmount: effMin, escrowAmount: effEscrow, currencyCode })
                    : null;
                  return (
                    <View style={groupedCardStyle}>
                      <View style={[rowStyle, rowBorderStyle]}>
                        <Text style={[ui.small, { color: palette.muted, flex: 1 }]}>Default for future payments</Text>
                        {estSplit ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Use estimated principal and interest"
                            onPress={() => {
                              setDefaultPrincipal(formatEditableMoney(estSplit.principal, currencyCode));
                              setDefaultInterest(formatEditableMoney(estSplit.interest, currencyCode));
                            }}
                            style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: palette.selection, borderWidth: 1, borderColor: palette.brand }}
                          >
                            <Text style={{ color: palette.text, fontSize: 11.5, fontWeight: '700' }}>Use estimate</Text>
                          </Pressable>
                        ) : null}
                      </View>
                      <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                        <InlineAccountField
                          label="Principal"
                          optional
                          prefix={currencySymbol}
                          accessibilityLabel="Default principal"
                          keyboardType="decimal-pad"
                          value={defaultPrincipal}
                          onChangeText={text => setDefaultPrincipal(prev => acceptMoneyEdit(prev, text, currencyCode))}
                          placeholder={estSplit ? formatEditableMoney(estSplit.principal, currencyCode) : '0.00'}
                        />
                      </View>
                      <View style={[{ paddingVertical: 10 }, accountType === 'Mortgage' && rowBorderStyle]}>
                        <InlineAccountField
                          label="Interest"
                          optional
                          prefix={currencySymbol}
                          accessibilityLabel="Default interest"
                          keyboardType="decimal-pad"
                          value={defaultInterest}
                          onChangeText={text => setDefaultInterest(prev => acceptMoneyEdit(prev, text, currencyCode))}
                          placeholder={estSplit ? formatEditableMoney(estSplit.interest, currencyCode) : '0.00'}
                        />
                      </View>
                      {accountType === 'Mortgage' ? (
                        <View style={{ paddingVertical: 10 }}>
                          <InlineAccountField
                            label="Escrow"
                            optional
                            prefix={currencySymbol}
                            accessibilityLabel="Mortgage monthly escrow"
                            keyboardType="decimal-pad"
                            value={mortgageEscrow}
                            onChangeText={text => setMortgageEscrow(prev => acceptMoneyEdit(prev, text, currencyCode))}
                            placeholder="0.00"
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })() : null}
              </View>
            ) : null}

            {isCreditCard ? (
              <View style={{ gap: 8 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showMoreDetails }}
                  onPress={() => setShowMoreDetails(prev => !prev)}
                  style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 }}
                >
                  <Text style={{ color: palette.brand, fontSize: 14, fontWeight: '600' }}>More details</Text>
                  <AppIcon name={showMoreDetails ? 'chevronDown' : 'chevronRight'} size={15} color={palette.brand} />
                </Pressable>

                {showMoreDetails ? (
                  <View style={groupedCardStyle}>
                    <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                      <InlineAccountField
                        label="Credit limit"
                        optional
                        prefix={currencySymbol}
                        accessibilityLabel="Credit limit"
                        keyboardType="decimal-pad"
                        value={creditLimit}
                        onChangeText={text => setCreditLimit(prev => acceptMoneyEdit(prev, text, currencyCode))}
                        placeholder="0.00"
                      />
                    </View>
                    <View style={[{ paddingVertical: 10 }, rowBorderStyle]}>
                      <InlineAccountField
                        label="Annual fee"
                        optional
                        prefix={currencySymbol}
                        accessibilityLabel="Annual credit-card fee"
                        keyboardType="decimal-pad"
                        value={annualFeeAmount}
                        onChangeText={text => setAnnualFeeAmount(prev => acceptMoneyEdit(prev, text, currencyCode))}
                        placeholder="0.00"
                      />
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={annualFeeNextDate ? `Next renewal: ${formatShortDate(annualFeeNextDate)}` : 'Next renewal: Choose date'}
                      onPress={() => {
                        Keyboard.dismiss();
                        setShowRenewalPicker(true);
                      }}
                      style={rowStyle}
                    >
                      <Text style={[ui.text, { color: palette.muted }]}>Next renewal</Text>
                      <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
                        <Text style={[ui.text, { color: annualFeeNextDate ? palette.text : palette.brand, fontWeight: '600' }]}>
                          {annualFeeNextDate ? formatShortDate(annualFeeNextDate) : 'Choose date'}
                        </Text>
                        <AppIcon name="calendar" size={16} color={palette.brand} />
                      </View>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ) : null}
          </>
        )}

        <AdaptiveModal visible={showTypePicker} transparent animationType="fade" onRequestClose={() => setShowTypePicker(false)}>
          <TouchableWithoutFeedback onPress={() => setShowTypePicker(false)}>
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end' }}>
              <TouchableWithoutFeedback>
                <View style={{ backgroundColor: palette.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderColor: palette.border, maxHeight: '78%', paddingBottom: bottomInsetPadding(insets.bottom, 16) }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: palette.border }}>
                    <Text style={{ fontSize: 17, fontWeight: '700', color: palette.text }}>Select Account Type</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel="Close picker" onPress={() => setShowTypePicker(false)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                      <AppIcon name="close" size={20} color={palette.muted} />
                    </Pressable>
                  </View>
                  <ScrollView style={{ maxHeight: primaryTypeRowsHeight ?? 240, flexShrink: 1 }} contentContainerStyle={{ padding: 16, gap: 6 }} keyboardShouldPersistTaps="handled">
                    {(trackingMode === 'debt'
                      ? [{ title: 'Debt', options: DEBT_TYPE_OPTIONS }]
                      : [
                            { title: 'Debt', options: DEBT_TYPE_OPTIONS },
                            { title: 'Cash & Assets', options: CASH_TYPE_OPTIONS },
                          ]
                    ).map((group, groupIdx) => (
                      <View key={group.title} style={{ gap: 6, marginTop: groupIdx > 0 ? 10 : 0 }}>
                        <Text style={[ui.small, { fontWeight: '800', letterSpacing: 0.6, color: palette.muted, paddingHorizontal: 6, textTransform: 'uppercase' }]}>
                          {group.title}
                        </Text>
                        {group.options.map((option, optionIndex) => {
                          const selected = option.value === accountType;
                          return (
                            <Pressable
                              key={option.value}
                              accessibilityRole="button"
                              accessibilityState={{ selected, disabled: option.unavailable }}
                              disabled={option.unavailable}
                              onLayout={groupIdx === 0 && optionIndex === 3 ? ({ nativeEvent: { layout } }) => {
                                setPrimaryTypeRowsHeight(layout.y + layout.height + 16);
                              } : undefined}
                              onPress={() => {
                                if (option.unavailable) return;
                                if (option.value !== accountType) {
                                  if ((option.value === 'Credit card') !== isCreditCard) setMinimumPayment('');
                                  setDefaultPrincipal('');
                                  setDefaultInterest('');
                                  setShowMoreDetails(false);
                                }
                                setAccountType(option.value);
                                setLocalError('');
                                if (option.value !== 'Credit card') {
                                  setCreditLimit('');
                                  setAnnualFeeAmount('');
                                  setAnnualFeeNextDate('');
                                }
                                if (option.value !== 'Mortgage') setMortgageEscrow('');
                                setShowTypePicker(false);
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
                                opacity: option.unavailable ? 0.55 : 1,
                              }}
                            >
                              <View style={[ui.row, { gap: 10, flex: 1 }]}>
                                <AppIcon name={option.icon} size={18} color={selected ? palette.brand : palette.muted} />
                                <View style={{ flex: 1 }}>
                                  <Text style={{ color: selected ? palette.brand : palette.text, fontSize: 15, fontWeight: '600' }}>{option.label}</Text>
                                  <Text style={[ui.small, { color: palette.muted }]}>{option.subtitle}</Text>
                                </View>
                              </View>
                              {selected ? <AppIcon name="check" size={18} color={palette.brand} /> : null}
                            </Pressable>
                          );
                        })}
                      </View>
                    ))}
                  </ScrollView>
                </View>
              </TouchableWithoutFeedback>
            </View>
          </TouchableWithoutFeedback>
        </AdaptiveModal>

        <DueDayPickerModal
          visible={showDuePicker}
          value={parsedDueDay}
          title="Select due date"
          subtitle="Monthly payment due date"
          allowClear
          onSelect={day => setDueDay(day === null ? '' : String(day))}
          onClose={() => setShowDuePicker(false)}
        />

        <CalendarDatePickerModal
          visible={showRenewalPicker}
          value={annualFeeNextDate}
          timeZone={householdTimeZone}
          title="Annual fee next renewal"
          allowClear
          onSelect={date => setAnnualFeeNextDate(date)}
          onClose={() => setShowRenewalPicker(false)}
        />
      </View>
    </SheetModal>
  );
});
