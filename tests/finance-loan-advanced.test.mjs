import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateLoanPaymentBreakdownDraft } from '../src/onboarding-domain.ts';
import { prepareUnifiedLoanSettings } from '../src/finance/unified-loan.ts';
import { validateStoredAmounts } from '../src/debt-storage-domain.ts';

test('validateLoanPaymentBreakdownDraft validates auto loan principal + interest totals', () => {
  const ok = validateLoanPaymentBreakdownDraft({
    category: 'Auto loan',
    minimumPayment: 500,
    principalInput: '410.25',
    interestInput: '89.75',
    currencyCode: 'USD',
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.breakdown, { principal: 410.25, interest: 89.75 });

  const mismatch = validateLoanPaymentBreakdownDraft({
    category: 'Auto loan',
    minimumPayment: 500,
    principalInput: '400',
    interestInput: '80',
    currencyCode: 'USD',
  });
  assert.equal(mismatch.valid, false);
  assert.match(mismatch.error, /Principal \+ interest must equal/);

  const cleared = validateLoanPaymentBreakdownDraft({
    category: 'Auto loan',
    minimumPayment: 500,
    principalInput: '',
    interestInput: '',
    currencyCode: 'USD',
  });
  assert.equal(cleared.valid, true);
  assert.equal(cleared.breakdown, null);
});

test('validateLoanPaymentBreakdownDraft validates mortgage principal + interest + escrow totals', () => {
  const ok = validateLoanPaymentBreakdownDraft({
    category: 'Mortgage',
    minimumPayment: 1800,
    principalInput: '600',
    interestInput: '900',
    escrowInput: '300',
    currencyCode: 'USD',
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.breakdown, { principal: 600, interest: 900, escrow: 300 });
  assert.equal(ok.escrow, 300);

  const mismatch = validateLoanPaymentBreakdownDraft({
    category: 'Mortgage',
    minimumPayment: 1800,
    principalInput: '600',
    interestInput: '900',
    escrowInput: '200',
    currencyCode: 'USD',
  });
  assert.equal(mismatch.valid, false);
  assert.match(mismatch.error, /Principal \+ interest \+ escrow must equal/);
});

test('prepareUnifiedLoanSettings persists and clears loanPaymentBreakdownByDebtId without rewriting balances', () => {
  const base = {
    userId: 'user-1',
    currentStage: 'home',
    signupCompleted: true,
    onboardingCompleted: true,
    goals: [],
    referralSource: '',
    consideredBeforeAi: null,
    countryCode: 'US',
    currencyCode: 'USD',
    managesWithPartner: null,
    worksWithProfessional: null,
    primaryIncomeAmount: 5000,
    primaryPayFrequency: 'monthly',
    primaryMonthlyIncome: 5000,
    additionalIncomes: [],
    selectedPlan: 'free',
    homeStatus: 'own',
    vehicleStatus: 'finance',
    debts: [],
    strategy: 'avalanche',
    extraMonthlyPayment: 0,
    notifications: { dailyReminder: false, billReminders: true, weeklyCheckIn: false },
    completedAt: null,
    updatedAt: '2026-12-03T00:00:00Z',
  };
  const mortgage = {
    id: 'mort-1',
    name: 'Home Mortgage',
    category: 'Mortgage',
    balance: 240000,
    originalBalance: 250000,
    apr: 6.25,
    minimumPayment: 1800,
    dueDay: 1,
    creditLimit: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
  const current = { ...base, debts: [mortgage] };
  const settings = prepareUnifiedLoanSettings({
    current,
    debt: mortgage,
    bills: [],
    today: '2026-12-03',
    currency: 'USD',
    escrow: 300,
    paymentBreakdown: { principal: 600, interest: 900, escrow: 300 },
  });

  assert.deepEqual(settings.loanPaymentBreakdownByDebtId['mort-1'], {
    principal: 600,
    interest: 900,
    escrow: 300,
  });
  assert.equal(settings.mortgageEscrowByDebtId['mort-1'], 300);

  const stored = { ...current, ...settings };
  assert.doesNotThrow(() => validateStoredAmounts(stored));

  const cleared = prepareUnifiedLoanSettings({
    current: stored,
    debt: mortgage,
    bills: [],
    today: '2026-12-03',
    currency: 'USD',
    escrow: 300,
    paymentBreakdown: null,
  });
  assert.equal(cleared.loanPaymentBreakdownByDebtId['mort-1'], undefined);
  assert.equal(mortgage.balance, 240000);
});

test('DebtScreen Advanced and UnifiedAccountEditorModal expose Principal, Interest, and Mortgage Escrow controls', () => {
  const debtSrc = fs.readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(debtSrc, /accessibilityLabel="Default principal"/);
  assert.match(debtSrc, /accessibilityLabel="Default interest"/);
  assert.match(debtSrc, /accessibilityLabel="Monthly escrow"/);
  assert.match(debtSrc, /Future defaults only/);

  const modalSrc = fs.readFileSync(new URL('../src/components/UnifiedAccountEditorModal.tsx', import.meta.url), 'utf8');
  assert.match(modalSrc, /Advanced · Payment breakdown \(Optional\)/);
  assert.match(modalSrc, /accessibilityLabel="Default principal"/);
  assert.match(modalSrc, /accessibilityLabel="Default interest"/);
});
