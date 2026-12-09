import type { DebtItem } from '../onboarding-domain';
import { isPaidOffAccountArchived } from './ledger';

export type StrategyScope = 'credit_cards' | 'cards_and_loans' | 'mortgage';

export const STRATEGY_SCOPES: readonly StrategyScope[] = [
  'credit_cards',
  'cards_and_loans',
  'mortgage',
] as const;

export const DEFAULT_STRATEGY_SCOPE: StrategyScope = 'cards_and_loans';

export const STRATEGY_SCOPE_LABELS: Readonly<Record<StrategyScope, string>> = {
  credit_cards: 'Credit cards',
  cards_and_loans: 'Cards & loans',
  mortgage: 'Mortgage',
};

export type StrategyDraftHandoff = Readonly<{
  nonce: number;
  monthlyExtra: number;
  oneTimeExtraAmount: number;
  oneTimeExtraDate: string;
  strategyScope?: StrategyScope;
}>;

export function isDebtCategoryInStrategyScope(
  category: DebtItem['category'],
  scope: StrategyScope,
): boolean {
  if (scope === 'credit_cards') return category === 'Credit card';
  if (scope === 'mortgage') return category === 'Mortgage';
  return category !== 'Mortgage';
}

export function isDebtInStrategyScope(
  debt: DebtItem,
  scope: StrategyScope,
  archivedPaidOffDebtIds: readonly string[] = [],
): boolean {
  if (isPaidOffAccountArchived(debt, archivedPaidOffDebtIds)) return false;
  return isDebtCategoryInStrategyScope(debt.category, scope);
}

export function filterDebtsForStrategyScope(
  debts: readonly DebtItem[],
  scope: StrategyScope,
  archivedPaidOffDebtIds: readonly string[] = [],
): DebtItem[] {
  return debts.filter(debt => isDebtInStrategyScope(debt, scope, archivedPaidOffDebtIds));
}

export function filterActiveDebtsForStrategyScope(
  debts: readonly DebtItem[],
  scope: StrategyScope,
  archivedPaidOffDebtIds: readonly string[] = [],
): DebtItem[] {
  return debts.filter(
    debt => debt.balance > 0 && isDebtInStrategyScope(debt, scope, archivedPaidOffDebtIds),
  );
}

export function getStrategyScopeCounts(
  debts: readonly DebtItem[],
  archivedPaidOffDebtIds: readonly string[] = [],
): Readonly<Record<StrategyScope, number>> {
  let creditCards = 0;
  let cardsAndLoans = 0;
  let mortgage = 0;
  for (const debt of debts) {
    if (debt.balance <= 0 || isPaidOffAccountArchived(debt, archivedPaidOffDebtIds)) continue;
    if (debt.category === 'Mortgage') {
      mortgage += 1;
    } else {
      cardsAndLoans += 1;
      if (debt.category === 'Credit card') creditCards += 1;
    }
  }
  return {
    credit_cards: creditCards,
    cards_and_loans: cardsAndLoans,
    mortgage,
  };
}

export function filterCustomPayoffOrderForScope(
  customPayoffOrder: readonly string[] | undefined,
  scopedDebts: readonly DebtItem[],
): string[] | undefined {
  if (!customPayoffOrder) return undefined;
  const allowedIds = new Set(scopedDebts.map(debt => debt.id));
  return customPayoffOrder.filter(id => allowedIds.has(id));
}

/**
 * Replaces the relative order of `reorderedScopedIds` inside `existingOrder` while preserving
 * non-scoped debt IDs so reordering Credit cards never drops Auto/Personal loan order.
 */
export function mergeScopedCustomPayoffOrder(
  existingOrder: readonly string[] | undefined,
  reorderedScopedIds: readonly string[],
): string[] {
  const scopedSet = new Set(reorderedScopedIds);
  const base = (existingOrder ?? []).filter(id => !scopedSet.has(id));
  if (!existingOrder || existingOrder.length === 0) return [...reorderedScopedIds];
  const result: string[] = [];
  let scopedIndex = 0;
  for (const id of existingOrder) {
    if (scopedSet.has(id)) {
      if (scopedIndex < reorderedScopedIds.length) {
        result.push(reorderedScopedIds[scopedIndex]);
        scopedIndex += 1;
      }
    } else {
      result.push(id);
    }
  }
  while (scopedIndex < reorderedScopedIds.length) {
    result.push(reorderedScopedIds[scopedIndex]);
    scopedIndex += 1;
  }
  // Ensure any remaining non-scoped IDs are preserved even if duplicates existed.
  for (const id of base) {
    if (!result.includes(id)) result.push(id);
  }
  return result;
}

export type ScopedPayoffEngineInput = Readonly<{
  debts: DebtItem[];
  escrowExcludedCount: number;
  escrowMissingCount: number;
}>;

/**
 * Prepares scope-filtered debts for `calculateStrategyScenario` / `comparePayoffStrategies`
 * without touching `src/finance/payoff.ts`.
 *
 * For `'mortgage'`, maps each mortgage debt to a non-mortgage loan category for amortization
 * (matching `calculateIndependentMortgageProjections`), subtracting known monthly escrow when
 * entered and valid without ever guessing missing escrow.
 */
export function prepareDebtsForScopedStrategyEngine(
  debts: readonly DebtItem[],
  scope: StrategyScope,
  archivedPaidOffDebtIds: readonly string[] = [],
  mortgageEscrowByDebtId?: Readonly<Record<string, number>>,
): ScopedPayoffEngineInput {
  const scoped = filterDebtsForStrategyScope(debts, scope, archivedPaidOffDebtIds);
  if (scope !== 'mortgage') {
    return { debts: scoped, escrowExcludedCount: 0, escrowMissingCount: 0 };
  }
  let escrowExcludedCount = 0;
  let escrowMissingCount = 0;
  const adapted = scoped.map(debt => {
    const escrow = mortgageEscrowByDebtId?.[debt.id];
    const hasValidEscrow =
      escrow !== undefined &&
      Number.isFinite(escrow) &&
      escrow >= 0 &&
      escrow <= debt.minimumPayment;
    if (debt.balance > 0) {
      if (hasValidEscrow) escrowExcludedCount += 1;
      else escrowMissingCount += 1;
    }
    return {
      ...debt,
      category: 'Other loan' as const,
      minimumPayment: hasValidEscrow ? Math.max(0, debt.minimumPayment - escrow) : debt.minimumPayment,
    };
  });
  return {
    debts: adapted,
    escrowExcludedCount,
    escrowMissingCount,
  };
}
