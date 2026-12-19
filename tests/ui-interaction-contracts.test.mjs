import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAccountsSort, parseAccountsSort, saveAccountsSort } from '../src/components/tab-preferences.ts';
import {
  DEBT_ACCOUNT_TYPE_FILTER_OPTIONS,
  filterTransactionsByHistoryCriteria,
  sortHistoryTransactions,
} from '../src/finance/transaction-history-filter.ts';
import { makeMoney } from '../src/finance/money.ts';

const require = createRequire(import.meta.url);

test('FinancialScreen implements native horizontal paging ScrollView without JS PanResponder lag, black gap, or floating release pill', () => {
  const source = readFileSync(new URL('../src/components/FinancialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /renderSegment\?:/);
  assert.match(source, /trackTranslateX/);
  assert.match(source, /useSideBySidePager/);
  assert.match(source, /<Animated\.ScrollView\b/);
  assert.match(source, /pagingEnabled/);
  assert.match(source, /nestedScrollEnabled/);
  assert.match(source, /directionalLockEnabled/);
  assert.match(source, /Animated\.event\(/);
  assert.doesNotMatch(source, /\bPanResponder\b/);
  assert.doesNotMatch(source, /swipePreview/);
  assert.doesNotMatch(source, /Release · /);
  assert.match(source, /PullToRefreshScrollView/);
  assert.doesNotMatch(source, /RefreshControl/);

  const debt = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(debt, /<SwipeProtectedHorizontalArea\b/);
  assert.match(debt, /horizontal\s+nestedScrollEnabled/);
});

test('HomeScreen and FinancialScreen use PullToRefreshScrollView with Data updated confirmation and DFNPullDownView', () => {
  const home = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  assert.match(home, /<PullToRefreshScrollView\b/);
  assert.doesNotMatch(home, /RefreshControl/);

  const ptr = readFileSync(new URL('../src/components/PullToRefreshScrollView.tsx', import.meta.url), 'utf8');
  assert.match(ptr, /Pull down to refresh/);
  assert.match(ptr, /Release to refresh/);
  assert.match(ptr, /Refreshing data\.\.\./);
  assert.match(ptr, /Data updated/);
  assert.match(ptr, /translateY:\s*pullY/);
  assert.match(ptr, /DFNPullDownView/);

  for (const screenFile of ['../src/screens/DebtScreen.tsx', '../src/screens/TransactionsScreen.tsx', '../src/screens/ProgressScreen.tsx']) {
    const screenSource = readFileSync(new URL(screenFile, import.meta.url), 'utf8');
    assert.match(screenSource, /renderSegment=/);
  }
});

test('with-android-pull-down-view plugin generates DFNPullDownViewManager and registers DFNPullDownPackage idempotently', () => {
  const plugin = require('../plugins/with-android-pull-down-view.js');
  const sampleMainApp = `class MainApplication : Application(), ReactApplication {
  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
        }
    )
  }
}`;
  const once = plugin.ensureMainApplicationRegistration(sampleMainApp);
  assert.match(once, /add\(DFNPullDownPackage\(\)\)/);
  const twice = plugin.ensureMainApplicationRegistration(once);
  assert.equal(twice, once);

  const kotlin = plugin.buildPullDownViewManagerKotlin('com.debtfree.nativetest');
  assert.match(kotlin, /class DFNPullDownViewManager : ViewGroupManager<DFNPullDownView>\(\)/);
  assert.match(kotlin, /class DFNSwipeBlockViewManager : ViewGroupManager<DFNSwipeBlockView>\(\)/);
  assert.match(kotlin, /requestDisallowInterceptTouchEvent\(true\)/);
  assert.match(kotlin, /NativeGestureUtil\.notifyNativeGestureStarted/);
  assert.match(kotlin, /topPullMove/);
  assert.match(kotlin, /topPullRelease/);
});

test('Transactions History filters use Direction 1 All chips, active chips, and a separate four-way sort sheet', () => {
  const source = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /filterChip\('All', draftTypes\.length === 0/);
  assert.match(source, /filterChip\('All', draftAccountGroups\.length === 0 && draftAccountIds\.length === 0/);
  assert.match(source, /Choose specific accounts/);
  assert.match(source, /accessibilityLabel="Reset filters"/);
  assert.match(source, /accessibilityLabel="Apply filters"/);
  assert.match(source, /Show \$\{draftMatchCount\}/);
  assert.match(source, /Active transaction filters/);
  assert.match(source, /Clear all filters/);
  assert.match(source, /Sort by/);
  assert.match(source, /Highest amount/);
  assert.match(source, /Lowest amount/);
  assert.doesNotMatch(source, /Debit Cards/);
  assert.doesNotMatch(source, /Cancel filters/);

  for (const label of ['Payments', 'Bills', 'Purchases', 'Interest & fees', 'Refunds & adj.']) {
    assert.match(source, new RegExp(`label: '${label}'`));
  }
});

test('T-301: Sub-tabs persist across bottom-tab switches and Phase 3 clarity features are wired', () => {
  const tabCtx = readFileSync(new URL('../src/components/TabShellContext.tsx', import.meta.url), 'utf8');
  assert.match(tabCtx, /debtSection:\s*'Accounts'\s*\|\s*'Strategy'/);
  assert.match(tabCtx, /transactionsSection:\s*'History'\s*\|\s*'Upcoming'\s*\|\s*'Scheduled'/);
  assert.match(tabCtx, /progressSection:\s*'Snapshot'\s*\|\s*'Utilization'\s*\|\s*'Milestones'/);

  const shell = readFileSync(new URL('../src/FiveTabShell.tsx', import.meta.url), 'utf8');
  assert.match(shell, /uiPreferences,\s*setUiPreferences/);

  const debt = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(debt, /uiPreferences\.debtSection/);
  assert.doesNotMatch(debt, /Weighted APR:/);
  assert.ok(debt.includes('Snowball vs. Avalanche comparison') && !debt.includes('Your method'), 'Strategy shows a collapsible comparison without the method heading');
  assert.doesNotMatch(debt, /WhatIfBoostSlider/);
  assert.ok(debt.includes('Monthly extra payment amount') && debt.includes('One-time extra payment amount'), 'Strategy has distinct editable amounts');
  assert.ok(debt.includes('One-time preview date'), 'Strategy exposes the preview date');
  assert.match(debt, /Save monthly plan/);
  assert.match(debt, /Saved plan/);
  assert.match(debt, /scenarioPlanLabel/);
  assert.match(debt, /First payment/);
  assert.match(debt, /<ScenarioAllocationRow\b/);
  assert.match(debt, /accessibilityHint="Toggles payment details and schedule"/);
  assert.match(debt, />Payoff order</);
  assert.doesNotMatch(debt, /Scenario payoff order/);
  assert.match(debt, /Payoff timeline/);

  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(tx, /uiPreferences\.transactionsSection/);
  assert.match(tx, /Suggest P\/I split/);
  assert.doesNotMatch(tx, /Debit Cards/);
  assert.doesNotMatch(tx, /Debit Bill \(Checking\)/);
  assert.doesNotMatch(tx, /Debit Spending \(Checking\)/);

  const progress = readFileSync(new URL('../src/screens/ProgressScreen.tsx', import.meta.url), 'utf8');
  assert.match(progress, /uiPreferences\.progressSection/);
  assert.match(progress, /debt\.category === 'Credit card'/);
  assert.ok(progress.includes('Balance activity'), 'Overview preserves account activity');
  assert.ok(!/House & Auto|What changed|Recorded activity/.test(progress), 'Overview omits the removed recorded activity block');

  const budget = readFileSync(new URL('../src/screens/BudgetScreen.tsx', import.meta.url), 'utf8');
  assert.match(budget, /Checking \/ Debit/);
  assert.match(budget, /Annual card fee reserve/);
  assert.doesNotMatch(budget, />Debit Card</);

  const home = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(home, /Weighted APR/);

  const onboard = readFileSync(new URL('../src/OnboardingAndHome.tsx', import.meta.url), 'utf8');
  assert.match(onboard, /four short steps/);
  assert.doesNotMatch(onboard, /five short steps/);
  assert.match(onboard, /Your home/);
  assert.match(onboard, /Payoff Plan Summary/);
  assert.doesNotMatch(onboard, /Weighted APR/);
});

test('Tab switching and Transactions screen keep visited panes alive, defer secondary segments, batch History rows, and gate closed modals', () => {
  const shell = readFileSync(new URL('../src/FiveTabShell.tsx', import.meta.url), 'utf8');
  assert.match(shell, /visitedTabs/);
  assert.match(shell, /styles\.hidden/);
  assert.match(shell, /hidden:\s*\{\s*display:\s*'none'\s*\}/);

  const finScreen = readFileSync(new URL('../src/components/FinancialScreen.tsx', import.meta.url), 'utf8');
  assert.match(finScreen, /readySegments/);
  assert.match(finScreen, /requestAnimationFrame/);
  assert.match(finScreen, /ActivityIndicator/);
  assert.match(finScreen, /onSegmentScrollNearEnd\?:/);

  const home = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(home, /<TransactionsScreen[\s\S]{0,120}\bkey=/);

  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(tx, /const HISTORY_PAGE_SIZE\s*=\s*30/);
  assert.match(tx, /const ScheduledSegment\s*=\s*memo\(/);
  assert.match(tx, /const TransactionHistoryRow\s*=\s*memo\(/);
  assert.match(tx, /const groupedHistoryRows = useMemo<HistoryTransactionGroup\[\]>/);
  assert.match(tx, /Show more \(/);
  assert.match(tx, /\{showFilters \?/);
  assert.match(tx, /\{showHistoryDatePicker \?/);
  assert.match(tx, /\{canEdit && splitPlanState && splitPlanRow \?/);
  assert.match(tx, /\{editingTx !== null \?/);
  assert.match(tx, /\{confirmDelete \? <ConfirmModal/);
  assert.match(tx, /\{confirmRemoveSplitRow !== null \?/);
});

test('T-312: BudgetScreen implements swipeable Budget and Expense segments with persisted section, shared month, and drilldown', () => {
  const tabCtx = readFileSync(new URL('../src/components/TabShellContext.tsx', import.meta.url), 'utf8');
  assert.match(tabCtx, /budgetSection:\s*'Budget'\s*\|\s*'Expense'/);
  assert.match(tabCtx, /budgetSection:\s*'Budget'/);

  const budget = readFileSync(new URL('../src/screens/BudgetScreen.tsx', import.meta.url), 'utf8');
  assert.match(budget, /uiPreferences\.budgetSection/);
  assert.match(budget, /segments=\{?\['Budget',\s*'Expense',\s*'Forecast'\]\}?/);
  assert.match(budget, /renderSegment=/);
  assert.match(budget, /summarizeMonthlyExpenses/);
  assert.match(budget, /Spent so far/);
  assert.match(budget, /Debt activity[\s\S]*Payments[\s\S]*New card charges[\s\S]*Balance change/);
  assert.match(budget, /expandedExpenseCategory === 'charges'/);
  assert.match(budget, /cashBreakdown[\s\S]*categoryKey !== 'charges'/);
  assert.match(budget, /accessibilityLabel="Previous expense month"/);
  assert.match(budget, /accessibilityLabel="Next expense month"/);
  assert.doesNotMatch(budget, /Actual Cash Flow|Cash to Debt Payments|Net Balance Change/);
  assert.doesNotMatch(budget, /Recorded expenses|Preview extra payment/);
  assert.match(budget, /onOpenPurchase\?\.\(tx\)/);
  assert.match(budget, /renderTransactionDetails\?\.\(expenseTransaction, \(\) => setExpenseTransaction\(null\)\)/);
  assert.match(budget, /InspireCornerArt/);
  assert.match(budget, /hero-budget/);
  assert.match(budget, /hero-expense/);
  assert.match(budget, /cardBorder/);
  assert.match(budget, /graphOutline/);
  assert.match(budget, /posInk/);
  assert.match(budget, /neg/);
  assert.match(budget, /Checking \/ Debit/);
  assert.match(budget, /Annual card fee reserve/);
  assert.doesNotMatch(budget, />Debit Card</);
});

test('T-329B: Pull-to-refresh settles cleanly with bounded timeouts, search syncs safely, modals isolate drafts, and History memos/windowing stay stable', () => {
  const onboard = readFileSync(new URL('../src/OnboardingAndHome.tsx', import.meta.url), 'utf8');
  assert.match(onboard, /REFRESH_TIMEOUT_MS\s*=\s*15_000/);
  assert.match(onboard, /withRefreshTimeout/);
  assert.doesNotMatch(onboard, /void onRefreshHouseholdContexts\?\.\(\)/);
  assert.match(onboard, /const OnboardingDebtFormCard = memo\(/);

  const ptr = readFileSync(new URL('../src/components/PullToRefreshScrollView.tsx', import.meta.url), 'utf8');
  assert.match(ptr, /settlingSafetyTimerRef/);
  assert.match(ptr, /collapseSafetyTimerRef/);
  assert.match(ptr, /Promise\.resolve\(\)\.then\(\(\) => onRefreshRef\.current\?\.\(\)\)/);
  assert.doesNotMatch(ptr, /if \(finished && !refreshingRef\.current/);
  assert.match(ptr, /pullY\.stopAnimation\(\)/);

  const home = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  assert.match(home, /REFRESH_SAFETY_TIMEOUT_MS\s*=\s*16_000/);
  assert.match(home, /const DebtEditorModal = memo\(/);
  assert.match(home, /actionBusyRef/);

  const debt = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(debt, /export const DebtScreen = memo\(/);
  assert.doesNotMatch(debt, /AccountQuickTransactionModal|More details/);
  assert.match(debt, /renderAccountAddTransaction\?\.\(selected, closeAccountTxModal\)/);
  assert.match(debt, /section === 'Transactions' && canEdit && onAddTransaction && !showAccountTxModal[\s\S]*?<HeaderAddButton[^>]+openAccountTxModal/);
  assert.match(debt, /paddingBottom: Math\.max\(insets\.bottom, 24\) \+ 16/);
  assert.match(debt, /searchDirty/);
  assert.match(debt, /clearSearch/);

  assert.match(debt, /onSelectTransaction=\{renderTransactionDetails \? setDetailTransaction : undefined\}/);
  assert.match(debt, /renderTransactionDetails\?\.\(detailTransaction, \(\) => setDetailTransaction\(null\)\)/);

  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(tx, /export const TransactionsScreen = memo\(/);
  assert.match(tx, /const AddTransactionModal = memo\(/);
  assert.doesNotMatch(tx, /More details/);
  assert.match(tx, /useState\(initialAccountId \?\? debts\[0\]\?\.id/);
  assert.match(tx, /const EditTransactionModal = memo\(/);
  assert.match(tx, /searchDirty/);
  assert.match(tx, /clearSearch/);
  assert.match(tx, /const TYPE_FILTER_OPTIONS:/);
  assert.match(tx, /\{\s*totalPaymentsMinor,\s*totalInterestFeesMinor\s*\}\s*=\s*useMemo\(/);
  assert.match(tx, /savingTxRef/);
  assert.match(tx, /savingEditRef/);
  assert.match(tx, /deletingRef\.current/);

  const budget = readFileSync(new URL('../src/screens/BudgetScreen.tsx', import.meta.url), 'utf8');
  assert.match(budget, /export const BudgetScreen = memo\(/);

  const progress = readFileSync(new URL('../src/screens/ProgressScreen.tsx', import.meta.url), 'utf8');
  assert.match(progress, /export const ProgressScreen = memo\(/);
});

test('T-336: Transactions distinguishes Auto-Bill from Bill Payment, Scheduled opens ObligationPaySheet, and ObligationPaySheet uses busyRef', () => {
  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(tx, /const formatTransactionSourceLabel = \(source\?: string, memo\?: string \| null\): string =>/);
  assert.match(tx, /memo\?\.startsWith\('Auto-recorded recurring bill'\) \? 'Auto-Bill' : 'Bill Payment'/);
  assert.match(tx, /formatTransactionSourceLabel\(tx\.source, tx\.memo\)/);
  assert.match(tx, /findUnassignedPaymentsForObligation\(match\.obligation, transactions\)/);
  assert.match(tx, /hasMatchCandidates \? 'Match \/ Pay' : 'Pay'/);
  assert.match(tx, /onPress=\{\(\) => onOpenPaySheet\(buildPayTarget\(\)\)\}/);
  assert.match(tx, /<ObligationPaySheet[\s\S]*target=\{payTarget\}[\s\S]*onUpdateTransaction=\{onUpdateTransaction\}/);

  const paySheet = readFileSync(new URL('../src/components/ObligationPaySheet.tsx', import.meta.url), 'utf8');
  assert.match(paySheet, /const busyRef = useRef\(false\)/);
  assert.match(paySheet, /handleMatchPayment[\s\S]*busyRef\.current/);
  assert.match(paySheet, /handleRecordNewPayment[\s\S]*busyRef\.current/);
});

test('T-345: BudgetScreen and TransactionsScreen render cross-month For due-date clarity labels and PAID EARLIER card', () => {
  const budget = readFileSync(new URL('../src/screens/BudgetScreen.tsx', import.meta.url), 'utf8');
  assert.match(budget, /resolveExpenseTxDisplay/);
  assert.match(budget, /const cycleDate = getTransactionCycleDate\(tx\)/);
  assert.match(budget, /cycleDate && cycleDate\.slice\(0, 7\) !== tx\.date\.slice\(0, 7\)/);
  assert.match(budget, /· For \$\{formatShortDate\(cycleDate\)\}/);
  assert.match(budget, /expenseSummary\.paidEarlyForMonth\.length > 0/);
  assert.match(budget, /Accounts Paid Early/);
  assert.match(budget, /Ahead of schedule/);

  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(tx, /const cycleDate = getTransactionCycleDate\(tx\)/);
  assert.match(tx, /const appliesTag = cycleDate \? /);
  assert.match(tx, /isPaymentLikePayee \? accountLabel/);
  assert.match(tx, /· For \$\{formatShortMonthDay\(cycleDate\)\}/);
});

test('T-346: ObligationPaySheet, SnapshotCard, HomeScreen, TransactionsScreen, and DebtScreen wire universal Mortgage/Auto P/I/Escrow splits cleanly', () => {
  const paySheet = readFileSync(new URL('../src/components/ObligationPaySheet.tsx', import.meta.url), 'utf8');
  assert.match(paySheet, /suggestLoanPaymentSplit/);
  assert.match(paySheet, /canSuggestLoanPaymentSplit/);
  assert.match(paySheet, /projectedLoanBalanceAfterPrincipal/);
  assert.match(paySheet, /principalAmount/);
  assert.match(paySheet, /interestAmount/);
  assert.match(paySheet, /escrowAmount/);
  assert.match(paySheet, /accountId:\s*loanDebt\.id/);
  assert.match(paySheet, /\[bill:\$\{bill\.id\}\]/);

  const home = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  assert.match(home, /<ObligationPaySheet[\s\S]*debts=\{onboardingData\.debts\}[\s\S]*mortgageEscrowByDebtId=\{onboardingData\.mortgageEscrowByDebtId\}/);
  assert.match(home, /<SnapshotCard[\s\S]*mortgageEscrowByDebtId=\{onboardingData\.mortgageEscrowByDebtId\}[\s\S]*currencyCode=\{currencyCode\}/);

  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(tx, /<ObligationPaySheet[\s\S]*debts=\{debts\}[\s\S]*mortgageEscrowByDebtId=\{mortgageEscrowByDebtId\}/);
  assert.match(tx, /canSuggestLoanPaymentSplit/);

  const financial = readFileSync(new URL('../src/components/FinancialScreen.tsx', import.meta.url), 'utf8');
  assert.match(financial, /Next payment est\./);
  assert.match(financial, /canSuggestLoanPaymentSplit/);

  const debt = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(debt, /Next payment estimate/);
  assert.match(debt, /canSuggestLoanPaymentSplit/);
});

test('T-347: Auto loans use Actual/365 daily simple interest split with Daily/Monthly toggle across PaySheet, Overview, Add/Edit Tx, and Home Snapshot', () => {
  const paySheet = readFileSync(new URL('../src/components/ObligationPaySheet.tsx', import.meta.url), 'utf8');
  assert.match(paySheet, /resolveAutoLoanSplitSuggestion/);
  assert.match(paySheet, /autoMethodOverride/);
  assert.match(paySheet, /Daily \(\$\{rawDays\}d\)/);
  assert.match(paySheet, /'Monthly'/);

  const debt = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(debt, /resolveAutoLoanSplitSuggestion/);
  assert.match(debt, /dailyInterestCost/);
  assert.match(debt, /renderAccountAddTransaction\?\.\(selected, closeAccountTxModal\)/);
  const accountHome = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  assert.match(accountHome, /<AccountAddTransactionSheet[\s\S]*initialAccountId=\{account\.id\}[\s\S]*transactions=\{transactions\}/);

  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(tx, /<AddTransactionModal[\s\S]*transactions=\{transactions\}[\s\S]*loanBillPairs=\{loanBillPairs\}/);
  assert.match(tx, /<TransactionDetailsSheet[\s\S]*transactions=\{transactions\}[\s\S]*loanBillPairs=\{loanBillPairs\}/);
  assert.match(tx, /<EditTransactionModal \{\.\.\.editor\}/);
  assert.match(tx, /const AddTransactionModal = memo[\s\S]*?resolveAutoLoanSplitSuggestion[\s\S]*?Suggest P\/I split/);
  assert.match(tx, /const EditTransactionModal = memo[\s\S]*?resolveAutoLoanSplitSuggestion[\s\S]*?Suggest P\/I split/);

  const financial = readFileSync(new URL('../src/components/FinancialScreen.tsx', import.meta.url), 'utf8');
  assert.match(financial, /autoSplitTotals/);
  assert.match(financial, /Daily cost/);
  assert.match(financial, /resolveAutoLoanSplitSuggestion/);

  const home = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  assert.match(home, /<SnapshotCard[\s\S]*transactions=\{transactions\}[\s\S]*loanBillPairs=\{loanBillPairs\}[\s\S]*historicalBillIdsByDebtId=\{historicalLoanBillIds\}[\s\S]*todayDate=\{todayKey\}/);
});

test('T-406: Bottom tab navigation resets sub-pages and scroll position, persists Accounts sort, and adds filter/sort to Debt account transactions', async () => {
  // 1. Accounts sort persistence across app restarts
  const storeData = new Map();
  const mockStore = {
    getItem: async k => storeData.get(k) ?? null,
    setItem: async (k, v) => { storeData.set(k, v); },
  };
  assert.equal(await loadAccountsSort('user-1', mockStore), 0);
  await saveAccountsSort('user-1', 2, mockStore); // APR
  assert.equal(await loadAccountsSort('user-1', mockStore), 2);
  assert.equal(parseAccountsSort('99'), 0);
  assert.equal(parseAccountsSort('invalid'), 0);

  // 2. Shell & FinancialScreen contracts: reset sub-pages and scroll to top on bottom tab switches
  const shell = readFileSync(new URL('../src/FiveTabShell.tsx', import.meta.url), 'utf8');
  assert.match(shell, /loadAccountsSort/);
  assert.match(shell, /saveAccountsSort/);
  assert.match(shell, /resetTabSection\(tab\)/);
  assert.match(shell, /bumpTabScrollReset\(tab\)/);
  assert.match(shell, /TabScrollResetContext\.Provider/);

  const fin = readFileSync(new URL('../src/components/FinancialScreen.tsx', import.meta.url), 'utf8');
  assert.match(fin, /useTabScrollReset/);
  assert.match(fin, /scrollTo\(\{\s*y:\s*0,\s*animated:\s*false\s*\}\)/);

  // 3. Debt account Transactions panel filters & sorts without account selection
  const panelSrc = readFileSync(new URL('../src/components/DebtAccountTransactionsPanel.tsx', import.meta.url), 'utf8');
  assert.match(panelSrc, /DEBT_ACCOUNT_TYPE_FILTER_OPTIONS/);
  assert.match(panelSrc, /HISTORY_SORT_OPTIONS/);
  assert.match(panelSrc, /PeriodDateSheet/);
  assert.doesNotMatch(panelSrc, /Choose specific accounts/);
  assert.doesNotMatch(panelSrc, /Accounts & bills/);
  assert.equal(DEBT_ACCOUNT_TYPE_FILTER_OPTIONS.some(o => o.key === 'transfers'), false);

  const debtSrc = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(debtSrc, /<DebtAccountTransactionsPanel\b/);

  // 4. Filter & sort behavior on single account ledger
  const sampleTxs = [
    { id: 't1', accountId: 'cc-1', date: '2026-11-05', payee: 'Payment', category: 'payment', amount: makeMoney('USD', 20000), memo: '', source: 'manual', reconciled: false, createdAt: '2026-11-05T00:00:00Z', deletedAt: null },
    { id: 't2', accountId: 'cc-1', date: '2026-11-12', payee: 'Coffee Shop', category: 'purchase', amount: makeMoney('USD', 1250), memo: 'morning latte', source: 'manual', reconciled: false, createdAt: '2026-11-12T00:00:00Z', deletedAt: null },
    { id: 't3', accountId: 'cc-1', date: '2026-11-28', payee: 'Interest', category: 'interest', amount: makeMoney('USD', 4500), memo: '', source: 'manual', reconciled: false, createdAt: '2026-11-28T00:00:00Z', deletedAt: null },
    { id: 't4', accountId: 'cc-1', date: '2026-10-15', payee: 'Oct Charge', category: 'purchase', amount: makeMoney('USD', 9900), memo: '', source: 'manual', reconciled: false, createdAt: '2026-10-15T00:00:00Z', deletedAt: null },
    { id: 't5', accountId: 'cc-1', date: '2026-11-20', payee: 'Deleted Row', category: 'payment', amount: makeMoney('USD', 99900), memo: '', source: 'manual', reconciled: false, createdAt: '2026-11-20T00:00:00Z', deletedAt: '2026-11-21T00:00:00Z' },
  ];
  const novFiltered = filterTransactionsByHistoryCriteria({
    transactions: sampleTxs,
    period: { scope: 'month', value: '2026-11' },
    currentMonthStr: '2026-11',
    types: [],
  });
  assert.deepEqual(novFiltered.map(t => t.id), ['t1', 't2', 't3']);

  const purchaseSearch = filterTransactionsByHistoryCriteria({
    transactions: sampleTxs,
    period: { scope: 'lifetime', value: '' },
    currentMonthStr: '2026-11',
    types: ['purchases'],
    query: 'latte',
  });
  assert.deepEqual(purchaseSearch.map(t => t.id), ['t2']);

  assert.deepEqual(sortHistoryTransactions(novFiltered, 'highest_amount').map(t => t.id), ['t1', 't3', 't2']);
  assert.deepEqual(sortHistoryTransactions(novFiltered, 'lowest_amount').map(t => t.id), ['t2', 't3', 't1']);
  assert.deepEqual(sortHistoryTransactions(novFiltered, 'oldest').map(t => t.id), ['t1', 't2', 't3']);
  assert.deepEqual(sortHistoryTransactions(novFiltered, 'newest').map(t => t.id), ['t3', 't2', 't1']);
});

test('T-419..T-422: Home hero, Bulk add, category order, Available labels, payday UI, and debt-first Progress Overview align', () => {
  const homeSrc = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  const txSrc = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  const budgetSrc = readFileSync(new URL('../src/screens/BudgetScreen.tsx', import.meta.url), 'utf8');
  const progressSrc = readFileSync(new URL('../src/screens/ProgressScreen.tsx', import.meta.url), 'utf8');

  assert.doesNotMatch(homeSrc, /Safe Extra:/);
  assert.doesNotMatch(homeSrc, /Boost #1/);
  assert.doesNotMatch(homeSrc, /Monthly budget surplus/);
  assert.match(progressSrc, /onPress=\{\(\) => showTarget\(item\.title, item\.description\)\}/);
  assert.match(progressSrc, /Original balance[\s\S]*?formatCurrency\(debt\.originalBalance, currencySymbol\)/);
  assert.match(txSrc, /onPress=\{\(\) => onSelectDate\(nextDue\.dueDate\)\}/);
  assert.match(txSrc, /onPress=\{\(\) => onOpenSplit\(row\)\}/);

  assert.match(txSrc, /label:\s*'Bulk Add'/);
  assert.doesNotMatch(txSrc, /accessibilityLabel="Import CSV"/);
  assert.doesNotMatch(txSrc, /segments=\{\['History', 'Upcoming', 'Scheduled'\]\}/);
  assert.match(txSrc, /CalendarDatePickerModal/);
  const categoryBlock = txSrc.slice(txSrc.indexOf('const CATEGORY_CHOICES'), txSrc.indexOf('];', txSrc.indexOf('const CATEGORY_CHOICES')));
  assert.ok(categoryBlock.indexOf("label: 'Payment'") < categoryBlock.indexOf("label: 'Cash / Debit'"));
  assert.ok(categoryBlock.indexOf("label: 'Transfer'") < categoryBlock.indexOf("label: 'Cash / Debit'"));

  assert.match(budgetSrc, /calculateTotalMonthlyIncomeForMonth/);
  assert.match(budgetSrc, /getNextPaydayDate/);
  assert.match(budgetSrc, /CalendarDatePickerModal/);
  assert.match(budgetSrc, /Accounts Paid Early/);
  assert.match(budgetSrc, /'Left to allocate'/);
  assert.match(budgetSrc, /Spent so far/);
  assert.match(budgetSrc, /'Forecast'/);
  assert.doesNotMatch(budgetSrc, /'Surplus'/);

  assert.match(progressSrc, /trackingMode !== 'debt' && isZeroDebtMode/);
  assert.match(progressSrc, /'Snapshot'/);
  assert.match(progressSrc, /MonthlyRecapView/);
  assert.doesNotMatch(progressSrc, /'Surplus'/);

  const sheetSrc = readFileSync(new URL('../src/components/SheetModal.tsx', import.meta.url), 'utf8');
  const overlaySrc = readFileSync(new URL('../src/components/ModalOverlay.tsx', import.meta.url), 'utf8');
  assert.match(sheetSrc, /PanResponder/);
  assert.match(overlaySrc, /PanResponder/);

  const forecastSrc = readFileSync(new URL('../src/components/ForecastTimeline.tsx', import.meta.url), 'utf8');
  const recapSrc = readFileSync(new URL('../src/components/MonthlyRecapView.tsx', import.meta.url), 'utf8');
  const debtSrc = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(forecastSrc, /Projected in minus out/);
  assert.match(forecastSrc, /Due before next payday/);
  assert.match(forecastSrc, /canExpandSources && sourcesExpanded \? \([\s\S]*?<IncomeSources window=\{window\}/);
  assert.doesNotMatch(forecastSrc, /window\.sources\.map[^\n]*\.join\(/);
  assert.doesNotMatch(forecastSrc, /Lowest Dip|Add Checking|Tight/);
  assert.match(homeSrc, /navigate\('budget', 'Forecast'\)/);
  assert.doesNotMatch(txSrc, /segments=\{\['History', 'Scheduled', 'Forecast'\]\}/);
  assert.match(txSrc, /Payee & note \(Optional\)/);
  assert.match(recapSrc, /Extra paid/);
  assert.match(recapSrc, /Paid down/);
  assert.match(recapSrc, /\{healthStrip\.label\}/);
  assert.match(recapSrc, /goalPercent >= 100 \? \([\s\S]*?name="check"[\s\S]*?Next milestone/);
  assert.doesNotMatch(recapSrc, /Ending debt balance|\{positive\(endingDebtBalance\)\}/);
  assert.match(recapSrc, /\$\{monthShort\} Transactions[\s\S]*?accountRows\.map/);
  assert.match(recapSrc, /\{account\.paymentLabel\}/);
  assert.doesNotMatch(recapSrc, /positive\(account\.endingBalance\)/);
  assert.match(recapSrc, /<AccountMark name=\{account\.name\} category=\{account\.category\}/);
  assert.match(recapSrc, /Paid down/);
  assert.match(recapSrc, /<AppIcon name="chevronLeft"/);
  assert.match(recapSrc, /<AppIcon name="chevronRight"/);
  assert.match(recapSrc, /\$\{monthShort\} Transactions/);
  assert.match(recapSrc, /onPress=\{\(\) => handleOpenAccount\(account\.accountId\)\}/);
  assert.match(recapSrc, /account\.netReduction > 0\s*\? `(?:-|−|\\u2212)\$\{money\(account\.netReduction\)\}`\s*:\s*account\.netReduction < 0\s*\? `\+\$\{money\(account\.netReduction\)\}`[\s\S]*?\{deltaText\}/);
  assert.doesNotMatch(recapSrc, /Loan split missing|Mortgage escrow/);
  assert.doesNotMatch(debtSrc, /MonthlyRecapView/);
  assert.doesNotMatch(debtSrc, /Compare 0% transfer \/ consolidation/);
  assert.match(budgetSrc, /paidEarlyExpanded/);
});

test('visual audit fixes: Snapshot chart/summary/targets, Home Strategy contrast, rails, Edit note, and Bulk Add close', () => {
  const recapSrc = readFileSync(new URL('../src/components/MonthlyRecapView.tsx', import.meta.url), 'utf8');
  const homeSrc = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  const txSrc = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  const calSrc = readFileSync(new URL('../src/components/ObligationCalendar.tsx', import.meta.url), 'utf8');

  // 1. Six-month trend window, selected bar state, and month selection
  assert.match(recapSrc, /trend\.slice\(Math\.max\(0, endIdx - 6\), endIdx\)/);
  assert.match(
    recapSrc,
    /visibleTrend\.map\(point => \{\s*const isSelected = point\.month === month;[\s\S]*?accessibilityState=\{\{ selected: isSelected \}\}[\s\S]*?onPress=\{\(\) => setSelectedMonth\(point\.month\)\}/,
  );
  // 2. The summary fits the hero amount and labels its income source
  assert.match(recapSrc, /alignItems: 'baseline'[\s\S]*?adjustsFontSizeToFit\s+minimumFontScale=\{0\.72\}[\s\S]*?\{heroAmountParts\.number\}/);
  assert.match(recapSrc, /hasRecordedIncome \? 'Income received' : 'Planned income'/);
  // 3. Accessible month arrows have 44 dp targets and disable at month boundaries
  assert.match(recapSrc, /accessibilityLabel=\{`Previous month,[\s\S]*?disabled=\{!hasPrevMonth\}[\s\S]*?minWidth: 44, minHeight: 44[^>]*>\s*<AppIcon name="chevronLeft"/);
  assert.match(recapSrc, /accessibilityLabel=\{`Next month,[\s\S]*?disabled=\{!hasNextMonth\}[\s\S]*?minWidth: 44, minHeight: 44[^>]*>\s*<AppIcon name="chevronRight"/);
  // 4. Home Strategy link contrast backing on white-ink Fresh hero gradients
  assert.match(homeSrc, /palette\.homeInk\.toUpperCase\(\) === '#FFFFFF'/);
  assert.match(homeSrc, /rgba\(9, 13, 20, 0\.44\)/);
  // 5. Scheduled and Snapshot account content rails
  assert.match(txSrc, /justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16/);
  assert.match(calSrc, /paddingLeft: 1, marginBottom: 2/);
  assert.match(recapSrc, /<Card style=\{\{ borderRadius: 18, borderColor: palette\.cardBorder, padding: 14 \}\}>[\s\S]*?\$\{monthShort\} Transactions[\s\S]*?accountRows\.map/);
  // 6. Multiline readable Edit Transaction Note preserving editMemo
  assert.match(txSrc, /multiline\r?\n\s+textAlignVertical="top"\r?\n\s+value=\{editMemo\}/);
  // 7. Bulk Add visible accessible Close header matching sheet pattern
  assert.match(txSrc, /<SheetFormHeader title="Bulk add" centered onClose=\{closeBulkAdd\} closeLabel="Close bulk add" \/>/);
});

test('T-447: Add/Edit transaction forms keep details inline and preserve eligible stored tags', () => {
  const source = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  const addStart = source.indexOf('const AddTransactionModal =');
  const editStart = source.indexOf('const EditTransactionModal =', addStart);
  const add = source.slice(addStart, editStart);
  const edit = source.slice(editStart);

  assert.doesNotMatch(add, /More details \(Optional\)|recentPayees|Use recent purchase account|<PurchaseTagPills/);
  assert.match(add, /Transaction category \*/);
  assert.match(add, /label="Note \(Optional\)"|accessibilityLabel="Note \(Optional\)"/);
  assert.match(add, /label="Paid from cash account \(optional\)"/);
  assert.match(add, /label="Applies to payment cycle \(optional\)"/);
  assert.match(add, /const \[splitEnabled, setSplitEnabled\] = useState\(false\)/);
  assert.doesNotMatch(edit, /<PurchaseTagPills|>Source</);
  assert.match(edit, /purchaseTag: editPurchaseTagEligible && editCatOption\.purchaseTag \? editCatOption\.purchaseTag : null/);
  assert.match(edit, /\.\.\.tx,/);
  assert.match(edit, /formatHistoryDate\(editDate\)[\s\S]+Due cycle[\s\S]+formatHistoryDate\(cycleDate\)[\s\S]+Note \(Optional\)/);
  assert.match(edit, /accessibilityLabel="Transaction actions"[\s\S]*onRequestDelete\(tx\)/);
  assert.match(edit, /accessibilityLabel="Save Changes"\s+disabled=\{saveDisabled\}/);
});

test('T-448: Groceries & Shopping sit at bottom of categories and reuse Account picker in Add/Edit', () => {
  const txSrc = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  const homeSrc = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');

  const choicesStart = txSrc.indexOf('const CATEGORY_CHOICES');
  const choicesEnd = txSrc.indexOf('];', choicesStart);
  const choicesBlock = txSrc.slice(choicesStart, choicesEnd);
  const labels = Array.from(choicesBlock.matchAll(/label:\s*'([^']+)'/g), m => m[1]);
  assert.deepEqual(labels, [
    'Payment',
    'Purchase',
    'Utilities',
    'Subscription',
    'Interest',
    'Fee',
    'Refund',
    'Transfer',
    'Cash / Debit',
    'Groceries',
    'Shopping',
  ]);
  assert.match(choicesBlock, /\{\s*label:\s*'Groceries',\s*category:\s*'debit_spending',\s*isDebt:\s*false,\s*purchaseTag:\s*'groceries'\s*\}/);
  assert.match(choicesBlock, /\{\s*label:\s*'Shopping',\s*category:\s*'debit_spending',\s*isDebt:\s*false,\s*purchaseTag:\s*'shopping'\s*\}/);

  const addStart = txSrc.indexOf('const AddTransactionModal =');
  const editStart = txSrc.indexOf('const EditTransactionModal =', addStart);
  const add = txSrc.slice(addStart, editStart);
  const edit = txSrc.slice(editStart);

  // No separate "Paid with" control; both Add and Edit reuse the Account * picker row & spendAccountDropdownOptions.
  assert.doesNotMatch(txSrc, /Paid with/);
  assert.match(txSrc, /!choice\.purchaseTag/);
  assert.match(txSrc, /spendAccountDropdownOptions/);
  assert.match(txSrc, /debt\.category === 'Credit card'/);
  assert.match(txSrc, /value:\s*'cash:'/);
  assert.match(txSrc, /label:\s*'Cash \/ Debit'/);

  // Add modal Account * row, hidden cash-account dropdown on Groceries/Shopping, and split tag support.
  assert.match(add, /isPurchaseTagCategory[\s\S]*?>Account \*</);
  assert.match(add, /!isPurchaseTagCategory && \(CATEGORY_CHOICES\[newCategoryIdx\]\.category === 'debit_spending'/);
  assert.match(add, /const resolvedCategory: TransactionCategory = isPurchaseTagCategory\s*\?\s*\(resolvedSpendAccount\?\.isCreditCard \? 'purchase' : 'debit_spending'\)/);
  assert.match(add, /purchaseTag: partPurchaseTag/);

  // Edit modal initializes Groceries/Shopping + spend account, hides Source, preserves tx.source & memo, and updates category/accounts.
  assert.match(edit, /isPurchaseTag\(tx\.purchaseTag\)/);
  assert.match(edit, /tx\.accountId \? `debt:\$\{tx\.accountId\}` : tx\.cashAccountId \? `cash:\$\{tx\.cashAccountId\}` : 'cash:'/);
  assert.match(edit, /isEditPurchaseTagCategory[\s\S]*?>Account \*</);
  assert.match(edit, /No debt impact/);
  assert.match(edit, /memo: editMemo\.trim\(\) \|\| undefined/);
  assert.doesNotMatch(edit, />Source</);
  assert.match(edit, /\.\.\.tx,/);

  // Both TransactionsScreen and HomeScreen pass cashAccounts to TransactionDetailsSheet.
  assert.match(txSrc, /<TransactionDetailsSheet[\s\S]*?cashAccounts=\{cashAccounts\}/);
  assert.match(homeSrc, /<TransactionDetailsSheet[\s\S]*?cashAccounts=\{cashAccounts\}/);
});

test('T-454c / T-459b / T-465: History header menu preserves every action and lazy import guards', () => {
  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  const modal = readFileSync(new URL('../src/components/StatementCatchUpModal.tsx', import.meta.url), 'utf8');
  assert.match(tx, /const canShowTransactionActions = canEdit && tab === 'History' && !showAddForm && !showBulkAdd && !showStatementImport;/);
  const financial = readFileSync(new URL('../src/components/FinancialScreen.tsx', import.meta.url), 'utf8');
  const debt = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  const budget = readFileSync(new URL('../src/screens/BudgetScreen.tsx', import.meta.url), 'utf8');
  const header = financial.slice(financial.indexOf('[ui.header,'), financial.indexOf('{segments && segments.length > 1'));
  assert.match(header, /<HeaderAddButton label=\{addLabel\} expanded=\{menuOpen\}/);
  assert.match(header, /<HeaderAddButton label=\{addLabel\} onPress=\{onAdd\}/);
  assert.match(header, /accessibilityLabel="Open settings"/);
  assert.doesNotMatch(financial + debt + budget + tx, /FloatingAddButton|useScrollFadeOpacity/);
  assert.match(financial, /closeMenu\(\); item\.onPress\(\)/);
  assert.match(debt, /handlePressAddAccount : undefined/);
  assert.match(debt, /<HeaderAddButton label=\{.Add transaction for .*onPress=\{openAccountTxModal\}/);
  assert.match(budget, /onAdd=\{canEdit && budgetSection === 'Budget'.*setBudgetAddPage\('categories'\)/);
  assert.match(budget, /label: 'Savings Goal'.*available: Boolean\(showBudgetGoals\)/);
  assert.doesNotMatch(budget + tx, /<AppIcon name="plus"|\+ Add another item/);
  const options = tx.slice(tx.indexOf('addMenuItems={canShowTransactionActions'), tx.indexOf('addLabel="Add transaction options"'));
  assert.match(options, /label: 'Import Statement',\s*icon: 'layers',\s*onPress: \(\) => setShowStatementImport\(true\)/);
  assert.match(options, /label: 'Bulk Add',.*onPress: openBulkAdd/);
  assert.match(options, /label: 'Add Transaction',.*onPress: openAddTransaction/);
  const history = tx.slice(tx.indexOf('renderSegment={segment =>'), tx.indexOf('showAssetsHistoryTiles ? (', tx.indexOf('renderSegment={segment =>')));
  assert.doesNotMatch(history, /accessibilityLabel="Import"/);
  assert.doesNotMatch(tx, /accessibilityLabel="Import"/);
  assert.match(tx, /canEdit && showStatementImport \? <StatementCatchUpModal/);
  assert.match(tx, /payTarget \? <ObligationPaySheet/);
  assert.match(tx, /showBulkAdd && bulkDatePickerRowId !== null \? <CalendarDatePickerModal/);
  assert.match(tx, /const scheduledAllRows = useMemo\(\s*\(\) =>\s*tab === 'Scheduled'/);
  assert.match(tx, /const scheduledPlannedEvents = useMemo\(\s*\(\) =>\s*tab === 'Scheduled'/);
  assert.match(tx, /const recurringCandidates = useMemo\(\s*\(\) => \(tab === 'History'/);
  assert.match(tx, /const filtered = useMemo\(\s*\(\) => \(tab === 'History'/);
  assert.match(tx, /const sorted = useMemo\(\s*\(\) => \(tab === 'History'/);
  assert.match(modal, /useCapability\('statement_catch_up'\)/);
  assert.match(modal, /pickStatementFile\(\)/);
  assert.match(modal, /Paste CSV/);
  assert.match(modal, /planStatementImport\(combinedRows, transactions, pending, state.fitIdProofs, smartReconciliationEnabled/);
  assert.match(modal, /createEncodedSecureStoreAdapter\(\)/);
  assert.match(modal, /loadAuthoritativeTransactionsForReplay\(/);
  assert.match(modal, /readback\.authoritative === false[^]*return false;[^]*reconcileImportManifestAfterCrash/);
});

test('T-460a: NativeAppearance, SheetModal, FiveTabShell, and HistoryTransactionList keep hot paths allocation-light and isolated', () => {
  const appearance = readFileSync(new URL('../src/components/NativeAppearance.tsx', import.meta.url), 'utf8');
  const sheet = readFileSync(new URL('../src/components/SheetModal.tsx', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('../src/FiveTabShell.tsx', import.meta.url), 'utf8');
  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  const debtPanel = readFileSync(new URL('../src/components/DebtAccountTransactionsPanel.tsx', import.meta.url), 'utf8');

  // NativeAppearance zero-allocation plain-object fast-path & constant font styles
  assert.match(appearance, /const isPlainObject = typeof style === 'object' && style !== null && !Array\.isArray\(style\);/);
  assert.match(appearance, /isPlainObject \? style : StyleSheet\.flatten/);
  assert.match(appearance, /const scaledTypographyCache = new Map<string, TextStyle>\(\);/);
  assert.match(appearance, /const MONTSERRAT_REGULAR =/);
  assert.match(appearance, /const MONTSERRAT_MEDIUM =/);
  assert.match(appearance, /const MONTSERRAT_BOLD =/);
  assert.match(appearance, /scaledTypographyCache\.get\(cacheKey\)/);

  // SheetModal uses animationType="none" + 110ms native-driver GPU slide-up from 90 -> 0
  assert.match(sheet, /<AdaptiveModal[^>]*animationType="none"/);
  assert.match(sheet, /translateY\.setValue\(90\)/);
  assert.match(sheet, /duration:\s*110,\s*useNativeDriver:\s*true/);
  assert.match(sheet, /const styles = StyleSheet\.create\(/);

  // FiveTabShell avoids calling resetTabSection inside setSelectedTab updater and guards default resets
  assert.doesNotMatch(shell, /setSelectedTab\(prev =>\s*\{[^}]*resetTabSection\(prev\)/);
  assert.match(shell, /setDebtSection\(prev => \(prev === 'Cards & Loans' \? prev : 'Cards & Loans'\)\)/);
  assert.match(shell, /setTransactionSection\(prev => \(prev === 'History' \? prev : 'History'\)\)/);

  // TransactionsScreen hoists groupedHistoryRows, isolates HistoryTransactionList, and passes Maps to TransactionDetailsSheet
  assert.match(tx, /const historyListStyles = StyleSheet\.create\(/);
  assert.match(tx, /const HistoryTransactionList = memo\(function HistoryTransactionList\(/);
  assert.match(tx, /const groupedHistoryRows = useMemo<HistoryTransactionGroup\[\]>/);
  assert.match(tx, /<HistoryTransactionList\s+groupedHistoryRows=\{groupedHistoryRows\}/);
  assert.match(tx, /<TransactionDetailsSheet[\s\S]*?debtById=\{debtById\}[\s\S]*?cashAccountById=\{cashAccountById\}/);

  // DebtAccountTransactionsPanel memoizes individual rows with StyleSheet.create
  assert.match(debtPanel, /const DebtAccountTransactionRow = memo\(function DebtAccountTransactionRow\(/);
  assert.match(debtPanel, /const rowStyles = StyleSheet\.create\(/);
});

test('T-462a: root overlay host and transaction editor keep closed paths light', () => {
  const overlay = readFileSync(new URL('../src/components/ModalOverlay.tsx', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('../src/FiveTabShell.tsx', import.meta.url), 'utf8');
  const sheet = readFileSync(new URL('../src/components/SheetModal.tsx', import.meta.url), 'utf8');
  const tx = readFileSync(new URL('../src/screens/TransactionsScreen.tsx', import.meta.url), 'utf8');
  assert.match(shell, /<ModalOverlayHost>\s*<ThemedSafeArea[\s\S]*?showSettings[\s\S]*?<\/ThemedSafeArea>\s*<\/ModalOverlayHost>/);
  assert.match(overlay, /BackHandler\.addEventListener\('hardwareBackPress', \(\) => store\.handleTopClose\(\)\)/);
  assert.match(overlay, /useLayoutEffect\(\(\) => \{\s*if \(!parentStore\) return;\s*if \(visible\) \{\s*parentStore\.setOverlay/);
  assert.match(overlay, /useSyncExternalStore\(store\.subscribe, store\.getOverlays/);
  assert.match(sheet, /scrollStateRef\.current\.scrolled !== scrolled/);
  assert.match(tx, /<TransactionDetailsSheet\s+key=\{editingTx\.id\}\s+editorOptions=\{editorOptions\}/);
  assert.match(tx, /provided\?\.categoryDropdownOptions \?\?/);
  assert.match(tx, /editPicker !== null \? \(\s*<AdaptiveModal/);
  assert.match(tx, /showEditDatePicker \? <CalendarDatePickerModal/);
  assert.match(tx, /const searchIndexByTxId = useMemo/);
  assert.match(tx, /searchIndexByTxId\.get\(tx\.id\)\?\.includes\(trimmedSearch\)/);
  assert.match(tx, /const editTransactionStyles = StyleSheet\.create/);
});

test('T-461: Hidden tabs freeze when inactive, Strategy toggles paint on frame 1 with cached minimums, and notification/milestone effects ignore strategy changes', () => {
  const shell = readFileSync(new URL('../src/FiveTabShell.tsx', import.meta.url), 'utf8');
  const root = readFileSync(new URL('../src/OnboardingAndHome.tsx', import.meta.url), 'utf8');
  const debt = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');

  // FiveTabShell freezes hidden tabs via memo comparator
  assert.match(shell, /const FrozenTabPane = memo\(/);
  assert.match(shell, /\(!prev\.active && !next\.active\)/);
  assert.match(shell, /<FrozenTabPane key=\{tab\} active=\{active\} scrollResetKey=\{tabScrollResetKeys\[tab\]\}>/);

  // OnboardingAndHome notification & milestone effects depend on granular fields, not whole onboardingData
  const notifStart = root.indexOf('void syncManagedNotifications(');
  assert.ok(notifStart > 0);
  const notifTail = root.slice(notifStart, notifStart + 500);
  assert.doesNotMatch(notifTail, /\bonboardingData\b/);
  assert.match(notifTail, /\bodDebts\b/);
  assert.match(notifTail, /\bodNotifications\b/);

  const milestoneStart = root.indexOf('calculateMilestones({ debts: debtsSnapshot');
  assert.ok(milestoneStart > 0);
  const milestoneEnd = root.indexOf(']);', milestoneStart);
  assert.ok(milestoneEnd > milestoneStart);
  const milestoneTail = root.slice(milestoneStart, milestoneEnd + 3);
  assert.doesNotMatch(milestoneTail, /\bonboardingData\b/);
  assert.match(milestoneTail, /\bodMilestonesNotificationsEnabled\b/);

  // DebtScreen instant first-frame strategy toggle + per-strategy minimums cache + guarded Keyboard.dismiss
  assert.match(debt, /const \[pendingStrategy, setPendingStrategy\] = useState/);
  assert.match(debt, /const snowballMinimumsPlan = useMemo/);
  assert.match(debt, /const avalancheMinimumsPlan = useMemo/);
  assert.match(debt, /const dismissStrategyKeyboardIfFocused = useCallback/);

  // HomeScreen wraps strategy propagation in startTransition
  assert.match(home, /startTransition\(\(\) => \{\s*onUpdateOnboardingData\(optimistic\);\s*\}\)/);
});
