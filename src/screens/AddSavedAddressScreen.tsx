import { useAppNotice } from '../components/AppNotice';
import React, { useState, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Text } from '../components/StyledText';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useWallet } from '../contexts/WalletContext';
import { validateBitcoinAddress } from '../services/bitcoin';
import { RootStackParamList } from '../types';
import { useTheme } from '../contexts/ThemeContext';
import { Theme } from '../constants/theme';
import { StyledInput } from '../components/StyledInput';
import { AddressText } from '../components/AddressText';
import * as Clipboard from 'expo-clipboard';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'AddSavedAddress'>;

const AddSavedAddressScreen = () => {
  const appNotice = useAppNotice();
  const [address, setAddress] = useState('');
  const [addressError, setAddressError] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const { savedAddresses, addSavedAddress } = useWallet();
  const { theme, isDark } = useTheme();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const navigation = useNavigation<NavigationProp>();
  const handlePasteFromClipboard = async () => {
    appNotice.dismiss();
    try {
      const text = await Clipboard.getStringAsync();
      if (text) { setAddress(text); setAddressError(''); }
      else appNotice.show('The clipboard is empty.');
    } catch { appNotice.show('Couldn’t paste. Touch and hold the field to paste manually.'); }
  };

  const handleSaveAddress = async () => {
    appNotice.dismiss();
    const trimmedAddress = address.trim();
    if (!trimmedAddress) {
      setAddressError('Enter a Bitcoin address.');
      return;
    }
    if (!validateBitcoinAddress(trimmedAddress)) {
      setAddressError('Enter a valid Bitcoin address.');
      return;
    }
    setAddressError('');
    setLoading(true);
    try {
      const existing = savedAddresses.find(a => a.address === trimmedAddress);
      if (existing) {
        appNotice.show("This address is already saved.");
        setLoading(false);
        return;
      }
      await addSavedAddress({
        address: trimmedAddress,
        name: name.trim() || '',
        balance: 0,
        lastUpdated: new Date(),
      });
      navigation.goBack();
    } catch (error) {
      console.error('Error saving address:', error);
      appNotice.show("Couldn’t save this address. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleScanPress = () => {
    navigation.navigate('QRScanner', {
      onScanSuccess: (scannedData) => {
        setAddress(scannedData);
      },
    });
  };

  return (
    <View style={{ flex: 1 }}><View style={styles.container}>

      <View style={styles.inputSpacing}>
        <Text style={styles.label}>Bitcoin address</Text>
        <StyledInput
          placeholder="Enter a Bitcoin address"
          value={address}
          onChangeText={value => { setAddress(value); setAddressError(''); }}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardAppearance={isDark ? 'dark' : 'light'}
          editable={!loading}
          rightElement={
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <TouchableOpacity
                style={styles.scanButton}
                onPress={handlePasteFromClipboard}
                disabled={loading}
              >
                <Feather name="clipboard" size={20} color={theme.colors.primary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.scanButton}
                onPress={handleScanPress}
                disabled={loading}
              >
                <Feather name="camera" size={20} color={theme.colors.primary} />
              </TouchableOpacity>
            </View>
          }
        />
        {addressError ? <Text accessibilityRole="alert" style={{ color: theme.colors.error, fontSize: 13, marginTop: 8 }}>{addressError}</Text> : null}
        {!!address.trim() && (
          <AddressText
            style={styles.addressPreview}
            address={address.trim()}
          />
        )}
      </View>

      <Text style={styles.label}>Label (optional)</Text>
      <StyledInput
        placeholder="e.g., My friend's wallet"
        value={name}
        onChangeText={setName}
        editable={!loading}
        keyboardAppearance={isDark ? 'dark' : 'light'}
        containerStyle={styles.inputSpacing}
      />


      <TouchableOpacity
        style={[styles.button, loading && styles.buttonDisabled]}
        onPress={handleSaveAddress}
        disabled={loading}
      >
        {loading ? (
          <ActivityIndicator color={theme.colors.bitcoin} />
        ) : (
          <View style={styles.buttonContentRow}>
            <Feather name="plus-circle" size={18} color={theme.colors.inversePrimary} />
            <Text style={styles.buttonText}>Add address</Text>
          </View>
        )}
      </TouchableOpacity>
    </View>{appNotice.pill}</View>
  );
};

const getStyles = (theme: Theme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
    padding: 24
  },
  label: {
    fontSize: 16,
    marginBottom: 8,
    color: theme.colors.primary,
    fontWeight: '500'
  },
  inputSpacing: {
    marginBottom: 24
  },
  addressPreview: {
    fontSize: 14,
    fontFamily: 'monospace',
    marginTop: 8,
    color: theme.colors.muted,
  },
  scanButton: {
    padding: 10
  },
  button: {
    backgroundColor: theme.colors.primary,
    borderRadius: 8,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 56
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: theme.colors.inversePrimary,
    fontSize: 16,
    fontWeight: '600'
  },
  buttonContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
});

export default AddSavedAddressScreen;