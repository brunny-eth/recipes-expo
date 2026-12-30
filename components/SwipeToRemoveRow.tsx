/**
 * A list row you swipe left to remove. Past the threshold (or with a quick flick) the row
 * slides off, the gap closes smoothly, and then onRemove runs, so the list never jumps.
 * Short swipes spring back.
 *
 *   <SwipeToRemoveRow onRemove={() => remove(item.id)}>
 *     {(remove) => <Card onDelete={remove} />}     // remove() plays the same animation
 *   </SwipeToRemoveRow>
 */
import React, { useCallback } from 'react';
import { LayoutChangeEvent, StyleSheet, ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { COLORS, SPACING } from '@/constants/theme';

type Props = {
  onRemove: () => void;
  children: (remove: () => void) => React.ReactNode;
  /** Distance (px) past which releasing removes the row. */
  threshold?: number;
  label?: string;
};

const SLIDE_MS = 180;
const COLLAPSE_MS = 220;
const EASE = Easing.out(Easing.cubic);

export default function SwipeToRemoveRow({ onRemove, children, threshold = 110, label = 'Remove' }: Props) {
  const x = useSharedValue(0);
  const width = useSharedValue(400);
  const height = useSharedValue(0);
  const collapsing = useSharedValue(false);
  const pastThreshold = useSharedValue(false);

  const tick = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, []);
  const removed = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onRemove();
  }, [onRemove]);

  // Slide off, then close the gap, then tell the parent (worklet).
  const dismiss = () => {
    'worklet';
    if (collapsing.value) return;
    collapsing.value = true;
    x.value = withTiming(-width.value, { duration: SLIDE_MS, easing: EASE }, () => {
      height.value = withTiming(0, { duration: COLLAPSE_MS, easing: EASE }, (done) => {
        if (done) runOnJS(removed)();
      });
    });
  };

  const removeFromJS = useCallback(() => dismiss(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const pan = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .onUpdate((e) => {
      if (collapsing.value) return;
      // Left drags follow the finger; right drags barely move (rubber band).
      x.value = e.translationX < 0 ? e.translationX : e.translationX * 0.15;
      const past = -x.value > threshold;
      if (past !== pastThreshold.value) {
        pastThreshold.value = past;
        runOnJS(tick)();
      }
    })
    .onEnd((e) => {
      if (collapsing.value) return;
      if (-x.value > threshold || (e.velocityX < -900 && x.value < -30)) {
        dismiss();
      } else {
        x.value = withSpring(0, { damping: 22, stiffness: 260, mass: 0.8 });
      }
      pastThreshold.value = false;
    });

  const onLayout = (e: LayoutChangeEvent) => {
    if (collapsing.value) return;
    width.value = e.nativeEvent.layout.width;
    height.value = e.nativeEvent.layout.height;
  };

  const outerStyle = useAnimatedStyle(() =>
    collapsing.value ? { height: height.value, opacity: interpolate(height.value, [0, 20], [0, 1], 'clamp') } : {},
  );
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const backStyle = useAnimatedStyle(() => ({
    opacity: interpolate(-x.value, [0, 40], [0, 1], 'clamp'),
  }));
  const labelStyle = useAnimatedStyle(() => ({
    // The label rides at the row's trailing edge, then settles once past the threshold.
    transform: [{ scale: withTiming(-x.value > threshold ? 1 : 0.85, { duration: 120 }) }],
  }));

  return (
    <Animated.View style={[styles.outer, outerStyle]} onLayout={onLayout}>
      <Animated.View style={[styles.back, backStyle]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Animated.Text style={[styles.label, labelStyle]}>{label}</Animated.Text>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.row, rowStyle]}>{children(removeFromJS)}</Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  outer: { overflow: 'hidden' } as ViewStyle,
  back: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.error,
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingHorizontal: SPACING.lg,
  } as ViewStyle,
  label: { color: '#FFFFFF', fontFamily: 'Inter', fontSize: 15, fontWeight: '700' },
  row: { backgroundColor: COLORS.background } as ViewStyle,
});
