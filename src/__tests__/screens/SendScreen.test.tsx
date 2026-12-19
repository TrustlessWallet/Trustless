import React from 'react';
import { render, waitFor, fireEvent, act } from '@testing-library/react-native';
import { Alert, Keyboard } from 'react-native';
import { useNavigation, useRoute, useIsFocused } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SendScreen from '../../screens/SendScreen';
import { useWallet } from '../../contexts/WalletContext';
import { resolveLnurlOrAddress, fetchLnurlInvoice } from '../../services/lnurl';

// SendScreen pulls in useWalletUTXOs (react-query) via useBalance.ts, so every
// render needs a QueryClientProvider ancestor, same as the wallet context tests.
const create_test_query_client = () => new QueryClient({
    defaultOptions: {
        queries: {
            retry: false,
            gcTime: 0,
        },
    },
});

const renderSendScreen = () => {
    const test_query_client = create_test_query_client();
    return render(
        <QueryClientProvider client={test_query_client}>
            <SendScreen />
        </QueryClientProvider>
    );
};

// --- Mocks ---

jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'),
    useNavigation: jest.fn(),
    useRoute: jest.fn(),
    useIsFocused: jest.fn(),
}));

jest.mock('../../contexts/WalletContext', () => ({
    useWallet: jest.fn(),
}));

jest.mock('../../contexts/ThemeContext', () => ({
    useTheme: () => ({
        theme: {
            colors: {
                background: '#000000',
                surface: '#1A1A1A',
                primary: '#FFFFFF',
                inversePrimary: '#000000',
                error: '#FF0000',
                muted: '#888888',
                border: '#333333',
                bitcoin: '#F7931A'
            },
        },
        isDark: true,
    }),
}));

jest.mock('../../services/lnurl', () => ({
    resolveLnurlOrAddress: jest.fn(),
    fetchLnurlInvoice: jest.fn(),
    isLightningAddress: jest.requireActual('../../services/lnurl').isLightningAddress,
}));

jest.mock('../../services/authState', () => ({
    authenticate_transaction_action: jest.fn().mockResolvedValue(true),
}));

jest.mock('../../services/bitcoin', () => ({
    validateBitcoinAddress: jest.fn(),
    fetchUTXOs: jest.fn().mockResolvedValue([]),
    broadcastTransaction: jest.fn(),
    fetchFeeEstimates: jest.fn().mockResolvedValue({ fast: 15, normal: 10, slow: 5 }),
    calculateTransactionMetrics: jest.fn(),
    DUST_THRESHOLD: 546,
}));

jest.mock('../../hooks/useKeyboardScroll', () => ({
    useKeyboardScroll: () => ({
        scrollViewRef: null,
        paddingBottom: 0,
        handleInputFocus: jest.fn()
    })
}));

jest.mock('@expo/vector-icons', () => ({
    Feather: 'Feather',
}));

jest.mock('expo-clipboard', () => ({
    getStringAsync: jest.fn().mockResolvedValue(''),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
    getItem: jest.fn().mockResolvedValue(null),
    setItem: jest.fn(),
}));

// Mock custom components to simplify assertions and avoid import chain issues
jest.mock('../../components/StyledInput', () => {
    const { TextInput } = require('react-native');
    return {
        StyledInput: (props: any) => (
            <><TextInput
                {...props}
                testID="styled-input"
                editable={props.editable !== false && !props.style?.opacity}
            />{props.rightElement}</>
        )
    };
});

jest.mock('../../components/StyledText', () => {
    const { Text } = require('react-native');
    return { Text: (props: any) => <Text {...props}>{props.children}</Text> };
});

jest.mock('../../components/AddressText', () => {
    const { Text } = require('react-native');
    return { AddressText: (props: any) => <Text {...props}>{props.address}</Text> };
});


// --- Tests ---

describe('SendScreen', () => {
    const mockNavigate = jest.fn();
    const mockReplace = jest.fn();
    const mockPayLightningInvoice = jest.fn();
    const mockEstimateLightningFee = jest.fn();
    const mockTriggerRefresh = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        
        // Setup Navigation Mocks
        (useNavigation as jest.Mock).mockReturnValue({
            navigate: mockNavigate,
            replace: mockReplace,
            setParams: jest.fn(),
        });
        (useIsFocused as jest.Mock).mockReturnValue(true);
        
        // Setup Alert Spy
        jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        
        // Default Wallet Context Setup (can be overridden in specific tests)
        (useWallet as jest.Mock).mockReturnValue({
            activeWallet: { id: 'test-wallet', type: 'standard', derivedAddressInfoCache: [], derivedChangeAddresses: [] },
            lightningBalance: 100000, // 100k sats
            payLightningInvoice: mockPayLightningInvoice,
            estimateLightningFee: mockEstimateLightningFee,
            triggerRefresh: mockTriggerRefresh,
        });
        
        // Make sure Keyboard visibility is false so the fee estimator runs
        jest.spyOn(Keyboard, 'addListener').mockImplementation((event, callback) => {
            return { remove: jest.fn() } as any;
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const waitForResolutionDelay = () => act(async () => {
        await new Promise(resolve => setTimeout(resolve, 350));
    });

    it('pays an amountless BOLT11 with the manually entered amount without network resolution', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning' } });
        mockPayLightningInvoice.mockResolvedValue({ paymentHash: 'amountless' });
        const { getByPlaceholderText, getByText } = renderSendScreen();
        fireEvent.changeText(getByPlaceholderText('BOLT11 / LNURL / Lightning address'), 'lnbc1mockinvoice');
        fireEvent.changeText(getByPlaceholderText('0'), '500');
        fireEvent.press(getByText('Pay invoice'));
        await waitFor(() => expect(mockPayLightningInvoice).toHaveBeenCalledWith('lnbc1mockinvoice', 500, 500));
        expect(resolveLnurlOrAddress).not.toHaveBeenCalled();
    });

    it('debounces address typing and never uses a superseded callback', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning' } });
        let finishFirst!: (value: any) => void;
        (resolveLnurlOrAddress as jest.Mock)
            .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
            .mockResolvedValueOnce({ tag: 'payRequest', minSendable: 1000, maxSendable: 10000, callback: 'https://new.example/pay' });
        const { getByPlaceholderText, getByText, queryByText } = renderSendScreen();
        const recipient = getByPlaceholderText('BOLT11 / LNURL / Lightning address');

        fireEvent.changeText(recipient, 'alice@');
        fireEvent.changeText(recipient, 'alice@example');
        expect(resolveLnurlOrAddress).not.toHaveBeenCalled();
        fireEvent.changeText(recipient, 'alice@example.com');
        await waitForResolutionDelay();
        expect(resolveLnurlOrAddress).toHaveBeenCalledTimes(1);
        const firstSignal = (resolveLnurlOrAddress as jest.Mock).mock.calls[0][1].signal;

        fireEvent.changeText(recipient, 'bob@example.com');
        expect(firstSignal.aborted).toBe(true);
        fireEvent.changeText(getByPlaceholderText('0'), '1000');
        fireEvent.press(getByText('Pay invoice'));
        expect(fetchLnurlInvoice).not.toHaveBeenCalled();
        expect(mockPayLightningInvoice).not.toHaveBeenCalled();
        await act(async () => finishFirst({ tag: 'payRequest', minSendable: 1000, maxSendable: 1000, callback: 'https://old.example/pay' }));
        expect(queryByText('Paying to old.example')).toBeNull();
        await waitForResolutionDelay();
        await waitFor(() => expect(queryByText('Paying to new.example')).not.toBeNull());
    });

    it('cancels pending resolution when the recipient clears or the screen unmounts', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning' } });
        (resolveLnurlOrAddress as jest.Mock).mockImplementation(() => new Promise(() => {}));
        const screen = renderSendScreen();
        const recipient = screen.getByPlaceholderText('BOLT11 / LNURL / Lightning address');
        fireEvent.changeText(recipient, 'alice@example.com');
        await waitForResolutionDelay();
        const signal = (resolveLnurlOrAddress as jest.Mock).mock.calls[0][1].signal;
        fireEvent.changeText(recipient, '');
        expect(signal.aborted).toBe(true);
        fireEvent.changeText(recipient, 'bob@example.com');
        screen.unmount();
        await waitForResolutionDelay();
        expect(resolveLnurlOrAddress).toHaveBeenCalledTimes(1);
    });

    it('aborts resolution when switching away from Lightning mode', async () => {
        const route = { params: { mode: 'lightning' } };
        (useRoute as jest.Mock).mockImplementation(() => route);
        (resolveLnurlOrAddress as jest.Mock).mockImplementation(() => new Promise(() => {}));
        const screen = renderSendScreen();
        fireEvent.changeText(screen.getByPlaceholderText('BOLT11 / LNURL / Lightning address'), 'alice@example.com');
        await waitForResolutionDelay();
        const signal = (resolveLnurlOrAddress as jest.Mock).mock.calls[0][1].signal;
        route.params.mode = 'onchain';
        screen.rerender(<QueryClientProvider client={create_test_query_client()}><SendScreen /></QueryClientProvider>);
        expect(signal.aborted).toBe(true);
    });

    it.each([
        { walletId: 'test-wallet', sats: 100 },
        { walletId: 'previous-wallet', sats: 2000 },
    ])('requires manual review when NFC approval no longer matches %j', async autoConfirm => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning', prefill: 'shop@example.com', autoConfirm } });
        (resolveLnurlOrAddress as jest.Mock).mockResolvedValue({
            tag: 'payRequest', minSendable: 2000000, maxSendable: 2000000, callback: 'https://example.com/cb',
        });
        const screen = renderSendScreen();
        await screen.findByDisplayValue('2000');
        expect(mockPayLightningInvoice).not.toHaveBeenCalled();
        expect(screen.getByText('Pay invoice')).toBeEnabled();
    });

    it('clears a stale fee immediately when the sender edits the amount', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning' } });
        mockEstimateLightningFee.mockResolvedValueOnce(7);
        const screen = renderSendScreen();
        fireEvent.changeText(screen.getByPlaceholderText('BOLT11 / LNURL / Lightning address'), 'lnbc1mockinvoice');
        fireEvent.changeText(screen.getByPlaceholderText('0'), '500');
        await screen.findByText('Routing fee: ~7 sats', {}, { timeout: 2500 });
        fireEvent.changeText(screen.getByPlaceholderText('0'), '600');
        expect(screen.queryByText('Routing fee: ~7 sats')).toBeNull();
    });

    it('auto-confirms a fixed-amount LNURL prefill after resolution', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning', prefill: 'lightning:lnurlp://example.com/pay', autoConfirm: { walletId: 'test-wallet', sats: 2000 } } });
        (resolveLnurlOrAddress as jest.Mock).mockResolvedValue({ tag: 'payRequest', minSendable: 2000000, maxSendable: 2000000, callback: 'https://example.com/cb' });
        (fetchLnurlInvoice as jest.Mock).mockResolvedValue('lnbc20u1invoice');
        mockPayLightningInvoice.mockResolvedValue({ paymentHash: 'fixed-lnurl' });
        renderSendScreen();
        await waitForResolutionDelay();
        await waitFor(() => expect(mockPayLightningInvoice).toHaveBeenCalledWith('lnbc20u1invoice', undefined, 2000));
    });

    it('resolves LUD-17 links whose query contains an @ sign', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning' } });
        (resolveLnurlOrAddress as jest.Mock).mockResolvedValue({ tag: 'payRequest', minSendable: 1000, maxSendable: 2000, callback: 'https://example.com/cb' });
        const { getByPlaceholderText, queryByText } = renderSendScreen();
        const input = 'lnurlp://example.com/pay?email=alice@example.com';
        fireEvent.changeText(getByPlaceholderText('BOLT11 / LNURL / Lightning address'), input);
        await waitForResolutionDelay();
        expect(resolveLnurlOrAddress).toHaveBeenCalledWith(input, expect.objectContaining({ signal: expect.any(Object) }));
        await waitFor(() => expect(queryByText('Paying to example.com')).not.toBeNull());
    });

    it('shows a resolver failure and retries the same recipient', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning' } });
        (resolveLnurlOrAddress as jest.Mock)
            .mockRejectedValueOnce(new Error('Provider unavailable'))
            .mockResolvedValueOnce({ tag: 'payRequest', minSendable: 1000, maxSendable: 2000, callback: 'https://example.com/cb' });
        const { getByPlaceholderText, getByText, queryByText } = renderSendScreen();
        fireEvent.changeText(getByPlaceholderText('BOLT11 / LNURL / Lightning address'), 'alice@example.com');
        await waitForResolutionDelay();
        await waitFor(() => expect(getByText('Provider unavailable')).toBeTruthy());
        fireEvent.press(getByText('Retry'));
        await waitForResolutionDelay();
        await waitFor(() => expect(queryByText('Paying to example.com')).not.toBeNull());
        expect(resolveLnurlOrAddress).toHaveBeenCalledTimes(2);
        expect(queryByText('Provider unavailable')).toBeNull();
    });

    it('Standard Auto-Pay Execution: Fires payment automatically for fixed-amount BOLT11', async () => {
        // lnbc100u1... = 10,000 sats
        const validBolt11 = 'lightning:lnbc100u1p3x...'; 
        
        (useRoute as jest.Mock).mockReturnValue({
            params: { mode: 'lightning', prefill: validBolt11, autoConfirm: { walletId: 'test-wallet', sats: 10000 } }
        });

        // BOLT11 parsing doesn't use LNURL resolver, so it returns null
        (resolveLnurlOrAddress as jest.Mock).mockResolvedValue(null);
        mockPayLightningInvoice.mockResolvedValue({ paymentHash: 'sdk-id', status: 'complete', amountMsat: 10000000, feeMsat: 2000 });

        renderSendScreen();

        // Assert that the payment fires automatically without user interaction
        await waitFor(() => {
            expect(mockPayLightningInvoice).toHaveBeenCalledTimes(1);
            expect(mockPayLightningInvoice).toHaveBeenCalledWith(
                validBolt11.replace('lightning:', ''), 
                undefined, 10000 // No override amount needed for fixed BOLT11
            );
        });

        // Assert it navigates to the success screen
        await waitFor(() => {
            expect(mockNavigate).toHaveBeenCalledWith('TransactionSuccess', expect.objectContaining({
                type: 'lightning', transaction: expect.objectContaining({ paymentHash: 'sdk-id', feeMsat: 2000 })
            }));
        });
    });

    it('LNURL Range Rejection: Aborts auto-pay and leaves input editable for LNURL with amount range', async () => {
        const lnurlRange = 'lightning:lnurl1dp68gurn8ghj7...';
        
        (useRoute as jest.Mock).mockReturnValue({
            params: { mode: 'lightning', prefill: lnurlRange, autoConfirm: { walletId: 'test-wallet', sats: 5000 } }
        });

        // Mock resolver returning a min/max range (1,000 - 10,000 sats)
        (resolveLnurlOrAddress as jest.Mock).mockResolvedValue({
            tag: 'payRequest',
            minSendable: '1000000', // 1,000 sats in msats
            maxSendable: '10000000', // 10,000 sats in msats
            callback: 'https://test.com/pay'
        });

        const { getByPlaceholderText } = renderSendScreen();

        // Wait for the async resolver to finish
        await waitFor(() => {
            expect(resolveLnurlOrAddress).toHaveBeenCalledWith(lnurlRange.replace('lightning:', ''), expect.objectContaining({ signal: expect.any(Object) }));
        });

        // Assert payment is NEVER called because hasFixedAmount becomes false
        expect(mockPayLightningInvoice).not.toHaveBeenCalled();

        // Check if the amount input is editable for the user to type
        const amountInput = getByPlaceholderText('0');
        expect(amountInput.props.editable).toBe(true);
    });

    it('lets the SDK validate balance and displays its insufficient-funds error', async () => {
        // lnbc500u1... = 50,000 sats
        const expensiveBolt11 = 'lightning:lnbc500u1p3x...'; 
        
        (useRoute as jest.Mock).mockReturnValue({
            params: { mode: 'lightning', prefill: expensiveBolt11, autoConfirm: { walletId: 'test-wallet', sats: 50000 } }
        });

        mockPayLightningInvoice.mockRejectedValueOnce(new Error('Insufficient funds from SDK'));
        // The cached balance does not decide whether the SDK can spend.
        (useWallet as jest.Mock).mockReturnValue({
            activeWallet: { id: 'test-wallet', type: 'standard', derivedAddressInfoCache: [], derivedChangeAddresses: [] },
            lightningBalance: 10000, 
            payLightningInvoice: mockPayLightningInvoice,
            estimateLightningFee: mockEstimateLightningFee,
            triggerRefresh: mockTriggerRefresh,
        });

        (resolveLnurlOrAddress as jest.Mock).mockResolvedValue(null);

        renderSendScreen();

        await waitFor(() => {
            expect(Alert.alert).toHaveBeenCalledWith(
                'Payment error',
                'Insufficient funds from SDK'
            );
        });

        expect(mockPayLightningInvoice).toHaveBeenCalledTimes(1);
    });

    it('never applies an earlier auto-confirm request to a replacement invoice', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: {
            mode: 'lightning', prefill: 'lnbc1mockinvoice', autoConfirm: { walletId: 'test-wallet', sats: 10000 },
        } });
        const screen = renderSendScreen();
        fireEvent.changeText(screen.getByPlaceholderText('BOLT11 / LNURL / Lightning address'), 'lnbc100u1mock');
        await waitFor(() => expect(screen.getByDisplayValue('10000')).toBeTruthy());
        expect(mockPayLightningInvoice).not.toHaveBeenCalled();
    });

    it('rejects amounts outside the LNURL range before requesting an invoice', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'lightning' } });
        (resolveLnurlOrAddress as jest.Mock).mockResolvedValueOnce({
            tag: 'payRequest', minSendable: 2000, maxSendable: 5000, callback: 'https://test.com/pay',
        });
        const screen = renderSendScreen();
        fireEvent.changeText(screen.getByPlaceholderText('BOLT11 / LNURL / Lightning address'), 'bob@test.com');
        await screen.findByText('Paying to test.com');
        for (const amount of ['1', '6', '2.5']) {
            fireEvent.changeText(screen.getByPlaceholderText('0'), amount);
            fireEvent.press(screen.getByText('Pay invoice'));
        }
        expect(Alert.alert).toHaveBeenCalledTimes(3);
        expect(fetchLnurlInvoice).not.toHaveBeenCalled();
        expect(mockPayLightningInvoice).not.toHaveBeenCalled();
    });

    it('opens coin control immediately with the current amount', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'onchain' } });
        const screen = renderSendScreen();
        fireEvent.changeText(await screen.findByPlaceholderText('0.00'), '0.0005');
        fireEvent.press(screen.getByText('Select UTXOs'));
        expect(mockNavigate).toHaveBeenCalledWith('CoinControl', {
            targetAmount: 50000, onSelect: expect.any(Function),
        });
    });

    it('converts the amount and preserves the exact value when switching back', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'onchain' } });
        const screen = renderSendScreen();
        const field = await screen.findByPlaceholderText('0.00');
        fireEvent.changeText(field, '0,0005');
        fireEvent.press(screen.getByText('sats'));
        expect(field.props.value).toBe('50000');
        fireEvent.press(screen.getByText('BTC'));
        expect(field.props.value).toBe('0.0005');
    });

    it('fills a scanned request in sats and clears its amount when replacing the recipient', async () => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode: 'onchain' } });
        require('../../services/bitcoin').validateBitcoinAddress.mockReturnValueOnce(true);
        const screen = renderSendScreen();
        fireEvent.press(await screen.findByText('sats'));
        fireEvent.press(screen.getByLabelText('Scan QR code'));
        const scan = mockNavigate.mock.calls[0][1];
        expect(scan.preserveScheme).toBe(true);
        act(() => scan.onScanSuccess('bitcoin:address?amount=0.0005&label=Shop'));
        const field = screen.getByPlaceholderText('Enter a bitcoin address');
        expect(field.props.value).toBe('address');
        expect(screen.getByPlaceholderText('0.00').props.value).toBe('50000');
        fireEvent.changeText(field, 'another address');
        expect(screen.getByPlaceholderText('0.00').props.value).toBe('');
    });

    it.each(['onchain', 'lightning'])('drops a late clipboard result in %s mode', async mode => {
        (useRoute as jest.Mock).mockReturnValue({ params: { mode } });
        let finish!: (text: string) => void;
        require('expo-clipboard').getStringAsync.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
        const screen = renderSendScreen();
        fireEvent.press(await screen.findByLabelText(mode === 'lightning' ? 'Paste invoice' : 'Paste address'));
        const field = screen.getByPlaceholderText(mode === 'lightning' ? 'BOLT11 / LNURL / Lightning address' : 'Enter a bitcoin address');
        fireEvent.changeText(field, 'new');
        await act(async () => finish('old'));
        expect(field.props.value).toBe('new');
    });
});
