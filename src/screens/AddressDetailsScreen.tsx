import { useAppNotice } from '../components/AppNotice';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { View, StyleSheet, ActivityIndicator, TouchableOpacity, Linking, ScrollView, TextInput, Clipboard, Share } from 'react-native';
import { Text } from '../components/StyledText';
import { Feather } from '@expo/vector-icons';
import { useNavigation, useRoute, RouteProp, useIsFocused } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList, UTXO } from '../types';
import QRCode from 'react-native-qrcode-svg';
import { useWallet } from '../contexts/WalletContext';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { EXPLORER_UI_URL, COIN_TYPE, NETWORK_NAME } from '../constants/network';
import { formatBitcoinAddressShort } from '../constants/format';
import { AddressText } from '../components/AddressText';
import AsyncStorage from '@react-native-async-storage/async-storage';
import GlassIconButton from '../components/GlassIconButton';
import { useAddressDetails } from '../hooks/useAddressDetails';

const QR_SIZE = 220;

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'AddressDetails'>;
type RoutePropType = RouteProp<RootStackParamList, 'AddressDetails'>;

const HIDE_WALLET_BALANCE_KEY = '@hideWalletBalance';
const formatBtc = (sats: number) => (sats / 100000000).toFixed(8);
const formatBalance = (sats: number) => {
  const btc = (sats || 0) / 100000000;
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 8,
    minimumFractionDigits: 8,
  }).format(btc).replace(/,/g, ' ');
};

const AddressDetailsContent = ({ appNotice }: { appNotice: ReturnType<typeof useAppNotice> }) => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<RoutePropType>();
  const isFocused = useIsFocused();
  const { address } = route.params;
  const scrollRef = useRef<ScrollView>(null);
  const { activeWallet, getUtxoLabel, updateUtxoLabel, updateAddressLabel } = useWallet();
  const { theme, isDark } = useTheme();
  const styles = useMemo(() => getStyles(theme, isDark), [theme, isDark]);
  const [copied, set_copied] = useState(false);
  const { balance, utxos, transactions } = useAddressDetails(activeWallet?.id, address);
  // Keep values masked until the saved privacy setting has loaded.
  const [hideBalance, setHideBalance] = useState(true);

  const [editingUtxoKey, setEditingUtxoKey] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const editInputRef = useRef<TextInput>(null);

  const [isEditingAddressLabel, setIsEditingAddressLabel] = useState(false);
  const [addressLabelInput, setAddressLabelInput] = useState('');

  const receiveData = activeWallet?.derivedReceiveAddresses.find(a => a.address === address);
  const changeData = activeWallet?.derivedChangeAddresses.find(a => a.address === address);

  const path_prefix = useMemo(() => {
    if (activeWallet?.derivation_path) return activeWallet.derivation_path.replace(/h/g, "'");
    if (activeWallet?.scriptType === 'p2sh-p2wpkh') {
      return `m/49'/${COIN_TYPE}/0'`;
    }
    return `m/84'/${COIN_TYPE}/0'`;
  }, [activeWallet?.derivation_path, activeWallet?.scriptType]);

  const derivation_path = useMemo(() => {
    if (receiveData) return `${path_prefix}/0/${receiveData.index}`;
    if (changeData) return `${path_prefix}/1/${changeData.index}`;
    return null;
  }, [receiveData, changeData, path_prefix]);

  const defaultAddressName = useMemo(() => {
    const idx = receiveData?.index ?? changeData?.index ?? 0;
    return `Address ${idx}`;
  }, [receiveData, changeData]);

  useEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <GlassIconButton onPress={() => navigation.goBack()} accessibilityLabel="Close" align="flex-end" touchable disabled={!isFocused}>
          <Feather name="x" size={20} color={theme.colors.primary} />
        </GlassIconButton>
      ),
    });
  }, [navigation, theme.colors.primary, isFocused]);

  useEffect(() => {
    if (isFocused) {
      let current = true;
      AsyncStorage.getItem(HIDE_WALLET_BALANCE_KEY)
        .then(savedPref => { if (current) setHideBalance(savedPref === 'true'); })
        .catch(() => { /* Keep balances hidden if the preference cannot be read. */ });
      return () => { current = false; };
    }
  }, [isFocused]);

  useEffect(() => {
    if (editingUtxoKey && editInputRef.current) {
      setTimeout(() => {
        editInputRef.current?.focus();
      }, 100);
    }
  }, [editingUtxoKey]);

  const startEditing = (utxo: UTXO, currentLabel: string) => {
    setEditingUtxoKey(`${utxo.txid}:${utxo.vout}`);
    setEditingLabel(currentLabel);
  };

  const stopEditing = async (txid: string, vout: number) => {
    if (!editingUtxoKey) return;

    if (editingLabel.trim().length === 0) {
      setEditingUtxoKey(null);
      return;
    }

    await updateUtxoLabel(txid, vout, editingLabel.trim());
    setEditingUtxoKey(null);
  };

  const startEditingAddressLabel = () => {
    setAddressLabelInput(receiveData?.label || changeData?.label || defaultAddressName);
    setIsEditingAddressLabel(true);
  };

  const saveAddressLabel = async () => {
    if (updateAddressLabel && address) {
      const cleanLabel = addressLabelInput.trim();
      const finalLabel = cleanLabel === defaultAddressName || cleanLabel === '' ? '' : cleanLabel;
      await updateAddressLabel(address, finalLabel);
    }
    setIsEditingAddressLabel(false);
  };

  const copy_to_clipboard = () => {
    if (address) {
      Clipboard.setString(address);
      set_copied(true);
      setTimeout(() => set_copied(false), 1500);
    }
  };

  const on_share = async () => {
    appNotice.dismiss();
    if (address) {
      try {
        await Share.share({ message: address });
      } catch (error) {
        appNotice.show("Couldn’t share this address. Try again.");
      }
    }
  };

  const handleOpenExplorer = () => {
    const url = `${EXPLORER_UI_URL}/address/${address}`;
    Linking.openURL(url).catch(() => appNotice.show("Couldn’t open the block explorer. Try again."));
  };

  const resourceError = (label: string, retry: () => void, hasData: boolean, isFetching: boolean) => (
    <View style={styles.resourceMessage}>
      <Text style={styles.resourceMessageText}>Could not {hasData ? 'refresh' : 'load'} {label}.</Text>
      <TouchableOpacity onPress={retry} disabled={isFetching} accessibilityRole="button" accessibilityLabel={`Retry ${label}`} accessibilityState={{ disabled: isFetching, busy: isFetching }} style={styles.retryButton}>
        {isFetching ? <ActivityIndicator size="small" color={theme.colors.bitcoin} /> : <Text style={styles.retryText}>Retry</Text>}
      </TouchableOpacity>
    </View>
  );
  const unavailable = !activeWallet || !address;

  return (
    <ScrollView
      ref={scrollRef}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={true}
      keyboardShouldPersistTaps="handled"
      bounces={false}
    >
      <View style={styles.header}>
        <View style={styles.balanceArea}>
          {unavailable ? <Text style={styles.resourceMessageText}>Wallet unavailable.</Text>
            : balance.data !== undefined ? (
              <Text style={styles.balanceText}>
                {hideBalance ? '*******' : <>{formatBtc(balance.data)} <Text style={styles.orangeSymbol}>₿</Text></>}
              </Text>
            ) : balance.isPending ? (
              <ActivityIndicator accessibilityLabel="Loading balance" color={theme.colors.bitcoin} />
            ) : null}
          {balance.data !== undefined && balance.isFetching && !balance.isError && <ActivityIndicator size="small" accessibilityLabel="Refreshing balance" color={theme.colors.bitcoin} />}
          {balance.isError && resourceError('balance', () => { void balance.refetch(); }, balance.data !== undefined, balance.isFetching)}
        </View>

        {derivation_path && (
          <Text style={styles.derivationPathDisplay}>{derivation_path}</Text>
        )}
        <TouchableOpacity style={styles.qrWrapper} onPress={copy_to_clipboard} activeOpacity={0.8}>
          {copied && (
            <View style={styles.copiedOverlay}>
              <Feather name="copy" size={32} color={theme.colors.primary} />
              <Text style={styles.copiedText}>Copied!</Text>
            </View>
          )}
          {!!address && <QRCode
            value={address}
            size={QR_SIZE}
            backgroundColor={theme.colors.background}
            color={theme.colors.primary}
          />}
        </TouchableOpacity>

        <AddressText
          style={styles.addressText}
          selectable
          address={address}
          groupSize={6}
          padLastLine
        />

        {isEditingAddressLabel ? (
          <View style={styles.addressLabelPill}>
            <TextInput
              style={styles.addressLabelInput}
              value={addressLabelInput}
              onChangeText={setAddressLabelInput}
              onBlur={saveAddressLabel}
              onSubmitEditing={saveAddressLabel}
              autoFocus
              returnKeyType="done"
              selectTextOnFocus
              keyboardAppearance={isDark ? 'dark' : 'light'}
              placeholderTextColor={theme.colors.muted}
            />
          </View>
        ) : (
          <TouchableOpacity style={styles.addressLabelPill} onPress={startEditingAddressLabel}>
            <Text style={styles.addressLabelText}>{receiveData?.label || changeData?.label || defaultAddressName}</Text>
            <Feather name="edit" size={14} color={theme.colors.primary} />
          </TouchableOpacity>
        )}

        <View style={styles.actionsContainer}>
          <TouchableOpacity style={styles.actionButton} onPress={copy_to_clipboard}>
            <Feather name="copy" size={24} color={theme.colors.primary} />
            <Text style={styles.actionButtonText}>Copy</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionButton} onPress={handleOpenExplorer}>
            <Feather name="external-link" size={24} color={theme.colors.primary} />
            <Text style={styles.actionButtonText}>View</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionButton} onPress={on_share}>
            <Feather name="share-2" size={24} color={theme.colors.primary} />
            <Text style={styles.actionButtonText}>Share</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Spendable coins</Text>
          {utxos.data !== undefined && utxos.isFetching && !utxos.isError && <ActivityIndicator size="small" accessibilityLabel="Refreshing spendable coins" color={theme.colors.bitcoin} />}
        </View>
        {unavailable ? <Text style={styles.emptyText}>Wallet unavailable.</Text>
        : utxos.data === undefined ? (
          utxos.isPending ? <ActivityIndicator accessibilityLabel="Loading spendable coins" color={theme.colors.bitcoin} /> : null
        ) : utxos.data.length === 0 ? (
          <Text style={styles.emptyText}>No UTXOs found</Text>
        ) : (
          <>
            {utxos.data.map((item) => {
              const key = `${item.txid}:${item.vout}`;
              const label = getUtxoLabel(item.txid, item.vout) || 'UTXO';
              const isEditing = editingUtxoKey === key;

              return (
                <View key={key} style={styles.utxoRow}>
                  <View style={styles.itemDetails}>
                    {isEditing ? (
                      <TextInput
                        ref={editInputRef}
                        style={styles.utxoNameInput}
                        value={editingLabel}
                        onChangeText={setEditingLabel}
                        onBlur={() => stopEditing(item.txid, item.vout)}
                        onSubmitEditing={() => stopEditing(item.txid, item.vout)}
                        returnKeyType="done"
                        autoFocus
                        blurOnSubmit
                        multiline={false}
                        numberOfLines={1}
                        keyboardAppearance={isDark ? 'dark' : 'light'}
                        underlineColorAndroid="transparent"
                        placeholderTextColor={theme.colors.muted}
                      />
                    ) : (
                      <TouchableOpacity
                        style={styles.utxoNameTouchable}
                        onPress={() => startEditing(item, label)}
                        activeOpacity={0.7}
                        hitSlop={{ top: 10, bottom: 10, left: 0, right: 20 }}
                      >
                        <Text style={styles.itemTitle}>{label}</Text>
                        <Feather name="edit" style={styles.editIcon} />
                      </TouchableOpacity>
                    )}
                    <Text style={styles.itemTxid} selectable>
                      {item.txid.substring(0, 6)}...{item.txid.substring(item.txid.length - 6)}:{item.vout}
                    </Text>
                  </View>
                  <Text style={styles.itemAmount}>
                    {hideBalance ? '*******' : (
                      <>{formatBtc(item.value)} <Text style={styles.orangeSymbol}>₿</Text></>
                    )}
                  </Text>
                </View>
              );
            })}
          </>
        )}
        {utxos.isError && resourceError('spendable coins', () => { void utxos.refetch(); }, utxos.data !== undefined, utxos.isFetching)}
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Transaction history</Text>
          {transactions.data !== undefined && transactions.isFetching && !transactions.isError && <ActivityIndicator size="small" accessibilityLabel="Refreshing transaction history" color={theme.colors.bitcoin} />}
        </View>
        {unavailable ? <Text style={styles.emptyText}>Wallet unavailable.</Text>
        : transactions.data === undefined ? (
          transactions.isPending ? <ActivityIndicator accessibilityLabel="Loading transaction history" color={theme.colors.bitcoin} /> : null
        ) : transactions.data.length === 0 ? (
          <Text style={styles.emptyText}>No transaction history found.</Text>
        ) : (
          <>
            {transactions.data.map((item) => {
              const isSend = item.type === 'send';
              let otherAddress = 'Multiple';

              if (isSend) {
                const externalOutputs = item.vout.filter(o => o.scriptpubkey_address !== address);
                if (externalOutputs.length === 1) otherAddress = externalOutputs[0].scriptpubkey_address;
              } else {
                const externalInputs = item.vin.filter(i => i.prevout?.scriptpubkey_address !== address);
                if (externalInputs.length === 1) otherAddress = externalInputs[0].prevout.scriptpubkey_address;
              }

              const txDate = item.status.block_time
                ? new Date(item.status.block_time * 1000).toLocaleString()
                : 'Pending confirmation';

              return (
                <TouchableOpacity
                  key={item.txid}
                  style={styles.txRow}
                  onPress={() => navigation.navigate('TransactionDetails', { transaction: item })}
                >
                  <Feather
                    name={isSend ? "arrow-up" : "arrow-down"}
                    size={24}
                    color={theme.colors.primary}
                    style={styles.txIcon}
                  />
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
                        <>{isSend ? '-' : '+'} {formatBalance(item.amount)} <Text style={styles.orangeSymbol}>₿</Text></>
                      )}
                    </Text>
                    <Text style={styles.txStatus}>
                      {item.status.confirmed ? 'Confirmed' : 'Pending'}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </>
        )}
        {transactions.isError && resourceError('transaction history', () => { void transactions.refetch(); }, transactions.data !== undefined, transactions.isFetching)}
      </View>
    </ScrollView>
  );
};

const getStyles = (theme: Theme, isDark: boolean) => StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 32,
    backgroundColor: theme.colors.background,
  },
  balanceArea: {
    minHeight: 82,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  resourceMessage: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  resourceMessageText: {
    fontSize: 14,
    color: theme.colors.muted,
    textAlign: 'center',
  },
  retryButton: {
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  retryText: {
    fontSize: 14,
    color: theme.colors.primary,
    fontWeight: '600',
  },
  header: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 8,
    width: '100%',
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background,
  },
  derivationPathDisplay: {
    fontSize: 14,
    color: theme.colors.muted,
    marginBottom: 8
  },
  qrWrapper: {
    padding: 16,
    backgroundColor: theme.colors.background,
    borderRadius: 8,
    marginBottom: 0,
    shadowColor: theme.colors.primary,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: isDark ? 0.3 : 0.1,
    shadowRadius: 3,
    elevation: 3,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  addressLabelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 16,
    marginTop: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    gap: 8,
  },
  addressLabelText: {
    color: theme.colors.primary,
    fontSize: 14,
    fontWeight: '600',
    fontFamily: 'SpaceMono-Regular',
  },
  addressLabelInput: {
    color: theme.colors.primary,
    fontSize: 14,
    fontWeight: '600',
    fontFamily: 'SpaceMono-Regular',
    minWidth: 100,
    textAlign: 'center',
    padding: 0,
    margin: 0,
  },
  addressText: {
    fontFamily: 'monospace',
    fontSize: 14,
    textAlign: 'center',
    color: theme.colors.primary,
    lineHeight: 24,
    marginTop: 8,
    paddingHorizontal: 72,
  },
  balanceText: {
    fontSize: 36,
    fontWeight: 'bold',
    color: theme.colors.primary,
    marginVertical: 16,
  },
  orangeSymbol: {
    color: theme.colors.bitcoin,
  },
  actionsContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 24,
    marginTop: 12,
  },
  actionButton: {
    alignItems: 'center',
    padding: 12,
    minWidth: 80,
  },
  actionButtonText: {
    color: theme.colors.primary,
    fontSize: 14,
    marginTop: 8,
  },
  copiedOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: theme.colors.background + 'CC',
    borderRadius: 8,
    gap: 8,
    zIndex: 10,
  },
  copiedText: {
    fontSize: 20,
    fontWeight: 'bold',
    color: theme.colors.primary,
  },
  section: {
    paddingTop: 24,
    paddingHorizontal: 20,
  },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: theme.colors.primary,
    marginBottom: 16,
  },
  emptyText: {
    fontSize: 16,
    color: theme.colors.muted,
    textAlign: 'center',
    paddingVertical: 32,
  },
  utxoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderColor: theme.colors.border
  },
  itemDetails: {
    flex: 1,
  },
  utxoNameTouchable: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    height: 32,
    marginBottom: 2,
  },
  utxoNameInput: {
    fontFamily: 'SpaceMono-Bold',
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.primary,
    padding: 0,
    margin: 0,
    height: 32,
    marginBottom: 2,
    textAlignVertical: 'center',
  },
  editIcon: {
    fontSize: 16,
    color: theme.colors.primary,
    marginLeft: 8,
  },
  itemTitle: {
    fontSize: 16,
    color: theme.colors.primary,
  },
  itemTxid: {
    fontFamily: 'monospace',
    fontSize: 14,
    color: theme.colors.muted,
  },
  itemAmount: {
    fontSize: 16,
    color: theme.colors.primary,
    marginLeft: 12,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: theme.colors.border
  },
  txIcon: {
    marginRight: 16
  },
  txDetails: {
    flex: 1,
    gap: 4,
  },
  txDate: {
    fontSize: 14,
    color: theme.colors.muted,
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
  txAmountContainer: {
    alignItems: 'flex-end',
    marginLeft: 12,
  },
  txAmount: {
    fontSize: 16,
    color: theme.colors.primary,
    marginBottom: 2,
  },
  txStatus: {
    fontSize: 13,
    color: theme.colors.muted,
  },
});

const AddressDetailsScreen = () => {
  const route = useRoute<RoutePropType>();
  const { activeWallet } = useWallet();
  const appNotice = useAppNotice(JSON.stringify([NETWORK_NAME, activeWallet?.id, route.params.address]));
  return <View style={{ flex: 1 }}><AddressDetailsContent appNotice={appNotice} key={JSON.stringify([NETWORK_NAME, activeWallet?.id, route.params.address])} />{appNotice.pill}</View>;
};

export default AddressDetailsScreen;
