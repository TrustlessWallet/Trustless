import React from 'react';
import { Alert, ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import { useWallet } from '../../contexts/WalletContext';
import { authenticate_transaction_action } from '../../services/authState';
import { broadcastTransaction, fetchUTXOs } from '../../services/bitcoin';
import { LightningTopUpScreen } from '../../screens/LightningTopUpScreen';
import { WithdrawToOnchainScreen } from '../../screens/WithdrawToOnchainScreen';
import TransactionConfirmScreen from '../../screens/TransactionConfirmScreen';

jest.mock('react-native-safe-area-context', () => ({
    SafeAreaView: 'SafeAreaView',
    useSafeAreaInsets: jest.fn(() => ({ bottom: 0 })),
}));
jest.mock('../../contexts/WalletContext', () => ({ useWallet: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ goBack: jest.fn() }), useRoute: jest.fn(), useIsFocused: () => true,
}));
jest.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: true, theme: { colors: { primary: '#fff', background: '#000', muted: '#888' } } }) }));
jest.mock('@expo/vector-icons', () => ({ Feather: 'Feather' }));
jest.mock('../../components/StyledText', () => ({ Text: require('react-native').Text }));
jest.mock('../../components/StyledInput', () => ({ StyledInput: require('react-native').TextInput }));
jest.mock('../../components/AddressText', () => ({ AddressText: () => null }));
jest.mock('../../services/authState', () => ({ authenticate_transaction_action: jest.fn() }));
jest.mock('../../services/electrum', () => ({}));
jest.mock('../../services/bitcoin', () => ({
    ...jest.requireActual('../../services/bitcoin'),
    validateBitcoinAddress: () => true,
    fetchFeeEstimates: async () => ({ fast: 10, normal: 2, slow: 1 }),
    broadcastTransaction: jest.fn(), fetchUTXOs: jest.fn(),
}));

let wallet: any;
const speed = { l1BroadcastFeeSat: BigInt(100), userFeeSat: BigInt(5) };
const quote = {
    paymentMethod: { tag: 'BitcoinAddress', inner: { feeQuote: {
        expiresAt: BigInt(Math.floor(Date.now() / 1000) + 3600), speedSlow: speed, speedMedium: speed, speedFast: { ...speed, userFeeSat: BigInt(10) },
    } } },
};

beforeEach(() => {
    (useSafeAreaInsets as jest.Mock).mockReturnValue({ bottom: 0 });
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (authenticate_transaction_action as jest.Mock).mockResolvedValue(true);
    (fetchUTXOs as jest.Mock).mockResolvedValue([{ value: 10000 }]);
    (broadcastTransaction as jest.Mock).mockResolvedValue('txid');
    wallet = {
        activeWallet: { id: 'a', address: 'btc-address', derivedReceiveAddresses: [], derivedChangeAddresses: [],
            derivedAddressInfoCache: [{ address: 'source', balance: 10000 }] },
        isLightningInitialized: true, lightningBalance: 20000,
        getLightningTopUpAddress: jest.fn(async () => 'destination'),
        createAndSignTransaction: jest.fn(async () => ({ txHex: 'hex', usedChangeIndex: 2 })),
        incrementChangeIndex: jest.fn(), triggerRefresh: jest.fn(),
        prepareWithdrawToOnchain: jest.fn().mockResolvedValue(quote), withdrawToOnchain: jest.fn().mockResolvedValue('pending'),
    };
    (useWallet as jest.Mock).mockImplementation(() => wallet);
});
afterEach(() => { jest.restoreAllMocks(); });

it.each([LightningTopUpScreen, WithdrawToOnchainScreen])(
    '%p uses native keyboard insets with only normal padding at rest',
    async Screen => {
        const screen = render(<Screen />);
        const amount = await screen.findByPlaceholderText('0.00');
        const scroll = screen.UNSAFE_getByType(ScrollView);
        expect(scroll.props.automaticallyAdjustKeyboardInsets).toBe(true);
        const style = StyleSheet.flatten(scroll.props.contentContainerStyle);
        expect(style.paddingBottom ?? style.paddingVertical ?? style.padding).toBe(24);
        const scrollToEnd = jest.spyOn(scroll.instance, 'scrollToEnd');
        jest.useFakeTimers();
        try {
            fireEvent(amount, 'focus');
            act(() => { jest.advanceTimersByTime(250); });
            expect(scrollToEnd).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    }
);

it.each([LightningTopUpScreen, WithdrawToOnchainScreen])(
    '%p keeps the home indicator clearance inside the scrollable content',
    async Screen => {
        (useSafeAreaInsets as jest.Mock).mockReturnValue({ bottom: 34 });
        const screen = render(<Screen />);
        await screen.findByPlaceholderText('0.00');
        expect(screen.UNSAFE_getByType(SafeAreaView).props.edges).toEqual(['left', 'right']);
        const scroll = screen.UNSAFE_getByType(ScrollView);
        expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingBottom).toBe(34);
    }
);

async function topUp(amount = '5000') {
    const screen = render(<LightningTopUpScreen />);
    fireEvent.changeText(await screen.findByPlaceholderText('0.00'), amount);
    fireEvent.press(screen.getByText('Review top-up'));
    return screen;
}

it('does not report a broadcast failure when saving the change index fails', async () => {
    wallet.incrementChangeIndex.mockRejectedValueOnce(new Error('storage'));
    const screen = await topUp();
    fireEvent.press(await screen.findByText('Confirm top-up'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Top-up initiated', expect.stringContaining('Do not send again'), expect.anything()));
    expect(wallet.triggerRefresh).toHaveBeenCalledTimes(1);
    expect(broadcastTransaction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Confirm top-up')).toBeNull();
});

it('cancels authorization without broadcasting and discards the review on wallet change', async () => {
    (authenticate_transaction_action as jest.Mock).mockResolvedValueOnce(false);
    const screen = await topUp();
    const button = await screen.findByText('Confirm top-up');
    await act(async () => { fireEvent.press(button); });
    expect(authenticate_transaction_action).toHaveBeenCalledTimes(1);
    expect(broadcastTransaction).not.toHaveBeenCalled();
    wallet.activeWallet = { ...wallet.activeWallet, id: 'b' };
    screen.rerender(<LightningTopUpScreen />);
    await screen.findByText('Review top-up');
    expect(screen.queryByText('Confirm top-up')).toBeNull();
});

it('deducts the one-output fee exactly once for a full balance', async () => {
    wallet.createAndSignTransaction.mockResolvedValueOnce({ txHex: 'hex', usedChangeIndex: null });
    const screen = await topUp('10000');
    await screen.findByText('Confirm top-up');
    expect(wallet.createAndSignTransaction).toHaveBeenCalledWith('destination', 9780, [{ value: 10000 }], 2);
    expect(screen.getByText('220 sats')).toBeTruthy();
});

it.each(['1.500', '5,500', '-5000', '5000x'])('does not rewrite a top-up of %s into a different amount', async value => {
    await topUp(value);
    expect(fetchUTXOs).not.toHaveBeenCalled();
});

it('discards a late withdrawal quote after changing destination', async () => {
    let finish!: (q: typeof quote) => void;
    wallet.prepareWithdrawToOnchain.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const screen = render(<WithdrawToOnchainScreen />);
    expect(wallet.prepareWithdrawToOnchain).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByPlaceholderText('0.00'), '5000');
    fireEvent.press(screen.getByText('Review withdrawal'));
    expect(screen.getByLabelText('Review withdrawal')).toBeDisabled();
    expect(screen.getByLabelText('Getting withdrawal fees')).toBeTruthy();
    expect(wallet.prepareWithdrawToOnchain).toHaveBeenCalledTimes(1);
    expect(wallet.prepareWithdrawToOnchain).toHaveBeenCalledWith('btc-address', 5000);
    fireEvent.press(screen.getByText('External'));
    await act(async () => { finish(quote); });
    expect(screen.queryByText('Confirm withdrawal')).toBeNull();
    expect(wallet.withdrawToOnchain).not.toHaveBeenCalled();
});

function confirm(imported = false) {
    const onConfirm = jest.fn();
    (useRoute as jest.Mock).mockReturnValue({ params: {
        amount: '10000', unit: 'sats', utxos: [{ value: 11000, address: 'source' }], fee: 282,
        recipientAddress: 'target', selectedRate: 2, isImported: imported, onConfirm,
        feeOptions: imported ? undefined : { normal: 2, fast: 5, slow: 1 },
    } });
    return { ...render(<TransactionConfirmScreen />), onConfirm };
}

it('recalculates the output count and miner fee and blocks unaffordable or empty rates', () => {
    const screen = confirm();
    expect(screen.getByText('282 sats')).toBeTruthy();
    fireEvent.press(screen.getByText('Fast'));
    expect(screen.getByText('1000 sats')).toBeTruthy();
    expect(screen.getByText('110 vbytes')).toBeTruthy();
    fireEvent.press(screen.getByText('Custom'));
    for (const rate of ['20', '']) {
        fireEvent.changeText(screen.getByPlaceholderText('0'), rate);
        fireEvent.press(screen.getByText('Sign and send'));
    }
    expect(authenticate_transaction_action).not.toHaveBeenCalled();
});

it('keeps the fixed PSBT fee and serializes authorization on repeated taps', async () => {
    const screen = confirm(true);
    expect(screen.getByText('282 sats')).toBeTruthy();
    const button = screen.getByText('Sign and send');
    await act(async () => { fireEvent.press(button); fireEvent.press(button); });
    expect(authenticate_transaction_action).toHaveBeenCalledTimes(1);
    expect(screen.onConfirm).toHaveBeenCalledTimes(1);
});

it('offers a retry when Lightning initialization failed before opening a transfer', async () => {
    wallet.isLightningInitialized = false;
    wallet.lightningInitError = 'Offline';
    wallet.retryLightning = jest.fn().mockResolvedValue(undefined);
    const screen = render(<LightningTopUpScreen />);
    fireEvent.press(await screen.findByText('Try again'));
    expect(wallet.getLightningTopUpAddress).not.toHaveBeenCalled();
    screen.unmount();    const withdrawal = render(<WithdrawToOnchainScreen />);
    fireEvent.press(withdrawal.getByText('Couldn’t connect to Lightning. Tap to retry.'));
    expect(wallet.retryLightning).toHaveBeenCalledTimes(2);
});

it('does not send an old quote after a custom rate is cleared', async () => {
    const screen = await topUp();
    await screen.findByText('Confirm top-up');
    fireEvent.press(screen.getByText('Custom'));
    fireEvent.changeText(screen.getByPlaceholderText('0'), '');
    expect(screen.queryByText('Confirm top-up')).toBeNull();
    expect(screen.getByText('Review top-up')).toBeDisabled();
});

it('keeps the withdrawal tier and clears the review after submission', async () => {
    const screen = render(<WithdrawToOnchainScreen />);
    for (const name of ['Slow', 'Normal', 'Fast']) {
        expect(screen.getByRole('button', { name })).toHaveStyle({ justifyContent: 'center', alignItems: 'center' });
    }
    fireEvent.press(screen.getByText('Fast'));
    fireEvent.changeText(screen.getByPlaceholderText('0.00'), '5000');
    fireEvent.press(screen.getByText('Review withdrawal'));
    expect(await screen.findByText('110 sats')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Fast/, selected: true })).toHaveStyle({ justifyContent: 'center' });
    expect(screen.getByText('5,110 sats')).toBeTruthy();
    fireEvent.press(screen.getByText('Confirm withdrawal'));
    await waitFor(() => expect(wallet.withdrawToOnchain).toHaveBeenCalledWith(quote, 'fast'));
    expect(screen.queryByText('Confirm withdrawal')).toBeNull();
});

it('allows retry after a rejected or incomplete fee quote without exposing SDK errors', async () => {
    wallet.prepareWithdrawToOnchain
        .mockRejectedValueOnce(new Error('sdkError.SparkError Failed to fetch fee estimates'))
        .mockResolvedValueOnce({ paymentMethod: { tag: 'BitcoinAddress', inner: { feeQuote: {} } } });
    const screen = render(<WithdrawToOnchainScreen />);
    fireEvent.changeText(screen.getByPlaceholderText('0.00'), '5000');
    expect(wallet.prepareWithdrawToOnchain).not.toHaveBeenCalled();
    for (let attempt = 0; attempt < 2; attempt++) {
        fireEvent.press(screen.getByText('Review withdrawal'));
        expect(await screen.findByText(/Couldn’t get a withdrawal fee/)).toBeTruthy();
        expect(screen.queryByText(/SparkError/)).toBeNull();
        expect(screen.queryByText('Confirm withdrawal')).toBeNull();
    }
    fireEvent.press(screen.getByText('Review withdrawal'));
    expect(await screen.findByText('Confirm withdrawal')).toBeTruthy();
    expect(wallet.withdrawToOnchain).not.toHaveBeenCalled();
});

it('requires a new review if fees expire during authentication', async () => {
    const screen = render(<WithdrawToOnchainScreen />);
    fireEvent.changeText(screen.getByPlaceholderText('0.00'), '5000');
    fireEvent.press(screen.getByText('Review withdrawal'));
    const confirmButton = await screen.findByText('Confirm withdrawal');
    (authenticate_transaction_action as jest.Mock).mockImplementationOnce(async () => {
        jest.spyOn(Date, 'now').mockReturnValue(Number(quote.paymentMethod.inner.feeQuote.expiresAt) * 1000);
        return true;
    });
    fireEvent.press(confirmButton);
    expect(await screen.findByText(/Fee quote expired/)).toBeTruthy();
    expect(wallet.withdrawToOnchain).not.toHaveBeenCalled();
    expect(screen.getByText('Review withdrawal')).toBeEnabled();
});

it('does not present a failed withdrawal as a success or reuse the failed review', async () => {
    wallet.withdrawToOnchain.mockResolvedValueOnce('failed');
    const screen = render(<WithdrawToOnchainScreen />);
    fireEvent.changeText(screen.getByPlaceholderText('0.00'), '5000');
    fireEvent.press(screen.getByText('Review withdrawal'));
    fireEvent.press(await screen.findByText('Confirm withdrawal'));
    expect(await screen.findByText(/Withdrawal failed/)).toBeTruthy();
    expect(screen.queryByText('Confirm withdrawal')).toBeNull();
    expect(Alert.alert).not.toHaveBeenCalled();
});
