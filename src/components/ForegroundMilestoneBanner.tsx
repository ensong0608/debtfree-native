import { StyleSheet } from 'react-native';
import { Pressable, Text, View, useNativeAppearance } from './NativeAppearance';
import type { ForegroundMilestone } from '../notifications';

export function ForegroundMilestoneBanner({ milestone, onDismiss }: { milestone: ForegroundMilestone; onDismiss: () => void }) {
  const { palette } = useNativeAppearance();
  return (
    <View accessibilityLiveRegion="polite" style={[styles.banner, { backgroundColor: palette.raised, borderColor: palette.border }]}>
      <View style={styles.content}>
        <Text style={[styles.title, { color: palette.text }]}>{milestone.title}</Text>
        <Text style={{ color: palette.muted }}>{milestone.body}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onDismiss} style={styles.button}>
        <Text style={{ color: palette.brand }}>Dismiss</Text>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  banner: { position: 'absolute', top: 56, left: 16, right: 16, borderWidth: 1, borderRadius: 16, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  content: { flex: 1, gap: 4 },
  title: { fontWeight: '700' },
  button: { padding: 8 },
});
