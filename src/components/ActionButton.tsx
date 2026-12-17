import React, { useState, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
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
  solid?: boolean;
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
let stop: (() => void) | undefined;
const snapshot = () => glassEnabled;
function subscribe(listener: () => void) {
  if (Platform.OS !== 'ios' || !(parseInt(String(Platform.Version), 10) >= 26)) return () => {};
  subscribers.add(listener);
  if (subscribers.size === 1) {
    let pending = true;
    const update = (reduced: boolean) => {
      pending = false;
      glassEnabled = !reduced;
      subscribers.forEach((notify) => notify());
    };
    const token = AccessibilityInfo.addEventListener('reduceTransparencyChanged', update);
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((value) => {
        if (pending) update(value);
      })
      .catch(() => {});
    stop = () => {
      pending = false;
      glassEnabled = false;
      token.remove();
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
  solid = false,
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
  const glass = useSyncExternalStore(subscribe, snapshot);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const blocked = disabled || busy;
  const foreground = secondary ? colors.primary : colors.inversePrimary;
  const measure = (event: LayoutChangeEvent) => {
    onLayout?.(event);
    const { width, height } = event.nativeEvent.layout;
    if (width !== size.width || (!busy && height !== size.height)) setSize({ width, height });
  };

  // Keep the text, hit target and footprint independent of SwiftUI. The
  // opaque primary base keeps the foreground legible over busy backgrounds.
  let surface = null;
  if (!solid && glass && size.width > 0 && size.height > 0) {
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
      activeOpacity={0.78}
      onLayout={measure}
      onPress={() => onPress()}
      style={[
        styles.button,
        { backgroundColor: secondary ? 'transparent' : colors.primary },
        busy && size.height > 56 && { minHeight: size.height },
        disabled && !busy && styles.disabled,
        style,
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
