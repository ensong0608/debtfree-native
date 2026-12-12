import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Dimensions, PanResponder, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable, ScrollView, Text, View, useNativeAppearance } from './NativeAppearance';
import Svg, { Path } from 'react-native-svg';
import { AdaptiveModal } from './ModalOverlay';
import { bottomInsetPadding } from './bottom-inset';

/** Shared title and accessible close affordance for editable sheets and forms. */
export function SheetFormHeader({ title, subtitle, centered = false, leading, onClose, closeLabel = 'Close form' }: {
  leading?: ReactNode;
  title: string;
  subtitle?: string;
  centered?: boolean;
  onClose: () => void;
  closeLabel?: string;
}) {
  const { palette } = useNativeAppearance();
  return (
    <View style={styles.headerRow}>
      {leading ?? (centered ? <View style={styles.headerSpacer} accessible={false} /> : null)}
      <View style={centered ? styles.headerTextWrapCenter : styles.headerTextWrapLeft}>
        <Text accessibilityRole="header" style={[styles.headerTitle, centered && styles.headerTitleCentered, { color: palette.text }]}>{title}</Text>
        {subtitle ? <Text style={[styles.headerSubtitle, centered && styles.headerSubtitleCentered, { color: palette.muted }]}>{subtitle}</Text> : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} hitSlop={10} onPress={onClose}
        style={styles.closeButton}>
        <Svg width={20} height={20} viewBox="0 0 24 24" accessible={false}><Path d="m6 6 12 12M6 18 18 6" fill="none" stroke={palette.muted} strokeWidth={1.8} strokeLinecap="round" /></Svg>
      </Pressable>
    </View>
  );
}

/** Shared theme-aware bottom-sheet frame for editable finance forms. */
export function SheetModal({
  visible,
  onClose,
  children,
  footer,
  height = '92%',
  contentSized = false,
  closeLabel = 'Close form',
  contentKey,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  height?: `${number}%`;
  contentSized?: boolean;
  closeLabel?: string;
  /** Resets scroll and swipe position when replacing content in an open sheet. */
  contentKey?: string;
}) {
  const { palette } = useNativeAppearance();
  const insets = useSafeAreaInsets();
  const translateY = useMemo(() => new Animated.Value(0), []);
  const [scrolledContentKey, setScrolledContentKey] = useState<string | undefined | null>(null);
  const scrollStateRef = useRef<{ key: string | undefined; scrolled: boolean }>({ key: contentKey, scrolled: false });
  const atScrollTop = scrolledContentKey !== contentKey;
  const backdropOpacity = translateY.interpolate({
    inputRange: [0, 260],
    outputRange: [1, 0.25],
    extrapolate: 'clamp',
  });
  const closeSheet = useCallback(() => {
    setScrolledContentKey(null);
    onClose();
  }, [onClose]);
  const finishSwipe = useCallback((dy: number, vy: number) => {
    if (dy > 85 || vy > 0.55) {
      Animated.timing(translateY, {
        toValue: Math.max(480, Dimensions.get('window').height),
        duration: 180,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) closeSheet();
      });
    } else {
      Animated.spring(translateY, { toValue: 0, useNativeDriver: true, bounciness: 5 }).start();
    }
  }, [closeSheet, translateY]);
  const handlePanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, gesture) => gesture.dy > 4 && gesture.dy > Math.abs(gesture.dx),
    onPanResponderGrant: () => {
      translateY.stopAnimation();
    },
    onPanResponderMove: (_, gesture) => translateY.setValue(Math.max(0, gesture.dy)),
    onPanResponderRelease: (_, gesture) => finishSwipe(gesture.dy, gesture.vy),
    onPanResponderTerminate: () => {
      Animated.spring(translateY, { toValue: 0, useNativeDriver: true, bounciness: 5 }).start();
    },
    onPanResponderTerminationRequest: () => false,
  }), [finishSwipe, translateY]);
  const sheetPanResponder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) =>
      atScrollTop && gesture.dy > 14 && gesture.dy > Math.abs(gesture.dx) * 1.4,
    onPanResponderGrant: () => {
      translateY.stopAnimation();
    },
    onPanResponderMove: (_, gesture) => translateY.setValue(Math.max(0, gesture.dy)),
    onPanResponderRelease: (_, gesture) => finishSwipe(gesture.dy, gesture.vy),
    onPanResponderTerminate: () => {
      Animated.spring(translateY, { toValue: 0, useNativeDriver: true, bounciness: 5 }).start();
    },
    onPanResponderTerminationRequest: () => false,
  }), [atScrollTop, finishSwipe, translateY]);

  const wasVisibleRef = useRef(false);
  useEffect(() => {
    if (!visible) scrollStateRef.current = { key: contentKey, scrolled: false };
    translateY.stopAnimation();
    if (visible && !wasVisibleRef.current) {
      wasVisibleRef.current = true;
      translateY.setValue(90);
      Animated.timing(translateY, {
        toValue: 0,
        duration: 110,
        useNativeDriver: true,
      }).start();
      return;
    }
    wasVisibleRef.current = visible;
    translateY.setValue(0);
  }, [contentKey, translateY, visible]);

  return (
    <AdaptiveModal visible={visible} transparent animationType="none" presentationStyle="overFullScreen" onRequestClose={closeSheet} swipeToDismiss={false}>
      <View style={styles.overlay}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.backdrop, { opacity: backdropOpacity }]} />
        <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={closeSheet} style={styles.dismissArea} />
        <Animated.View
          {...sheetPanResponder.panHandlers}
          accessibilityViewIsModal
          style={[
            styles.sheetBase,
            contentSized ? styles.sheetContentSized : { height },
            { backgroundColor: palette.surface, transform: [{ translateY }] },
          ]}
        >
          <View {...handlePanResponder.panHandlers} accessible={false} style={styles.handleBarContainer}>
            <View style={[styles.handleBar, { backgroundColor: palette.border }]} />
          </View>
          <ScrollView
            key={contentKey}
            automaticallyAdjustKeyboardInsets
            onScroll={event => {
              const scrolled = event.nativeEvent.contentOffset.y > 2;
              if (scrollStateRef.current.key !== contentKey || scrollStateRef.current.scrolled !== scrolled) {
                scrollStateRef.current = { key: contentKey, scrolled };
                setScrolledContentKey(scrolled ? contentKey : null);
              }
            }}
            scrollEventThrottle={16}
            style={contentSized ? (footer ? styles.scrollGrowZeroShrink : styles.scrollGrowZero) : footer ? styles.scrollFlexOne : undefined}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={{ padding: 16, paddingBottom: footer ? 16 : bottomInsetPadding(insets.bottom, 24) }}
          >
            {children}
          </ScrollView>
          {footer ? <View style={{ paddingBottom: bottomInsetPadding(insets.bottom, 4) }}>{footer}</View> : null}
        </Animated.View>
      </View>
    </AdaptiveModal>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 8,
  },
  headerSpacer: {
    width: 44,
    height: 44,
  },
  headerTextWrapLeft: {
    flex: 1,
    alignItems: 'flex-start',
  },
  headerTextWrapCenter: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'left',
  },
  headerTitleCentered: {
    textAlign: 'center',
  },
  headerSubtitle: {
    fontSize: 13,
    marginTop: 2,
    textAlign: 'left',
  },
  headerSubtitleCentered: {
    textAlign: 'center',
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  dismissArea: {
    flex: 1,
  },
  sheetBase: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    overflow: 'hidden',
  },
  sheetContentSized: {
    maxHeight: '90%',
  },
  handleBarContainer: {
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleBar: {
    width: 42,
    height: 5,
    borderRadius: 3,
  },
  scrollGrowZero: {
    flexGrow: 0,
  },
  scrollGrowZeroShrink: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
  },
  scrollFlexOne: {
    flex: 1,
    minHeight: 0,
  },
});
