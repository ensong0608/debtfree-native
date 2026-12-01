import { memo, useEffect, useMemo, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { Pressable, Text, TextInput, View, appearanceColor, useNativeAppearance } from './NativeAppearance';
import { AppIcon, type AppIconName } from './AppIcon';
import { AmountText } from './AmountText';
import {
  validateCashAccount,
  validateSavingsGoal,
  type CashAccount,
  type CashAccountType,
  type SavingsGoal,
  type SavingsGoalCategory,
} from '../finance/cash-accounts';
import { acceptMoneyEdit, formatCurrency, formatEditableMoney, parseMoneyInput } from '../onboarding-domain';

type CashTypeChipKey = 'checking' | 'savings' | 'emergency' | 'investment' | 'other';

const CASH_TYPE_CHIPS: readonly {
  key: CashTypeChipKey;
  label: string;
  accountType: CashAccountType;
  icon: AppIconName;
  color: string;
}[] = [
  { key: 'checking', label: 'Checking', accountType: 'checking', icon: 'cash', color: '#60A5FA' },
  { key: 'savings', label: 'Savings', accountType: 'savings', icon: 'brandRise', color: '#86E3B8' },
  { key: 'emergency', label: 'Emergency', accountType: 'savings', icon: 'shield', color: '#2DD4BF' },
  { key: 'investment', label: 'Investment', accountType: 'investment_asset', icon: 'layers', color: '#A78BFA' },
  { key: 'other', label: 'Other', accountType: 'cash', icon: 'box', color: '#94A3B8' },
] as const;

const GOAL_CATEGORY_CHIPS: readonly {
  category: SavingsGoalCategory;
  label: string;
  icon: AppIconName;
  color: string;
}[] = [
  { category: 'emergency_fund', label: 'Emergency', icon: 'shield', color: '#2DD4BF' },
  { category: 'travel', label: 'Travel', icon: 'globe', color: '#60A5FA' },
  { category: 'maintenance', label: 'Maintenance', icon: 'auto', color: '#F5C563' },
  { category: 'custom', label: 'Custom', icon: 'flag', color: '#A78BFA' },
] as const;

function resolveCashAccountChip(account: CashAccount) {
  if (account.accountType === 'savings' && (account.note === 'Emergency' || /emergency/i.test(account.name))) {
    return CASH_TYPE_CHIPS[2];
  }
  if (account.accountType === 'checking') return CASH_TYPE_CHIPS[0];
  if (account.accountType === 'savings') return CASH_TYPE_CHIPS[1];
  if (account.accountType === 'investment_asset') return CASH_TYPE_CHIPS[3];
  return CASH_TYPE_CHIPS[4];
}

function resolveGoalChip(category: SavingsGoalCategory) {
  return GOAL_CATEGORY_CHIPS.find(item => item.category === category) ?? GOAL_CATEGORY_CHIPS[3];
}

export type OnboardingAssetsStepProps = {
  cashAccounts: readonly CashAccount[];
  savingsGoals: readonly SavingsGoal[];
  currencyCode: string;
  currencySymbol: string;
  saving: boolean;
  onUpsertCashAccount: (account: CashAccount) => Promise<unknown>;
  onDeleteCashAccount: (accountId: string) => Promise<unknown>;
  onUpsertSavingsGoal: (goal: SavingsGoal) => Promise<unknown>;
  onDeleteSavingsGoal: (goalId: string) => Promise<unknown>;
  onFormOpenChange?: (open: boolean) => void;
};

export const OnboardingAssetsStep = memo(function OnboardingAssetsStep({
  cashAccounts,
  savingsGoals,
  currencyCode,
  currencySymbol,
  saving,
  onUpsertCashAccount,
  onDeleteCashAccount,
  onUpsertSavingsGoal,
  onDeleteSavingsGoal,
  onFormOpenChange,
}: OnboardingAssetsStepProps) {
  const { palette, isLight, isInspire, accentColor } = useNativeAppearance();

  const [cashFormOpen, setCashFormOpen] = useState(false);
  const [editingCashId, setEditingCashId] = useState<string | null>(null);
  const [cashTypeKey, setCashTypeKey] = useState<CashTypeChipKey>('checking');
  const [cashName, setCashName] = useState('');
  const [cashBalance, setCashBalance] = useState('');
  const [cashBusy, setCashBusy] = useState(false);
  const [cashError, setCashError] = useState('');

  const [goalFormOpen, setGoalFormOpen] = useState(false);
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [goalCategory, setGoalCategory] = useState<SavingsGoalCategory>('emergency_fund');
  const [goalName, setGoalName] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalSaved, setGoalSaved] = useState('');
  const [goalBusy, setGoalBusy] = useState(false);
  const [goalError, setGoalError] = useState('');

  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    onFormOpenChange?.(cashFormOpen || goalFormOpen);
  }, [cashFormOpen, goalFormOpen, onFormOpenChange]);

  const totalCashBalance = useMemo(
    () => cashAccounts.reduce((sum, acc) => sum + (Number.isFinite(acc.balance) ? acc.balance : 0), 0),
    [cashAccounts],
  );
  const totalGoalSaved = useMemo(
    () => savingsGoals.reduce((sum, g) => sum + Math.max(0, g.savedAmount), 0),
    [savingsGoals],
  );

  const badgeColors = (hex: string) => {
    const fg = appearanceColor(hex, isLight, accentColor, isInspire);
    return { fg, bg: `${fg}1F`, border: `${fg}45` };
  };

  const busy = saving || cashBusy || goalBusy || removingId !== null;

  const startEditCash = (account: CashAccount) => {
    if (busy) return;
    const chip = resolveCashAccountChip(account);
    setCashError('');
    setGoalError('');
    setGoalFormOpen(false);
    setEditingGoalId(null);
    setEditingCashId(account.id);
    setCashTypeKey(chip.key);
    setCashName(account.name);
    setCashBalance(formatEditableMoney(account.balance, currencyCode));
    setCashFormOpen(true);
  };

  const startEditGoal = (goal: SavingsGoal) => {
    if (busy) return;
    setGoalError('');
    setCashError('');
    setCashFormOpen(false);
    setEditingCashId(null);
    setEditingGoalId(goal.id);
    setGoalCategory(goal.category);
    setGoalName(goal.name);
    setGoalTarget(formatEditableMoney(goal.targetAmount, currencyCode));
    setGoalSaved(goal.savedAmount > 0 ? formatEditableMoney(goal.savedAmount, currencyCode) : '');
    setGoalFormOpen(true);
  };

  const handleSaveCash = async () => {
    if (busy) return;
    setCashError('');
    const chip = CASH_TYPE_CHIPS.find(c => c.key === cashTypeKey) ?? CASH_TYPE_CHIPS[0];
    const trimmedName = cashName.trim();
    if (!trimmedName) {
      setCashError('Enter an account name.');
      return;
    }
    const parsedBalance = parseMoneyInput(cashBalance, currencyCode);
    if (parsedBalance === null || parsedBalance < 0) {
      setCashError('Enter a valid balance.');
      return;
    }
    const now = new Date().toISOString();
    const existing = editingCashId ? cashAccounts.find(a => a.id === editingCashId) : undefined;
    const candidate: CashAccount = {
      id: existing?.id ?? Crypto.randomUUID(),
      name: trimmedName,
      accountType: chip.accountType,
      balance: parsedBalance,
      institution: existing?.institution ?? null,
      note: chip.key === 'emergency' ? 'Emergency' : existing?.note === 'Emergency' ? null : (existing?.note ?? null),
      apy: existing?.apy ?? null,
      lastReconciledAt: existing?.lastReconciledAt ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      ...(existing?.serverVersion !== undefined ? { serverVersion: existing.serverVersion } : {}),
    };
    try {
      validateCashAccount(candidate, currencyCode);
    } catch (err) {
      setCashError(err instanceof Error ? err.message : 'Invalid account details.');
      return;
    }
    setCashBusy(true);
    try {
      await onUpsertCashAccount(candidate);
      setEditingCashId(null);
      setCashName('');
      setCashBalance('');
      setCashTypeKey('checking');
      setCashFormOpen(false);
    } catch (err) {
      setCashError(err instanceof Error ? err.message : 'Unable to save account.');
    } finally {
      setCashBusy(false);
    }
  };

  const handleSaveGoal = async () => {
    if (busy) return;
    setGoalError('');
    const trimmedName = goalName.trim();
    if (!trimmedName) {
      setGoalError('Enter a goal name.');
      return;
    }
    const parsedTarget = parseMoneyInput(goalTarget, currencyCode);
    if (parsedTarget === null || parsedTarget <= 0) {
      setGoalError('Enter a target amount greater than 0.');
      return;
    }
    const parsedSaved = goalSaved.trim() ? parseMoneyInput(goalSaved, currencyCode) : 0;
    if (parsedSaved === null || parsedSaved < 0) {
      setGoalError('Enter a valid saved amount.');
      return;
    }
    const now = new Date().toISOString();
    const existing = editingGoalId ? savingsGoals.find(g => g.id === editingGoalId) : undefined;
    const candidate: SavingsGoal = {
      id: existing?.id ?? Crypto.randomUUID(),
      name: trimmedName,
      category: goalCategory,
      targetAmount: parsedTarget,
      savedAmount: parsedSaved,
      monthlyContributionTarget: existing?.monthlyContributionTarget ?? 0,
      targetDate: existing?.targetDate ?? null,
      linkedCashAccountId: existing?.linkedCashAccountId ?? null,
      active: existing?.active ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      ...(existing?.serverVersion !== undefined ? { serverVersion: existing.serverVersion } : {}),
    };
    try {
      validateSavingsGoal(candidate, currencyCode);
    } catch (err) {
      setGoalError(err instanceof Error ? err.message : 'Invalid goal details.');
      return;
    }
    setGoalBusy(true);
    try {
      await onUpsertSavingsGoal(candidate);
      setEditingGoalId(null);
      setGoalName('');
      setGoalTarget('');
      setGoalSaved('');
      setGoalCategory('emergency_fund');
      setGoalFormOpen(false);
    } catch (err) {
      setGoalError(err instanceof Error ? err.message : 'Unable to save goal.');
    } finally {
      setGoalBusy(false);
    }
  };

  const handleRemoveCash = async (id: string) => {
    if (busy) return;
    setCashError('');
    setRemovingId(id);
    try {
      await onDeleteCashAccount(id);
      if (editingCashId === id) {
        setEditingCashId(null);
        setCashFormOpen(false);
      }
    } catch (err) {
      setCashError(err instanceof Error ? err.message : 'Unable to remove account.');
    } finally {
      setRemovingId(null);
    }
  };

  const handleRemoveGoal = async (id: string) => {
    if (busy) return;
    setGoalError('');
    setRemovingId(id);
    try {
      await onDeleteSavingsGoal(id);
      if (editingGoalId === id) {
        setEditingGoalId(null);
        setGoalFormOpen(false);
      }
    } catch (err) {
      setGoalError(err instanceof Error ? err.message : 'Unable to remove goal.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.introBox}>
        <Text style={[styles.title, { color: palette.text }]} accessibilityRole="header">
          Cash &amp; Goals
        </Text>
      </View>

      {cashAccounts.length > 0 || savingsGoals.length > 0 ? (
        <View style={[styles.kpiStrip, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={styles.kpiTile}>
            <Text style={[styles.kpiLabel, { color: palette.muted }]}>TOTAL CASH &amp; ASSETS</Text>
            <AmountText
              value={formatCurrency(totalCashBalance, currencyCode)}
              style={[styles.kpiValue, { color: palette.posInk }]}
            />
          </View>
          <View style={[styles.kpiDivider, { backgroundColor: palette.border }]} />
          <View style={styles.kpiTile}>
            <Text style={[styles.kpiLabel, { color: palette.muted }]}>GOALS SAVED</Text>
            <AmountText
              value={formatCurrency(totalGoalSaved, currencyCode)}
              style={[styles.kpiValue, { color: palette.brand }]}
            />
          </View>
        </View>
      ) : null}

      {/* Cash & Asset Accounts */}
      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          {`Cash & Assets${cashAccounts.length > 0 ? ` (${cashAccounts.length})` : ''}`}
        </Text>
        <View style={[styles.tagPill, { backgroundColor: palette.tint, borderColor: palette.border }]}>
          <Text style={[styles.tagText, { color: palette.muted }]}>OPTIONAL</Text>
        </View>
      </View>

      {cashAccounts.map(account => {
        const chip = resolveCashAccountChip(account);
        const badge = badgeColors(chip.color);
        return (
          <View
            key={account.id}
            style={[styles.itemCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <View style={[styles.iconBadge, { backgroundColor: badge.bg, borderColor: badge.border }]}>
              <AppIcon name={chip.icon} size={17} color={chip.color} />
            </View>
            <View style={styles.itemBody}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>
                {account.name}
              </Text>
              <View style={styles.itemMetaRow}>
                <View style={[styles.typeBadge, { backgroundColor: badge.bg }]}>
                  <Text style={[styles.typeBadgeText, { color: badge.fg }]}>{chip.label}</Text>
                </View>
                <AmountText
                  value={formatCurrency(account.balance, currencyCode)}
                  style={[styles.itemAmount, { color: palette.posInk }]}
                />
                <View style={styles.itemActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${account.name}`}
                    disabled={busy}
                    onPress={() => startEditCash(account)}
                    style={styles.actionBtn}
                  >
                    <Text style={[styles.actionBtnText, { color: palette.brand }]}>Edit</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${account.name}`}
                    disabled={busy}
                    onPress={() => void handleRemoveCash(account.id)}
                    style={styles.actionBtn}
                  >
                    <Text style={[styles.actionBtnText, { color: palette.muted }]}>Remove</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        );
      })}

      {cashFormOpen ? (
        <View style={[styles.formCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.formTitle, { color: palette.text }]}>
            {editingCashId ? 'Edit cash or asset' : 'Add cash or asset'}
          </Text>
          <Text style={[styles.fieldLabel, { color: palette.muted }]}>Account type *</Text>
          <View style={styles.chipWrap}>
            {CASH_TYPE_CHIPS.map(chip => {
              const selected = cashTypeKey === chip.key;
              const badge = badgeColors(chip.color);
              return (
                <Pressable
                  key={chip.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={chip.label}
                  onPress={() => {
                    setCashError('');
                    setCashTypeKey(chip.key);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected ? badge.bg : palette.raised,
                      borderColor: selected ? badge.fg : palette.border,
                    },
                  ]}
                >
                  <AppIcon name={chip.icon} size={14} color={selected ? chip.color : palette.muted} />
                  <Text style={[styles.chipLabel, { color: selected ? palette.text : palette.muted }]}>
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.fieldLabel, { color: palette.muted }]}>Account name *</Text>
          <TextInput
            accessibilityLabel="Cash account name"
            style={[styles.input, { backgroundColor: palette.canvas, borderColor: palette.inputBorder, color: palette.text }]}
            value={cashName}
            onChangeText={val => {
              setCashError('');
              setCashName(val);
            }}
            placeholder={cashTypeKey === 'emergency' ? 'Emergency Fund' : cashTypeKey === 'investment' ? 'Brokerage' : 'Main Checking'}
            placeholderTextColor={palette.muted}
            maxLength={120}
          />

          <Text style={[styles.fieldLabel, { color: palette.muted }]}>{`Balance (${currencySymbol}) *`}</Text>
          <TextInput
            accessibilityLabel="Cash account balance"
            style={[styles.input, { backgroundColor: palette.canvas, borderColor: palette.inputBorder, color: palette.text }]}
            keyboardType="decimal-pad"
            value={cashBalance}
            onChangeText={val => {
              setCashError('');
              setCashBalance(prev => acceptMoneyEdit(prev, val, currencyCode));
            }}
            placeholder="0.00"
            placeholderTextColor={palette.muted}
          />

          {!!cashError ? (
            <Text style={[styles.errorText, { color: palette.neg }]} accessibilityRole="alert">
              {cashError}
            </Text>
          ) : null}

          <View style={styles.formActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel cash account"
              disabled={busy}
              onPress={() => {
                setCashError('');
                setEditingCashId(null);
                setCashFormOpen(false);
              }}
              style={[styles.secondaryBtn, { backgroundColor: palette.raised, borderColor: palette.border }]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.text }]}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save cash account"
              disabled={busy}
              onPress={() => void handleSaveCash()}
              style={[styles.saveBtn, { backgroundColor: palette.brand }]}
            >
              {cashBusy ? (
                <ActivityIndicator color={palette.onBrand} size="small" />
              ) : (
                <Text style={[styles.saveBtnText, { color: palette.onBrand }]}>Save account</Text>
              )}
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add cash or asset account"
          disabled={busy}
          onPress={() => {
            setCashError('');
            setGoalFormOpen(false);
            setEditingGoalId(null);
            setEditingCashId(null);
            setCashTypeKey('checking');
            setCashName('');
            setCashBalance('');
            setCashFormOpen(true);
          }}
          style={[styles.addRowBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.iconBadge, { backgroundColor: palette.tint, borderColor: palette.border }]}>
            <AppIcon name="plus" size={16} color={palette.brand} />
          </View>
          <Text style={[styles.addRowLabel, { color: palette.text }]}>Add cash or asset</Text>
        </Pressable>
      )}

      {/* Savings Goals */}
      <View style={[styles.sectionHeaderRow, { marginTop: 18 }]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          {`Savings Goals${savingsGoals.length > 0 ? ` (${savingsGoals.length})` : ''}`}
        </Text>
        <View style={[styles.tagPill, { backgroundColor: palette.tint, borderColor: palette.border }]}>
          <Text style={[styles.tagText, { color: palette.muted }]}>OPTIONAL</Text>
        </View>
      </View>

      {savingsGoals.map(goal => {
        const chip = resolveGoalChip(goal.category);
        const badge = badgeColors(chip.color);
        const pct = goal.targetAmount > 0 ? Math.min(100, Math.round((goal.savedAmount / goal.targetAmount) * 100)) : 0;
        return (
          <View
            key={goal.id}
            style={[styles.itemCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <View style={[styles.iconBadge, { backgroundColor: badge.bg, borderColor: badge.border }]}>
              <AppIcon name={chip.icon} size={17} color={chip.color} />
            </View>
            <View style={styles.itemBody}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>
                {goal.name}
              </Text>
              <View style={styles.itemMetaRow}>
                <View style={[styles.typeBadge, { backgroundColor: badge.bg }]}>
                  <Text style={[styles.typeBadgeText, { color: badge.fg }]}>{chip.label}</Text>
                </View>
                <View style={styles.itemActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${goal.name}`}
                    disabled={busy}
                    onPress={() => startEditGoal(goal)}
                    style={styles.actionBtn}
                  >
                    <Text style={[styles.actionBtnText, { color: palette.brand }]}>Edit</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${goal.name}`}
                    disabled={busy}
                    onPress={() => void handleRemoveGoal(goal.id)}
                    style={styles.actionBtn}
                  >
                    <Text style={[styles.actionBtnText, { color: palette.muted }]}>Remove</Text>
                  </Pressable>
                </View>
              </View>
              <View style={styles.goalProgressRow}>
                <AmountText
                  value={formatCurrency(goal.savedAmount, currencyCode)}
                  style={[styles.goalAmtText, { color: palette.text }]}
                />
                <Text style={[styles.goalSlash, { color: palette.muted }]}>/</Text>
                <AmountText
                  value={formatCurrency(goal.targetAmount, currencyCode)}
                  style={[styles.goalAmtText, { color: palette.muted }]}
                />
                <Text style={[styles.goalPct, { color: badge.fg }]}>{`${pct}%`}</Text>
              </View>
              <View style={[styles.goalTrack, { backgroundColor: palette.raised }]}>
                <View style={[styles.goalFill, { width: `${pct}%`, backgroundColor: badge.fg }]} />
              </View>
            </View>
          </View>
        );
      })}

      {goalFormOpen ? (
        <View style={[styles.formCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.formTitle, { color: palette.text }]}>
            {editingGoalId ? 'Edit savings goal' : 'Add savings goal'}
          </Text>
          <Text style={[styles.fieldLabel, { color: palette.muted }]}>Category *</Text>
          <View style={styles.chipWrap}>
            {GOAL_CATEGORY_CHIPS.map(chip => {
              const selected = goalCategory === chip.category;
              const badge = badgeColors(chip.color);
              return (
                <Pressable
                  key={chip.category}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={chip.label}
                  onPress={() => {
                    setGoalError('');
                    setGoalCategory(chip.category);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected ? badge.bg : palette.raised,
                      borderColor: selected ? badge.fg : palette.border,
                    },
                  ]}
                >
                  <AppIcon name={chip.icon} size={14} color={selected ? chip.color : palette.muted} />
                  <Text style={[styles.chipLabel, { color: selected ? palette.text : palette.muted }]}>
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.fieldLabel, { color: palette.muted }]}>Goal name *</Text>
          <TextInput
            accessibilityLabel="Savings goal name"
            style={[styles.input, { backgroundColor: palette.canvas, borderColor: palette.inputBorder, color: palette.text }]}
            value={goalName}
            onChangeText={val => {
              setGoalError('');
              setGoalName(val);
            }}
            placeholder={goalCategory === 'emergency_fund' ? '3-Month Buffer' : goalCategory === 'travel' ? 'Summer Trip' : 'Goal Name'}
            placeholderTextColor={palette.muted}
            maxLength={120}
          />

          <View style={styles.grid2}>
            <View style={styles.flex1}>
              <Text style={[styles.fieldLabel, { color: palette.muted }]}>{`Target (${currencySymbol}) *`}</Text>
              <TextInput
                accessibilityLabel="Goal target amount"
                style={[styles.input, { backgroundColor: palette.canvas, borderColor: palette.inputBorder, color: palette.text }]}
                keyboardType="decimal-pad"
                value={goalTarget}
                onChangeText={val => {
                  setGoalError('');
                  setGoalTarget(prev => acceptMoneyEdit(prev, val, currencyCode));
                }}
                placeholder="5000.00"
                placeholderTextColor={palette.muted}
              />
            </View>
            <View style={styles.flex1}>
              <Text style={[styles.fieldLabel, { color: palette.muted }]}>{`Saved so far (${currencySymbol})`}</Text>
              <TextInput
                accessibilityLabel="Goal saved so far"
                style={[styles.input, { backgroundColor: palette.canvas, borderColor: palette.inputBorder, color: palette.text }]}
                keyboardType="decimal-pad"
                value={goalSaved}
                onChangeText={val => {
                  setGoalError('');
                  setGoalSaved(prev => acceptMoneyEdit(prev, val, currencyCode));
                }}
                placeholder="0.00"
                placeholderTextColor={palette.muted}
              />
            </View>
          </View>

          {!!goalError ? (
            <Text style={[styles.errorText, { color: palette.neg }]} accessibilityRole="alert">
              {goalError}
            </Text>
          ) : null}

          <View style={styles.formActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel savings goal"
              disabled={busy}
              onPress={() => {
                setGoalError('');
                setEditingGoalId(null);
                setGoalFormOpen(false);
              }}
              style={[styles.secondaryBtn, { backgroundColor: palette.raised, borderColor: palette.border }]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.text }]}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save savings goal"
              disabled={busy}
              onPress={() => void handleSaveGoal()}
              style={[styles.saveBtn, { backgroundColor: palette.brand }]}
            >
              {goalBusy ? (
                <ActivityIndicator color={palette.onBrand} size="small" />
              ) : (
                <Text style={[styles.saveBtnText, { color: palette.onBrand }]}>Save goal</Text>
              )}
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add savings goal"
          disabled={busy}
          onPress={() => {
            setGoalError('');
            setCashFormOpen(false);
            setEditingCashId(null);
            setEditingGoalId(null);
            setGoalCategory('emergency_fund');
            setGoalName('');
            setGoalTarget('');
            setGoalSaved('');
            setGoalFormOpen(true);
          }}
          style={[styles.addRowBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.iconBadge, { backgroundColor: palette.tint, borderColor: palette.border }]}>
            <AppIcon name="flag" size={16} color={palette.brand} />
          </View>
          <Text style={[styles.addRowLabel, { color: palette.text }]}>Add savings goal</Text>
        </Pressable>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  flex1: { flex: 1 },
  introBox: { marginTop: 4, marginBottom: 8 },
  title: { fontSize: 25, fontWeight: '700', letterSpacing: -0.4 },
  kpiStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  kpiTile: { flex: 1, gap: 3 },
  kpiDivider: { width: 1, height: 32, marginHorizontal: 12 },
  kpiLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  kpiValue: { fontSize: 18, fontWeight: '800' },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 2,
  },
  sectionTitle: { fontSize: 14, fontWeight: '700' },
  tagPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  tagText: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.6 },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  itemBody: { flex: 1, minWidth: 0, gap: 6 },
  itemTitle: { fontSize: 14, fontWeight: '700', lineHeight: 19 },
  itemMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: 'auto',
  },
  typeBadge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  typeBadgeText: { fontSize: 10, fontWeight: '700' },
  itemAmount: { fontSize: 14.5, fontWeight: '800' },
  goalProgressRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  goalAmtText: { fontSize: 12.5, fontWeight: '700' },
  goalSlash: { fontSize: 11, fontWeight: '600' },
  goalPct: { fontSize: 11, fontWeight: '800', marginLeft: 'auto' },
  goalTrack: { height: 4, borderRadius: 2, overflow: 'hidden' },
  goalFill: { height: 4, borderRadius: 2 },
  actionBtn: { paddingVertical: 3, paddingHorizontal: 4 },
  actionBtnText: { fontSize: 12, fontWeight: '700' },
  addRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  addRowLabel: { fontSize: 13.5, fontWeight: '700' },
  formCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  formTitle: { fontSize: 14, fontWeight: '700' },
  fieldLabel: { fontSize: 11, fontWeight: '700', marginTop: 4 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  chipLabel: { fontSize: 12, fontWeight: '700' },
  input: {
    minHeight: 42,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  grid2: { flexDirection: 'row', gap: 8 },
  formActions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  secondaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '600' },
  saveBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: { fontSize: 13, fontWeight: '700' },
  errorText: { fontSize: 12, fontWeight: '600', marginTop: 2 },
});
