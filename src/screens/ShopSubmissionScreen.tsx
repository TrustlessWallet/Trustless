import AnimatedSuccess from '../components/AnimatedSuccess';
import { TerminalSearchInput } from '../components/TerminalSearchInput';
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, AppState, Keyboard, KeyboardAvoidingView, Linking, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import * as Location from 'expo-location';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { Text } from '../components/StyledText';
import { StyledInput } from '../components/StyledInput';
import { useAppNotice } from '../components/AppNotice';
import GlassIconButton from '../components/GlassIconButton';
import { useTheme } from '../contexts/ThemeContext';
import { loadTerminalReceiptBranding } from '../services/terminalReceiptBranding';
import { archiveShop, emptyDraft, nearby, nearbyPlaces, openShops, Pin, readShopReceipts, readShop, reviewTicket, saveShop, sendShop, ShopDraft, ShopRecord, signIn, signOut } from '../services/shopSubmission';
import TerminalSheetHeader from './TerminalSheetHeader';

type Props = { walletId: string; initialPin?: Pin; onClose: () => void };
type Match = { name: string; url?: string };
const focusRegion = (pin: Pin) => ({ ...pin, latitudeDelta: 0.006, longitudeDelta: 0.006 });
const categories = ['cafe', 'restaurant', 'bakery', 'hotel', 'supermarket'];
const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export default function ShopSubmissionScreen({ walletId, initialPin, onClose }: Props) {
  const { theme: { colors } } = useTheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const navigation = useNavigation();
  const notice = useAppNotice(walletId);
  const [receipts, setReceipts] = useState<ShopRecord[]>([]);
  const [currentRecord, setRecord] = useState<ShopRecord>();
  const [hub, setHub] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState<ShopRecord>();
  const record = selectedReceipt ?? currentRecord;
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [auth, setAuth] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [matches, setMatches] = useState<Match[]>([]);
  const [checked, setChecked] = useState(false);
  const [extras, setExtras] = useState(false);
  const [custom, setCustom] = useState(false);
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');
  const [ticket, setTicket] = useState('');
  const [status, setStatus] = useState('');
  const [listed, setListed] = useState<Match>();
  const [retryConfirmed, setRetryConfirmed] = useState(false);
  const map = useRef<MapView>(null);
  const latest = useRef<ShopRecord | undefined>(undefined);
  const live = useRef(false);
  const locked = useRef(false);
  const generation = useRef(0);
  const firstPin = useRef(initialPin);
  const active = useRef(focused);
  active.current = focused;

  useEffect(() => {
    live.current = true;
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') { generation.current++; setPassword(''); }
    });
    let cancelled = false;
    async function load() {
      try {
        const saved = await readShop(walletId);
        const history = await readShopReceipts(walletId);
        if (!cancelled) setReceipts(history);
        const branding = saved ? null : await loadTerminalReceiptBranding(walletId, 'mainnet').catch(() => null);
        const value: ShopRecord = saved ?? { step: 'location', draft: { ...emptyDraft, pin: firstPin.current ?? null, name: branding?.name ?? '' } };
        if (!cancelled) { latest.current = value; setRecord(value); setHub(history.length > 0 || !!value.outcome); setLoadError(false); }
      } catch { if (!cancelled) setLoadError(true); }
    }
    void load();
    return () => { cancelled = true; live.current = false; generation.current++; sub.remove(); };
  }, [walletId, reload]);

  function update(value: ShopRecord) {
    latest.current = value;
    if (live.current) setRecord(value);
    return saveShop(walletId, value);
  }
  function change(value: ShopRecord) {
    setIssue('');
    void update(value).catch(() => { if (live.current) setIssue('Cannot save this draft on your device. Check available storage.'); });
  }
  function edit(fields: Partial<ShopDraft>) {
    if (!latest.current || locked.current) return;
    change({ ...latest.current, draft: { ...latest.current.draft, ...fields } });
  }
  function move(step: ShopRecord['step']) {
    if (!latest.current) return;
    Keyboard.dismiss(); setAuth(false); setPassword(''); setChecked(false); setMatches([]);
    change({ ...latest.current, step });
  }
  async function run(task: () => Promise<void>, fallback: string) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setIssue('');
    try { await task(); } catch { if (live.current) setIssue(fallback); }
    finally { locked.current = false; if (live.current) setBusy(false); }
  }
  function close() { if (!locked.current) { generation.current++; onClose(); } }
  function open(url: string) { void Linking.openURL(url).catch(() => notice.show('Couldn’t open this link.')); }
  useEffect(() => { if (issue) notice.show(issue); }, [issue]);
  function button(title: string, press: () => void, primary = false, selected?: boolean) {
    const compact = selected !== undefined;
    return <TouchableOpacity key={title} accessibilityRole="button" accessibilityState={{ disabled: busy, selected }} disabled={busy} onPress={press}
      style={[styles.button, !compact && { minHeight: 56 }, primary && { borderWidth: 0 }, { borderColor: selected ? colors.bitcoin : compact ? colors.border : colors.primary, backgroundColor: primary ? colors.primary : 'transparent' }]}>
      {busy && primary && <ActivityIndicator style={{ position: 'absolute', left: 16 }} color={colors.inversePrimary} />}
      <Text style={{ color: primary ? colors.inversePrimary : colors.primary, fontFamily: compact ? 'SpaceMono-Regular' : 'SpaceMono-Bold', fontSize: compact ? 14 : 16 }}>{title}</Text>
    </TouchableOpacity>;
  }
  function field(title: string, value: string, onChangeText: (s: string) => void, secure = false) {
    return <View style={styles.field}><Text style={{ color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 14 }}>{title}</Text>
      <StyledInput accessibilityLabel={title} value={value} editable={!busy} maxLength={secure ? 256 : 240} onChangeText={onChangeText}
        autoFocus={title === 'Business category'} autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" secureTextEntry={secure} /></View>;
  }
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !busy });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [busy, navigation]);
  const d = record?.draft;
  function setPin(pin: Pin) {
    if (!latest.current) return;
    change({ ...latest.current, draft: { ...latest.current.draft, pin } });
    setMatches([]); setChecked(false);
  }
  function locate(byAddress: boolean) {
    void run(async () => {
      let pin: Pin;
      if (byAddress) {
        if (!query.trim()) { setIssue('Enter a street and city to search.'); return; }
        if (Platform.OS === 'android' && !(await Location.requestForegroundPermissionsAsync()).granted) {
          setIssue('Android requires location access for address search. You can still tap the map to place your shop.'); return;
        }
        const [result] = await Location.geocodeAsync(query.trim());
        if (!result) { setIssue('Address not found. Try a street and city, or tap the map.'); return; }
        pin = result;
      } else {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!permission.granted) { setIssue('Location access is off. Tap the map to place your shop.'); return; }
        pin = (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })).coords;
      }
      if (!live.current || !active.current) return;
      const coords = { latitude: pin.latitude, longitude: pin.longitude };
      setPin(coords); map.current?.animateToRegion(focusRegion(coords)); Keyboard.dismiss();
    }, 'Couldn’t find this location. You can tap the map to place your shop.');
  }
  function confirmPin() {
    if (!d?.pin) { setIssue('Tap the map to place your shop first.'); return; }
    const pin = d.pin;
    if (checked) { move(editing ? 'review' : 'details'); setEditing(false); return; }
    void run(async () => {
      const [published, pending] = await Promise.all([nearbyPlaces(pin).catch(() => null), openShops().catch(() => null)]);
      if (!live.current) return;
      const places = (published ?? []).map(p => ({
        name: p.name || 'Mapped place', url: 'https://btcmap.org/merchant/' + encodeURIComponent(p.id),
      }));
      const submissions = (pending ?? []).filter(p => nearby(pin, p.lat, p.lon)).map(p => ({ name: p.name + ' · submitted', url: reviewTicket(p) }));
      setChecked(true); setMatches([...places, ...submissions]);
      if (!pending || !published) setIssue('Some nearby listings could not be checked. Confirm the pin to continue.');
      else if (!places.length && !submissions.length) { move(editing ? 'review' : 'details'); setEditing(false); }
    }, 'Couldn’t check nearby shops. Try again.');
  }
  async function submit() {
    if (!record || !username.trim() || !password) { setIssue('Enter your BTC Map username and password.'); return; }
    const epoch = generation.current;
    const allowed = () => live.current && active.current && epoch === generation.current;
    let token: string;
    try { token = await signIn(username, password); }
    catch (error) { if (live.current) setIssue(error instanceof Error && error.message.startsWith('Check your') ? error.message : 'Couldn’t sign in to BTC Map. Try again.'); return; }
    finally { if (live.current) setPassword(''); }
    try {
      if (!allowed()) return;
      const pending: ShopRecord = { ...record, outcome: 'uncertain' };
      // Persist before sending. A killed app must never replay a possibly accepted POST.
      await saveShop(walletId, pending);
      if (!allowed()) { await update(record); return; }
      let result;
      try { result = await sendShop(token, record.draft); }
      catch { await update(pending); return; }
      if ('rejected' in result) { await update(record); if (live.current) setIssue('BTC Map declined the submission. Review your details and sign in again.'); return; }
      await update({ ...record, outcome: 'received', id: result.id });
    } finally { void signOut(token); if (live.current) setUsername(''); }
  }
  function checkStatus() {
    if (!record || !d?.pin) return;
    const pin = d.pin;
    void run(async () => {
      const [rows, places] = await Promise.all([openShops(), nearbyPlaces(pin)]);
      const published = places.find(place => place.name.trim().toLowerCase() === d.name.trim().toLowerCase());
      if (live.current && published) setListed({ name: published.name, url: 'https://btcmap.org/merchant/' + published.id });
      if (!live.current) return;
      const row = record.id ? rows.find(r => r.id === record.id) : rows.find(r => r.name === d.name.trim() && nearby(pin, r.lat, r.lon));
      setTicket(row ? reviewTicket(row) ?? '' : '');
      setStatus(published ? 'A shop with this name is on the map near your pin. Open it to verify the listing.' : row ? (record.id ? 'Your submission is open for review.' : 'A similar submission is open. Check it before submitting again.') : 'No matching open submission found. Check the map before submitting again.');
      setRetryConfirmed(!published && !row && !record.id);
    }, 'Couldn’t check BTC Map. Try again later.');
  }
  const title = hub ? 'Your shops' : record?.outcome ? 'Submission' : auth ? 'BTC Map sign-in' : record?.step === 'details' ? 'Shop details' : record?.step === 'review' ? 'Review your shop' : 'Place your shop';
  const transition = useRef(new Animated.Value(1)).current;
  const [motion, setMotion] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced => { if (mounted) setMotion(!reduced); }).catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', reduced => setMotion(!reduced));
    return () => { mounted = false; listener.remove(); };
  }, []);
  useEffect(() => {
    if (!motion) { transition.setValue(1); return; }
    transition.setValue(0);
    const animation = Animated.timing(transition, { toValue: 1, duration: 180, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [title, transition, motion]);
  const back = selectedReceipt || receipts.length > 0 || currentRecord?.outcome || auth || (record && !record.outcome && record.step !== 'location') || editing;
  function previous() {
    if (selectedReceipt || record?.outcome || (!auth && record?.step === 'location')) {
      setSelectedReceipt(undefined); setHub(true); setStatus(''); setTicket(''); setListed(undefined); return;
    }
    if (auth) { setAuth(false); setPassword(''); setUsername(''); setIssue(''); }
    else if (editing) { setEditing(false); move('review'); }
    else move(record?.step === 'review' ? 'details' : 'location');
  }
  const copy = (s: string) => <Text style={{ color: colors.muted, lineHeight: 22 }}>{s}</Text>;
  return <KeyboardAvoidingView behavior={Platform.OS === 'android' ? 'height' : undefined} style={{ flex: 1, backgroundColor: colors.background }}>
    <TerminalSheetHeader title={title} onClose={close} disabled={busy} closeLabel="Close shop submission" leading={back && !hub ?
      <GlassIconButton accessibilityLabel="Back" onPress={previous} disabled={busy}><Feather name="chevron-left" size={20} color={colors.primary} /></GlassIconButton> : undefined} />
    <Animated.ScrollView style={{ opacity: transition, transform: [{ translateY: transition.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }] }} key={hub ? 'hub' : record?.outcome ?? (auth ? 'auth' : record?.step)} automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
      {!record || !d ? loadError ? button('Retry loading draft', () => setReload(x => x + 1)) : <ActivityIndicator /> :
      hub ? <>
        <Text style={[styles.title, { color: colors.primary }]}>Your BTC Map submissions</Text>
        {copy('Continue your draft or open a submitted shop to check its review status.')}
        {!currentRecord?.outcome && button('Continue draft', () => { setSelectedReceipt(undefined); setHub(false); }, true)}
        {[...(currentRecord?.outcome ? [currentRecord] : []), ...receipts].map((receipt, index) =>
          <TouchableOpacity key={index} accessibilityRole="button" onPress={() => { setSelectedReceipt(receipt); setHub(false); setStatus(''); setTicket(''); setListed(undefined); }}
            style={{ paddingVertical: 18, borderBottomWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1, gap: 6 }}><Text style={{ fontFamily: 'SpaceMono-Bold', color: colors.primary }}>{receipt.draft.name}</Text>
            {copy(receipt.id ? 'Submission #' + receipt.id : 'Delivery unconfirmed')}</View><Feather name="chevron-right" size={20} color={colors.primary} />
          </TouchableOpacity>)}
      </> : record.outcome ? <>
        {record.outcome === 'received' ? <View style={{ paddingVertical: 32 }}><AnimatedSuccess title="Submitted for review" /></View> : <View style={{ alignItems: 'center', paddingVertical: 32, gap: 16 }}><Feather name="help-circle" size={48} color={colors.muted} /><Text style={styles.title}>Delivery unconfirmed</Text></View>}
        {copy(record.outcome === 'received' ? `BTC Map received ${d.name}. Submission #${record.id}.` : 'The connection ended before confirmation. Your shop may already be in the review queue.')}
        {record.outcome === 'received' && currentRecord?.outcome && button('Start another submission', () => { void run(async () => { await archiveShop(walletId, currentRecord!); setReceipts(previous => [...previous, currentRecord!]); setSelectedReceipt(undefined); setAuth(false); setStatus(''); setTicket(''); setListed(undefined); setChecked(false); setMatches([]); await update({ draft: { ...emptyDraft }, step: 'location' }); }, 'Couldn’t save your previous submission.'); })}
        {button('Check submission', checkStatus, true)}{status ? copy(status) : null}
        {ticket ? button('View review ticket', () => open(ticket)) : null}
        {listed?.url ? button('View matching shop on map', () => open(listed.url!)) : button('View BTC Map', () => open('https://btcmap.org/map'))}
        {retryConfirmed ? button('Return to review for another attempt', () => { setRetryConfirmed(false); setStatus(''); setAuth(false); change({ draft: d, step: 'review' }); }) : null}
      </> : auth ? <>
        <Text style={[styles.title, { color: colors.primary }]}>Submit with your BTC Map account</Text>
        {copy('BTC Map requires sign-in to link this submission to your account.')}
        <View style={{ padding: 16, backgroundColor: colors.surface, borderRadius: 12, gap: 8 }}><Text style={{ color: colors.primary, fontFamily: 'SpaceMono-Bold' }}>Your sign-in stays private</Text>{copy('Credentials go directly to BTC Map. Trustless does not save your password or sign-in token.')}</View>
        {field('BTC Map username', username, setUsername)}{field('BTC Map password', password, setPassword, true)}
        {button('Sign in and submit', () => void run(submit, 'Couldn’t save submission progress on this device.'), true)}
        {button('Create a BTC Map account', () => open('https://btcmap.org/signup'))}
      </> : record.step === 'location' ? <>

        {copy('Tap the map at your entrance. Confirm the pin to check BTC Map for nearby shops.')}
        <View style={{ marginHorizontal: -24 }}><TerminalSearchInput label="Search street and city" value={query} onChangeText={setQuery} onSubmit={() => locate(true)} /></View>
        <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => locate(false)} style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, marginTop: -14 }}>
          <Feather name="navigation" size={16} color={colors.primary} /><Text style={{ color: colors.primary, fontSize: 13 }}>Use my location</Text>
        </TouchableOpacity>
        <MapView ref={map} style={[styles.map, { borderWidth: 1, borderColor: colors.primary }]} initialRegion={d.pin ? focusRegion(d.pin) : { latitude: 20, longitude: 0, latitudeDelta: 110, longitudeDelta: 110 }}
          onPress={e => { if (!locked.current) setPin(e.nativeEvent.coordinate); }}>{d.pin && <Marker key={d.pin.latitude + ',' + d.pin.longitude} coordinate={d.pin} />}</MapView>
        {d.pin && copy(`${d.pin.latitude.toFixed(5)}, ${d.pin.longitude.toFixed(5)}`)}
        {matches.length > 0 && copy('Already here? Check these nearby places.')}
        {matches.map((m,i) => <View key={i}>{m.url ? button(m.name, () => open(m.url!)) : copy(m.name)}</View>)}
        {button(matches.length ? 'This is a different shop' : 'Confirm location', confirmPin, true)}
      </> : record.step === 'details' ? <>
        {field('Public shop name', d.name, name => edit({ name }))}
        {copy('Business category')}<View style={styles.wrap}>{categories.map(c => button(label(c), () => { setCustom(false); edit({ category: c }); }, false, d.category === c))}
          {button('Other', () => { setCustom(true); edit({ category: '' }); }, false, custom || (!!d.category && !categories.includes(d.category)))}</View>
        {(custom || (!!d.category && !categories.includes(d.category))) && field('Business category', d.category, category => edit({ category }))}
        {copy('Payments accepted')}<View style={styles.wrap}>{button('Lightning', () => edit({ lightning: !d.lightning }), false, d.lightning)}{button('NFC', () => edit({ nfc: !d.nfc }), false, !!d.nfc)}{button('On-chain', () => edit({ onchain: !d.onchain }), false, d.onchain)}</View>
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: extras }} onPress={() => setExtras(!extras)} style={{ borderTopWidth: 1, borderColor: colors.border, paddingVertical: 20, flexDirection: 'row', justifyContent: 'space-between' }}><View><Text style={{ fontFamily: 'SpaceMono-Bold' }}>More shop details</Text>{copy('Address, website and opening hours')}</View><Feather name={extras ? 'chevron-up' : 'chevron-down'} size={20} color={colors.primary} /></TouchableOpacity>
        {extras && <>{field('Street address (optional)', d.address, address => edit({ address }))}
        {field('Website (optional)', d.website, website => edit({ website }))}
        {field('Opening hours (optional)', d.hours, hours => edit({ hours }))}</>}
        {button('Review shop', () => { if (!d.name.trim() || !d.category.trim() || !(d.lightning || d.onchain || d.nfc)) { setIssue('Add a name, category and at least one payment method.'); return; } setEditing(false); move('review'); }, true)}
      </> : <>
        {copy('These details will be shared publicly with BTC Map for review.')}
        {d.pin && <MapView style={[styles.preview, { borderWidth: 1, borderColor: colors.primary }]} initialRegion={focusRegion(d.pin)} scrollEnabled={false} zoomEnabled={false}><Marker coordinate={d.pin} /></MapView>}
        {button('Edit location', () => { setEditing(true); move('location'); })}
        <Text style={[styles.title, { color: colors.primary }]}>{d.name}</Text>
        <View style={{ borderTopWidth: 1, borderColor: colors.border }}>
          {[['Category', label(d.category)], ['Payment methods', [d.lightning && 'Lightning', d.onchain && 'On-chain', d.nfc && 'NFC'].filter(Boolean).join(' · ')], ['Address', d.address], ['Website', d.website], ['Opening hours', d.hours]].filter(([, value]) => value).map(([name, value]) =>
            <View key={name} style={{ paddingVertical: 14, gap: 6, borderBottomWidth: 1, borderColor: colors.border }}>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{name}</Text><Text selectable style={{ color: colors.primary, fontSize: 16 }}>{value}</Text>
            </View>)}
        </View>
        {button('Edit details', () => { setEditing(true); move('details'); })}
        {button('Continue to BTC Map sign-in', () => { setIssue(''); setAuth(true); }, true)}
      </>}


    </Animated.ScrollView>{notice.pill}
  </KeyboardAvoidingView>;
}
const styles = StyleSheet.create({
  content: { padding: 24, gap: 14 }, field: { gap: 6 }, wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 46, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderRadius: 8 },
  title: { fontSize: 22, fontFamily: 'SpaceMono-Bold' }, map: { height: 245, borderRadius: 0 }, preview: { height: 150, borderRadius: 0 },
});
