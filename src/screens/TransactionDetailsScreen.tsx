import { transactionCounterparty } from '../constants/format';
import { useAppNotice } from '../components/AppNotice';
import React, { useMemo, useEffect } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, Linking, ActivityIndicator } from 'react-native';
import { Text } from '../components/StyledText';
import { useRoute, RouteProp, useIsFocused, useNavigation } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import { RootStackParamList, Transaction, LightningTransaction } from '../types';
import { useWallet } from '../contexts/WalletContext';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { EXPLORER_UI_URL, NETWORK_NAME } from '../constants/network';
import { AddressText } from '../components/AddressText';
import { useBalanceVisibility } from '../hooks/useBalanceVisibility';
import { validateBitcoinAddress, getTransactionDetails } from '../services/bitcoin';
import { useTipHeight } from '../hooks/useBalance';
import { useQuery } from '@tanstack/react-query';
import GlassIconButton from '../components/GlassIconButton';

type RoutePropType = RouteProp<RootStackParamList, 'TransactionDetails'>;
const formatBtc = (sats: number) => (sats / 100000000).toFixed(8);

const DetailRow = ({ label, value, isAddress, styles, valueStyle }: { label: string, value: string, isAddress?: boolean, styles: ReturnType<typeof getStyles>, valueStyle?: any }) => (
  <View style={styles.detailRow}>
    <Text style={styles.label}>{label}</Text>
    {isAddress ? (
      <AddressText style={[styles.value, styles.addressValue]} selectable address={value} />
    ) : (
      <Text style={[styles.value, valueStyle]} selectable>{value}</Text>
    )}
  </View>
);

const TransactionDetailsScreen = () => {
  const route = useRoute<RoutePropType>();
  const isFocused = useIsFocused();
  const navigation = useNavigation();

  const { transaction: txFromParams, txId: paramTxId } = route.params || {};
  const { activeWallet, lightningTransactions } = useWallet();
  const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');

  const { theme } = useTheme();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const hideBalance = useBalanceVisibility(isFocused);


  useEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <GlassIconButton onPress={() => navigation.goBack()} accessibilityLabel="Close" align="flex-end" disabled={!isFocused}>
          <Feather name="x" size={20} color={theme.colors.primary} />
        </GlassIconButton>
      ),
    });
  }, [navigation, theme.colors.primary, isFocused]);



  const allAddresses = useMemo(() => {
    const receiveAddresses = activeWallet?.derivedReceiveAddresses.map(a => a.address) ?? [];
    const changeAddresses = activeWallet?.derivedChangeAddresses.map(a => a.address) ?? [];
    return [...new Set([...receiveAddresses, ...changeAddresses])];
  }, [activeWallet]);

  const queryTxId = paramTxId || (txFromParams ? ('paymentHash' in txFromParams ? txFromParams.paymentHash : txFromParams.txid) : undefined);

  const localHistoryTx = useMemo(() => {
    if (!queryTxId) return null;

    // Check lightning
    const lnTx = lightningTransactions?.find(t => t.paymentHash === queryTxId);
    if (lnTx) {
      return lnTx;
    }

    // Check on-chain
    const ocTx = (activeWallet as any)?.transactions?.find((t: any) => t.txid === queryTxId);
    if (ocTx) {
      return ocTx;
    }
    return null;
  }, [queryTxId, lightningTransactions, activeWallet]);

  const isLightning = Boolean((txFromParams && 'paymentHash' in txFromParams) || (localHistoryTx && 'paymentHash' in localHistoryTx));

  const { data: tipHeight } = useTipHeight(!isLightning);
  const known = localHistoryTx ?? txFromParams;
  const { data: fetched, isLoading, refetch } = useQuery({
    queryKey: ['txDetails', NETWORK_NAME, activeWallet?.id, queryTxId],
    enabled: !known && !!queryTxId && !!activeWallet,
    queryFn: () => getTransactionDetails(queryTxId!, allAddresses),
    retry: false,
    staleTime: 5000,
  });
  // Local Lightning events must supersede the snapshot passed at navigation time.
  const tx = known ?? fetched;

  const handleOpenExplorer = () => {
    if (tx && !isLightning && 'txid' in tx) {
      const url = `${EXPLORER_UI_URL}/tx/${(tx as any).txid}`;
      Linking.openURL(url).catch(() => appNotice.show("Couldn’t open the block explorer. Try again."));
    }
  };

  if (isLoading && !tx) {
    return <View style={{ flex: 1 }}><View style={styles.centered}><ActivityIndicator color={theme.colors.bitcoin} /></View>{appNotice.pill}</View>;
  }

  if (!tx) {
    return (
      <View style={{ flex: 1 }}><View style={styles.centered}>
        <Text style={{ color: theme.colors.primary, textAlign: 'center', padding: 32 }}>
          {paramTxId ? 'Transaction details unavailable.' : 'Transaction not found.'}
        </Text>
        {!!paramTxId && !!activeWallet && (
          <TouchableOpacity accessibilityRole="button" onPress={() => void refetch()} style={styles.explorerButton}>
            <Text style={styles.explorerButtonText}>Retry</Text>
          </TouchableOpacity>
        )}
      </View>{appNotice.pill}</View>
    );
  }

  const isSend = tx.type === 'send';
  const lnTx = tx as unknown as LightningTransaction;
  const ocTx = tx as unknown as Transaction;

  const txId = isLightning ? lnTx.paymentHash : ocTx.txid;
  const amountSats = isLightning ? Math.floor(lnTx.amountMsat / 1000) : ocTx.amount;
  const feeSats = isLightning ? lnTx.feeMsat / 1000 : ocTx.fee;
  const lightningMethod = typeof lnTx.paymentMethod === 'number' ? lnTx.paymentMethod : null;
  const lightningFeeLabel = lightningMethod === 4 || lightningMethod === 5 ? "Swap / Setup fee" : "Fee";
  const timestamp = isLightning ? lnTx.paymentTime : ocTx.status?.block_time;
  const isConfirmed = isLightning ? lnTx.status === 'complete' : ocTx.status?.confirmed;
  const dateStr = timestamp ? new Date(timestamp * 1000).toLocaleString() : 'Pending';

  let otherAddress = isLightning ? (lnTx.description || 'Lightning invoice') : 'Unknown';
  let isOtherAddressValid = false;

  if (!isLightning) {
    const walletAddresses = new Set(allAddresses);
    otherAddress = transactionCounterparty(ocTx, walletAddresses);
    isOtherAddressValid = validateBitcoinAddress(otherAddress);
  }

  const confirmations = !isLightning && isConfirmed && typeof ocTx.status?.block_height === 'number' && tipHeight != null && tipHeight > 0
    ? Math.max(0, tipHeight - ocTx.status.block_height + 1)
    : (isConfirmed ? '...' : null);

  return (
    <View style={{ flex: 1 }}><ScrollView style={styles.container} bounces={false}>
      <View style={styles.header}>
        <Text style={styles.amountText}>
          {hideBalance ? '*******' : (
            <>{isSend ? '-' : '+'} {formatBtc(amountSats)} <Text style={styles.orangeSymbol}>₿</Text></>
          )}
        </Text>
      </View>
      <View style={styles.detailsContainer}>
        <DetailRow label="Date" value={dateStr} styles={styles} />
        <DetailRow
          label="Status"
          value={
            isLightning
              ? (lnTx.status === 'complete' ? 'Completed' : lnTx.status === 'failed' ? 'Failed' : 'Pending')
              : (isConfirmed ? 'Completed' : 'Pending')
          }
          styles={styles}
        />
        {isLightning ? (
          <DetailRow label="Description" value={otherAddress as string} styles={styles} />
        ) : (
          <DetailRow label={isSend ? "To" : "From"} value={(otherAddress as string) || 'Unknown'} isAddress={isOtherAddressValid} styles={styles} />
        )}
        {!isLightning && confirmations !== null && (
          <DetailRow label="Confirmations" value={`${confirmations}`} styles={styles} />
        )}
        <DetailRow label={isLightning ? lightningFeeLabel : "Network fee"} value={feeSats == null || !Number.isFinite(feeSats) ? 'Unknown' : `${feeSats} sats`} styles={styles} />
        <DetailRow label={isLightning ? "Payment hash" : "Transaction ID"} value={txId} valueStyle={styles.addressValue} styles={styles} />
      </View>
      {!isLightning && (
        <TouchableOpacity style={styles.explorerButton} onPress={handleOpenExplorer}>
          <Feather name="external-link" size={18} color={theme.colors.inversePrimary} />
          <Text style={styles.explorerButtonText}>View on block explorer</Text>
        </TouchableOpacity>
      )}
    </ScrollView>{appNotice.pill}</View>
  );
};

const getStyles = (theme: Theme) => StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.background },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.colors.background },
  header: { alignItems: 'center', padding: 24 },
  amountText: { fontSize: 32, fontWeight: 'bold', marginVertical: 8, color: theme.colors.primary },
  detailsContainer: { paddingHorizontal: 24, paddingTop: 16 },
  detailRow: { marginBottom: 24 },
  label: { fontSize: 16, color: theme.colors.primary, marginBottom: 4, fontWeight: '500' },
  value: { fontSize: 16, color: theme.colors.muted },
  addressValue: { fontFamily: 'monospace', flexShrink: 1 },
  explorerButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: theme.colors.primary, marginHorizontal: 24, padding: 16, borderRadius: 8 },
  explorerButtonText: { color: theme.colors.inversePrimary, fontSize: 16, fontWeight: '600' },
  orangeSymbol: { color: theme.colors.bitcoin, },
});

export default TransactionDetailsScreen;