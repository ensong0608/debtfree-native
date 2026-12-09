import React, { useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View, useNativeAppearance } from './NativeAppearance';
import { SheetFormHeader, SheetModal } from './SheetModal';
import { CalendarDatePickerModal, formatShortDate } from './DatePickerModal';
import { parseDateOnly } from '../finance/calendar';
import { DEFAULT_STRATEGY_SCOPE, STRATEGY_SCOPES, STRATEGY_SCOPE_LABELS, filterCustomPayoffOrderForScope, prepareDebtsForScopedStrategyEngine, type StrategyDraftHandoff, type StrategyScope } from '../finance/strategy-scope';
import { calculateStrategyScenario, formatCurrency, formatEditableMoney, homeDebtFreeEstimateDate, parseMoneyInput, type DebtItem, type PayoffStrategy, type PromoRateTerms } from '../onboarding-domain';

type Props = {
  visible: boolean; onClose: () => void; debts: readonly DebtItem[]; strategy: PayoffStrategy;
  customPayoffOrder?: readonly string[]; extraMonthlyPayment: number;
  promoTermsByDebtId?: Readonly<Record<string, PromoRateTerms>>; archivedPaidOffDebtIds?: readonly string[];
  mortgageEscrowByDebtId?: Readonly<Record<string, number>>;
  currencyCode: string; currencySymbol: string; householdTimeZone: string; todayKey: string; safeExtraAmount: number;
  remainingMonthlyCashflow: number; unsettled14dObligations: number; variableCapOverage: number; goalContributions: number;
  upcoming14dItems: readonly { id: string; title: string; dueDate: string; amount: number }[];
  liquidCashTotal: number | null; onOpenInStrategy: (handoff: Omit<StrategyDraftHandoff, 'nonce'>) => void;
};

export function PaydaySimulateSheet({ visible, onClose, debts, strategy, customPayoffOrder, extraMonthlyPayment, promoTermsByDebtId, archivedPaidOffDebtIds, mortgageEscrowByDebtId, currencyCode, currencySymbol, householdTimeZone, todayKey, safeExtraAmount, remainingMonthlyCashflow, unsettled14dObligations, variableCapOverage, goalContributions, upcoming14dItems, liquidCashTotal, onOpenInStrategy }: Props) {
  const { palette, isLight } = useNativeAppearance();
  const [amount, setAmount] = useState(() => formatEditableMoney(Math.max(0, safeExtraAmount), currencyCode));
  const [date, setDate] = useState(todayKey);
  const [dateOpen, setDateOpen] = useState(false);
  const [showBills, setShowBills] = useState(false);
  const [scope, setScope] = useState<StrategyScope>(DEFAULT_STRATEGY_SCOPE);
  const parsed = parseMoneyInput(amount, currencyCode);
  const scopedDebts = useMemo(() => prepareDebtsForScopedStrategyEngine(debts, scope, archivedPaidOffDebtIds, mortgageEscrowByDebtId).debts, [debts, scope, archivedPaidOffDebtIds, mortgageEscrowByDebtId]);
  const scenario = useMemo(() => parsed === null || parsed < 0 || !scopedDebts.some(debt => debt.balance > 0) ? null : calculateStrategyScenario({
    debts: scopedDebts, strategy, baselineExtraMonthlyPayment: extraMonthlyPayment, monthlyExtraAmount: extraMonthlyPayment,
    oneTimeExtraAmount: parsed, oneTimeDate: parseDateOnly(date), baseDate: new Date(), currencyCode,
    householdTimeZone, archivedPaidOffDebtIds, promoTermsByDebtId, customPayoffOrder: filterCustomPayoffOrderForScope(customPayoffOrder, scopedDebts),
  }), [scopedDebts, strategy, extraMonthlyPayment, parsed, date, currencyCode, householdTimeZone, archivedPaidOffDebtIds, promoTermsByDebtId, customPayoffOrder]);
  const card = { borderWidth: 1, borderColor: palette.border, borderRadius: 16, padding: 14, gap: 10 } as const;
  const neg = isLight ? '#B91C1C' : '#FCA5A5';
  const row = (label: string, value: string, color: string, bold = false) => <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}><Text style={{ color: palette.text, flex: 1, fontSize: 13, fontWeight: bold ? '700' : '400' }}>{label}</Text><Text style={{ color, fontSize: 13, fontWeight: '700' }}>{value}</Text></View>;
  const formatChipAmount = (value: number) => formatCurrency(value, currencySymbol).replace(/\.00$/, '');
  const choices = [{ label: formatChipAmount(100), value: 100 }, { label: `Safe · ${formatCurrency(safeExtraAmount, currencySymbol)}`, value: safeExtraAmount }, { label: formatChipAmount(500), value: 500 }, { label: formatChipAmount(1000), value: 1000 }];
  const nextTargetName = scenario?.projected.firstTarget?.name;
  return <>
    <SheetModal visible={visible} onClose={onClose} contentSized>
      <SheetFormHeader title="Simulate Extra Payment" onClose={onClose} />
      <View style={{ gap: 12 }}>
        <View style={card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}><Text style={{ color: palette.muted, fontWeight: '800', fontSize: 10, flex: 1 }}>HOW {formatCurrency(safeExtraAmount, currencySymbol)} IS CALCULATED</Text>{upcoming14dItems.length > 0 ? <Pressable accessibilityRole="button" onPress={() => setShowBills(!showBills)}><Text style={{ color: palette.brand, fontSize: 11, fontWeight: '700' }}>{showBills ? 'Hide 14d bills ▴' : 'Show 14d bills ▾'}</Text></Pressable> : null}</View>
          {row('Left to allocate (monthly)', `${remainingMonthlyCashflow < 0 ? '-' : '+'}${formatCurrency(Math.abs(remainingMonthlyCashflow), currencySymbol)}`, remainingMonthlyCashflow < 0 ? neg : palette.posInk)}
          {row('Unpaid due (next 14 days)', `-${formatCurrency(unsettled14dObligations, currencySymbol)}`, neg)}
          {showBills ? <View style={{ paddingLeft: 10, gap: 6 }}>{upcoming14dItems.map(item => <View key={item.id}>{row(`${item.title} · ${formatShortDate(item.dueDate)}`, formatCurrency(item.amount, currencySymbol), palette.muted)}</View>)}</View> : null}
          {variableCapOverage > 0 ? row('Budget overages', `-${formatCurrency(variableCapOverage, currencySymbol)}`, neg) : null}
          {goalContributions > 0 ? row('Savings goal targets', `-${formatCurrency(goalContributions, currencySymbol)}`, neg) : null}
          <View style={{ height: 1, backgroundColor: palette.border }} />
          {row('Est. safe extra today', formatCurrency(safeExtraAmount, currencySymbol), palette.posInk, true)}
          {liquidCashTotal !== null ? row('Liquid cash on hand (reference)', formatCurrency(liquidCashTotal, currencySymbol), palette.muted) : null}
        </View>
        <View style={card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={{ color: palette.muted, fontSize: 10, fontWeight: '800' }}>ONE-TIME EXTRA TO TEST</Text><Pressable accessibilityRole="button" onPress={() => setDateOpen(true)}><Text style={{ color: palette.brand, fontWeight: '700' }}>{formatShortDate(date)} ▾</Text></Pressable></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: palette.border, borderRadius: 10, paddingHorizontal: 12 }}><Text style={{ color: palette.text, fontSize: 20 }}>{currencySymbol}</Text><TextInput accessibilityLabel="One-time extra" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} style={{ color: palette.text, flex: 1, fontSize: 20, padding: 10 }} /><Text style={{ color: palette.muted, fontSize: 12 }}>One-time</Text></View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{choices.map(chip => <Pressable key={chip.label} accessibilityRole="button" accessibilityState={{ selected: parsed === chip.value }} onPress={() => setAmount(formatEditableMoney(chip.value, currencyCode))} style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: parsed === chip.value ? palette.selection : palette.surface, borderWidth: 1, borderColor: parsed === chip.value ? palette.brand : palette.border }}><Text style={{ color: palette.text, fontSize: 11, fontWeight: '700' }}>{chip.label}</Text></Pressable>)}</View>
          {parsed !== null && parsed > safeExtraAmount ? <Text style={{ color: isLight ? '#8A5800' : '#F5C563', backgroundColor: isLight ? '#FFF3D4' : '#49391A', borderRadius: 10, padding: 10, fontSize: 12 }}>Exceeds est. safe extra by {formatCurrency(parsed - safeExtraAmount, currencySymbol)}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 4 }}>{STRATEGY_SCOPES.map(item => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: scope === item }} onPress={() => setScope(item)} style={{ flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 9, backgroundColor: scope === item ? palette.selection : palette.surface }}><Text style={{ color: palette.text, fontSize: 11, fontWeight: '700', textAlign: 'center' }}>{STRATEGY_SCOPE_LABELS[item]}</Text></Pressable>)}</View>
          {!scopedDebts.some(debt => debt.balance > 0) ? <Text style={{ color: palette.muted, fontSize: 12 }}>No active accounts</Text> : null}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1, backgroundColor: '#182A29', borderRadius: 14, padding: 14, gap: 5 }}><Text style={{ color: '#B5C5C1', fontSize: 10, fontWeight: '800' }}>PAYOFF DATE</Text><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 18 }}>{scenario?.projected.debtFreeDateLabel ? homeDebtFreeEstimateDate(scenario.projected.debtFreeDateLabel) : '—'}</Text><Text style={{ color: '#B5C5C1', fontSize: 11 }}>{scenario?.monthsSaved ?? 0} mo faster</Text></View>
          <View style={{ flex: 1, backgroundColor: '#182A29', borderRadius: 14, padding: 14, gap: 5 }}><Text style={{ color: '#B5C5C1', fontSize: 10, fontWeight: '800' }}>INTEREST SAVED</Text><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={{ color: '#83D5A9', fontWeight: '800', fontSize: 18 }}>{scenario?.interestSaved != null ? formatCurrency(scenario.interestSaved, currencySymbol) : '—'}</Text>{nextTargetName ? <Text numberOfLines={1} style={{ color: '#B5C5C1', fontSize: 11 }}>Applied to {nextTargetName}</Text> : null}</View>
        </View>
        <Pressable accessibilityRole="button" disabled={parsed === null || parsed < 0} onPress={() => { if (parsed === null || parsed < 0) return; onOpenInStrategy({ monthlyExtra: extraMonthlyPayment, oneTimeExtraAmount: parsed, oneTimeExtraDate: date, strategyScope: scope }); onClose(); }} style={{ padding: 14, borderRadius: 10, backgroundColor: palette.brand, alignItems: 'center', opacity: parsed === null || parsed < 0 ? 0.5 : 1 }}><Text style={{ color: palette.onBrand, fontWeight: '700' }}>Preview in Strategy →</Text></Pressable>
      </View>
    </SheetModal>
    {dateOpen ? <CalendarDatePickerModal visible value={date} timeZone={householdTimeZone} title="Preview date" onSelect={value => { if (value) setDate(value); }} onClose={() => setDateOpen(false)} /> : null}
  </>;
}
