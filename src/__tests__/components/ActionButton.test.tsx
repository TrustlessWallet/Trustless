import React from 'react';
import { AccessibilityInfo, Animated, Platform, StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render } from '@testing-library/react-native';
import { ActionButton } from '../../components/ActionButton';
import { FieldError } from '../../components/FieldError';
import { LIGHT_THEME, DARK_THEME } from '../../constants/theme';

let mockDark = false;
jest.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({
    theme: require('../../constants/theme')[mockDark ? 'DARK_THEME' : 'LIGHT_THEME'],
    isDark: mockDark,
  }),
}));
jest.mock('@expo/vector-icons', () => ({ Feather: 'Feather' }));
jest.mock('../../components/GlassView', () => ({
  GlassView: (props: any) =>
    require('react').createElement(require('react-native').View, { ...props, testID: 'glass' }),
}));

const original = Object.getOwnPropertyDescriptor(Platform, 'Version')!;
const version = (value: string) => Object.defineProperty(Platform, 'Version', { configurable: true, value });
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, 'Version', original);
  jest.restoreAllMocks();
  mockDark = false;
});

it.each([false, true])('uses a solid, readable fallback and a clear secondary action (dark %s)', (dark) => {
  version('18.0');
  mockDark = dark;
  const screen = render(
    <>
      <ActionButton label="Confirm" onPress={jest.fn()} />
      <ActionButton label="Edit" secondary onPress={jest.fn()} />
    </>
  );
  expect(screen.getByLabelText('Confirm')).toHaveStyle({
    backgroundColor: dark ? '#FFFFFF' : '#000000',
    minHeight: 56,
  });
  expect(screen.getByText('Confirm')).toHaveStyle({ color: dark ? '#000000' : '#FFFFFF' });
  expect(screen.getByLabelText('Edit')).toHaveStyle({ backgroundColor: 'transparent' });
  expect(screen.queryByTestId('glass', { includeHiddenElements: true })).toBeNull();
});

it('preserves the hit target, label and wrapped height while busy', () => {
  version('18.0');
  const press = jest.fn();
  const screen = render(<ActionButton label="Confirm" onPress={press} />);
  fireEvent(screen.getByLabelText('Confirm'), 'layout', {
    nativeEvent: { layout: { width: 200, height: 80 } },
  });
  screen.rerender(<ActionButton label="Confirm" busy onPress={press} />);
  const button = screen.getByLabelText('Confirm');
  expect(button).toBeDisabled();
  expect(button.props.accessibilityState.busy).toBe(true);
  expect(StyleSheet.flatten(button.props.style).minHeight).toBe(80);
  fireEvent.press(button);
  expect(press).not.toHaveBeenCalled();
});

it('lifts each complete button and respects both motion and transparency settings', async () => {
  version('26.0');
  const read = jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  let motion!: (enabled: boolean) => void;
  let change!: (enabled: boolean) => void;
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: any, handler: any) => {
    if (event === 'reduceTransparencyChanged') change = handler;
    if (event === 'reduceMotionChanged') motion = handler;
    return { remove: jest.fn() };
  }) as unknown as typeof AccessibilityInfo.addEventListener);
  const screen = render(
    <>
      <ActionButton label="Pay" onPress={jest.fn()} />
      <ActionButton label="Cancel" secondary onPress={jest.fn()} />
    </>
  );
  await act(async () => {});
  for (const label of ['Pay', 'Cancel']) {
    fireEvent(screen.getByLabelText(label), 'layout', {
      nativeEvent: { layout: { width: 320, height: 56 } },
    });
  }
  expect(read).toHaveBeenCalledTimes(1);
  expect(
    screen.getAllByTestId('glass', { includeHiddenElements: true }).map((node) => node.props.variant)
  ).toEqual(['regular', 'clear']);
  const layers = screen.getAllByTestId('glass', { includeHiddenElements: true });
  for (const layer of layers) {
    expect(layer.props.interactive).toBe(false);
    expect(
      screen
        .getByLabelText(layer.props.variant === 'regular' ? 'Pay' : 'Cancel')
        .findByProps({ accessibilityElementsHidden: true }).props.style
    ).toMatchObject({ overflow: 'hidden', borderRadius: 16 });
  }
  const timing = jest.spyOn(Animated, 'timing');
  for (const label of ['Pay', 'Cancel']) {
    const button = screen.getByLabelText(label);
    expect(button).toHaveStyle({ transform: [{ scale: 1 }] });
    fireEvent(button, 'pressIn');
    expect(timing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 1.025, useNativeDriver: true })
    );
    fireEvent(button, 'pressOut');
    expect(timing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 1, useNativeDriver: true })
    );
    timing.mockClear();
  }
  act(() => motion(true));
  expect(screen.getAllByTestId('glass', { includeHiddenElements: true })).toHaveLength(2);
  expect(StyleSheet.flatten(screen.getByLabelText('Pay').props.style).transform).toBeUndefined();
  act(() => change(true));
  expect(screen.queryByTestId('glass', { includeHiddenElements: true })).toBeNull();
  expect(screen.getByLabelText('Pay')).toBeEnabled();
});

it.each([false, true])('uses a monochrome field alert without changing Bitcoin orange (dark %s)', (dark) => {
  mockDark = dark;
  const theme = dark ? DARK_THEME : LIGHT_THEME;
  expect(theme.colors.bitcoin).toBe('#F7931A');
  expect(theme.colors.error).toBe(theme.colors.primary);
  const screen = render(<FieldError message="Check the amount" />);
  expect(screen.getByRole('alert')).toHaveStyle({ color: theme.colors.primary });
});
