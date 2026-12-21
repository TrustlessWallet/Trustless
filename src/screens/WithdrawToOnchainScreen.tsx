import { useLiquidityKeyboard } from '../hooks/useLiquidityKeyboard';
import { ActionButton } from '../components/ActionButton';
import type { PrepareSendPaymentResponse } from '@breeztech/breez-sdk-spark-react-native';
import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert, ScrollView, Keyboard } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { Text } from '../components/StyledText';
import { StyledInput } from '../components/StyledInput';
import { useWallet } from '../contexts/WalletContext';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { validateBitcoinAddress } from '../services/bitcoin';
import * as Clipboard from 'expo-clipboard';
import { authenticate_transaction_action } from '../services/authState';


function readFees(speed?: { l1BroadcastFeeSat: bigint; userFeeSat: bigint }) {
    if (speed?.l1BroadcastFeeSat == null || speed.userFeeSat == null) return null;
    const miner = Number(speed.l1BroadcastFeeSat);
    const service = Number(speed.userFeeSat);
    const total = miner + service;
    if (![miner, service, total].every(value => Number.isSafeInteger(value) && value >= 0)) return null;
    return { miner, service, total };
}

type FeeTier = 'slow' | 'normal' | 'fast';

export const WithdrawToOnchainScreen: React.FC = () => {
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
    const navigation = useNavigation<any>();
    const { theme } = useTheme();
    const styles = useMemo(() => getStyles(theme), [theme]);

    const { scrollViewRef, inputEvents, scrollEvents, overlap } = useLiquidityKeyboard();

    const MIN_WITHDRAW_SATS = 1000;

    const {
        activeWallet,
        isLightningInitialized,
        lightningInitError,
        retryLightning,
        lightningBalance,
        prepareWithdrawToOnchain,
        withdrawToOnchain,
        triggerRefresh
    } = useWallet();

    const [amountStr, setAmountStr] = useState('');
    const [destMode, setDestMode] = useState<'own' | 'custom'>('own');
    const [ownAddress, setOwnAddress] = useState<string>('');
    const [customAddress, setCustomAddress] = useState<string>('');
    const [selectedFeeTier, setSelectedFeeTier] = useState<FeeTier>('normal');

    const [reviewStatus, setReviewStatus] = useState<'idle' | 'reviewing' | 'reviewed'>('idle');
    const [executing, setExecuting] = useState(false);

    const [localValidationErr, setLocalValidationErr] = useState<string | null>(null);
    const [calculationError, setCalculationError] = useState<string | null>(null);
    const [txMetrics, setTxMetrics] = useState<{
        fees: Record<FeeTier, ReturnType<typeof readFees>>;
        prepareResponse: PrepareSendPaymentResponse;
        expiresAt: bigint;
    } | null>(null);
    const selectedFees = txMetrics?.fees[selectedFeeTier];

    useEffect(() => {
        if (activeWallet) {
            if (activeWallet.address !== ownAddress) {
                setOwnAddress(activeWallet.address);
                if (destMode === 'own') resetReviewState();
            }
        }
    }, [activeWallet?.address]);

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

    const activeDestination = destMode === 'own' ? ownAddress : customAddress;

    const revision = React.useRef(0);
    const resetReviewState = () => {
        revision.current++;
        setTxMetrics(null);
        setCalculationError(null);
        setReviewStatus('idle');
    };

    const handleAmountChange = (val: string) => {
        setAmountStr(val);
        resetReviewState();

        setLocalValidationErr(val && (!/^\d+$/.test(val) || !Number.isSafeInteger(Number(val)))
            ? 'Enter a whole number of sats.' : null);
    };

    const handleReview = async () => {
        Keyboard.dismiss();
        if (!activeWallet || !activeDestination) return;
        const amountSats = parseInt(amountStr, 10);

        if (isNaN(amountSats) || amountSats <= 0 || localValidationErr) {
            return;
        }

        if (!validateBitcoinAddress(activeDestination)) {
            setCalculationError("Address is invalid");
            return;
        }

        const request = ++revision.current;
        setReviewStatus('reviewing');
        setCalculationError(null);

        try {
            const prepareResponse = await prepareWithdrawToOnchain(activeDestination, amountSats);
            if (!mounted.current || request !== revision.current) return;

            const method = prepareResponse.paymentMethod;
            const quote = method?.tag === 'BitcoinAddress' ? method.inner.feeQuote : undefined;
            const fees = {
                slow: readFees(quote?.speedSlow),
                normal: readFees(quote?.speedMedium),
                fast: readFees(quote?.speedFast),
            };
            const selected = fees[selectedFeeTier];
            if (!selected || !Number.isSafeInteger(amountSats + selected.total)) {
                throw new Error('Invalid withdrawal quote');
            }
            if (!quote || typeof quote.expiresAt !== 'bigint' || quote.expiresAt * 1000n <= BigInt(Date.now())) {
                throw new Error('Withdrawal quote expired');
            }
            setTxMetrics({ fees, prepareResponse, expiresAt: quote.expiresAt * 1000n });
            setReviewStatus('reviewed');
        } catch (err) {
            if (!mounted.current || request !== revision.current) return;
            const message = err instanceof Error ? err.message : '';
            setCalculationError(/insufficient|not enough|balance too low/i.test(message)
                ? 'Not enough Lightning balance to cover the amount and fees.'
                : /amount too low|below minimum/i.test(message)
                    ? 'Amount is too low.'
                    : 'Couldn’t get a withdrawal fee. Try again.');
            setReviewStatus('idle');
        }
    };

    const handleExecuteWithdrawal = async () => {
        if (!txMetrics || !selectedFees || !activeWallet || !activeDestination || submitting.current) return;
        const expired = () => {
            resetReviewState();
            setCalculationError('Fee quote expired. Review the withdrawal again.');
        };
        if (txMetrics.expiresAt <= BigInt(Date.now())) return expired();
        const request = revision.current;
        submitting.current = true;
        setExecuting(true);
        try {
            const authenticated = await authenticate_transaction_action('Authorize Lightning to On-Chain swap');
            if (!authenticated || !mounted.current || request !== revision.current) return;
            if (txMetrics.expiresAt <= BigInt(Date.now())) return expired();
            const status = await withdrawToOnchain(txMetrics.prepareResponse, selectedFeeTier);
            if (!mounted.current || request !== revision.current) return;
            if (status === 'expired') return expired();
            resetReviewState();
            if (status === 'failed') {
                setCalculationError('Withdrawal failed. Review the details before trying again.');
                return;
            }
            setAmountStr('');
            triggerRefresh();
            Alert.alert(
                status === 'completed' ? 'Withdrawal sent' : 'Withdrawal pending',
                status === 'completed' ? 'Your on-chain balance will update after confirmation.'
                    : 'Check Lightning history for updates. Do not send again.',
                [{ text: 'OK', onPress: () => navigation.goBack() }]
            );
        } catch {
            if (!mounted.current || request !== revision.current) return;
            resetReviewState();
            Alert.alert('Withdrawal status unknown', 'Check Lightning history before trying again.');
        } finally {
            submitting.current = false;
            setExecuting(false);
        }
    };

    const renderAddressChunks = (address: string) => {
        if (!address) return null;
        const chunks = address.match(/.{1,6}/g) || [address];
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

    const displayError = localValidationErr || calculationError;
    const canReview = !executing && amountStr.length > 0 && !localValidationErr && activeDestination && parseInt(amountStr, 10) >= MIN_WITHDRAW_SATS;

    return (
        <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
            <View style={{ flex: 1 }}>
                <ScrollView
                    ref={scrollViewRef}
                    {...scrollEvents}
                    contentContainerStyle={[styles.scrollContent, { paddingBottom: 24 + overlap }]}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={true}
                    bounces={false}
                >

                    {!isLightningInitialized && !!lightningInitError && (
                        <TouchableOpacity accessibilityRole="button" onPress={() => {
                            void retryLightning().catch(() => Alert.alert('Couldn’t reconnect to Lightning.'));
                        }}>
                            <Text style={styles.statusText}>Couldn’t connect to Lightning. Tap to retry.</Text>
                        </TouchableOpacity>
                    )}
                    <View style={styles.balanceContainer}>
                        <Text style={styles.balanceLabel}>Available to withdraw</Text>
                        <Text style={styles.balanceText}>
                            {new Intl.NumberFormat('en-US').format(lightningBalance)} sats
                        </Text>
                    </View>

                    <View style={styles.section}>
                        <Text style={styles.label}>Withdraw to</Text>
                        <View style={styles.toggleContainer}>
                            <TouchableOpacity
                                disabled={executing}
                                style={[styles.toggleButton, destMode === 'own' && styles.toggleButtonActive]}
                                onPress={() => { setDestMode('own'); resetReviewState(); }}
                            >
                                <Text style={[styles.toggleText, destMode === 'own' && styles.toggleTextActive]}>My wallet</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                disabled={executing}
                                style={[styles.toggleButton, destMode === 'custom' && styles.toggleButtonActive]}
                                onPress={() => { setDestMode('custom'); resetReviewState(); }}
                            >
                                <Text style={[styles.toggleText, destMode === 'custom' && styles.toggleTextActive]}>External</Text>
                            </TouchableOpacity>
                        </View>

                        {destMode === 'own' ? (
                            <View style={styles.ownAddressContainer}>
                                <Text style={styles.label}>Address</Text>
                                <View style={styles.addressWrapper}>
                                    {renderAddressChunks(ownAddress)}
                                </View>
                                <Text style={styles.derivationPathText}>
                                    Derivation path: {activeWallet?.derivation_path || "m/84'/0'/0'"}/0/{activeWallet?.receiveAddressIndex}
                                </Text>
                            </View>
                        ) : (
                            <View style={styles.customAddressWrapper}>
                                <Text style={styles.label}>Address</Text>
                                <StyledInput
                                    {...inputEvents}
                                    editable={!executing}
                                    value={customAddress}
                                    onChangeText={(t) => { setCustomAddress(t); resetReviewState(); }}
                                    placeholder="bc1q..."
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    spellCheck={false}
                                    rightElement={
                                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                            <TouchableOpacity
                                                disabled={executing}
                                                accessibilityRole="button" accessibilityLabel="Paste withdrawal address" onPress={async () => {
                                                    const version = revision.current;
                                                    try {
                                                        const text = await Clipboard.getStringAsync();
                                                        if (version !== revision.current || submitting.current || !mounted.current) return;
                                                        if (!text.trim()) return setCalculationError('The clipboard is empty.');
                                                        setCustomAddress(text.trim());
                                                        resetReviewState();
                                                    } catch {
                                                        if (version === revision.current) setCalculationError('Couldn’t paste. Try again.');
                                                    }
                                                }}
                                                style={styles.iconButton}
                                            >
                                                <Feather name="clipboard" size={20} color={theme.colors.primary} />
                                            </TouchableOpacity>

                                            <TouchableOpacity disabled={executing} accessibilityRole="button" accessibilityLabel="Scan withdrawal address" onPress={() => {
                                                const params = {
                                                    onScanSuccess: (data: string) => {
                                                        setCustomAddress(data);
                                                        resetReviewState();
                                                    }
                                                };
                                                navigation.navigate('QRScanner', params);
                                            }} style={styles.iconButton}>
                                                <Feather name="camera" size={20} color={theme.colors.primary} />
                                            </TouchableOpacity>
                                        </View>
                                    }
                                />
                                {customAddress.length > 0 && (
                                    <View style={{ marginTop: 8 }}>
                                        {renderAddressChunks(customAddress)}
                                    </View>
                                )}
                            </View>
                        )}
                    </View>

                    <View style={styles.feeSelectorContainer}>
                        <Text style={styles.label}>On-chain settlement priority</Text>
                        <View style={styles.feeOptionsContainer}>
                            <View style={styles.feeOptionsRow}>
                                {(['slow', 'normal', 'fast'] as const).map((key) => (
                                    <TouchableOpacity
                                        key={key}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected: selectedFeeTier === key }}
                                        onPress={() => { if (selectedFeeTier !== key) { setSelectedFeeTier(key); resetReviewState(); } }}
                                        style={[styles.feeOption, selectedFeeTier === key && styles.feeOptionActive]}
                                        disabled={executing || reviewStatus === 'reviewing'}
                                    >
                                        <Text style={[styles.feeOptionText, selectedFeeTier === key ? styles.feeOptionTextActive : {}]}>
                                            {key.charAt(0).toUpperCase() + key.slice(1)}
                                        </Text>
                                        {txMetrics?.fees[key] && (
                                            <Text style={[styles.feeOptionRate, selectedFeeTier === key && styles.feeOptionRateActive]}>
                                                {txMetrics.fees[key].total.toLocaleString()} sats
                                            </Text>
                                        )}
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </View>
                    </View>

                    <View style={[styles.section, styles.amountSection]}>
                        <Text style={styles.label}>Amount</Text>
                        <StyledInput
                            {...inputEvents}
                            keyboardType="numeric"
                            value={amountStr}
                            onChangeText={handleAmountChange}
                            placeholder="0.00"
                            editable={!executing && reviewStatus !== 'reviewing'}
                            rightElement={<Text style={styles.currencyLabel}>sats</Text>}
                            blurOnSubmit={false}
                        />

                        <View style={styles.staticErrorContainer}>
                            {!displayError && (!amountStr || parseInt(amountStr, 10) < MIN_WITHDRAW_SATS) && reviewStatus !== 'reviewed' && (
                                <>
                                    <Feather name="info" size={14} color={theme.colors.muted} />
                                    <Text style={styles.statusText}> Minimum {MIN_WITHDRAW_SATS} sats</Text>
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
                                        {reviewStatus === 'reviewed' && txMetrics ? amountStr : '--'} sats
                                    </Text>
                                </View>
                            </View>
                            <View style={styles.detailRow}>
                                <Text style={styles.totalLabel}>Miner fee</Text>
                                <View style={styles.valueContainer}>
                                    <Text style={[styles.value, reviewStatus !== 'reviewed' && styles.valueMuted]}>
                                        {reviewStatus === 'reviewed' && selectedFees ? selectedFees.miner.toLocaleString() : '--'} sats
                                    </Text>
                                </View>
                            </View>
                            <View style={styles.detailRow}>
                                <Text style={styles.totalLabel}>LSP fee</Text>
                                <View style={styles.valueContainer}>
                                    <Text style={[styles.value, reviewStatus !== 'reviewed' && styles.valueMuted]}>
                                        {reviewStatus === 'reviewed' && selectedFees ? selectedFees.service.toLocaleString() : '--'} sats
                                    </Text>
                                </View>
                            </View>
                            <View style={styles.detailRow}>
                                <Text style={styles.totalLabel}>Total</Text>
                                <Text style={[styles.totalValue, reviewStatus !== 'reviewed' && styles.valueMuted]}>
                                    {reviewStatus === 'reviewed' && selectedFees && amountStr
                                        ? (parseInt(amountStr, 10) + selectedFees.total).toLocaleString()
                                        : '--'} sats
                                </Text>
                            </View>
                        </View>

                        {reviewStatus === 'reviewed' && txMetrics ? (
                            <ActionButton label="Confirm withdrawal" icon="arrow-down-circle"
                                onPress={handleExecuteWithdrawal} busy={executing} />
                        ) : (
                            <ActionButton label="Review withdrawal" icon="eye" onPress={handleReview}
                                disabled={!canReview || !isLightningInitialized}
                                busy={reviewStatus === 'reviewing'} busyLabel="Getting withdrawal fees" />
                        )}
                    </View>
                </ScrollView>
            </View>
        </SafeAreaView>
    );
};

const getStyles = (theme: Theme) => StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.colors.background,
    },
    scrollContent: {
        padding: 24,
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
    currencyLabel: {
        fontSize: 16,
        color: theme.colors.primary,
        fontFamily: 'SpaceMono-Bold',
        marginRight: 16,
    },
    toggleContainer: {
        flexDirection: 'row',
        backgroundColor: theme.colors.surface,
        borderRadius: 8,
        padding: 4,
        marginBottom: 24,
        borderWidth: 1,
        borderColor: theme.colors.border,
    },
    toggleButton: {
        flex: 1,
        paddingVertical: 12,
        alignItems: 'center',
        borderRadius: 6,
    },
    toggleButtonActive: {
        backgroundColor: theme.colors.primary,
    },
    toggleText: {
        color: theme.colors.muted,
        fontWeight: '600',
        fontSize: 14,
    },
    toggleTextActive: {
        color: theme.colors.inversePrimary,
    },
    ownAddressContainer: {
        marginTop: 4,
    },
    addressWrapper: {
        backgroundColor: theme.colors.surface,
        padding: 16,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        marginBottom: 10,
    },
    customAddressWrapper: {
        marginTop: 4,
    },
    iconButton: {
        padding: 8,
    },
    addressPreview: {
        fontSize: 14,
        fontFamily: 'monospace',
        color: theme.colors.primary,
        lineHeight: 22,
    },
    derivationPathText: {
        fontSize: 12,
        color: theme.colors.muted,
        fontFamily: 'monospace',
    },
    feeSelectorContainer: {
        marginBottom: 24,
    },
    feeOptionsContainer: {
        backgroundColor: theme.colors.surface,
        borderRadius: 8,
        padding: 4,
        borderWidth: 1,
        borderColor: theme.colors.border,
    },
    feeOptionsRow: {
        flexDirection: 'row',
        gap: 8,
    },
    feeOption: {
        minHeight: 44,
        justifyContent: 'center',
        flex: 1,
        paddingVertical: 8,
        paddingHorizontal: 2,
        borderRadius: 8,
        backgroundColor: theme.colors.surface,
        alignItems: 'center',
    },
    feeOptionActive: {
        backgroundColor: theme.colors.primary,
    },
    feeOptionText: {
        textAlign: 'center',
        color: theme.colors.primary,
        fontWeight: '600',
        fontSize: 12,
    },
    feeOptionTextActive: {
        color: theme.colors.inversePrimary,
    },
    feeOptionRate: {
        textAlign: 'center',
        color: theme.colors.muted,
        fontSize: 11,
        marginTop: 2,
    },
    feeOptionRateActive: {
        color: theme.colors.inversePrimary,
    },
    staticErrorContainer: {
        minHeight: 24,
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 6,
    },
    statusText: {
        flexShrink: 1,
        fontSize: 14,
        color: theme.colors.muted,
    },
    summaryBoxWithBorder: {
        marginTop: 6,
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
});