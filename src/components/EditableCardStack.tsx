import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  StyleSheet,
  Vibration,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { useFinancialSwipeBlocker } from './FinancialScreen';
import { View, useNativeAppearance } from './NativeAppearance';
import {
  loadTabCardLayout,
  moveCardInOrder,
  resolveOrderedCardIds,
  saveTabCardLayout,
  subscribeCardLayoutReset,
  type CardLayoutTab,
  type TabCardLayout,
} from './card-layout';

const STEADY_PRESS_MS = 650;
const STEADY_PRESS_MOVE_SLOP_PX = 10;
const CARD_GAP = 14;

export type EditableCardItem = {
  id: string;
  title: string;
  subtitle?: string;
  canHide?: boolean;
  render: () => React.ReactNode;
};

export type EditableCardStackProps = {
  tab: CardLayoutTab;
  ownerKey: string;
  cards: readonly EditableCardItem[];
  onDragActiveChange?: (dragging: boolean) => void;
  hapticsEnabled?: boolean;
};

type CardMeasurement = { y: number; height: number };

export function EditableCardStack({
  tab,
  ownerKey,
  cards,
  onDragActiveChange,
  hapticsEnabled = true,
}: EditableCardStackProps) {
  const { palette, isLight } = useNativeAppearance();
  const swipeBlocker = useFinancialSwipeBlocker();

  const [layout, setLayout] = useState<TabCardLayout>({ order: [] });
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const [dragY] = useState(() => new Animated.Value(0));
  const dragOriginDeltaRef = useRef(0);
  const dragStartPageYRef = useRef(0);
  const lastTouchPageYRef = useRef(0);
  const dragInitialOrderRef = useRef<string[] | null>(null);
  const measurementsRef = useRef<Record<string, CardMeasurement>>({});
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);

  const ownerKeyRef = useRef(ownerKey);
  const tabRef = useRef(tab);
  useEffect(() => {
    ownerKeyRef.current = ownerKey;
    tabRef.current = tab;
  }, [ownerKey, tab]);

  const clearPressTimer = useCallback(() => {
    if (pressTimerRef.current !== null) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  }, []);

  const refreshSavedLayout = useCallback(() => {
    let active = true;
    void loadTabCardLayout(ownerKey, tab)
      .then(saved => {
        if (active) setLayout(saved);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [ownerKey, tab]);

  useEffect(() => refreshSavedLayout(), [refreshSavedLayout]);

  useEffect(() => {
    return subscribeCardLayoutReset((changedOwner, changedTab) => {
      if (changedOwner !== ownerKey) return;
      if (changedTab && changedTab !== tab) return;
      void loadTabCardLayout(ownerKey, tab)
        .then(saved => setLayout(saved))
        .catch(() => {});
    });
  }, [ownerKey, tab]);

  useEffect(() => {
    const active = draggingId !== null;
    onDragActiveChange?.(active);
    swipeBlocker?.setSwipeBlocked(active);
    swipeBlocker?.setScrollBlocked?.(active);
  }, [draggingId, onDragActiveChange, swipeBlocker]);

  useEffect(() => {
    return () => {
      clearPressTimer();
      onDragActiveChange?.(false);
      swipeBlocker?.setSwipeBlocked(false);
      swipeBlocker?.setScrollBlocked?.(false);
    };
  }, [clearPressTimer, onDragActiveChange, swipeBlocker]);

  const availableIds = useMemo(() => cards.map(card => card.id), [cards]);
  const cardById = useMemo(() => new Map(cards.map(card => [card.id, card])), [cards]);
  const orderedIds = useMemo(() => resolveOrderedCardIds(availableIds, layout.order), [availableIds, layout.order]);
  const orderedCards = useMemo(
    () => orderedIds.map(id => cardById.get(id)).filter((c): c is EditableCardItem => Boolean(c)),
    [orderedIds, cardById],
  );

  const orderedIdsRef = useRef(orderedIds);
  const draggingIdRef = useRef<string | null>(draggingId);
  useEffect(() => {
    orderedIdsRef.current = orderedIds;
    draggingIdRef.current = draggingId;
  }, [orderedIds, draggingId]);

  const persistLayout = useCallback((nextLayout: TabCardLayout) => {
    setLayout(nextLayout);
    void saveTabCardLayout(ownerKeyRef.current, tabRef.current, nextLayout).catch(() => {});
  }, []);

  const handleCardTouchStart = useCallback((event: GestureResponderEvent, cardId: string) => {
    clearPressTimer();
    if (draggingIdRef.current !== null || orderedIdsRef.current.length <= 1) return;
    const { pageX, pageY } = event.nativeEvent;
    pressOriginRef.current = { x: pageX, y: pageY };
    lastTouchPageYRef.current = pageY;
    pressTimerRef.current = setTimeout(() => {
      pressTimerRef.current = null;
      pressOriginRef.current = null;
      if (orderedIdsRef.current.length <= 1) return;
      dragInitialOrderRef.current = [...orderedIdsRef.current];
      dragStartPageYRef.current = lastTouchPageYRef.current;
      dragOriginDeltaRef.current = 0;
      dragY.setValue(0);
      draggingIdRef.current = cardId;
      onDragActiveChange?.(true);
      swipeBlocker?.setSwipeBlocked(true);
      swipeBlocker?.setScrollBlocked?.(true);
      if (hapticsEnabled) {
        try {
          Vibration.vibrate(14);
        } catch {
          // Ignore vibration unavailability on unsupported devices/tests.
        }
      }
      setDraggingId(cardId);
    }, STEADY_PRESS_MS);
  }, [clearPressTimer, dragY, hapticsEnabled, onDragActiveChange, swipeBlocker]);

  const handleCardTouchMove = useCallback((event: GestureResponderEvent) => {
    const origin = pressOriginRef.current;
    if (!origin || pressTimerRef.current === null) return;
    const { pageX, pageY } = event.nativeEvent;
    lastTouchPageYRef.current = pageY;
    if (Math.hypot(pageX - origin.x, pageY - origin.y) > STEADY_PRESS_MOVE_SLOP_PX) {
      clearPressTimer();
    }
  }, [clearPressTimer]);

  const handleCardLayout = useCallback((cardId: string, event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    measurementsRef.current[cardId] = { y, height };
  }, []);

  const finishDragForCard = useCallback((cardId: string) => {
    if (draggingIdRef.current !== cardId) return;
    draggingIdRef.current = null;
    setDraggingId(null);
    onDragActiveChange?.(false);
    swipeBlocker?.setSwipeBlocked(false);
    swipeBlocker?.setScrollBlocked?.(false);
    dragOriginDeltaRef.current = 0;
    dragY.setValue(0);

    const finalOrder = orderedIdsRef.current;
    const initialOrder = dragInitialOrderRef.current;
    dragInitialOrderRef.current = null;
    const orderChanged =
      initialOrder !== null &&
      (finalOrder.length !== initialOrder.length || finalOrder.some((id, idx) => id !== initialOrder[idx]));
    if (orderChanged) {
      persistLayout({ order: finalOrder });
    }
  }, [dragY, onDragActiveChange, persistLayout, swipeBlocker]);

  const handleCardTouchEnd = useCallback((cardId: string) => {
    clearPressTimer();
    if (draggingIdRef.current === cardId) {
      finishDragForCard(cardId);
    }
  }, [clearPressTimer, finishDragForCard]);

  const handleCardResponderGrant = useCallback((cardId: string) => {
    if (draggingIdRef.current !== cardId) {
      draggingIdRef.current = cardId;
      dragStartPageYRef.current = lastTouchPageYRef.current;
      dragOriginDeltaRef.current = 0;
      dragY.setValue(0);
      setDraggingId(cardId);
    }
  }, [dragY]);

  const handleCardResponderMove = useCallback((cardId: string, event: GestureResponderEvent) => {
    if (draggingIdRef.current !== cardId) return;
    const dy = event.nativeEvent.pageY - dragStartPageYRef.current;
    let currentOrder = orderedIdsRef.current;
    let index = currentOrder.indexOf(cardId);
    let activeMeasure = measurementsRef.current[cardId];
    if (index === -1 || !activeMeasure) {
      dragY.setValue(dy - dragOriginDeltaRef.current);
      return;
    }

    let currentTranslate = dy - dragOriginDeltaRef.current;
    let visualCenter = activeMeasure.y + currentTranslate + activeMeasure.height / 2;

    // Swap smoothly across neighbor midpoints while adjusting origin delta so visual position never jumps.
    while (index < currentOrder.length - 1) {
      const nextId = currentOrder[index + 1];
      const nextMeasure = measurementsRef.current[nextId];
      if (!nextMeasure) break;
      const nextMidpoint = nextMeasure.y + nextMeasure.height / 2;
      if (visualCenter <= nextMidpoint) break;

      const shift = nextMeasure.height + CARD_GAP;
      dragOriginDeltaRef.current += shift;
      measurementsRef.current[nextId] = { y: activeMeasure.y, height: nextMeasure.height };
      activeMeasure = { y: activeMeasure.y + shift, height: activeMeasure.height };
      measurementsRef.current[cardId] = activeMeasure;

      const nextOrder = moveCardInOrder(currentOrder, cardId, nextId);
      currentOrder = nextOrder;
      orderedIdsRef.current = nextOrder;
      setLayout({ order: nextOrder });

      index += 1;
      currentTranslate = dy - dragOriginDeltaRef.current;
      visualCenter = activeMeasure.y + currentTranslate + activeMeasure.height / 2;
    }

    while (index > 0) {
      const prevId = currentOrder[index - 1];
      const prevMeasure = measurementsRef.current[prevId];
      if (!prevMeasure) break;
      const prevMidpoint = prevMeasure.y + prevMeasure.height / 2;
      if (visualCenter >= prevMidpoint) break;

      const shift = prevMeasure.height + CARD_GAP;
      dragOriginDeltaRef.current -= shift;
      activeMeasure = { y: prevMeasure.y, height: activeMeasure.height };
      measurementsRef.current[cardId] = activeMeasure;
      measurementsRef.current[prevId] = { y: prevMeasure.y + activeMeasure.height + CARD_GAP, height: prevMeasure.height };

      const nextOrder = moveCardInOrder(currentOrder, cardId, prevId);
      currentOrder = nextOrder;
      orderedIdsRef.current = nextOrder;
      setLayout({ order: nextOrder });

      index -= 1;
      currentTranslate = dy - dragOriginDeltaRef.current;
      visualCenter = activeMeasure.y + currentTranslate + activeMeasure.height / 2;
    }

    dragY.setValue(currentTranslate);
  }, [dragY]);

  if (orderedCards.length === 0) return null;

  return (
    <View style={styles.stack}>
      {orderedCards.map(card => {
        const isDragging = draggingId === card.id;
        return (
          <Animated.View
            key={card.id}
            onLayout={event => handleCardLayout(card.id, event)}
            onTouchStartCapture={event => handleCardTouchStart(event, card.id)}
            onTouchMoveCapture={handleCardTouchMove}
            onTouchEndCapture={() => handleCardTouchEnd(card.id)}
            onTouchCancelCapture={() => handleCardTouchEnd(card.id)}
            onStartShouldSetResponder={() => false}
            onMoveShouldSetResponder={() => draggingIdRef.current === card.id}
            onMoveShouldSetResponderCapture={() => draggingIdRef.current === card.id}
            onResponderTerminationRequest={() => false}
            onResponderGrant={() => handleCardResponderGrant(card.id)}
            onResponderMove={event => handleCardResponderMove(card.id, event)}
            onResponderRelease={() => finishDragForCard(card.id)}
            onResponderTerminate={() => finishDragForCard(card.id)}
            style={[
              styles.cardSlot,
              isDragging && [
                styles.draggingCardSlot,
                {
                  borderColor: palette.brand,
                  shadowColor: '#000000',
                  shadowOpacity: isLight ? 0.18 : 0.42,
                  transform: [{ translateY: dragY }, { scale: 1.02 }],
                },
              ],
            ]}
          >
            <View pointerEvents={isDragging ? 'none' : 'auto'}>
              {card.render()}
            </View>
          </Animated.View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: CARD_GAP },
  cardSlot: { position: 'relative' },
  draggingCardSlot: {
    borderRadius: 18,
    borderWidth: 1.5,
    zIndex: 20,
    elevation: 10,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
});
