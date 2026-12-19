import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ReceiveScreen from '../../screens/ReceiveScreen';
import { useWallet } from '../../contexts/WalletContext';

let mockFocused = true;
const mockNavigate = jest.fn();
let mockMode = 'lightning';
jest.mock('../../contexts/WalletContext', () => ({ useWallet: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate, setOptions: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: { mode: mockMode } }), useIsFocused: () => mockFocused,
}));
jest.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: true, theme: { colors: { primary: '#fff', background: '#000', muted: '#888' } } }) }));
jest.mock('@expo/vector-icons', () => ({ Feather: 'Feather' }));
jest.mock('../../components/GlassView', () => ({ GlassView: ({ children }: any) => children }));
jest.mock('../../components/StyledText', () => ({ Text: require('react-native').Text }));
jest.mock('../../components/StyledInput', () => ({ StyledInput: require('react-native').TextInput }));
jest.mock('react-native-qrcode-svg', () => {
    const { Text } = require('react-native');
    return ({ value }: any) => <Text testID="invoice-qr">{value}</Text>;
});

let wallet: any;
beforeEach(() => {
    mockFocused = true;
    mockMode = 'lightning';
    wallet = {
        activeWallet: { id: 'a', derivedReceiveAddresses: [], derivedChangeAddresses: [], derivedAddressInfoCache: [] },
        loading: false, isLightningInitialized: true, defaultLightningInvoice: '', lightningAddress: '',
        getLightningInvoice: jest.fn(async () => 'invoice-a'), retryLightning: jest.fn(),
    };
    (useWallet as jest.Mock).mockImplementation(() => wallet);
});

it('shows a retryable error instead of a fake invoice', async () => {
    wallet.getLightningInvoice.mockRejectedValueOnce(new Error('Offline'));
    const screen = render(<ReceiveScreen />);
    await waitFor(() => expect(screen.getByLabelText('Retry invoice')).toBeTruthy());
    expect(screen.queryByTestId('invoice-qr')).toBeNull();
    fireEvent.press(screen.getByLabelText('Retry invoice'));
    await waitFor(() => expect(screen.getByTestId('invoice-qr').props.children).toBe('invoice-a'));
});

it('uses the Lightning address directly and resets a custom request on wallet change', async () => {
    wallet.lightningAddress = 'alice@example.com';
    const screen = render(<ReceiveScreen />);
    expect(screen.getByTestId('invoice-qr').props.children).toBe('lightning:alice@example.com');
    expect(wallet.getLightningInvoice).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Set amount'));
    fireEvent.changeText(screen.getByPlaceholderText('0'), '123');
    fireEvent.press(screen.getByText('Save amount'));
    await waitFor(() => expect(screen.getByTestId('invoice-qr').props.children).toBe('invoice-a'));
    expect(wallet.getLightningInvoice).toHaveBeenCalledWith(123);
    wallet = { ...wallet, activeWallet: { ...wallet.activeWallet, id: 'b' }, lightningAddress: 'bob@example.com' };
    screen.rerender(<ReceiveScreen />);
    expect(screen.getByTestId('invoice-qr').props.children).toBe('lightning:bob@example.com');
    expect(wallet.getLightningInvoice).toHaveBeenCalledTimes(1);
});

it('ignores an invoice from the previous wallet', async () => {
    let finish!: (value: string) => void;
    wallet.getLightningInvoice.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const screen = render(<ReceiveScreen />);
    wallet = { ...wallet, activeWallet: { ...wallet.activeWallet, id: 'b' }, getLightningInvoice: jest.fn(async () => 'invoice-b') };
    screen.rerender(<ReceiveScreen />);
    await waitFor(() => expect(screen.getByTestId('invoice-qr').props.children).toBe('invoice-b'));
    await act(async () => { finish('old-invoice-a'); });
    expect(screen.getByTestId('invoice-qr').props.children).toBe('invoice-b');
});

it('keeps the custom amount invoice when the background default rotates', async () => {
    wallet.defaultLightningInvoice = 'default-a';
    wallet.getLightningInvoice.mockResolvedValue('custom-123');
    const screen = render(<ReceiveScreen />);
    fireEvent.press(screen.getByText('Set amount'));
    fireEvent.changeText(screen.getByPlaceholderText('0'), '123');
    fireEvent.press(screen.getByText('Save amount'));
    await waitFor(() => expect(screen.getByTestId('invoice-qr').props.children).toBe('custom-123'));
    wallet = { ...wallet, defaultLightningInvoice: 'default-new' };
    screen.rerender(<ReceiveScreen />);
    expect(screen.getByTestId('invoice-qr').props.children).toBe('custom-123');
    expect(wallet.getLightningInvoice).toHaveBeenCalledTimes(1);
    expect(wallet.getLightningInvoice).toHaveBeenCalledWith(123);
});

it('does not silently truncate fractional sats when creating an invoice', async () => {
    wallet.defaultLightningInvoice = 'default';
    const screen = render(<ReceiveScreen />);
    fireEvent.press(await screen.findByText('Set amount'));
    fireEvent.changeText(screen.getByPlaceholderText('0'), '123.9');
    expect(screen.getByText('Save amount')).toBeDisabled();
    expect(wallet.getLightningInvoice).not.toHaveBeenCalled();
});

function receivePool(count: number, used = 0) {
    mockMode = 'onchain';
    const addresses = Array.from({ length: count }, (_, index) => ({ index, address: `address-${index}` }));
    wallet.activeWallet = {
        ...wallet.activeWallet,
        derivedReceiveAddresses: addresses,
        derivedAddressInfoCache: addresses.map(item => ({ ...item, balance: 0, tx_count: Number(item.index < used) })),
    };
}

it('keeps the used balance visible under Address Details and refreshes privacy on return', async () => {
    receivePool(21, 1);
    wallet.activeWallet.derivedAddressInfoCache[0].balance = 12345;
    const read = AsyncStorage.getItem as jest.Mock;
    read.mockResolvedValueOnce('false');
    const screen = render(<ReceiveScreen />);
    await screen.findByText(/0\.00012345/);
    fireEvent.press(screen.getByText('Address 0'));
    expect(mockNavigate).toHaveBeenCalledWith('AddressDetails', { address: 'address-0' });
    mockFocused = false;
    screen.rerender(<ReceiveScreen />);
    expect(screen.getByText(/0\.00012345/)).toBeTruthy();
    expect(screen.queryByText('*******')).toBeNull();

    read.mockResolvedValueOnce('true');
    mockFocused = true;
    screen.rerender(<ReceiveScreen />);
    expect(await screen.findByText('*******')).toBeTruthy();
    expect(screen.queryByText(/0\.00012345/)).toBeNull();
});

it.each([0, 7])('rotates immediately on the first tap with %i used addresses and no network refresh', used => {
    receivePool(20 + used, used);
    wallet.getOrCreateNextUnusedReceiveAddress = jest.fn(() => new Promise(() => {}));
    const screen = render(<ReceiveScreen />);
    const next = screen.getByLabelText('New address');
    expect(screen.getByTestId('invoice-qr').props.children).toBe(`address-${used}`);
    for (let tap = 1; tap <= 21; tap++) {
        fireEvent.press(next);
        expect(screen.getByTestId('invoice-qr').props.children).toBe(`address-${used + tap % 20}`);
    }
    expect(wallet.getOrCreateNextUnusedReceiveAddress).not.toHaveBeenCalled();
    screen.unmount();
});

it('honors a tap made while the second address of an older wallet is still being prepared', async () => {
    receivePool(1);
    let resolve!: (value: any) => void;
    wallet.getOrCreateNextUnusedReceiveAddress = jest.fn(() => new Promise(done => { resolve = done; }));
    const screen = render(<ReceiveScreen />);
    fireEvent.press(screen.getByLabelText('New address'));
    expect(screen.getByLabelText('New address')).toBeDisabled();
    expect(wallet.getOrCreateNextUnusedReceiveAddress).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ address: 'address-1', index: 1 }); });
    receivePool(20);
    screen.rerender(<ReceiveScreen />);
    expect(screen.getByTestId('invoice-qr').props.children).toBe('address-1');
});

it('lets the user retry a failed refill without losing the current QR', async () => {
    receivePool(1);
    wallet.getOrCreateNextUnusedReceiveAddress = jest.fn().mockResolvedValueOnce(null).mockReturnValue(new Promise(() => {}));
    const screen = render(<ReceiveScreen />);
    await screen.findByText(/Couldn’t prepare another address/);
    fireEvent.press(screen.getByLabelText('New address'));
    expect(wallet.getOrCreateNextUnusedReceiveAddress).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('invoice-qr').props.children).toBe('address-0');
});
