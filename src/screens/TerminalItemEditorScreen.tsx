import { useAppNotice } from '../components/AppNotice';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyledInput } from '../components/StyledInput';
import { useTerminalPro } from '../contexts/TerminalProContext';
import { useTerminalProGate } from '../hooks/useTerminalProGate';
import { Text } from '../components/StyledText';
import { useTheme } from '../contexts/ThemeContext';
import { useActiveWallet } from '../contexts/WalletContext';
import { useWalletMode } from '../contexts/WalletModeContext';
import { useKeyboardScroll } from '../hooks/useKeyboardScroll';
import { formatFiatMinor, formatTerminalAmount, parseFiatMinor, parseTerminalAmount, TerminalNetwork, TerminalUnit } from '../services/terminal';
import { saveTerminalItem, TerminalItem } from '../services/terminalItems';
import TerminalSheetHeader from './TerminalSheetHeader';

type Props = { walletId: string; network: TerminalNetwork; preferredUnit: TerminalUnit; initialItem?: TerminalItem; onSaved?: (items: TerminalItem[]) => void; onClose: () => void };
const units: TerminalUnit[] = ['USD', 'EUR', 'CHF', 'sats', 'BTC'];

function priceText(item?: TerminalItem) {
  if (!item) return '';
  if (item.unit === 'sats') return String(item.unitPrice);
  if (item.unit === 'BTC') return formatTerminalAmount(item.unitPrice, 'BTC');
  return formatFiatMinor(item.unitPrice);
}

export default function TerminalItemEditorScreen({ walletId, network, preferredUnit, initialItem, onSaved, onClose }: Props) {
  const appNotice = useAppNotice(`${network}:${walletId}`);
  const { theme } = useTheme();
  const activeWallet = useActiveWallet();
  const { cashierState } = useWalletMode();
  const focused = useIsFocused();
  const pro = useTerminalPro();
  const proRef = useRef(pro.status);
  proRef.current = pro.status;
  const navigation = useNavigation<NativeStackNavigationProp<{ ItemEditor: undefined }>>();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const insets = useSafeAreaInsets();
  const { scrollViewRef, paddingBottom, handleInputFocus } = useKeyboardScroll({ basePaddingBottom: insets.bottom + 36 });
  const [name, setName] = useState(initialItem?.name ?? '');
  const [price, setPrice] = useState(priceText(initialItem));
  const [unit, setUnit] = useState<TerminalUnit>(initialItem?.unit ?? preferredUnit);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  useLayoutEffect(() => { navigation.setOptions({ gestureEnabled: !busy }); }, [navigation, busy]);
  const ownerRef = useRef(false);
  const scopeRef = useRef(`${network}:${walletId}`);
  scopeRef.current = `${network}:${walletId}`;
  const ownerAllowed = cashierState === 'off' && activeWallet?.id === walletId && activeWallet.type !== 'watch-only';
  ownerRef.current = focused && ownerAllowed;
  const screenScope = `${network}:${walletId}`;
  const ownerCurrent = () => mounted.current && ownerRef.current && scopeRef.current === screenScope;

  const proGate = useTerminalProGate({ allowed: focused && ownerAllowed, scope: `${network}:${walletId}:item-editor` });
  const save = async () => {
    appNotice.dismiss();
    if (busyRef.current || !ownerCurrent()) return;
    let item: TerminalItem;
    try {
      const entered = price.trim();
      const normalized = /,/.test(entered) && !/\./.test(entered) && (entered.match(/,/g) || []).length === 1 ? entered.replace(',', '.') : entered;
      const unitPrice = unit === 'sats' || unit === 'BTC' ? parseTerminalAmount(normalized, unit) : parseFiatMinor(normalized);
      item = { id: initialItem?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: name.trim(), unit, unitPrice };
    } catch (failure) { setError((failure as Error).message); return; }
    busyRef.current = true; setBusy(true); setError('');
    try {
      const saved = await saveTerminalItem(walletId, network, item, ownerCurrent, () => proRef.current === 'pro');
      if (ownerCurrent()) { onSaved?.(saved); onClose(); }
    } catch (failure) {
      if (ownerCurrent()) {
        if ((failure as { code?: string }).code === 'TERMINAL_ITEM_PRO_REQUIRED') proGate.openPro();
        else if ((failure as Error).message === 'Invalid item.') setError('Enter an item name and a valid price.');
        else appNotice.show('Couldn’t save this item. Try again.');
      }
    } finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };

  return <View style={{ flex: 1 }}><><View style={[styles.root, { backgroundColor: theme.colors.background }]}>
    <TerminalSheetHeader title={initialItem ? 'Edit item' : 'Add item'} closeLabel="Close item editor" disabled={busy} onClose={() => { if (!busyRef.current) onClose(); }} />
    {ownerAllowed ? <ScrollView ref={scrollViewRef} style={styles.scroll} contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom }]}>
      <Text style={[styles.fieldLabel, { color: theme.colors.primary }]}>Name</Text>
      <StyledInput accessibilityLabel="Item name" value={name} editable={!busy} onChangeText={value => { if (!busyRef.current) { setName(value); setError(''); } }} maxLength={60} autoFocus={!initialItem} autoCapitalize="sentences" />
      <Text style={[styles.fieldLabel, { color: theme.colors.primary }]}>Price</Text>
      <StyledInput accessibilityLabel="Item price" value={price} editable={!busy} onChangeText={value => { if (!busyRef.current) { setPrice(value); setError(''); } }} keyboardType="decimal-pad" onFocus={handleInputFocus} />
      <View style={styles.units}>{units.map(choice => <TouchableOpacity key={choice} accessibilityRole="button" accessibilityLabel={`Price in ${choice}`} accessibilityState={{ selected: unit === choice, disabled: busy }} disabled={busy} onPress={() => { if (!busyRef.current && choice !== unit) { setUnit(choice); setPrice(''); setError(''); } }} style={[styles.unit, { borderColor: unit === choice ? theme.colors.bitcoin : theme.colors.border }]}><Text style={{ color: theme.colors.primary }}>{choice}</Text></TouchableOpacity>)}</View>
      {error ? <Text accessibilityRole="alert" style={[styles.message, { color: theme.colors.error }]}>{error}</Text> : null}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Save item" disabled={busy} onPress={() => { void save(); }} style={[styles.save, { backgroundColor: theme.colors.primary }]}>{busy ? <ActivityIndicator size="small" color={theme.colors.bitcoin} /> : <Text style={{ color: theme.colors.inversePrimary, fontFamily: 'SpaceMono-Bold' }}>Save item</Text>}</TouchableOpacity>
    </ScrollView> : <Text style={[styles.message, { color: theme.colors.muted, marginTop: insets.top + 110, marginHorizontal: 24 }]}>Owner access is required to edit items.</Text>}
  </View>{proGate.proSheet}</>{appNotice.pill}</View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flex: 1, minHeight: 0 }, content: { paddingHorizontal: 24, paddingTop: 20 },
  fieldLabel: { fontSize: 16, fontWeight: '700', marginTop: 14, marginBottom: 8 },
  units: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 16 },
  unit: { minHeight: 36, minWidth: 55, paddingHorizontal: 8, borderWidth: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  message: { fontSize: 12, marginTop: 12 },
  save: { minHeight: 50, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginTop: 24 },
});
