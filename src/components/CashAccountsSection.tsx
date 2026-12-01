import { memo, useMemo, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { TextInput, TouchableWithoutFeedback } from 'react-native';
import { Pressable, Text, View, appearanceColor, useNativeAppearance } from './NativeAppearance';
import { AppIcon, type AppIconName } from './AppIcon';
import { AmountText } from './AmountText';
import { Card, ui } from './FinancialScreen';
import { ConfirmModal } from './ConfirmModal';
import { InformationButton as InfoButton } from './InformationSheet';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { SheetFormHeader, SheetModal } from './SheetModal';
import {
  CASH_ACCOUNT_TYPES,
  CASH_ACCOUNT_TYPE_LABELS,
  calculateEmergencyFundRunway,
  calculateNetWorth,
  validateCashAccount,
  type CashAccount,
  type CashAccountType,
  type SavingsGoal,
} from '../finance/cash-accounts';
import { addMoney, makeMoney, moneyFromMajor, moneyToMajor, type Money } from '../finance/money';
import type { RecurringBill } from '../finance/recurring-bills';
import type { LoanBillPairingMap } from '../finance/loan-bill-pairing';
import {
  acceptAprEdit,
  acceptMoneyEdit,
  formatCurrency,
  formatEditableMoney,
  parseMoneyInput,
  parsePercentInput,
  type DebtItem,
  type IrregularBillSchedule,
} from '../onboarding-domain';

const ACCOUNT_TYPE_OPTIONS: readonly DropdownOption<CashAccountType>[] = CASH_ACCOUNT_TYPES.map(type => ({
  value: type,
  label: CASH_ACCOUNT_TYPE_LABELS[type],
  subtitle:
    type === 'checking'
      ? 'Everyday spending & bills (liquid cash)'
      : type === 'savings'
        ? 'Savings or high-yield account (liquid cash)'
        : type === 'cash'
          ? 'Physical cash on hand (liquid)'
          : 'Tracked asset / manual investment (non-liquid)',
  icon: type === 'investment_asset' ? 'brandRise' : 'cash',
}));

function accountTypeIcon(type: CashAccountType): AppIconName {
  if (type === 'investment_asset') return 'brandRise';
  if (type === 'savings') return 'shield';
  return 'cash';
}

const EMPTY_SAVINGS_GOALS: readonly SavingsGoal[] = [];

export type CashAccountsSectionProps = {
  cashAccounts: CashAccount[];
  savingsGoals?: readonly SavingsGoal[];
  debts: DebtItem[];
  recurringBills: RecurringBill[];
  loanBillPairingByDebtId?: LoanBillPairingMap;
  archivedPaidOffDebtIds?: readonly string[];
  irregularBillScheduleByBillId?: Readonly<Record<string, IrregularBillSchedule>>;
  currencyCode: string;
  currencySymbol: string;
  canEdit?: boolean;
  showSummaryCard?: boolean;
  showAccountsList?: boolean;
  onUpsertCashAccount: (account: CashAccount) => Promise<unknown>;
  onDeleteCashAccount: (accountId: string) => Promise<unknown>;
  onReconcileCashAccount: (account: CashAccount, verifiedBalance: number, note?: string) => Promise<unknown>;
};

export const CashAccountsSection = memo(function CashAccountsSection({
  cashAccounts,
  savingsGoals = EMPTY_SAVINGS_GOALS,
  debts,
  recurringBills,
  loanBillPairingByDebtId,
  archivedPaidOffDebtIds,
  irregularBillScheduleByBillId,
  currencyCode,
  currencySymbol,
  canEdit = true,
  showSummaryCard = true,
  showAccountsList = true,
  onUpsertCashAccount,
  onDeleteCashAccount,
  onReconcileCashAccount,
}: CashAccountsSectionProps) {
  const { isLight, isInspire, accentColor, palette, ctaBg, ctaFg } = useNativeAppearance();
  const posInk = palette.posInk;
  const negInk = palette.neg;

  const netWorth = useMemo(
    () =>
      calculateNetWorth({
        cashAccounts,
        debts,
        archivedPaidOffDebtIds,
        currencyCode,
      }),
    [cashAccounts, debts, archivedPaidOffDebtIds, currencyCode],
  );

  const allocatedAmountByAccountId = useMemo(() => {
    const totals = new Map<string, Money>();
    for (const goal of savingsGoals) {
      if (!goal.active || !goal.linkedCashAccountId) continue;
      const saved = moneyFromMajor(Math.max(0, goal.savedAmount), currencyCode);
      const current = totals.get(goal.linkedCashAccountId) ?? makeMoney(currencyCode, 0);
      totals.set(goal.linkedCashAccountId, addMoney(current, saved));
    }
    const result = new Map<string, number>();
    for (const [accountId, money] of totals.entries()) {
      result.set(accountId, moneyToMajor(money));
    }
    return result;
  }, [savingsGoals, currencyCode]);

  const runway = useMemo(
    () =>
      calculateEmergencyFundRunway({
        cashAccounts,
        recurringBills,
        debts,
        loanBillPairingByDebtId,
        archivedPaidOffDebtIds,
        irregularBillScheduleByBillId,
        currencyCode,
      }),
    [
      cashAccounts,
      recurringBills,
      debts,
      loanBillPairingByDebtId,
      archivedPaidOffDebtIds,
      irregularBillScheduleByBillId,
      currencyCode,
    ],
  );

  const [detailAccountId, setDetailAccountId] = useState<string | null>(null);
  const [editingAccount, setEditingAccount] = useState<CashAccount | null>(null);
  const [editorVisible, setEditorVisible] = useState(false);

  const [reconcilingAccount, setReconcilingAccount] = useState<CashAccount | null>(null);
  const [reconcileBalanceInput, setReconcileBalanceInput] = useState('');
  const [reconcileNoteInput, setReconcileNoteInput] = useState('');
  const [reconcileError, setReconcileError] = useState('');
  const [reconcilingBusy, setReconcilingBusy] = useState(false);

  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState<CashAccount | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const detailAccount = useMemo(
    () => (detailAccountId ? cashAccounts.find(acc => acc.id === detailAccountId) ?? null : null),
    [cashAccounts, detailAccountId],
  );

  const openEditModal = (account: CashAccount) => {
    setDetailAccountId(null);
    setEditingAccount(account);
    setEditorVisible(true);
  };

  const openReconcileModal = (account: CashAccount) => {
    setDetailAccountId(null);
    setReconcilingAccount(account);
    setReconcileBalanceInput(formatEditableMoney(account.balance, currencyCode));
    setReconcileNoteInput('');
    setReconcileError('');
  };

  const openDeleteConfirm = (account: CashAccount) => {
    setDetailAccountId(null);
    setConfirmDeleteAccount(account);
  };

  const handleSaveReconcile = async () => {
    if (!canEdit || !reconcilingAccount || reconcilingBusy) return;
    const parsed = parseMoneyInput(reconcileBalanceInput, currencyCode, true);
    if (parsed === null || !Number.isFinite(parsed)) {
      setReconcileError('Enter a valid statement balance.');
      return;
    }
    setReconcilingBusy(true);
    setReconcileError('');
    try {
      await onReconcileCashAccount(
        reconcilingAccount,
        parsed,
        reconcileNoteInput.trim() ? reconcileNoteInput.trim() : undefined,
      );
      setReconcilingAccount(null);
    } catch (err) {
      setReconcileError(err instanceof Error ? err.message : 'Reconciliation failed.');
    } finally {
      setReconcilingBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!canEdit || !confirmDeleteAccount || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await onDeleteCashAccount(confirmDeleteAccount.id);
      setConfirmDeleteAccount(null);
    } catch {
      setConfirmDeleteAccount(null);
    } finally {
      setDeletingBusy(false);
    }
  };

  const runwayDisplay =
    runway.status === 'available' && runway.runwayMonths !== null
      ? `${runway.runwayMonths.toFixed(1)} mo`
      : runway.status === 'no_essentials'
        ? (runway.liquidCash > 0 ? 'Add essentials' : '—')
        : '0.0 mo';

  const netWorthColor = netWorth.netWorth > 0 ? posInk : netWorth.netWorth < 0 ? negInk : palette.text;

  return (
    <View style={{ gap: 12 }}>
      {showSummaryCard ? (
        <Card style={{ padding: 16, borderRadius: 18, gap: 12, borderColor: palette.cardBorder }}>
          <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
            <View style={[ui.row, { gap: 8, alignItems: 'center', flex: 1 }]}>
              <Text style={[ui.small, { fontWeight: '800', letterSpacing: 0.7, color: palette.muted }]}>
                NET WORTH & RUNWAY
              </Text>
              <InfoButton
                label="Net Worth & Emergency Runway"
                detail={`Net Worth equals Total Assets (${formatCurrency(netWorth.totalAssets, currencySymbol)}) minus Active Debt (${formatCurrency(netWorth.totalDebt, currencySymbol)}).\n\nEmergency Fund Runway divides Liquid Cash (Checking + Savings + Cash = ${formatCurrency(runway.liquidCash, currencySymbol)}) by monthly core bills & minimum payments (${formatCurrency(runway.monthlyCoreEssentials, currencySymbol)}/mo). Investments & manual assets count toward Net Worth but are excluded from liquid runway.`}
              />
            </View>
          </View>

          <View style={[ui.row, { alignItems: 'stretch', gap: 10 }]}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={ui.small}>Net worth</Text>
              <AmountText
                value={`${netWorth.netWorth < 0 ? '-' : ''}${formatCurrency(Math.abs(netWorth.netWorth), currencySymbol)}`}
                style={[ui.title, { fontSize: 23, color: netWorthColor, letterSpacing: -0.5 }]}
              />
              <Text style={ui.small}>
                {`Assets ${formatCurrency(netWorth.totalAssets, currencySymbol)} · Debt ${formatCurrency(netWorth.totalDebt, currencySymbol)}`}
              </Text>
            </View>
            <View style={{ width: 1, backgroundColor: palette.border }} />
            <View style={{ flex: 0.85, minWidth: 0, gap: 2, alignItems: 'flex-end' }}>
              <Text style={[ui.small, { textAlign: 'right' }]}>Liquid runway</Text>
              <Text
                style={[
                  ui.title,
                  {
                    fontSize: 22,
                    color:
                      runway.status === 'available' && (runway.runwayMonths ?? 0) >= 3
                        ? posInk
                        : runway.status === 'available' && (runway.runwayMonths ?? 0) >= 1
                          ? appearanceColor('#F5C563', isLight, accentColor, isInspire)
                          : palette.text,
                    textAlign: 'right',
                  },
                ]}
              >
                {runwayDisplay}
              </Text>
              <Text numberOfLines={1} style={[ui.small, { textAlign: 'right' }]}>
                {`Cash ${formatCurrency(runway.liquidCash, currencySymbol)}`}
              </Text>
            </View>
          </View>
        </Card>
      ) : null}

      {showAccountsList ? (
        <View style={{ gap: 10 }}>
          <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 2 }]}>
            <Text style={[ui.small, { fontWeight: '700', letterSpacing: 0.2 }]}>
              {`Cash & Assets (${cashAccounts.length})`}
            </Text>
          </View>

          {cashAccounts.length === 0 ? (
            <Card style={{ padding: 14, borderRadius: 16, gap: 6, borderColor: palette.cardBorder }}>
              <Text style={[ui.heading, { fontSize: 15 }]}>No cash or asset accounts yet</Text>
              <Text style={ui.small}>
                Tap + to add checking, high-yield savings, cash on hand, or investment accounts to track Net Worth and Emergency Fund Runway.
              </Text>
            </Card>
          ) : (
            cashAccounts.map(account => {
              const typeLabel = CASH_ACCOUNT_TYPE_LABELS[account.accountType];
              const metaParts = [typeLabel];
              if (account.institution) metaParts.push(account.institution);
              if (account.apy != null && account.apy > 0) metaParts.push(`${account.apy}% APY`);
              const allocatedAmount = allocatedAmountByAccountId.get(account.id) ?? 0;
              return (
                <Pressable
                  key={account.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${account.name} cash account details`}
                  onPress={() => setDetailAccountId(account.id)}
                >
                  <Card style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 16, borderColor: palette.cardBorder }}>
                    <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 12 }]}>
                      <View
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: 12,
                          backgroundColor: palette.tint,
                          borderWidth: 1,
                          borderColor: palette.border,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <AppIcon name={accountTypeIcon(account.accountType)} size={19} color={palette.brand} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text numberOfLines={1} style={[ui.heading, { fontSize: 15.5 }]}>
                          {account.name}
                        </Text>
                        <Text numberOfLines={1} style={ui.small}>
                          {metaParts.join(' · ')}
                        </Text>
                        {allocatedAmount > 0 ? (
                          <Text numberOfLines={1} style={[ui.small, { color: posInk, fontWeight: '600' }]}>
                            {`Allocated ${formatCurrency(allocatedAmount, currencySymbol)}`}
                          </Text>
                        ) : null}
                      </View>
                      <View style={[ui.row, { gap: 6, alignItems: 'center', maxWidth: '46%', minWidth: 0 }]}>
                        <AmountText
                          value={`${account.balance < 0 ? '-' : ''}${formatCurrency(Math.abs(account.balance), currencySymbol)}`}
                          style={[ui.value, { fontSize: 16.5, fontWeight: '800', color: account.balance >= 0 ? posInk : negInk, textAlign: 'right' }]}
                        />
                        <AppIcon name="chevronRight" size={16} color={palette.muted} />
                      </View>
                    </View>
                  </Card>
                </Pressable>
              );
            })
          )}
        </View>
      ) : null}

      <SheetModal visible={detailAccount !== null} onClose={() => setDetailAccountId(null)} contentSized closeLabel="Close cash account details">
        {detailAccount ? (
          <View style={{ gap: 14 }}>
            <SheetFormHeader
              title={detailAccount.name}
              subtitle={CASH_ACCOUNT_TYPE_LABELS[detailAccount.accountType]}
              onClose={() => setDetailAccountId(null)}
              closeLabel="Close cash account details"
            />
            <Card style={{ padding: 16, borderRadius: 16, gap: 4, borderColor: palette.cardBorder }}>
              <Text style={ui.small}>Current balance</Text>
              <AmountText
                value={`${detailAccount.balance < 0 ? '-' : ''}${formatCurrency(Math.abs(detailAccount.balance), currencySymbol)}`}
                style={[ui.title, { fontSize: 28, color: detailAccount.balance >= 0 ? posInk : negInk, letterSpacing: -0.6 }]}
              />
            </Card>
            <View
              style={{
                borderRadius: 16,
                borderWidth: 1,
                borderColor: palette.border,
                backgroundColor: isLight ? palette.canvas : palette.raised,
                paddingHorizontal: 14,
              }}
            >
              <View style={[ui.row, { minHeight: 46, paddingVertical: 8, justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: palette.border }]}>
                <Text style={[ui.text, { color: palette.muted }]}>Type</Text>
                <Text style={[ui.text, { color: palette.text, fontWeight: '600' }]}>{CASH_ACCOUNT_TYPE_LABELS[detailAccount.accountType]}</Text>
              </View>
              <View style={[ui.row, { minHeight: 46, paddingVertical: 8, justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: palette.border }]}>
                <Text style={[ui.text, { color: palette.muted }]}>Institution</Text>
                <Text style={[ui.text, { color: palette.text, fontWeight: '600' }]}>{detailAccount.institution || 'Not set'}</Text>
              </View>
              <View style={[ui.row, { minHeight: 46, paddingVertical: 8, justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: palette.border }]}>
                <Text style={[ui.text, { color: palette.muted }]}>APY</Text>
                <Text style={[ui.text, { color: palette.text, fontWeight: '600' }]}>
                  {detailAccount.apy != null ? `${detailAccount.apy}%` : 'Not set'}
                </Text>
              </View>
              <View style={[ui.row, { minHeight: 46, paddingVertical: 8, justifyContent: 'space-between', borderBottomWidth: detailAccount.note ? 1 : 0, borderBottomColor: palette.border }]}>
                <Text style={[ui.text, { color: palette.muted }]}>Last reconciled</Text>
                <Text style={[ui.text, { color: palette.text, fontWeight: '600' }]}>
                  {detailAccount.lastReconciledAt ? detailAccount.lastReconciledAt.slice(0, 10) : 'Not reconciled yet'}
                </Text>
              </View>
              {detailAccount.note ? (
                <View style={{ paddingVertical: 10, gap: 4 }}>
                  <Text style={[ui.small, { color: palette.muted }]}>Note</Text>
                  <Text style={[ui.text, { color: palette.text }]}>{detailAccount.note}</Text>
                </View>
              ) : null}
            </View>
            {canEdit ? (
              <View style={{ gap: 8 }}>
                <View style={[ui.row, { gap: 8 }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Reconcile ${detailAccount.name}`}
                    onPress={() => openReconcileModal(detailAccount)}
                    style={[ui.button, { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.tint, borderColor: palette.brand }]}
                  >
                    <Text style={[ui.buttonText, { color: palette.brand }]}>Reconcile</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${detailAccount.name}`}
                    onPress={() => openEditModal(detailAccount)}
                    style={[ui.button, { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' }]}
                  >
                    <Text style={[ui.buttonText, { color: palette.text }]}>Edit</Text>
                  </Pressable>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${detailAccount.name}`}
                  onPress={() => openDeleteConfirm(detailAccount)}
                  style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Text style={{ color: negInk, fontSize: 15, fontWeight: '600' }}>Delete account</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}
      </SheetModal>

      <CashAccountEditorModal
        visible={editorVisible}
        editingAccount={editingAccount}
        currencyCode={currencyCode}
        currencySymbol={currencySymbol}
        canEdit={canEdit}
        onClose={() => setEditorVisible(false)}
        onUpsertCashAccount={onUpsertCashAccount}
      />

      <SheetModal visible={reconcilingAccount !== null} onClose={() => setReconcilingAccount(null)} contentSized>
        <TouchableWithoutFeedback>
          <View style={{ gap: 10 }}>
            <SheetFormHeader
              title={`Reconcile ${reconcilingAccount?.name ?? 'account'}`}
              subtitle="Match your latest bank or asset statement balance"
              onClose={() => setReconcilingAccount(null)}
            />
            {reconcilingAccount ? (
              <>
                <View style={[ui.row, { justifyContent: 'space-between', paddingVertical: 4 }]}>
                  <Text style={ui.small}>Tracked balance</Text>
                  <AmountText
                    value={formatCurrency(reconcilingAccount.balance, currencySymbol)}
                    style={[ui.value, { color: palette.text }]}
                  />
                </View>
                <Text style={ui.small}>{`Statement balance (${currencySymbol}) *`}</Text>
                <TextInput
                  accessibilityLabel="Verified statement balance"
                  style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
                  keyboardType="decimal-pad"
                  value={reconcileBalanceInput}
                  onChangeText={value => setReconcileBalanceInput(prev => acceptMoneyEdit(prev, value, currencyCode))}
                  placeholder="0.00"
                  placeholderTextColor={palette.muted}
                />
                {(() => {
                  const nextBal = parseMoneyInput(reconcileBalanceInput, currencyCode, true);
                  if (nextBal === null) return null;
                  const diff = nextBal - reconcilingAccount.balance;
                  return (
                    <View style={[ui.row, { justifyContent: 'space-between', paddingVertical: 2 }]}>
                      <Text style={ui.small}>Adjustment</Text>
                      <Text style={[ui.small, { fontWeight: '700', color: diff >= 0 ? posInk : negInk }]}>
                        {`${diff >= 0 ? '+' : '-'}${formatCurrency(Math.abs(diff), currencySymbol)}`}
                      </Text>
                    </View>
                  );
                })()}
                <Text style={ui.small}>Note (optional)</Text>
                <TextInput
                  accessibilityLabel="Reconciliation note"
                  style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
                  value={reconcileNoteInput}
                  onChangeText={setReconcileNoteInput}
                  placeholder="Statement interest, dividend, adjustment..."
                  placeholderTextColor={palette.muted}
                  maxLength={240}
                />
                {reconcileError ? (
                  <Text accessibilityRole="alert" style={[ui.small, { color: negInk }]}>
                    {reconcileError}
                  </Text>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Confirm cash reconciliation"
                  disabled={reconcilingBusy}
                  onPress={() => void handleSaveReconcile()}
                  style={[ui.button, { backgroundColor: ctaBg, borderColor: ctaBg, alignItems: 'center', marginTop: 4 }]}
                >
                  <Text style={[ui.buttonText, { color: ctaFg }]}>
                    {reconcilingBusy ? 'Reconciling…' : 'Confirm statement balance'}
                  </Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </TouchableWithoutFeedback>
      </SheetModal>

      <ConfirmModal
        visible={confirmDeleteAccount !== null}
        title="Delete cash account?"
        message={`Remove "${confirmDeleteAccount?.name ?? ''}"? Existing transactions keep their history without a linked cash account.`}
        confirmLabel="Delete account"
        busy={deletingBusy}
        onCancel={() => setConfirmDeleteAccount(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </View>
  );
});

export type CashAccountEditorModalProps = {
  visible: boolean;
  editingAccount: CashAccount | null;
  currencyCode: string;
  currencySymbol: string;
  canEdit?: boolean;
  onClose: () => void;
  onUpsertCashAccount: (account: CashAccount) => Promise<unknown>;
};

export const CashAccountEditorModal = memo(function CashAccountEditorModal({
  visible,
  editingAccount,
  currencyCode,
  currencySymbol,
  canEdit = true,
  onClose,
  onUpsertCashAccount,
}: CashAccountEditorModalProps) {
  const { palette, ctaBg, ctaFg } = useNativeAppearance();
  const [draftName, setDraftName] = useState('');
  const [draftType, setDraftType] = useState<CashAccountType>('checking');
  const [draftBalance, setDraftBalance] = useState('');
  const [draftInstitution, setDraftInstitution] = useState('');
  const [draftApy, setDraftApy] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [editorError, setEditorError] = useState('');
  const [savingEditor, setSavingEditor] = useState(false);
  const [syncKey, setSyncKey] = useState('');

  const nextSyncKey = visible ? `${editingAccount?.id ?? 'new'}:${editingAccount?.updatedAt ?? ''}:${currencyCode}` : '';
  if (visible && nextSyncKey !== syncKey) {
    setSyncKey(nextSyncKey);
    setDraftName(editingAccount?.name ?? '');
    setDraftType(editingAccount?.accountType ?? 'checking');
    setDraftBalance(editingAccount ? formatEditableMoney(editingAccount.balance, currencyCode) : '');
    setDraftInstitution(editingAccount?.institution ?? '');
    setDraftApy(editingAccount?.apy != null ? String(editingAccount.apy) : '');
    setDraftNote(editingAccount?.note ?? '');
    setEditorError('');
    setSavingEditor(false);
  } else if (!visible && syncKey !== '') {
    setSyncKey('');
  }

  const handleSaveAccount = async () => {
    if (!canEdit || savingEditor) return;
    const trimmedName = draftName.trim();
    const parsedBalance = draftBalance.trim() === '' ? 0 : parseMoneyInput(draftBalance, currencyCode, true);
    if (!trimmedName) {
      setEditorError('Enter an account name.');
      return;
    }
    if (parsedBalance === null || !Number.isFinite(parsedBalance)) {
      setEditorError('Enter a valid balance.');
      return;
    }
    let parsedApy: number | null = null;
    if (draftApy.trim() !== '') {
      const apyVal = parsePercentInput(draftApy);
      if (apyVal === null || apyVal < 0 || apyVal > 100) {
        setEditorError('APY must be between 0 and 100.');
        return;
      }
      parsedApy = apyVal;
    }
    const now = new Date().toISOString();
    const candidate: CashAccount = {
      id: editingAccount?.id ?? Crypto.randomUUID(),
      name: trimmedName,
      accountType: draftType,
      balance: parsedBalance,
      institution: draftInstitution.trim() ? draftInstitution.trim() : null,
      note: draftNote.trim() ? draftNote.trim() : null,
      apy: parsedApy,
      lastReconciledAt: editingAccount?.lastReconciledAt ?? null,
      createdAt: editingAccount?.createdAt ?? now,
      updatedAt: now,
      serverVersion: editingAccount?.serverVersion,
    };
    try {
      validateCashAccount(candidate, currencyCode);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Invalid cash account details.');
      return;
    }
    setSavingEditor(true);
    setEditorError('');
    try {
      await onUpsertCashAccount(candidate);
      onClose();
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Unable to save cash account.');
    } finally {
      setSavingEditor(false);
    }
  };

  return (
    <SheetModal visible={visible} onClose={onClose} contentSized>
      <View style={{ gap: 10 }}>
        <SheetFormHeader
          title={editingAccount ? 'Edit cash or asset' : 'Add cash or asset'}
          subtitle="Checking, savings, cash, or manual asset balance"
          onClose={onClose}
        />
        <Text style={ui.small}>Account name *</Text>
        <TextInput
          accessibilityLabel="Cash account name"
          style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
          value={draftName}
          onChangeText={setDraftName}
          placeholder="Main Checking, High-Yield Savings..."
          placeholderTextColor={palette.muted}
          maxLength={120}
        />
        <Text style={ui.small}>Account type *</Text>
        <SelectDropdown
          accessibilityLabel="Cash account type"
          sheetTitle="Choose account type"
          value={draftType}
          options={ACCOUNT_TYPE_OPTIONS}
          onSelect={setDraftType}
        />
        <Text style={ui.small}>{`Current balance (${currencySymbol}) *`}</Text>
        <TextInput
          accessibilityLabel="Cash account balance"
          style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
          keyboardType="decimal-pad"
          value={draftBalance}
          onChangeText={value => setDraftBalance(prev => acceptMoneyEdit(prev, value, currencyCode))}
          placeholder="0.00"
          placeholderTextColor={palette.muted}
        />
        <Text style={ui.small}>Institution (optional)</Text>
        <TextInput
          accessibilityLabel="Institution name"
          style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
          value={draftInstitution}
          onChangeText={setDraftInstitution}
          placeholder="Ally, Chase, Fidelity..."
          placeholderTextColor={palette.muted}
          maxLength={120}
        />
        <Text style={ui.small}>APY % (optional)</Text>
        <TextInput
          accessibilityLabel="Annual percentage yield"
          style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
          keyboardType="decimal-pad"
          value={draftApy}
          onChangeText={value => setDraftApy(prev => acceptAprEdit(prev, value))}
          placeholder="4.25"
          placeholderTextColor={palette.muted}
        />
        <Text style={ui.small}>Note (optional)</Text>
        <TextInput
          accessibilityLabel="Account note"
          style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
          value={draftNote}
          onChangeText={setDraftNote}
          placeholder="Optional note"
          placeholderTextColor={palette.muted}
          maxLength={500}
        />
        {editorError ? (
          <Text accessibilityRole="alert" style={[ui.small, { color: palette.neg }]}>
            {editorError}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save cash account"
          disabled={savingEditor}
          onPress={() => void handleSaveAccount()}
          style={[ui.button, { backgroundColor: ctaBg, borderColor: ctaBg, alignItems: 'center', marginTop: 4 }]}
        >
          <Text style={[ui.buttonText, { color: ctaFg }]}>
            {savingEditor ? 'Saving…' : editingAccount ? 'Save changes' : 'Add account'}
          </Text>
        </Pressable>
      </View>
    </SheetModal>
  );
});
