import React from 'react';
import { AccessibilityInfo, AppState, Keyboard, StyleSheet, View } from 'react-native';
import type { AppStateStatus } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { NavigationContext } from '@react-navigation/native';
import { AppNotice, useAppNotice } from '../../components/AppNotice';

jest.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: { colors: { background: '#fff', primary: '#000', muted: '#888' } } }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

let notice: ReturnType<typeof useAppNotice>;
function Harness({ scope = 'wallet-a', visible }: { scope?: string; visible?: boolean }) {
  notice = useAppNotice(scope, visible);
  return <View>{notice.pill}</View>;
}
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
});
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); jest.restoreAllMocks(); });

it('restarts dismissal for repeated feedback and lets the user dismiss explicitly', async () => {
  const view = render(<Harness />);
  await act(async () => notice.show('Couldn’t refresh. Try again.'));
  act(() => jest.advanceTimersByTime(5000));
  await act(async () => notice.show('Couldn’t refresh. Try again.'));
  act(() => jest.advanceTimersByTime(2000));
  expect(view.getByText('Couldn’t refresh. Try again.')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Dismiss message'));
  expect(view.queryByText('Couldn’t refresh. Try again.')).toBeNull();
  await act(async () => notice.show('Saved.'));
  act(() => jest.advanceTimersByTime(6500));
  expect(view.queryByText('Saved.')).toBeNull();
});

it('drops feedback after changing wallet, hiding the sheet, or unmounting', async () => {
  const view = render(<Harness visible />);
  const oldShow = notice.show;
  await act(async () => notice.show('Old wallet'));
  view.rerender(<Harness scope="wallet-b" visible />);
  expect(view.queryByText('Old wallet')).toBeNull();
  await act(async () => oldShow('Late failure'));
  expect(view.queryByText('Late failure')).toBeNull();
  await act(async () => notice.show('Current wallet'));
  const beforeHide = notice.show;
  view.rerender(<Harness scope="wallet-b" visible={false} />);
  view.rerender(<Harness scope="wallet-b" visible />);
  await act(async () => beforeHide('Late hidden sheet'));
  expect(view.queryByText('Current wallet')).toBeNull();
  expect(view.queryByText('Late hidden sheet')).toBeNull();
  view.unmount();
  expect(() => notice.show('Unmounted')).not.toThrow();
});

it('clears on navigation blur and rejects callbacks from before returning', async () => {
  const listeners: Record<string, () => void> = {};
  const navigation = { isFocused: () => true, addListener: (event: string, callback: () => void) => { listeners[event] = callback; return () => {}; } };
  const view = render(<NavigationContext.Provider value={navigation as any}><Harness /></NavigationContext.Provider>);
  await act(async () => notice.show('Open screen'));
  const oldShow = notice.show;
  act(() => listeners.blur());
  expect(view.queryByText('Open screen')).toBeNull();
  act(() => listeners.focus());
  await act(async () => oldShow('Late result'));
  expect(view.queryByText('Late result')).toBeNull();
  await act(async () => notice.show('New result'));
  expect(view.getByText('New result')).toBeTruthy();
});

it('preserves a request through a native share dialog but clears it on backgrounding', async () => {
  let change!: (state: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => { change = callback; return { remove: jest.fn() }; });
  const view = render(<Harness />);
  const show = notice.show;
  act(() => change('inactive'));
  act(() => change('active'));
  await act(async () => show('Sharing failed'));
  expect(view.getByText('Sharing failed')).toBeTruthy();
  act(() => change('background'));
  act(() => change('active'));
  await act(async () => show('Late failure'));
  expect(view.queryByText('Sharing failed')).toBeNull();
  expect(view.queryByText('Late failure')).toBeNull();
});

it('announces feedback and leaves it available until dismissed with a screen reader', async () => {
  (AccessibilityInfo.isScreenReaderEnabled as jest.Mock).mockResolvedValue(true);
  const view = render(<Harness />);
  await act(async () => notice.show('Couldn’t save your settings. Try again.'));
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Couldn’t save your settings. Try again.');
  act(() => jest.advanceTimersByTime(60000));
  expect(view.getByText('Couldn’t save your settings. Try again.')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Dismiss message'));
  expect(view.queryByText('Couldn’t save your settings. Try again.')).toBeNull();
});

it('measures keyboard overlap within the local sheet without applying it twice', async () => {
  const keyboardEvents: Record<string, (event: any) => void> = {};
  const addKeyboardListener = Keyboard.addListener.bind(Keyboard);
  jest.spyOn(Keyboard, 'addListener').mockImplementation((event, callback) => {
    keyboardEvents[event] = callback;
    return addKeyboardListener(event, callback);
  });
  let hostBottom = 800;
  const view = render(<AppNotice message="Try again" dismiss={jest.fn()} />);
  view.getByTestId('app-notice-host').parent!.instance.measureInWindow.mockImplementation((callback: (...args: number[]) => void) => callback(0, 100, 390, hostBottom - 100));
  await act(async () => {});
  const frame = keyboardEvents.keyboardWillChangeFrame ?? keyboardEvents.keyboardDidShow;
  act(() => frame({ endCoordinates: { screenY: 500 } }));
  expect(StyleSheet.flatten(view.getByTestId('app-notice-anchor').props.style).bottom).toBe(312);
  hostBottom = 500; // Parent KeyboardAvoidingView has already resized.
  fireEvent(view.getByTestId('app-notice-host'), 'layout', { nativeEvent: { layout: { height: 400 } } });
  expect(StyleSheet.flatten(view.getByTestId('app-notice-anchor').props.style).bottom).toBe(42);
  act(() => keyboardEvents.keyboardDidHide({}));
  expect(StyleSheet.flatten(view.getByTestId('app-notice-anchor').props.style).paddingLeft).toBe(24);
});

it('positions a newly opened notice above a keyboard that was already shown', async () => {
  const events: Record<string, (event: any) => void> = {};
  const original = Keyboard.addListener.bind(Keyboard);
  jest.spyOn(Keyboard, 'addListener').mockImplementation((event, callback) => {
    events[event] = callback;
    return original(event, callback);
  });
  const view = render(<Harness />);
  act(() => events.keyboardDidShow({ endCoordinates: { screenY: 500 } }));
  await act(async () => notice.show('Enter an address'));
  view.getByTestId('app-notice-host').parent!.instance.measureInWindow.mockImplementation(
    (callback: (...args: number[]) => void) => callback(0, 100, 390, 700));
  fireEvent(view.getByTestId('app-notice-host'), 'layout', { nativeEvent: { layout: { height: 700 } } });
  expect(StyleSheet.flatten(view.getByTestId('app-notice-anchor').props.style).bottom).toBe(312);
});

it('finishes animated dismissal before the auto-hide deadline and leaves the next notice intact', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const view = render(<Harness />);
  await act(async () => notice.show('First'));
  act(() => jest.advanceTimersByTime(80));
  fireEvent.press(view.getByLabelText('Dismiss message'));
  act(() => jest.advanceTimersByTime(350));
  expect(view.queryByText('First')).toBeNull();
  await act(async () => notice.show('Second'));
  fireEvent.press(view.getByLabelText('Dismiss message'));
  await act(async () => notice.show('Latest'));
  act(() => jest.advanceTimersByTime(500));
  expect(view.getByText('Latest')).toBeTruthy();
});
