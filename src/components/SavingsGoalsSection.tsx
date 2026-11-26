import { memo, useMemo, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { Switch, TextInput } from 'react-native';
import { Pressable, Text, View, useNativeAppearance } from './NativeAppearance';
import { AppIcon } from './AppIcon';
import { AmountText } from './AmountText';
import { ConfirmModal } from './ConfirmModal';
import { CalendarDatePickerModal, formatShortDate } from './DatePickerModal';
import { Card, ui } from './FinancialScreen';
import { InformationButton as InfoButton } from './InformationSheet';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { SheetFormHeader, SheetModal } from './SheetModal';
import {
  SAVINGS_GOAL_CATEGORIES,
  SAVINGS_GOAL_CATEGORY_LABELS,
  calculateGoalProjection,
  validateSavingsGoal,
  type CashAccount,
  type SavingsGoal,
  type SavingsGoalCategory,
} from '../finance/cash-accounts';
import { currentHouseholdDate, parseDateOnly, type DateOnly } from '../finance/calendar';
import type { LedgerTransaction } from '../finance/ledger';
import { parseMoney } from '../finance/money';
import {
  acceptMoneyEdit,
  formatCurrency,
  formatEditableMoney,
  parseMoneyInput,
} from '../onboarding-domain';

const GOAL_CATEGORY_OPTIONS: readonly DropdownOption<SavingsGoalCategory>[] = SAVINGS_GOAL_CATEGORIES.map(category => ({
  value: category,
  label: SAVINGS_GOAL_CATEGORY_LABELS[category],
  subtitle:
    category === 'emergency_fund'
      ? '3–6+ months liquid safety buffer'
      : category === 'travel'
        ? 'Flights, stays & trip fund'
        : category === 'maintenance'
          ? 'Home repairs, auto service & sinking funds'
          : 'Any custom savings target',
  icon: category === 'emergency_fund' ? 'shield' : 'flag',
}));

export type SavingsGoalsSectionProps = {
  savingsGoals: SavingsGoal[];
  cashAccounts: CashAccount[];
  currencyCode: string;
  currencySymbol: string;
  householdTimeZone?: string;
  canEdit?: boolean;
  onUpsertSavingsGoal: (goal: SavingsGoal) => Promise<unknown>;
  onDeleteSavingsGoal: (goalId: string) => Promise<unknown>;
  onRecordGoalTransaction: (tx: LedgerTransaction) => Promise<unknown> | unknown;
};

export const SavingsGoalsSection = memo(function SavingsGoalsSection({
  savingsGoals,
  cashAccounts,
  currencyCode,
  currencySymbol,
  householdTimeZone,
  canEdit = true,
  onUpsertSavingsGoal,
  onDeleteSavingsGoal,
  onRecordGoalTransaction,
}: SavingsGoalsSectionProps) {
  const { palette, ctaBg, ctaFg } = useNativeAppearance();
  const posInk = palette.posInk;
  const negInk = palette.neg;
  const today = currentHouseholdDate(householdTimeZone);

  const cashAccountById = useMemo(
    () => new Map(cashAccounts.map(acc => [acc.id, acc])),
    [cashAccounts],
  );
  const cashAccountOptions: DropdownOption<string>[] = useMemo(
    () => [
      { value: '', label: 'Unlinked (goal balance only)', subtitle: 'Track goal separately from cash accounts' },
      ...cashAccounts.map(acc => ({
        value: acc.id,
        label: acc.name,
        subtitle: `Balance ${formatCurrency(acc.balance, currencySymbol)}`,
        icon: 'cash' as const,
      })),
    ],
    [cashAccounts, currencySymbol],
  );

  const totalMonthlyTargets = useMemo(
    () => savingsGoals.filter(g => g.active).reduce((sum, g) => sum + Math.max(0, g.monthlyContributionTarget), 0),
    [savingsGoals],
  );

  // Add / Edit Goal modal state
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftCategory, setDraftCategory] = useState<SavingsGoalCategory>('emergency_fund');
  const [draftTargetAmount, setDraftTargetAmount] = useState('');
  const [draftSavedAmount, setDraftSavedAmount] = useState('');
  const [draftMonthlyTarget, setDraftMonthlyTarget] = useState('');
  const [draftTargetDate, setDraftTargetDate] = useState<DateOnly | ''>('');
  const [draftLinkedAccountId, setDraftLinkedAccountId] = useState('');
  const [draftActive, setDraftActive] = useState(true);
  const [showTargetDatePicker, setShowTargetDatePicker] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [savingGoal, setSavingGoal] = useState(false);

  // Contribute / Withdraw modal state
  const [fundingModal, setFundingModal] = useState<{ goal: SavingsGoal; kind: 'goal_contribution' | 'goal_withdrawal' } | null>(null);
  const [fundingAmount, setFundingAmount] = useState('');
  const [fundingDate, setFundingDate] = useState<DateOnly>(today);
  const [fundingCashAccountId, setFundingCashAccountId] = useState('');
  const [fundingNote, setFundingNote] = useState('');
  const [showFundingDatePicker, setShowFundingDatePicker] = useState(false);
  const [fundingError, setFundingError] = useState('');
  const [fundingBusy, setFundingBusy] = useState(false);

  // Delete confirmation state
  const [confirmDeleteGoal, setConfirmDeleteGoal] = useState<SavingsGoal | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const openAddGoal = () => {
    setEditingGoal(null);
    setDraftName('');
    setDraftCategory('emergency_fund');
    setDraftTargetAmount('');
    setDraftSavedAmount('0');
    setDraftMonthlyTarget('');
    setDraftTargetDate('');
    setDraftLinkedAccountId('');
    setDraftActive(true);
    setEditorError('');
    setEditorVisible(true);
  };

  const openEditGoal = (goal: SavingsGoal) => {
    setEditingGoal(goal);
    setDraftName(goal.name);
    setDraftCategory(goal.category);
    setDraftTargetAmount(formatEditableMoney(goal.targetAmount, currencyCode));
    setDraftSavedAmount(formatEditableMoney(goal.savedAmount, currencyCode));
    setDraftMonthlyTarget(formatEditableMoney(goal.monthlyContributionTarget, currencyCode));
    setDraftTargetDate(goal.targetDate ?? '');
    setDraftLinkedAccountId(goal.linkedCashAccountId ?? '');
    setDraftActive(goal.active);
    setEditorError('');
    setEditorVisible(true);
  };

  const openFundingSheet = (goal: SavingsGoal, kind: 'goal_contribution' | 'goal_withdrawal') => {
    setFundingModal({ goal, kind });
    setFundingAmount(
      kind === 'goal_contribution' && goal.monthlyContributionTarget > 0
        ? formatEditableMoney(goal.monthlyContributionTarget, currencyCode)
        : '',
    );
    setFundingDate(today);
    setFundingCashAccountId(goal.linkedCashAccountId ?? '');
    setFundingNote('');
    setFundingError('');
  };

  const handleSaveGoal = async () => {
    if (!canEdit || savingGoal) return;
    const targetAmt = parseMoneyInput(draftTargetAmount, currencyCode);
    const savedAmt = draftSavedAmount.trim() ? parseMoneyInput(draftSavedAmount, currencyCode) : 0;
    const monthlyAmt = draftMonthlyTarget.trim() ? parseMoneyInput(draftMonthlyTarget, currencyCode) : 0;

    if (!draftName.trim()) {
      setEditorError('Enter a goal name.');
      return;
    }
    if (targetAmt == null || targetAmt <= 0) {
      setEditorError('Target amount must be greater than 0.');
      return;
    }
    if (savedAmt == null || savedAmt < 0) {
      setEditorError('Saved amount must be 0 or greater.');
      return;
    }
    if (monthlyAmt == null || monthlyAmt < 0) {
      setEditorError('Monthly contribution target must be 0 or greater.');
      return;
    }

    const now = new Date().toISOString();
    const candidate: SavingsGoal = {
      id: editingGoal?.id ?? Crypto.randomUUID(),
      name: draftName.trim(),
      category: draftCategory,
      targetAmount: targetAmt,
      savedAmount: savedAmt,
      monthlyContributionTarget: monthlyAmt,
      targetDate: draftTargetDate ? parseDateOnly(draftTargetDate) : null,
      linkedCashAccountId: draftLinkedAccountId || null,
      active: draftActive,
      createdAt: editingGoal?.createdAt ?? now,
      updatedAt: now,
      serverVersion: editingGoal?.serverVersion,
    };
    try {
      validateSavingsGoal(candidate, currencyCode);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Invalid savings goal.');
      return;
    }
    setSavingGoal(true);
    setEditorError('');
    try {
      await onUpsertSavingsGoal(candidate);
      setEditorVisible(false);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Unable to save savings goal.');
    } finally {
      setSavingGoal(false);
    }
  };

  const handleConfirmFunding = async () => {
    if (!canEdit || !fundingModal || fundingBusy) return;
    const parsedAmount = parseMoneyInput(fundingAmount, currencyCode);
    if (parsedAmount == null || parsedAmount <= 0) {
      setFundingError('Enter a positive amount.');
      return;
    }
    if (fundingModal.kind === 'goal_withdrawal' && parsedAmount > fundingModal.goal.savedAmount) {
      setFundingError(`Withdrawal cannot exceed saved balance (${formatCurrency(fundingModal.goal.savedAmount, currencySymbol)}).`);
      return;
    }
    setFundingBusy(true);
    setFundingError('');
    try {
      const now = new Date().toISOString();
      const tx: LedgerTransaction = {
        id: Crypto.randomUUID(),
        accountId: null,
        cashAccountId: fundingCashAccountId || null,
        toCashAccountId: null,
        savingsGoalId: fundingModal.goal.id,
        date: fundingDate,
        amount: parseMoney(String(parsedAmount), currencyCode),
        category: fundingModal.kind,
        payee:
          fundingNote.trim() ||
          `${fundingModal.kind === 'goal_contribution' ? 'Contribution' : 'Withdrawal'}: ${fundingModal.goal.name}`,
        memo: fundingNote.trim() || undefined,
        appliesToDate: null,
        reconciled: false,
        source: 'manual',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      await onRecordGoalTransaction(tx);
      setFundingModal(null);
    } catch (err) {
      setFundingError(err instanceof Error ? err.message : 'Unable to record goal entry.');
    } finally {
      setFundingBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!canEdit || !confirmDeleteGoal || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await onDeleteSavingsGoal(confirmDeleteGoal.id);
      setConfirmDeleteGoal(null);
    } catch {
      setConfirmDeleteGoal(null);
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <Card style={{ padding: 16, marginTop: 10, borderRadius: 20, gap: 12, borderColor: palette.cardBorder }}>
      <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 8 }]}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={[ui.row, { gap: 6, alignItems: 'center' }]}>
            <Text style={ui.heading}>Savings Goals & Sinking Funds</Text>
            <InfoButton
              label="Savings Goals & Safe to Spend"
              detail="Active goals' Monthly Contribution Targets reserve money inside Safe to Spend without counting goal transfers as spending expenses.\n\nContributing or withdrawing updates the goal balance (and the linked cash account if selected) atomically."
            />
          </View>
          <Text style={ui.small}>
            {totalMonthlyTargets > 0
              ? `${formatCurrency(totalMonthlyTargets, currencySymbol)}/mo committed to active goals`
              : 'Plan Emergency Fund, Travel, Maintenance & sinking funds'}
          </Text>
        </View>
        {canEdit ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add savings goal"
            onPress={openAddGoal}
            style={{
              minHeight: 34,
              paddingHorizontal: 12,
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
            <Text style={{ color: palette.brand, fontSize: 12.5, fontWeight: '700' }}>Add goal</Text>
          </Pressable>
        ) : null}
      </View>

      {savingsGoals.length === 0 ? (
        <View style={{ gap: 6, paddingVertical: 6 }}>
          <Text style={ui.small}>
            No savings goals yet. Set a target for an Emergency Fund, vacation, car/home maintenance, or custom sinking fund.
          </Text>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {savingsGoals.map((goal, idx) => {
            const projection = calculateGoalProjection(goal, today, currencyCode);
            const linkedAccount = goal.linkedCashAccountId ? cashAccountById.get(goal.linkedCashAccountId) : undefined;
            const statusText = projection.isComplete
              ? 'Goal funded'
              : projection.monthsToTargetByContribution !== null
                ? `${projection.monthsToTargetByContribution} mo at ${formatCurrency(goal.monthlyContributionTarget, currencySymbol)}/mo`
                : projection.requiredMonthlyByTargetDate !== null
                  ? `Need ${formatCurrency(projection.requiredMonthlyByTargetDate, currencySymbol)}/mo`
                  : `${formatCurrency(projection.remainingAmount, currencySymbol)} to go`;

            return (
              <View
                key={goal.id}
                style={{
                  borderTopWidth: idx > 0 ? 1 : 0,
                  borderTopColor: palette.border,
                  paddingTop: idx > 0 ? 12 : 2,
                  gap: 8,
                  opacity: goal.active ? 1 : 0.72,
                }}
              >
                <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', gap: 10 }]}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={[ui.row, { gap: 6, alignItems: 'center', flexWrap: 'wrap' }]}>
                      <Text numberOfLines={1} style={[ui.heading, { fontSize: 15.5, flexShrink: 1 }]}>
                        {goal.name}
                      </Text>
                      <View
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 1.5,
                          borderRadius: 999,
                          backgroundColor: palette.raised,
                          borderWidth: 1,
                          borderColor: palette.border,
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '700', color: palette.muted }}>
                          {SAVINGS_GOAL_CATEGORY_LABELS[goal.category]}
                        </Text>
                      </View>
                      {!goal.active ? (
                        <Text style={{ fontSize: 11, fontWeight: '700', color: palette.muted }}>Paused</Text>
                      ) : null}
                    </View>
                    <Text numberOfLines={1} style={ui.small}>
                      {statusText}
                      {goal.targetDate ? ` · Target ${formatShortDate(goal.targetDate)}` : ''}
                      {linkedAccount ? ` · ${linkedAccount.name}` : ''}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                    <AmountText
                      value={formatCurrency(goal.savedAmount, currencySymbol)}
                      style={[ui.value, { color: projection.isComplete ? posInk : palette.text, textAlign: 'right' }]}
                    />
                    <Text style={[ui.small, { fontSize: 12 }]}>
                      {`of ${formatCurrency(goal.targetAmount, currencySymbol)} · ${projection.progressPercent}%`}
                    </Text>
                  </View>
                </View>

                <View style={{ height: 8, borderRadius: 4, backgroundColor: palette.raised, overflow: 'hidden' }}>
                  <View
                    style={{
                      height: '100%',
                      width: `${projection.progressPercent}%`,
                      borderRadius: 4,
                      backgroundColor: projection.isComplete ? posInk : palette.brand,
                    }}
                  />
                </View>

                {canEdit ? (
                  <View style={[ui.row, { justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Contribute to ${goal.name}`}
                      onPress={() => openFundingSheet(goal, 'goal_contribution')}
                      style={[ui.button, { minHeight: 32, paddingVertical: 4, paddingHorizontal: 10, backgroundColor: ctaBg, borderColor: ctaBg }]}
                    >
                      <Text style={[ui.buttonText, { color: ctaFg, fontSize: 12 }]}>Contribute</Text>
                    </Pressable>
                    {goal.savedAmount > 0 ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Withdraw from ${goal.name}`}
                        onPress={() => openFundingSheet(goal, 'goal_withdrawal')}
                        style={[ui.button, { minHeight: 32, paddingVertical: 4, paddingHorizontal: 10 }]}
                      >
                        <Text style={[ui.buttonText, { color: palette.text, fontSize: 12 }]}>Withdraw</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Edit ${goal.name}`}
                      onPress={() => openEditGoal(goal)}
                      style={[ui.button, { minHeight: 32, paddingVertical: 4, paddingHorizontal: 10 }]}
                    >
                      <Text style={[ui.buttonText, { color: palette.brand, fontSize: 12 }]}>Edit</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${goal.name}`}
                      onPress={() => setConfirmDeleteGoal(goal)}
                      style={[ui.button, { minHeight: 32, paddingVertical: 4, paddingHorizontal: 10 }]}
                    >
                      <Text style={[ui.buttonText, { color: negInk, fontSize: 12 }]}>Delete</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      {/* Add / Edit Goal Modal */}
      <SheetModal visible={editorVisible} onClose={() => setEditorVisible(false)} contentSized>
        <View style={{ gap: 10 }}>
          <SheetFormHeader
            title={editingGoal ? 'Edit savings goal' : 'Add savings goal'}
            subtitle="Track sinking funds without counting transfers as expenses"
            onClose={() => setEditorVisible(false)}
          />
          <Text style={ui.small}>Goal name *</Text>
          <TextInput
            accessibilityLabel="Savings goal name"
            style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
            value={draftName}
            onChangeText={setDraftName}
            placeholder="Emergency Fund, Japan Trip, Car Maintenance..."
            placeholderTextColor={palette.muted}
            maxLength={120}
          />
          <Text style={ui.small}>Category *</Text>
          <SelectDropdown
            accessibilityLabel="Savings goal category"
            sheetTitle="Choose goal category"
            value={draftCategory}
            options={GOAL_CATEGORY_OPTIONS}
            onSelect={setDraftCategory}
          />
          <Text style={ui.small}>{`Target amount (${currencySymbol}) *`}</Text>
          <TextInput
            accessibilityLabel="Target goal amount"
            style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
            keyboardType="decimal-pad"
            value={draftTargetAmount}
            onChangeText={value => setDraftTargetAmount(prev => acceptMoneyEdit(prev, value, currencyCode))}
            placeholder="0.00"
            placeholderTextColor={palette.muted}
          />
          <Text style={ui.small}>{`Current saved amount (${currencySymbol})`}</Text>
          <TextInput
            accessibilityLabel="Current saved amount"
            style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
            keyboardType="decimal-pad"
            value={draftSavedAmount}
            onChangeText={value => setDraftSavedAmount(prev => acceptMoneyEdit(prev, value, currencyCode))}
            placeholder="0.00"
            placeholderTextColor={palette.muted}
          />
          <Text style={ui.small}>{`Monthly contribution target (${currencySymbol})`}</Text>
          <TextInput
            accessibilityLabel="Monthly contribution target"
            style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
            keyboardType="decimal-pad"
            value={draftMonthlyTarget}
            onChangeText={value => setDraftMonthlyTarget(prev => acceptMoneyEdit(prev, value, currencyCode))}
            placeholder="0.00"
            placeholderTextColor={palette.muted}
          />
          <Text style={ui.small}>Target date (optional)</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pick target date"
            onPress={() => setShowTargetDatePicker(true)}
            style={[ui.button, ui.row, { justifyContent: 'space-between', backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Text style={{ color: draftTargetDate ? palette.text : palette.muted, fontSize: 14 }}>
              {draftTargetDate ? formatShortDate(draftTargetDate) : 'No target date'}
            </Text>
            <AppIcon name="calendar" size={16} color={palette.muted} />
          </Pressable>
          {cashAccounts.length > 0 ? (
            <>
              <Text style={ui.small}>Default linked cash account (optional)</Text>
              <SelectDropdown
                accessibilityLabel="Linked cash account"
                sheetTitle="Choose linked cash account"
                value={draftLinkedAccountId}
                options={cashAccountOptions}
                onSelect={setDraftLinkedAccountId}
              />
            </>
          ) : null}
          <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 }]}>
            <Text style={[ui.small, { color: palette.text, fontWeight: '600' }]}>Include monthly target in Safe to Spend</Text>
            <Switch value={draftActive} onValueChange={setDraftActive} />
          </View>
          {editorError ? (
            <Text accessibilityRole="alert" style={[ui.small, { color: negInk }]}>
              {editorError}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save savings goal"
            disabled={savingGoal}
            onPress={() => void handleSaveGoal()}
            style={[ui.button, { backgroundColor: ctaBg, borderColor: ctaBg, alignItems: 'center', marginTop: 4 }]}
          >
            <Text style={[ui.buttonText, { color: ctaFg }]}>
              {savingGoal ? 'Saving…' : editingGoal ? 'Save goal' : 'Create goal'}
            </Text>
          </Pressable>
        </View>
      </SheetModal>

      {/* Contribute / Withdraw Modal */}
      <SheetModal visible={fundingModal !== null} onClose={() => setFundingModal(null)} contentSized>
        <View style={{ gap: 10 }}>
          <SheetFormHeader
            title={
              fundingModal?.kind === 'goal_withdrawal'
                ? `Withdraw from ${fundingModal.goal.name}`
                : `Contribute to ${fundingModal?.goal.name ?? 'goal'}`
            }
            subtitle="Logs an internal goal entry excluded from expense totals"
            onClose={() => setFundingModal(null)}
          />
          <Text style={ui.small}>{`Amount (${currencySymbol}) *`}</Text>
          <TextInput
            accessibilityLabel="Goal contribution amount"
            style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
            keyboardType="decimal-pad"
            value={fundingAmount}
            onChangeText={value => setFundingAmount(prev => acceptMoneyEdit(prev, value, currencyCode))}
            placeholder="0.00"
            placeholderTextColor={palette.muted}
          />
          <Text style={ui.small}>Date</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Choose goal transaction date"
            onPress={() => setShowFundingDatePicker(true)}
            style={[ui.button, ui.row, { justifyContent: 'space-between', backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Text style={{ color: palette.text, fontSize: 14 }}>{formatShortDate(fundingDate)}</Text>
            <AppIcon name="calendar" size={16} color={palette.muted} />
          </Pressable>
          {cashAccounts.length > 0 ? (
            <>
              <Text style={ui.small}>
                {fundingModal?.kind === 'goal_withdrawal' ? 'Return to cash account (optional)' : 'Fund from cash account (optional)'}
              </Text>
              <SelectDropdown
                accessibilityLabel="Goal funding cash account"
                sheetTitle="Select cash account"
                value={fundingCashAccountId}
                options={cashAccountOptions}
                onSelect={setFundingCashAccountId}
              />
            </>
          ) : null}
          <Text style={ui.small}>Note (optional)</Text>
          <TextInput
            accessibilityLabel="Goal entry note"
            style={[ui.input, { flex: 0, color: palette.text, backgroundColor: palette.surface, borderColor: palette.border }]}
            value={fundingNote}
            onChangeText={setFundingNote}
            placeholder="Paycheck transfer, sinking fund..."
            placeholderTextColor={palette.muted}
            maxLength={160}
          />
          {fundingError ? (
            <Text accessibilityRole="alert" style={[ui.small, { color: negInk }]}>
              {fundingError}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Record goal transaction"
            disabled={fundingBusy}
            onPress={() => void handleConfirmFunding()}
            style={[ui.button, { backgroundColor: ctaBg, borderColor: ctaBg, alignItems: 'center', marginTop: 4 }]}
          >
            <Text style={[ui.buttonText, { color: ctaFg }]}>
              {fundingBusy
                ? 'Recording…'
                : fundingModal?.kind === 'goal_withdrawal'
                  ? 'Confirm withdrawal'
                  : 'Confirm contribution'}
            </Text>
          </Pressable>
        </View>
      </SheetModal>

      <CalendarDatePickerModal
        visible={showTargetDatePicker}
        value={draftTargetDate}
        defaultDate={today}
        timeZone={householdTimeZone}
        title="Target completion date"
        allowClear
        onSelect={date => {
          setDraftTargetDate(date);
          setShowTargetDatePicker(false);
        }}
        onClose={() => setShowTargetDatePicker(false)}
      />

      <CalendarDatePickerModal
        visible={showFundingDatePicker}
        value={fundingDate}
        defaultDate={today}
        timeZone={householdTimeZone}
        title="Transaction date"
        onSelect={date => {
          if (date) setFundingDate(date);
          setShowFundingDatePicker(false);
        }}
        onClose={() => setShowFundingDatePicker(false)}
      />

      <ConfirmModal
        visible={confirmDeleteGoal !== null}
        title="Delete savings goal?"
        message={`Remove "${confirmDeleteGoal?.name ?? ''}"? Past ledger entries remain in history without a linked goal.`}
        confirmLabel="Delete goal"
        busy={deletingBusy}
        onCancel={() => setConfirmDeleteGoal(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </Card>
  );
});
