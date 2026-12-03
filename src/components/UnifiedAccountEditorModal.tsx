import { memo, useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { Keyboard, Platform, TouchableWithoutFeedback } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable, ScrollView, Text, TextInput, View, useNativeAppearance } from './NativeAppearance';
import { AppIcon, type AppIconName } from './AppIcon';
import { AdaptiveModal } from './ModalOverlay';
import { SheetFormHeader, SheetModal } from './SheetModal';
import { CalendarDatePickerModal, DueDayPickerModal, formatShortDate } from './DatePickerModal';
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
  | CashAccountType;

type AccountTypeOption = {
  value: UnifiedAccountType;
  label: string;
  subtitle: string;
  icon: AppIconName;
  group: 'debt' | 'cash';
};

const DEBT_TYPE_OPTIONS: readonly AccountTypeOption[] = [
  { value: 'Credit card', label: 'Credit card', subtitle: 'Revolving line of credit', icon: 'creditCard', group: 'debt' },
  { value: 'Personal loan', label: 'Personal loan', subtitle: 'Unsecured installment loan', icon: 'debt', group: 'debt' },
  { value: 'Auto loan', label: 'Auto loan', subtitle: 'Vehicle financing', icon: 'auto', group: 'debt' },
  { value: 'Mortgage', label: 'Mortgage', subtitle: 'Home loan with separate escrow tracking', icon: 'homeLoan', group: 'debt' },
];

const CASH_TYPE_OPTIONS: readonly AccountTypeOption[] = [
  { value: 'checking', label: CASH_ACCOUNT_TYPE_LABELS.checking, subtitle: 'Everyday spending & bills (liquid cash)', icon: 'cash', group: 'cash' },
  { value: 'savings', label: CASH_ACCOUNT_TYPE_LABELS.savings, subtitle: 'Savings or high-yield account (liquid cash)', icon: 'shield', group: 'cash' },
  { value: 'cash', label: CASH_ACCOUNT_TYPE_LABELS.cash, subtitle: 'Physical cash on hand (liquid)', icon: 'cash', group: 'cash' },
  { value: 'investment_asset', label: CASH_ACCOUNT_TYPE_LABELS.investment_asset, subtitle: 'Tracked asset / manual investment (non-liquid)', icon: 'brandRise', group: 'cash' },
];

const ALL_TYPE_OPTIONS: readonly AccountTypeOption[] = [...DEBT_TYPE_OPTIONS, ...CASH_TYPE_OPTIONS];

function isCashAccountType(value: UnifiedAccountType): value is CashAccountType {
  return value === 'checking' || value === 'savings' || value === 'cash' || value === 'investment_asset';
}

export function resolveInitialUnifiedAccountType(
  filter: AccountsCategoryFilter,
  activeDebtCount: number,
  trackingMode: TrackingMode = 'all',
): UnifiedAccountType {
  if (trackingMode === 'assets') return 'checking';
  if (trackingMode === 'debt') {
    if (filter === 'Auto') return 'Auto loan';
    if (filter === 'Home') return 'Mortgage';
    if (filter === 'Personal Loans') return 'Personal loan';
    return 'Credit card';
  }
  if (filter === 'Cash & Assets') return 'checking';
  if (filter === 'Auto') return 'Auto loan';
  if (filter === 'Home') return 'Mortgage';
  if (filter === 'Personal Loans') return 'Personal loan';
  if (filter === 'All' && activeDebtCount === 0) return 'checking';
  return 'Credit card';
}

function validateDebtDraft(draft: DebtDetailsDraft, currencyCode: string): string | null {
  const balanceNum = parseMoneyInput(draft.balance, currencyCode, true);
  const aprNum = parsePercentInput(draft.apr);
  const minNum = balanceNum === null || aprNum === null
    ? null
    : draft.minimumMode === 'auto'
      ? estimateMinimumPayment(balanceNum, aprNum, currencyCode)
      : parseMoneyInput(draft.minimumPayment, currencyCode);
  const escrowNum = draft.category === 'Mortgage' && draft.mortgageEscrow.trim()
    ? parseMoneyInput(draft.mortgageEscrow, currencyCode)
    : null;

  if (!draft.name.trim()) return 'Please enter a name for this debt account.';
  if (balanceNum === null) return 'Please enter a valid balance.';
  if (aprNum === null || aprNum < 0 || aprNum > 100) {
    return 'Please enter a valid APR percentage between 0% and 100%.';
  }
  if (minNum === null || minNum < 0 || (balanceNum > 0 && minNum <= 0)) {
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
  if (balanceNum > 0 && (draft.category === 'Mortgage' || draft.category === 'Auto loan') && dueDayNum === null) {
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
    resolveInitialUnifiedAccountType(initialFilter, activeDebtCount, trackingMode),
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
  const [showDuePicker, setShowDuePicker] = useState(false);
  const [showRenewalPicker, setShowRenewalPicker] = useState(false);
  const [localError, setLocalError] = useState('');
  const [saving, setSaving] = useState(false);
  const actionBusyRef = useRef(false);
  const prevVisibleRef = useRef(false);

  useEffect(() => {
    if (visible && !prevVisibleRef.current) {
      setAccountType(resolveInitialUnifiedAccountType(initialFilter, activeDebtCount, trackingMode));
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
  }, [visible, initialFilter, activeDebtCount, trackingMode]);

  if (!visible) return null;

  const isCash = isCashAccountType(accountType);
  const selectedTypeMeta = ALL_TYPE_OPTIONS.find(opt => opt.value === accountType) ?? ALL_TYPE_OPTIONS[0];
  const parsedBalance = parseMoneyInput(balance, currencyCode, true);
  const parsedApr = parsePercentInput(apr);
  const autoEstimatedMin = parsedBalance !== null && parsedBalance > 0
    ? estimateMinimumPayment(parsedBalance, parsedApr !== null && parsedApr >= 0 ? parsedApr : 0, currencyCode)
    : 0;
  const parsedDueDay = dueDay.trim() ? Number(dueDay.trim()) : null;
  const isCreditCard = accountType === 'Credit card';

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
      minimumMode,
      mortgageEscrow,
      defaultPrincipal,
      defaultInterest,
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
      setLocalError(err instanceof Error ? err.message : 'Unable to save debt account.');
    } finally {
      actionBusyRef.current = false;
      setSaving(false);
    }
  };

  const displayedError = localError || externalError;

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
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
          title="Add Account"
          subtitle={currencyCode}
          closeLabel="Close add account"
          onClose={onClose}
        />

        <View style={groupedCardStyle}>
          <View style={[rowStyle, rowBorderStyle, { minHeight: 44 }]}>
            <Text style={[ui.heading, { fontSize: 15 }]}>Account details</Text>
          </View>
          <Pressable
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
          </Pressable>
          <View style={rowStyle}>
            <Text style={[ui.text, { color: palette.muted }]}>Account name *</Text>
            <TextInput
              accessibilityLabel="Account name"
              accessibilityHint="Required"
              style={[inlineInputStyle, { flex: 1, minWidth: 110 }]}
              value={name}
              onChangeText={value => {
                setName(value);
                if (localError) setLocalError('');
              }}
              placeholder={isCash ? 'e.g., Main Checking' : 'e.g., Sapphire Card'}
              placeholderTextColor={palette.muted}
              maxLength={120}
            />
          </View>
        </View>

        {isCash ? (
          <View style={groupedCardStyle}>
            <View style={[rowStyle, rowBorderStyle, { minHeight: 44 }]}>
              <Text style={[ui.heading, { fontSize: 15 }]}>Account Details</Text>
            </View>
            <View style={[rowStyle, rowBorderStyle]}>
              <Text style={[ui.text, { color: palette.muted }]}>Current balance *</Text>
              <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                <TextInput
                  accessibilityLabel="Current balance"
                  accessibilityHint="Required"
                  style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
                  keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
                  value={balance}
                  onChangeText={text => {
                    setBalance(prev => acceptMoneyEdit(prev, text, currencyCode, true));
                    if (localError) setLocalError('');
                  }}
                  placeholder="0.00"
                  placeholderTextColor={palette.muted}
                />
              </View>
            </View>
            <View style={[rowStyle, rowBorderStyle]}>
              <Text style={[ui.text, { color: palette.muted }]}>Institution</Text>
              <TextInput
                accessibilityLabel="Institution name"
                style={[inlineInputStyle, { flex: 1, minWidth: 110 }]}
                value={institution}
                onChangeText={setInstitution}
                placeholder="Optional (Ally, Chase...)"
                placeholderTextColor={palette.muted}
                maxLength={120}
              />
            </View>
            <View style={[rowStyle, rowBorderStyle]}>
              <Text style={[ui.text, { color: palette.muted }]}>APY %</Text>
              <View style={[ui.row, { flex: 1, justifyContent: 'flex-end', gap: 4 }]}>
                <TextInput
                  accessibilityLabel="Annual percentage yield"
                  style={[inlineInputStyle, { flex: 1, minWidth: 72 }]}
                  keyboardType="decimal-pad"
                  value={apy}
                  onChangeText={text => setApy(prev => acceptAprEdit(prev, text))}
                  placeholder="Optional"
                  placeholderTextColor={palette.muted}
                />
                <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>%</Text>
              </View>
            </View>
            <View style={rowStyle}>
              <Text style={[ui.text, { color: palette.muted }]}>Note</Text>
              <TextInput
                accessibilityLabel="Account note"
                style={[inlineInputStyle, { flex: 1, minWidth: 110 }]}
                value={note}
                onChangeText={setNote}
                placeholder="Optional note"
                placeholderTextColor={palette.muted}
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
              <View style={[rowStyle, rowBorderStyle]}>
                <Text style={[ui.text, { color: palette.muted }]}>Current balance *</Text>
                <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                  <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                  <TextInput
                    accessibilityLabel="Current balance"
                    accessibilityHint="Required"
                    style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
                    keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
                    value={balance}
                    onChangeText={text => {
                      setBalance(prev => acceptMoneyEdit(prev, text, currencyCode, true));
                      if (localError) setLocalError('');
                    }}
                    placeholder="0.00"
                    placeholderTextColor={palette.muted}
                  />
                </View>
              </View>
              <View style={[rowStyle, rowBorderStyle]}>
                <Text style={[ui.text, { color: palette.muted }]}>Original balance</Text>
                <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                  <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                  <TextInput
                    accessibilityLabel="Original balance"
                    style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
                    keyboardType="decimal-pad"
                    value={originalBalance}
                    onChangeText={text => setOriginalBalance(prev => acceptMoneyEdit(prev, text, currencyCode))}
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
                    value={apr}
                    onChangeText={text => {
                      setApr(prev => acceptAprEdit(prev, text));
                      if (localError) setLocalError('');
                    }}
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
                  <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', minHeight: 40 }]}>
                    <Text style={[ui.small, { color: palette.muted }]}>Monthly minimum</Text>
                    <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                      <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                      <TextInput
                        accessibilityLabel="Minimum monthly payment"
                        accessibilityHint="Required"
                        style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
                        keyboardType="decimal-pad"
                        value={minimumPayment}
                        onChangeText={text => setMinimumPayment(prev => acceptMoneyEdit(prev, text, currencyCode))}
                        placeholder="0.00"
                        placeholderTextColor={palette.muted}
                      />
                    </View>
                  </View>
                )}
              </View>
              {accountType === 'Mortgage' ? (
                <View style={[rowStyle, rowBorderStyle]}>
                  <Text style={[ui.text, { color: palette.muted }]}>Monthly escrow</Text>
                  <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                    <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                    <TextInput
                      accessibilityLabel="Mortgage monthly escrow"
                      style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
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
                accessibilityLabel={parsedDueDay ? `Due day: Day ${parsedDueDay}` : 'Due day: Choose day'}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowDuePicker(true);
                }}
                style={rowStyle}
              >
                <Text style={[ui.text, { color: palette.muted }]}>
                  {accountType === 'Mortgage' || accountType === 'Auto loan' ? 'Due day *' : 'Due day'}
                </Text>
                <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
                  <Text style={[ui.text, { color: parsedDueDay ? palette.text : palette.brand, fontWeight: '600' }]}>
                    {parsedDueDay ? `Day ${parsedDueDay}` : 'Choose day'}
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

            {(accountType === 'Mortgage' || accountType === 'Auto loan') ? (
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
                  const effMin = minimumMode === 'auto' ? autoEstimatedMin : (parseMoneyInput(minimumPayment, currencyCode) ?? 0);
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
                      <View style={[rowStyle, rowBorderStyle]}>
                        <Text style={[ui.text, { color: palette.muted }]}>Principal</Text>
                        <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                          <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                          <TextInput
                            accessibilityLabel="Default principal"
                            style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
                            keyboardType="decimal-pad"
                            value={defaultPrincipal}
                            onChangeText={text => setDefaultPrincipal(prev => acceptMoneyEdit(prev, text, currencyCode))}
                            placeholder={estSplit ? formatEditableMoney(estSplit.principal, currencyCode) : 'Optional'}
                            placeholderTextColor={palette.muted}
                          />
                        </View>
                      </View>
                      <View style={rowStyle}>
                        <Text style={[ui.text, { color: palette.muted }]}>Interest</Text>
                        <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                          <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                          <TextInput
                            accessibilityLabel="Default interest"
                            style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
                            keyboardType="decimal-pad"
                            value={defaultInterest}
                            onChangeText={text => setDefaultInterest(prev => acceptMoneyEdit(prev, text, currencyCode))}
                            placeholder={estSplit ? formatEditableMoney(estSplit.interest, currencyCode) : 'Optional'}
                            placeholderTextColor={palette.muted}
                          />
                        </View>
                      </View>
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
                    <View style={[rowStyle, rowBorderStyle]}>
                      <Text style={[ui.text, { color: palette.muted }]}>Credit limit</Text>
                      <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                        <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                        <TextInput
                          accessibilityLabel="Credit limit"
                          style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
                          keyboardType="decimal-pad"
                          value={creditLimit}
                          onChangeText={text => setCreditLimit(prev => acceptMoneyEdit(prev, text, currencyCode))}
                          placeholder="Optional"
                          placeholderTextColor={palette.muted}
                        />
                      </View>
                    </View>
                    <View style={[rowStyle, rowBorderStyle]}>
                      <Text style={[ui.text, { color: palette.muted }]}>Annual fee</Text>
                      <View style={[ui.row, { flex: 1, justifyContent: 'flex-start', gap: 4 }]}>
                        <Text style={[ui.text, { color: palette.muted, fontWeight: '600' }]}>{currencySymbol}</Text>
                        <TextInput
                          accessibilityLabel="Annual credit-card fee"
                          style={[inlineInputStyle, { flex: 1, minWidth: 90, textAlign: 'left' }]}
                          keyboardType="decimal-pad"
                          value={annualFeeAmount}
                          onChangeText={text => setAnnualFeeAmount(prev => acceptMoneyEdit(prev, text, currencyCode))}
                          placeholder="Optional"
                          placeholderTextColor={palette.muted}
                        />
                      </View>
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
                  <ScrollView style={{ maxHeight: 440 }} contentContainerStyle={{ padding: 16, gap: 6 }} keyboardShouldPersistTaps="handled">
                    {(trackingMode === 'debt'
                      ? [{ title: 'Debt', options: DEBT_TYPE_OPTIONS }]
                      : trackingMode === 'assets'
                        ? [{ title: 'Cash & Assets', options: CASH_TYPE_OPTIONS }]
                        : [
                            { title: 'Debt', options: DEBT_TYPE_OPTIONS },
                            { title: 'Cash & Assets', options: CASH_TYPE_OPTIONS },
                          ]
                    ).map((group, groupIdx) => (
                      <View key={group.title} style={{ gap: 6, marginTop: groupIdx > 0 ? 10 : 0 }}>
                        <Text style={[ui.small, { fontWeight: '800', letterSpacing: 0.6, color: palette.muted, paddingHorizontal: 6, textTransform: 'uppercase' }]}>
                          {group.title}
                        </Text>
                        {group.options.map(option => {
                          const selected = option.value === accountType;
                          return (
                            <Pressable
                              key={option.value}
                              accessibilityRole="button"
                              accessibilityState={{ selected }}
                              onPress={() => {
                                setAccountType(option.value);
                                setLocalError('');
                                if (option.value !== 'Credit card') {
                                  setCreditLimit('');
                                  setAnnualFeeAmount('');
                                  setAnnualFeeNextDate('');
                                  setShowMoreDetails(false);
                                }
                                if (option.value !== 'Mortgage') {
                                  setMortgageEscrow('');
      setDefaultPrincipal('');
      setDefaultInterest('');
                                }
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
          title="Select due day"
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
