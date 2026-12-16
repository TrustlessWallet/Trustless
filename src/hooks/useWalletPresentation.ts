import { useEffect, useRef } from 'react';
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
