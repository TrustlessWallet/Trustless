import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';

// Fade only the newly committed value. Never interpolate money, retain a
// previous amount on screen, or animate across account and visibility changes.
export function useBalanceOpacity(scope: string, value: number | null) {
  const opacity = useRef(new Animated.Value(1)).current;
  const previous = useRef({ scope, value });
  const reduced = useRef(true);
  useEffect(() => {
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      pending = false;
      reduced.current = enabled;
      if (enabled) opacity.setValue(1);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (pending) reduced.current = enabled;
      })
      .catch(() => {});
    return () => {
      pending = false;
      subscription.remove();
    };
  }, [opacity]);
  useEffect(() => {
    const last = previous.current;
    previous.current = { scope, value };
    opacity.setValue(1);
    if (
      reduced.current ||
      last.scope !== scope ||
      value === null ||
      last.value === null ||
      last.value === value
    )
      return;
    opacity.setValue(0.55);
    const animation = Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [scope, value, opacity]);
  return opacity;
}

const STALE_AFTER = 5 * 60 * 1000;

export function useSyncLabel(syncing: boolean, offline: boolean, failed: boolean, updatedAt?: number | null) {
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!syncing) {
      setBusy(false);
      return;
    }
    // Avoid flashing a message during a fast refresh.
    const timer = setTimeout(() => setBusy(true), 500);
    return () => clearTimeout(timer);
  }, [syncing]);
  useEffect(() => {
    if (!updatedAt) return;
    const timer = setTimeout(() => setExpired(updatedAt), Math.max(0, updatedAt + STALE_AFTER - Date.now()));
    return () => clearTimeout(timer);
  }, [updatedAt]);
  if (offline) return 'Offline';
  if (syncing && busy) return 'Syncing…';
  if (failed || (updatedAt && expired === updatedAt)) return 'May be out of date · Pull to refresh';
  return null;
}
