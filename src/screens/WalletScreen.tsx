import { useAppNotice } from '../components/AppNotice';
import React, { useState, useEffect, useMemo, useCallback, useRef, useContext } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator, Animated, RefreshControl, Modal, Pressable, Vibration, Easing, useWindowDimensions, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { scanLightningInvoice, finish_nfc_scanning, NfcCancelledError, NfcUnsupportedError } from '../services/nfc';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../components/StyledText';
import { Feather, MaterialIcons } from '@expo/vector-icons';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList, Transaction, LightningTransaction } from '../types';
import { useWallet } from '../contexts/WalletContext';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { formatBitcoinAddressShort } from '../constants/format';
import { useWalletTransactions, useTipHeight } from '../hooks/useBalance';
import { LinearGradient } from 'expo-linear-gradient';
import { GlassView } from '../components/GlassView';
import { resolveLnurlOrAddress } from '../services/lnurl';
import { GestureDetector, Gesture, GestureHandlerRootView } from 'react-native-gesture-handler';
import { authenticate_transaction_action } from '../services/authState';
import { useWalletMode } from '../contexts/WalletModeContext';
import { useTerminalEntry } from '../hooks/useTerminalEntry';
import { NETWORK_NAME } from '../constants/network';
import { RevealContext } from '../contexts/RevealContext';
import { useWalletBackupReminder } from '../hooks/useWalletBackupReminder';


const HIDE_WALLET_BALANCE_KEY = '@hideWalletBalance';
const DEFAULT_WALLET_MODE_KEY = '@defaultWalletMode';
const SHEET_CLOSED_OFFSET = 340;
const SHEET_DISMISS_THRESHOLD = 90;
const NFC_HOLD_DURATION = 400;

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'MainTabs'>;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const btcFormatter = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 8,
    minimumFractionDigits: 8,
});

const formatBalance = (sats: number) => {
    const btc = (sats || 0) / 100000000;
    return btcFormatter.format(btc).replace(/,/g, ' ');
};

const extractSatsFromBolt11 = (invoice: string): number => {
    const match = invoice.toLowerCase().match(/^ln(bc|tb|bcrt)(\d+)([munp]?)/);
    if (!match) return 0;

    const val = parseInt(match[2], 10);
    if (isNaN(val)) return 0;

    const mult = match[3];
    switch (mult) {
        case 'm': return val * 100000;
        case 'u': return val * 100;
        case 'n': return val * 0.1;
        case 'p': return val * 0.0001;
        default: return val * 100000000;
    }
};

const safeHaptic = (style: any) => {
    try {
        Haptics.impactAsync(style).catch(() => Vibration.vibrate());
    } catch {
        Vibration.vibrate();
    }
};

const WalletScreen = () => {
    const { height: screenHeight } = useWindowDimensions();
    const { theme } = useTheme();
    const styles = useMemo(() => getStyles(theme, screenHeight), [theme, screenHeight]);

    const navigation = useNavigation<NavigationProp>();
    const insets = useSafeAreaInsets();
    const { setMode: setAppMode, changing: modeChanging, showTerminal } = useWalletMode();

    const {
        activeWallet,
        loading: walletLoading,
        bootstrapError,
        retryBootstrap,
        triggerRefresh,
        lightningBalance,
        lightningTransactions,
        isLightningInitialized,
        lightningInitError,
        lightningSyncing,
        isWalletSwitching
    } = useWallet();
  const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');

    const [hideBalance, setHideBalance] = useState(true);
    const [balancePreferenceReady, setBalancePreferenceReady] = useState(false);
    const [modePreferenceReady, setModePreferenceReady] = useState(false);
    const modeChosenByUser = useRef(false);
    const [isLightningMode, setIsLightningMode] = useState(false);
    const [isManualRefreshing, setIsManualRefreshing] = useState(false);
    const [isSheetMounted, setIsSheetMounted] = useState(false);
    const refreshDrag = useRef({ armed: false, dragging: false, distance: 0, releasedAt: 0 });

    const isFocused = useIsFocused();
    const reveal = useContext(RevealContext);
    const { walletId: backupReminderWalletId, ready: backupReminderReady } = useWalletBackupReminder(activeWallet?.type === 'standard' ? activeWallet.id : null, NETWORK_NAME, isFocused);
    const focusedRef = useRef(isFocused);
    focusedRef.current = isFocused;
    useTipHeight(!reveal && !!activeWallet && isFocused && !isLightningMode);
    const scrollY = useRef(new Animated.Value(0)).current;

    const sheetTranslateY = useRef(new Animated.Value(SHEET_CLOSED_OFFSET)).current;

    const backdropOpacity = sheetTranslateY.interpolate({
        inputRange: [0, SHEET_CLOSED_OFFSET],
        outputRange: [1, 0],
        extrapolate: 'clamp',
    });

    const shadowOpacity = scrollY.interpolate({
        inputRange: [100, 140],
        outputRange: [0, 1],
        extrapolate: 'clamp',
    });

    const onchainBalance = useMemo(() => {
        if (!activeWallet) return 0;
        return activeWallet.derivedAddressInfoCache.reduce((acc, curr) => acc + curr.balance, 0);
    }, [activeWallet]);

    const displayBalance = isLightningMode ? lightningBalance : onchainBalance;

    const queryAddresses = useMemo(() => {
        if (!activeWallet) return [];
        const changeAddresses = activeWallet.derivedChangeAddresses.map(a => a.address);
        const infoCache = activeWallet.derivedAddressInfoCache;
        const usedAddresses = infoCache.filter(i => i.tx_count > 0 || i.balance > 0).map(i => i.address);
        return [...new Set([...usedAddresses, ...changeAddresses])];
    }, [activeWallet]);

    const [isScanningNfc, setIsScanningNfc] = useState(false);

    const pressScale = useRef(new Animated.Value(1)).current;
    const holdCharge = useRef(new Animated.Value(0)).current;
    const ring1 = useRef(new Animated.Value(0)).current;
    const ring2 = useRef(new Animated.Value(0)).current;
    const nfcPulseAnim = useRef(new Animated.Value(1)).current;

    const {
        data: onchainTransactions,
        isLoading: loadingTxs,
        isError: transactionsUnavailable,
        refetch: refetchTxs,
    } = useWalletTransactions(
        activeWallet?.id,
        queryAddresses,
        10,
        0,
        !reveal,
    );

    // Make the Lightning switch show activity during both initialization and
    // background synchronization, while keeping the cached balance visible.
    const isLightningLoading = !!activeWallet && activeWallet.type !== 'watch-only' &&
        ((!isLightningInitialized && !lightningInitError) || lightningSyncing);
    const isToggleDisabled = isWalletSwitching || activeWallet?.type === 'watch-only';

    // Explicitly stops and resets the native-driven sonar ring animations.
    // Used before navigating away from a successful NFC scan, since relying
    // solely on the isScanningNfc-triggered effect can race against the native
    // thread being busy with the screen transition, leaving a ring frozen
    // mid-frame instead of cleanly resetting to invisible.
    const resetNfcVisuals = useCallback(() => {
        ring1.stopAnimation();
        ring2.stopAnimation();
        nfcPulseAnim.stopAnimation();
        ring1.setValue(0);
        ring2.setValue(0);
        nfcPulseAnim.setValue(1);
    }, [ring1, ring2, nfcPulseAnim]);

    useEffect(() => {
        if (!isScanningNfc) {
            Animated.timing(holdCharge, {
                toValue: 0,
                duration: 200,
                useNativeDriver: false,
            }).start();
        }
    }, [isScanningNfc, holdCharge]);

    useEffect(() => {
        let loop1: Animated.CompositeAnimation | null = null;
        let loop2: Animated.CompositeAnimation | null = null;
        let pulseLoop: Animated.CompositeAnimation | null = null;
        let staggerTimeout: ReturnType<typeof setTimeout> | null = null;

        if (isScanningNfc) {
            ring1.setValue(0);
            ring2.setValue(0);
            nfcPulseAnim.setValue(1);

            loop1 = Animated.loop(
                Animated.timing(ring1, {
                    toValue: 1,
                    duration: 1300,
                    easing: Easing.out(Easing.quad),
                    useNativeDriver: true,
                })
            );
            loop1.start();

            staggerTimeout = setTimeout(() => {
                loop2 = Animated.loop(
                    Animated.timing(ring2, {
                        toValue: 1,
                        duration: 1300,
                        easing: Easing.out(Easing.quad),
                        useNativeDriver: true,
                    })
                );
                loop2.start();
            }, 650);

            pulseLoop = Animated.loop(
                Animated.sequence([
                    Animated.timing(nfcPulseAnim, {
                        toValue: 0.4,
                        duration: 600,
                        easing: Easing.inOut(Easing.ease),
                        useNativeDriver: true,
                    }),
                    Animated.timing(nfcPulseAnim, {
                        toValue: 1,
                        duration: 600,
                        easing: Easing.inOut(Easing.ease),
                        useNativeDriver: true,
                    }),
                ])
            );
            pulseLoop.start();

        } else {
            ring1.setValue(0);
            ring2.setValue(0);
            nfcPulseAnim.setValue(1);
        }

        return () => {
            loop1?.stop();
            loop2?.stop();
            pulseLoop?.stop();
            if (staggerTimeout) clearTimeout(staggerTimeout);
        };
    }, [isScanningNfc, ring1, ring2, nfcPulseAnim]);

    const ring1Scale = ring1.interpolate({ inputRange: [0, 1], outputRange: [1, 1.35] });
    const ring1Opacity = ring1.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.45, 0] });
    const ring2Scale = ring2.interpolate({ inputRange: [0, 1], outputRange: [1, 1.35] });
    const ring2Opacity = ring2.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.45, 0] });

    const holdChargeHeight = holdCharge.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 60],
        extrapolate: 'clamp',
    });

    const openLiquiditySheet = useCallback(() => {
        setIsSheetMounted(true);
        sheetTranslateY.setValue(SHEET_CLOSED_OFFSET);
        Animated.spring(sheetTranslateY, {
            toValue: 0,
            useNativeDriver: true,
            damping: 20,
            stiffness: 220,
            mass: 0.9,
        }).start();
    }, [sheetTranslateY]);

    const closeLiquiditySheet = useCallback((onDone?: () => void) => {
        Animated.timing(sheetTranslateY, {
            toValue: SHEET_CLOSED_OFFSET,
            duration: 200,
            useNativeDriver: true,
        }).start(() => {
            setIsSheetMounted(false);
            onDone?.();
        });
    }, [sheetTranslateY]);

    const dragStartY = useRef(0);

    const panGesture = Gesture.Pan()
        .activeOffsetY(10)
        .failOffsetX([-15, 15])
        .runOnJS(true)
        .onStart(() => {
            dragStartY.current = 0;
        })
        .onUpdate((e) => {
            if (e.translationY > 0) {
                sheetTranslateY.setValue(e.translationY);
            }
        })
        .onEnd((e) => {
            if (e.translationY > SHEET_DISMISS_THRESHOLD || e.velocityY > 800) {
                closeLiquiditySheet();
            } else {
                Animated.spring(sheetTranslateY, {
                    toValue: 0,
                    useNativeDriver: true,
                    damping: 20,
                    stiffness: 220,
                    mass: 0.9,
                }).start();
            }
        });

    const handleNfcPay = useCallback(async () => {
    appNotice.dismiss();
        if (isScanningNfc) return;

        safeHaptic(Haptics.ImpactFeedbackStyle.Medium);

        // Prompt Face ID / Passcode before opening the NFC scanner
        const authenticated = await authenticate_transaction_action('Authorize Tap to Pay');
        if (!authenticated) {
            return;
        }

        setIsScanningNfc(true);
        try {
            const payload = await scanLightningInvoice();

            if (!payload) {
                appNotice.show("This NFC tag doesn’t contain payment details.");
                return;
            }

            const savedLimit = await AsyncStorage.getItem('@tapToPayLimit');
            const limitSats = savedLimit !== null ? parseInt(savedLimit, 10) : 100000;

            let invoiceSats = 0;
            let shouldAutoConfirm = false;

            try {
                const lnurlData = await resolveLnurlOrAddress(payload);

                if (lnurlData && lnurlData.tag === 'payRequest') {
                    const minSats = Number(lnurlData.minSendable) / 1000;
                    const maxSats = Number(lnurlData.maxSendable) / 1000;

                    if (minSats === maxSats && minSats > 0) {
                        invoiceSats = minSats;
                        shouldAutoConfirm = invoiceSats > 0 && invoiceSats <= limitSats;
                    }
                } else {
                    invoiceSats = extractSatsFromBolt11(payload);
                    shouldAutoConfirm = invoiceSats > 0 && invoiceSats <= limitSats;
                }
            } catch (e) {
                invoiceSats = extractSatsFromBolt11(payload);
                shouldAutoConfirm = invoiceSats > 0 && invoiceSats <= limitSats;
            }

            navigation.navigate('Send', {
                mode: 'lightning',
                prefill: payload,
                autoConfirm: shouldAutoConfirm
            } as any);

            // Reset immediately rather than waiting on the isScanningNfc effect,
            // which can lose the race against the native thread handling the
            // screen transition above.
            resetNfcVisuals();

        } catch (err) {
            if (err instanceof NfcCancelledError) {
            } else if (err instanceof NfcUnsupportedError) {
                appNotice.show("This device doesn’t support NFC.");
            } else {
                appNotice.show("Couldn’t read this NFC tag. Try again.");
            }
        } finally {
            setIsScanningNfc(false);
            finish_nfc_scanning();
        }
    }, [isScanningNfc, navigation, resetNfcVisuals, appNotice.show, appNotice.dismiss]);

    const handleSendPressIn = useCallback(() => {
        if (isLightningMode) {
            Animated.spring(pressScale, {
                toValue: 0.94,
                useNativeDriver: true,
                speed: 40,
                bounciness: 3,
            }).start();

            safeHaptic(Haptics.ImpactFeedbackStyle.Light);
            holdCharge.setValue(0);
            Animated.timing(holdCharge, {
                toValue: 1,
                duration: NFC_HOLD_DURATION,
                easing: Easing.linear,
                useNativeDriver: false,
            }).start();
        }
    }, [isLightningMode, pressScale, holdCharge]);

    const handleSendPressOut = useCallback(() => {
        if (isLightningMode) {
            Animated.spring(pressScale, {
                toValue: 1,
                useNativeDriver: true,
                speed: 40,
                bounciness: 3,
            }).start();

            if (!isScanningNfc) {
                Animated.timing(holdCharge, {
                    toValue: 0,
                    duration: 150,
                    useNativeDriver: false,
                }).start();
            }
        }
    }, [isLightningMode, isScanningNfc, holdCharge, pressScale]);

    const walletAddressesSet = useMemo(() => {
        if (!activeWallet) return new Set<string>();
        return new Set([
            ...(activeWallet.derivedReceiveAddresses.map(a => a.address) ?? []),
            ...(activeWallet.derivedChangeAddresses.map(a => a.address) ?? [])
        ]);
    }, [activeWallet]);

    useEffect(() => {
        let current = true;
        const loadPreference = async () => {
            const savedPref = await AsyncStorage.getItem(HIDE_WALLET_BALANCE_KEY);
            if (current) setHideBalance(savedPref === 'true');
        };
        if (isFocused) {
            void loadPreference().catch(() => {}).finally(() => { if (current) setBalancePreferenceReady(true); });
        }
        return () => { current = false; };
    }, [isFocused]);

    // Safety net: whenever this screen regains focus (closing Send, Receive,
    // etc.), hard-reset the NFC button's visual state regardless of how it was
    // left. This guarantees a stuck/frozen ring animation can never persist
    // across a screen visit, even if some other path leaves it inconsistent.
    useEffect(() => {
        if (isFocused) {
            resetNfcVisuals();
            holdCharge.stopAnimation();
            holdCharge.setValue(0);
            pressScale.stopAnimation();
            pressScale.setValue(1);
            if (isScanningNfc) {
                setIsScanningNfc(false);
            }
        }
    }, [isFocused]);

    useEffect(() => {
        refreshDrag.current = { armed: false, dragging: false, distance: 0, releasedAt: 0 };
    }, [isFocused]);

    useEffect(() => {
        const loadInitialWalletMode = async () => {
            const savedMode = await AsyncStorage.getItem(DEFAULT_WALLET_MODE_KEY);
            if (!modeChosenByUser.current && savedMode === 'Lightning') setIsLightningMode(true);
        };
        void loadInitialWalletMode().catch(() => {}).finally(() => setModePreferenceReady(true));
    }, []);


    useEffect(() => {
        if (activeWallet?.type === 'watch-only' && isLightningMode) {
            setIsLightningMode(false);
        }
    }, [activeWallet?.type, isLightningMode]);

    const revealReady = isFocused && !!activeWallet && !walletLoading && !loadingTxs &&
        backupReminderReady && balancePreferenceReady && modePreferenceReady;
    useEffect(() => {
        if (!reveal || !revealReady) return;
        const frame = requestAnimationFrame(reveal);
        return () => cancelAnimationFrame(frame);
    }, [reveal, revealReady]);

    const refreshEpoch = useRef(0);
    const manualRefreshRef = useRef(false);
    useEffect(() => {
        ++refreshEpoch.current;
        manualRefreshRef.current = false;
        setIsManualRefreshing(false);
        refreshDrag.current = { armed: false, dragging: false, distance: 0, releasedAt: 0 };
        return () => { ++refreshEpoch.current; };
    }, [activeWallet?.id, isLightningMode]);
    useEffect(() => { scrollY.setValue(0); }, [activeWallet?.id, scrollY]);

    const onRefresh = useCallback(async () => {
    appNotice.dismiss();
        // Ignore refresh events caused by inset/layout changes or a tiny pull.
        const gesture = refreshDrag.current;
        refreshDrag.current = { armed: false, dragging: false, distance: 0, releasedAt: 0 };
        const intentionalIosPull = gesture.armed && gesture.distance >= 48 &&
            (gesture.dragging || Date.now() - gesture.releasedAt < 250);
        // Android's SwipeRefreshLayout supplies its own threshold; its list
        // does not produce the negative overscroll offsets that iOS does.
        if (!isFocused || (Platform.OS === 'ios' && !intentionalIosPull) || manualRefreshRef.current || isWalletSwitching) return;
        const epoch = refreshEpoch.current;
        manualRefreshRef.current = true;
        setIsManualRefreshing(true);
        try {
            const tasks = isLightningMode
                ? [triggerRefresh('lightning')]
                : [triggerRefresh('onchain'), refetchTxs()];
            const results = await Promise.allSettled(tasks);
            const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
            if (failed) throw failed.reason;
        } catch (error) {
            if (focusedRef.current && epoch === refreshEpoch.current) appNotice.show("Couldn’t refresh your wallet. Try again.");
        } finally {
            if (epoch === refreshEpoch.current) {
                manualRefreshRef.current = false;
                setIsManualRefreshing(false);
            }
        }
    }, [isLightningMode, isFocused, triggerRefresh, refetchTxs, isWalletSwitching, appNotice.show, appNotice.dismiss]);


    const toggleMode = () => {
        modeChosenByUser.current = true;
        setIsLightningMode(currentMode => !currentMode);
    };

    const renderTransactionItem = useCallback(({ item }: { item: any }) => {
        const isLightning = 'paymentHash' in item;

        if (isLightning) {
            const lnTx = item as LightningTransaction;
            const isSend = lnTx.type === 'send';
            const txDate = new Date(lnTx.paymentTime * 1000).toLocaleString();
            const amountSats = Math.floor(lnTx.amountMsat / 1000);

            return (
                <TouchableOpacity style={styles.txRow} onPress={() => navigation.navigate('TransactionDetails', { transaction: lnTx })}>
                    <Feather name={isSend ? "arrow-up" : "arrow-down"} size={24} color={theme.colors.primary} style={styles.txIcon} />
                    <View style={styles.txDetails}>
                        <Text style={styles.txType}>{isSend ? "Send" : "Receive"}</Text>
                        <Text style={styles.txAddress} numberOfLines={1} ellipsizeMode="middle">{lnTx.description || 'Lightning payment'}</Text>
                        <Text style={styles.txDate}>{txDate}</Text>
                    </View>
                    <View style={styles.txAmountContainer}>
                        <Text style={styles.txAmount}>
                            {hideBalance ? '*******' : (
                                <>{isSend ? '-' : '+'} {formatBalance(amountSats)} <Text style={styles.orangeSymbol}>₿</Text></>
                            )}
                        </Text>
                        <Text style={styles.txStatus}>
                            {lnTx.status === 'complete' ? 'Completed' : lnTx.status === 'failed' ? 'Failed' : 'Pending'}
                        </Text>
                    </View>
                </TouchableOpacity>
            );
        }

        const ocTx = item as Transaction;
        const isSend = ocTx.type === 'send';
        let otherAddress = 'Multiple';

        if (isSend) {
            const externalOutputs = ocTx.vout.filter(o => !walletAddressesSet.has(o.scriptpubkey_address));
            if (externalOutputs.length === 1) otherAddress = externalOutputs[0].scriptpubkey_address;
        } else {
            const externalInputs = ocTx.vin.filter(i => !walletAddressesSet.has(i.prevout?.scriptpubkey_address));
            if (externalInputs.length === 1) otherAddress = externalInputs[0].prevout.scriptpubkey_address;
        }

        const txDate = ocTx.status.block_time ? new Date(ocTx.status.block_time * 1000).toLocaleString() : 'Pending confirmation';

        return (
            <TouchableOpacity style={styles.txRow} onPress={() => navigation.navigate('TransactionDetails', { transaction: ocTx })}>
                <Feather name={isSend ? "arrow-up" : "arrow-down"} size={24} color={theme.colors.primary} style={styles.txIcon} />
                <View style={styles.txDetails}>
                    <Text style={styles.txType}>{isSend ? "Send" : "Receive"}</Text>
                    <Text style={styles.txAddress}>
                        {isSend ? "To" : "From"} {formatBitcoinAddressShort(otherAddress || 'Unknown')}
                    </Text>
                    <Text style={styles.txDate}>{txDate}</Text>
                </View>
                <View style={styles.txAmountContainer}>
                    <Text style={styles.txAmount}>
                        {hideBalance ? '*******' : (
                            <>{isSend ? '-' : '+'} {formatBalance(ocTx.amount)} <Text style={styles.orangeSymbol}>₿</Text></>
                        )}
                    </Text>
                    <Text style={styles.txStatus}>{ocTx.status.confirmed ? 'Confirmed' : 'Pending'}</Text>
                </View>
            </TouchableOpacity>
        );
    }, [walletAddressesSet, hideBalance, theme, navigation, styles]);

    const displayTransactions = isLightningMode
        ? [...lightningTransactions].sort((a, b) => b.paymentTime - a.paymentTime)
        : (onchainTransactions || []);
    const recentTransactions = displayTransactions.slice(0, 3);

    const modeGlassScale = useRef(new Animated.Value(1)).current;
    const nameGlassScale = useRef(new Animated.Value(1)).current;
    const animateGlass = (scale: Animated.Value, pressed: boolean) => {
        Animated.spring(scale, {
            toValue: pressed ? 1.025 : 1, stiffness: 300, damping: 23, mass: 0.8, useNativeDriver: true,
        }).start();
    };
    const toggleIconElement = (
        <Animated.View style={{ transform: [{ scale: modeGlassScale }] }}>
            <GlassView style={{ overflow: 'visible' }} width={68} height={36} shape="capsule" interactive={true}>
                <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%', paddingHorizontal: 2, justifyContent: 'space-between' }}>
                    <View style={[styles.iconWrapper, !isLightningMode && styles.iconWrapperActive]}>
                        <MaterialIcons name="link" size={18} color={!isLightningMode ? theme.colors.inversePrimary : theme.colors.muted} />
                    </View>
                    <View style={[styles.iconWrapper, isLightningMode && styles.iconWrapperActive]}>
                        {isLightningLoading ? (
                            <ActivityIndicator
                                size={18}
                                color={theme.colors.bitcoin}
                                style={{ transform: [{ scale: 0.8 }] }}
                            />
                        ) : (
                            <MaterialIcons name="bolt" size={18} color={isLightningMode ? theme.colors.inversePrimary : (!isLightningInitialized ? theme.colors.border : theme.colors.muted)} />
                        )}
                    </View>
                </View>
            </GlassView>
        </Animated.View>
    );

    const { openTerminal, busy: terminalChanging } = useTerminalEntry(activeWallet, modeChanging, setAppMode, isFocused, appNotice.show);

    const terminalEntryElement = showTerminal && activeWallet?.type !== 'watch-only' ? (
        <TouchableOpacity
            testID="open-terminal"
            accessibilityLabel="Open terminal"
            accessibilityState={{ disabled: terminalChanging, busy: terminalChanging }}
            activeOpacity={1}
            style={[styles.toggleTouchable, styles.terminalTouchable]}
            onPress={openTerminal}
            disabled={terminalChanging}
        >
            <GlassView style={{ overflow: 'visible' }} width={36} height={36} shape="circle" interactive={true}>
                {terminalChanging ? <ActivityIndicator testID="terminal-entry-spinner" size={18} color={theme.colors.bitcoin} /> : <Text style={styles.terminalMarkText}>T</Text>}
            </GlassView>
        </TouchableOpacity>
    ) : <View style={styles.toggleTouchable} pointerEvents="none" />;

    if (walletLoading) {
        return <View style={{ flex: 1 }}><View style={styles.centeredContainer}><ActivityIndicator size="large" color={theme.colors.bitcoin} /></View>{appNotice.pill}</View>;
    }

    if (!activeWallet) {
        return (
            <View style={{ flex: 1 }}><SafeAreaView style={styles.container} edges={['right', 'left']}>
                <View style={styles.emptyStateContainer}>
                    {bootstrapError && <TouchableOpacity style={styles.importButton} onPress={retryBootstrap}>
                        <Text style={styles.importButtonText}>{bootstrapError} Tap to retry.</Text>
                    </TouchableOpacity>}
                    {!bootstrapError && <TouchableOpacity style={styles.createButton} onPress={() => navigation.navigate('BackupIntro')}>
                        <Feather name="plus-circle" size={18} color={theme.colors.inversePrimary} />
                        <Text style={styles.createButtonText}>Create a new wallet</Text>
                    </TouchableOpacity>}
                    <View style={{ width: '100%' }}>
                        {!bootstrapError && <Text style={styles.orText}>Or</Text>}
                        <TouchableOpacity style={styles.importButton} onPress={() => navigation.navigate('RecoverWallet')}>
                            <Feather name="refresh-ccw" size={18} color={theme.colors.primary} />
                            <Text style={styles.importButtonText}>Import existing wallet</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.importButton} onPress={() => navigation.navigate('ImportWatchOnly')}>
                            <Feather name="eye" size={18} color={theme.colors.primary} />
                            <Text style={styles.importButtonText}>Import watch-only wallet</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </SafeAreaView>{appNotice.pill}</View>
        );
    }

    return (
        <View style={{ flex: 1 }}><SafeAreaView style={styles.container} edges={['right', 'left']}>
            <Animated.View
                pointerEvents="none"
                style={[
                    styles.nativeTopHeaderBar,
                    {
                        height: insets.top + 48,
                        opacity: shadowOpacity
                    }
                ]}
            >
                <LinearGradient
                    colors={[
                        theme.colors.background,
                        theme.colors.background + 'CC',
                        theme.colors.background + '66',
                        theme.colors.background + '00',
                    ]}
                    locations={[0, 0.4, 0.7, 1]}
                    style={styles.absoluteFillOverride}
                />
            </Animated.View>

            <Animated.FlatList
                key={activeWallet.id}
                testID="wallet-transactions"
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustContentInsets={false}
                bounces={true}
                alwaysBounceVertical={true}
                onScrollBeginDrag={() => { refreshDrag.current = { armed: true, dragging: true, distance: 0, releasedAt: 0 }; }}
                onScrollEndDrag={() => { refreshDrag.current.dragging = false; refreshDrag.current.releasedAt = Date.now(); }}
                extraData={theme}
                data={recentTransactions}
                renderItem={renderTransactionItem}
                keyExtractor={(item: any) => item.paymentHash || item.txid}
                onScroll={Animated.event(
                    [{ nativeEvent: { contentOffset: { y: scrollY } } }],
                    { useNativeDriver: true, listener: (event: any) => {
                        if (refreshDrag.current.dragging) {
                            const offset = event.nativeEvent.contentOffset.y + (event.nativeEvent.contentInset?.top || 0);
                            refreshDrag.current.distance = Math.max(refreshDrag.current.distance, -offset);
                        }
                    } }
                )}
                scrollEventThrottle={16}

                contentContainerStyle={[
                    styles.listContent,
                    { paddingTop: insets.top, paddingBottom: insets.bottom + 110 }
                ]}

                ListHeaderComponent={
                    <View style={[styles.topSection, styles.transactionDivider]}>
                        <View style={styles.walletHeader}>
                            {backupReminderWalletId === activeWallet.id && <TouchableOpacity
                                accessibilityRole="button"
                                accessibilityLabel="Back up this wallet"
                                style={styles.backupReminder}
                                onPress={() => navigation.navigate('BackupDisclaimer', { walletId: activeWallet.id })}
                            >
                                <Text style={styles.backupReminderText}>Back up recovery phrase</Text>
                                <Feather name="chevron-right" size={14} color={theme.colors.bitcoin} />
                            </TouchableOpacity>}
                            <View style={styles.headerRow}>
                                <TouchableOpacity
                                    activeOpacity={1}
                                    style={styles.toggleTouchable}
                                    accessibilityRole="button"
                                    accessibilityLabel={isLightningMode ? 'Switch to on-chain' : 'Switch to Lightning'}
                                    onPressIn={() => animateGlass(modeGlassScale, true)}
                                    onPressOut={() => animateGlass(modeGlassScale, false)}
                                    onPress={toggleMode}
                                    disabled={isToggleDisabled}
                                >
                                    {activeWallet?.type !== 'watch-only' && toggleIconElement}
                                </TouchableOpacity>

                                <TouchableOpacity activeOpacity={1}
                                    onPressIn={() => animateGlass(nameGlassScale, true)}
                                    onPressOut={() => animateGlass(nameGlassScale, false)}
                                    onPress={() => navigation.navigate('WalletSwitcher')}>
                                    <Animated.View style={{ transform: [{ scale: nameGlassScale }] }}>
                                        <GlassView style={{ overflow: 'visible' }} width={128} height={36} shape="capsule" interactive={true}>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12 }}>
                                                <Text
                                                    style={[styles.walletName]}
                                                    numberOfLines={1}
                                                    ellipsizeMode="middle"
                                                >
                                                    {activeWallet?.name || 'Wallet'}
                                                </Text>
                                            </View>
                                        </GlassView>
                                    </Animated.View>
                                </TouchableOpacity>

                                {terminalEntryElement}
                            </View>
                        </View>
                        <View style={styles.balanceRow}>
                            <View style={styles.balanceSideSpacer} />

                            <TouchableOpacity
                                style={styles.balanceContainer}
                                onPress={() =>
                                    isLightningMode
                                        ? openLiquiditySheet()
                                        : navigation.navigate('BalanceDetail', { utxos: [] })
                                }
                            >
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                    <Text style={styles.balanceText}>
                                        {hideBalance ? '*******' : (
                                            isLightningMode ? (
                                                <>{new Intl.NumberFormat('en-US').format(displayBalance)} sats</>
                                            ) : (
                                                <>{formatBalance(displayBalance)} <Text style={styles.orangeSymbol}>₿</Text></>
                                            )
                                        )}
                                    </Text>

                                    <Feather name="chevron-down" size={20} color={theme.colors.primary} />
                                </View>
                            </TouchableOpacity>

                            <View style={styles.balanceSideSpacerRight} />
                        </View>

                        <View style={styles.actionsWrapper}>
                            <View style={styles.actionsContainer}>
                                <TouchableOpacity
                                    style={styles.iconActionButton}
                                    onPress={() => navigation.navigate('Receive', { mode: isLightningMode ? 'lightning' : 'onchain' } as any)}
                                >
                                    <View style={styles.iconCircle}>
                                        <MaterialIcons name="qr-code" size={32} color={theme.colors.inversePrimary} />
                                    </View>
                                    <Text style={styles.iconActionText}>Receive</Text>
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={styles.iconActionButton}
                                    activeOpacity={isLightningMode ? 1 : 0.2}
                                    onPress={() => navigation.navigate('Send', { mode: isLightningMode ? 'lightning' : 'onchain' } as any)}
                                    onLongPress={isLightningMode ? handleNfcPay : undefined}
                                    onPressIn={handleSendPressIn}
                                    onPressOut={handleSendPressOut}
                                    delayLongPress={NFC_HOLD_DURATION}
                                    disabled={isScanningNfc}
                                >
                                    <View style={styles.nfcRingWrapper}>
                                        {isLightningMode && (
                                            <>
                                                <Animated.View
                                                    pointerEvents="none"
                                                    style={[
                                                        styles.sonarRing,
                                                        {
                                                            opacity: ring1Opacity,
                                                            transform: [{ scale: ring1Scale }],
                                                        },
                                                    ]}
                                                />
                                                <Animated.View
                                                    pointerEvents="none"
                                                    style={[
                                                        styles.sonarRing,
                                                        {
                                                            opacity: ring2Opacity,
                                                            transform: [{ scale: ring2Scale }],
                                                        },
                                                    ]}
                                                />
                                            </>
                                        )}

                                        <Animated.View style={[styles.iconCircle, { transform: [{ scale: pressScale }] }]}>
                                            {isLightningMode && (
                                                <Animated.View
                                                    pointerEvents="none"
                                                    style={[styles.chargeFill, { height: holdChargeHeight }]}
                                                />
                                            )}

                                            {isScanningNfc ? (
                                                <Animated.View style={{ opacity: nfcPulseAnim }}>
                                                    <MaterialIcons name="nfc" size={32} color={theme.colors.inversePrimary} />
                                                </Animated.View>
                                            ) : (
                                                <>
                                                    <Feather name="arrow-up-right" size={32} color={theme.colors.inversePrimary} />
                                                    {isLightningMode && (
                                                        <MaterialIcons name="nfc" size={14} color={theme.colors.inversePrimary} style={styles.nfcHintIconOriginal} />
                                                    )}
                                                </>
                                            )}
                                        </Animated.View>
                                    </View>
                                    <Text style={styles.iconActionText}>Send</Text>
                                </TouchableOpacity>
                            </View>
                        </View>
                    </View>
                }
                ListEmptyComponent={
                    (isLightningMode ? isLightningLoading : loadingTxs) ?
                        <ActivityIndicator style={styles.loadingIndicator} color={theme.colors.bitcoin} /> :
                        <Text style={styles.noTxText}>{(isLightningMode ? lightningInitError : transactionsUnavailable) ? 'Transaction history unavailable' : 'No transactions yet'}</Text>
                }
                ListFooterComponent={
                    <View>
                    {displayTransactions.length > 0 ? (
                        <TouchableOpacity
                            style={styles.historyButton}
                            onPress={() => navigation.navigate('TransactionHistory', {
                                mode: isLightningMode ? 'lightning' : 'onchain',
                            })}
                        >
                            <Text style={styles.historyButtonText}>See full transaction history</Text>
                        </TouchableOpacity>
                    ) : null}
                    </View>
                }
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RefreshControl
                        refreshing={isManualRefreshing}
                        onRefresh={onRefresh}
                        tintColor={theme.colors.bitcoin}
                        colors={[theme.colors.bitcoin]}
                        progressViewOffset={insets.top + 16}
                    />
                }
            />

            <Modal visible={isSheetMounted} transparent animationType="none" onRequestClose={() => closeLiquiditySheet()}>
                <GestureHandlerRootView style={{ flex: 1 }}>
                    <View style={styles.sheetOverlay}>
                        <AnimatedPressable
                            style={[styles.sheetBackdrop, { opacity: backdropOpacity }]}
                            onPress={() => closeLiquiditySheet()}
                        />

                        <GestureDetector gesture={panGesture}>
                            <Animated.View style={[styles.sheetContent, { transform: [{ translateY: sheetTranslateY }] }]}>
                                <View style={styles.dragZone}>
                                    <View style={styles.sheetHandle} />
                                    <Text style={styles.sheetTitle}>Manage liquidity</Text>
                                    <Text style={styles.sheetSubtitle}>Move funds between your on-chain and lightning wallets.</Text>
                                </View>

                                <View style={styles.sheetButtonRow}>
                                    <View style={styles.sheetActionCol}>
                                        <TouchableOpacity
                                            style={styles.sheetPrimaryButton}
                                            onPress={() => {
                                                closeLiquiditySheet(() => navigation.navigate('LightningTopUp' as any));
                                            }}
                                        >
                                            <Feather name="plus" size={18} color={theme.colors.inversePrimary} />
                                            <Text style={styles.sheetPrimaryButtonText}>Top-up</Text>
                                        </TouchableOpacity>
                                        <Text style={styles.sheetButtonSub}>On-chain to Lightning</Text>
                                    </View>

                                    <View style={styles.sheetActionCol}>
                                        <TouchableOpacity
                                            style={styles.sheetPrimaryButton}
                                            onPress={() => {
                                                closeLiquiditySheet(() => navigation.navigate('WithdrawToOnchain' as any));
                                            }}
                                        >
                                            <Feather name="minus" size={18} color={theme.colors.inversePrimary} />
                                            <Text style={styles.sheetPrimaryButtonText}>Withdraw</Text>
                                        </TouchableOpacity>
                                        <Text style={styles.sheetButtonSub}>Lightning to on-chain</Text>
                                    </View>
                                </View>
                            </Animated.View>
                        </GestureDetector>
                    </View>
                </GestureHandlerRootView>
            </Modal>
        </SafeAreaView>{appNotice.pill}</View>
    );
};

const getStyles = (theme: Theme, screenHeight: number) => StyleSheet.create({
    absoluteFillOverride: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
    },
    sheetBackdrop: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.4)',
    },
    nativeTopHeaderBar: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 100,
        backgroundColor: 'transparent',
    },
    container: {
        flex: 1,
        backgroundColor: theme.colors.background,
    },
    listContent: {
        flexGrow: 1,
    },
    centeredContainer: {
        flex: 1,
        backgroundColor: theme.colors.background,
        alignItems: 'center',
        justifyContent: 'center'
    },
    emptyStateContainer: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
    },
    createButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: theme.colors.primary,
        paddingVertical: 16,
        marginVertical: 6,
        borderRadius: 8,
        width: '100%'
    },
    createButtonText: {
        color: theme.colors.inversePrimary,
        fontSize: 16,
        fontWeight: '600'
    },
    orText: {
        fontSize: 16,
        color: theme.colors.muted,
        textAlign: 'center',
        marginVertical: 16
    },
    importButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: theme.colors.background,
        paddingVertical: 16,
        marginVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.primary,
        width: '100%'
    },
    importButtonText: {
        color: theme.colors.primary,
        fontSize: 16,
        fontWeight: '600'
    },
    topSection: {
        minHeight: screenHeight * 0.65,
        paddingTop: 64,
        justifyContent: 'center',
        alignItems: 'center',
    },
    transactionDivider: {
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
    },
    walletHeader: {
        alignItems: 'center',
    },
    backupReminder: {
        position: 'absolute',
        bottom: '100%',
        minHeight: 44,
        marginBottom: 4,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: 12,
    },
    backupReminderText: {
        fontSize: 13,
        color: theme.colors.bitcoin,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 16,
        marginBottom: 16,
        gap: 8
    },
    toggleTouchable: {
        width: 76,
        alignItems: 'center',
        justifyContent: 'center',
    },
    iconWrapper: {
        paddingVertical: 6,
        paddingHorizontal: 6,
        borderRadius: 30,
    },
    iconWrapperActive: {
        backgroundColor: theme.colors.primary,
    },
    terminalTouchable: {
        alignItems: 'flex-start',
        paddingLeft: 4,
    },
    terminalMarkText: {
        color: theme.colors.muted,
        fontFamily: 'SpaceMono-Regular',
        fontSize: 16,
        lineHeight: 22,
    },
    walletName: {
        fontSize: 16,
        color: theme.colors.muted,
    },
    balanceRow: {
        flexDirection: 'row',
        alignItems: 'center',
        width: '100%',
        marginBottom: 28,
        height: 50,
    },
    balanceSideSpacer: {
        flex: 1,
    },
    balanceSideSpacerRight: {
        flex: 1,
    },
    balanceContainer: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    balanceText: {
        fontSize: 36,
        fontFamily: 'SpaceMono-Bold',
        fontWeight: 'bold',
        color: theme.colors.primary,
        includeFontPadding: false,
        textAlignVertical: 'center'
    },
    orangeSymbol: {
        color: theme.colors.bitcoin
    },
    actionsWrapper: {
        width: '100%',
        alignItems: 'center',
        height: 120,
        position: 'relative',
    },
    actionsContainer: {
        position: 'absolute',
        top: 0,
        flexDirection: 'row',
        justifyContent: 'center',
        width: '100%',
        gap: 24,
    },
    iconActionButton: {
        alignItems: 'center',
        justifyContent: 'flex-start',
        width: 100,
        gap: 6,
    },
    nfcRingWrapper: {
        width: 100,
        height: 60,
        alignItems: 'center',
        justifyContent: 'center',
    },
    sonarRing: {
        position: 'absolute',
        width: 100,
        height: 60,
        borderRadius: 10,
        borderWidth: 2,
        borderColor: theme.colors.primary,
    },
    iconCircle: {
        width: 100,
        height: 60,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.primary,
        overflow: 'hidden',
    },
    chargeFill: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        backgroundColor: theme.colors.muted + '55',
    },
    iconActionText: {
        color: theme.colors.primary,
        fontSize: 13,
        fontWeight: '500',
    },
    nfcHintIconOriginal: {
        position: 'absolute',
        top: 6,
        right: 8,
        opacity: 0.8,
    },
    noTxText: {
        textAlign: 'center',
        paddingVertical: 40,
        fontSize: 16,
        color: theme.colors.muted,
    },
    historyButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        paddingVertical: 24,
    },
    historyButtonText: {
        color: theme.colors.primary,
        fontSize: 16,
    },
    loadingIndicator: {
        marginTop: 40,
        color: theme.colors.primary
    },
    txRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 10,
        paddingHorizontal: 20,
        borderBottomWidth: 1,
        borderColor: theme.colors.border
    },
    txIcon: {
        marginRight: 16
    },
    txDetails: {
        flex: 1,
        gap: 4
    },
    txType: {
        fontSize: 16,
        color: theme.colors.primary
    },
    txAddress: {
        fontSize: 14,
        color: theme.colors.muted,
        fontFamily: 'monospace'
    },
    txDate: {
        fontSize: 14,
        color: theme.colors.muted
    },
    txAmountContainer: {
        alignItems: 'flex-end'
    },
    txAmount: {
        fontSize: 16,
        color: theme.colors.primary
    },
    txStatus: {
        fontSize: 14,
        color: theme.colors.muted
    },
    sheetOverlay: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    sheetContent: {
        backgroundColor: theme.colors.background,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        paddingHorizontal: 24,
        paddingTop: 16,
        paddingBottom: 64,
    },
    dragZone: {},
    sheetHandle: {
        width: 40,
        height: 4,
        borderRadius: 2,
        backgroundColor: theme.colors.border,
        alignSelf: 'center',
        marginBottom: 8,
    },
    sheetTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: theme.colors.primary,
        marginBottom: 8,
    },
    sheetSubtitle: {
        fontSize: 14,
        color: theme.colors.muted,
        marginBottom: 24,
    },
    sheetButtonRow: {
        flexDirection: 'row',
        gap: 16,
        marginTop: 4,
    },
    sheetActionCol: {
        flex: 1,
        alignItems: 'center',
        gap: 10,
    },
    sheetPrimaryButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.primary,
        paddingVertical: 14,
        borderRadius: 8,
        width: '100%',
        gap: 8,
    },
    sheetPrimaryButtonText: {
        fontSize: 15,
        fontWeight: '600',
        color: theme.colors.inversePrimary,
    },
    sheetButtonSub: {
        fontSize: 12,
        color: theme.colors.muted,
        textAlign: 'center',
        lineHeight: 16,
        paddingHorizontal: 4,
    },
});

export default WalletScreen;
