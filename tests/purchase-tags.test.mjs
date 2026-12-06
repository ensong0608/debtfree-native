import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createNativeBackup, parseNativeBackup, createRestorePlan } from '../src/finance/backup.ts';
import { getTransactionCycleDate } from '../src/finance/payment-matching.ts';
import assert from 'node:assert/strict';
import { resolveTransactionPurchaseTag } from '../src/finance/purchase-tags.ts';
import { encodeTransactionRow, decodeTransactionRow, matchesConfirmedTransactionRow } from '../src/finance/storage-domain.ts';
import { summarizeMonthlyExpenses, calculateSafeExtraVariableCapOverage, calculateSafeToSpendSummary } from '../src/finance/budget.ts';
import { calculateTransactionBalanceDelta, validateLedgerTransaction } from '../src/finance/ledger.ts';
const card = { id: 'card', category: 'Credit card', balance: 100, minimumPayment: 10, dueDay: 1 };
const debts = [card, { ...card, id: 'loan', category: 'Auto loan' }];
const byId = new Map(debts.map(x => [x.id, x]));
const tx = (id, category, accountId, amount, extra = {}) => ({ id, category, accountId, amount: {currency:'USD',minorUnits:amount}, date:'2026-12-01', payee:'Store', source:'manual', reconciled:false, createdAt:'2026-12-01T00:00:00Z', deletedAt:null, ...extra });
const summary = transactions => summarizeMonthlyExpenses({month:'2026-12',currencyCode:'USD',transactions,debts,recurringBills:[]});
test('tagged card charges, debit and payment retain cash and spending distinctions', () => {
 const s=summary([tx('a','purchase','card',7500,{purchaseTag:'groceries'}),tx('b','debit_spending',null,2500,{purchaseTag:'groceries'}),tx('c','payment','card',7500)]);
 assert.equal(s.categories.find(x=>x.categoryKey==='custom:groceries').amount,100);
 assert.equal(s.unpaidCharges,75); assert.equal(s.cashOutflow,100); assert.equal(s.netBalanceChange,0);
 assert.equal(s.categories.find(x=>x.categoryKey==='debt').amount,75);
});
test('tagged credit cap overage is not double deducted',()=>{
 const item=tx('a','purchase','card',12500,{purchaseTag:'groceries'}); const s=summary([item]);
 assert.equal(s.cashOutflow,0); assert.equal(s.categories[0].amount,125);
 const caps={'custom:groceries':100};
 const budget=calculateSafeToSpendSummary({monthlyIncome:1000,billsAndDebtCommitments:0,variableCategoryCaps:caps,actualSpendingByKey:{'custom:groceries':125},currencyCode:'USD'});
 assert.equal(budget.capOverage,25);
 assert.equal(calculateSafeExtraVariableCapOverage({categories:s.categories,variableCategoryCaps:caps,singlePurchaseTxIds:new Set(),currencyCode:'USD'}),25);
 assert.equal(calculateSafeExtraVariableCapOverage({categories:s.categories,variableCategoryCaps:caps,singlePurchaseTxIds:new Set(['a']),currencyCode:'USD'}),0);
});
test('eligibility fails closed and memo is untouched',()=>{
 const note='For 12/1 due | Payment [tag:groceries] [tag:shopping]';
 const t=tx('a','purchase','card',100,{memo:note}); assert.equal(resolveTransactionPurchaseTag(t,byId),null);
 for(const x of [tx('x','purchase','missing',100,{purchaseTag:'shopping'}),tx('x','purchase','loan',100,{purchaseTag:'shopping'}),tx('x','payment','card',100,{purchaseTag:'shopping'}),tx('x','refund','card',100,{purchaseTag:'shopping'}),tx('x','transfer',null,100,{purchaseTag:'shopping'}),tx('x','purchase','card',100,{purchaseTag:'shopping',memo:'[bill:abc]'})]) assert.equal(resolveTransactionPurchaseTag(x,byId),null);
 assert.equal(resolveTransactionPurchaseTag({...t,purchaseTag:'shopping'}),null);
 const row=encodeTransactionRow({...t,purchaseTag:'shopping'},'u'); assert.equal(row.memo,note); assert.equal(decodeTransactionRow(row,'USD').memo,note); assert.equal(decodeTransactionRow(row,'USD').purchaseTag,'shopping'); assert.ok(matchesConfirmedTransactionRow(row,{...row})); assert.ok(!matchesConfirmedTransactionRow(row,{...row,purchase_tag:null})); assert.throws(()=>validateLedgerTransaction({...t,purchaseTag:'invalid'}));
});

test('payment cycle notes and tagged charge drilldown remain intact',()=>{
 const note='For 12/1 due | Payment';
 assert.equal(getTransactionCycleDate(tx('p','payment','card',7500,{date:'2026-11-05',memo:note})), '2026-12-01');
 const source=readFileSync(new URL('../src/screens/BudgetScreen.tsx',import.meta.url),'utf8');
 assert.match(source,/category\.categoryKey === 'charges' \|\| \(resolveTransactionPurchaseTag/);
 assert.match(source,/renderExpenseTransactions\(chargeCategory, 0\)/);
});

test('backup and restore plan preserve tags and accept legacy transactions',()=>{
 const owner={userId:'u',householdId:'h'};
 const data={version:1,userId:'u',householdId:'h',countryCode:'US',currencyCode:'USD',currentStage:'home',selectedPlan:'premium',homeStatus:'Rent',vehicleStatus:'None',signupCompleted:true,onboardingCompleted:true,managesWithPartner:null,worksWithProfessional:null,consideredBeforeAi:null,goals:[],primaryIncomeAmount:0,primaryPayFrequency:'monthly',primaryMonthlyIncome:0,additionalIncomes:[],debts:[],strategy:'avalanche',extraMonthlyPayment:0,referralSource:'',notifications:{upcomingReminders:true,overdueAlerts:true,milestonesAndProgress:true,permissionRequested:false,osPermissionStatus:'undetermined'},updatedAt:'2026-12-01T00:00:00Z',completedAt:null};
 const input={userId:'u',householdId:'h',currency:'USD',exportedAt:'2026-12-01T00:00:00Z',onboardingData:data,transactions:[tx('a','debit_spending',null,100,{purchaseTag:'shopping'}),tx('b','debit_spending',null,100)],recurringBills:[],reconciliationAnchors:[]};
 const incoming=parseNativeBackup(JSON.stringify(createNativeBackup(input,owner)),owner).backup;
 const current=createNativeBackup({...input,transactions:[]},owner);
 const ops=createRestorePlan(incoming,current,owner).operations.filter(x=>x.domain==='transactions');
 assert.equal(ops.find(x=>x.id==='a').incoming.purchaseTag,'shopping');
 assert.equal(ops.find(x=>x.id==='b').incoming.purchaseTag,undefined);
});

test('T-448: Groceries/Shopping credit-card charges increase debt, debit has $0 debt impact, and card payment reduces debt', () => {
 const note = 'Weekly run';
 const ccGroceries = tx('cc1', 'purchase', 'card', 6400, { purchaseTag: 'groceries', cashAccountId: null, memo: note });
 const debitShopping = tx('db1', 'debit_spending', null, 3200, { purchaseTag: 'shopping', cashAccountId: 'chk-1', memo: note });
 const cardPayment = tx('pmt1', 'payment', 'card', 6400, { purchaseTag: null });

 assert.equal(calculateTransactionBalanceDelta(ccGroceries, 'Credit card').minorUnits, 6400);
 assert.equal(resolveTransactionPurchaseTag(ccGroceries, byId), 'groceries');
 assert.equal(ccGroceries.memo, note);

 assert.equal(debitShopping.accountId, null);
 assert.equal(debitShopping.cashAccountId, 'chk-1');
 assert.equal(resolveTransactionPurchaseTag(debitShopping, byId), 'shopping');
 assert.equal(debitShopping.memo, note);

 assert.equal(calculateTransactionBalanceDelta(cardPayment, 'Credit card').minorUnits, -6400);
 assert.equal(resolveTransactionPurchaseTag(cardPayment, byId), null);

 const s = summary([ccGroceries, debitShopping, cardPayment]);
 assert.equal(s.categories.find(x => x.categoryKey === 'custom:groceries').amount, 64);
 assert.equal(s.categories.find(x => x.categoryKey === 'custom:shopping').amount, 32);
 assert.equal(s.categories.find(x => x.categoryKey === 'debt').amount, 64);
});
