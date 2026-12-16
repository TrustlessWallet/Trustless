import React, { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Keyboard, PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './StyledText';
import { useTheme } from '../contexts/ThemeContext';

// Observe once across mounted screens. Only visible pills subscribe, so a
// keyboard event doesn't rerender every form or restart the dismissal timer.
const listeners = new Set<() => void>();
let owners = 0;
let release: (() => void) | undefined;
const keyboardVisible = () => Keyboard.isVisible?.() || !!Keyboard.metrics?.()?.height;
const defaults = { above: false, reduced: true, screenReader: true };
let environment = defaults;
function snapshot() {
  if (!owners && environment.above !== keyboardVisible()) {
    environment = { ...defaults, above: keyboardVisible() };
  }
  return environment;
}
function observeNotices() {
  if (++owners === 1) {
    const update = (key: keyof typeof defaults, value: boolean) => {
      if (environment[key] === value) return;
      environment = { ...environment, [key]: value };
      listeners.forEach(listener => listener());
    };
    update('above', keyboardVisible());
    // Default to immediate display and explicit dismissal while native
    // preferences load. A newer change event wins over a late initial read.
    let readMotion = true;
    let readReader = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (readMotion) update('reduced', value);
    }).catch(() => {});
    void AccessibilityInfo.isScreenReaderEnabled().then(value => {
      if (readReader) update('screenReader', value);
    }).catch(() => {});
    const subscriptions = [
      AccessibilityInfo.addEventListener('reduceMotionChanged', value => {
        readMotion = false;
        update('reduced', value);
      }),
      AccessibilityInfo.addEventListener('screenReaderChanged', value => {
        readReader = false;
        update('screenReader', value);
      }),
      Keyboard.addListener('keyboardWillShow', () => update('above', true)),
      Keyboard.addListener('keyboardDidShow', () => update('above', true)),
      // Interactive dismissal might be cancelled. Wait until it finishes.
      Keyboard.addListener('keyboardDidHide', () => update('above', false)),
    ];
    release = () => {
      readMotion = readReader = false;
      subscriptions.forEach(subscription => subscription.remove());
      environment = defaults;
    };
  }
  return () => {
    if (--owners === 0) { release?.(); release = undefined; }
  };
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const stop = observeNotices();
  return () => { listeners.delete(listener); stop(); };
}

// Own the notice in the screen/sheet that triggered it, never in a global modal.
// An explicit visibility flag supports nested Terminal routes and native modals.
export function useAppNotice(scope = 'screen', visible?: boolean) {
  const navigation = useContext(NavigationContext);
  useEffect(observeNotices, []);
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
  // Typing in the parent form should not rebuild a visible notice.
  const pill = useMemo(() => {
    if (!shown || notice?.revision !== revision) return null;
    // Sheets can inherit the tab navigation context, but cover the tab bar.
    const aboveTabBar = visible === undefined && navigation?.getState?.()?.type === 'tab';
    return <AppNotice key={notice.id} message={notice.message} dismiss={dismiss} aboveTabBar={aboveTabBar} />;
  }, [shown, notice, revision, dismiss, visible, navigation]);
  return { show, dismiss, pill };
}

// Native tabs don't supply React Navigation's JS tab bar height context.
// Reserve the floating bar and its gap above the device inset, including
// compact layouts where the home indicator inset can be zero.
const tabBarClearance = Platform.OS === 'android' ? 80 : 64;

export function AppNotice({ message, dismiss, aboveTabBar = false }: {
  message: string;
  dismiss: () => void;
  aboveTabBar?: boolean;
}) {
  const { theme } = useTheme();
  const { top = 0, bottom = 0, left = 0, right = 0 } = useSafeAreaInsets();
  const { above, reduced, screenReader } = useSyncExternalStore(subscribe, snapshot);
  const bottomOffset = aboveTabBar
    ? Math.max(96, bottom + tabBarClearance)
    : Math.max(bottom, 12) + 8;
  // Keep the slide within the gap instead of moving through the native bar.
  const entranceDistance = aboveTabBar && !above ? 10 : 24;
  const direction = useRef(0);
  direction.current = above ? -1 : 1;
  const animateIn = useRef(!reduced).current;
  const offset = useState(() => new Animated.Value(animateIn ? direction.current * entranceDistance : 0))[0];
  const opacity = useState(() => new Animated.Value(animateIn ? 0 : 1))[0];
  useEffect(() => {
    if (animateIn) Animated.parallel([
      Animated.timing(offset, { toValue: 0, duration: 210, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true }),
    ]).start();
    return () => { offset.stopAnimation(); opacity.stopAnimation(); };
  }, [animateIn, offset, opacity]);
  const closing = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    clearTimeout(timer.current);
    if (reduced) { dismiss(); return; }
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
      Animated.timing(offset, { toValue: aboveTabBar && direction.current > 0 ? 10 : direction.current * 40, duration: 150, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0, duration: 150, useNativeDriver: true }),
    ]).start(({ finished }) => { if (finished) finish(); });
  }, [aboveTabBar, dismiss, offset, opacity, reduced]);
  const scheduleDismiss = useCallback(() => {
    clearTimeout(timer.current);
    // VoiceOver/TalkBack users dismiss explicitly. Longer messages get more time.
    if (!screenReader) timer.current = setTimeout(close, Math.max(6500, message.length * 65));
  }, [close, message.length, screenReader]);
  useEffect(() => { AccessibilityInfo.announceForAccessibility(message); }, [message]);
  useEffect(() => {
    if (closing.current) return;
    if (reduced) { offset.setValue(0); opacity.setValue(1); }
    scheduleDismiss();
    return () => { clearTimeout(timer.current); };
  }, [message, reduced, scheduleDismiss, offset, opacity]);
  const pan = useMemo(() => {
    const reset = () => {
      scheduleDismiss();
      if (reduced) offset.setValue(0);
      else Animated.spring(offset, { toValue: 0, useNativeDriver: true, overshootClamping: true }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dy, dx }) => !closing.current && dy * direction.current > 5 && Math.abs(dy) > Math.abs(dx),
      onPanResponderGrant: () => { clearTimeout(timer.current); offset.stopAnimation(); },
      onPanResponderMove: (_, { dy }) => offset.setValue(direction.current * Math.max(0, direction.current * dy)),
      onPanResponderRelease: (_, { dy, vy }) => {
        const distance = dy * direction.current;
        if (distance > 32 || (distance > 8 && vy * direction.current > 0.6)) close();
        else reset();
      },
      onPanResponderTerminate: reset,
    });
  }, [close, offset, scheduleDismiss, reduced]);
  return <View testID="app-notice-host" pointerEvents="box-none" style={styles.host}>
    <View testID="app-notice-anchor" pointerEvents="box-none" style={[styles.anchor, above ? { top: Math.max(top, 8) + 8 } : { bottom: bottomOffset }, { paddingLeft: left + 24, paddingRight: right + 24 }]}>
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
