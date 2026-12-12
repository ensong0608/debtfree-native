import { createContext, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { NativeAppearanceProvider, Pressable, Text, View, useNativeAppearance } from './components/NativeAppearance';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { NAVIGATION_TAB_ICONS, type NavigationTabIconName } from './components/AppIcon';
import { NavigationIcon } from './components/NavigationIcon';
import {
  AccountsUiContext,
  BudgetUiContext,
  DEFAULT_TAB_UI_PREFERENCES,
  ProgressUiContext,
  TabRefreshContext,
  TabScrollResetContext,
  TabShellContext,
  TabUiActionsContext,
  TransactionsUiContext,
  type AccountsUiPreferences,
  type BudgetUiPreferences,
  type ProgressUiPreferences,
  type RefreshFeedback,
  type TabUiPreferences,
  type TransactionsUiPreferences,
} from './components/TabShellContext';
import { loadAccountsSort, saveAccountsSort } from './components/tab-preferences';
import { bottomInsetPadding } from './components/bottom-inset';
import { InspireBackdrop } from './components/InspireArt';
import { ModalOverlayHost } from './components/ModalOverlay';

type Navigate = (tab: NavigationTabIconName, section?: string) => void;
export const HomePaneVisibilityContext = createContext(false);

type FiveTabShellProps = {
  home: (navigate: Navigate) => ReactNode;
  debt: ReactNode | ((selectedDebtId: string | null, clearTarget: () => void, section: string, resetKey: number, navigate: Navigate) => ReactNode);
  transactions: ReactNode | ((selectedTransactionId: string | null, clearTarget: () => void, section: string, navigate: Navigate) => ReactNode);
  budget: (navigate: Navigate) => ReactNode;
  progress: ReactNode | ((navigate: Navigate) => ReactNode);
  settings?: ReactNode | ((onClose: () => void) => ReactNode);
  settingsVisible?: boolean;
  onCloseSettings?: () => void;
  userId?: string;
  overlay?: ReactNode;
  onRefresh?: () => Promise<void>;
  refreshing?: boolean;
  refreshFeedback?: RefreshFeedback;
  settingsSaveWarning?: { checking: boolean; onCheck: () => void };
  externalNavigationRequest?: { nonce: number; tab: NavigationTabIconName; section?: string };
};

const FrozenTabPane = memo(
  function FrozenTabPane({
    active,
    scrollResetKey,
    children,
  }: {
    active: boolean;
    scrollResetKey: number;
    children: ReactNode;
  }) {
    return (
      <View
        style={[styles.tabPane, !active && styles.hidden]}
        pointerEvents={active ? 'auto' : 'none'}
        accessibilityElementsHidden={!active}
        importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      >
        <TabScrollResetContext.Provider value={scrollResetKey}>
          {children}
        </TabScrollResetContext.Provider>
      </View>
    );
  },
  (prev, next) =>
    (!prev.active && !next.active)
    || (prev.active && next.active && prev.scrollResetKey === next.scrollResetKey && prev.children === next.children),
);

export function FiveTabShell(props: FiveTabShellProps) {
  return (
    <NativeAppearanceProvider userId={props.userId}>
      <FiveTabShellContent {...props} />
    </NativeAppearanceProvider>
  );
}

function FiveTabShellContent({
  home,
  debt,
  transactions,
  budget,
  progress,
  settings,
  settingsVisible = false,
  onCloseSettings,
  userId,
  overlay,
  onRefresh, refreshing = false, refreshFeedback, settingsSaveWarning, externalNavigationRequest,
}: FiveTabShellProps) {
  const { trackingMode } = useNativeAppearance();
  const ownerKey = userId ?? 'local:default';
  const [selectedTab, setSelectedTab] = useState<NavigationTabIconName>('home');
  const [visitedTabs, setVisitedTabs] = useState<Partial<Record<NavigationTabIconName, boolean>>>({ home: true });
  const [targetTransactionId, setTargetTransactionId] = useState<string | null>(null);
  const [targetDebtId, setTargetDebtId] = useState<string | null>(null);
  const [uiPreferences, setUiPreferences] = useState<TabUiPreferences>(DEFAULT_TAB_UI_PREFERENCES);
  const [debtSection, setDebtSection] = useState('Cards & Loans');
  const [debtResetKey, setDebtResetKey] = useState(0);
  const [transactionSection, setTransactionSection] = useState('History');
  const [tabScrollResetKeys, setTabScrollResetKeys] = useState<Record<NavigationTabIconName, number>>({
    home: 0,
    debt: 0,
    transactions: 0,
    budget: 0,
    progress: 0,
  });

  const showSettings = Boolean(settingsVisible && settings);

  const accountsSortLoadedOwnerRef = useRef<string | null>(null);
  const userMutatedAccountsSortRef = useRef(false);
  const lastSavedAccountsSortRef = useRef<{ owner: string; sort: number } | null>(null);
  useEffect(() => {
    let active = true;
    userMutatedAccountsSortRef.current = false;
    void loadAccountsSort(ownerKey).then(loadedSort => {
      if (!active) return;
      accountsSortLoadedOwnerRef.current = ownerKey;
      lastSavedAccountsSortRef.current = { owner: ownerKey, sort: loadedSort };
      if (!userMutatedAccountsSortRef.current) {
        setUiPreferences(current => (current.accountsSort === loadedSort ? current : { ...current, accountsSort: loadedSort }));
      }
    });
    return () => {
      active = false;
    };
  }, [ownerKey]);

  const setUiPreferencesPersistingSort = useCallback<typeof setUiPreferences>(updater => {
    setUiPreferences(current => {
      const next = typeof updater === 'function' ? updater(current) : updater;
      if (next.accountsSort !== current.accountsSort) {
        userMutatedAccountsSortRef.current = true;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (accountsSortLoadedOwnerRef.current !== ownerKey && !userMutatedAccountsSortRef.current) return;
    if (lastSavedAccountsSortRef.current?.owner === ownerKey && lastSavedAccountsSortRef.current.sort === uiPreferences.accountsSort) {
      return;
    }
    lastSavedAccountsSortRef.current = { owner: ownerKey, sort: uiPreferences.accountsSort };
    void saveAccountsSort(ownerKey, uiPreferences.accountsSort);
  }, [ownerKey, uiPreferences.accountsSort]);

  const bumpTabScrollReset = useCallback((tab: NavigationTabIconName) => {
    setTabScrollResetKeys(current => ({ ...current, [tab]: current[tab] + 1 }));
  }, []);

  const prevSelectedTabRef = useRef<NavigationTabIconName>(selectedTab);

  const resetTabSection = useCallback((tab: NavigationTabIconName) => {
    if (tab === 'debt') {
      setDebtSection(prev => (prev === 'Cards & Loans' ? prev : 'Cards & Loans'));
      setUiPreferences(current => (current.debtSection === 'Accounts' ? current : { ...current, debtSection: 'Accounts' }));
    } else if (tab === 'transactions') {
      setTransactionSection(prev => (prev === 'History' ? prev : 'History'));
      setUiPreferences(current => (current.transactionsSection === 'History' ? current : { ...current, transactionsSection: 'History' }));
    } else if (tab === 'budget') {
      setUiPreferences(current => (current.budgetSection === 'Budget' ? current : { ...current, budgetSection: 'Budget' }));
    } else if (tab === 'progress') {
      setUiPreferences(current => (current.progressSection === 'Snapshot' ? current : { ...current, progressSection: 'Snapshot' }));
    }
  }, []);

  useEffect(() => {
    const prev = prevSelectedTabRef.current;
    if (prev !== selectedTab) {
      prevSelectedTabRef.current = selectedTab;
      resetTabSection(prev);
    }
  }, [selectedTab, resetTabSection]);

  const activateTab = useCallback((tab: NavigationTabIconName) => {
    setVisitedTabs(current => (current[tab] ? current : { ...current, [tab]: true }));
    setSelectedTab(prev => (prev === tab ? prev : tab));
  }, []);

  const navigate = useCallback<Navigate>((tab, section) => {
    if (tab === 'debt' && section === 'Scheduled') {
      setTransactionSection('Scheduled');
      setUiPreferences(current => current.transactionsSection === 'Scheduled' ? current : { ...current, transactionsSection: 'Scheduled' });
      setTargetTransactionId(null);
      bumpTabScrollReset('transactions');
      activateTab('transactions');
      return;
    }
    if (tab === 'transactions' && section === 'Forecast') {
      setUiPreferences(current => (current.budgetSection === 'Forecast' ? current : { ...current, budgetSection: 'Forecast' }));
      bumpTabScrollReset('budget');
      activateTab('budget');
      return;
    }
    if (tab === 'debt') {
      const nextDebtSection = section === 'Strategy' && trackingMode !== 'assets' ? 'Strategy' : 'Accounts';
      setDebtSection(nextDebtSection === 'Strategy' ? 'Strategy' : 'Cards & Loans');
      setUiPreferences(current => current.debtSection === nextDebtSection ? current : { ...current, debtSection: nextDebtSection });
      setTargetDebtId(section && section !== 'Strategy' && section !== 'Scheduled' && section !== 'Cards & Loans' && section !== 'Accounts' && section !== 'Recap' ? section : null);
      setDebtResetKey(value => value + 1);
    } else if (tab === 'transactions') {
      const nextTxSection = section === 'Scheduled' || section === 'Upcoming' ? 'Scheduled' : 'History';
      setTransactionSection(nextTxSection);
      setUiPreferences(current => current.transactionsSection === nextTxSection ? current : { ...current, transactionsSection: nextTxSection });
      setTargetTransactionId(section && !['History', 'Upcoming', 'Scheduled', 'Forecast'].includes(section) ? section : null);
    } else if (tab === 'budget') {
      const nextBudgetSection = section === 'Expense' ? 'Expense' : section === 'Forecast' ? 'Forecast' : 'Budget';
      setUiPreferences(current => current.budgetSection === nextBudgetSection ? current : { ...current, budgetSection: nextBudgetSection });
    } else if (tab === 'progress') {
      const nextProgressSection = section === 'Utilization' ? 'Utilization' : section === 'Milestones' ? 'Milestones' : 'Snapshot';
      setUiPreferences(current => current.progressSection === nextProgressSection ? current : { ...current, progressSection: nextProgressSection });
    }
    bumpTabScrollReset(tab);
    activateTab(tab);
  }, [activateTab, bumpTabScrollReset, trackingMode]);

  useEffect(() => {
    if (trackingMode === 'assets') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDebtSection(current => current === 'Strategy' ? 'Cards & Loans' : current);
    }
    setUiPreferences(current => {
      const debtSection = trackingMode === 'assets' && current.debtSection === 'Strategy' ? 'Accounts' : current.debtSection;
      return debtSection === current.debtSection ? current : { ...current, debtSection };
    });
  }, [trackingMode]);

  const lastExternalNavNonceRef = useRef(0);
  useEffect(() => {
    if (externalNavigationRequest && externalNavigationRequest.nonce > 0 && externalNavigationRequest.nonce > lastExternalNavNonceRef.current) {
      lastExternalNavNonceRef.current = externalNavigationRequest.nonce;
      navigate(externalNavigationRequest.tab, externalNavigationRequest.section);
    }
  }, [externalNavigationRequest, navigate]);

  const clearDebtTarget = useCallback(() => setTargetDebtId(null), []);
  const clearTransactionTarget = useCallback(() => setTargetTransactionId(null), []);
  const shell = useMemo(
    () => ({ onRefresh, refreshing, refreshFeedback, uiPreferences, setUiPreferences: setUiPreferencesPersistingSort }),
    [onRefresh, refreshing, refreshFeedback, uiPreferences, setUiPreferencesPersistingSort],
  );
  const refreshValue = useMemo(
    () => ({ onRefresh, refreshing, refreshFeedback }),
    [onRefresh, refreshing, refreshFeedback],
  );
  const accountsUi = useMemo<AccountsUiPreferences>(
    () => ({
      accountsCategory: uiPreferences.accountsCategory,
      accountsSearchQuery: uiPreferences.accountsSearchQuery,
      accountsSearchOpen: uiPreferences.accountsSearchOpen,
      accountsSort: uiPreferences.accountsSort,
      debtSection: uiPreferences.debtSection,
    }),
    [
      uiPreferences.accountsCategory,
      uiPreferences.accountsSearchQuery,
      uiPreferences.accountsSearchOpen,
      uiPreferences.accountsSort,
      uiPreferences.debtSection,
    ],
  );
  const transactionsUi = useMemo<TransactionsUiPreferences>(
    () => ({
      transactionsSection: uiPreferences.transactionsSection,
      transactionsDateFilter: uiPreferences.transactionsDateFilter,
      transactionsTypeFilters: uiPreferences.transactionsTypeFilters,
      transactionsAccountGroups: uiPreferences.transactionsAccountGroups,
      transactionsAccountIds: uiPreferences.transactionsAccountIds,
      transactionsSearchQuery: uiPreferences.transactionsSearchQuery,
      transactionsSearchOpen: uiPreferences.transactionsSearchOpen,
      transactionsSort: uiPreferences.transactionsSort,
    }),
    [
      uiPreferences.transactionsSection,
      uiPreferences.transactionsDateFilter,
      uiPreferences.transactionsTypeFilters,
      uiPreferences.transactionsAccountGroups,
      uiPreferences.transactionsAccountIds,
      uiPreferences.transactionsSearchQuery,
      uiPreferences.transactionsSearchOpen,
      uiPreferences.transactionsSort,
    ],
  );
  const budgetUi = useMemo<BudgetUiPreferences>(
    () => ({ budgetSection: uiPreferences.budgetSection }),
    [uiPreferences.budgetSection],
  );
  const progressUi = useMemo<ProgressUiPreferences>(
    () => ({ progressSection: uiPreferences.progressSection, snapshotSelectedMonth: uiPreferences.snapshotSelectedMonth }),
    [uiPreferences.progressSection, uiPreferences.snapshotSelectedMonth],
  );
  const homeVisible = selectedTab === 'home' && !showSettings;
  const homeContent = useMemo(() => home(navigate), [home, navigate]);
  // Keep mounted panes on the same React elements when only the selected tab changes.
  const debtContent = useMemo(() => visitedTabs.debt
    ? typeof debt === 'function' ? debt(targetDebtId, clearDebtTarget, debtSection, debtResetKey, navigate) : debt
    : null, [visitedTabs.debt, debt, targetDebtId, clearDebtTarget, debtSection, debtResetKey, navigate]);
  const transactionsContent = useMemo(() => visitedTabs.transactions
    ? typeof transactions === 'function' ? transactions(targetTransactionId, clearTransactionTarget, transactionSection, navigate) : transactions
    : null, [visitedTabs.transactions, transactions, targetTransactionId, clearTransactionTarget, transactionSection, navigate]);
  const budgetContent = useMemo(() => visitedTabs.budget ? budget(navigate) : null, [visitedTabs.budget, budget, navigate]);
  const progressContent = useMemo(() => visitedTabs.progress
    ? typeof progress === 'function' ? progress(navigate) : progress
    : null, [visitedTabs.progress, progress, navigate]);

  const renderTabPane = (tab: NavigationTabIconName, content: ReactNode) => {
    const active = selectedTab === tab && !showSettings;
    return (
      <FrozenTabPane key={tab} active={active} scrollResetKey={tabScrollResetKeys[tab]}>
        {content}
      </FrozenTabPane>
    );
  };

  return (
    <TabShellContext.Provider value={shell}>
    <TabRefreshContext.Provider value={refreshValue}>
    <TabUiActionsContext.Provider value={setUiPreferencesPersistingSort}>
    <AccountsUiContext.Provider value={accountsUi}>
    <TransactionsUiContext.Provider value={transactionsUi}>
    <BudgetUiContext.Provider value={budgetUi}>
    <ProgressUiContext.Provider value={progressUi}>
    <ModalOverlayHost>
    <ThemedSafeArea edges={['top', 'left', 'right']}>
      {settingsSaveWarning ? <SettingsSaveWarning checking={settingsSaveWarning.checking} onCheck={settingsSaveWarning.onCheck} /> : null}
      <View style={[styles.content, showSettings && styles.hidden]}>
        {renderTabPane('home', (
          <HomePaneVisibilityContext.Provider value={homeVisible}>
            {homeContent}
          </HomePaneVisibilityContext.Provider>
        ))}
        {visitedTabs.debt ? renderTabPane('debt', debtContent) : null}
        {visitedTabs.transactions ? renderTabPane('transactions', transactionsContent) : null}
        {visitedTabs.budget ? renderTabPane('budget', budgetContent) : null}
        {visitedTabs.progress ? renderTabPane('progress', progressContent) : null}
      </View>
      <TabBar
        selectedTab={selectedTab}
        hidden={showSettings}
        onSelect={tab => {
          resetTabSection(tab);
          if (tab === 'transactions') setTargetTransactionId(null);
          if (tab === 'debt') setTargetDebtId(null);
          bumpTabScrollReset(tab);
          activateTab(tab);
        }}
      />
      {showSettings ? (
        <View style={styles.settingsOverlay}>
          {typeof settings === 'function' ? settings(() => onCloseSettings?.()) : settings}
        </View>
      ) : null}
      {overlay}
    </ThemedSafeArea>
    </ModalOverlayHost>
    </ProgressUiContext.Provider>
    </BudgetUiContext.Provider>
    </TransactionsUiContext.Provider>
    </AccountsUiContext.Provider>
    </TabUiActionsContext.Provider>
    </TabRefreshContext.Provider>
    </TabShellContext.Provider>
  );
}

function SettingsSaveWarning({ checking, onCheck }: { checking: boolean; onCheck: () => void }) {
  const { palette } = useNativeAppearance();
  return <View style={{ paddingHorizontal: 16, paddingVertical: 8, backgroundColor: palette.surface, gap: 4 }}>
    <Text accessibilityRole="alert" style={{ color: palette.text, fontSize: 13 }}>Save not confirmed. Showing last verified settings until checked.</Text>
    <Pressable accessibilityRole="button" disabled={checking} accessibilityState={{ disabled: checking, busy: checking }} onPress={onCheck} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
      <Text style={{ color: palette.brand, fontWeight: '700' }}>{checking ? 'Checking save...' : 'Check latest settings'}</Text>
    </Pressable>
  </View>;
}

function ThemedSafeArea({ children, edges }: ComponentProps<typeof SafeAreaView>) {
  const { palette } = useNativeAppearance();
  return <SafeAreaView edges={edges} style={[styles.root, { backgroundColor: palette.canvas }]}><InspireBackdrop />{children}</SafeAreaView>;
}

function TabBar({ selectedTab, hidden, onSelect }: { selectedTab: NavigationTabIconName; hidden: boolean; onSelect: (tab: NavigationTabIconName) => void }) {
  const { palette } = useNativeAppearance();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.navArea,
        {
          backgroundColor: palette.navBg,
          borderTopColor: palette.border,
          paddingBottom: bottomInsetPadding(insets.bottom, 6),
        },
        hidden && styles.hidden,
      ]}
    >
      <View accessibilityRole="tablist" style={styles.dock}>
        {NAVIGATION_TAB_ICONS.map(tab => {
          const selected = tab.name === selectedTab;
          const color = selected ? palette.accentInk : palette.muted;
          return (
            <Pressable
              key={tab.name}
              accessibilityRole="tab"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected }}
              onPress={() => onSelect(tab.name)}
              style={styles.tab}
            >
              <View style={styles.dockIcon}>
                <NavigationIcon name={tab.name} color={selected ? palette.brand : palette.muted} />
              </View>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.72}
                maxFontSizeMultiplier={1.35}
                style={[styles.label, { color, fontWeight: selected ? '700' : '500' }]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0C0E0D' },
  navArea: {
    width: '100%',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 4,
  },
  content: { flex: 1 },
  tabPane: { flex: 1 },
  hidden: { display: 'none' },
  settingsOverlay: { flex: 1, backgroundColor: '#0C0E0D' },
  dock: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    paddingHorizontal: 4,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  dockIcon: { width: 43, height: 27, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  label: {
    fontSize: 11.5,
    textAlign: 'center',
    letterSpacing: 0.1,
  },
});



