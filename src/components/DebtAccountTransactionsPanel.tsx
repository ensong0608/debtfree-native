import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { AppIcon } from './AppIcon';
import { AmountText } from './AmountText';
import { Card, ui } from './FinancialScreen';
import { formatShortDate } from './DatePickerModal';
import { Pressable, Text, TextInput, View, appearanceColor, useNativeAppearance } from './NativeAppearance';
import { PeriodDateSheet } from './PeriodDateSheet';
import { SheetModal } from './SheetModal';
import { type HistorySortOption, type HistoryTransactionTypeFilter, type TransactionsDateFilter } from './TabShellContext';
import { currentHouseholdMonth } from '../finance/calendar';
import { classifyCategoryDirection, type LedgerTransaction } from '../finance/ledger';
import { moneyToMajor } from '../finance/money';
import { getTransactionCycleDate } from '../finance/payment-matching';
import { formatPurchaseTagLabel, isPurchaseTag, transactionHasAnyBillMarker } from '../finance/purchase-tags';
import {
  DEBT_ACCOUNT_TYPE_FILTER_OPTIONS,
  HISTORY_SORT_OPTIONS,
  earliestTransactionYear,
  filterTransactionsByHistoryCriteria,
  formatHistoryPeriodLabel,
  formatTransactionCategoryLabel,
  sortHistoryTransactions,
} from '../finance/transaction-history-filter';
import { formatCurrency } from '../onboarding-domain';

const rowStyles = StyleSheet.create({
  rowLeft: { flex: 1 },
  titleRow: { gap: 6, alignItems: 'center' },
  titleText: { fontSize: 16 },
  badge: { paddingVertical: 2, paddingHorizontal: 8 },
  badgeText: { fontSize: 12 },
  pendingBadge: { backgroundColor: '#38321E', borderColor: '#F2C94C', borderWidth: 1, paddingVertical: 2, paddingHorizontal: 8 },
  pendingBadgeText: { color: '#F2C94C', fontSize: 12 },
  amountRow: { gap: 6, alignItems: 'center' },
  pressableRow: { justifyContent: 'space-between', minHeight: 44 },
  staticRow: { justifyContent: 'space-between' },
  decreaseAmount: { color: '#86E3B8' },
  increaseAmount: { color: '#F08B78' },
});

const DebtAccountTransactionRow = memo(function DebtAccountTransactionRow({
  tx,
  accountCategory,
  currencySymbol,
  brandColor,
  mutedColor,
  tintColor,
  onSelectTransaction,
}: {
  tx: LedgerTransaction;
  accountCategory?: string;
  currencySymbol: string;
  brandColor: string;
  mutedColor: string;
  tintColor: string;
  onSelectTransaction?: (tx: LedgerTransaction) => void;
}) {
  const direction = classifyCategoryDirection(tx.category);
  const amount = moneyToMajor(tx.amount);
  const signed = direction === 'decrease_debt' ? `\u2212${formatCurrency(amount, currencySymbol)}` : `+${formatCurrency(amount, currencySymbol)}`;
  const displayDate = formatShortDate(tx.date);
  const isPaymentLike = direction === 'decrease_debt' && (!tx.payee || /^Payment\b/i.test(tx.payee) || tx.category === 'payment');
  const isBalanceAdj = tx.category === 'credit_adjustment' || tx.category === 'balance_adjustment' || /^Reconciliation credit adjustment$/i.test(tx.payee || '');
  const displayPayee = isPaymentLike ? 'Payment' : isBalanceAdj ? 'Balance Adjustment' : tx.payee;
  const displayCategory = formatTransactionCategoryLabel(tx.category);
  const purchaseTag = accountCategory === 'Credit card' && tx.category === 'purchase' && isPurchaseTag(tx.purchaseTag) && !transactionHasAnyBillMarker(tx) ? tx.purchaseTag : null;
  const cycleDate = getTransactionCycleDate(tx);
  const appliesTag = cycleDate && cycleDate.slice(0, 7) !== tx.date.slice(0, 7)
    ? ` \u00b7 For ${formatShortDate(cycleDate)}`
    : '';
  const rowContent = (
    <>
      <View style={rowStyles.rowLeft}>
        <View style={[ui.row, rowStyles.titleRow]}>
          <Text style={[ui.heading, rowStyles.titleText]}>{displayPayee}</Text>
          {purchaseTag ? (
            <View style={[ui.badge, rowStyles.badge, { backgroundColor: tintColor }]}>
              <Text style={[ui.badgeText, rowStyles.badgeText, { color: brandColor }]}>{formatPurchaseTagLabel(purchaseTag)}</Text>
            </View>
          ) : null}
          {tx.isPending ? (
            <View style={[ui.badge, rowStyles.pendingBadge]}>
              <Text style={[ui.badgeText, rowStyles.pendingBadgeText]}>Pending</Text>
            </View>
          ) : null}
        </View>
        <Text style={ui.small}>{`${displayDate}${appliesTag} \u00b7 ${displayCategory}`}</Text>
      </View>
      <View style={[ui.row, rowStyles.amountRow]}>
        <AmountText style={[ui.value, direction === 'decrease_debt' ? rowStyles.decreaseAmount : rowStyles.increaseAmount]} value={signed} />
        {onSelectTransaction ? <AppIcon name="chevronRight" size={16} color={mutedColor} /> : null}
      </View>
    </>
  );
  if (onSelectTransaction) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${displayPayee}, ${displayDate}, ${signed}`}
        onPress={() => onSelectTransaction(tx)}
        style={[ui.divider, ui.row, rowStyles.pressableRow]}
      >
        {rowContent}
      </Pressable>
    );
  }
  return (
    <View style={[ui.divider, ui.row, rowStyles.staticRow]}>
      {rowContent}
    </View>
  );
});

/** Account-scoped Transactions panel matching History controls (date range, search, type filter, 4-way sort) without account selection. */
export const DebtAccountTransactionsPanel = memo(function DebtAccountTransactionsPanel({
  accountCategory,
  accountTransactions,
  currencySymbol,
  householdTimeZone,
  canEdit,
  hasAddTransaction,
  onSelectTransaction,
}: {
  accountCategory?: string;
  accountTransactions: readonly LedgerTransaction[];
  currencySymbol: string;
  householdTimeZone?: string;
  canEdit: boolean;
  hasAddTransaction: boolean;
  onSelectTransaction?: (tx: LedgerTransaction) => void;
}) {
  const { isLight, isInspire, palette, ctaBg, ctaFg } = useNativeAppearance();

  const currentMonthStr = currentHouseholdMonth(householdTimeZone);
  const currentYear = currentMonthStr.slice(0, 4);

  const [dateFilter, setDateFilter] = useState<TransactionsDateFilter>({ scope: 'month', value: '' });
  const [typeFilters, setTypeFilters] = useState<HistoryTransactionTypeFilter[]>([]);
  const [draftTypes, setDraftTypes] = useState<HistoryTransactionTypeFilter[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [committedSearch, setCommittedSearch] = useState('');
  const search = useDeferredValue(searchInput || committedSearch);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sort, setSort] = useState<HistorySortOption>('newest');
  const [showFilters, setShowFilters] = useState(false);
  const [showSortSheet, setShowSortSheet] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);

  const flushSearch = useCallback((value: string) => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    setCommittedSearch(value);
  }, []);

  useEffect(() => () => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  }, []);

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    if (value === '') {
      flushSearch('');
      return;
    }
    searchTimerRef.current = setTimeout(() => flushSearch(value), 180);
  };

  const clearSearch = () => {
    setSearchInput('');
    flushSearch('');
  };

  const dateFilterLabel = useMemo(
    () => formatHistoryPeriodLabel(dateFilter, currentMonthStr),
    [dateFilter, currentMonthStr],
  );

  const filtered = useMemo(
    () => filterTransactionsByHistoryCriteria({
      transactions: accountTransactions,
      period: dateFilter,
      currentMonthStr,
      types: typeFilters,
      query: search,
    }),
    [accountTransactions, dateFilter, currentMonthStr, typeFilters, search],
  );

  const sortedTransactions = useMemo(
    () => sortHistoryTransactions(filtered, sort),
    [filtered, sort],
  );

  const draftMatchCount = useMemo(
    () => (
      showFilters
        ? filterTransactionsByHistoryCriteria({
            transactions: accountTransactions,
            period: dateFilter,
            currentMonthStr,
            types: draftTypes,
            query: search,
          }).length
        : filtered.length
    ),
    [showFilters, accountTransactions, dateFilter, currentMonthStr, draftTypes, search, filtered.length],
  );

  const { pPayments, pInterestFees, pAdjustments, pNetChange } = useMemo(() => {
    let payments = 0;
    let interestFees = 0;
    let adjustments = 0;
    let netChange = 0;
    for (const tx of filtered) {
      const dir = classifyCategoryDirection(tx.category);
      const amt = moneyToMajor(tx.amount);
      if (tx.category === 'payment') {
        payments += amt;
      }
      if (tx.category === 'interest' || tx.category === 'fee' || tx.category === 'annual_fee') {
        interestFees += amt;
      }
      if (tx.category === 'interest_adjustment' || tx.category === 'balance_adjustment' || tx.category === 'credit_adjustment') {
        adjustments += amt;
      }
      if (dir === 'increase_debt') {
        netChange += amt;
      } else if (dir === 'decrease_debt') {
        netChange -= amt;
      }
    }
    return { pPayments: payments, pInterestFees: interestFees, pAdjustments: adjustments, pNetChange: netChange };
  }, [filtered]);

  const activeFilterCount = typeFilters.length > 0 ? 1 : 0;
  const openFilters = () => {
    setDraftTypes(typeFilters);
    setShowFilters(true);
  };
  const clearFilters = () => setTypeFilters([]);

  const filterChip = (label: string, selected: boolean, onPress: () => void, key: string) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        minHeight: 36,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: selected ? palette.brand : palette.cardBorder,
        backgroundColor: selected ? palette.tint : palette.surface,
        justifyContent: 'center',
      }}
    >
      <Text style={[ui.small, { color: selected ? palette.brand : palette.text, fontWeight: selected ? '700' : '500' }]}>{label}</Text>
    </Pressable>
  );

  const earliestYear = useMemo(
    () => earliestTransactionYear(accountTransactions, currentYear),
    [accountTransactions, currentYear],
  );
  const currentYearNum = Number(currentYear) || new Date().getFullYear();

  return (
    <>
      <View style={[ui.row, { gap: 6, marginVertical: 2 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Select account transaction date range, ${dateFilterLabel}`}
          onPress={() => setShowDatePicker(true)}
          style={[
            ui.button,
            {
              flex: 1,
              minWidth: 0,
              minHeight: 42,
              borderRadius: 999,
              paddingHorizontal: 11,
              backgroundColor: palette.surface,
              borderWidth: isInspire ? 1.5 : 1,
              borderColor: palette.cardBorder,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            },
          ]}
        >
          <View style={[ui.row, { gap: 8, flex: 1, minWidth: 0 }]}>
            <AppIcon name="calendar" size={17} color={palette.accentInk} />
            <Text numberOfLines={1} style={[ui.buttonText, { color: palette.text, flex: 1, textAlign: 'left', fontWeight: '700' }]}>{dateFilterLabel}</Text>
          </View>
          <AppIcon name="chevronDown" size={16} color={palette.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Search account transactions"
          accessibilityState={{ expanded: searchOpen }}
          onPress={() => { if (searchOpen) { setSearchOpen(false); clearSearch(); } else setSearchOpen(true); }}
          style={[
            ui.button,
            {
              width: 42,
              height: 42,
              minHeight: 42,
              borderRadius: 21,
              backgroundColor: searchOpen ? palette.tint : palette.surface,
              borderWidth: isInspire ? 1.5 : 1,
              borderColor: searchOpen ? palette.brand : palette.cardBorder,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 0,
            },
          ]}
        >
          <AppIcon name="search" size={18} color={searchOpen ? palette.brand : palette.accentInk} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filter account transactions"
          accessibilityState={{ expanded: showFilters }}
          onPress={openFilters}
          style={[
            ui.button,
            {
              width: 42,
              height: 42,
              minHeight: 42,
              borderRadius: 21,
              backgroundColor: activeFilterCount > 0 ? palette.tint : palette.surface,
              borderWidth: isInspire ? 1.5 : 1,
              borderColor: activeFilterCount > 0 ? palette.brand : palette.cardBorder,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 0,
            },
          ]}
        >
          <AppIcon name="filter" size={18} color={activeFilterCount > 0 ? palette.brand : palette.accentInk} />
          {activeFilterCount > 0 ? (
            <View style={{ position: 'absolute', top: -4, right: -4, minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, backgroundColor: ctaBg, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: ctaFg, fontSize: 10, lineHeight: 13, fontWeight: '700' }}>{typeFilters.length}</Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sort account transactions"
          accessibilityState={{ expanded: showSortSheet, selected: sort !== 'newest' }}
          onPress={() => setShowSortSheet(true)}
          style={[
            ui.button,
            {
              width: 42,
              height: 42,
              minHeight: 42,
              borderRadius: 21,
              backgroundColor: sort !== 'newest' ? palette.tint : palette.surface,
              borderWidth: isInspire ? 1.5 : 1,
              borderColor: sort !== 'newest' ? palette.brand : palette.cardBorder,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 0,
            },
          ]}
        >
          <AppIcon name="sort" size={18} color={sort !== 'newest' ? palette.brand : palette.accentInk} />
        </Pressable>
      </View>

      {searchOpen ? (
        <View style={[ui.inputWrap, { marginVertical: 2, paddingHorizontal: 12 }]}>
          <AppIcon name="search" size={16} color={palette.muted} />
          <TextInput
            accessibilityLabel="Search account transactions"
            placeholder="Search transactions"
            placeholderTextColor={palette.muted}
            value={searchInput}
            onChangeText={handleSearchChange}
            onBlur={() => flushSearch(searchInput)}
            onSubmitEditing={() => flushSearch(searchInput)}
            autoFocus
            style={[ui.input, { borderWidth: 0, paddingHorizontal: 0, paddingVertical: 8, flex: 1, fontSize: 15 }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close account transaction search"
            hitSlop={8}
            onPress={() => { setSearchOpen(false); clearSearch(); }}
            style={{ width: 32, height: 40, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name="close" size={16} color={palette.muted} />
          </Pressable>
        </View>
      ) : null}

      {typeFilters.length > 0 ? (
        <View accessibilityLabel="Active account transaction filters" style={[ui.row, { flexWrap: 'wrap', gap: 7, marginTop: 2, marginBottom: 4 }]}>
          {typeFilters.map(type => {
            const option = DEBT_ACCOUNT_TYPE_FILTER_OPTIONS.find(item => item.key === type);
            if (!option) return null;
            return (
              <Pressable
                key={type}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${option.label} filter`}
                onPress={() => setTypeFilters(current => current.filter(item => item !== type))}
                style={{ minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, borderRadius: 15, borderWidth: 1, borderColor: palette.cardBorder, backgroundColor: palette.tint }}
              >
                <Text style={[ui.small, { color: palette.brand, fontWeight: '600' }]}>{option.label} ×</Text>
              </Pressable>
            );
          })}
          <Pressable accessibilityRole="button" accessibilityLabel="Clear account transaction filters" onPress={clearFilters} style={{ minHeight: 30, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={[ui.small, { color: palette.muted, fontWeight: '600' }]}>Clear all</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={[ui.row, { gap: 8, marginVertical: 4 }]}>
        <View style={[ui.card, { flex: 1, padding: 12, backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border, borderRadius: 12 }]}>
          <View style={[ui.row, { gap: 5 }]}>
            <AppIcon name="trendDown" size={14} color={appearanceColor('#76DCB9', isLight)} />
            <Text numberOfLines={1} style={ui.small}>Payments</Text>
          </View>
          <Text style={[ui.heading, { fontSize: 16, color: palette.text }]}>{formatCurrency(pPayments, currencySymbol)}</Text>
        </View>
        <View style={[ui.card, { flex: 1, padding: 12, backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border, borderRadius: 12 }]}>
          <View style={[ui.row, { gap: 5 }]}>
            <AppIcon name="brandRise" size={14} color={appearanceColor('#F08B78', isLight)} />
            <Text numberOfLines={1} style={ui.small}>Interest & Fees</Text>
          </View>
          <Text style={[ui.heading, { fontSize: 16, color: palette.text }]}>{formatCurrency(pInterestFees, currencySymbol)}</Text>
        </View>
      </View>

      <View style={[ui.row, { gap: 8, marginBottom: 8 }]}>
        <View style={[ui.card, { flex: 1, padding: 12, backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border, borderRadius: 12 }]}>
          <View style={[ui.row, { gap: 5 }]}>
            <AppIcon name="sort" size={14} color={palette.muted} />
            <Text numberOfLines={1} style={ui.small}>Adjustments</Text>
          </View>
          <Text style={[ui.heading, { fontSize: 16, color: palette.text }]}>{formatCurrency(pAdjustments, currencySymbol)}</Text>
        </View>
        <View style={[ui.card, { flex: 1, padding: 12, backgroundColor: palette.raised, borderWidth: 1, borderColor: palette.border, borderRadius: 12 }]}>
          <View style={[ui.row, { gap: 5 }]}>
            <AppIcon name="trendDown" size={14} color={pNetChange < 0 ? appearanceColor('#76DCB9', isLight) : pNetChange > 0 ? appearanceColor('#F08B78', isLight) : palette.muted} />
            <Text numberOfLines={1} style={ui.small}>Net balance</Text>
          </View>
          <Text style={[ui.heading, { fontSize: 16, color: pNetChange < 0 ? appearanceColor('#76DCB9', isLight) : pNetChange > 0 ? appearanceColor('#F08B78', isLight) : palette.text }]}>
            {pNetChange < 0 ? `-${formatCurrency(Math.abs(pNetChange), currencySymbol)}` : pNetChange > 0 ? `+${formatCurrency(pNetChange, currencySymbol)}` : formatCurrency(0, currencySymbol)}
          </Text>
        </View>
      </View>

      <Card style={sortedTransactions.length > 0 ? { paddingBottom: 104 } : undefined}>
        <Text style={ui.heading}>{`Account activity (${sortedTransactions.length})`}</Text>
        {sortedTransactions.length === 0 ? (
          <View style={{ gap: 8, paddingVertical: 4 }}>
            <Text style={ui.text}>
              {typeFilters.length > 0 || search.trim()
                ? 'No matching transactions in this period.'
                : canEdit && hasAddTransaction
                  ? 'No transactions for this account in the selected period. Tap + to add one.'
                  : 'No transactions for this account in the selected period.'}
            </Text>
            {(typeFilters.length > 0 || search.trim()) ? (
              <Pressable accessibilityRole="button" onPress={() => { clearFilters(); clearSearch(); setSearchOpen(false); }} style={{ alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center' }}>
                <Text style={[ui.small, { color: palette.brand, fontWeight: '700' }]}>Reset filters</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          sortedTransactions.map(tx => (
            <DebtAccountTransactionRow
              key={tx.id}
              tx={tx}
              accountCategory={accountCategory}
              currencySymbol={currencySymbol}
              brandColor={palette.brand}
              mutedColor={palette.muted}
              tintColor={palette.tint}
              onSelectTransaction={onSelectTransaction}
            />
          ))
        )}
      </Card>

      {showFilters ? (
        <SheetModal
          visible
          onClose={() => setShowFilters(false)}
          contentSized
          closeLabel="Close filters"
          footer={(
            <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Apply account transaction filters"
                onPress={() => { setTypeFilters(draftTypes); setShowFilters(false); }}
                style={[ui.button, { minHeight: 46, backgroundColor: ctaBg, borderColor: ctaBg, justifyContent: 'center', alignItems: 'center' }]}
              >
                <Text style={[ui.buttonText, { color: ctaFg, fontWeight: '700' }]}>{`Show ${draftMatchCount} ${draftMatchCount === 1 ? 'transaction' : 'transactions'}`}</Text>
              </Pressable>
            </View>
          )}
        >
          <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }]}>
            <Text accessibilityRole="header" style={ui.title}>Filters</Text>
            <View style={[ui.row, { gap: 6 }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reset account transaction filters"
                accessibilityState={{ disabled: draftTypes.length === 0 }}
                disabled={draftTypes.length === 0}
                onPress={() => setDraftTypes([])}
                style={{ minHeight: 42, paddingHorizontal: 8, justifyContent: 'center', opacity: draftTypes.length === 0 ? 0.45 : 1 }}
              >
                <Text style={[ui.small, { color: draftTypes.length === 0 ? palette.muted : palette.brand, fontWeight: '700' }]}>Reset</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Close filters" onPress={() => setShowFilters(false)} style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }}>
                <AppIcon name="close" size={20} color={palette.muted} />
              </Pressable>
            </View>
          </View>
          <Text accessibilityRole="header" style={[ui.heading, { marginTop: 4 }]}>Transaction type</Text>
          <View style={[ui.row, { flexWrap: 'wrap', gap: 8, marginTop: 8 }]}>
            {filterChip('All', draftTypes.length === 0, () => setDraftTypes([]), 'type:all')}
            {DEBT_ACCOUNT_TYPE_FILTER_OPTIONS.map(option =>
              filterChip(
                option.label,
                draftTypes.includes(option.key),
                () => setDraftTypes(types => types.includes(option.key) ? types.filter(type => type !== option.key) : [...types, option.key]),
                `type:${option.key}`,
              ),
            )}
          </View>
        </SheetModal>
      ) : null}

      {showSortSheet ? (
        <SheetModal visible onClose={() => setShowSortSheet(false)} contentSized closeLabel="Close sort options">
          <View style={[ui.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }]}>
            <Text accessibilityRole="header" style={ui.title}>Sort by</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close sort options" onPress={() => setShowSortSheet(false)} style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="close" size={20} color={palette.muted} />
            </Pressable>
          </View>
          {HISTORY_SORT_OPTIONS.map(([value, label]) => {
            const selected = sort === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
                onPress={() => { setSort(value); setShowSortSheet(false); }}
                style={[ui.row, { minHeight: 48, paddingHorizontal: 10, borderRadius: 10, backgroundColor: selected ? palette.tint : 'transparent', justifyContent: 'space-between' }]}
              >
                <Text style={[ui.text, { color: selected ? palette.brand : palette.text, fontWeight: selected ? '700' : '500' }]}>{label}</Text>
                {selected ? <AppIcon name="check" size={18} color={palette.brand} /> : null}
              </Pressable>
            );
          })}
        </SheetModal>
      ) : null}

      {showDatePicker ? (
        <PeriodDateSheet
          value={dateFilter.scope === 'lifetime' ? 'lifetime' : dateFilter.value || currentMonthStr}
          currentYear={currentYearNum}
          earliestYear={earliestYear}
          onSelect={value => setDateFilter(value === 'lifetime' ? { scope: 'lifetime', value: '' } : { scope: value.length === 4 ? 'year' : 'month', value })}
          onClose={() => setShowDatePicker(false)}
        />
      ) : null}
    </>
  );
});
