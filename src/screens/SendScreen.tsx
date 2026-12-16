import { formatEntry, parseBolt11Amount, parsePaymentEntry, parseSats } from '../services/paymentEntry';
import { useAppNotice } from '../components/AppNotice';
import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert, ActivityIndicator, ScrollView, TextInput, Keyboard } from 'react-native';
import { Text } from '../components/StyledText';
import { StyledInput } from '../components/StyledInput';
import { useNavigation, useIsFocused, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList, UTXO } from '../types';
import { useWallet } from '../contexts/WalletContext';
import {
    validateBitcoinAddress,
    broadcastTransaction,
    fetchFeeEstimates,
    calculateTransactionMetrics,
    DUST_THRESHOLD
} from '../services/bitcoin';
import { useWalletUTXOs, getWalletUtxoQueryAddresses } from '../hooks/useBalance';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { useBalanceVisibility } from '../hooks/useBalanceVisibility';
import { AddressText } from '../components/AddressText';
import { useKeyboardScroll } from '../hooks/useKeyboardScroll';
import * as Clipboard from 'expo-clipboard';
import { resolveLnurlOrAddress, fetchLnurlInvoice, isLightningAddress } from '../services/lnurl';
import { authenticate_transaction_action } from '../services/authState';


type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Send'>;
type SendScreenRouteProp = RouteProp<RootStackParamList, 'Send'>;
type Unit = 'BTC' | 'sats';


const selectUtxosForAmount = (utxos: UTXO[], targetAmount: number, feeRate: number = 4) => {
    const sortedUtxos = [...utxos].sort((a, b) => b.value - a.value);
    let selected: UTXO[] = [];
    let totalValue = 0;

    const estimateFee = (n_inputs: number) => {
        const vsize = Math.ceil((n_inputs * 68) + (1 * 31) + 10.5);
        return Math.ceil(vsize * feeRate);
    };

    for (const utxo of sortedUtxos) {
        selected.push(utxo);
        totalValue += utxo.value;

        const estimatedFee = estimateFee(selected.length);
        const requiredTotal = targetAmount + estimatedFee;

        if (totalValue >= requiredTotal) {
            return selected;
        }
    }
    return null;
};

const SendScreen = () => {
    const navigation = useNavigation<NavigationProp>();
    const route = useRoute<SendScreenRouteProp>();
    const isFocused = useIsFocused();
    const { scrollViewRef, paddingBottom, handleInputFocus } = useKeyboardScroll({
        basePaddingBottom: 32,
        animateLayoutChanges: true,
    });

    const {
        activeWallet,
        createAndSignTransaction,
        triggerRefresh,
        incrementChangeIndex,
        lastRefreshTime,
        lightningBalance,
        payLightningInvoice,
        estimateLightningFee
    } = useWallet();
  const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');

    const isWatchOnly = activeWallet?.type === 'watch-only';

    const mode = route.params?.mode || 'onchain';

    const [recipientAddress, setRecipientAddress] = useState('');
    const [isRecipientAddressFocused, setIsRecipientAddressFocused] = useState(false);
    const [amount, setAmount] = useState('');
    const [unit, setUnit] = useState<Unit>('BTC');

    // Seeded instantly from WalletContext's already-loaded balance (same number
    // WalletScreen shows) so there's never a blank/loading flash on first render.
    const [balance, setBalance] = useState(() => {
        if (!activeWallet) return 0;
        return activeWallet.derivedAddressInfoCache.reduce((acc, curr) => acc + curr.balance, 0);
    });

    const [selectedUtxos, setSelectedUtxos] = useState<UTXO[] | null>(null);
    const [feeOptions, setFeeOptions] = useState<{ fast: number; normal: number; slow: number } | null>(null);
    const [selectedFee, setSelectedFee] = useState<'slow' | 'normal' | 'fast' | 'custom'>('normal');
    const [customRate, setCustomRate] = useState('');

    const [lightningInvoice, setLightningInvoice] = useState('');
    const [lnAmount, setLnAmount] = useState('');
    const [hasFixedAmount, setHasFixedAmount] = useState(false);
    const [lnFeeEstimate, setLnFeeEstimate] = useState<number | null>(null);
    const [estimatingLnFee, setEstimatingLnFee] = useState(false);
    const [lnurlData, setLnurlData] = useState<any | null>(null);
    const [lnurlDomain, setLnurlDomain] = useState<string>('');
    const [resolvedLightningInput, setResolvedLightningInput] = useState('');
    const [resolutionError, setResolutionError] = useState('');
    const [resolutionRetry, setResolutionRetry] = useState(0);
    const currentLightningInput = lightningInvoice.trim();
    const isLnurlInput = /^(?:lightning:)?lnurl(?:[pw]:\/\/|1)/i.test(currentLightningInput);
    const isNetworkRecipient = currentLightningInput.includes('@') || isLnurlInput;
    const isLnurlPending = isNetworkRecipient && resolvedLightningInput !== currentLightningInput;
    const currentLnurlData = isNetworkRecipient && !isLnurlPending ? lnurlData : null;
    const canPayLightning = !resolutionError && !!currentLightningInput && resolvedLightningInput === currentLightningInput && (!isNetworkRecipient || !!currentLnurlData);

    const paymentInFlight = React.useRef(false);
    const [loading, setLoading] = useState(false);
    const hideBalance = useBalanceVisibility(isFocused);

    const { theme, isDark } = useTheme();
    const styles = useMemo(() => getStyles(theme, isDark), [theme, isDark]);

    const entryRevision = React.useRef(0);
    const walletId = activeWallet?.id;
    const [entryError, setEntryError] = useState('');
    useEffect(() => {
        return () => { entryRevision.current++; };
    }, [walletId, mode, isFocused]);

    useEffect(() => {
        if (isFocused && entryError) {
            appNotice.show(entryError);
            setEntryError('');
        }
    }, [isFocused, entryError, appNotice.show]);

    // An amount supplied by a URI belongs to that recipient only.
    const requestAddress = React.useRef<string | null>(null);
    const changeAddress = (address: string) => {
        if (requestAddress.current && requestAddress.current !== address) {
            requestAddress.current = null;
            setAmount('');
        }
        setRecipientAddress(address);
    };

    const changeUnit = (next: Unit) => {
        if (next === unit) return;
        entryRevision.current++;
        if (amount.trim()) {
            const sats = parseSats(amount, unit);
            if (sats === null) {
                appNotice.show('Check the amount before changing units.');
                return;
            }
            setAmount(formatEntry(sats, next));
        }
        setUnit(next);
    };

    useEffect(() => {
        if (route.params?.selectedAddress) {
            entryRevision.current++;
            changeAddress(route.params.selectedAddress);
            navigation.setParams({ selectedAddress: undefined });
        }
    }, [route.params?.selectedAddress, navigation]);

    const [pendingAutoPay, setPendingAutoPay] = useState<string | null>(null);
    const editInvoice = (value: string) => {
        setPendingAutoPay(null);
        setLightningInvoice(value);
    };

    const fillRequest = (text: string) => {
        entryRevision.current++;
        try {
            const request = parsePaymentEntry(text, mode);
            if (mode === 'lightning') {
                editInvoice(request.recipient);
            } else {
                if (/^bitcoin:/i.test(text.trim()) && !validateBitcoinAddress(request.recipient)) {
                    throw new Error('Check the Bitcoin address and network.');
                }
                changeAddress(request.recipient);
                if (request.sats !== undefined) {
                    requestAddress.current = request.recipient;
                    setAmount(formatEntry(request.sats, unit));
                }
            }
        } catch (error) {
            // Never leave an old destination payable after a rejected scan.
            if (mode === 'lightning') editInvoice('');
            else changeAddress('');
            setEntryError(error instanceof Error ? error.message : 'Invalid payment request.');
        }
    };

    const editRecipient = (text: string) => {
        entryRevision.current++;
        if (/^bitcoin:/i.test(text.trim())) fillRequest(text);
        else if (mode === 'lightning') editInvoice(text);
        else changeAddress(text);
    };

    const handlePasteFromClipboard = async () => {
        const revision = ++entryRevision.current;
        try {
            const text = await Clipboard.getStringAsync();
            if (entryRevision.current === revision && text?.trim()) fillRequest(text);
        } catch {
            if (entryRevision.current === revision) appNotice.show('Couldn’t read the clipboard. Try again.');
        }
    };

    const paymentRevision = React.useRef(0);
    useEffect(() => {
        return () => { paymentRevision.current++; };
    }, [activeWallet?.id, mode, currentLightningInput, lnAmount, isFocused]);

    useEffect(() => {
        if (route.params?.prefill && mode === 'lightning') {
            entryRevision.current++;
            const invoice = route.params.prefill.replace(/^lightning:/i, '').trim();
            setLightningInvoice(invoice);
            setPendingAutoPay(route.params?.autoConfirm ? invoice : null);
            navigation.setParams({ prefill: undefined, autoConfirm: undefined });
        }
    }, [route.params?.prefill, route.params?.autoConfirm, mode, navigation]);

    useEffect(() => {
        if (isFocused && mode === 'lightning' && pendingAutoPay === currentLightningInput && hasFixedAmount && currentLightningInput && resolvedLightningInput === currentLightningInput && canPayLightning && lnAmount && !loading) {
            setPendingAutoPay(null);
            handlePayLightning(true);
        }
    }, [mode, isFocused, pendingAutoPay, hasFixedAmount, currentLightningInput, resolvedLightningInput, canPayLightning, lnAmount, loading]);

    useEffect(() => {
        let active = true;
        const controller = new AbortController();
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const input = currentLightningInput;
        setLnurlData(null);
        setLnurlDomain('');
        setResolvedLightningInput('');
        setResolutionError('');
        setHasFixedAmount(false);
        if (hasFixedAmount) setLnAmount('');

        if (mode !== 'lightning' || !input) {
            setLnAmount('');
            return () => { active = false; controller.abort(); };
        }

        const parsedSats = parseBolt11Amount(input);
        if (parsedSats !== null && parsedSats > 0) {
            setLnAmount(parsedSats.toString());
            setHasFixedAmount(true);
            setResolvedLightningInput(input);
            return () => { active = false; controller.abort(); };
        }

        // Amountless BOLT11 invoices use the amount the sender enters below.
        if (/^(?:lightning:)?(?:lnbcrt|lntb|lnbc)1/i.test(input) && !/^(?:lightning:)?(?:lnbcrt|lntb|lnbc)\d+[munp]?1/i.test(input)) {
            setResolvedLightningInput(input);
            return () => { active = false; controller.abort(); };
        }

        if (/^(?:lightning:)?(?:lnbcrt|lntb|lnbc)\d+[munp]?1/i.test(input)) {
            setResolutionError('This invoice needs a positive whole number of sats.');
            setResolvedLightningInput(input);
            return () => { active = false; controller.abort(); };
        }

        if (!isNetworkRecipient || (!isLnurlInput && input.includes('@') && !isLightningAddress(input))) {
            return () => { active = false; controller.abort(); };
        }

        const resolveInput = async () => {
            try {
                const parsed = await resolveLnurlOrAddress(input, { signal: controller.signal });
                if (!active || controller.signal.aborted) return;

                setResolvedLightningInput(input);
                if (parsed && parsed.tag === 'payRequest') {
                    const minSats = Number(parsed.minSendable) / 1000;
                    const maxSats = Number(parsed.maxSendable) / 1000;

                    setLnurlData(parsed);

                    try {
                        const urlObj = new URL(parsed.callback);
                        setLnurlDomain(urlObj.hostname);
                    } catch {
                        setLnurlDomain('');
                    }

                    if (minSats === maxSats && minSats > 0) {
                        setLnAmount(minSats.toString());
                        setHasFixedAmount(true);
                    }
                }
            } catch (error) {
                if (active && !controller.signal.aborted) {
                    setResolvedLightningInput(input);
                    setLnurlData(null);
                    setResolutionError(error instanceof Error ? error.message : 'Could not resolve recipient.');
                }
            }
        };

        timeout = setTimeout(resolveInput, 300);

        return () => {
            active = false;
            if (timeout) clearTimeout(timeout);
            controller.abort();
        };
    }, [lightningInvoice, mode, resolutionRetry]);

    useEffect(() => {
        let isMounted = true;

        const sats = Number(lnAmount);

        if (!/^\d+$/.test(lnAmount) || !Number.isSafeInteger(sats * 1000) || sats <= 0 ||
            (currentLnurlData && (sats * 1000 < currentLnurlData.minSendable || sats * 1000 > currentLnurlData.maxSendable)) ||
            !currentLightningInput || !canPayLightning) {
            if (isMounted) {
                setLnFeeEstimate(null);
                setEstimatingLnFee(false);
            }
            return;
        }

        const fetchAndEstimate = async () => {
            if (!isMounted) return;
            setEstimatingLnFee(true);

            try {
                let estimatedFee: number | null = null;

                if (currentLnurlData) {
                    const invoicePr = await fetchLnurlInvoice(currentLnurlData.callback, sats * 1000);
                    if (!isMounted) return;
                    estimatedFee = await estimateLightningFee(invoicePr);
                } else {
                    estimatedFee = await estimateLightningFee(
                        lightningInvoice.trim(),
                        hasFixedAmount ? undefined : sats
                    );
                }

                if (isMounted) setLnFeeEstimate(estimatedFee);

            } catch (e) {
                console.log("[Lightning] Fee estimation failed:", e);
                if (isMounted) setLnFeeEstimate(null);
            } finally {
                if (isMounted) setEstimatingLnFee(false);
            }
        };

        const timeout = setTimeout(fetchAndEstimate, 800);

        return () => {
            isMounted = false;
            clearTimeout(timeout);
        };
    }, [lnAmount, currentLnurlData, lightningInvoice, hasFixedAmount, canPayLightning, estimateLightningFee]);

    // Always-instant balance, sourced from WalletContext's own synced cache
    // (the same number WalletScreen already shows). Kept live via useEffect
    // below so switching wallets or background syncs update it immediately.
    const contextBalance = useMemo(() => {
        if (!activeWallet) return 0;
        return activeWallet.derivedAddressInfoCache.reduce((acc, curr) => acc + curr.balance, 0);
    }, [activeWallet]);

    useEffect(() => {
        setBalance(contextBalance);
    }, [contextBalance]);

    // Same address set BalanceDetailScreen and CoinControlScreen use, passed to
    // the same react-query-backed hook — so all three screens share one cache
    // entry instead of each fetching UTXOs independently.
    const queryAddresses = useMemo(
        () => getWalletUtxoQueryAddresses(activeWallet),
        [activeWallet]
    );

    const {
        data: coins,
        isError: coinsUnavailable,
        refetch: refetchUtxos,
    } = useWalletUTXOs(activeWallet?.id, queryAddresses);

    const utxos = coins ?? [];
    useEffect(() => {
        if (coins) setBalance(coins.reduce((sum, u) => sum + u.value, 0));
    }, [coins, contextBalance]);

    useEffect(() => { setSelectedUtxos(null); }, [activeWallet?.id]);

    useEffect(() => {
        if (isFocused && queryAddresses.length > 0) {
            void refetchUtxos();
        }
    }, [isFocused, queryAddresses.length, refetchUtxos]);

    useEffect(() => {
        if (activeWallet && lastRefreshTime > 0) {
            void refetchUtxos();
        }
    }, [lastRefreshTime]);

    useEffect(() => {
        let isMounted = true;

        if (mode === 'onchain') {
            fetchFeeEstimates()
                .then(estimates => {
                    if (isMounted && estimates) {
                        setFeeOptions(estimates);
                    }
                })
                .catch(err => console.log("Background fee fetch failed:", err));
        }

        return () => { isMounted = false; };
    }, [mode]);


    const handleTransaction = async (finalFeeRate: number, utxosToUse: UTXO[]) => {
        setLoading(true);
        try {
            const amountSatoshis = parseSats(amount, unit);
            if (!amountSatoshis) throw new Error('Invalid transaction amount.');

            const { txHex, usedChangeIndex } = await createAndSignTransaction(recipientAddress.trim(), amountSatoshis, utxosToUse, finalFeeRate);
            if (!txHex) throw new Error("Failed to sign the transaction.");

            if (usedChangeIndex !== null && activeWallet) {
                await incrementChangeIndex(activeWallet.id, usedChangeIndex);
            }

            const txId = await broadcastTransaction(txHex);

            triggerRefresh();

            const totalSelectedValue = utxosToUse.reduce((sum, u) => sum + u.value, 0);
            const { fee } = calculateTransactionMetrics(
                utxosToUse.length,
                amountSatoshis,
                totalSelectedValue,
                finalFeeRate
            );

            const pendingTx = {
                txid: txId,
                type: 'send',
                amount: amountSatoshis,
                fee: fee,
                status: { confirmed: false, block_time: Math.floor(Date.now() / 1000) }
            };

            navigation.replace('TransactionSuccess', {
                type: 'onchain',
                txId,
                transaction: pendingTx as any
            });

        } catch (error) {
            console.error(error);
            Alert.alert('Transaction error', error instanceof Error ? error.message : 'An unexpected error occurred.');
        } finally {
            setLoading(false);
        }
    };

    const handleConfirmPress = async () => {
        entryRevision.current++;
        appNotice.dismiss();
        if (coinsUnavailable || !coins) {
            appNotice.show('Waiting for spendable coins. Check your connection and try again.');
            void refetchUtxos();
            return;
        }
        const trimmedRecipient = recipientAddress.trim();
        if (!validateBitcoinAddress(trimmedRecipient)) {
            Alert.alert('Invalid address', 'Please enter a valid bitcoin address.');
            return;
        }
        const amountSatoshis = parseSats(amount, unit);
        if (!amountSatoshis) {
            Alert.alert('Invalid amount', 'Please enter a valid amount.');
            return;
        }

        if (amountSatoshis < DUST_THRESHOLD) {
            Alert.alert('Amount too low', `The amount is too small. Please enter an amount greater than ${DUST_THRESHOLD} sats.`);
            return;
        }

        if (amountSatoshis > balance) {
            const formatAmount = (sats: number) => unit === 'BTC' ? (sats / 100000000).toFixed(8) : sats.toString();
            const denomSymbol = unit === 'BTC' ? 'BTC' : 'sats';
            Alert.alert('Insufficient balance', `You only have ${formatAmount(balance)} ${denomSymbol} available, but trying to send ${formatAmount(amountSatoshis)} ${denomSymbol}.`);
            return;
        }

        try {
            setLoading(true);
            let utxosForTx: UTXO[];

            let rate = 15;
            let estimates = feeOptions;
            if (!estimates) {
                try {
                    estimates = await fetchFeeEstimates();
                    setFeeOptions(estimates);
                } catch (e) { }
            }

            if (isWatchOnly) {
                rate = selectedFee === 'custom' ? Number(customRate) : estimates?.[selectedFee] ?? rate;
            } else if (estimates) {
                rate = estimates.normal;
            }

            if (selectedUtxos && selectedUtxos.length > 0) {
                utxosForTx = coins.filter(coin => selectedUtxos.some(pick => pick.txid === coin.txid && pick.vout === coin.vout));
                if (utxosForTx.length !== selectedUtxos.length) {
                    setLoading(false);
                    appNotice.show('Your selected coins changed. Review coin control before sending.');
                    return;
                }
            } else {
                let candidateUtxos = utxos;
                const autoSelected = selectUtxosForAmount(candidateUtxos, amountSatoshis, rate);
                if (!autoSelected) {
                    const totalBalance = candidateUtxos.reduce((sum, u) => sum + u.value, 0);
                    const formatAmount = (sats: number) => unit === 'BTC' ? (sats / 100000000).toFixed(8) : sats.toString();
                    const denomSymbol = unit === 'BTC' ? 'BTC' : 'sats';

                    if (totalBalance >= amountSatoshis) {
                        Alert.alert(
                            'Insufficient for fees',
                            `You have enough to send ${formatAmount(amountSatoshis)} ${denomSymbol}, but not enough to cover network fees. Try sending a smaller amount.`
                        );
                    } else {
                        Alert.alert(
                            'Insufficient balance',
                            `You only have ${formatAmount(totalBalance)} ${denomSymbol} available, but trying to send ${formatAmount(amountSatoshis)} ${denomSymbol}.`
                        );
                    }
                    setLoading(false);
                    return;
                }
                utxosForTx = autoSelected;
            }

            const totalSelectedValue = utxosForTx.reduce((sum, u) => sum + u.value, 0);
            const { vsize, fee, change, addedToFee } = calculateTransactionMetrics(
                utxosForTx.length,
                amountSatoshis,
                totalSelectedValue,
                rate
            );

            if (change < 0) {
                setLoading(false);
                Alert.alert('Insufficient for fees', 'Select more coins or reduce the amount.');
                return;
            }

            const completeNavigation = () => {
                setLoading(false);
                if (isWatchOnly) {
                    (navigation as any).navigate('ExportPSBT', {
                        recipientAddress: trimmedRecipient,
                        amount: formatEntry(amountSatoshis, unit),
                        unit,
                        feeRate: rate,
                        fee,
                        utxos: utxosForTx,
                    });
                } else {
                    const options = {
                        fast: estimates?.fast ?? rate * 1.5,
                        normal: estimates?.normal ?? rate,
                        slow: Math.max(1, estimates?.slow ?? rate * 0.8),
                    };
                    navigation.navigate('TransactionConfirm', {
                        recipientAddress: trimmedRecipient,
                        amount: formatEntry(amountSatoshis, unit),
                        unit,
                        onConfirm: (finalFeeRate) => handleTransaction(finalFeeRate ?? rate, utxosForTx),
                        loading: false,
                        fee,
                        feeVSize: vsize,
                        selectedRate: rate,
                        feeOptions: options,
                        onSelectFeeOption: () => { },
                        utxos: utxosForTx,
                    });
                }
            };

            if (addedToFee > 0) {
                setLoading(false);
                Alert.alert(
                    'Dust change detected',
                    `Returning ${addedToFee} sats would leave too little change after fees.\n\nIt will be added to the miner fee unless you adjust the amount.`,
                    [
                        { text: 'Cancel', style: 'cancel' },
                        {
                            text: 'Continue',
                            onPress: () => {
                                setLoading(true);
                                completeNavigation();
                            }
                        }
                    ]
                );
                return;
            }

            completeNavigation();
        } catch (err) {
            setLoading(false);
            appNotice.show('Couldn’t prepare this transaction. Check your connection and try again.');
        }
    };

    const handlePayLightning = async (skipAuth: boolean = false) => {
        if (!canPayLightning || paymentInFlight.current) return;
        if (!lightningInvoice.trim()) {
            Alert.alert('Invalid input', 'Please enter a valid lightning invoice or address.');
            return;
        }

        const sats = Number(lnAmount);
        if (!/^\d+$/.test(lnAmount) || !Number.isSafeInteger(sats * 1000) || sats <= 0) {
            Alert.alert('Invalid amount', 'Enter a positive whole number of sats.');
            return;
        }
        if (currentLnurlData && (sats * 1000 < currentLnurlData.minSendable || sats * 1000 > currentLnurlData.maxSendable)) {
            Alert.alert('Invalid amount', `Enter between ${Math.ceil(currentLnurlData.minSendable / 1000)} and ${Math.floor(currentLnurlData.maxSendable / 1000)} sats.`);
            return;
        }

        entryRevision.current++;
        const revision = paymentRevision.current;
        paymentInFlight.current = true;
        setLoading(true);
        try {
            if (!skipAuth && !await authenticate_transaction_action('Authorize Lightning payment')) return;
            if (revision !== paymentRevision.current) return;
            const paymentRequest = currentLnurlData
                ? await fetchLnurlInvoice(currentLnurlData.callback, sats * 1000)
                : lightningInvoice.trim();
            if (revision !== paymentRevision.current) return;
            const transaction = await payLightningInvoice(paymentRequest, currentLnurlData || hasFixedAmount ? undefined : sats);
            navigation.navigate('TransactionSuccess', { type: 'lightning', transaction });
        } catch (error: any) {
            console.error("Lightning payment failed:", error);
            Alert.alert('Payment error', error.message || 'Failed to process lightning payment.');
        } finally {
            paymentInFlight.current = false;
            setLoading(false);
        }
    };

    const handleOpenCoinControl = () => {
        Keyboard.dismiss();
        setTimeout(() => {
            const amountSatoshis = parseSats(amount, unit);
            if (!amountSatoshis) return;
            navigation.navigate('CoinControl', {
                targetAmount: amountSatoshis,
                onSelect: (utxos: UTXO[]) => {
                    setSelectedUtxos(utxos);
                }
            });
        }, 200);
    };

    const scanRevision = React.useRef(0);
    useEffect(() => () => { scanRevision.current++; }, [walletId, mode]);
    const handleScanPress = () => {
        entryRevision.current++;
        const revision = ++scanRevision.current;
        navigation.navigate('QRScanner', {
            preserveScheme: true,
            onScanSuccess: data => {
                if (revision !== scanRevision.current) return;
                scanRevision.current++;
                fillRequest(data);
            },
        });
    };

    const formatBalance = (sats: number) => {
        if (mode === 'lightning' || unit === 'sats') return new Intl.NumberFormat('en-US').format(sats);
        return (sats / 100000000).toFixed(8);
    };

    const isCoinControlActive = selectedUtxos && selectedUtxos.length > 0;
    const is_amount_entered = !!parseSats(amount, unit);
    const is_address_entered = recipientAddress.trim().length > 0;
    const is_fee_valid = !isWatchOnly || (selectedFee !== 'custom' || (/^\d+$/.test(customRate) && Number.isSafeInteger(Number(customRate)) && Number(customRate) > 0));
    const is_onchain_form_valid = is_amount_entered && is_address_entered && is_fee_valid;

    const displayBalance = mode === 'lightning' ? lightningBalance : balance;

    return (
        <View style={{ flex: 1 }}><ScrollView
            ref={scrollViewRef}
            style={styles.container}
            contentContainerStyle={[styles.scrollContent, { paddingBottom }]}
            keyboardShouldPersistTaps="handled"
            bounces={false}
        >

            <View style={styles.balanceContainer}>
                <Text style={styles.balanceLabel}>Available to send</Text>
                <TouchableOpacity
                    onPress={() => mode === 'onchain' && navigation.navigate('BalanceDetail', { utxos: utxos })}
                    disabled={mode === 'lightning'}
                >
                    <Text style={styles.balanceText}>
                        {hideBalance ? '*******' : (
                            <>{formatBalance(displayBalance)} {(mode === 'lightning' || unit === 'sats') ? 'sats' : <Text style={styles.orangeSymbol}>₿</Text>}</>
                        )}
                    </Text>
                </TouchableOpacity>
            </View>

            {mode === 'onchain' ? (
                <>
                    <Text style={styles.label}>Recipient address</Text>
                    <View style={styles.inputSpacing}>
                        <View style={[styles.addressInputWrapper, isRecipientAddressFocused && styles.addressInputWrapperFocused]}>
                            <TextInput
                                style={styles.addressInput}
                                multiline={true}
                                numberOfLines={2}
                                scrollEnabled={true}
                                placeholder="Enter a bitcoin address"
                                placeholderTextColor={theme.colors.muted}
                                value={recipientAddress}
                                onChangeText={editRecipient}
                                onFocus={() => {
                                    setIsRecipientAddressFocused(true);
                                    handleInputFocus();
                                }}
                                onBlur={() => setIsRecipientAddressFocused(false)}
                                autoCapitalize="none"
                                autoCorrect={false}
                                spellCheck={false}
                                keyboardAppearance={isDark ? 'dark' : 'light'}
                            />
                            <View style={styles.addressInputRightElements}>
                                <TouchableOpacity onPress={handlePasteFromClipboard} style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Paste address">
                                    <Feather name="clipboard" size={20} color={theme.colors.primary} />
                                </TouchableOpacity>
                                <TouchableOpacity onPress={() => navigation.navigate('AddressBook', { returnScreen: 'Send' })} style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Open address book">
                                    <Feather name="book-open" size={20} color={theme.colors.primary} />
                                </TouchableOpacity>
                                <TouchableOpacity onPress={handleScanPress} style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Scan QR code">
                                    <Feather name="camera" size={20} color={theme.colors.primary} />
                                </TouchableOpacity>
                            </View>
                        </View>
                    </View>

                    <Text style={styles.label}>Amount</Text>
                    <StyledInput
                        placeholder="0.00"
                        value={amount}
                        editable={!loading}
                        onChangeText={value => { entryRevision.current++; requestAddress.current = null; setAmount(value); }}
                        keyboardType={unit === 'BTC' ? 'decimal-pad' : 'number-pad'}
                        onFocus={handleInputFocus}
                        rightElement={
                            <View style={styles.unitSelector}>
                                <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: unit === 'BTC' }} onPress={() => changeUnit('BTC')} style={[styles.unitButton, unit === 'BTC' && styles.unitButtonActive]}>
                                    <Text style={[styles.unitText, unit === 'BTC' && styles.unitTextActive]}>BTC</Text>
                                </TouchableOpacity>
                                <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: unit === 'sats' }} onPress={() => changeUnit('sats')} style={[styles.unitButton, unit === 'sats' && styles.unitButtonActive]}>
                                    <Text style={[styles.unitText, unit === 'sats' && styles.unitTextActive]}>sats</Text>
                                </TouchableOpacity>
                            </View>
                        }
                    />

                    {isWatchOnly ? (
                        <View style={styles.feeSelectorContainer}>
                            <Text style={[styles.label, { marginTop: 16 }]}>Fee rate</Text>
                            <View style={styles.feeOptionsRow}>
                                {(['slow', 'normal', 'fast'] as const).map((key) => (
                                    <TouchableOpacity
                                        key={key}
                                        onPress={() => setSelectedFee(key)}
                                        style={[styles.feeOption, selectedFee === key && styles.feeOptionActive]}
                                    >
                                        <Text style={[styles.feeOptionText, selectedFee === key ? styles.feeOptionTextActive : {}]}>
                                            {key.charAt(0).toUpperCase() + key.slice(1)}
                                        </Text>
                                        <Text style={[styles.feeOptionRate, selectedFee === key ? styles.feeOptionRateActive : {}]}>
                                            {feeOptions?.[key] || '-'} s/vB
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                                <TouchableOpacity
                                    onPress={() => setSelectedFee('custom')}
                                    style={[styles.feeOption, selectedFee === 'custom' && styles.feeOptionActive]}
                                >
                                    <Text style={[styles.feeOptionText, selectedFee === 'custom' ? styles.feeOptionTextActive : {}]}>Custom</Text>
                                    <Text style={[styles.feeOptionRate, selectedFee === 'custom' ? styles.feeOptionRateActive : {}]}>Edit</Text>
                                </TouchableOpacity>
                            </View>
                            {selectedFee === 'custom' && (
                                <View style={styles.customFeeContainer}>
                                    <Text style={styles.customFeeLabel}>Rate (sat/vB):</Text>
                                    <TextInput
                                        style={styles.customFeeInput}
                                        keyboardType="numeric"
                                        value={customRate}
                                        onChangeText={setCustomRate}
                                        onFocus={handleInputFocus}
                                        placeholder="0"
                                        keyboardAppearance={isDark ? 'dark' : 'light'}
                                        placeholderTextColor={theme.colors.muted}
                                    />
                                </View>
                            )}
                        </View>
                    ) : (
                        <View style={styles.feeEstimateRow}>
                            <View style={styles.feeEstimateContent}>
                                <Feather name="zap" size={14} color={theme.colors.muted} />
                                <Text style={styles.feeEstimateText}>
                                    {feeOptions?.normal ? `Fees: ~${feeOptions.normal} sat/vB` : 'Estimating fees...'}
                                </Text>
                            </View>
                        </View>
                    )}

                    <View style={styles.coinControlBanner}>
                        <View style={styles.coinControlHeader}>
                            <View style={styles.row}>
                                <Feather name="layers" size={16} color={theme.colors.primary} />
                                <Text style={styles.coinControlTitle}>Coin control</Text>
                            </View>
                            <TouchableOpacity
                                onPress={handleOpenCoinControl}
                                style={[styles.selectButton, !is_amount_entered && styles.buttonDisabled]}
                                disabled={!is_amount_entered}
                            >
                                <Text style={styles.selectButtonText}>
                                    {isCoinControlActive ? 'Change' : 'Select UTXOs'}
                                </Text>
                            </TouchableOpacity>
                        </View>

                        {isCoinControlActive && (
                            <View style={styles.selectedUtxosRow}>
                                <Text style={styles.selectedUtxosText}>
                                    {selectedUtxos.length} UTXO{selectedUtxos.length !== 1 ? 's' : ''} selected ({formatBalance(selectedUtxos.reduce((s, u) => s + u.value, 0))} {unit})
                                </Text>
                            </View>
                        )}
                    </View>

                    <TouchableOpacity
                        onPress={handleConfirmPress}
                        style={[styles.sendButton, (loading || !is_onchain_form_valid) && styles.buttonDisabled]}
                        disabled={loading || !is_onchain_form_valid}
                    >
                        {loading ? <ActivityIndicator color={theme.colors.bitcoin} /> : (
                            <View style={styles.buttonContentRowCentered}>
                                <Feather name={isWatchOnly ? "upload" : "arrow-up-circle"} size={18} color={theme.colors.inversePrimary} />
                                <Text style={styles.sendButtonText}>
                                    {isWatchOnly ? 'Export transaction' : 'View transaction'}
                                </Text>
                            </View>
                        )}
                    </TouchableOpacity>
                </>
            ) : (
                <>
                    <Text style={styles.label}>{lnurlDomain ? `Paying to ${lnurlDomain}` : 'Lightning invoice'}</Text>
                    <View style={styles.inputSpacing}>
                        <StyledInput
                            placeholder="BOLT11 / LNURL / Lightning address"
                            value={lightningInvoice}
                            editable={!loading}
                            onChangeText={editRecipient}
                            autoCapitalize="none"
                            onFocus={handleInputFocus}
                            spellCheck={false}
                            autoCorrect={false}
                            rightElement={
                                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                    <TouchableOpacity onPress={handlePasteFromClipboard} style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Paste invoice">
                                        <Feather name="clipboard" size={20} color={theme.colors.primary} />
                                    </TouchableOpacity>
                                    <TouchableOpacity onPress={handleScanPress} style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Scan QR code">
                                        <Feather name="camera" size={20} color={theme.colors.primary} />
                                    </TouchableOpacity>
                                </View>
                            }
                        />
                    </View>

                    {!!resolutionError && resolvedLightningInput === currentLightningInput && (
                        <View style={{ marginBottom: 12 }}>
                            <Text style={{ color: theme.colors.error }}>{resolutionError}</Text>
                            {isNetworkRecipient && <TouchableOpacity onPress={() => setResolutionRetry(value => value + 1)} accessibilityRole="button" accessibilityLabel="Retry recipient resolution" style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
                                <Text style={{ color: theme.colors.primary }}>Retry</Text>
                            </TouchableOpacity>}
                        </View>
                    )}

                    <Text style={styles.label}>Amount</Text>
                    <StyledInput
                        placeholder="0"
                        value={lnAmount}
                        onChangeText={value => { entryRevision.current++; setLnAmount(value); }}
                        keyboardType="numeric"
                        onFocus={handleInputFocus}
                        editable={!loading && !(hasFixedAmount && resolvedLightningInput === currentLightningInput)}
                        style={hasFixedAmount && resolvedLightningInput === currentLightningInput ? styles.inputDisabled : {}}
                        rightElement={<Text style={styles.currencyLabel}>sats</Text>}
                    />

                    <View style={styles.feeEstimateRow}>
                        <View style={styles.feeEstimateContent}>
                            <Feather name="zap" size={14} color={theme.colors.muted} />
                            <Text style={styles.feeEstimateText}>
                                {estimatingLnFee
                                    ? 'Estimating routing fee...'
                                    : (lnFeeEstimate !== null
                                        ? `Routing fee: ~${lnFeeEstimate} sats`
                                        : 'Routing fee: -')}
                            </Text>
                        </View>
                    </View>

                    <TouchableOpacity
                        onPress={() => handlePayLightning()}
                        style={[styles.sendButton, { marginTop: 8 }, (loading || !canPayLightning || !lnAmount) && styles.buttonDisabled]}
                        disabled={loading || !canPayLightning || !lnAmount}
                    >
                        {loading ? <ActivityIndicator color={theme.colors.bitcoin} /> : (
                            <View style={styles.buttonContentRowCentered}>
                                <Feather name="zap" size={18} color={theme.colors.inversePrimary} />
                                <Text style={styles.sendButtonText}>Pay invoice</Text>
                            </View>
                        )}
                    </TouchableOpacity>
                </>
            )}
        </ScrollView>{appNotice.pill}</View>
    );
};

const getStyles = (theme: Theme, isDark: boolean) => StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    scrollContent: { padding: 24 },
    balanceContainer: { alignItems: 'center', marginBottom: 24, paddingVertical: 8 },
    balanceLabel: { fontSize: 16, color: theme.colors.muted },
    balanceText: { fontSize: 36, fontWeight: 'bold', color: theme.colors.primary, padding: 0 },
    label: { fontSize: 16, fontWeight: '500', marginBottom: 8, color: theme.colors.primary },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    inputSpacing: { marginBottom: 16 },
    addressInputWrapper: {
        flexDirection: 'row',
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        backgroundColor: theme.colors.surface || theme.colors.background,
        height: 100
    },
    addressInputWrapperFocused: {
        borderColor: theme.colors.bitcoin,
    },
    addressInput: {
        flex: 1,
        paddingHorizontal: 16,
        paddingVertical: 16,
        fontSize: 16,
        fontFamily: 'SpaceMono-Regular',
        color: theme.colors.primary,
        textAlignVertical: 'top'
    },
    inputText: {
        color: theme.colors.primary,
    },
    addressInputRightElements: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingRight: 8,
        paddingTop: 8
    },
    iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    unitSelector: { flexDirection: 'row', backgroundColor: theme.colors.border, borderRadius: 6, marginRight: 8, padding: 2 },
    unitButton: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 5 },
    unitButtonActive: { backgroundColor: theme.colors.primary },
    unitText: { fontWeight: '600', color: theme.colors.muted },
    unitTextActive: { color: theme.colors.inversePrimary },
    coinControlBanner: {
        backgroundColor: theme.colors.surface,
        borderRadius: 8,
        minHeight: 56,
        paddingHorizontal: 16,
        paddingVertical: 8,
        justifyContent: 'center',
        marginBottom: 24,
        marginTop: 16,
        borderWidth: 1,
        borderColor: theme.colors.border,
    },
    coinControlHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 0 },
    coinControlTitle: { fontSize: 16, fontWeight: '500', color: theme.colors.primary },
    selectButton: { backgroundColor: theme.colors.primary, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 6 },
    selectButtonText: { color: theme.colors.inversePrimary, fontSize: 12, fontWeight: '600' },
    selectedUtxosRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.colors.border },
    selectedUtxosText: { fontSize: 13, color: theme.colors.primary },
    feeEstimateRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 16, marginTop: 8 },
    feeEstimateText: { fontSize: 14, color: theme.colors.muted },
    feeEstimateContent: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    sendButton: { backgroundColor: theme.colors.primary, paddingVertical: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center', minHeight: 56 },
    buttonDisabled: { opacity: 0.5 },
    sendButtonText: { color: theme.colors.inversePrimary, fontSize: 16, fontWeight: '600' },
    buttonContentRowCentered: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    orangeSymbol: { color: theme.colors.bitcoin, fontWeight: 'bold' },
    feeSelectorContainer: {
        marginBottom: 16,
    },
    feeOptionsRow: {
        flexDirection: 'row',
        gap: 8,
    },
    feeOption: {
        flex: 1,
        paddingVertical: 8,
        paddingHorizontal: 2,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface,
        alignItems: 'center',
    },
    feeOptionActive: {
        backgroundColor: theme.colors.primary,
        borderColor: theme.colors.primary,
    },
    feeOptionText: {
        color: theme.colors.primary,
        fontWeight: '600',
        fontSize: 12,
    },
    feeOptionTextActive: {
        color: theme.colors.inversePrimary,
    },
    feeOptionRate: {
        color: theme.colors.muted,
        fontSize: 11,
        marginTop: 2,
    },
    feeOptionRateActive: {
        color: theme.colors.inversePrimary,
    },
    customFeeContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 12,
        backgroundColor: theme.colors.surface,
        padding: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
    },
    customFeeLabel: {
        fontSize: 14,
        marginRight: 12,
        color: theme.colors.primary,
    },
    customFeeInput: {
        flex: 1,
        backgroundColor: theme.colors.background,
        borderWidth: 1,
        borderColor: theme.colors.border,
        color: theme.colors.primary,
        borderRadius: 4,
        paddingVertical: 4,
        paddingHorizontal: 8,
        fontSize: 16,
        fontFamily: 'SpaceMono-Regular',
    },
    inputDisabled: {
        opacity: 0.6,
    },
    currencyLabel: {
        fontSize: 16,
        color: theme.colors.primary,
        fontFamily: 'SpaceMono-Bold',
        marginRight: 16,
    }
});

export default SendScreen;
