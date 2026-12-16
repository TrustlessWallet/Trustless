import React from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { StyledInput } from '../../components/StyledInput';
import { DARK_THEME, LIGHT_THEME } from '../../constants/theme';

let mockDark = false;
jest.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({
    theme: require('../../constants/theme')[mockDark ? 'DARK_THEME' : 'LIGHT_THEME'],
    isDark: mockDark,
  }),
}));

beforeEach(() => {
  jest.useFakeTimers();
  const timing = Animated.timing;
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) =>
    timing(value, { ...config, useNativeDriver: false })
  );
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  mockDark = false;
});

it.each([false, true])('animates the outer border to Bitcoin orange and back (dark %s)', dark => {
  mockDark = dark;
  const { colors } = dark ? DARK_THEME : LIGHT_THEME;
  const onPress = jest.fn();
  const screen = render(
    <StyledInput
      testID="field"
      style={{ backgroundColor: colors.background }}
      rightElement={<Pressable testID="accessory" onPress={onPress} />}
    />
  );
  const field = screen.getByTestId('field');
  const border = () => StyleSheet.flatten(screen.UNSAFE_getAllByType(View)[0].props.style).borderColor;
  const idle = border();
  fireEvent(field, 'focus');
  act(() => jest.advanceTimersByTime(200));
  expect(border()).toBe('rgba(247, 147, 26, 1)');
  fireEvent.press(screen.getByTestId('accessory'));
  expect(onPress).toHaveBeenCalledTimes(1);
  fireEvent(field, 'blur');
  act(() => jest.advanceTimersByTime(200));
  expect(border()).toBe(idle);
});
