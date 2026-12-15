import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Keyboard, PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './StyledText';
import { useTheme } from '../contexts/ThemeContext';

// Own the notice in the screen/sheet that triggered it, never in a global modal.
// An explicit visibility flag supports nested Terminal routes and native modals.
export function useAppNotice(scope = 'screen', visible?: boolean) {
  const navigation = useContext(NavigationContext);
  // Observe the keyboard while the screen is mounted, before a notice exists.
  const [keyboardFrame, setKeyboardFrame] = useState<number | null>(() => Keyboard.metrics?.()?.screenY ?? null);
  useEffect(() => {
    const changed = (event: import('react-native').KeyboardEvent) => setKeyboardFrame(event.endCoordinates.screenY);
    const subscriptions = [
      Keyboard.addListener('keyboardDidShow', changed),
      Keyboard.addListener('keyboardWillChangeFrame', changed),
      Keyboard.addListener('keyboardDidHide', () => setKeyboardFrame(null)),
    ];
    return () => subscriptions.forEach(subscription => subscription.remove());
  }, []);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const shown = (visible ?? focused) && foreground;
  const context = useRef({ scope, shown, revision: 0 });
  if (context.current.scope !== scope || context.current.shown !== shown) {
    context.current = { scope, shown, revision: context.current.revision + 1 };
  }
  const revision = context.current.revision;
  const sequence = useRef(0);
  const mounted = useRef(true);
  const [notice, setNotice] = useState<{ revision: number; id: number; message: string } | null>(null);
  const dismiss = useCallback(() => setNotice(null), []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (visible !== undefined || !navigation) return;
    const blur = navigation.addListener('blur', () => {
      ++context.current.revision; context.current.shown = false;
      setFocused(false); dismiss();
    });
    const focus = navigation.addListener('focus', () => setFocused(true));
    return () => { blur(); focus(); };
  }, [navigation, visible, dismiss]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        ++context.current.revision; context.current.shown = false; dismiss();
      }
      if (state !== 'inactive') setForeground(state === 'active');
    });
    return () => subscription.remove();
  }, [dismiss]);
  useEffect(() => { if (!shown) dismiss(); }, [shown, dismiss]);
  const show = useCallback((message: string) => {
    if (message.trim() && mounted.current && context.current.shown && context.current.revision === revision) {
      setNotice({ revision, message, id: ++sequence.current });
    }
  }, [revision]);
  return { show, dismiss, pill: shown && notice?.revision === revision
    ? <AppNotice keyboardFrame={keyboardFrame} key={notice.id} message={notice.message} dismiss={dismiss} /> : null };
}

// This fills the local screen, including form sheets. Window measurements avoid
// double keyboard offsets when a parent already uses KeyboardAvoidingView.
export function AppNotice({ message, dismiss, keyboardFrame }: { message: string; dismiss: () => void; keyboardFrame?: number | null }) {
  const { theme } = useTheme();
  const { bottom = 0, left = 0, right = 0 } = useSafeAreaInsets();
  const host = useRef<View>(null);
  const [keyboardOverlap, setKeyboardOverlap] = useState(0);
  const keyboardTop = useRef<number | null>(keyboardFrame ?? Keyboard.metrics?.()?.screenY ?? null);
  const [preferences, setPreferences] = useState<{ reduced: boolean; screenReader: boolean } | null>(null);
  const offset = useRef(new Animated.Value(36)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const measure = useCallback(() => {
    host.current?.measureInWindow((_x, y, _width, height) => {
      setKeyboardOverlap(keyboardTop.current === null ? 0 : Math.max(0, y + height - keyboardTop.current));
    });
  }, []);
  useEffect(() => {
    if (keyboardFrame !== undefined) { keyboardTop.current = keyboardFrame; measure(); }
  }, [keyboardFrame, measure]);
  useEffect(() => {
    const change = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidShow', event => {
      keyboardTop.current = event.endCoordinates.screenY; measure();
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => { keyboardTop.current = null; setKeyboardOverlap(0); });
    return () => { change.remove(); hide.remove(); };
  }, [measure]);
  useEffect(() => {
    let active = true;
    void Promise.all([AccessibilityInfo.isReduceMotionEnabled(), AccessibilityInfo.isScreenReaderEnabled()])
      .then(([reduced, screenReader]) => { if (active) setPreferences({ reduced, screenReader }); })
      .catch(() => { if (active) setPreferences({ reduced: true, screenReader: true }); });
    const reduce = AccessibilityInfo.addEventListener('reduceMotionChanged', reduced => setPreferences(value => ({ reduced, screenReader: value?.screenReader ?? true })));
    const reader = AccessibilityInfo.addEventListener('screenReaderChanged', screenReader => setPreferences(value => ({ reduced: value?.reduced ?? true, screenReader })));
    return () => { active = false; reduce.remove(); reader.remove(); };
  }, []);
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    clearTimeout(timer.current);
    if (!preferences || preferences.reduced) { dismiss(); return; }
    // A native animation can be interrupted or never report completion.
    // Keep this deadline independent of the auto-dismiss and entrance effects.
    const finish = () => {
      if (closeTimer.current === undefined) return;
      clearTimeout(closeTimer.current);
      closeTimer.current = undefined;
      dismiss();
    };
    closeTimer.current = setTimeout(finish, 300);
    Animated.parallel([
      Animated.timing(offset, { toValue: 48, duration: 180, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: true }),
    ]).start(({ finished }) => { if (finished) finish(); });
  }, [dismiss, offset, opacity, preferences]);
  const scheduleDismiss = useCallback(() => {
    clearTimeout(timer.current);
    // VoiceOver/TalkBack users dismiss explicitly. Longer messages get more time.
    if (preferences && !preferences.screenReader) timer.current = setTimeout(close, Math.max(6500, message.length * 65));
  }, [close, message.length, preferences]);
  useEffect(() => {
    if (!preferences || closing.current) return;
    AccessibilityInfo.announceForAccessibility(message);
    if (preferences.reduced) { offset.setValue(0); opacity.setValue(1); }
    else Animated.parallel([
      Animated.timing(offset, { toValue: 0, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
    ]).start();
    scheduleDismiss();
    return () => { clearTimeout(timer.current); offset.stopAnimation(); opacity.stopAnimation(); };
  }, [message, preferences, scheduleDismiss, offset, opacity]);
  const pan = useMemo(() => {
    const reset = () => {
      scheduleDismiss();
      if (preferences?.reduced) offset.setValue(0);
      else Animated.spring(offset, { toValue: 0, useNativeDriver: true, overshootClamping: true }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dy, dx }) => !closing.current && dy > 5 && dy > Math.abs(dx),
      onPanResponderGrant: () => { clearTimeout(timer.current); offset.stopAnimation(); },
      onPanResponderMove: (_, { dy }) => offset.setValue(Math.max(0, dy)),
      onPanResponderRelease: (_, { dy, vy }) => { if (dy > 32 || (dy > 8 && vy > 0.6)) close(); else reset(); },
      onPanResponderTerminate: reset,
    });
  }, [close, offset, scheduleDismiss, preferences?.reduced]);
  return <View testID="app-notice-host" ref={host} collapsable={false} onLayout={measure} pointerEvents="box-none" style={styles.host}>
    <View testID="app-notice-anchor" pointerEvents="box-none" style={[styles.anchor, { bottom: keyboardOverlap > 0 ? keyboardOverlap + 12 : Math.max(bottom, 12) + 8, paddingLeft: left + 24, paddingRight: right + 24 }]}>
      <Animated.View {...pan.panHandlers} onAccessibilityEscape={close} style={[styles.pill, { backgroundColor: theme.colors.background,
        borderColor: theme.colors.primary, opacity, transform: [{ translateY: offset }] }]}>
        <Text allowFontScaling maxFontSizeMultiplier={2} style={[styles.message, { color: theme.colors.primary }]}>{message}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss message" onPress={close} style={styles.close}>
          <Feather name="x" size={16} color={theme.colors.muted} />
        </Pressable>
      </Animated.View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  host: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, zIndex: 100 },
  anchor: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: { width: '100%', maxWidth: 400, borderRadius: 32, borderWidth: 1, paddingLeft: 24,
    paddingRight: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  message: { flex: 1, fontFamily: 'SpaceMono-Regular', fontSize: 13, lineHeight: 19 },
  close: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
