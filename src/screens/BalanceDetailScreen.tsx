import { useAppNotice } from '../components/AppNotice';
import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Linking,
  TextInput,
  Platform,
  FlatList,
  Keyboard,
  ActivityIndicator,
} from 'react-native';
import { Text } from '../components/StyledText';
import { Feather } from '@expo/vector-icons';
import { useNavigation, useRoute, RouteProp, useIsFocused } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList, UTXO } from '../types';
import { useWallet } from '../contexts/WalletContext';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { EXPLORER_UI_URL, COIN_TYPE } from '../constants/network';
import { formatBitcoinAddressShort } from '../constants/format';
import { useBalanceVisibility } from '../hooks/useBalanceVisibility';
import { useKeyboardScroll } from '../hooks/useKeyboardScroll';
import GlassIconButton from '../components/GlassIconButton';
import { useWalletUTXOs, getWalletUtxoQueryAddresses } from '../hooks/useBalance';


type RoutePropType = RouteProp<RootStackParamList, 'BalanceDetail'>;
type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'BalanceDetail'>;

const formatBtc = (sats: number) => (sats / 100000000).toFixed(8);

const BalanceDetailScreen = () => {
  const navigation = useNavigation<NavigationProp>();
  const isFocused = useIsFocused();
  const { activeWallet, getUtxoLabel, updateUtxoLabel } = useWallet();
  const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');

  // Same address-selection logic used by SendScreen and CoinControlScreen —
  // sharing this formula means all three hit the same react-query cache entry.
  const queryAddresses = useMemo(
    () => getWalletUtxoQueryAddresses(activeWallet),
    [activeWallet]
  );

  const {
    data: utxos = [],
    isError: coinsUnavailable,
    isLoading: isLoadingUtxos,
    refetch: refetchUtxos,
  } = useWalletUTXOs(activeWallet?.id, queryAddresses);

  useEffect(() => {
    if (isFocused && queryAddresses.length > 0) {
      void refetchUtxos();
    }
  }, [isFocused, queryAddresses.length, refetchUtxos]);

  const { theme, isDark } = useTheme();
  const styles = useMemo(() => getStyles(theme, isDark), [theme, isDark]);
  const hideBalance = useBalanceVisibility(isFocused);

  const [editingUtxoKey, setEditingUtxoKey] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');

  const flatListRef = useRef<FlatList>(null);

  const { paddingBottom } = useKeyboardScroll({
    basePaddingBottom: 40,
    animateLayoutChanges: Platform.OS === 'ios',
  });

  const sortedUtxos = useMemo(
    () => [...utxos].sort((a, b) => b.value - a.value),
    [utxos]
  );


  useEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <GlassIconButton onPress={() => navigation.goBack()} accessibilityLabel="Close" align="flex-end" disabled={!isFocused}>
          <Feather name="x" size={20} color={theme.colors.primary} />
        </GlassIconButton>
      ),
    });
  }, [navigation, theme.colors.primary, isFocused]);

  useEffect(() => {
    if (editingUtxoKey && sortedUtxos.length > 0) {
      const index = sortedUtxos.findIndex(
        u => `${u.txid}:${u.vout}` === editingUtxoKey
      );

      if (index !== -1) {
        const timer = setTimeout(() => {
          flatListRef.current?.scrollToIndex({
            index,
            animated: true,
            viewPosition: 0.5
          });
        }, 300);
        return () => clearTimeout(timer);
      }
    }
  }, [editingUtxoKey, sortedUtxos]);

  const path_prefix = useMemo(() => {
    if (activeWallet?.scriptType === 'p2sh-p2wpkh') {
      return `m/49'/${COIN_TYPE}/0'`;
    }
    return `m/84'/${COIN_TYPE}/0'`;
  }, [activeWallet?.scriptType]);

  const address_map = useMemo(() => new Map<string, string>([
    ...(activeWallet?.derivedReceiveAddresses.map(a => [a.address, `${path_prefix}/0/${a.index}`] as [string, string]) ?? []),
    ...(activeWallet?.derivedChangeAddresses.map(a => [a.address, `${path_prefix}/1/${a.index}`] as [string, string]) ?? [])
  ]), [activeWallet, path_prefix]);

  const handleOpenExplorer = (txid: string) => {
    const url = `${EXPLORER_UI_URL}/tx/${txid}`;
    Linking.openURL(url).catch(() => appNotice.show("Couldn’t open the block explorer. Try again."));
  };

  const startEditing = (utxo: UTXO, currentLabel: string) => {
    setEditingUtxoKey(`${utxo.txid}:${utxo.vout}`);
    setEditingLabel(currentLabel);
  };

  const stopEditing = async (txid: string, vout: number) => {
    if (!editingUtxoKey) return;

    const labelToSave = editingLabel.trim();
    setEditingUtxoKey(null);
    Keyboard.dismiss();

    if (labelToSave.length > 0) {
      try { await updateUtxoLabel(txid, vout, labelToSave); }
      catch { appNotice.show('Couldn’t save the coin label. Try again.'); }
    }
  };

  const renderItem = ({ item, index }: { item: UTXO, index: number }) => {
    const derivationPath = address_map.get(item.address);
    const key = `${item.txid}:${item.vout}`;
    const label = getUtxoLabel(item.txid, item.vout) || `UTXO`;
    const isEditing = editingUtxoKey === key;

    return (
      <View style={styles.row}>
        <View style={styles.infoContainer}>
          <View style={styles.nameContainer}>
            {isEditing ? (
              <TextInput
                style={styles.nameInput}
                value={editingLabel}
                onChangeText={setEditingLabel}
                onBlur={() => stopEditing(item.txid, item.vout)}
                onSubmitEditing={() => stopEditing(item.txid, item.vout)}
                returnKeyType="done"
                autoFocus={true}
                keyboardAppearance={isDark ? 'dark' : 'light'}
                placeholderTextColor={theme.colors.muted}
                underlineColorAndroid="transparent"
              />
            ) : (
              <TouchableOpacity
                style={styles.nameTouchable}
                onPress={() => startEditing(item, label)}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 0, right: 20 }}
              >
                <Text style={styles.utxoNameText}>{label}</Text>
                <Feather name="edit" style={styles.editIcon} />
              </TouchableOpacity>
            )}
          </View>

          <View>
            <Text style={styles.detailText} selectable>
              {item.txid.substring(0, 4)}...{item.txid.substring(item.txid.length - 4)}:{item.vout}
            </Text>
          </View>

          <View>
            <Text style={styles.detailText}>
              {formatBitcoinAddressShort(item.address)}
            </Text>
          </View>

          {derivationPath && (
            <Text style={styles.detailText}>
              {derivationPath}
            </Text>
          )}
        </View>

        <View style={styles.balanceContainer}>
          <Text style={styles.balanceText}>
            {hideBalance ? '*******' : (
              <>{formatBtc(item.value)} <Text style={styles.orangeSymbol}>₿</Text></>
            )}
          </Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="View transaction in block explorer" onPress={() => handleOpenExplorer(item.txid)}>
            <Feather name="external-link" size={20} color={theme.colors.primary} />
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <View style={{ flex: 1 }}><View style={styles.container}>
      <FlatList
        ref={flatListRef}
        data={sortedUtxos}
        renderItem={renderItem}
        bounces={false}
        keyExtractor={(item) => `${item.txid}:${item.vout}`}
        style={styles.flatList}
        contentContainerStyle={[styles.scrollContent, { paddingBottom }]}
        showsVerticalScrollIndicator={true}
        indicatorStyle={isDark ? 'white' : 'black'}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onScrollToIndexFailed={(info) => {
          flatListRef.current?.scrollToOffset({
            offset: info.averageItemLength * info.index,
            animated: true
          });
        }}
        ListHeaderComponent={coinsUnavailable ? (
          <TouchableOpacity accessibilityRole="button" onPress={() => void refetchUtxos()}>
            <Text style={styles.emptyText}>{utxos.length ? 'Showing saved coins.' : 'Coins unavailable.'} Tap to retry.</Text>
          </TouchableOpacity>
        ) : null}
        ListEmptyComponent={coinsUnavailable ? null :
          <View style={styles.centered}>
            {isLoadingUtxos ? (
              <ActivityIndicator size="large" color={theme.colors.bitcoin} />
            ) : (
              <Text style={styles.emptyText}>
                No spendable coins (UTXOs) found.
              </Text>
            )}
          </View>
        }
      />
    </View>{appNotice.pill}</View>
  );
};

const getStyles = (theme: Theme, isDark: boolean) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  flatList: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 16,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    marginTop: 50,
  },
  closeButton: {
    padding: 4,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  infoContainer: {
    flex: 3,
    gap: 4
  },
  nameContainer: {
    height: 30,
    justifyContent: 'center',
    marginBottom: 2,
  },
  nameTouchable: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
  },
  utxoNameText: {
    fontSize: 16,
    color: theme.colors.primary,
    marginRight: 8,
  },
  editIcon: {
    fontSize: 16,
    color: theme.colors.primary,
  },
  nameInput: {
    fontFamily: 'SpaceMono-Bold',
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.primary,
    padding: 0,
    margin: 0,
    minWidth: 150,
  },
  detailText: {
    fontSize: 14,
    color: theme.colors.muted,
    fontFamily: 'monospace',
  },
  balanceContainer: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 12,
  },
  balanceText: {
    fontSize: 16,
    color: theme.colors.primary
  },
  emptyText: {
    color: theme.colors.muted,
    textAlign: 'center',
    fontSize: 16,
  },
  orangeSymbol: {
    color: theme.colors.bitcoin,
  },
  lastRow: {
    borderBottomWidth: 0,
  },
});

export default BalanceDetailScreen;