import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './StyledText';
import { useTheme } from '../contexts/ThemeContext';

export function useTerminalNotice(scope: string, visible: boolean) {
  const sequence = useRef(0);
  const [notice, setNotice] = useState<{ scope: string; id: number; message: string } | null>(null);
  const show = (message: string) => setNotice({ scope, message, id: ++sequence.current });
  const dismiss = useCallback(() => setNotice(null), []);
  useEffect(() => { if (!visible) dismiss(); }, [visible, dismiss]);
  return { show, pill: visible && notice?.scope === scope
    ? <TerminalNotice key={notice.id} message={notice.message} dismiss={dismiss} /> : null };
}

function TerminalNotice({ message, dismiss }: { message: string; dismiss: () => void }) {
  const { theme } = useTheme();
  const { bottom, left, right } = useSafeAreaInsets();
  const offset = useRef(new Animated.Value(36)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    Animated.parallel([
      Animated.timing(offset, { toValue: 48, duration: 180, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: true }),
    ]).start(({ finished }) => { if (finished) dismiss(); });
  }, [dismiss, offset, opacity]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scheduleDismiss = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(close, 6500);
  }, [close]);
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(message);
    Animated.parallel([
      Animated.timing(offset, { toValue: 0, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
    ]).start();
    scheduleDismiss();
    return () => { clearTimeout(timer.current); offset.stopAnimation(); opacity.stopAnimation(); };
  }, [message, scheduleDismiss, offset, opacity]);
  const pan = useMemo(() => {
    const reset = () => {
      scheduleDismiss();
      Animated.spring(offset, { toValue: 0, useNativeDriver: true, overshootClamping: true }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dy, dx }) => !closing.current && dy > 5 && dy > Math.abs(dx),
      onPanResponderGrant: () => { clearTimeout(timer.current); offset.stopAnimation(); },
      onPanResponderMove: (_, { dy }) => offset.setValue(Math.max(0, dy)),
      onPanResponderRelease: (_, { dy, vy }) => {
        if (dy > 32 || (dy > 8 && vy > 0.6)) {
          close();
        } else reset();
      },
      onPanResponderTerminate: reset,
    });
  }, [close, offset, scheduleDismiss]);

  return <View pointerEvents="box-none" style={[styles.anchor, { bottom: Math.max(bottom, 12) + 8, paddingLeft: left + 24, paddingRight: right + 24 }]}>
    <Animated.View {...pan.panHandlers} style={[styles.pill, { backgroundColor: theme.colors.background,
      borderColor: theme.colors.primary, opacity, transform: [{ translateY: offset }] }]}>
      <Text style={[styles.message, { color: theme.colors.primary }]}>{message}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss message" onPress={close} style={styles.close}>
        <Feather name="x" size={16} color={theme.colors.muted} />
      </Pressable>
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: { width: '100%', maxWidth: 400, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 24,
    paddingRight: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  message: { flex: 1, fontFamily: 'SpaceMono-Regular', fontSize: 13, lineHeight: 19 },
  close: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
