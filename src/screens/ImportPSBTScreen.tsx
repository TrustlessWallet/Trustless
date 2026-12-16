import { useAppNotice } from '../components/AppNotice';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, Alert, TouchableOpacity, Animated } from 'react-native';
import { Text } from '../components/StyledText';
import { Psbt } from 'bitcoinjs-lib';
import { useScannerAccess } from '../hooks/useScannerAccess';
import { CameraView } from 'expo-camera';
import { useNavigation, useRoute, RouteProp, useIsFocused } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { Feather } from '@expo/vector-icons';
import { URDecoder } from '@ngraveio/bc-ur';
import { Buffer } from 'buffer';
import { finalizeAndBroadcastPSBT } from '../services/bitcoin';
import { useWallet } from '../contexts/WalletContext';


type RouteParams = RouteProp<RootStackParamList, 'ImportPSBT'>;
type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'ImportPSBT'>;

const ImportPSBTScreen = () => {
  const appNotice = useAppNotice();
    const navigation = useNavigation<NavigationProp>();
    const route = useRoute<RouteParams>();
    const isFocused = useIsFocused();
    const { theme } = useTheme();
    const styles = useMemo(() => getStyles(theme), [theme]);

    const { triggerRefresh } = useWallet();

    const { permission, ask, busy, action, error } = useScannerAccess();
    const [scanned, setScanned] = useState(false);
    const [decoder, setDecoder] = useState(() => new URDecoder());
    const accepted = useRef(false);
    const rejected = useRef<{ data: string; until: number } | null>(null);
    const [progress, setProgress] = useState(0);

    const progressAnim = useRef(new Animated.Value(0)).current;
    const revealAnim = useRef(new Animated.Value(0)).current;

    const resetScanner = () => {
        accepted.current = false;
        setDecoder(new URDecoder());
        setProgress(0);
        setScanned(false);
    };

    useEffect(() => {
        rejected.current = null;
        if (isFocused && accepted.current) resetScanner();
    }, [isFocused]);

    useEffect(() => {
        if (progress > 0 && progress < 1) {
            Animated.timing(revealAnim, {
                toValue: 1,
                duration: 300,
                useNativeDriver: false,
            }).start();
        } else {
            Animated.timing(revealAnim, {
                toValue: 0,
                duration: 200,
                useNativeDriver: false,
            }).start();
        }
    }, [progress, revealAnim]);

    useEffect(() => {
        Animated.timing(progressAnim, {
            toValue: progress,
            duration: 150,
            useNativeDriver: false,
        }).start();
    }, [progress, progressAnim]);

    const handleBarCodeScanned = ({ data }: { data: string }) => {
        if (!isFocused || accepted.current || !data.trim()) return;
        // A camera reports the same code every frame. Avoid replaying an
        // error animation or announcement while the user moves the phone.
        const now = Date.now();
        if (rejected.current?.data === data && now < rejected.current.until) return;
        const reject = (message: string) => {
            const until = rejected.current?.until ?? 0;
            if (now >= until) appNotice.show(message);
            rejected.current = { data, until: now >= until ? now + 6500 : until };
            resetScanner();
        };
        try {
            let psbtBase64 = '';
            if (data.toLowerCase().startsWith('ur:')) {
                decoder.receivePart(data);
                setProgress(decoder.getProgress());
                if (decoder.isComplete()) {
                    if (decoder.isSuccess()) {
                        const ur = decoder.resultUR();
                        const decodedBuffer = ur.decodeCBOR();
                        psbtBase64 = Buffer.from(decodedBuffer).toString('base64');
                    } else {
                        reject("Couldn’t read this animated QR. Scan it again.");
                        return;
                    }
                } else {
                    return;
                }
            } else {
                psbtBase64 = data.trim();
            }

            if (psbtBase64) {
                const signed = Psbt.fromBase64(psbtBase64);
                if (!signed.inputCount || signed.data.inputs.some(input =>
                    !input.partialSig?.length && !input.finalScriptWitness && !input.finalScriptSig &&
                    !input.tapKeySig && !input.tapScriptSig?.length)) {
                    reject('This transaction still needs a signature.');
                    return;
                }
                // Compare against the actual exported transaction before showing
                // the review screen. Finalization still happens after approval.
                try {
                    Psbt.fromBase64(route.params.unsignedPsbtBase64).combine(signed);
                } catch {
                    reject('Scan the signed transaction for this payment.');
                    return;
                }
                rejected.current = null;
                appNotice.dismiss();
                accepted.current = true;
                setScanned(true);
                const { recipientAddress, amount, unit, fee, utxos, unsignedPsbtBase64 } = route.params;

                navigation.navigate('TransactionConfirm', {
                    recipientAddress,
                    amount,
                    unit,
                    fee,
                    utxos,
                    isImported: true,
                    loading: false,
                    onConfirm: async () => {
                        // TransactionConfirm authenticates before invoking this callback.
                        try {
                            const txId = await finalizeAndBroadcastPSBT(unsignedPsbtBase64, psbtBase64);

                            triggerRefresh();
                            const safeAmount = amount ? String(amount) : '0';
                            const cleanAmount = safeAmount.replace(',', '.');
                            const amountSatoshis = unit === 'BTC' ? Math.round(parseFloat(cleanAmount) * 100000000) : parseInt(cleanAmount, 10);

                            const pendingTx = {
                                txid: txId,
                                type: 'send',
                                amount: amountSatoshis || 0,
                                fee: fee || 0,
                                status: { confirmed: false, block_time: Math.floor(Date.now() / 1000) }
                            };

                            navigation.popToTop();
                            setTimeout(() => {
                                navigation.navigate('TransactionSuccess', {
                                    type: 'onchain',
                                    txId,
                                    transaction: pendingTx as any
                                });
                            }, 500);
                        } catch (error) {
                            console.error(error);
                            Alert.alert('Broadcast Error', error instanceof Error ? error.message : 'Failed to finalize and broadcast the transaction.');
                        }
                    }
                });
            }
        } catch {
            reject('Couldn’t read this QR code. Scan a signed transaction.');
        }
    };

    if (!permission) return <View style={styles.centered}><Text>Checking camera access…</Text></View>;
    if (!permission?.granted) {
        return (
            <View style={{ flex: 1 }}><View style={styles.centered}>
                <Text style={{ color: theme.colors.primary }}>{error || 'Allow camera access to scan a signed transaction.'}</Text>
                <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={ask} style={styles.permissionButton}>
                    <Text style={{ color: theme.colors.inversePrimary }}>{action}</Text>
                </TouchableOpacity>
            </View>{appNotice.pill}</View>
        );
    }

    const progressSectionHeight = revealAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 50],
    });

    const progressSectionOpacity = revealAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 1],
    });

    const progressWidth = progressAnim.interpolate({
        inputRange: [0, 1],
        outputRange: ['0%', '100%'],
    });

    return (
        <View style={{ flex: 1 }}><View style={styles.container}>
            {isFocused && (
                <CameraView
                    style={StyleSheet.absoluteFill}
                    facing="back"
                    onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
                    barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                />
            )}
            <View style={styles.overlay}>
                <View style={styles.scanArea} />
                <View style={styles.instructionContainer}>
                    <View style={styles.instructionHeader}>
                        <Feather name="maximize" size={24} color={theme.colors.primary} />
                        <Text style={styles.instructionText}>Scan signed transaction</Text>
                    </View>

                    <Animated.View style={[styles.progressSection, { height: progressSectionHeight, opacity: progressSectionOpacity }]}>
                        <View style={styles.progressBarTrack}>
                            <Animated.View style={[styles.progressBarFill, { width: progressWidth }]} />
                        </View>
                        <Text style={styles.progressText}>{Math.round(progress * 100)}% captured</Text>
                    </Animated.View>
                </View>
            </View>
        </View>{appNotice.pill}</View>
    );
};

const getStyles = (theme: Theme) => StyleSheet.create({
    container: { flex: 1, backgroundColor: '#000' },
    centered: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.colors.background },
    permissionButton: { marginTop: 16, padding: 12, backgroundColor: theme.colors.primary, borderRadius: 8 },
    overlay: {
        ...StyleSheet.absoluteFill,
        justifyContent: 'center',
        alignItems: 'center',
    },
    scanArea: {
        width: 250,
        height: 250,
        borderWidth: 2,
        borderColor: 'white',
        backgroundColor: 'transparent',
        borderRadius: 16,
    },
    instructionContainer: {
        position: 'absolute',
        bottom: 80,
        backgroundColor: theme.colors.surface,
        paddingHorizontal: 24,
        paddingVertical: 16,
        borderRadius: 24,
        flexDirection: 'column',
        alignItems: 'center',
        minWidth: 260,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 4,
        elevation: 5,
    },
    instructionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    instructionText: {
        color: theme.colors.primary,
        fontSize: 16,
        fontWeight: '600',
    },
    progressSection: {
        width: '100%',
        alignItems: 'center',
        overflow: 'hidden',
        marginTop: 4,
    },
    progressBarTrack: {
        width: '100%',
        height: 6,
        backgroundColor: theme.colors.border,
        borderRadius: 3,
        marginTop: 12,
        marginBottom: 8,
        overflow: 'hidden',
    },
    progressBarFill: {
        height: '100%',
        backgroundColor: theme.colors.bitcoin,
        borderRadius: 3,
    },
    progressText: {
        color: theme.colors.bitcoin,
        fontSize: 13,
        fontWeight: '600',
    },
});

export default ImportPSBTScreen;