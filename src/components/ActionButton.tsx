import React, { useState } from 'react';
import {
  ActivityIndicator,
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
  const [labelHeight, setLabelHeight] = useState(56);
  const blocked = disabled || busy;
  const foreground = secondary ? colors.primary : colors.inversePrimary;
  const measure = (event: LayoutChangeEvent) => {
    onLayout?.(event);
    // Keep multiline actions the same height when a spinner replaces the label.
    if (!busy) setLabelHeight(event.nativeEvent.layout.height);
  };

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
        busy && labelHeight > 56 && { minHeight: labelHeight },
        disabled && !busy && styles.disabled,
        style,
      ]}
    >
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
  outline: { ...StyleSheet.absoluteFill, borderRadius: radius, borderWidth: 1 },
  disabled: { opacity: 0.45 },
});
