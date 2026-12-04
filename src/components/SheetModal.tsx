import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Animated, Dimensions, PanResponder, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable, ScrollView, Text, View, useNativeAppearance } from './NativeAppearance';
import Svg, { Path } from 'react-native-svg';
import { AdaptiveModal } from './ModalOverlay';
import { bottomInsetPadding } from './bottom-inset';

/** Shared title and accessible close affordance for editable sheets and forms. */
export function SheetFormHeader({ title, subtitle, centered = false, onClose, closeLabel = 'Close form' }: {
  title: string;
  subtitle?: string;
  centered?: boolean;
  onClose: () => void;
  closeLabel?: string;
}) {
  const { palette } = useNativeAppearance();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
      {centered ? <View style={{ width: 44, height: 44 }} accessible={false} /> : null}
      <View style={{ flex: 1, alignItems: centered ? 'center' : 'flex-start' }}>
        <Text accessibilityRole="header" style={{ color: palette.text, fontSize: 18, fontWeight: '700', textAlign: centered ? 'center' : 'left' }}>{title}</Text>
        {subtitle ? <Text style={{ color: palette.muted, fontSize: 13, marginTop: 2, textAlign: centered ? 'center' : 'left' }}>{subtitle}</Text> : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} hitSlop={10} onPress={onClose}
        style={{ width: 44, height: 44, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>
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

  useEffect(() => {
    translateY.stopAnimation();
    translateY.setValue(0);
  }, [contentKey, translateY, visible]);

  return (
    <AdaptiveModal visible={visible} transparent animationType="slide" presentationStyle="overFullScreen" onRequestClose={closeSheet} swipeToDismiss={false}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.62)', opacity: backdropOpacity }]} />
        <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={closeSheet} style={{ flex: 1 }} />
        <Animated.View
          {...sheetPanResponder.panHandlers}
          accessibilityViewIsModal
          style={{ ...(contentSized ? { maxHeight: '90%' as const } : { height }), backgroundColor: palette.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: 'hidden', transform: [{ translateY }] }}
        >
          <View {...handlePanResponder.panHandlers} accessible={false} style={{ height: 42, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 42, height: 5, borderRadius: 3, backgroundColor: palette.border }} />
          </View>
          <ScrollView
            key={contentKey}
            automaticallyAdjustKeyboardInsets
            onScroll={event => {
              setScrolledContentKey(event.nativeEvent.contentOffset.y <= 2 ? null : contentKey);
            }}
            scrollEventThrottle={16}
            style={contentSized ? (footer ? { flexGrow: 0, flexShrink: 1, minHeight: 0 } : { flexGrow: 0 }) : footer ? { flex: 1, minHeight: 0 } : undefined}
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
