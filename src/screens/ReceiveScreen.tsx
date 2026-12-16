import { RECEIVE_GAP_LIMIT } from '../constants/wallet';
import { useAppNotice } from '../components/AppNotice';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, TouchableOpacity, Share, Clipboard, ActivityIndicator, Linking, KeyboardAvoidingView, Platform, Pressable, Modal, ScrollView, TextInput } from 'react-native';
import { Text } from '../components/StyledText';
import { StyledInput } from '../components/StyledInput';
import { WalletQRCode, walletQRCardStyle, WALLET_QR_SIZE } from '../components/WalletQRCode';
import { useWallet } from '../contexts/WalletContext';
import { Feather } from '@expo/vector-icons';
import { useNavigation, useIsFocused, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { EXPLORER_UI_URL, COIN_TYPE, IS_TESTNET } from '../constants/network';
import { formatBitcoinAddressShort } from '../constants/format';
import { AddressText } from '../components/AddressText';
import { useBalanceVisibility } from '../hooks/useBalanceVisibility';
import GlassIconButton from '../components/GlassIconButton';
import { GlassView } from '../components/GlassView';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Receive'>;
type ReceiveScreenRouteProp = RouteProp<RootStackParamList, 'Receive'>;




const format_btc = (sats: number) => (sats / 100000000).toFixed(8);

const ReceiveScreen = () => {
  const route = useRoute<ReceiveScreenRouteProp>();
  const navigation = useNavigation<NavigationProp>();
  const isFocused = useIsFocused();
  const {
    activeWallet,
    loading: wallet_loading,
    getOrCreateNextUnusedReceiveAddress,
    getLightningInvoice,
    isLightningInitialized,
    defaultLightningInvoice,
    updateAddressLabel,
    lightningAddress,
    registerLightningAddress,
    retryLightning,
    lightningInitError,
  } = useWallet();
  const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');

  const { theme, isDark } = useTheme();
  const styles = useMemo(() => getStyles(theme, isDark), [theme, isDark]);

  const mode = route.params?.mode || 'onchain';

  const [copied, set_copied] = useState(false);
  const [address_offset, set_address_offset] = useState(0);
  const [awaitingNext, setAwaitingNext] = useState(false);
  const [retryPool, setRetryPool] = useState(0);
  const [poolError, setPoolError] = useState(false);
  const hideBalance = useBalanceVisibility(isFocused);
  const scroll_ref = useRef<ScrollView>(null);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);

  const [lightningInvoice, setLightningInvoice] = useState<string>('');
  const [isGeneratingLightning, setIsGeneratingLightning] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [invoiceRetry, setInvoiceRetry] = useState(0);
  const invoiceRequestRef = useRef(0);
  const [isAmountModalVisible, setIsAmountModalVisible] = useState(false);
  const [modalAmountStr, setModalAmountStr] = useState('');
  const [appliedAmountSats, setAppliedAmountSats] = useState<number>(0);

  const [isEditingLabel, setIsEditingLabel] = useState(false);
  const [labelInput, setLabelInput] = useState('');

  const [isAddressModalVisible, setIsAddressModalVisible] = useState(false);
  const [addressUsername, setAddressUsername] = useState('');
  const [addressError, setAddressError] = useState('');
  useEffect(() => { if (!isAddressModalVisible) setAddressError(''); }, [isAddressModalVisible]);
  const [isRegisteringAddress, setIsRegisteringAddress] = useState(false);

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
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  useEffect(() => {
    set_address_offset(0);
    setAwaitingNext(false);
    setPoolError(false);
  }, [activeWallet?.id]);


  useEffect(() => {
    setAppliedAmountSats(0);
    setModalAmountStr('');
    setLightningInvoice('');
    setInvoiceError(null);
    ++invoiceRequestRef.current;
  }, [mode, activeWallet?.id]);

  useEffect(() => {
    const request = ++invoiceRequestRef.current;
    let cancelled = false;
    setInvoiceError(null);
    setLightningInvoice('');
    if (mode !== 'lightning' || !isLightningInitialized) {
      setIsGeneratingLightning(false);
      return;
    }
    if (appliedAmountSats === 0 && defaultLightningInvoice) {
      setLightningInvoice(defaultLightningInvoice);
      setIsGeneratingLightning(false);
      return;
    }
    setIsGeneratingLightning(true);
    getLightningInvoice(appliedAmountSats).then(invoice => {
      if (!cancelled && request === invoiceRequestRef.current) setLightningInvoice(invoice);
    }).catch(error => {
      if (!cancelled && request === invoiceRequestRef.current) setInvoiceError(error.message || 'Unable to create invoice.');
    }).finally(() => {
      if (!cancelled && request === invoiceRequestRef.current) setIsGeneratingLightning(false);
    });
    return () => { cancelled = true; };
  }, [mode, activeWallet?.id, isLightningInitialized, getLightningInvoice, appliedAmountSats,
    appliedAmountSats === 0 ? defaultLightningInvoice : '', invoiceRetry]);

  const path_prefix = useMemo(() => {
    if (activeWallet?.derivation_path) return activeWallet.derivation_path.replace(/h/g, "'");
    if (activeWallet?.scriptType === 'p2sh-p2wpkh') {
      return `m/49'/${COIN_TYPE}/0'`;
    }
    return `m/84'/${COIN_TYPE}/0'`;
  }, [activeWallet?.derivation_path, activeWallet?.scriptType]);

  const all_unused_addresses = useMemo(() => {
    if (!activeWallet) return [];
    const info_map = new Map(activeWallet.derivedAddressInfoCache.map(i => [i.address, i.tx_count]));
    return activeWallet.derivedReceiveAddresses
      .filter(addr => {
        const tx_count = info_map.get(addr.address) ?? 0;
        return tx_count === 0;
      })
      .sort((a, b) => a.index - b.index);
  }, [activeWallet]);

  // The provider republishes callbacks when unrelated Lightning state changes.
  // Request each missing index once and let the next published address advance the pool.
  const nextAddress = useRef(getOrCreateNextUnusedReceiveAddress);
  nextAddress.current = getOrCreateNextUnusedReceiveAddress;
  const last = activeWallet?.derivedReceiveAddresses.at(-1);
  useEffect(() => {
    if (!isFocused || mode !== 'onchain' || wallet_loading || !last || all_unused_addresses.length >= RECEIVE_GAP_LIMIT) return;
    let current = true;
    const failed = () => {
      if (!current) return;
      setPoolError(true);
      setAwaitingNext(false);
    };
    void nextAddress.current(last.address, last.index).then(result => {
      if (!result) failed();
      else if (current) setPoolError(false);
    }).catch(failed);
    return () => { current = false; };
  }, [isFocused, mode, wallet_loading, activeWallet?.id, last?.address, last?.index, all_unused_addresses.length, retryPool]);

  useEffect(() => {
    if (awaitingNext && all_unused_addresses.length > 1) {
      set_address_offset(1);
      setAwaitingNext(false);
    }
  }, [awaitingNext, all_unused_addresses.length]);

  const displayable_addresses = useMemo(() => {
    return all_unused_addresses.slice(0, RECEIVE_GAP_LIMIT);
  }, [all_unused_addresses]);

  const current_display_data = useMemo(() => {
    if (!activeWallet || displayable_addresses.length === 0) {
      return {
        address: activeWallet?.address || '',
        index: activeWallet?.receiveAddressIndex || 0,
        path: `${path_prefix}/0/${activeWallet?.receiveAddressIndex || 0}`,
        label: undefined
      };
    }
    const item = displayable_addresses[address_offset % displayable_addresses.length];
    return {
      address: item.address,
      index: item.index,
      path: `${path_prefix}/0/${item.index}`,
      label: item.label
    };
  }, [activeWallet, displayable_addresses, address_offset, path_prefix]);

  const copy_to_clipboard = (text: string) => {
    if (text) {
      Clipboard.setString(text);
      set_copied(true);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => set_copied(false), 1500);
    }
  };

  const on_share = async (text: string) => {
    appNotice.dismiss();
    if (text) {
      try {
        await Share.share({ message: text });
      } catch (error) {
        appNotice.show("Couldn’t share this address. Try again.");
      }
    }
  };

  const handleOpenAmountModal = () => {
    setModalAmountStr(appliedAmountSats > 0 ? appliedAmountSats.toString() : '');
    setIsAmountModalVisible(true);
  };

  const handleSaveAmount = async () => {
    const cleanAmount = modalAmountStr.replace(',', '.');
    const amountNum = parseFloat(cleanAmount);
    if (!modalAmountStr || isNaN(amountNum) || amountNum <= 0) {
      setAppliedAmountSats(0);
      setIsAmountModalVisible(false);
      if (mode === 'lightning' && isLightningInitialized) {
        setLightningInvoice(defaultLightningInvoice);
        setIsGeneratingLightning(false);
      }
      return;
    }
    const sats = parseInt(cleanAmount, 10);
    setAppliedAmountSats(sats);
    setIsAmountModalVisible(false);

    // The guarded effect generates the invoice for the selected amount.
  };

  const handleDiscardAmount = () => {
    setAppliedAmountSats(0);
    setModalAmountStr('');
    if (mode === 'lightning' && isLightningInitialized) {
      setLightningInvoice(defaultLightningInvoice);
      setIsGeneratingLightning(false);
    }
  };

  const handleRegisterAddress = async () => {
    const cleanUsername = addressUsername.trim().toLowerCase();
    if (!cleanUsername) return;

    setIsRegisteringAddress(true);
    setAddressError('');
    try {
      await registerLightningAddress(cleanUsername);
      setIsAddressModalVisible(false);
    } catch (error: any) {
      const message = String(error?.message ?? '').toLowerCase();
      let errorMsg = 'Couldn’t register this address. Check your connection and try again.';
      if (message.includes('conflict') || message.includes('already taken')) {
        errorMsg = "This username is taken. Choose another.";
      }
      setAddressError(errorMsg);
    } finally {
      setIsRegisteringAddress(false);
    }
  };

  const handle_view_details = (address: string) => {
    if (address) {
      navigation.navigate('AddressDetails', { address });
    }
  };

  const handle_open_explorer = (address: string) => {
    const url = `${EXPLORER_UI_URL}/address/${address}`;
    Linking.openURL(url).catch(() => appNotice.show("Couldn’t open the block explorer. Try again."));
  };

  const handle_next_address = () => {
    set_copied(false);
    if (displayable_addresses.length > 1) {
      set_address_offset(prev => (prev + 1) % displayable_addresses.length);
    } else {
      setAwaitingNext(true);
      if (poolError) {
        setPoolError(false);
        setRetryPool(value => value + 1);
      }
    }
  };

  const defaultAddressName = useMemo(() => {
    return `Address ${current_display_data.index}`;
  }, [current_display_data.index]);

  const startEditingLabel = () => {
    setLabelInput(current_display_data.label || defaultAddressName);
    setIsEditingLabel(true);
  };

  const saveLabel = async () => {
    if (updateAddressLabel && current_display_data.address) {
      const cleanLabel = labelInput.trim();
      const finalLabel = cleanLabel === defaultAddressName || cleanLabel === '' ? '' : cleanLabel;
      try { await updateAddressLabel(current_display_data.address, finalLabel); }
      catch { appNotice.show('Couldn’t save the address label. Try again.'); return; }
    }
    setIsEditingLabel(false);
  };

  const used_addresses = useMemo(() => {
    if (!activeWallet) return [];
    const change_address_set = new Set(activeWallet.derivedChangeAddresses.map(a => a.address));
    const derivedMap = new Map();
    activeWallet.derivedReceiveAddresses.forEach(a => derivedMap.set(a.address, a));

    return activeWallet.derivedAddressInfoCache
      .filter(item => {
        if (item.tx_count === 0) return false;
        if (change_address_set.has(item.address)) return false;
        return true;
      })
      .map(item => {
        const fullAddr = derivedMap.get(item.address);
        return {
          ...item,
          label: fullAddr?.label
        };
      })
      .sort((a, b) => a.index - b.index);
  }, [activeWallet]);

  // Keep the address history out of the QR rotation render path.
  const usedRows = useMemo(() => mode !== 'onchain' ? null :
    used_addresses.map((item) => {
      const balance = item.balance;
      return (
        <TouchableOpacity
          key={item.index.toString()}
          style={styles.row}
          onPress={() => handle_view_details(item.address)}
        >
          <View style={styles.addressContainer}>
            <Text style={styles.addressLabelListText}>{item.label || `Address ${item.index}`}</Text>
            <Text style={styles.addressShortText}>{formatBitcoinAddressShort(item.address)}</Text>
            <Text style={styles.derivationPath}>{path_prefix}/0/{item.index}</Text>
          </View>
          <View style={styles.balanceContainer}>
            <Text style={styles.balanceText}>
              {hideBalance ? '*******' : (
                <>{format_btc(balance)} <Text style={styles.orangeSymbol}>₿</Text></>
              )}
            </Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Open address in block explorer" onPress={() => handle_open_explorer(item.address)}>
              <Feather name="external-link" size={18} color={theme.colors.primary} />
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      );
    })
  , [mode, used_addresses, hideBalance, styles, path_prefix, navigation, theme.colors.primary, appNotice.show]);

  const loading_info = wallet_loading || !activeWallet;
  const currentLnString = (appliedAmountSats === 0 && lightningAddress) ? lightningAddress : lightningInvoice;
  const qrEncodeString = (appliedAmountSats === 0 && lightningAddress) ? `lightning:${lightningAddress}` : lightningInvoice;

  const isAmountValid = /^\d+$/.test(modalAmountStr) && Number.isSafeInteger(Number(modalAmountStr));
  const isAddressValid = addressUsername.trim().length > 0 && (!lightningAddress || addressUsername.trim().toLowerCase() !== lightningAddress.split('@')[0]);

  const memoizedOnchainQR = useMemo(() => {
    if (!current_display_data?.address) return null;
    return (
      <WalletQRCode value={current_display_data.address} />
    );
  }, [current_display_data?.address, theme.colors.background, theme.colors.primary]);

  const memoizedLightningQR = useMemo(() => {
    if (!qrEncodeString) return null;
    return (
      <WalletQRCode value={qrEncodeString} />
    );
  }, [qrEncodeString, theme.colors.background, theme.colors.primary]);

  if (loading_info) {
    return (
      <View style={{ flex: 1 }}><View style={styles.centeredContainer}>
        <ActivityIndicator size="large" color={theme.colors.bitcoin} />
      </View>{appNotice.pill}</View>
    );
  }

  return (
    <View style={{ flex: 1 }}><KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={{ flex: 1, backgroundColor: theme.colors.background }}
    >
      <Modal visible={isAmountModalVisible} transparent animationType="fade">
        <Pressable style={styles.modalOverlay} onPress={() => setIsAmountModalVisible(false)}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'position' : undefined}
            style={styles.keyboardAvoidingView}
          >
            <Pressable style={styles.modalContent} onPress={(e) => e.stopPropagation()}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Set request amount</Text>
                <GlassIconButton accessibilityLabel="Close request amount" onPress={() => setIsAmountModalVisible(false)} align="flex-end">
                  <Feather name="x" size={20} color={theme.colors.primary} />
                </GlassIconButton>
              </View>

              <StyledInput
                placeholder="0"
                value={modalAmountStr}
                onChangeText={setModalAmountStr}
                keyboardType="numeric"
                autoFocus
                rightElement={
                  <Text style={styles.currencyLabel}>sats</Text>
                }
              />

              <TouchableOpacity
                style={[styles.modalButtonPrimary, !isAmountValid && styles.modalButtonDisabled]}
                onPress={handleSaveAmount}
                disabled={!isAmountValid}
              >
                <Text style={styles.modalButtonTextPrimary}>Save amount</Text>
              </TouchableOpacity>
            </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>

      <Modal visible={isAddressModalVisible} transparent animationType="fade">
        <Pressable style={styles.modalOverlay} onPress={() => !isRegisteringAddress && setIsAddressModalVisible(false)}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.keyboardAvoidingView}
          >
            <Pressable style={styles.modalContent} onPress={(e) => e.stopPropagation()}>
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalTitle}>
                    {lightningAddress ? 'Change lightning address' : 'Claim lightning address'}
                  </Text>
                  <Text style={{ fontSize: 14, color: theme.colors.muted, marginTop: 4 }}>
                    You can always change it later
                  </Text>
                </View>
                <GlassIconButton accessibilityLabel="Close Lightning address" onPress={() => setIsAddressModalVisible(false)} disabled={isRegisteringAddress} align="flex-end">
                  <Feather name="x" size={20} color={theme.colors.primary} />
                </GlassIconButton>
              </View>

              <StyledInput
                placeholder="username"
                value={addressUsername}
                onChangeText={value => { setAddressUsername(value); setAddressError(''); }}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                rightElement={
                  <Text style={styles.currencyLabel}>@pay.hd-apps.com</Text>
                }
              />

              {addressError ? <Text accessibilityRole="alert" style={{ color: theme.colors.error, fontSize: 13, marginTop: 8 }}>{addressError}</Text> : null}
              <TouchableOpacity
                style={[styles.modalButtonPrimary, (isRegisteringAddress || !isAddressValid) && styles.modalButtonDisabled]}
                onPress={handleRegisterAddress}
                disabled={isRegisteringAddress || !isAddressValid}
              >
                {isRegisteringAddress ? (
                  <ActivityIndicator color={theme.colors.bitcoin} />
                ) : (
                  <Text style={styles.modalButtonTextPrimary}>
                    {lightningAddress ? 'Update address' : 'Claim address'}
                  </Text>
                )}
              </TouchableOpacity>
            </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>

      <ScrollView
        ref={scroll_ref}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={true}
        bounces={false}
      >
        {mode === 'onchain' ? (
          <>
            <View style={styles.qrContainer}>
              <Text style={styles.derivationPathDisplay}>{current_display_data.path}</Text>

              <Pressable
                style={({ pressed }) => [styles.qrCodeWrapper, { opacity: pressed ? 0.8 : 1 }]}
                onPress={() => copy_to_clipboard(current_display_data.address)}
              >
                {copied && (
                  <View style={styles.copiedOverlay} pointerEvents="none">
                    <Feather name="copy" size={32} color={theme.colors.primary} />
                    <Text style={styles.copiedText}>Copied!</Text>
                  </View>
                )}
                {current_display_data.address ? memoizedOnchainQR : null}
              </Pressable>

              {IS_TESTNET && (
                <View style={styles.warningBanner}>
                  <Feather name="alert-triangle" size={14} color={theme.colors.muted} />
                  <Text style={styles.warningText}>Send only testnet coins.</Text>
                </View>
              )}

              <AddressText
                style={styles.addressText}
                selectable
                address={current_display_data.address}
                groupSize={6}
                padLastLine
              />

              <View
                style={{
                  marginTop: 16
                }}
              >
                <GlassView
                  width={272}
                  height={40}
                  shape="capsule"
                  interactive={true}
                  style={{ overflow: 'visible' }}
                >
                  {isEditingLabel ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, height: '100%', width: '100%' }}>
                      <TextInput
                        style={styles.addressLabelInput}
                        value={labelInput}
                        onChangeText={setLabelInput}
                        onBlur={saveLabel}
                        onSubmitEditing={saveLabel}
                        autoFocus
                        returnKeyType="done"
                        selectTextOnFocus
                        keyboardAppearance={isDark ? 'dark' : 'light'}
                        placeholderTextColor={theme.colors.muted}
                      />
                    </View>
                  ) : (
                    <Pressable
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, height: '100%', width: '100%' }}
                      onPress={startEditingLabel}
                    >
                      <Text style={{ fontSize: 14, fontWeight: 'bold', color: theme.colors.primary }} numberOfLines={1} ellipsizeMode="middle">
                        {current_display_data.label || defaultAddressName}
                      </Text>
                      <Feather name="edit" size={14} color={theme.colors.primary} />
                    </Pressable>
                  )}
                </GlassView>
              </View>
            </View>

            {poolError && displayable_addresses.length < 2 && (
              <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>Couldn’t prepare another address. Tap New address to retry.</Text>
            )}
            <View style={styles.actionsContainer}>
              <TouchableOpacity style={styles.actionButton} onPress={() => copy_to_clipboard(current_display_data.address)}>
                <Feather name="copy" size={24} color={theme.colors.primary} />
                <Text style={styles.actionButtonText}>Copy</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.actionButton, loading_info && styles.actionButtonDisabled]}
                onPress={handle_next_address}
                accessibilityRole="button"
                accessibilityLabel="New address"
                accessibilityState={{ busy: awaitingNext }}
                disabled={loading_info || awaitingNext || !last}
              >
                {awaitingNext ? <ActivityIndicator color={theme.colors.bitcoin} /> : <Feather name="refresh-cw" size={24} color={theme.colors.primary} />}
                <Text style={styles.actionButtonText}>New address</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.actionButton} onPress={() => on_share(current_display_data.address)}>
                <Feather name="share-2" size={24} color={theme.colors.primary} />
                <Text style={styles.actionButtonText}>Share</Text>
              </TouchableOpacity>
            </View>

            {used_addresses.length > 0 && <>
              <View style={styles.listHeaderContainer}>
                <Text style={styles.listHeader}>Used addresses</Text>
                {wallet_loading && <ActivityIndicator color={theme.colors.bitcoin} />}
              </View>

              {usedRows}
            </>}
          </>
        ) : (
          <View style={styles.lnContainer}>
            <View style={styles.lnContainer}>
              {invoiceError && (
                <TouchableOpacity onPress={() => setInvoiceRetry(value => value + 1)}>
                  <Text style={styles.lnErrorText}>{invoiceError} Tap to retry.</Text>
                </TouchableOpacity>
              )}
              {!isLightningInitialized ? (
                <View style={styles.lnError}>
                  <Feather name="alert-circle" size={48} color={theme.colors.error} style={{ marginBottom: 16 }} />
                  <Text style={styles.lnErrorText}>{lightningInitError || 'Connecting to Lightning…'}</Text>
                  {!!lightningInitError && <TouchableOpacity onPress={() => { void retryLightning().catch(error => appNotice.show("Couldn’t reconnect to Lightning. Try again.")); }}>
                    <Text style={styles.actionButtonText}>Retry Lightning connection</Text>
                  </TouchableOpacity>}
                </View>
              ) : (
                <>
                  <View style={styles.qrContainer}>
                    <Text style={styles.derivationPathDisplay}>
                      {appliedAmountSats === 0 ? (lightningAddress ? 'Lightning address' : 'BOLT11 invoice') : 'BOLT11 invoice'}
                    </Text>

                    <Pressable
                      style={({ pressed }) => [styles.qrCodeWrapper, { opacity: pressed ? 0.8 : 1 }]}
                      onPress={() => !isGeneratingLightning && copy_to_clipboard(currentLnString)}
                      disabled={isGeneratingLightning || !currentLnString}
                    >
                      {copied && (
                        <View style={styles.copiedOverlay} pointerEvents="none">
                          <Feather name="copy" size={32} color={theme.colors.primary} />
                          <Text style={styles.copiedText}>Copied!</Text>
                        </View>
                      )}
                      {isGeneratingLightning ? (
                        <View style={{ height: WALLET_QR_SIZE, width: WALLET_QR_SIZE, justifyContent: 'center', alignItems: 'center' }}>
                          <ActivityIndicator size="large" color={theme.colors.bitcoin} />
                          <Text style={{ color: theme.colors.muted, marginTop: 12 }}>Generating...</Text>
                        </View>
                      ) : currentLnString ? memoizedLightningQR : null}
                    </Pressable>

                    {appliedAmountSats === 0 && !isGeneratingLightning ? (
                      <Pressable
                        style={{
                          marginTop: 16,
                          shadowColor: theme.colors.primary,
                          shadowOffset: { width: 0, height: 0 },
                          shadowOpacity: 0.25,
                          shadowRadius: 2,
                        }}
                        onPress={() => {
                          if (lightningAddress) {
                            setAddressUsername(lightningAddress.split('@')[0]);
                          } else {
                            setAddressUsername('');
                          }
                          setIsAddressModalVisible(true);
                        }}
                      >
                        <GlassView
                          width={272}
                          height={40}
                          shape="capsule"
                          interactive={true}
                          style={{ overflow: 'visible' }}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, height: '100%', width: '100%' }}>
                            {lightningAddress ? (
                              <Text style={{ fontSize: 14, fontWeight: 'bold' }} numberOfLines={1} ellipsizeMode="middle">
                                <Text style={{ color: theme.colors.bitcoin }}>{lightningAddress.split('@')[0]}</Text>
                                <Text style={{ color: theme.colors.primary }}>@{lightningAddress.split('@').slice(1).join('@')}</Text>
                              </Text>
                            ) : (
                              <Text style={{ fontSize: 14, fontWeight: 'bold', color: theme.colors.primary }} numberOfLines={1} ellipsizeMode="middle">
                                Claim lightning address
                              </Text>
                            )}
                            <Feather name="edit" size={14} color={theme.colors.primary} />
                          </View>
                        </GlassView>
                      </Pressable>
                    ) : null}

                    {appliedAmountSats > 0 && !isGeneratingLightning ? (
                      <View
                        style={{
                          marginTop: 16,
                          shadowColor: theme.colors.primary,
                          shadowOffset: { width: 0, height: 0 },
                          shadowOpacity: 0.25,
                          shadowRadius: 2,
                        }}
                      >
                        <GlassView
                          width={272}
                          height={40}
                          shape="capsule"
                          interactive={true}
                          style={{ overflow: 'visible' }}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, height: '100%', width: '100%' }}>
                            <Text style={{ fontSize: 14, fontWeight: 'bold' }} numberOfLines={1} ellipsizeMode="middle">
                              <Text style={{ color: theme.colors.bitcoin }}>{appliedAmountSats.toLocaleString()}</Text>
                              <Text style={{ color: theme.colors.primary }}> sats</Text>
                            </Text>
                            <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove request amount" onPress={handleDiscardAmount}>
                              <Feather name="x" size={14} color={theme.colors.primary} />
                            </Pressable>
                          </View>
                        </GlassView>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.actionsContainer}>
                    <TouchableOpacity
                      style={[styles.actionButton, isGeneratingLightning && styles.actionButtonDisabled]}
                      onPress={() => copy_to_clipboard(currentLnString)}
                      disabled={isGeneratingLightning || !currentLnString}
                    >
                      <Feather name="copy" size={24} color={theme.colors.primary} />
                      <Text style={styles.actionButtonText}>Copy</Text>
                    </TouchableOpacity>

                    <TouchableOpacity style={styles.actionButton} onPress={handleOpenAmountModal}>
                      <Feather name="edit" size={24} color={theme.colors.primary} />
                      <Text style={styles.actionButtonText}>Set amount</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.actionButton, isGeneratingLightning && styles.actionButtonDisabled]}
                      onPress={() => on_share(currentLnString)}
                      disabled={isGeneratingLightning || !currentLnString}
                    >
                      <Feather name="share-2" size={24} color={theme.colors.primary} />
                      <Text style={styles.actionButtonText}>Share</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>{appNotice.pill}</View>
  );
};

const getStyles = (theme: Theme, isDark: boolean) => StyleSheet.create({
  centeredContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: theme.colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 32,
    backgroundColor: theme.colors.background,
  },
  qrContainer: {
    alignItems: 'center',
    paddingTop: 16,
    width: '100%',
    borderBottomWidth: 0,
    borderColor: theme.colors.border,
  },
  qrCodeWrapper: walletQRCardStyle(theme, isDark),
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
  addressLabelListText: {
    fontSize: 14,
    color: theme.colors.primary,
  },
  amountUnit: {
    fontSize: 20,
    fontWeight: 'normal',
    color: theme.colors.primary,
  },
  amountBitcoin: {
    fontSize: 20,
    fontWeight: 'normal',
    color: theme.colors.bitcoin,
  },
  addressText: {
    fontSize: 14,
    textAlign: 'center',
    color: theme.colors.primary,
    lineHeight: 24,
    marginTop: 8,
    paddingHorizontal: 72,
  },
  derivationPathDisplay: {
    fontSize: 14,
    color: theme.colors.muted,
    marginBottom: 8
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
    color: theme.colors.primary
  },
  actionsContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 16,
    width: '100%',
    paddingVertical: 1,
    marginTop: 12,
  },
  actionButton: {
    alignItems: 'center',
    padding: 12,
    minWidth: 70
  },
  actionButtonDisabled: {
    opacity: 0.3,
  },
  actionButtonText: {
    color: theme.colors.primary,
    fontSize: 14,
    marginTop: 8
  },
  listHeaderContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 24,
  },
  listHeader: {
    fontSize: 16,
    fontWeight: 'bold',
    color: theme.colors.primary,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  addressContainer: {
    flex: 3,
    gap: 2
  },
  addressShortText: {
    fontSize: 14,
    color: theme.colors.muted,
  },
  derivationPath: {
    fontSize: 14,
    color: theme.colors.muted,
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
  orangeSymbol: {
    fontSize: 14,
    color: theme.colors.bitcoin,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.colors.surface,
    paddingVertical: 8,
    paddingHorizontal: 16,
    marginHorizontal: 20,
    marginTop: 16,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  warningText: {
    fontSize: 12,
    color: theme.colors.muted,
    fontWeight: '400',
  },
  lnContainer: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
  },
  lnError: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 60,
  },
  lnErrorText: {
    color: theme.colors.error,
    fontSize: 16,
    textAlign: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    overflow: 'hidden',
  },
  keyboardAvoidingView: {
    width: '100%',
    maxWidth: 420,
  },
  modalContent: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    backgroundColor: theme.colors.surface,
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: theme.colors.primary,
  },
  modalButtonPrimary: {
    backgroundColor: theme.colors.primary,
    height: 52,
    borderRadius: 8,
    marginTop: 16,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  modalButtonDisabled: {
    opacity: 0.4,
  },
  modalButtonTextPrimary: {
    color: theme.colors.inversePrimary,
    fontSize: 16,
    fontWeight: '600',
  },
  currencyLabel: {
    fontSize: 16,
    color: theme.colors.primary,
    fontFamily: 'SpaceMono-Bold',
    marginRight: 16,
  },
});

export default ReceiveScreen;
