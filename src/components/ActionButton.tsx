import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  useAnimatedValue,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import type { LayoutChangeEvent, StyleProp, ViewStyle } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { Text } from './StyledText';

type Props = {
  label: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
  accessibilityLabel?: string;
  icon?: React.ComponentProps<typeof Feather>['name'];
  style?: StyleProp<ViewStyle>;
  testID?: string;
  onLayout?: (event: LayoutChangeEvent) => void;
};

// Share one native preference read across all mounted buttons. Start with
// solid surfaces so the action is usable before layout or native responses.
const subscribers = new Set<() => void>();
let glassEnabled = false;
let motionEnabled = false;
let stop: (() => void) | undefined;
const snapshot = () => (glassEnabled ? (motionEnabled ? 'lift' : 'glass') : 'flat');
function subscribe(listener: () => void) {
  if (Platform.OS !== 'ios' || !(parseInt(String(Platform.Version), 10) >= 26)) return () => {};
  subscribers.add(listener);
  if (subscribers.size === 1) {
    const watch = (
      event: 'reduceTransparencyChanged' | 'reduceMotionChanged',
      read: Promise<boolean>,
      apply: (enabled: boolean) => void
    ) => {
      let pending = true;
      const update = (reduced: boolean) => {
        pending = false;
        apply(!reduced);
        subscribers.forEach((notify) => notify());
      };
      const token = AccessibilityInfo.addEventListener(event, update);
      void read
        .then((value) => {
          if (pending) update(value);
        })
        .catch(() => {});
      return () => {
        pending = false;
        token.remove();
      };
    };
    const stopGlass = watch(
      'reduceTransparencyChanged',
      AccessibilityInfo.isReduceTransparencyEnabled(),
      (enabled) => {
        glassEnabled = enabled;
      }
    );
    const stopMotion = watch('reduceMotionChanged', AccessibilityInfo.isReduceMotionEnabled(), (enabled) => {
      motionEnabled = enabled;
    });
    stop = () => {
      stopGlass();
      stopMotion();
      glassEnabled = motionEnabled = false;
    };
  }
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size) {
      stop?.();
      stop = undefined;
    }
  };
}

const radius = 16;

export function ActionButton({
  label,
  onPress,
  secondary = false,
  disabled = false,
  busy = false,
  busyLabel,
  accessibilityLabel,
  icon,
  style,
  testID,
  onLayout,
}: Props) {
  const {
    theme: { colors },
    isDark,
  } = useTheme();
  const mode = useSyncExternalStore(subscribe, snapshot);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const blocked = disabled || busy;
  const foreground = secondary ? colors.primary : colors.inversePrimary;
  const measure = (event: LayoutChangeEvent) => {
    onLayout?.(event);
    const { width, height } = event.nativeEvent.layout;
    if (width !== size.width || (!busy && height !== size.height)) setSize({ width, height });
  };

  // SwiftUI's interactive effect would expand just the glass, leaving a
  // second silhouette behind. Lift the entire control with one native transform.
  const scale = useAnimatedValue(1);
  const lift = mode === 'lift' && !blocked && size.width > 0 && size.height > 0;
  useEffect(() => {
    if (!lift) scale.setValue(1);
  }, [lift, scale]);
  const animatePress = (pressed: boolean) => {
    Animated.timing(scale, {
      toValue: pressed ? 1.025 : 1,
      duration: pressed ? 95 : 155,
      useNativeDriver: true,
    }).start();
  };

  let surface = null;
  if (mode !== 'flat' && size.width > 0 && size.height > 0) {
    const { GlassView } = require('./GlassView') as typeof import('./GlassView');
    surface = (
      <View pointerEvents="none" style={styles.surface} accessibilityElementsHidden>
        <GlassView
          width={size.width}
          height={size.height}
          borderRadius={radius}
          variant={secondary ? 'clear' : 'regular'}
          tintColor={secondary ? 'transparent' : colors.primary}
          interactive={false}
          style={styles.glass}
        />
      </View>
    );
  }

  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: blocked, busy }}
      disabled={blocked}
      activeOpacity={lift ? 1 : 0.78}
      onPressIn={lift ? () => animatePress(true) : undefined}
      onPressOut={lift ? () => animatePress(false) : undefined}
      onLayout={measure}
      onPress={() => onPress()}
      style={[
        styles.button,
        { backgroundColor: secondary ? 'transparent' : colors.primary },
        busy && size.height > 56 && { minHeight: size.height },
        disabled && !busy && styles.disabled,
        style,
        lift && { transform: [{ scale }] },
      ]}
    >
      {surface}
      {secondary && <View pointerEvents="none" style={[styles.outline, { borderColor: colors.primary }]} />}
      {busy ? (
        <ActivityIndicator
          accessibilityLabel={busyLabel}
          color={secondary || isDark ? foreground : colors.bitcoin}
        />
      ) : (
        <>
          {icon && <Feather name={icon} size={18} color={foreground} />}
          <Text allowFontScaling maxFontSizeMultiplier={1.6} style={[styles.label, { color: foreground }]}>
            {label}
          </Text>
        </>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 56,
    alignSelf: 'stretch',
    borderRadius: radius,
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  label: { fontFamily: 'SpaceMono-Bold', fontSize: 16, lineHeight: 24, textAlign: 'center', flexShrink: 1 },
  surface: { ...StyleSheet.absoluteFill, borderRadius: radius, overflow: 'hidden' },
  glass: { shadowOpacity: 0 },
  outline: { ...StyleSheet.absoluteFill, borderRadius: radius, borderWidth: 1 },
  disabled: { opacity: 0.45 },
});
