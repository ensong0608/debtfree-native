/* eslint-disable @typescript-eslint/no-require-imports -- Native modules must remain lazy for Node consumers. */
export type AppLockConfig = {
  enabled: boolean;
  pinHash: string | null;
  pinSalt: string | null;
  biometricsEnabled?: boolean;
  updatedAt: string;
};
export type KeyValueStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};
type DigestFn = (value: string) => Promise<string>;
type BiometricAdapter = {
  hasHardwareAsync(): Promise<boolean>;
  isEnrolledAsync(): Promise<boolean>;
  supportedAuthenticationTypesAsync(): Promise<number[]>;
  authenticateAsync(options: {
    promptMessage: string;
    fallbackLabel: string;
    disableDeviceFallback: boolean;
  }): Promise<{ success: boolean; error?: string; warning?: string }>;
};

export type BiometricCapability = {
  available: boolean;
  enrolled: boolean;
  label: string;
  biometricKind: 'face' | 'fingerprint' | 'biometrics' | 'none';
};

export const appLockStorageKey = (userId: string) =>
  `app-lock.${Array.from(userId).map(c => c.codePointAt(0)!.toString(16)).join('-')}`;

export function isBiometricsEnabled(config: AppLockConfig | null | undefined): boolean {
  if (!config) return false;
  if (typeof config.biometricsEnabled === 'boolean') return config.biometricsEnabled;
  return Boolean(config.enabled && !config.pinHash);
}

export function sanitizePinInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, 6);
}

function secureStore(): KeyValueStore {
  // Literal lazy requires keep native modules out of Node-only consumers.
  const store = require('expo-secure-store') as typeof import('expo-secure-store');
  return { getItem: key => store.getItemAsync(key), setItem: (key, value) => store.setItemAsync(key, value) };
}

export async function loadAppLockConfig(userId: string, store?: KeyValueStore): Promise<AppLockConfig | null> {
  let raw: string | null;
  try {
    raw = await (store ?? secureStore()).getItem(appLockStorageKey(userId));
  } catch (error) {
    if (!store && typeof navigator === 'undefined') return null;
    throw error;
  }
  if (!raw) return null;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object') throw new Error('Invalid app lock configuration');
  const config = value as AppLockConfig;
  if (
    typeof config.enabled !== 'boolean' ||
    !(config.pinHash === null || typeof config.pinHash === 'string') ||
    !(config.pinSalt === null || typeof config.pinSalt === 'string') ||
    !(config.biometricsEnabled === undefined || typeof config.biometricsEnabled === 'boolean') ||
    typeof config.updatedAt !== 'string' ||
    Boolean(config.pinHash) !== Boolean(config.pinSalt)
  ) {
    throw new Error('Invalid app lock configuration');
  }
  return config;
}

export async function saveAppLockConfig(userId: string, config: AppLockConfig, store?: KeyValueStore): Promise<void> {
  await (store ?? secureStore()).setItem(appLockStorageKey(userId), JSON.stringify(config));
}

function encodeUtf8Bytes(value: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value);
  }
  const encoded = unescape(encodeURIComponent(value));
  const bytes = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i += 1) {
    bytes[i] = encoded.charCodeAt(i);
  }
  return bytes;
}

async function digest(value: string): Promise<string> {
  // Prefer native expo-crypto on React Native / Hermes so WebCrypto/TextEncoder polyfill quirks cannot break PIN hashing.
  if (typeof navigator !== 'undefined') {
    try {
      const crypto = require('expo-crypto') as typeof import('expo-crypto');
      if (typeof crypto.digestStringAsync === 'function') {
        return (await crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, value)).toLowerCase();
      }
    } catch {
      // Fall through to subtle.digest fallback.
    }
  }
  if (globalThis.crypto?.subtle && typeof globalThis.crypto.subtle.digest === 'function') {
    const bytes = encodeUtf8Bytes(value);
    const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  }
  const crypto = require('expo-crypto') as typeof import('expo-crypto');
  return (await crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, value)).toLowerCase();
}

export async function hashAppPin(pin: string, salt: string, digestFn: DigestFn = digest): Promise<string> {
  if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN must be 4 to 6 digits.');
  return (await digestFn(`${salt}:${pin}`)).toLowerCase();
}

export async function verifyAppPin(config: AppLockConfig, pin: string, digestFn?: DigestFn): Promise<boolean> {
  if (!config.pinHash || !config.pinSalt || !/^\d{4,6}$/.test(pin)) return false;
  return (await hashAppPin(pin, config.pinSalt, digestFn)) === config.pinHash.toLowerCase();
}

function localAuthentication(): BiometricAdapter {
  return require('expo-local-authentication') as BiometricAdapter;
}

export async function getBiometricCapability(adapter?: BiometricAdapter): Promise<BiometricCapability> {
  try {
    const auth = adapter ?? localAuthentication();
    const [available, enrolled, types] = await Promise.all([
      auth.hasHardwareAsync(),
      auth.isEnrolledAsync(),
      auth.supportedAuthenticationTypesAsync(),
    ]);
    const hasFace = types.includes(2);
    const hasFingerprint = types.includes(1);
    const biometricKind: BiometricCapability['biometricKind'] = !available
      ? 'none'
      : hasFace
        ? 'face'
        : hasFingerprint
          ? 'fingerprint'
          : 'biometrics';
    const label = !available
      ? 'Unavailable on this device'
      : !enrolled
        ? 'Not enrolled in device settings'
        : hasFace
          ? 'Face recognition ready'
          : hasFingerprint
            ? 'Fingerprint ready'
            : 'Biometrics ready';
    return { available, enrolled: available && enrolled, label, biometricKind };
  } catch {
    return { available: false, enrolled: false, label: 'Unavailable on this device', biometricKind: 'none' };
  }
}

export function formatBiometricError(error?: string): string {
  switch (error) {
    case 'user_cancel':
    case 'system_cancel':
    case 'app_cancel':
      return 'Authentication was cancelled.';
    case 'not_enrolled':
      return 'Enroll fingerprint or face unlock in your device Settings first.';
    case 'no_hardware':
    case 'not_available':
      return 'Device biometrics are unavailable.';
    case 'lockout':
    case 'lockout_permanent':
      return 'Too many biometric attempts. Unlock with your PIN or device passcode.';
    default:
      return 'Biometric authentication did not succeed. Try again.';
  }
}

export async function authenticateAppLock({
  promptMessage,
  fallbackLabel,
  disableDeviceFallback = false,
  adapter,
}: {
  promptMessage: string;
  fallbackLabel: string;
  disableDeviceFallback?: boolean;
  adapter?: BiometricAdapter;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const result = await (adapter ?? localAuthentication()).authenticateAsync({
      promptMessage,
      fallbackLabel,
      disableDeviceFallback,
    });
    return result.success ? { success: true } : { success: false, error: result.error ?? 'unknown' };
  } catch {
    return { success: false, error: 'not_available' };
  }
}

export function shouldLockOnForeground(backgroundedAtMs: number | null, nowMs: number, graceMs = 3000): boolean {
  return backgroundedAtMs !== null && nowMs - backgroundedAtMs >= graceMs;
}
