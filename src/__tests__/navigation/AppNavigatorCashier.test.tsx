import React from 'react';
import { AppState } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import AppNavigator from '../../navigation/AppNavigator';
import { beginNativeStorePrompt, isNativeStorePromptActive } from '../../services/nativeStorePrompt';
import { useWallet } from '../../contexts/WalletContext';
import { useWalletMode } from '../../contexts/WalletModeContext';

let mockPromptActive = false;
const mockRoutes: string[] = [];
const mockContainers: { initialState?: unknown }[] = [];
const mockNavigators: { initialRouteName?: string }[] = [];
let mockDark = false;
let mockScreenOptions: unknown;
const mockLiquidityForms = new Map<string, unknown>();
const mockSmallSheets = new Map<string, unknown>();
jest.mock('../../screens/ManageLiquidityScreen', () => () => null);
let mockAuthOptions: any;
const mockNavRef = { getRootState: jest.fn(() => ({ routes: [{ name: 'MainTabs' }], index: 0 })), isReady: jest.fn(() => true), getCurrentRoute: jest.fn(() => ({ name: 'Terminal' })), navigate: jest.fn(), canGoBack: jest.fn(() => false), goBack: jest.fn() };

jest.mock('../../contexts/WalletContext', () => ({ useWallet: jest.fn() }));
jest.mock('../../contexts/WalletModeContext', () => ({ useWalletMode: jest.fn() }));
jest.mock('../../contexts/ThemeContext', () => ({ useTheme: () => {
  const { LIGHT_THEME, DARK_THEME } = require('../../constants/theme');
  return { theme: mockDark ? DARK_THEME : LIGHT_THEME, isDark: mockDark };
} }));
jest.mock('../../navigation/TerminalNavigation', () => ({ CashierTerminalRoot: () => null, MainRoot: () => null, TerminalRoute: () => null }));
jest.mock('../../services/nfc', () => ({ get_is_nfc_scanning: () => false, finish_nfc_scanning: jest.fn() }));
jest.mock('../../services/authState', () => ({ get_biometric_prompt_shown: () => mockPromptActive, set_biometric_prompt_shown: jest.fn() }));
jest.mock('../../screens/ExportPSBTScreen', () => () => null);
jest.mock('../../screens/ImportPSBTScreen', () => () => null);
jest.mock('../../screens/QRScannerScreen', () => () => null);
jest.mock('../../screens/BackupIntroScreen', () => () => null);
jest.mock('../../screens/ShowMnemonicScreen', () => () => null);
jest.mock('../../screens/ShowMnemonicQRScreen', () => () => null);
jest.mock('../../screens/VerifyMnemonicScreen', () => () => null);
jest.mock('../../screens/RecoverWalletScreen', () => () => null);
jest.mock('../../screens/ImportWatchOnlyScreen', () => () => null);
jest.mock('../../screens/ReceiveScreen', () => () => null);
jest.mock('../../screens/SendScreen', () => () => null);
jest.mock('../../screens/TransactionConfirmScreen', () => () => null);
jest.mock('../../screens/TransactionSuccessScreen', () => () => null);
jest.mock('../../screens/TransactionDetailsScreen', () => () => null);
jest.mock('../../screens/WalletSwitcherScreen', () => () => null);
jest.mock('../../screens/WalletOptionsScreen', () => () => null);
jest.mock('../../screens/ShowPublicKeyScreen', () => () => null);
jest.mock('../../screens/AddWalletOptionsScreen', () => () => null);
jest.mock('../../screens/BackupDisclaimerScreen', () => () => null);
jest.mock('../../screens/AddressBookScreen', () => () => null);
jest.mock('../../screens/AddSavedAddressScreen', () => () => null);
jest.mock('../../screens/BalanceDetailScreen', () => () => null);
jest.mock('../../screens/CoinControlScreen', () => () => null);
jest.mock('../../screens/AuthCheckScreen', () => () => null);
jest.mock('../../screens/OnboardingWelcomeScreen', () => () => null);
jest.mock('../../screens/OnboardingWalletScreen', () => () => null);
jest.mock('../../screens/AddressDetailsScreen', () => () => null);
jest.mock('../../screens/PrivacyPolicyScreen', () => () => null);
jest.mock('../../screens/TermsConditionsScreen', () => () => null);
jest.mock('../../screens/SupportScreen', () => () => null);
jest.mock('../../screens/LightningTopUpScreen', () => ({ LightningTopUpScreen: () => null }));
jest.mock('../../screens/UnilateralExitScreen', () => ({ UnilateralExitScreen: () => null }));
jest.mock('../../screens/WithdrawToOnchainScreen', () => ({ WithdrawToOnchainScreen: () => null }));
jest.mock('../../screens/TransactionHistoryScreen', () => () => null);
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'),
  NavigationContainer: ({ children, onReady, initialState }: { children: React.ReactNode; onReady?: () => void; initialState?: unknown }) => {
    const React = require('react');
    React.useEffect(() => { onReady?.(); }, [onReady]);
    mockContainers.push({ initialState });
    return React.createElement(React.Fragment, null, children);
  },
  useNavigationContainerRef: () => mockNavRef,
  DefaultTheme: { fonts: {} },
  useIsFocused: () => true,
  useNavigation: () => mockNavRef,
}));
jest.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({
    Navigator: ({ children, initialRouteName, screenOptions }: { children: React.ReactNode; initialRouteName?: string; screenOptions: unknown }) => {
      mockScreenOptions = screenOptions;
      const React = require('react');
      mockRoutes.length = 0;
      mockNavigators.push({ initialRouteName });
      return React.createElement(React.Fragment, null, children);
    },
    Screen: ({ name, options }: { name: string; options: unknown }) => {
      if (['WalletSetupSuccess', 'ManageLiquidity', 'AddWalletOptions', 'BackupDisclaimer'].includes(name)) mockSmallSheets.set(name, options);
      if (['LightningTopUp', 'WithdrawToOnchain'].includes(name)) {
        mockLiquidityForms.set(name, typeof options === 'function' ? options({ route: { name }, navigation: mockNavRef }) : options);
      }
      if (name === 'AuthCheck') mockAuthOptions = options;
      mockRoutes.push(name);
      return null;
    },
    Group: ({ children }: { children: React.ReactNode }) => require('react').createElement(require('react').Fragment, null, children),
  }),
}));
jest.mock('expo-local-authentication', () => ({ isEnrolledAsync: jest.fn(async () => false) }));
jest.mock('../../components/GlassView', () => ({ GlassView: () => null }));
jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

beforeEach(async () => {
  jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }));
  mockDark = false;
  mockSmallSheets.clear();
  mockLiquidityForms.clear();
  mockPromptActive = false;
  await AsyncStorage.clear();
  await AsyncStorage.setItem('@hasCompletedOnboarding', 'true');
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  mockRoutes.length = 0;
  mockContainers.length = 0;
  mockNavigators.length = 0;
  mockNavRef.navigate.mockClear();
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(false);
  (useWallet as jest.Mock).mockReturnValue({ wallets: [{ id: 'shop' }], loading: false });
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'locked', cashierUnlockRevision: 0 });
});

it('registers only Terminal and privacy while locked, then resets to the normal root after owner unlock', async () => {
  await AsyncStorage.setItem('@biometricsEnabled', 'true');
  await AsyncStorage.setItem('@autoLockTime', '0');
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(true);
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockRoutes).toEqual(['Terminal', 'PrivacyOverlay']));
  expect(mockNavigators.at(-1)?.initialRouteName).toBe('Terminal');
  expect(mockContainers.at(-1)?.initialState).toBeUndefined();
  expect(mockRoutes).not.toContain('MainTabs');
  expect(mockRoutes).not.toContain('Send');
  expect(mockRoutes).not.toContain('AuthCheck');

  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 1 });
  await act(async () => { view.rerender(<AppNavigator />); });
  expect(mockRoutes).toContain('MainTabs');
  expect(mockRoutes).toContain('Send');
  expect(mockNavigators.at(-1)?.initialRouteName).toBe('MainTabs');
  expect(mockContainers.at(-1)?.initialState).toBeUndefined();
  expect(mockNavRef.navigate).not.toHaveBeenCalledWith('AuthCheck');
});

it('starts directly in Terminal after an authenticated Settings unlock targeting Terminal', async () => {
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockRoutes).toEqual(['Terminal', 'PrivacyOverlay']));
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 1, cashierUnlockDestination: 'terminal' });
  await act(async () => { view.rerender(<AppNavigator />); });
  expect(mockNavigators.at(-1)?.initialRouteName).toBe('Terminal');
  expect(mockContainers.at(-1)?.initialState).toBeUndefined();
  expect(mockNavRef.navigate).not.toHaveBeenCalledWith('AuthCheck');
});

it('preserves ordinary app authentication after an unauthenticated recovery retry finds no lock', async () => {
  await AsyncStorage.setItem('@hasCompletedOnboarding', 'true');
  await AsyncStorage.setItem('@biometricsEnabled', 'true');
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(true);
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'recovery', cashierUnlockRevision: 0 });
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockRoutes).toEqual(['Terminal', 'PrivacyOverlay']));
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  await act(async () => { view.rerender(<AppNavigator />); });
  expect(mockNavigators.at(-1)?.initialRouteName).toBe('AuthCheck');
  expect(mockRoutes).toContain('AuthCheck');
  expect(mockAuthOptions).toMatchObject({ gestureEnabled: false, presentation: 'fullScreenModal', headerShown: false });
});

it('does not route a cashier session to generic AuthCheck on resume', async () => {
  await AsyncStorage.setItem('@biometricsEnabled', 'true');
  await AsyncStorage.setItem('@autoLockTime', '0');
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(true);
  let change!: (state: string) => void;
  const appState = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    change = listener as (state: string) => void;
    return { remove: jest.fn() } as any;
  });
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockRoutes).toEqual(['Terminal', 'PrivacyOverlay']));
  await act(async () => { change('background'); });
  await act(async () => { change('active'); });
  expect(mockNavRef.navigate).not.toHaveBeenCalledWith('AuthCheck');
  view.unmount();
  appState.mockRestore();
});

it('records real backgrounding and checks app lock even while a prompt flag is set', async () => {
  await AsyncStorage.multiSet([['@hasCompletedOnboarding','true'], ['@biometricsEnabled','true'], ['@autoLockTime','0']]);
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(true);
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  let change!: (state: string) => void;
  const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => { change = callback as any; return { remove: jest.fn() } as any; });
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockRoutes).toContain('AuthCheck'));
  mockNavRef.navigate.mockClear();
  mockPromptActive = true;
  await act(async () => { await change('background'); });
  expect(await AsyncStorage.getItem('@lastActiveTime')).not.toBeNull();
  await act(async () => { await change('active'); });
  expect(mockNavRef.navigate).toHaveBeenCalledWith('AuthCheck');

  // Cancelling the system prompt can be followed by another background cycle.
  // Removing the temporary privacy cover must reveal the same lock.
  mockNavRef.navigate.mockClear();
  mockNavRef.getRootState.mockReturnValueOnce({
    routes: [{ name: 'MainTabs' }, { name: 'AuthCheck' }, { name: 'PrivacyOverlay' }], index: 2,
  });
  await act(async () => { await change('background'); });
  await act(async () => { await change('active'); });
  expect(mockNavRef.navigate).not.toHaveBeenCalledWith('AuthCheck');
  view.unmount(); listener.mockRestore();
});

it('does not treat a transient system biometric inactive event as a full background return', async () => {
  await AsyncStorage.multiSet([['@hasCompletedOnboarding','true'], ['@biometricsEnabled','true'], ['@autoLockTime','0']]);
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(true);
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  let change!: (state: string) => void;
  const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => { change = callback as any; return { remove: jest.fn() } as any; });
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockRoutes).toContain('AuthCheck'));
  mockNavRef.navigate.mockClear();
  mockPromptActive = true;
  await act(async () => { await change('inactive'); });
  mockPromptActive = false;
  await act(async () => { await change('active'); });
  expect(mockNavRef.navigate).not.toHaveBeenCalledWith('AuthCheck');
  view.unmount(); listener.mockRestore();
});

it('does not leave a privacy cover behind after duplicate active events following cashier unlock', async () => {
  let change!: (state: string) => void;
  const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => {
    change = callback as any; return { remove: jest.fn() } as any;
  });
  const view = render(<AppNavigator />);
  try {
    await waitFor(() => expect(mockRoutes).toEqual(['Terminal', 'PrivacyOverlay']));
    mockPromptActive = true;
    await act(async () => { await change('inactive'); });
    (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 1, cashierUnlockDestination: 'wallet' });
    await act(async () => { view.rerender(<AppNavigator />); await change('active'); });
    mockPromptActive = false;
    mockNavRef.navigate.mockClear();
    await act(async () => { await change('active'); });
    expect(mockNavRef.navigate).not.toHaveBeenCalledWith('PrivacyOverlay');
    expect(mockNavRef.navigate).not.toHaveBeenCalledWith('AuthCheck');
  } finally { view.unmount(); listener.mockRestore(); }
});

for (const releaseBeforeResume of [true, false]) {
  it(`keeps a native store inactive transition private without navigation when ${releaseBeforeResume ? 'the result precedes active' : 'active precedes the result'}`, async () => {
    await AsyncStorage.multiSet([['@hasCompletedOnboarding','true'], ['@biometricsEnabled','true'], ['@autoLockTime','0']]);
    (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(true);
    (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
    let change!: (state: string) => void;
    const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => { change = callback as any; return { remove: jest.fn() } as any; });
    const view = render(<AppNavigator />);
    const endPrompt = beginNativeStorePrompt();
    try {
      await waitFor(() => expect(mockRoutes).toContain('AuthCheck'));
      mockNavRef.navigate.mockClear();
      await act(async () => { await change('inactive'); });
      expect(mockNavRef.navigate).not.toHaveBeenCalledWith('PrivacyOverlay');
      if (releaseBeforeResume) { endPrompt(); expect(isNativeStorePromptActive()).toBe(false); }
      await act(async () => { await change('active'); });
      if (!releaseBeforeResume) endPrompt();
      expect(mockNavRef.navigate).not.toHaveBeenCalledWith('PrivacyOverlay');
      expect(mockNavRef.navigate).not.toHaveBeenCalledWith('AuthCheck');
      expect(await AsyncStorage.getItem('@lastActiveTime')).toBeNull();
    } finally { endPrompt(); view.unmount(); listener.mockRestore(); }
  });
}

it('still covers and reauthenticates after a true background transition during a store prompt', async () => {
  await AsyncStorage.multiSet([['@hasCompletedOnboarding','true'], ['@biometricsEnabled','true'], ['@autoLockTime','0']]);
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(true);
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  let change!: (state: string) => void;
  const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => { change = callback as any; return { remove: jest.fn() } as any; });
  const view = render(<AppNavigator />);
  const endPrompt = beginNativeStorePrompt();
  try {
    await waitFor(() => expect(mockRoutes).toContain('AuthCheck'));
    mockNavRef.navigate.mockClear();
    await act(async () => { await change('inactive'); });
    expect(mockNavRef.navigate).not.toHaveBeenCalledWith('PrivacyOverlay');
    await act(async () => { await change('background'); });
    expect(mockNavRef.navigate).toHaveBeenCalledWith('PrivacyOverlay');
    expect(await AsyncStorage.getItem('@lastActiveTime')).not.toBeNull();
    mockNavRef.getCurrentRoute.mockReturnValue({ name: 'PrivacyOverlay' });
    mockNavRef.canGoBack.mockReturnValue(true);
    mockNavRef.goBack.mockClear();
    await act(async () => { await change('inactive'); view.rerender(<AppNavigator />); });
    expect(mockNavRef.goBack).not.toHaveBeenCalled();
    mockNavRef.getCurrentRoute.mockReturnValue({ name: 'Terminal' });
    mockNavRef.canGoBack.mockReturnValue(false);
    expect(isNativeStorePromptActive()).toBe(true);
    await act(async () => { await change('active'); });
    expect(mockNavRef.navigate).toHaveBeenCalledWith('AuthCheck');
    endPrompt();
  } finally { endPrompt(); view.unmount(); listener.mockRestore(); }
});

it('puts the wallet route behind the two onboarding sheets', async () => {
  await AsyncStorage.removeItem('@hasCompletedOnboarding');
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  (useWallet as jest.Mock).mockReturnValue({ wallets: [], loading: true });
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockContainers.at(-1)?.initialState).toMatchObject({ index: 2, routes: [{ name: 'MainTabs', params: { onboarding: true } }, { name: 'OnboardingWallet' }, { name: 'OnboardingWelcome' }] }));
  (useWallet as jest.Mock).mockReturnValue({ wallets: [{ id: 'automatic' }], loading: false });
  view.rerender(<AppNavigator />);
  expect(mockContainers.at(-1)?.initialState).toMatchObject({ index: 2 });
});
it('keeps navigation mounted while the first wallet starts loading after onboarding', async () => {
  await AsyncStorage.removeItem('@hasCompletedOnboarding');
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  (useWallet as jest.Mock).mockReturnValue({ wallets: [], loading: false });
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockContainers.at(-1)?.initialState).toMatchObject({ index: 2 }));
  await AsyncStorage.setItem('@hasCompletedOnboarding', 'wallet-pending');
  (useWallet as jest.Mock).mockReturnValue({ wallets: [], loading: true });
  view.rerender(<AppNavigator />);
  expect(mockContainers.at(-1)?.initialState).toMatchObject({ index: 2 });
});
it('opens navigation before the wallet finishes loading on later launches', async () => {
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  (useWallet as jest.Mock).mockReturnValue({ wallets: [], loading: true });
  const onBootReady = jest.fn();
  render(<AppNavigator onBootReady={onBootReady} />);
  await waitFor(() => expect(onBootReady).toHaveBeenCalled());
  expect(mockContainers.at(-1)?.initialState).toBeUndefined();
});

it('starts biometric authentication while wallet loading is pending and avoids a duplicate prompt', async () => {
  await AsyncStorage.multiSet([['@biometricsEnabled', 'true'], ['@autoLockTime', '0']]);
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValue(true);
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  (useWallet as jest.Mock).mockReturnValue({ wallets: [], loading: true });
  const view = render(<AppNavigator />);
  await waitFor(() => expect(mockNavigators.at(-1)?.initialRouteName).toBe('AuthCheck'));
  (useWallet as jest.Mock).mockReturnValue({ wallets: [{ id: 'automatic' }], loading: false });
  await act(async () => view.rerender(<AppNavigator />));
  expect(mockNavRef.navigate).not.toHaveBeenCalledWith('AuthCheck');
});

it.each([false, true])('uses the small sheet background for every content-sized route (dark = %s)', async dark => {
  mockDark = dark;
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  render(<AppNavigator />);
  await waitFor(() => expect(mockSmallSheets.size).toBe(4));
  expect(mockScreenOptions).toMatchObject({
    contentStyle: { backgroundColor: dark ? '#000000' : '#FFFFFF' },
    headerStyle: { backgroundColor: dark ? '#1C1C1E' : '#FFFFFF' },
  });
  for (const options of mockSmallSheets.values()) {
    expect(options).toMatchObject({ sheetAllowedDetents: 'fitToContents' });
    expect(options).not.toHaveProperty('contentStyle');
    expect(options).not.toHaveProperty('sheetCornerRadius');
  }
});

it('gives both iOS liquidity forms a fixed viewport for native keyboard scrolling', async () => {
  (useWalletMode as jest.Mock).mockReturnValue({ cashierState: 'off', cashierUnlockRevision: 0 });
  render(<AppNavigator />);
  await waitFor(() => expect(mockLiquidityForms.size).toBe(2));
  for (const options of mockLiquidityForms.values()) {
    expect(options).toMatchObject({ presentation: 'modal', headerRight: expect.any(Function) });
  }
});
