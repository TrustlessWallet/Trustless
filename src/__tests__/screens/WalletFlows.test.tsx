import React from 'react';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRoute } from '@react-navigation/native';
import { Linking } from 'react-native';
import ImportPSBTScreen from '../../screens/ImportPSBTScreen';
import { Psbt, payments } from 'bitcoinjs-lib';
import { BIP32Factory } from 'bip32';
import * as ecc from '@bitcoinerlab/secp256k1';
import { CameraView, useCameraPermissions } from 'expo-camera';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useBalanceVisibility } from '../../hooks/useBalanceVisibility';
import { useWallet } from '../../contexts/WalletContext';
import { useWalletUTXOs } from '../../hooks/useBalance';
import { getTransactionDetails } from '../../services/bitcoin';
import { authenticate_session } from '../../services/authState';
import { QRScannerView } from '../../screens/QRScannerScreen';
import TransactionDetailsScreen from '../../screens/TransactionDetailsScreen';
import CoinControlScreen from '../../screens/CoinControlScreen';
import AuthCheckScreen from '../../screens/AuthCheckScreen';
import AddSavedAddressScreen from '../../screens/AddSavedAddressScreen';
import WalletSwitcherScreen from '../../screens/WalletSwitcherScreen';
import SupportScreen from '../../screens/SupportScreen';
import { transactionCounterparty } from '../../constants/format';

const mockNav = { goBack: jest.fn(), navigate: jest.fn(), isFocused: jest.fn(() => true), setOptions: jest.fn() };
const mockNotice = { dismiss: jest.fn(), show: jest.fn(), pill: null };
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'),
  usePreventRemove: jest.fn(), useRoute: jest.fn(), useNavigation: () => mockNav, useIsFocused: () => mockNav.isFocused(),
}));
jest.mock('../../contexts/WalletContext', () => ({ useWallet: jest.fn() }));
jest.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: require('../../constants/theme').LIGHT_THEME, isDark: false }) }));
jest.mock('../../components/AppNotice', () => ({ useAppNotice: () => mockNotice }));
jest.mock('../../components/GlassIconButton', () => () => null);
jest.mock('../../services/authState', () => ({ authenticate_session: jest.fn(), begin_biometric_prompt: () => jest.fn() }));
jest.mock('../../services/bitcoin', () => ({ getTransactionDetails: jest.fn(), validateBitcoinAddress: (text: string) => text === 'valid' }));
jest.mock('../../hooks/useBalance', () => ({ useTipHeight: () => ({ data: 0 }), useWalletUTXOs: jest.fn(), getWalletUtxoQueryAddresses: () => [] }));
jest.mock('expo-camera', () => ({ CameraView: 'CameraView', useCameraPermissions: jest.fn() }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(), setStringAsync: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('react-native-qrcode-svg', () => () => null);

let wallet: any;
let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  wallet = { activeWallet: { id: 'a', derivedReceiveAddresses: [], derivedChangeAddresses: [] },
    getUtxoLabel: () => 'Coin', lightningTransactions: [], savedAddresses: [], addSavedAddress: jest.fn(),
    wallets: [{ id: 'a', name: 'First' }, { id: 'b', name: 'Second' }], switchWallet: jest.fn() };
  (useWallet as jest.Mock).mockImplementation(() => wallet);
  mockNav.isFocused.mockReturnValue(true);
  (useRoute as jest.Mock).mockReturnValue({ params: {} });
});
afterEach(() => { client.clear(); jest.restoreAllMocks(); jest.useRealTimers(); });

it('ignores a stale unmask response after blur and defaults to private when a read fails', async () => {
  let finish!: (value: string) => void;
  (AsyncStorage.getItem as jest.Mock).mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockRejectedValueOnce(new Error('offline'));
  const view = renderHook<boolean, { focused: boolean }>(({ focused }) => useBalanceVisibility(focused), { initialProps: { focused: true } });
  expect(view.result.current).toBe(true);
  view.rerender({ focused: false });
  view.rerender({ focused: true });
  await act(async () => finish('false'));
  expect(view.result.current).toBe(true);
});

it('does not present a failed lookup as a zero-value outgoing transaction', async () => {
  (useRoute as jest.Mock).mockReturnValue({ params: { txId: 'target' } });
  (getTransactionDetails as jest.Mock).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
    txid: 'target', type: 'receive', vin: [{}], amount: 5000, status: { confirmed: true, block_height: 200 },
  });
  const screen = render(<TransactionDetailsScreen />, { wrapper });
  fireEvent.press(await screen.findByText('Retry'));
  await screen.findByText('Confirmed');
  expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0);
  expect(screen.queryByText('0 sats')).toBeNull();
  expect(screen.queryByText('0')).toBeNull();
});

it('updates a pending Lightning snapshot from live wallet history', async () => {
  const tx = { paymentHash: 'hash', type: 'send', status: 'pending', paymentTime: 100, amountMsat: 10000, feeMsat: 1500 };
  (useRoute as jest.Mock).mockReturnValue({ params: { transaction: tx } });
  const screen = render(<TransactionDetailsScreen />, { wrapper });
  expect(await screen.findByText('Pending')).toBeTruthy();
  wallet.lightningTransactions = [{ ...tx, status: 'complete' }];
  screen.rerender(<TransactionDetailsScreen />);
  expect(screen.getByText('Completed')).toBeTruthy();
  expect(screen.getByText('1.5 sats')).toBeTruthy();
  expect(getTransactionDetails).not.toHaveBeenCalled();
});

it('distinguishes missing inputs from multiple counterparties and deduplicates addresses', () => {
  const from = (values: string[]) => transactionCounterparty({ type: 'receive', vin: values.map(scriptpubkey_address => ({ prevout: { scriptpubkey_address } })) } as any, new Set(['mine']));
  expect(from([])).toBe('Unknown');
  expect(from(['mine', 'one', 'one'])).toBe('one');
  expect(from(['one', 'two'])).toBe('Multiple addresses');
});

it('removes a spent coin from the selection when the list refreshes', async () => {
  const onSelect = jest.fn();
  (useRoute as jest.Mock).mockReturnValue({ params: { targetAmount: 100, onSelect } });
  const coins = { data: [{ txid: 'tx', vout: 0, value: 500, address: 'bc1' }], refetch: jest.fn() };
  (useWalletUTXOs as jest.Mock).mockReturnValue(coins);
  const screen = render(<CoinControlScreen />);
  fireEvent.press(await screen.findByText('Coin'));
  expect(screen.getByText('Use selected coins')).toBeEnabled();
  (useWalletUTXOs as jest.Mock).mockReturnValue({ ...coins, data: [], isError: true });
  screen.rerender(<CoinControlScreen />);
  expect(screen.getByText('Use selected coins')).toBeDisabled();
  expect(screen.queryByText('No spendable coins found.')).toBeNull();
  fireEvent.press(screen.getByText(/Tap to retry/));
  expect(coins.refetch).toHaveBeenCalledTimes(1);
});

it('does not replace newly typed input with a late paste and saves only once', async () => {
  let finish!: (value: string) => void;
  (Clipboard.getStringAsync as jest.Mock).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const screen = render(<AddSavedAddressScreen />);
  fireEvent.press(screen.getByLabelText('Paste Bitcoin address'));
  fireEvent.changeText(screen.getByPlaceholderText('Enter a Bitcoin address'), 'valid');
  await act(async () => finish('old'));
  expect(screen.getByDisplayValue('valid')).toBeTruthy();
  const button = screen.getByText('Add address');
  await act(async () => { fireEvent.press(button); fireEvent.press(button); });
  expect(wallet.addSavedAddress).toHaveBeenCalledTimes(1);
});

it('a late wallet switch does not close another sheet', async () => {
  let finish!: () => void;
  wallet.switchWallet.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const screen = render(<WalletSwitcherScreen />);
  fireEvent.press(screen.getByText('Second'));
  mockNav.isFocused.mockReturnValue(false);
  await act(async () => finish());
  expect(mockNav.goBack).not.toHaveBeenCalled();
});

it('cancels the delayed automatic prompt after a manual authentication tap', async () => {
  jest.useFakeTimers();
  (authenticate_session as jest.Mock).mockResolvedValue(false);
  const screen = render(<AuthCheckScreen />);
  await act(async () => { fireEvent.press(screen.getByText('Authenticate')); });
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(authenticate_session).toHaveBeenCalledTimes(1);
  expect(mockNotice.show).toHaveBeenCalled();
});

it('offers Settings instead of requesting permanently denied camera access again', async () => {
  const request = jest.fn();
  (useCameraPermissions as jest.Mock).mockReturnValue([{ status: 'denied', granted: false, canAskAgain: false }, request, jest.fn()]);
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  const screen = render(<QRScannerView onClose={jest.fn()} onScanSuccess={jest.fn()} />);
  await act(async () => { fireEvent.press(screen.getByText('Open settings')); });
  expect(open).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
});

it('asks for camera access only once across repeated permission updates', async () => {
  const request = jest.fn().mockResolvedValue({});
  (useCameraPermissions as jest.Mock).mockImplementation(() => [{ status: 'undetermined', granted: false, canAskAgain: true }, request]);
  const screen = render(<QRScannerView onClose={jest.fn()} onScanSuccess={jest.fn()} />);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  screen.rerender(<QRScannerView onClose={jest.fn()} onScanSuccess={jest.fn()} />);
  expect(request).toHaveBeenCalledTimes(1);
});

it('does not show Copied for a different donation method', async () => {
  let finish!: () => void;
  (Clipboard.setStringAsync as jest.Mock).mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const screen = render(<SupportScreen />);
  fireEvent.press(screen.getByLabelText('Copy donation address'));
  fireEvent.press(screen.getByText('Lightning'));
  await act(async () => finish());
  expect(screen.queryByText('Copied!')).toBeNull();
});

it('coalesces repeated invalid frames and accepts a new PSBT once per confirmation visit', () => {
  (useCameraPermissions as jest.Mock).mockReturnValue([{ status: 'granted', granted: true }, jest.fn()]);
  const signer = BIP32Factory(ecc).fromSeed(Buffer.alloc(32, 1));
  const script = payments.p2wpkh({ pubkey: signer.publicKey }).output!;
  const draft = new Psbt().addInput({ hash: '12'.repeat(32), index: 0, witnessUtxo: { script, value: 5000 } })
    .addOutput({ script, value: 4000 });
  (useRoute as jest.Mock).mockReturnValue({ params: { unsignedPsbtBase64: draft.toBase64() } });
  const screen = render(<ImportPSBTScreen />);
  const scan = screen.UNSAFE_getByType(CameraView).props.onBarcodeScanned;
  act(() => {
    for (let frame = 0; frame < 60; frame++) scan({ data: 'not a PSBT' });
  });
  expect(mockNotice.show).toHaveBeenCalledTimes(1);
  expect(mockNav.navigate).not.toHaveBeenCalled();
  act(() => {
    scan({ data: draft.toBase64() });
    scan({ data: draft.clone().setLocktime(42).signInput(0, signer).toBase64() });
  });
  expect(mockNav.navigate).not.toHaveBeenCalled();
  const data = draft.signInput(0, signer).toBase64();
  act(() => { scan({ data }); scan({ data }); });
  expect(mockNav.navigate).toHaveBeenCalledTimes(1);
  expect(mockNav.navigate).toHaveBeenCalledWith('TransactionConfirm', expect.objectContaining({ isImported: true }));
  mockNav.isFocused.mockReturnValue(false);
  screen.rerender(<ImportPSBTScreen />);
  expect(screen.UNSAFE_queryByType(CameraView)).toBeNull();
  mockNav.isFocused.mockReturnValue(true);
  screen.rerender(<ImportPSBTScreen />);
  act(() => screen.UNSAFE_getByType(CameraView).props.onBarcodeScanned({ data }));
  expect(mockNav.navigate).toHaveBeenCalledTimes(2);
  screen.unmount();
});
