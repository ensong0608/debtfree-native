import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { AppIcon } from './AppIcon';
import { Pressable, Text, TextInput, View, appearanceColor, useNativeAppearance } from './NativeAppearance';
import {
  authenticateAppLock,
  formatBiometricError,
  getBiometricCapability,
  isBiometricsEnabled,
  sanitizePinInput,
  verifyAppPin,
  type AppLockConfig,
} from '../app-lock';

type Props = {
  userId: string;
  userEmail?: string;
  config: AppLockConfig;
  onUnlocked: () => void;
  onSignOut?: () => void;
};

export function AppLockGate({ userEmail, config, onUnlocked, onSignOut }: Props) {
  const { palette, isLight, isInspire, accentColor, ctaBg, ctaFg } = useNativeAppearance();
  const dangerColor = appearanceColor('#F08B78', isLight, accentColor, isInspire);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [biometricReady, setBiometricReady] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState('Unlock with Biometrics');
  const [deviceFallbackOnly, setDeviceFallbackOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);

  const biometricsAllowed = isBiometricsEnabled(config);
  const hasPin = Boolean(config.pinHash && config.pinSalt);

  useEffect(() => {
    mountedRef.current = true;
    void (async () => {
      const capability = await getBiometricCapability();
      if (!mountedRef.current) return;
      const canUseBiometrics = biometricsAllowed && capability.enrolled;
      setBiometricReady(canUseBiometrics);
      setDeviceFallbackOnly(!hasPin && !canUseBiometrics);
      setBiometricLabel(
        capability.biometricKind === 'face'
          ? 'Unlock with Face ID'
          : capability.biometricKind === 'fingerprint'
            ? 'Unlock with Fingerprint'
            : 'Unlock with Biometrics',
      );
      if (canUseBiometrics) {
        setBusy(true);
        const result = await authenticateAppLock({
          promptMessage: 'Unlock BitLess',
          fallbackLabel: hasPin ? 'Use App PIN' : 'Use device passcode',
          disableDeviceFallback: hasPin,
        });
        if (!mountedRef.current) return;
        setBusy(false);
        if (result.success) {
          onUnlocked();
        } else if (result.error !== 'user_cancel' && result.error !== 'system_cancel' && result.error !== 'app_cancel') {
          setError(formatBiometricError(result.error));
        }
      }
    })();
    return () => {
      mountedRef.current = false;
    };
    // Prompt once for this mounted lock screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unlockBiometric = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const result = await authenticateAppLock({
      promptMessage: 'Unlock BitLess',
      fallbackLabel: hasPin ? 'Use App PIN' : 'Use device passcode',
      disableDeviceFallback: hasPin && biometricReady,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    if (result.success) {
      onUnlocked();
    } else {
      setError(formatBiometricError(result.error));
    }
  };

  const unlockPin = async () => {
    if (busy) return;
    const cleaned = sanitizePinInput(pin);
    if (cleaned.length < 4) {
      setError('Enter your 4-6 digit PIN.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (await verifyAppPin(config, cleaned)) {
        onUnlocked();
      } else {
        setError('Incorrect PIN. Try again.');
      }
    } catch {
      setError('PIN verification failed. Try again.');
    } finally {
      if (mountedRef.current) {
        setBusy(false);
        setPin('');
      }
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.flex, { backgroundColor: palette.canvas }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={[styles.root, { backgroundColor: palette.canvas }]}
        keyboardShouldPersistTaps="handled"
        accessibilityViewIsModal
      >
        <AppIcon name="shield" size={42} color={palette.brand} />
        <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
          BitLess is locked
        </Text>
        {userEmail ? <Text style={{ color: palette.muted }}>{userEmail}</Text> : null}

        {biometricReady || deviceFallbackOnly ? (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void unlockBiometric()}
            style={[styles.button, { backgroundColor: ctaBg, opacity: busy ? 0.6 : 1 }]}
          >
            <Text style={[styles.buttonText, { color: ctaFg }]}>
              {biometricReady ? biometricLabel : 'Unlock with Device Passcode'}
            </Text>
          </Pressable>
        ) : null}

        {hasPin ? (
          <View style={styles.pinBlock}>
            <TextInput
              accessibilityLabel="App PIN"
              value={pin}
              onChangeText={value => {
                setPin(sanitizePinInput(value));
                if (error) setError('');
              }}
              keyboardType="number-pad"
              returnKeyType="done"
              onSubmitEditing={() => void unlockPin()}
              secureTextEntry
              maxLength={6}
              autoFocus={!biometricReady}
              placeholder="4-6 digit PIN"
              placeholderTextColor={palette.muted}
              style={[
                styles.input,
                {
                  color: palette.text,
                  borderColor: palette.border,
                  backgroundColor: isLight ? palette.raised : 'transparent',
                },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void unlockPin()}
              style={[styles.button, { backgroundColor: ctaBg, opacity: busy ? 0.6 : 1 }]}
            >
              <Text style={[styles.buttonText, { color: ctaFg }]}>Unlock with PIN</Text>
            </Pressable>
          </View>
        ) : null}

        {error ? (
          <Text accessibilityRole="alert" style={[styles.errorText, { color: dangerColor }]}>
            {error}
          </Text>
        ) : null}

        {onSignOut ? (
          <Pressable accessibilityRole="button" onPress={onSignOut} style={styles.signOutButton}>
            <Text style={{ color: palette.brand, fontWeight: '600' }}>Sign out</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 16 },
  title: { fontSize: 22, fontWeight: '700' },
  pinBlock: { width: '100%', maxWidth: 260, alignItems: 'center', gap: 12 },
  button: {
    minHeight: 48,
    width: '100%',
    maxWidth: 260,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
  input: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    textAlign: 'center',
    fontSize: 18,
    letterSpacing: 4,
  },
  errorText: { textAlign: 'center', maxWidth: 280 },
  signOutButton: { minHeight: 44, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
});
