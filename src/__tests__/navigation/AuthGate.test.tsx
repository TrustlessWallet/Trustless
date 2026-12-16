import React from 'react';
import { AppState, Text } from 'react-native';
import {
  createNavigationContainerRef,
  createNavigatorFactory,
  NavigationContainer,
  StackActions,
  StackRouter,
  useNavigationBuilder,
} from '@react-navigation/native';
import { act, fireEvent, render } from '@testing-library/react-native';
import AuthCheckScreen from '../../screens/AuthCheckScreen';
import { authenticate_session } from '../../services/authState';

jest.mock('../../services/authState', () => ({
  authenticate_session: jest.fn(),
  begin_biometric_prompt: () => jest.fn(),
}));
jest.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: require('../../constants/theme').LIGHT_THEME, isDark: false }),
}));
jest.mock('../../components/AppNotice', () => ({
  useAppNotice: () => ({ show: jest.fn(), dismiss: jest.fn(), pill: null }),
}));
jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

// Exercise real beforeRemove events and stack actions without native transitions.
function TestStack({ children }: { children: React.ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { children });
  return <NavigationContent>{descriptors[state.routes[state.index].key].render()}</NavigationContent>;
}
const Stack = createNavigatorFactory(TestStack)();
const Wallet = () => <Text>Wallet contents</Text>;
const Cover = () => null;
const authenticate = jest.mocked(authenticate_session);

function mountLock(cold = false) {
  const ref = createNavigationContainerRef<import('../../types').RootStackParamList>();
  const routes = cold
    ? [{ name: 'AuthCheck' }]
    : [{ name: 'MainTabs' }, { name: 'PrivacyOverlay' }, { name: 'AuthCheck' }];
  const screen = render(
    <NavigationContainer ref={ref} initialState={{ routes, index: routes.length - 1 }}>
      <Stack.Navigator>
        <Stack.Screen name="MainTabs" component={Wallet} />
        <Stack.Screen name="PrivacyOverlay" component={Cover} />
        <Stack.Screen name="AuthCheck" component={AuthCheckScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
  return { ref, screen };
}

beforeEach(() => {
  jest.useFakeTimers();
  authenticate.mockReset();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('keeps the lock after cancellation and only returns to the wallet after a successful retry', async () => {
  authenticate.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { ref, screen } = mountLock();
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  expect(authenticate).toHaveBeenCalledTimes(1);
  act(() => ref.goBack());
  act(() => ref.dispatch(StackActions.pop(2)));
  act(() => ref.resetRoot({ routes: [{ name: 'MainTabs' }], index: 0 }));
  expect(ref.getCurrentRoute()?.name).toBe('AuthCheck');
  expect(screen.queryByText('Wallet contents')).toBeNull();
  await act(async () => {
    fireEvent.press(screen.getByText('Authenticate'));
  });
  expect(ref.getRootState()?.routes.map((route) => route.name)).toEqual(['MainTabs']);
  expect(screen.getByText('Wallet contents')).toBeTruthy();
});

it('blocks replacement on cold start until authentication succeeds', async () => {
  authenticate.mockResolvedValueOnce(true);
  const { ref, screen } = mountLock(true);
  act(() => ref.dispatch(StackActions.replace('MainTabs')));
  expect(ref.getCurrentRoute()?.name).toBe('AuthCheck');
  await act(async () => {
    fireEvent.press(screen.getByText('Authenticate'));
  });
  expect(ref.getCurrentRoute()?.name).toBe('MainTabs');
});

it('discards a pending success after backgrounding', async () => {
  let finish!: (ok: boolean) => void;
  authenticate.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const listener = jest.spyOn(AppState, 'addEventListener');
  const { ref, screen } = mountLock();
  fireEvent.press(screen.getByText('Authenticate'));
  const listeners = listener.mock.calls.filter(([event]) => event === 'change');
  expect(listeners.length).toBeGreaterThan(0);
  act(() => {
    for (const [, handler] of listeners) (handler as (state: string) => void)('background');
  });
  await act(async () => finish(true));
  act(() => ref.goBack());
  expect(ref.getCurrentRoute()?.name).toBe('AuthCheck');
});
