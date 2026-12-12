import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Animated, BackHandler, Dimensions, KeyboardAvoidingView, Modal, PanResponder, Platform, StyleSheet, type ModalProps } from 'react-native';
import { View } from './NativeAppearance';

type OverlayEntry = {
  id: string;
  node: ReactNode;
  onRequestClose?: () => void;
};

type OverlayStore = {
  setOverlay: (id: string, node: ReactNode | null, onRequestClose?: () => void) => void;
  getOverlays: () => readonly OverlayEntry[];
  subscribe: (listener: () => void) => () => void;
  handleTopClose: () => boolean;
};

function createOverlayStore(): OverlayStore {
  let entries: OverlayEntry[] = [];
  const listeners = new Set<() => void>();
  const notify = () => {
    listeners.forEach(listener => listener());
  };
  return {
    setOverlay(id, node, onRequestClose) {
      const idx = entries.findIndex(entry => entry.id === id);
      if (node === null) {
        if (idx === -1) return;
        entries = entries.filter(entry => entry.id !== id);
        notify();
        return;
      }
      if (idx >= 0) {
        entries = entries.map((entry, i) => (i === idx ? { id, node, onRequestClose } : entry));
      } else {
        entries = [...entries, { id, node, onRequestClose }];
      }
      notify();
    },
    getOverlays() {
      return entries;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    handleTopClose() {
      const top = entries[entries.length - 1];
      if (!top) return false;
      top.onRequestClose?.();
      return true;
    },
  };
}

const ModalOverlayContext = createContext<OverlayStore | null>(null);

export function ModalOverlayHost({ children }: { children: ReactNode }) {
  const [store] = useState(createOverlayStore);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => store.handleTopClose());
    return () => subscription.remove();
  }, [store]);
  return (
    <ModalOverlayContext.Provider value={store}>
      <View style={{ flex: 1 }}>
        {children}
        <RootOverlayOutlet store={store} />
      </View>
    </ModalOverlayContext.Provider>
  );
}

function RootOverlayOutlet({ store }: { store: OverlayStore }) {
  const overlays = useSyncExternalStore(store.subscribe, store.getOverlays, store.getOverlays);
  if (overlays.length === 0) return null;
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={[StyleSheet.absoluteFill, { zIndex: 9999 }]} pointerEvents="box-none">
      {overlays.map((entry, index) => (
        <View key={entry.id} accessibilityViewIsModal style={[StyleSheet.absoluteFill, { zIndex: 100 + index }]} pointerEvents="box-none">
          {entry.node}
        </View>
      ))}
    </KeyboardAvoidingView>
  );
}

function OverlayOutlet({ store }: { store: OverlayStore }) {
  const [, setVersion] = useState(0);
  useEffect(() => store.subscribe(() => setVersion(v => v + 1)), [store]);
  const overlays = store.getOverlays();
  if (overlays.length === 0) return null;
  return (
    <>
      {overlays.map(entry => (
        <View
          key={entry.id}
          accessibilityViewIsModal
          style={[StyleSheet.absoluteFill, { zIndex: 100 }]}
          pointerEvents="box-none"
        >
          {entry.node}
        </View>
      ))}
    </>
  );
}

/**
 * Renders a native `<Modal>` at the top level and portals any nested `AdaptiveModal`
 * children into an in-modal overlay layer so two RN `<Modal>`s never stack simultaneously.
 */
export function AdaptiveModal({
  visible,
  transparent = true,
  animationType = 'fade',
  presentationStyle,
  onRequestClose,
  swipeToDismiss,
  children,
}: {
  visible: boolean;
  transparent?: boolean;
  animationType?: ModalProps['animationType'];
  presentationStyle?: ModalProps['presentationStyle'];
  onRequestClose?: () => void;
  swipeToDismiss?: boolean;
  children: ReactNode;
}) {
  const parentStore = useContext(ModalOverlayContext);
  const overlayId = useId();
  const [localStore] = useState<OverlayStore | null>(() => (parentStore ? null : createOverlayStore()));
  const shouldSwipeToDismiss = swipeToDismiss ?? Boolean(onRequestClose);
  const translateY = useMemo(() => new Animated.Value(0), []);
  const swipeOpacity = translateY.interpolate({
    inputRange: [0, 260],
    outputRange: [1, 0.55],
    extrapolate: 'clamp',
  });

  const stableClose = useCallback(() => {
    onRequestClose?.();
  }, [onRequestClose]);

  const dismissFromSwipe = useCallback(() => {
    if (parentStore) {
      stableClose();
      return;
    }
    if (!localStore?.handleTopClose()) onRequestClose?.();
  }, [localStore, onRequestClose, parentStore, stableClose]);

  const panResponder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => {
      if (!shouldSwipeToDismiss || gesture.dy <= 14 || gesture.dy <= Math.abs(gesture.dx) * 1.5) return false;
      if (parentStore) {
        const overlays = parentStore.getOverlays();
        return overlays[overlays.length - 1]?.id === overlayId;
      }
      return localStore?.getOverlays().length === 0;
    },
    onPanResponderGrant: () => {
      translateY.stopAnimation();
      translateY.setValue(0);
    },
    onPanResponderMove: (_, gesture) => translateY.setValue(Math.max(0, gesture.dy)),
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dy < 95 && gesture.vy < 0.7) {
        Animated.spring(translateY, { toValue: 0, useNativeDriver: true, bounciness: 5 }).start();
        return;
      }
      Animated.timing(translateY, {
        toValue: Math.max(480, Dimensions.get('window').height),
        duration: 180,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) dismissFromSwipe();
      });
    },
    onPanResponderTerminate: () => {
      Animated.spring(translateY, { toValue: 0, useNativeDriver: true, bounciness: 5 }).start();
    },
    onPanResponderTerminationRequest: () => false,
  }), [dismissFromSwipe, localStore, overlayId, parentStore, shouldSwipeToDismiss, translateY]);

  useEffect(() => {
    translateY.stopAnimation();
    translateY.setValue(0);
  }, [translateY, visible]);

  const swipeContent = useMemo(() => shouldSwipeToDismiss ? (
    <Animated.View {...panResponder.panHandlers} style={{ flex: 1, opacity: swipeOpacity, transform: [{ translateY }] }}>
      {children}
    </Animated.View>
  ) : children, [children, panResponder.panHandlers, shouldSwipeToDismiss, swipeOpacity, translateY]);

  useLayoutEffect(() => {
    if (!parentStore) return;
    if (visible) {
      parentStore.setOverlay(overlayId, swipeContent, stableClose);
    } else {
      parentStore.setOverlay(overlayId, null);
    }
  }, [parentStore, overlayId, visible, swipeContent, stableClose]);

  useEffect(() => {
    if (!parentStore) return;
    return () => {
      parentStore.setOverlay(overlayId, null);
    };
  }, [parentStore, overlayId]);

  if (parentStore) {
    return null;
  }

  const store = localStore!;
  return (
    <Modal
      visible={visible}
      transparent={transparent}
      statusBarTranslucent
      navigationBarTranslucent
      animationType={animationType}
      presentationStyle={presentationStyle}
      onRequestClose={() => {
        if (!store.handleTopClose()) {
          onRequestClose?.();
        }
      }}
    >
      <ModalOverlayContext.Provider value={store}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
          <View style={{ flex: 1 }}>
            {swipeContent}
            <OverlayOutlet store={store} />
          </View>
        </KeyboardAvoidingView>
      </ModalOverlayContext.Provider>
    </Modal>
  );
}
