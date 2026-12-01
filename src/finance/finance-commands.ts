import type { Session } from '@supabase/supabase-js';
import * as Crypto from 'expo-crypto';
import {
  type LedgerTransaction,
  type ReconciliationAnchor,
  type TransactionCategory,
  applyTransactionToBalance,
  calculateTransactionBalanceDelta,
} from './ledger';
import {
  type RecurringBill,
  createConfirmedRecurringBillTransaction,
  executeRecurringBillSave,
  executeRecurringBillRemoval,
} from './recurring-bills';
import {
  persistTransaction,
  updateTransaction,
  deleteTransaction,
  reconcileDebtAtomic,
  persistRecurringBill,
  deleteRecurringBill,
  persistCashAccount,
  deleteCashAccount,
  reconcileCashAccountAtomic,
  persistSavingsGoal,
  deleteSavingsGoal,
  type FinanceMutationResult,
  type FinanceSyncStatus,
} from '../finance-storage';
import type { CashAccount, SavingsGoal } from './cash-accounts';
import { makeMoney, moneyFromMajor, moneyToMajor, addMoney, type Money } from './money';
import { currentHouseholdDate, type DateOnly } from './calendar';
import { formatCurrency, type DebtItem, type UserOnboardingData } from '../onboarding-domain';
import { cacheConfirmedDebts } from '../onboarding-storage';
import type { HouseholdContext } from '../household-context';

export type TransactionCommandResult = {
  transactions: LedgerTransaction[];
  updatedOnboardingData?: UserOnboardingData;
  updatedCashAccounts?: CashAccount[];
  updatedSavingsGoals?: SavingsGoal[];
  syncResult: FinanceMutationResult<LedgerTransaction>;
  outcome: 'confirmed' | 'pending' | 'rejected';
};

function updatePaidOffArchiveState(params: {
  data: UserOnboardingData;
  debtId: string;
  previousBalance: number;
  nextBalance: number;
  confirmedPaymentReachedZero?: boolean;
  confirmedMutation?: boolean;
}): UserOnboardingData {
  const archived = new Set(params.data.archivedPaidOffDebtIds ?? []);
  if (params.nextBalance > 0) archived.delete(params.debtId);
  else if (params.nextBalance === 0 && params.previousBalance > 0 && params.confirmedPaymentReachedZero) archived.add(params.debtId);
  const archivedPaidOffDebtIds = [...archived];
  const previous = params.data.archivedPaidOffDebtIds ?? [];
  const changed = previous.length !== archivedPaidOffDebtIds.length || previous.some(id => !archived.has(id));
  if (!changed) return params.data;
  return {
    ...params.data,
    archivedPaidOffDebtIds,
    ...(params.confirmedMutation ? {
      settingsRevision: (params.data.settingsRevision ?? 0) + 1,
    } : {}),
  };
}

export async function executeAddTransaction(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  transaction: LedgerTransaction;
  currentTransactions: LedgerTransaction[];
  currencyCode: string;
  currentCashAccounts?: CashAccount[];
  currentSavingsGoals?: SavingsGoal[];
}): Promise<TransactionCommandResult> {
  const { session, onboardingData, transaction, currentTransactions, currencyCode, currentCashAccounts, currentSavingsGoals } = params;
  const nextTransactions = [transaction, ...currentTransactions];
  const targetDebt = transaction.accountId
    ? onboardingData.debts.find(d => d.id === transaction.accountId)
    : undefined;
  const sourceCash = transaction.cashAccountId && currentCashAccounts
    ? currentCashAccounts.find(c => c.id === transaction.cashAccountId)
    : undefined;
  const destCash = transaction.toCashAccountId && currentCashAccounts
    ? currentCashAccounts.find(c => c.id === transaction.toCashAccountId)
    : undefined;
  const targetGoal = transaction.savingsGoalId && currentSavingsGoals
    ? currentSavingsGoals.find(g => g.id === transaction.savingsGoalId)
    : undefined;

  const syncResult = await persistTransaction({
    session,
    userId: onboardingData.userId,
    householdContext: onboardingData.householdContext,
    transaction,
    allTransactions: nextTransactions,
    expectedVersion: targetDebt?.serverVersion,
    expectedCashVersion: sourceCash?.serverVersion,
    expectedToCashVersion: destCash?.serverVersion,
    expectedGoalVersion: targetGoal?.serverVersion,
  });

  if (syncResult.failureKind === 'rejected') {
    throw syncResult.error ?? new Error('Transaction was rejected by server.');
  }

  const confirmedTx: LedgerTransaction = syncResult.syncStatus === 'synced'
    ? {
        ...transaction,
        updatedAt: syncResult.data.updatedAt ?? syncResult.data.createdAt,
        isPending: false,
      }
    : {
        ...transaction,
        isPending: true,
      };

  const finalTransactions = [confirmedTx, ...currentTransactions.filter(t => t.id !== transaction.id)];

  let updatedData = onboardingData;

  if (transaction.accountId && targetDebt) {
    const currentMoney = moneyFromMajor(targetDebt.balance, currencyCode);
    const updatedMoney = applyTransactionToBalance(currentMoney, transaction, targetDebt.category);
    updatedData = {
      ...onboardingData,
      debts: onboardingData.debts.map(debt => debt.id === targetDebt.id
        ? {
            ...debt,
            balance: syncResult.syncStatus === 'synced' && syncResult.accountBalance !== undefined
              ? syncResult.accountBalance
              : moneyToMajor(updatedMoney),
            serverVersion: syncResult.accountVersion ?? debt.serverVersion,
          }
        : debt),
    };
    const updatedDebt = updatedData.debts.find(debt => debt.id === targetDebt.id)!;
    if (syncResult.syncStatus === 'synced') {
      updatedData = updatePaidOffArchiveState({
        data: updatedData,
        debtId: targetDebt.id,
        previousBalance: targetDebt.balance,
        nextBalance: updatedDebt.balance,
        confirmedPaymentReachedZero: transaction.deletedAt === null && transaction.category === 'payment' &&
          calculateTransactionBalanceDelta(transaction, targetDebt.category).minorUnits < 0,
        confirmedMutation: true,
      });
    }
  }

  let updatedCashAccounts = currentCashAccounts;
  if (currentCashAccounts && (transaction.cashAccountId || transaction.toCashAccountId)) {
    const txMajor = moneyToMajor(transaction.amount);
    updatedCashAccounts = currentCashAccounts.map(acc => {
      if (acc.id === transaction.cashAccountId) {
        const delta = transaction.category === 'cash_deposit' || transaction.category === 'goal_withdrawal' ? txMajor : -txMajor;
        return {
          ...acc,
          balance: syncResult.syncStatus === 'synced' && syncResult.cashAccountBalance !== undefined
            ? syncResult.cashAccountBalance
            : moneyToMajor(addMoney(moneyFromMajor(acc.balance, currencyCode), moneyFromMajor(delta, currencyCode))),
          serverVersion: syncResult.cashAccountVersion ?? acc.serverVersion,
        };
      }
      if (acc.id === transaction.toCashAccountId) {
        const delta = transaction.category === 'goal_withdrawal' ? -txMajor : txMajor;
        return {
          ...acc,
          balance: syncResult.syncStatus === 'synced' && syncResult.toCashAccountBalance !== undefined
            ? syncResult.toCashAccountBalance
            : moneyToMajor(addMoney(moneyFromMajor(acc.balance, currencyCode), moneyFromMajor(delta, currencyCode))),
          serverVersion: syncResult.toCashAccountVersion ?? acc.serverVersion,
        };
      }
      return acc;
    });
  }

  let updatedSavingsGoals = currentSavingsGoals;
  if (currentSavingsGoals && transaction.savingsGoalId) {
    const txMajor = moneyToMajor(transaction.amount);
    updatedSavingsGoals = currentSavingsGoals.map(goal => {
      if (goal.id !== transaction.savingsGoalId) return goal;
      const delta = transaction.category === 'goal_contribution' ? txMajor : -txMajor;
      const nextSaved = Math.max(0, moneyToMajor(addMoney(moneyFromMajor(goal.savedAmount, currencyCode), moneyFromMajor(delta, currencyCode))));
      return {
        ...goal,
        savedAmount: syncResult.syncStatus === 'synced' && syncResult.goalSavedAmount !== undefined
          ? syncResult.goalSavedAmount
          : nextSaved,
        serverVersion: syncResult.goalVersion ?? goal.serverVersion,
      };
    });
  }

  return {
    transactions: finalTransactions,
    updatedOnboardingData: updatedData,
    updatedCashAccounts,
    updatedSavingsGoals,
    syncResult: {
      ...syncResult,
      data: confirmedTx,
    },
    outcome: syncResult.outcome,
  };
}

export type ReconcileCommandResult = {
  transactions: LedgerTransaction[];
  reconciliationAnchors: ReconciliationAnchor[];
  updatedOnboardingData: UserOnboardingData;
  outcome: 'confirmed' | 'pending' | 'rejected';
  syncStatus: FinanceSyncStatus;
};

export async function executeReconcileDebt(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  item: DebtItem;
  verifiedBalance: number;
  reason: 'interest_adjustment' | 'balance_adjustment' | 'credit_adjustment';
  currencyCode: string;
  currencySymbol: string;
  currentTransactions: LedgerTransaction[];
  currentAnchors: ReconciliationAnchor[];
  householdTimeZone?: string;
}): Promise<ReconcileCommandResult> {
  const {
    session,
    onboardingData,
    item,
    verifiedBalance,
    reason,
    currencyCode,
    currencySymbol,
    currentTransactions,
    currentAnchors,
    householdTimeZone,
  } = params;

  const oldMoney = moneyFromMajor(item.balance, currencyCode);
  const verifiedMoney = moneyFromMajor(verifiedBalance, currencyCode);
  const driftMinor = verifiedMoney.minorUnits - oldMoney.minorUnits;
  const verifiedMajor = moneyToMajor(verifiedMoney);
  const todayDate = currentHouseholdDate(householdTimeZone);

  let nextTransactions = currentTransactions;
  let adjTx: LedgerTransaction | null = null;
  let adjId: string | null = null;

  if (driftMinor !== 0) {
    const isPositive = driftMinor > 0;
    const category: TransactionCategory = isPositive
      ? (reason === 'interest_adjustment' ? 'interest_adjustment' : 'balance_adjustment')
      : 'credit_adjustment';

    const payee = reason === 'interest_adjustment'
      ? 'Interest reconciliation adjustment'
      : (isPositive ? 'Statement balance reconciliation' : 'Balance Adjustment');

    const memo = `Reconciled from ${formatCurrency(moneyToMajor(oldMoney), currencySymbol)} to ${formatCurrency(verifiedMajor, currencySymbol)} (${reason.replace('_', ' ')})`;
    adjId = Crypto.randomUUID();

    adjTx = {
      id: adjId,
      accountId: item.id,
      date: todayDate,
      amount: makeMoney(currencyCode, Math.abs(driftMinor)),
      category,
      payee,
      memo,
      source: 'reconciliation',
      reconciled: true,
      createdAt: new Date().toISOString(),
      deletedAt: null,
    };

    nextTransactions = [adjTx, ...currentTransactions];
  }

  const anchor: ReconciliationAnchor = {
    id: Crypto.randomUUID(),
    accountId: item.id,
    asOfDate: todayDate,
    verifiedBalance: verifiedMoney,
    note: reason,
    createdAt: new Date().toISOString(),
    createdAdjustmentId: adjId,
  };

  const nextAnchors = [anchor, ...currentAnchors];

  // Atomically persist adjustment transaction, reconciliation anchor, and balance update
  const reconcileRes = await reconcileDebtAtomic({
    session,
    userId: onboardingData.userId,
    householdContext: onboardingData.householdContext,
    accountId: item.id,
    verifiedBalance: verifiedMajor,
    asOfDate: todayDate,
    reason,
    anchor,
    adjustmentTx: adjTx,
    allTransactions: nextTransactions,
    allAnchors: nextAnchors,
    expectedVersion: item.serverVersion,
  });

  if (reconcileRes.failureKind === 'rejected') {
    throw reconcileRes.error ?? new Error('Reconciliation was rejected by server.');
  }

  const { id } = item;
  const finalBalance = reconcileRes.newBalance;
  const finalVersion = reconcileRes.newVersion ?? item.serverVersion;

  const updatedDebts = onboardingData.debts.map(d => d.id === id ? {
    ...d,
    balance: finalBalance,
    serverVersion: finalVersion,
  } : d);

  const updatedData: UserOnboardingData = {
    ...onboardingData,
    debts: updatedDebts,
  };
  const archiveAdjustedData = reconcileRes.syncStatus === 'synced'
    ? updatePaidOffArchiveState({
        data: updatedData,
        debtId: item.id,
        previousBalance: item.balance,
        nextBalance: finalBalance,
        confirmedMutation: true,
      })
    : updatedData;

  // Reconciliation RPC already updated this debt atomically. Never issue a second
  // client debt update: it would increment the version again and risk stale writes.
  if (reconcileRes.outcome === 'confirmed') {
    await cacheConfirmedDebts(archiveAdjustedData);
  }

  return {
    transactions: adjTx ? [{ ...adjTx, isPending: reconcileRes.outcome !== 'confirmed' }, ...currentTransactions] : currentTransactions,
    reconciliationAnchors: nextAnchors,
    updatedOnboardingData: archiveAdjustedData,
    outcome: reconcileRes.outcome,
    syncStatus: reconcileRes.syncStatus,
  };
}

export async function executeRecordBillPayment(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  bill: RecurringBill;
  dueCycle: DateOnly;
  amount?: Money;
  currencyCode: string;
  currentTransactions: LedgerTransaction[];
  householdTimeZone?: string;
}): Promise<TransactionCommandResult> {
  const { session, onboardingData, bill, dueCycle, amount, currencyCode, currentTransactions, householdTimeZone } = params;
  const todayDate = currentHouseholdDate(householdTimeZone);

  const stableId = `bill:${bill.id}:${dueCycle}`;
  const transactionId = currentTransactions.some(existing => existing.id === stableId)
    ? `${stableId}:${Crypto.randomUUID()}`
    : stableId;
  const tx = createConfirmedRecurringBillTransaction({ bill, dueCycle, actualDate: todayDate, amount, transactionId });

  return executeAddTransaction({
    session,
    onboardingData,
    transaction: tx,
    currentTransactions,
    currencyCode,
  });
}

export async function executeAddRecurringBill(params: {
  session: Session | null;
  userId: string;
  householdContext?: HouseholdContext;
  bill: RecurringBill;
  currentBills: RecurringBill[];
}): Promise<{ bills: RecurringBill[]; syncResult: FinanceMutationResult<RecurringBill> }> {
  const { session, userId, householdContext, bill, currentBills } = params;
  return executeRecurringBillSave({ session, userId, bill, currentBills,
    storage: {
      persist: args => persistRecurringBill({ session: args.session as Session | null, userId: args.userId, householdContext, bill: args.bill, currentBills: args.currentBills }),
      remove: args => deleteRecurringBill({ session: args.session as Session | null, userId: args.userId, householdContext, billId: args.billId, currentBills: args.currentBills }),
    } }) as Promise<{ bills: RecurringBill[]; syncResult: FinanceMutationResult<RecurringBill> }>;
}

export async function executeDeleteRecurringBill(params: {
  session: Session | null;
  userId: string;
  householdContext?: HouseholdContext;
  billId: string;
  currentBills: RecurringBill[];
}): Promise<{ bills: RecurringBill[]; syncResult: FinanceMutationResult<string> }> {
  const { session, userId, householdContext, billId, currentBills } = params;
  return executeRecurringBillRemoval({ session, userId, billId, currentBills,
    storage: {
      persist: args => persistRecurringBill({ session: args.session as Session | null, userId: args.userId, householdContext, bill: args.bill, currentBills: args.currentBills }),
      remove: args => deleteRecurringBill({ session: args.session as Session | null, userId: args.userId, householdContext, billId: args.billId, currentBills: args.currentBills }),
    } }) as Promise<{ bills: RecurringBill[]; syncResult: FinanceMutationResult<string> }>;
}

export async function executeUpdateTransaction(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  transaction: LedgerTransaction;
  currentTransactions: LedgerTransaction[];
  currencyCode: string;
  currentCashAccounts?: CashAccount[];
  currentSavingsGoals?: SavingsGoal[];
}): Promise<TransactionCommandResult> {
  const { session, onboardingData, transaction, currentTransactions, currencyCode, currentCashAccounts, currentSavingsGoals } = params;
  const oldTx = currentTransactions.find(t => t.id === transaction.id);

  const oldDebt = oldTx?.accountId ? onboardingData.debts.find(d => d.id === oldTx.accountId) : undefined;
  const newDebt = transaction.accountId ? onboardingData.debts.find(d => d.id === transaction.accountId) : undefined;
  const oldCash = oldTx?.cashAccountId && currentCashAccounts ? currentCashAccounts.find(c => c.id === oldTx.cashAccountId) : undefined;
  const newCash = transaction.cashAccountId && currentCashAccounts ? currentCashAccounts.find(c => c.id === transaction.cashAccountId) : undefined;
  const oldToCash = oldTx?.toCashAccountId && currentCashAccounts ? currentCashAccounts.find(c => c.id === oldTx.toCashAccountId) : undefined;
  const newToCash = transaction.toCashAccountId && currentCashAccounts ? currentCashAccounts.find(c => c.id === transaction.toCashAccountId) : undefined;
  const oldGoal = oldTx?.savingsGoalId && currentSavingsGoals ? currentSavingsGoals.find(g => g.id === oldTx.savingsGoalId) : undefined;
  const newGoal = transaction.savingsGoalId && currentSavingsGoals ? currentSavingsGoals.find(g => g.id === transaction.savingsGoalId) : undefined;

  const syncResult = await updateTransaction({
    session,
    userId: onboardingData.userId,
    householdContext: onboardingData.householdContext,
    transaction,
    allTransactions: currentTransactions.map(t => t.id === transaction.id ? transaction : t),
    expectedVersion: newDebt?.serverVersion,
    expectedOldAccountVersion: oldDebt?.serverVersion,
    expectedTxVersion: oldTx?.updatedAt ?? oldTx?.createdAt,
    expectedCashVersion: (newCash ?? oldCash)?.serverVersion,
    expectedToCashVersion: (newToCash ?? oldToCash)?.serverVersion,
    expectedGoalVersion: (newGoal ?? oldGoal)?.serverVersion,
  });

  if (syncResult.failureKind === 'rejected') {
    throw syncResult.error ?? new Error('Transaction update was rejected by server.');
  }

  const updatedTx: LedgerTransaction = syncResult.syncStatus === 'synced'
    ? {
        ...transaction,
        updatedAt: syncResult.data.updatedAt ?? transaction.updatedAt ?? new Date().toISOString(),
        isPending: false,
      }
    : {
        ...transaction,
        isPending: true,
      };

  const nextTransactions = currentTransactions.map(t => t.id === transaction.id ? updatedTx : t);

  let updatedDebts = [...onboardingData.debts];

  const isSameAccount = Boolean(oldTx?.accountId && transaction.accountId && oldTx.accountId === transaction.accountId);

  if (isSameAccount && oldDebt) {
    // Same-account edit: calculate net delta between the new and old transaction
    const oldDelta = (oldTx && oldTx.deletedAt === null)
      ? calculateTransactionBalanceDelta(oldTx, oldDebt.category)
      : makeMoney(currencyCode, 0);
    const newDelta = (transaction.deletedAt === null)
      ? calculateTransactionBalanceDelta(transaction, oldDebt.category)
      : makeMoney(currencyCode, 0);
    const netDeltaMinor = newDelta.minorUnits - oldDelta.minorUnits;
    const curMoney = moneyFromMajor(oldDebt.balance, currencyCode);
    const provMoney = addMoney(curMoney, makeMoney(currencyCode, netDeltaMinor));

    updatedDebts = updatedDebts.map(d => d.id === oldDebt.id ? {
      ...d,
      balance: syncResult.syncStatus === 'synced' && syncResult.accountBalance !== undefined
        ? syncResult.accountBalance
        : moneyToMajor(provMoney),
      serverVersion: syncResult.accountVersion ?? d.serverVersion,
    } : d);
  } else {
    // Cross-account or single-account change
    // 1. Revert previous transaction if it affected a debt account and wasn't already soft-deleted
    if (oldTx && oldTx.accountId && oldTx.deletedAt === null && oldDebt) {
      const oldDelta = calculateTransactionBalanceDelta(oldTx, oldDebt.category);
      const cur = moneyFromMajor(oldDebt.balance, currencyCode);
      const adj = addMoney(cur, makeMoney(currencyCode, -oldDelta.minorUnits));
      updatedDebts = updatedDebts.map(d => d.id === oldDebt.id ? {
        ...d,
        balance: syncResult.syncStatus === 'synced' && syncResult.oldAccountId === oldDebt.id && syncResult.oldAccountBalance !== undefined
          ? syncResult.oldAccountBalance
          : moneyToMajor(adj),
        serverVersion: syncResult.oldAccountId === oldDebt.id && syncResult.oldAccountVersion !== undefined
          ? syncResult.oldAccountVersion
          : d.serverVersion,
      } : d);
    }

    // 2. Apply new transaction if it affects a debt account and is not soft-deleted
    if (transaction.accountId && transaction.deletedAt === null && newDebt) {
      const newDelta = calculateTransactionBalanceDelta(transaction, newDebt.category);
      const cur = moneyFromMajor(newDebt.balance, currencyCode);
      const adj = addMoney(cur, newDelta);
      updatedDebts = updatedDebts.map(d => d.id === newDebt.id ? {
        ...d,
        balance: syncResult.syncStatus === 'synced' && syncResult.accountBalance !== undefined
          ? syncResult.accountBalance
          : moneyToMajor(adj),
        serverVersion: syncResult.accountVersion ?? d.serverVersion,
      } : d);
    }
  }

  const updatedData: UserOnboardingData = {
    ...onboardingData,
    debts: updatedDebts,
  };
  let archiveAdjustedData = updatedData;
  if (syncResult.syncStatus === 'synced') {
    for (const debt of updatedDebts) {
      if (debt.balance > 0 && (archiveAdjustedData.archivedPaidOffDebtIds ?? []).includes(debt.id)) {
        archiveAdjustedData = updatePaidOffArchiveState({ data: archiveAdjustedData, debtId: debt.id, previousBalance: debt.balance, nextBalance: debt.balance, confirmedMutation: true });
      }
    }
    if (transaction.accountId && transaction.deletedAt === null && transaction.category === 'payment' && newDebt) {
      const updatedDebt = updatedDebts.find(debt => debt.id === newDebt.id);
      if (updatedDebt) {
        archiveAdjustedData = updatePaidOffArchiveState({
          data: archiveAdjustedData,
          debtId: newDebt.id,
          previousBalance: newDebt.balance,
          nextBalance: updatedDebt.balance,
          confirmedPaymentReachedZero: calculateTransactionBalanceDelta(transaction, newDebt.category).minorUnits < 0,
          confirmedMutation: true,
        });
      }
    }
  }

  return {
    transactions: nextTransactions,
    updatedOnboardingData: archiveAdjustedData,
    updatedCashAccounts: currentCashAccounts?.map(acc => {
      if (syncResult.syncStatus === 'synced' && acc.id === transaction.cashAccountId && syncResult.cashAccountBalance !== undefined) {
        return { ...acc, balance: syncResult.cashAccountBalance, serverVersion: syncResult.cashAccountVersion ?? acc.serverVersion };
      }
      if (syncResult.syncStatus === 'synced' && acc.id === transaction.toCashAccountId && syncResult.toCashAccountBalance !== undefined) {
        return { ...acc, balance: syncResult.toCashAccountBalance, serverVersion: syncResult.toCashAccountVersion ?? acc.serverVersion };
      }
      return acc;
    }),
    updatedSavingsGoals: currentSavingsGoals?.map(goal => {
      if (syncResult.syncStatus === 'synced' && goal.id === transaction.savingsGoalId && syncResult.goalSavedAmount !== undefined) {
        return { ...goal, savedAmount: syncResult.goalSavedAmount, serverVersion: syncResult.goalVersion ?? goal.serverVersion };
      }
      return goal;
    }),
    syncResult: {
      ...syncResult,
      data: updatedTx,
    },
    outcome: syncResult.outcome,
  };
}

export async function executeDeleteTransaction(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  transactionId: string;
  currentTransactions: LedgerTransaction[];
  currencyCode: string;
  currentCashAccounts?: CashAccount[];
  currentSavingsGoals?: SavingsGoal[];
}): Promise<TransactionCommandResult> {
  const { session, onboardingData, transactionId, currentTransactions, currencyCode, currentCashAccounts, currentSavingsGoals } = params;
  const targetTx = currentTransactions.find(t => t.id === transactionId);
  if (!targetTx) {
    throw new Error(`Transaction with id '${transactionId}' not found`);
  }
  const targetDebt = targetTx.accountId ? onboardingData.debts.find(d => d.id === targetTx.accountId) : undefined;
  const sourceCash = targetTx.cashAccountId && currentCashAccounts ? currentCashAccounts.find(c => c.id === targetTx.cashAccountId) : undefined;
  const destCash = targetTx.toCashAccountId && currentCashAccounts ? currentCashAccounts.find(c => c.id === targetTx.toCashAccountId) : undefined;
  const targetGoal = targetTx.savingsGoalId && currentSavingsGoals ? currentSavingsGoals.find(g => g.id === targetTx.savingsGoalId) : undefined;

  const syncResult = await deleteTransaction({
    session,
    userId: onboardingData.userId,
    householdContext: onboardingData.householdContext,
    transactionId,
    allTransactions: currentTransactions.map(t => t.id === transactionId ? { ...t, deletedAt: new Date().toISOString() } : t),
    expectedVersion: targetDebt?.serverVersion,
    expectedTxVersion: targetTx.updatedAt ?? targetTx.createdAt,
    expectedCashVersion: sourceCash?.serverVersion,
    expectedToCashVersion: destCash?.serverVersion,
    expectedGoalVersion: targetGoal?.serverVersion,
  });

  if (syncResult.failureKind === 'rejected') {
    throw syncResult.error ?? new Error('Transaction deletion was rejected by server.');
  }

  const softDeletedTx: LedgerTransaction = {
    ...targetTx,
    deletedAt: targetTx.deletedAt ?? new Date().toISOString(),
    updatedAt: syncResult.syncStatus === 'synced' ? (syncResult.updatedAt ?? targetTx.updatedAt ?? new Date().toISOString()) : targetTx.updatedAt,
    isPending: syncResult.syncStatus !== 'synced',
  };

  const nextTransactions = currentTransactions.map(t => t.id === transactionId ? softDeletedTx : t);

  let updatedDebts = [...onboardingData.debts];

  if (targetTx.accountId && targetTx.deletedAt === null) {
    if (targetDebt) {
      const delta = calculateTransactionBalanceDelta(targetTx, targetDebt.category);
      const cur = moneyFromMajor(targetDebt.balance, currencyCode);
      const adj = addMoney(cur, makeMoney(currencyCode, -delta.minorUnits));
      updatedDebts = updatedDebts.map(d => d.id === targetDebt.id ? {
        ...d,
        balance: syncResult.syncStatus === 'synced' && syncResult.accountBalance !== undefined
          ? syncResult.accountBalance
          : moneyToMajor(adj),
        serverVersion: syncResult.accountVersion ?? d.serverVersion,
      } : d);
    }
  }

  const updatedData: UserOnboardingData = {
    ...onboardingData,
    debts: updatedDebts,
  };
  const archiveAdjustedData = syncResult.syncStatus === 'synced'
      ? updatedDebts.reduce((data, debt) => debt.balance > 0 && (data.archivedPaidOffDebtIds ?? []).includes(debt.id)
      ? updatePaidOffArchiveState({ data, debtId: debt.id, previousBalance: debt.balance, nextBalance: debt.balance, confirmedMutation: true })
      : data, updatedData)
    : updatedData;

  let updatedCashAccounts = currentCashAccounts;
  if (currentCashAccounts && targetTx.deletedAt === null && (targetTx.cashAccountId || targetTx.toCashAccountId)) {
    const txMajor = moneyToMajor(targetTx.amount);
    updatedCashAccounts = currentCashAccounts.map(acc => {
      if (acc.id === targetTx.cashAccountId) {
        const reverseDelta = targetTx.category === 'cash_deposit' || targetTx.category === 'goal_withdrawal' ? -txMajor : txMajor;
        return {
          ...acc,
          balance: syncResult.syncStatus === 'synced' && syncResult.cashAccountBalance !== undefined
            ? syncResult.cashAccountBalance
            : moneyToMajor(addMoney(moneyFromMajor(acc.balance, currencyCode), moneyFromMajor(reverseDelta, currencyCode))),
          serverVersion: syncResult.cashAccountVersion ?? acc.serverVersion,
        };
      }
      if (acc.id === targetTx.toCashAccountId) {
        const reverseDelta = targetTx.category === 'goal_withdrawal' ? txMajor : -txMajor;
        return {
          ...acc,
          balance: syncResult.syncStatus === 'synced' && syncResult.toCashAccountBalance !== undefined
            ? syncResult.toCashAccountBalance
            : moneyToMajor(addMoney(moneyFromMajor(acc.balance, currencyCode), moneyFromMajor(reverseDelta, currencyCode))),
          serverVersion: syncResult.toCashAccountVersion ?? acc.serverVersion,
        };
      }
      return acc;
    });
  }

  let updatedSavingsGoals = currentSavingsGoals;
  if (currentSavingsGoals && targetTx.deletedAt === null && targetTx.savingsGoalId) {
    const txMajor = moneyToMajor(targetTx.amount);
    updatedSavingsGoals = currentSavingsGoals.map(goal => {
      if (goal.id !== targetTx.savingsGoalId) return goal;
      const reverseDelta = targetTx.category === 'goal_contribution' ? -txMajor : txMajor;
      const nextSaved = Math.max(0, moneyToMajor(addMoney(moneyFromMajor(goal.savedAmount, currencyCode), moneyFromMajor(reverseDelta, currencyCode))));
      return {
        ...goal,
        savedAmount: syncResult.syncStatus === 'synced' && syncResult.goalSavedAmount !== undefined
          ? syncResult.goalSavedAmount
          : nextSaved,
        serverVersion: syncResult.goalVersion ?? goal.serverVersion,
      };
    });
  }

  return {
    transactions: nextTransactions,
    updatedOnboardingData: archiveAdjustedData,
    updatedCashAccounts,
    updatedSavingsGoals,
    syncResult: {
      data: softDeletedTx,
      syncStatus: syncResult.syncStatus,
      outcome: syncResult.outcome,
      failureKind: syncResult.failureKind,
      error: syncResult.error,
      accountBalance: syncResult.accountBalance,
      accountVersion: syncResult.accountVersion,
      cashAccountBalance: syncResult.cashAccountBalance,
      cashAccountVersion: syncResult.cashAccountVersion,
      toCashAccountBalance: syncResult.toCashAccountBalance,
      toCashAccountVersion: syncResult.toCashAccountVersion,
      goalSavedAmount: syncResult.goalSavedAmount,
      goalVersion: syncResult.goalVersion,
      updatedAt: syncResult.updatedAt,
    },
    outcome: syncResult.outcome,
  };
}

export async function executeUpsertCashAccount(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  account: CashAccount;
  currentCashAccounts: CashAccount[];
  currencyCode: string;
}): Promise<{ cashAccounts: CashAccount[]; account: CashAccount }> {
  const existing = params.currentCashAccounts.find(a => a.id === params.account.id);
  const res = await persistCashAccount({
    session: params.session,
    userId: params.onboardingData.userId,
    householdContext: params.onboardingData.householdContext,
    account: params.account,
    expectedVersion: existing ? (existing.serverVersion ?? 1) : null,
    currency: params.currencyCode,
    allCashAccounts: params.currentCashAccounts,
  });
  const saved = res.data;
  const cashAccounts = existing
    ? params.currentCashAccounts.map(a => a.id === saved.id ? saved : a)
    : [...params.currentCashAccounts, saved];
  return { cashAccounts, account: saved };
}

export async function executeDeleteCashAccount(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  accountId: string;
  currentCashAccounts: CashAccount[];
  currencyCode: string;
}): Promise<{ cashAccounts: CashAccount[] }> {
  const existing = params.currentCashAccounts.find(a => a.id === params.accountId);
  if (!existing) return { cashAccounts: params.currentCashAccounts };
  await deleteCashAccount({
    session: params.session,
    userId: params.onboardingData.userId,
    householdContext: params.onboardingData.householdContext,
    accountId: params.accountId,
    expectedVersion: existing.serverVersion ?? 1,
    currency: params.currencyCode,
    allCashAccounts: params.currentCashAccounts,
  });
  return { cashAccounts: params.currentCashAccounts.filter(a => a.id !== params.accountId) };
}

export async function executeReconcileCashAccount(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  account: CashAccount;
  verifiedBalance: number;
  note?: string;
  currencyCode: string;
  currentCashAccounts: CashAccount[];
  currentTransactions: LedgerTransaction[];
  householdTimeZone?: string;
}): Promise<{ cashAccounts: CashAccount[]; transactions: LedgerTransaction[]; account: CashAccount }> {
  const todayDate = currentHouseholdDate(params.householdTimeZone);
  const adjustmentId = `cash-reconcile:${Crypto.randomUUID()}`;
  const res = await reconcileCashAccountAtomic({
    session: params.session,
    userId: params.onboardingData.userId,
    householdContext: params.onboardingData.householdContext,
    accountId: params.account.id,
    verifiedBalance: params.verifiedBalance,
    asOfDate: todayDate,
    expectedVersion: params.account.serverVersion ?? 1,
    adjustmentId,
    note: params.note,
    currency: params.currencyCode,
    allCashAccounts: params.currentCashAccounts,
    allTransactions: params.currentTransactions,
  });
  return {
    cashAccounts: params.currentCashAccounts.map(a => a.id === res.account.id ? res.account : a),
    transactions: res.transaction ? [res.transaction, ...params.currentTransactions] : params.currentTransactions,
    account: res.account,
  };
}

export async function executeUpsertSavingsGoal(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  goal: SavingsGoal;
  currentSavingsGoals: SavingsGoal[];
  currencyCode: string;
}): Promise<{ savingsGoals: SavingsGoal[]; goal: SavingsGoal }> {
  const existing = params.currentSavingsGoals.find(g => g.id === params.goal.id);
  const res = await persistSavingsGoal({
    session: params.session,
    userId: params.onboardingData.userId,
    householdContext: params.onboardingData.householdContext,
    goal: params.goal,
    expectedVersion: existing ? (existing.serverVersion ?? 1) : null,
    currency: params.currencyCode,
    allSavingsGoals: params.currentSavingsGoals,
  });
  const saved = res.data;
  const savingsGoals = existing
    ? params.currentSavingsGoals.map(g => g.id === saved.id ? saved : g)
    : [...params.currentSavingsGoals, saved];
  return { savingsGoals, goal: saved };
}

export async function executeDeleteSavingsGoal(params: {
  session: Session | null;
  onboardingData: UserOnboardingData;
  goalId: string;
  currentSavingsGoals: SavingsGoal[];
  currencyCode: string;
}): Promise<{ savingsGoals: SavingsGoal[] }> {
  const existing = params.currentSavingsGoals.find(g => g.id === params.goalId);
  if (!existing) return { savingsGoals: params.currentSavingsGoals };
  await deleteSavingsGoal({
    session: params.session,
    userId: params.onboardingData.userId,
    householdContext: params.onboardingData.householdContext,
    goalId: params.goalId,
    expectedVersion: existing.serverVersion ?? 1,
    currency: params.currencyCode,
    allSavingsGoals: params.currentSavingsGoals,
  });
  return { savingsGoals: params.currentSavingsGoals.filter(g => g.id !== params.goalId) };
}
