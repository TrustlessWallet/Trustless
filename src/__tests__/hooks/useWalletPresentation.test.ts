import { act, renderHook } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';
import { useBalanceOpacity } from '../../hooks/useWalletPresentation';

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each([true, false])(
  'only fades visible updates in the same wallet (reduce motion %s)',
  async (reduced) => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
    const timing = jest.spyOn(Animated, 'timing');
    const view = renderHook(
      ({ scope, value }: { scope: string; value: number | null }) => useBalanceOpacity(scope, value),
      { initialProps: { scope: 'a', value: 10 as number | null } }
    );
    await act(async () => {});
    view.rerender({ scope: 'b', value: 20 });
    view.rerender({ scope: 'b', value: null });
    view.rerender({ scope: 'b', value: 30 });
    expect(timing).not.toHaveBeenCalled();
    view.rerender({ scope: 'b', value: 35 });
    expect(timing).toHaveBeenCalledTimes(reduced ? 0 : 1);
  }
);
