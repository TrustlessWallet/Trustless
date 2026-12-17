import React from 'react';
import { Platform, StyleSheet, TouchableOpacity } from 'react-native';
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

it.each([false, true])('uses a solid, readable primary action and a clear secondary action (dark %s)', (dark) => {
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

it.each([false, true])('uses opacity feedback without a glass layer on iOS 26 (dark %s)', dark => {
  version('26.0');
  mockDark = dark;
  const screen = render(
    <>
      <ActionButton label="Pay" onPress={jest.fn()} />
      <ActionButton label="Review" disabled onPress={jest.fn()} />
      <ActionButton label="Cancel" secondary onPress={jest.fn()} />
    </>
  );
  const buttons = screen.UNSAFE_getAllByType(TouchableOpacity);
  expect(buttons).toHaveLength(3);
  for (const button of buttons) {
    act(() => button.props.onLayout({ nativeEvent: { layout: { width: 320, height: 56 } } }));
    expect(button.props.activeOpacity).toBe(0.78);
    expect(StyleSheet.flatten(button.props.style).transform).toBeUndefined();
  }
  expect(screen.queryByTestId('glass', { includeHiddenElements: true })).toBeNull();
  expect(screen.getByLabelText('Review')).toBeDisabled();
  expect(screen.getByLabelText('Cancel')).toHaveStyle({ backgroundColor: 'transparent' });
});

it.each([false, true])('uses a monochrome field alert without changing Bitcoin orange (dark %s)', (dark) => {
  mockDark = dark;
  const theme = dark ? DARK_THEME : LIGHT_THEME;
  expect(theme.colors.bitcoin).toBe('#F7931A');
  expect(theme.colors.error).toBe(theme.colors.primary);
  const screen = render(<FieldError message="Check the amount" />);
  expect(screen.getByRole('alert')).toHaveStyle({ color: theme.colors.primary });
});
