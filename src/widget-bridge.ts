type WidgetSnapshot = {
  safeToSpendText: string;
  subtitleText: string;
  statusLabel: string;
  updatedAtText: string;
};

// React Native cannot be loaded by plain Node, so resolve it only when needed.
function getBridge() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Platform, NativeModules } = require('react-native') as typeof import('react-native');
    return Platform.OS === 'android' ? NativeModules?.DFNWidgetBridge : undefined;
  } catch {
    return undefined;
  }
}

export function syncAndroidHomeWidget(snapshot: WidgetSnapshot): void {
  try {
    getBridge()?.updateWidgetSnapshot?.(
      snapshot.safeToSpendText, snapshot.subtitleText, snapshot.statusLabel, snapshot.updatedAtText,
    );
  } catch {
    // Widget updates must never interrupt the app.
  }
}

export function clearAndroidHomeWidget(): void {
  try {
    getBridge()?.clearWidgetSnapshot?.();
  } catch {
    // Widget updates must never interrupt the app.
  }
}

export function isAddExpenseDeepLink(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase() === 'add-expense' ||
      parsed.pathname.split('/').some((part) => part.toLowerCase() === 'add-expense');
  } catch {
    return false;
  }
}
