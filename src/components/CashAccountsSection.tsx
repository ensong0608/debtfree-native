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
} from '../finance/cash-accounts';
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

export type CashAccountsSectionProps = {
  cashAccounts: CashAccount[];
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

  const [editingAccount, setEditingAccount] = useState<CashAccount | null>(null);
  const [editorVisible, setEditorVisible] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftType, setDraftType] = useState<CashAccountType>('checking');
  const [draftBalance, setDraftBalance] = useState('');
  const [draftInstitution, setDraftInstitution] = useState('');
  const [draftApy, setDraftApy] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [editorError, setEditorError] = useState('');
  const [savingEditor, setSavingEditor] = useState(false);

  const [reconcilingAccount, setReconcilingAccount] = useState<CashAccount | null>(null);
  const [reconcileBalanceInput, setReconcileBalanceInput] = useState('');
  const [reconcileNoteInput, setReconcileNoteInput] = useState('');
  const [reconcileError, setReconcileError] = useState('');
  const [reconcilingBusy, setReconcilingBusy] = useState(false);

  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState<CashAccount | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const openAddModal = () => {
    setEditingAccount(null);
    setDraftName('');
    setDraftType('checking');
    setDraftBalance('');
    setDraftInstitution('');
    setDraftApy('');
    setDraftNote('');
    setEditorError('');
    setEditorVisible(true);
  };

  const openEditModal = (account: CashAccount) => {
    setEditingAccount(account);
    setDraftName(account.name);
    setDraftType(account.accountType);
    setDraftBalance(formatEditableMoney(account.balance, currencyCode));
    setDraftInstitution(account.institution ?? '');
    setDraftApy(account.apy != null ? String(account.apy) : '');
    setDraftNote(account.note ?? '');
    setEditorError('');
    setEditorVisible(true);
  };

  const openReconcileModal = (account: CashAccount) => {
    setReconcilingAccount(account);
    setReconcileBalanceInput(formatEditableMoney(account.balance, currencyCode));
    setReconcileNoteInput('');
    setReconcileError('');
  };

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
      setEditorVisible(false);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Unable to save cash account.');
    } finally {
      setSavingEditor(false);
    }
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
            {canEdit ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add cash or asset account"
                onPress={openAddModal}
                style={{
                  minHeight: 32,
                  paddingHorizontal: 11,
                  borderRadius: 999,
                  backgroundColor: palette.tint,
                  borderWidth: 1,
                  borderColor: palette.brand,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <AppIcon name="plus" size={13} color={palette.brand} />
                <Text style={{ color: palette.brand, fontSize: 12.5, fontWeight: '700' }}>Add asset</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={[ui.row, { alignItems: 'stretch', gap: 10 }]}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={ui.small}>Net worth</Text>
              <AmountText
                value={`${netWorth.netWorth < 0 ? '-' : ''}${formatCurrency(Math.abs(netWorth.netWorth), currencySymbol)}`}
                style={[ui.title, { fontSize: 23, color: netWorthColor, letterSpacing: -0.5 }]}
              />
              <Text numberOfLines={1} style={ui.small}>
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
            {canEdit && !showSummaryCard ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Add cash or asset account" onPress={openAddModal}>
                <Text style={{ color: palette.brand, fontSize: 13, fontWeight: '700' }}>+ Add cash / asset</Text>
              </Pressable>
            ) : null}
          </View>

          {cashAccounts.length === 0 ? (
            <Card style={{ padding: 14, borderRadius: 16, gap: 8, borderColor: palette.cardBorder }}>
              <Text style={[ui.heading, { fontSize: 15 }]}>No cash or asset accounts yet</Text>
              <Text style={ui.small}>
                Add checking, high-yield savings, cash on hand, or investment accounts to track Net Worth and Emergency Fund Runway.
              </Text>
              {canEdit ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Add cash or asset account"
                  onPress={openAddModal}
                  style={[ui.button, { alignSelf: 'flex-start', backgroundColor: ctaBg, borderColor: ctaBg }]}
                >
                  <Text style={[ui.buttonText, { color: ctaFg }]}>Add cash or asset</Text>
                </Pressable>
              ) : null}
            </Card>
          ) : (
            cashAccounts.map(account => {
              const typeLabel = CASH_ACCOUNT_TYPE_LABELS[account.accountType];
              const metaParts = [typeLabel];
              if (account.institution) metaParts.push(account.institution);
              if (account.apy != null && account.apy > 0) metaParts.push(`${account.apy}% APY`);
              return (
                <Card key={account.id} style={{ padding: 14, borderRadius: 16, gap: 10, borderColor: palette.cardBorder }}>
                  <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 10 }]}>
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 13,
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
                      <Text numberOfLines={1} style={[ui.heading, { fontSize: 16 }]}>
                        {account.name}
                      </Text>
                      <Text numberOfLines={1} style={ui.small}>
                        {metaParts.join(' · ')}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                      <AmountText
                        value={`${account.balance < 0 ? '-' : ''}${formatCurrency(Math.abs(account.balance), currencySymbol)}`}
                        style={[ui.value, { fontSize: 18, color: account.balance >= 0 ? posInk : negInk, textAlign: 'right' }]}
                      />
                      {account.lastReconciledAt ? (
                        <Text style={[ui.small, { fontSize: 11.5 }]}>
                          {`Checked ${account.lastReconciledAt.slice(0, 10)}`}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {account.note ? (
                    <Text numberOfLines={2} style={[ui.small, { color: palette.text }]}>
                      {account.note}
                    </Text>
                  ) : null}

                  {canEdit ? (
                    <View style={[ui.row, { gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Reconcile ${account.name}`}
                        onPress={() => openReconcileModal(account)}
                        style={[ui.button, { minHeight: 34, paddingVertical: 5, paddingHorizontal: 11 }]}
                      >
                        <Text style={[ui.buttonText, { color: palette.brand, fontSize: 12.5 }]}>Reconcile</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${account.name}`}
                        onPress={() => openEditModal(account)}
                        style={[ui.button, { minHeight: 34, paddingVertical: 5, paddingHorizontal: 11 }]}
                      >
                        <Text style={[ui.buttonText, { color: palette.text, fontSize: 12.5 }]}>Edit</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${account.name}`}
                        onPress={() => setConfirmDeleteAccount(account)}
                        style={[ui.button, { minHeight: 34, paddingVertical: 5, paddingHorizontal: 11 }]}
                      >
                        <Text style={[ui.buttonText, { color: negInk, fontSize: 12.5 }]}>Delete</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </Card>
              );
            })
          )}
        </View>
      ) : null}

      <SheetModal visible={editorVisible} onClose={() => setEditorVisible(false)} contentSized>
        <View style={{ gap: 10 }}>
          <SheetFormHeader
            title={editingAccount ? 'Edit cash or asset' : 'Add cash or asset'}
            subtitle="Checking, savings, cash, or manual asset balance"
            onClose={() => setEditorVisible(false)}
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
            <Text accessibilityRole="alert" style={[ui.small, { color: negInk }]}>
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
