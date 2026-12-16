import TransactionRow from '../components/TransactionRow';
import { useAppNotice } from '../components/AppNotice';
import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useBalanceVisibility } from '../hooks/useBalanceVisibility';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp, useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '../components/StyledText';
import { Theme } from '../constants/theme';
import { useTheme } from '../contexts/ThemeContext';
import { useWallet } from '../contexts/WalletContext';
import { useWalletTransactions } from '../hooks/useBalance';
import { LightningTransaction, RootStackParamList, Transaction } from '../types';


type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'TransactionHistory'>;
type HistoryRouteProp = RouteProp<RootStackParamList, 'TransactionHistory'>;

const TransactionHistoryScreen = () => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<HistoryRouteProp>();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const { activeWallet, lightningTransactions, triggerRefresh, hasMoreLightningTransactions, loadMoreLightningTransactions, lightningSyncError, lightningInitError } = useWallet();
  const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');
  const hideBalance = useBalanceVisibility(isFocused);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const epochRef = useRef(0);
  const refreshRef = useRef(false);
  const moreRef = useRef(false);
  useEffect(() => {
    ++epochRef.current;
    refreshRef.current = false;
    moreRef.current = false;
    setRefreshing(false);
    setLoadingMore(false);
    return () => { ++epochRef.current; };
  }, [activeWallet?.id]);

  // Freeze the mode selected on the wallet screen so the user sees the
  // matching on-chain or Lightning history after tapping the link.
  const mode = route.params?.mode ?? 'onchain';

  const queryAddresses = useMemo(() => {
    if (!activeWallet) return [];

    const usedReceiveAddresses = activeWallet.derivedAddressInfoCache
      .filter(address => address.tx_count > 0 || address.balance > 0)
      .map(address => address.address);
    const changeAddresses = activeWallet.derivedChangeAddresses.map(address => address.address);

    return [...new Set([...usedReceiveAddresses, ...changeAddresses])];
  }, [activeWallet]);

  const walletAddresses = useMemo(() => new Set([
    ...(activeWallet?.derivedReceiveAddresses.map(address => address.address) ?? []),
    ...(activeWallet?.derivedChangeAddresses.map(address => address.address) ?? []),
  ]), [activeWallet]);

  const {
    data: onchainTransactions,
    isError: historyError,
    isLoading: isLoadingOnchainTransactions,
    refetch: refetchOnchainTransactions,
  } = useWalletTransactions(activeWallet?.id, queryAddresses, undefined, 0, mode === 'onchain');


  const unavailable = mode === 'onchain' ? historyError : lightningInitError || lightningSyncError;

  const transactions = useMemo<(Transaction | LightningTransaction)[]>(() => {
    if (mode === 'lightning') {
      return [...lightningTransactions].sort((a, b) => b.paymentTime - a.paymentTime);
    }

    // The service sorts this already; sorting here also keeps cached history
    // consistently newest-first.
    return [...(onchainTransactions ?? [])].sort(
      (a, b) => (b.status.block_time ?? 0) - (a.status.block_time ?? 0),
    );
  }, [lightningTransactions, mode, onchainTransactions]);

  const onRefresh = useCallback(async () => {
    appNotice.dismiss();
    if (refreshRef.current) return;
    const epoch = epochRef.current;
    refreshRef.current = true;
    setRefreshing(true);
    try {
      await triggerRefresh(mode);
      if (mode === 'onchain') await refetchOnchainTransactions();
    } catch (error) {
      if (epoch === epochRef.current) appNotice.show("Couldn’t refresh transaction history. Try again.");
    } finally {
      if (epoch === epochRef.current) { refreshRef.current = false; setRefreshing(false); }
    }
  }, [mode, refetchOnchainTransactions, triggerRefresh, appNotice.show, appNotice.dismiss]);

  const loadMore = async () => {
    if (moreRef.current || refreshRef.current || !hasMoreLightningTransactions) return;
    const epoch = epochRef.current;
    moreRef.current = true;
    setLoadingMore(true);
    try { await loadMoreLightningTransactions(); }
    catch {
      if (epoch === epochRef.current) appNotice.show('Couldn’t load older payments. Try again.');
    } finally {
      if (epoch === epochRef.current) { moreRef.current = false; setLoadingMore(false); }
    }
  };

  const renderItem = useCallback(({ item }: { item: Transaction | LightningTransaction }) => (
    <TransactionRow transaction={item} addresses={walletAddresses} hidden={hideBalance}
      onPress={() => navigation.navigate('TransactionDetails', { transaction: item })} />
  ), [hideBalance, navigation, walletAddresses]);

  return (
    <View style={{ flex: 1 }}><SafeAreaView style={styles.container} edges={['left', 'right']}>
      <FlatList
        data={transactions}
        renderItem={renderItem}
        keyExtractor={item => 'paymentHash' in item ? item.paymentHash : item.txid}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        ListEmptyComponent={
          mode === 'onchain' && isLoadingOnchainTransactions
            ? <ActivityIndicator style={styles.loading} color={theme.colors.bitcoin} />
            : unavailable ? null : <Text style={styles.empty}>No transactions yet</Text>
        }
        ListHeaderComponent={unavailable ? (
          <TouchableOpacity accessibilityRole="button" disabled={refreshing} onPress={onRefresh}>
            <Text style={styles.empty}>{transactions.length ? 'Showing saved history.' : 'Transaction history unavailable.'} Tap to retry.</Text>
          </TouchableOpacity>
        ) : null}
        ListFooterComponent={mode === 'lightning' && hasMoreLightningTransactions
          ? <TouchableOpacity disabled={loadingMore} onPress={loadMore}>
              {loadingMore ? <ActivityIndicator color={theme.colors.bitcoin} /> : <Text style={styles.empty}>Load older payments</Text>}
            </TouchableOpacity> : null}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.bitcoin} colors={[theme.colors.bitcoin]} />}
      />
    </SafeAreaView>{appNotice.pill}</View>
  );
};

const getStyles = (theme: Theme) => StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.background },
  content: { flexGrow: 1 },
  loading: { marginTop: 40 },
  empty: { textAlign: 'center', paddingVertical: 40, fontSize: 16, color: theme.colors.muted },
});

export default TransactionHistoryScreen;
