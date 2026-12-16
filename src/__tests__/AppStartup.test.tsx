import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import App from '../../App';
import { initDatabase } from '../services/database';
import { onNetworkChange, setNetwork } from '../constants/network';

const mockUnsubscribe = jest.fn();
jest.mock('expo', () => ({ registerRootComponent: jest.fn() }));
jest.mock('expo-font', () => ({ loadAsync: async () => {} }));
jest.mock('@expo-google-fonts/space-mono', () => ({ useFonts: () => [false, new Error('font')] }));
jest.mock('@expo/vector-icons', () => ({ Feather: { font: {} } }));
jest.mock('../../shim', () => ({}));
jest.mock('../services/database', () => ({ initDatabase: jest.fn(), dbHasWallets: jest.fn() }));
jest.mock('../services/onboardingSeen', () => ({ restoreOnboardingSeen: async () => {} }));
jest.mock('../constants/network', () => ({ setNetwork: jest.fn(), onNetworkChange: jest.fn(() => mockUnsubscribe) }));
jest.mock('../components/PrivacySwitcherOverlay', () => () => null);
jest.mock('../contexts/WalletContext', () => ({ WalletProvider: ({ children }: any) => children }));
jest.mock('../contexts/TerminalProContext', () => ({ TerminalProProvider: ({ children }: any) => children }));
jest.mock('../contexts/WalletModeContext', () => ({ WalletModeProvider: ({ children }: any) => children }));
jest.mock('../navigation/AppNavigator', () => {
  const { Text } = require('react-native');
  return () => <Text>Ready</Text>;
});

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  (initDatabase as jest.Mock).mockResolvedValue(undefined);
});

it('allows recovery from a database error without starting the wallet first', async () => {
  (initDatabase as jest.Mock).mockRejectedValueOnce(new Error('database busy'));
  const screen = render(<App />);
  const button = await screen.findByText('Try again');
  expect(screen.queryByText('Ready')).toBeNull();
  expect(setNetwork).not.toHaveBeenCalled();
  fireEvent.press(button);
  await screen.findByText('Ready');
  expect(initDatabase).toHaveBeenCalledTimes(2);
  expect(onNetworkChange).toHaveBeenCalledTimes(1);
  screen.unmount();
  expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
});

it('retries network preference reads without opening a second database connection', async () => {
  await AsyncStorage.setItem('@network_preference', 'testnet');
  (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('storage busy'));
  const screen = render(<App />);
  const button = await screen.findByText('Try again');
  expect(setNetwork).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(button); });
  await screen.findByText('Ready');
  expect(initDatabase).toHaveBeenCalledTimes(1);
  expect(setNetwork).toHaveBeenCalledWith('testnet');
  expect((setNetwork as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan((onNetworkChange as jest.Mock).mock.invocationCallOrder[0]);
});
