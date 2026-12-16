import { act, renderHook } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';
import { useBalanceOpacity, useSyncLabel } from '../../hooks/useWalletPresentation';

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('delays short syncs, reports stale values and clears the warning after a fresh update', () => {
  jest.useFakeTimers();
  const now = Date.now();
  const view = renderHook(
    ({ busy, time }: { busy: boolean; time: number }) => useSyncLabel(busy, false, false, time),
    {
      initialProps: { busy: true, time: now },
    }
  );
  act(() => jest.advanceTimersByTime(499));
  expect(view.result.current).toBeNull();
  act(() => jest.advanceTimersByTime(1));
  expect(view.result.current).toBe('Syncing…');
  view.rerender({ busy: false, time: now });
  act(() => jest.advanceTimersByTime(300000));
  expect(view.result.current).toContain('Pull to refresh');
  view.rerender({ busy: false, time: Date.now() });
  expect(view.result.current).toBeNull();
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
