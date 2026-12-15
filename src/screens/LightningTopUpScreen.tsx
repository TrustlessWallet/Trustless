import { useAppNotice } from '../components/AppNotice';
import React, { useState, useEffect, useMemo } from 'react';
import {
    View,
    StyleSheet,
    TouchableOpacity,
    ActivityIndicator,
    TextInput,
    Alert,
    Platform,
    ScrollView,
    Keyboard
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { Text } from '../components/StyledText';
import { StyledInput } from '../components/StyledInput';
import { useWallet } from '../contexts/WalletContext';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { authenticate_transaction_action } from '../services/authState';
import { calculateTransactionMetrics, calculateVSize, fetchFeeEstimates, fetchUTXOs, broadcastTransaction } from '../services/bitcoin';
import { useKeyboardScroll } from '../hooks/useKeyboardScroll';

export const LightningTopUpScreen: React.FC = () => {
    const { activeWallet, isLightningInitialized } = useWallet();
    return <TransferForm key={JSON.stringify([activeWallet?.id, isLightningInitialized])} />;
};

const TransferForm = () => {
    const mounted = React.useRef(true);
    const submitting = React.useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    const navigation = useNavigation();
    const { theme, isDark } = useTheme();
    const styles = useMemo(() => getStyles(theme), [theme]);

    const { scrollViewRef, handleInputFocus } = useKeyboardScroll({
        basePaddingBottom: styles.scrollContent.paddingBottom,
    });

    const MIN_TOPUP_SATS = 546;

    const {
        activeWallet,
        isLightningInitialized,
        lightningInitError,
        retryLightning,
        getLightningTopUpAddress,
        createAndSignTransaction,
        incrementChangeIndex,
        triggerRefresh
    } = useWallet();
    const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');

    const onchainBalance = useMemo(() => {
        if (!activeWallet) return 0;
        return activeWallet.derivedAddressInfoCache.reduce((acc, curr) => acc + curr.balance, 0);
    }, [activeWallet]);

    const [amountStr, setAmountStr] = useState('');
    const [swapAddress, setSwapAddress] = useState<string | null>(null);
    const [limits, setLimits] = useState<{ minSats: number; maxSats: number } | null>(null);
    const [feeOptions, setFeeOptions] = useState<{ fast: number; normal: number; slow: number } | null>(null);

    const [selectedKey, setSelectedKey] = useState<'slow' | 'normal' | 'fast' | 'custom'>('normal');
    const [currentRate, setCurrentRate] = useState<number>(1);
    const [customRate, setCustomRate] = useState<string>('1');

    const [retry, setRetry] = useState(0);
    const [loadingData, setLoadingData] = useState(true);
    const [reviewStatus, setReviewStatus] = useState<'idle' | 'reviewing' | 'reviewed'>('idle');
    const [executing, setExecuting] = useState(false);

    const [txMetrics, setTxMetrics] = useState<{ fee: number; hex: string; changeIndex: number | null, vsize: number, actualAmount: number } | null>(null);
    const [localValidationErr, setLocalValidationErr] = useState<string | null>(null);
    const [calculationError, setCalculationError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setSwapAddress('');
        setLoadingData(true);
        const initData = async () => {
            appNotice.dismiss();
            try {
                if (!isLightningInitialized) return;

                const [fees, fetchedAddress] = await Promise.all([
                    fetchFeeEstimates(),
                    getLightningTopUpAddress()
                ]);

                if (cancelled) return;
                setFeeOptions(fees);
                setSwapAddress(fetchedAddress);

                setCurrentRate(fees.normal);
                setCustomRate(fees.normal.toString());

            } catch (err: any) {
                if (cancelled) return;
                console.error("[Breez Node UI] Init error:", err);
                setFeeOptions(null);
            } finally {
                if (!cancelled) setLoadingData(false);
            }
        };

        void initData();
        return () => { cancelled = true; };
    }, [isLightningInitialized, activeWallet?.id, retry]);

    useEffect(() => {
        if (reviewStatus === 'reviewed') {
            const timer = setTimeout(() => {
                if (scrollViewRef.current) {
                    scrollViewRef.current.scrollToEnd({ animated: true });
                }
            }, 150);
            return () => clearTimeout(timer);
        }
    }, [reviewStatus]);

    const resetReviewState = () => {
        setTxMetrics(null);
        setCalculationError(null);
        setReviewStatus('idle');
    };

    const handleAmountChange = (t: string) => {
        const cleanText = t;
        setAmountStr(cleanText);
        resetReviewState();

        const numSats = parseInt(cleanText, 10);
        const minRequired = limits ? limits.minSats : MIN_TOPUP_SATS;

        if (cleanText && (!/^\d+$/.test(cleanText) || !Number.isSafeInteger(numSats))) {
            setLocalValidationErr('Enter a whole number of sats.');
        } else if (!cleanText) {
            setLocalValidationErr(null);
        } else if (numSats < minRequired) {
            setLocalValidationErr(`Minimum ${minRequired.toLocaleString()} sats`);
        } else if (limits && numSats > limits.maxSats) {
            setLocalValidationErr(`Maximum ${limits.maxSats.toLocaleString()} sats`);
        } else if (numSats > onchainBalance) {
            setLocalValidationErr("Amount exceeds available balance");
        } else {
            setLocalValidationErr(null);
        }
    };

    const handleFeeSelection = (key: 'slow' | 'normal' | 'fast' | 'custom', rate: number) => {
        setSelectedKey(key);
        if (key !== 'custom') {
            setCurrentRate(rate);
            setCustomRate(rate.toString());
        }
        resetReviewState();
    };

    const handleCustomRateChange = (text: string) => {
        setCustomRate(text);
        resetReviewState();
        if (/^\d+$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) > 0) {
            setCurrentRate(Number(text));
        }
    };

    const invalidRate = selectedKey === 'custom' &&
        (!/^\d+$/.test(customRate) || !Number.isSafeInteger(Number(customRate)) || Number(customRate) < 1);

    const handleReview = async () => {
        Keyboard.dismiss();
        if (!activeWallet || !swapAddress || invalidRate) return;
        const amountSats = parseInt(amountStr, 10);
        const minRequired = limits ? limits.minSats : MIN_TOPUP_SATS;

        if (isNaN(amountSats) || amountSats <= 0 || localValidationErr || amountSats < minRequired) {
            return;
        }

        setReviewStatus('reviewing');
        setCalculationError(null);

        try {
            const fundedAddresses = activeWallet.derivedAddressInfoCache
                .filter(a => a.balance > 0)
                .map(a => a.address);

            if (fundedAddresses.length === 0) throw new Error("No funds available");

            const allUtxos = await fetchUTXOs(fundedAddresses);
            if (allUtxos.length === 0) throw new Error("No UTXOs found");

            allUtxos.sort((a: any, b: any) => b.value - a.value);
            const selectedUtxos = [];
            let accumulated = 0;
            let actualSendAmount = amountSats;
            for (const u of allUtxos) {
                selectedUtxos.push(u);
                accumulated += u.value;
                if (accumulated >= amountSats + Math.ceil(calculateVSize(selectedUtxos.length, 1) * currentRate)) break;
            }

            // Only a full-balance request authorizes deducting fees from the amount.
            if (amountSats === accumulated) {
                actualSendAmount -= Math.ceil(calculateVSize(selectedUtxos.length, 1) * currentRate);
                if (actualSendAmount < minRequired) throw new Error('Amount after fees is below the minimum required.');
            }
            const metrics = calculateTransactionMetrics(selectedUtxos.length, actualSendAmount, accumulated, currentRate);
            if (metrics.change < 0) throw new Error('Insufficient funds for this amount and network fee.');
            if (!mounted.current) return;

            const { txHex, usedChangeIndex } = await createAndSignTransaction(
                swapAddress,
                actualSendAmount,
                selectedUtxos,
                currentRate
            );

            if (!txHex) throw new Error("Failed to generate transaction hex.");

            if (!mounted.current) return;
            setTxMetrics({
                fee: metrics.fee,
                hex: txHex,
                changeIndex: usedChangeIndex,
                vsize: metrics.vsize,
                actualAmount: actualSendAmount
            });
            setReviewStatus('reviewed');

        } catch (err: any) {
            console.error("[Breez Node UI] Calculation Failed:", err);
            setCalculationError(err.message || "Transaction preparation failed");
            setReviewStatus('idle');
        }
    };

    const handleExecuteTopUp = async () => {
        if (!txMetrics || !activeWallet || submitting.current) return;
        submitting.current = true;
        setExecuting(true);
        try {
            if (!await authenticate_transaction_action('Authorize Lightning top-up') || !mounted.current) return;
            try {
                await broadcastTransaction(txMetrics.hex);
            } catch (error) {
                Alert.alert('Broadcast unconfirmed', 'Check transaction history before trying again.');
                return;
            }
            resetReviewState();
            setAmountStr('');
            let message = 'Your transaction was broadcast. Your Lightning balance will update after confirmation.';
            try {
                if (txMetrics.changeIndex !== null) {
                    await incrementChangeIndex(activeWallet.id, txMetrics.changeIndex);
                }
            } catch {
                message += ' Could not save the change index. Refresh your wallet. Do not send again.';
            }
            triggerRefresh();
            Alert.alert('Top-up initiated', message, [{ text: 'OK', onPress: () => navigation.goBack() }]);
        } finally {
            submitting.current = false;
            setExecuting(false);
        }
    };

    const renderAddressChunks = () => {
        if (!swapAddress) return <Text style={styles.addressPreview}>Fetching...</Text>;
        const chunks = swapAddress.match(/.{1,6}/g) || [swapAddress];

        return (
            <Text style={styles.addressPreview} selectable>
                {chunks.map((chunk, index) => {
                    const isEdge = index === 0 || index === chunks.length - 1;
                    return (
                        <Text key={index} style={isEdge ? styles.orangeSymbol : undefined}>
                            {chunk}{index < chunks.length - 1 ? ' ' : ''}
                        </Text>
                    );
                })}
            </Text>
        );
    };

    if (!loadingData && !feeOptions && (isLightningInitialized || lightningInitError)) {
        return (
            <SafeAreaView style={styles.centered}>
                <Text style={styles.loadingText}>
                    {isLightningInitialized ? 'Couldn’t load the top-up address and fees.' : 'Couldn’t connect to Lightning.'}
                </Text>
                <TouchableOpacity style={styles.confirmButton} onPress={() => {
                    if (isLightningInitialized) setRetry(value => value + 1);
                    else void retryLightning().catch(() => appNotice.show('Couldn’t reconnect to Lightning.'));
                }}>
                    <Text style={styles.buttonText}>Try again</Text>
                </TouchableOpacity>
                {appNotice.pill}
            </SafeAreaView>
        );
    }

    if (loadingData || !feeOptions) {
        return (
            <View style={{ flex: 1 }}><SafeAreaView style={styles.centered} edges={['bottom', 'left', 'right']}>
                <ActivityIndicator size="large" color={theme.colors.bitcoin} />
                <Text style={styles.loadingText}>Synchronizing with Lightning Node...</Text>
            </SafeAreaView>{appNotice.pill}</View>
        );
    }

    const minRequired = limits ? limits.minSats : MIN_TOPUP_SATS;
    const displayError = invalidRate ? 'Enter a positive whole fee rate.' : localValidationErr || calculationError;
    const canReview = !executing && !invalidRate && amountStr.length > 0 && !localValidationErr && swapAddress && parseInt(amountStr, 10) >= minRequired;

    return (
        <View style={{ flex: 1 }}><SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
            <View style={{ flex: 1 }}>
                <ScrollView
                    ref={scrollViewRef}
                    contentContainerStyle={styles.scrollContent}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={true}
                    bounces={false}
                >

                    <View style={styles.balanceContainer}>
                        <Text style={styles.balanceLabel}>Available to top up</Text>
                        <Text style={styles.balanceText}>
                            {new Intl.NumberFormat('en-US').format(onchainBalance)} sats
                        </Text>
                    </View>

                    <View style={styles.section}>
                        <Text style={styles.label}>Top-up destination</Text>
                        <View style={styles.addressWrapper}>
                            {renderAddressChunks()}
                        </View>
                    </View>

                    <View style={styles.feeSelectorContainer}>
                        <Text style={styles.label}>Fee</Text>
                        <View style={styles.feeOptionsRow}>
                            {(['slow', 'normal', 'fast'] as const).map((key) => (
                                <TouchableOpacity
                                    key={key}
                                    onPress={() => handleFeeSelection(key, feeOptions[key])}
                                    style={[styles.feeOption, selectedKey === key && styles.feeOptionActive]}
                                    disabled={executing || reviewStatus === 'reviewing'}
                                >
                                    <Text style={[styles.feeOptionText, selectedKey === key ? styles.feeOptionTextActive : {}]}>
                                        {key.charAt(0).toUpperCase() + key.slice(1)}
                                    </Text>
                                    <Text style={[styles.feeOptionRate, selectedKey === key ? styles.feeOptionRateActive : {}]}>
                                        {feeOptions[key]} s/vB
                                    </Text>
                                </TouchableOpacity>
                            ))}
                            <TouchableOpacity
                                onPress={() => handleFeeSelection('custom', parseInt(customRate, 10) || 1)}
                                style={[styles.feeOption, selectedKey === 'custom' && styles.feeOptionActive]}
                                disabled={executing || reviewStatus === 'reviewing'}
                            >
                                <Text style={[styles.feeOptionText, selectedKey === 'custom' ? styles.feeOptionTextActive : {}]}>Custom</Text>
                                <Text style={[styles.feeOptionRate, selectedKey === 'custom' ? styles.feeOptionRateActive : {}]}>Edit</Text>
                            </TouchableOpacity>
                        </View>
                        {selectedKey === 'custom' && (
                            <View style={styles.customFeeContainer}>
                                <Text style={styles.customFeeLabel}>Rate (sat/vB):</Text>
                                <TextInput
                                    style={styles.customFeeInput}
                                    keyboardType="numeric"
                                    value={customRate}
                                    onChangeText={handleCustomRateChange}
                                    placeholder="0"
                                    keyboardAppearance={isDark ? 'dark' : 'light'}
                                    placeholderTextColor={theme.colors.muted}
                                    editable={!executing && reviewStatus !== 'reviewing'}
                                />
                            </View>
                        )}
                    </View>

                    <View style={[styles.section, styles.amountSection]}>
                        <Text style={styles.label}>Amount</Text>
                        <StyledInput
                            keyboardType="numeric"
                            value={amountStr}
                            onChangeText={handleAmountChange}
                            onFocus={handleInputFocus}
                            placeholder={`0.00`}
                            editable={!executing && reviewStatus !== 'reviewing'}
                            rightElement={<Text style={styles.currencyLabel}>sats</Text>}
                            blurOnSubmit={false}
                        />

                        <View style={styles.staticErrorContainer}>
                            {!displayError && (!amountStr || parseInt(amountStr, 10) < minRequired) && reviewStatus !== 'reviewed' && (
                                <>
                                    <Feather name="info" size={14} color={theme.colors.muted} />
                                    <Text style={styles.statusText}> Minimum {minRequired.toLocaleString()} sats</Text>
                                </>
                            )}
                            {displayError && (
                                <>
                                    <Feather name="alert-circle" size={14} color={theme.colors.muted} />
                                    <Text style={styles.statusText}> {displayError}</Text>
                                </>
                            )}
                        </View>
                    </View>

                    <View style={styles.summaryBoxWithBorder}>
                        <View style={styles.expandedSummary}>
                            <View style={styles.detailRow}>
                                <Text style={styles.totalLabel}>Amount</Text>
                                <View style={styles.valueContainer}>
                                    <Text style={[styles.value, reviewStatus !== 'reviewed' && styles.valueMuted]}>
                                        {reviewStatus === 'reviewed' && txMetrics ? txMetrics.actualAmount.toLocaleString() : '--'} sats
                                    </Text>
                                </View>
                            </View>
                            <View style={styles.detailRow}>
                                <Text style={styles.totalLabel}>Miner fee</Text>
                                <View style={styles.valueContainer}>
                                    <Text style={[styles.value, reviewStatus !== 'reviewed' && styles.valueMuted]}>
                                        {reviewStatus === 'reviewed' && txMetrics ? txMetrics.fee.toLocaleString() : '--'} sats
                                    </Text>
                                </View>
                            </View>
                            <View style={styles.detailRow}>
                                <Text style={styles.totalLabel}>Total</Text>
                                <Text style={[styles.totalValue, reviewStatus !== 'reviewed' && styles.valueMuted]}>
                                    {reviewStatus === 'reviewed' && txMetrics
                                        ? (txMetrics.actualAmount + txMetrics.fee).toLocaleString()
                                        : '--'} sats
                                </Text>
                            </View>
                        </View>

                        {reviewStatus === 'idle' && (
                            <TouchableOpacity
                                style={[styles.confirmButton, (!canReview || !isLightningInitialized) && styles.buttonDisabled]}
                                onPress={handleReview}
                                disabled={!canReview || !isLightningInitialized}
                            >
                                <View style={styles.buttonContentRowCentered}>
                                    <Feather name="eye" size={18} color={theme.colors.inversePrimary} />
                                    <Text style={styles.buttonText}>Review top-up</Text>
                                </View>
                            </TouchableOpacity>
                        )}

                        {reviewStatus === 'reviewing' && (
                            <View style={styles.confirmButton}>
                                <ActivityIndicator color={theme.colors.bitcoin} />
                            </View>
                        )}

                        {reviewStatus === 'reviewed' && txMetrics && (
                            <TouchableOpacity
                                style={styles.confirmButton}
                                onPress={handleExecuteTopUp}
                                disabled={executing}
                            >
                                {executing ? (
                                    <ActivityIndicator color={theme.colors.bitcoin} />
                                ) : (
                                    <View style={styles.buttonContentRowCentered}>
                                        <Feather name="arrow-up-circle" size={18} color={theme.colors.inversePrimary} />
                                        <Text style={styles.buttonText}>Confirm top-up</Text>
                                    </View>
                                )}
                            </TouchableOpacity>
                        )}
                    </View>

                </ScrollView>
            </View>
        </SafeAreaView>{appNotice.pill}</View>
    );
};

const getStyles = (theme: Theme) => StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.colors.background,
    },
    centered: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: theme.colors.background,
    },
    loadingText: {
        marginTop: 16,
        color: theme.colors.muted,
        fontFamily: 'SpaceMono-Regular',
    },
    scrollContent: {
        padding: 24,
        paddingBottom: 400,
        flexGrow: 1,
    },
    balanceContainer: {
        alignItems: 'center',
        paddingTop: 16,
        paddingBottom: 32,
    },
    balanceLabel: {
        fontSize: 16,
        color: theme.colors.muted,
    },
    balanceText: {
        fontSize: 36,
        fontFamily: 'SpaceMono-Bold',
        fontWeight: 'bold',
        color: theme.colors.primary,
        includeFontPadding: false,
        textAlignVertical: 'center'
    },
    section: {
        marginBottom: 24,
    },
    amountSection: {
        marginBottom: 0,
    },
    label: {
        fontSize: 16,
        fontWeight: '500',
        color: theme.colors.primary,
        marginBottom: 8,
    },
    addressWrapper: {
        backgroundColor: theme.colors.surface,
        padding: 16,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
    },
    currencyLabel: {
        fontSize: 16,
        color: theme.colors.primary,
        fontFamily: 'SpaceMono-Bold',
        marginRight: 16,
    },
    addressPreview: {
        fontSize: 14,
        fontFamily: 'monospace',
        color: theme.colors.primary,
        lineHeight: 22,
    },
    feeSelectorContainer: {
        marginBottom: 24,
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
    summaryBoxWithBorder: {
        marginTop: 8,
        paddingTop: 24,
        borderTopWidth: 1,
        borderColor: theme.colors.border,
    },
    expandedSummary: {
        marginBottom: 4,
    },
    detailRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 12,
    },
    value: {
        fontSize: 16,
        color: theme.colors.primary,
        fontFamily: 'monospace',
    },
    valueMuted: {
        color: theme.colors.muted,
    },
    valueContainer: {
        alignItems: 'flex-end',
    },
    totalLabel: {
        fontSize: 16,
        color: theme.colors.primary,
    },
    totalValue: {
        fontSize: 16,
        color: theme.colors.primary,
        fontFamily: 'monospace',
    },
    orangeSymbol: {
        color: theme.colors.bitcoin,
        fontWeight: 'bold',
    },
    confirmButton: {
        backgroundColor: theme.colors.primary,
        paddingVertical: 16,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 56,
    },
    buttonDisabled: {
        opacity: 0.5,
    },
    buttonText: {
        color: theme.colors.inversePrimary,
        fontSize: 16,
        fontWeight: '600',
    },
    buttonContentRowCentered: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
    },
    staticErrorContainer: {
        minHeight: 24,
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 6,
    },
    statusText: {
        fontSize: 14,
        color: theme.colors.muted,
        flex: 1,
    },
});