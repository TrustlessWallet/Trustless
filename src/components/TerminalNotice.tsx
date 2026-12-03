import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, TouchableOpacity } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { Text } from './StyledText';

export default function TerminalNotice({ message, dismiss }: { message: string; dismiss: () => void }) {
  const { theme } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const offset = useRef(new Animated.Value(12)).current;
  useEffect(() => {
    const animation = Animated.timing(offset, { toValue: 0, duration: 160, useNativeDriver: true });
    animation.start();
    AccessibilityInfo.announceForAccessibility(message);
    const timer = setTimeout(dismiss, 6500);
    return () => { animation.stop(); clearTimeout(timer); };
  }, [message, dismiss, offset]);
  return <Animated.View style={[styles.notice, { bottom: bottom + 12, backgroundColor: theme.colors.primary,
    transform: [{ translateY: offset }] }]}>
    <Text style={{ flex: 1, color: theme.colors.inversePrimary }}>{message}</Text>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Dismiss message" onPress={dismiss} style={styles.close}>
      <Feather name="x" size={18} color={theme.colors.inversePrimary} />
    </TouchableOpacity>
  </Animated.View>;
}
const styles = StyleSheet.create({
  notice: { position: 'absolute', left: 16, right: 16, borderRadius: 16, paddingLeft: 16, paddingRight: 4, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', elevation: 4 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
