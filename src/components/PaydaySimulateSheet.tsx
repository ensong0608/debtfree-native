import React, { useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View, useNativeAppearance } from './NativeAppearance';
import { SheetFormHeader, SheetModal } from './SheetModal';
import { CalendarDatePickerModal, formatShortDate } from './DatePickerModal';
import { parseDateOnly } from '../finance/calendar';
import { calculateStrategyScenario, formatCurrency, formatEditableMoney, parseMoneyInput, type DebtItem, type PayoffStrategy, type PromoRateTerms } from '../onboarding-domain';

type Handoff = { monthlyExtra: number; oneTimeExtraAmount: number; oneTimeExtraDate: string };
type Props = {
  visible: boolean; onClose: () => void; debts: readonly DebtItem[]; strategy: PayoffStrategy;
  customPayoffOrder?: readonly string[]; extraMonthlyPayment: number;
  promoTermsByDebtId?: Readonly<Record<string, PromoRateTerms>>; archivedPaidOffDebtIds?: readonly string[];
  currencyCode: string; currencySymbol: string; householdTimeZone: string; todayKey: string; safeExtraAmount: number;
  nearestPaydayWindow: { dueBeforeNextPayday: number; projectedInMinusOut: number; nextPaydayDate: string } | null;
  liquidCashTotal: number | null; onOpenInStrategy: (handoff: Handoff) => void;
};

export function PaydaySimulateSheet({ visible, onClose, debts, strategy, customPayoffOrder, extraMonthlyPayment, promoTermsByDebtId, archivedPaidOffDebtIds, currencyCode, currencySymbol, householdTimeZone, todayKey, safeExtraAmount, nearestPaydayWindow, liquidCashTotal, onOpenInStrategy }: Props) {
  const { palette } = useNativeAppearance();
  const [amount, setAmount] = useState(() => formatEditableMoney(Math.max(0, safeExtraAmount), currencyCode));
  const [date, setDate] = useState(todayKey);
  const [dateOpen, setDateOpen] = useState(false);
  const parsed = parseMoneyInput(amount, currencyCode);
  const scenario = useMemo(() => parsed === null || parsed < 0 ? null : calculateStrategyScenario({
    debts, strategy, baselineExtraMonthlyPayment: extraMonthlyPayment, monthlyExtraAmount: extraMonthlyPayment,
    oneTimeExtraAmount: parsed, oneTimeDate: parseDateOnly(date), baseDate: new Date(), currencyCode,
    householdTimeZone, archivedPaidOffDebtIds, promoTermsByDebtId, customPayoffOrder,
  }), [debts, strategy, extraMonthlyPayment, parsed, date, currencyCode, householdTimeZone, archivedPaidOffDebtIds, promoTermsByDebtId, customPayoffOrder]);
  const row = (label: string, value: string) => <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}><Text>{label}</Text><Text>{value}</Text></View>;
  return <>
    <SheetModal visible={visible} onClose={onClose} contentSized>
      <SheetFormHeader title="Simulate extra" onClose={onClose} />
      <View style={{ gap: 16 }}>
        <Text>One-time extra</Text>
        <TextInput accessibilityLabel="One-time extra" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} style={{ color: palette.text, borderColor: palette.cardBorder, borderWidth: 1, borderRadius: 10, padding: 12 }} />
        <Pressable accessibilityRole="button" onPress={() => setDateOpen(true)}>{row('Preview date', formatShortDate(date))}</Pressable>
        {row('Months saved', scenario?.monthsSaved == null ? '—' : String(scenario.monthsSaved))}
        {row('Interest saved', scenario?.interestSaved == null ? '—' : formatCurrency(scenario.interestSaved, currencySymbol))}
        {nearestPaydayWindow ? <View style={{ gap: 8 }}><Text>Estimated schedule</Text>{row('Due before next payday', formatCurrency(nearestPaydayWindow.dueBeforeNextPayday, currencySymbol))}{row('Projected in minus out', formatCurrency(nearestPaydayWindow.projectedInMinusOut, currencySymbol))}</View> : null}
        {liquidCashTotal !== null ? row('Liquid cash', formatCurrency(liquidCashTotal, currencySymbol)) : null}
        <Pressable accessibilityRole="button" disabled={parsed === null || parsed < 0} onPress={() => { if (parsed === null || parsed < 0) return; onOpenInStrategy({ monthlyExtra: extraMonthlyPayment, oneTimeExtraAmount: parsed, oneTimeExtraDate: date }); onClose(); }} style={{ padding: 14, borderRadius: 10, backgroundColor: palette.brand, alignItems: 'center', opacity: parsed === null || parsed < 0 ? 0.5 : 1 }}><Text style={{ fontWeight: '700' }}>Open in Strategy</Text></Pressable>
      </View>
    </SheetModal>
    {dateOpen ? <CalendarDatePickerModal visible value={date} timeZone={householdTimeZone} title="Preview date" onSelect={value => { if (value) setDate(value); }} onClose={() => setDateOpen(false)} /> : null}
  </>;
}
