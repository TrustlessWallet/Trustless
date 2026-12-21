import { ActionButton } from '../components/ActionButton';
import AnimatedSuccess from '../components/AnimatedSuccess';
import { TerminalSearchInput } from '../components/TerminalSearchInput';
import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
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
import {
  archiveShop,
  validPin,
  reviewDraft,
  sameReceipt,
  emptyDraft,
  nearby,
  nearbyPlaces,
  lookupReview,
  matchingShops,
  openShops,
  Pin,
  readShopReceipts,
  readShop,
  reviewTicket,
  saveShop,
  sendShop,
  ShopDraft,
  ShopRecord,
  signIn,
  signOut,
} from '../services/shopSubmission';
import TerminalSheetHeader from './TerminalSheetHeader';

type Props = { walletId: string; initialPin?: Pin; onClose: () => void };
type Match = { name: string; url?: string };
const focusRegion = (pin: Pin) => ({ ...pin, latitudeDelta: 0.006, longitudeDelta: 0.006 });
const categories = ['cafe', 'restaurant', 'bakery', 'hotel', 'supermarket'];
const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

// A sheet can be remounted while an earlier POST is settling (e.g. app lock).
// Wait for its durable outcome before opening or editing the same wallet again.
const deliveries = new Map<string, Promise<void>>();

async function withLocationTimeout<T>(lookup: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      lookup,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Location timed out')), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export default function ShopSubmissionScreen({ walletId, initialPin, onClose }: Props) {
  const {
    theme: { colors },
  } = useTheme();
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
  const [action, setAction] = useState('');
  const busy = !!action;
  const [partial, setPartial] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const setIssue = (message: string) => (message ? notice.show(message) : notice.dismiss());
  const [matches, setMatches] = useState<Match[]>([]);
  const [checked, setChecked] = useState(false);
  const [extras, setExtras] = useState(false);
  const [custom, setCustom] = useState(false);
  const [editing, setEditing] = useState<ShopDraft | null>(null);
  const [query, setQuery] = useState('');
  const [ticket, setTicket] = useState('');
  const [status, setStatus] = useState('');
  const [listed, setListed] = useState<{ name: string; url: string; pin: Pin }>();
  const [retryConfirmed, setRetryConfirmed] = useState(false);
  const map = useRef<MapView>(null);
  const latest = useRef<ShopRecord | undefined>(undefined);
  const live = useRef(false);
  const locked = useRef(false);
  const generation = useRef(0);
  const firstPin = useRef(validPin(initialPin ?? null) ? initialPin : undefined);
  const active = useRef(focused);
  active.current = focused;

  useEffect(() => {
    live.current = true;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        generation.current++;
        setPassword('');
      }
    });
    let cancelled = false;
    async function load() {
      try {
        await deliveries.get(walletId)?.catch(() => {});
        if (cancelled) return;
        const saved = await readShop(walletId);
        const history = await readShopReceipts(walletId);
        if (!cancelled) {
          setReceipts(history.filter((item) => !saved?.outcome || !sameReceipt(item, saved)));
          setExtras(!!(saved?.draft.address || saved?.draft.website || saved?.draft.hours));
          setCustom(!!saved?.draft.category && !categories.includes(saved.draft.category));
        }
        const branding = saved ? null : await loadTerminalReceiptBranding(walletId, 'mainnet').catch(() => null);
        const value: ShopRecord = saved ?? { step: 'location', draft: { ...emptyDraft, name: branding?.name ?? '' } };
        if (!cancelled) {
          latest.current = value;
          setRecord(value);
          setHub(history.length > 0 || !!value.outcome);
          setLoadError(false);
        }
      } catch {
        if (!cancelled) setLoadError(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
      live.current = false;
      generation.current++;
      sub.remove();
    };
  }, [walletId, reload]);

  function update(value: ShopRecord) {
    latest.current = value;
    if (live.current) setRecord(value);
    return saveShop(walletId, value)
      .then(() => {
        if (live.current && latest.current === value && saveFailed) setSaveFailed(false);
      })
      .catch((error) => {
        if (live.current && latest.current === value) setSaveFailed(true);
        throw error;
      });
  }
  function change(value: ShopRecord) {
    setIssue('');
    void update(value).catch(() => {
      if (live.current && latest.current === value)
        setIssue('Cannot save changes on this device. Check available storage.');
    });
  }
  function edit(fields: Partial<ShopDraft>) {
    if (!latest.current || locked.current) return;
    change({ ...latest.current, draft: { ...latest.current.draft, ...fields } });
  }
  function move(step: ShopRecord['step']) {
    if (!latest.current) return;
    Keyboard.dismiss();
    setAuth(false);
    setPassword('');
    setUsername('');
    setPartial(false);
    setChecked(false);
    setMatches([]);
    change({ ...latest.current, step });
  }
  async function run(task: () => Promise<void>, fallback: string, operation = 'primary') {
    if (locked.current) return;
    locked.current = true;
    setAction(operation);
    setIssue('');
    try {
      await task();
    } catch {
      if (live.current) setIssue(fallback);
    } finally {
      locked.current = false;
      if (live.current) setAction('');
    }
  }
  function close() {
    if (locked.current) return;
    generation.current++;
    if (saveFailed) {
      Alert.alert('Close without saving?', 'The latest changes could be lost.', [
        { text: 'Keep open', style: 'cancel' },
        { text: 'Close', onPress: onClose },
      ]);
    } else onClose();
  }
  function open(url: string) {
    Keyboard.dismiss();
    void Linking.openURL(url).catch(() => notice.show('Couldn’t open this link.'));
  }

  function button(title: string, press: () => void, primary = false, selected?: boolean) {
    const loading = (primary && action === 'primary') || title === action;
    if (selected === undefined) {
      return <ActionButton key={title} label={title} secondary={!primary} disabled={busy} busy={loading} onPress={press} />;
    }
    return (
      <TouchableOpacity key={title} accessibilityRole="button"
        accessibilityState={{ disabled: busy, selected }} disabled={busy}
        onPress={press} style={[styles.button, { borderColor: selected ? colors.bitcoin : colors.border }]}>
        <Text style={{ textAlign: 'center', color: colors.primary, fontSize: 14 }}>{title}</Text>
      </TouchableOpacity>
    );
  }
  function field(title: string, value: string, onChangeText: (s: string) => void, secure = false) {
    return (
      <View style={styles.field}>
        <Text style={{ color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 14 }}>{title}</Text>
        <StyledInput
          accessibilityLabel={title}
          value={value}
          editable={!busy}
          maxLength={secure ? 256 : 240}
          onChangeText={onChangeText}
          autoFocus={title === 'Business category'}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          importantForAutofill="no"
          secureTextEntry={secure}
        />
      </View>
    );
  }
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !busy && !saveFailed });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [busy, saveFailed, navigation]);
  const d = record?.draft;
  function setPin(pin: Pin) {
    if (!latest.current || !validPin(pin)) {
      setIssue('Choose a valid point on the map.');
      return;
    }
    Keyboard.dismiss();
    change({ ...latest.current, draft: { ...latest.current.draft, pin } });
    setMatches([]);
    setPartial(false);
    setChecked(false);
  }
  function locate(byAddress: boolean) {
    if (locked.current) return;
    if (byAddress && !query.trim()) {
      setIssue('Enter a street and city to search.');
      return;
    }
    Keyboard.dismiss();
    void run(
      async () => {
        let pin: Pin;
        if (byAddress) {
          if (Platform.OS === 'android' && !(await Location.requestForegroundPermissionsAsync()).granted) {
            setIssue(
              'Android requires location access for address search. You can still tap the map to place your shop.'
            );
            return;
          }
          const [result] = await withLocationTimeout(Location.geocodeAsync(query.trim()));
          if (!result) {
            setIssue('Address not found. Try a street and city, or tap the map.');
            return;
          }
          pin = result;
        } else {
          const permission = await Location.requestForegroundPermissionsAsync();
          if (!permission.granted) {
            setIssue('Location access is off. Tap the map to place your shop.');
            return;
          }
          pin = (await withLocationTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })))
            .coords;
        }
        if (!live.current || !active.current) return;
        if (!validPin(pin)) {
          setIssue('Invalid location. Tap the map to place your shop.');
          return;
        }
        const coords = { latitude: pin.latitude, longitude: pin.longitude };
        setPin(coords);
        if (!byAddress) setQuery('');
        map.current?.animateToRegion?.(focusRegion(coords));
      },
      'Couldn’t find this location. You can tap the map to place your shop.',
      byAddress ? 'search' : 'gps'
    );
  }
  function confirmPin(recheck = false) {
    if (!d?.pin) {
      setIssue('Tap the map to place your shop first.');
      return;
    }
    Keyboard.dismiss();
    const pin = d.pin;
    if (checked && !recheck) {
      move(editing ? 'review' : 'details');
      setEditing(null);
      return;
    }
    void run(
      async () => {
        const [published, pending] = await Promise.all([
          nearbyPlaces(pin).catch(() => null),
          openShops().catch(() => null),
        ]);
        if (!live.current) return;
        const places = (published?.rows ?? []).map((p) => ({
          name: p.name || 'Mapped place',
          url: 'https://btcmap.org/merchant/' + encodeURIComponent(p.id),
        }));
        const submissions = (pending?.rows ?? [])
          .filter((p) => nearby(pin, p.lat, p.lon))
          .map((p) => ({ name: p.name + ' · submitted', url: reviewTicket(p) }));
        const incomplete = !pending?.complete || !published?.complete;
        setPartial(incomplete);
        setChecked(true);
        setMatches([...places, ...submissions]);
        if (incomplete) setIssue('Couldn’t check all nearby listings.');
        else if (!places.length && !submissions.length) {
          move(editing ? 'review' : 'details');
          setEditing(null);
        }
      },
      'Couldn’t check nearby shops. Try again.',
      recheck ? 'Check nearby again' : 'primary'
    );
  }
  async function submit() {
    if (deliveries.has(walletId)) {
      setIssue('A submission is already in progress. Reopen your shops to see the result.');
      return;
    }
    const delivery = deliver();
    deliveries.set(walletId, delivery);
    try {
      await delivery;
    } finally {
      deliveries.delete(walletId);
    }
  }
  async function deliver() {
    if (!record || !username.trim() || !password) {
      setIssue('Enter your BTC Map username and password.');
      return;
    }
    Keyboard.dismiss();
    const epoch = generation.current;
    const allowed = () => live.current && active.current && epoch === generation.current;
    let token: string;
    try {
      token = await signIn(username, password);
    } catch (error) {
      if (live.current)
        setIssue(
          error instanceof Error && error.message.startsWith('Check your')
            ? error.message
            : 'Couldn’t sign in to BTC Map. Try again.'
        );
      return;
    } finally {
      if (live.current) setPassword('');
    }
    try {
      if (!allowed()) {
        if (live.current) setIssue('Sign-in was interrupted. Sign in again to submit.');
        return;
      }
      const pending: ShopRecord = { ...record, outcome: 'uncertain' };
      // Persist before sending. A killed app must never replay a possibly accepted POST.
      await saveShop(walletId, pending);
      if (!allowed()) {
        await update(record);
        if (live.current) setIssue('Submission interrupted. Sign in again to continue.');
        return;
      }
      let result;
      try {
        result = await sendShop(token, record.draft);
      } catch {
        await update(pending);
        return;
      }
      if ('rejected' in result) {
        await update(record);
        if (!live.current) return;
        if (result.reason === 'limit') setIssue('Too many requests. Wait before signing in again.');
        else if (result.reason === 'session') setIssue('Your BTC Map session ended. Sign in again.');
        else {
          setAuth(false);
          setIssue('BTC Map declined the submission. Check the shop details before trying again.');
        }
        return;
      }
      await update({ ...record, outcome: 'received', id: result.id });
    } finally {
      void signOut(token);
      if (live.current) setUsername('');
    }
  }
  function resetStatus() {
    setStatus('');
    setTicket('');
    setListed(undefined);
    setRetryConfirmed(false);
  }
  function startAnother(operation = 'primary') {
    if (!currentRecord?.outcome) return;
    void run(
      async () => {
        const fresh: ShopRecord = { draft: { ...emptyDraft }, step: 'location' };
        await archiveShop(walletId, currentRecord);
        await saveShop(walletId, fresh);
        if (!live.current) return;
        setReceipts((previous) => [...previous, currentRecord]);
        latest.current = fresh;
        setRecord(fresh);
        setSaveFailed(false);
        setSelectedReceipt(undefined);
        setHub(false);
        setAuth(false);
        setUsername('');
        setPassword('');
        resetStatus();
        setPartial(false);
        setChecked(false);
        setMatches([]);
        setQuery('');
        setExtras(false);
        setCustom(false);
        setEditing(null);
      },
      'Couldn’t start a new draft. Your submission is still available.',
      operation
    );
  }
  function review(authenticate = false) {
    if (!d) return;
    try {
      const draft = reviewDraft(d);
      Keyboard.dismiss();
      change({ draft, step: 'review' });
      setEditing(null);
      setAuth(authenticate);
    } catch (error) {
      const target = d.pin ? 'details' : 'location';
      if (record?.step !== target || auth) move(target);
      if (error instanceof Error && error.message.includes('website')) setExtras(true);
      setIssue(error instanceof Error ? error.message : 'Review your shop details.');
    }
  }
  function checkStatus() {
    if (!record || !d?.pin) return;
    const pin = d.pin;
    void run(async () => {
      resetStatus();
      const [queue, places] = await Promise.all([openShops().catch(() => null), nearbyPlaces(pin).catch(() => null)]);
      if (!live.current) return;
      const row = record.id
        ? queue?.rows.find((r) => r.id === record.id)
        : matchingShops(pin, d.name, queue?.rows ?? [])[0];
      const candidates = (places?.rows ?? []).filter(r => nearby(pin, r.lat, r.lon));
      const review = record.id && !row ? await lookupReview(record.id, candidates).catch(() => undefined) : undefined;
      if (!live.current) return;
      const matches = matchingShops(pin, d.name, candidates);
      const published = review?.place ?? (matches.length === 1 ? matches[0] : undefined);
      if (published && review?.state !== 'rejected') {
        setListed({
          name: published.name,
          url: 'https://btcmap.org/merchant/' + published.id,
          pin: { latitude: published.lat, longitude: published.lon },
        });
      }
      if (review) {
        setTicket(review.url);
        if (review.state === 'open') setStatus('Your submission is open for review.');
        if (review.state === 'rejected') setStatus('BTC Map declined this submission. Open the review ticket for details.');
        if (review.state === 'closed') setStatus('BTC Map closed the review without a confirmed decision. Check the ticket.');
        if (review.state === 'added') setStatus(review.place
          ? 'BTC Map added this shop. The pin shows its published location.'
          : published ? 'BTC Map marked this shop as added. Check the nearby match below.'
          : 'BTC Map marked this shop as added. Check the ticket for the listing or try again later.');
      } else if (row) {
        setTicket(reviewTicket(row) ?? '');
        setStatus(
          record.id
            ? 'Your submission is open for review.'
            : 'A similar submission is open. Check it before submitting again.'
        );
      } else if (matches.length > 1) {
        setStatus('Several nearby listings share this name. Check BTC Map before submitting again.');
      } else if (published) {
        setStatus('A nearby listing has the same name. Open it to verify the shop.');
      } else if (!queue?.complete || !places?.complete) {
        setStatus('Couldn’t check all BTC Map results. Try again later.');
      } else if (record.id) {
        setStatus('This submission is no longer in the open queue. BTC Map has not confirmed the outcome.');
      } else {
        setStatus(
          record === currentRecord
            ? 'No matching submission or listing found. A new attempt could create a duplicate.'
            : 'No match found. This earlier submission is saved separately from your current shop.'
        );
        setRetryConfirmed(record === currentRecord);
      }
    }, 'Couldn’t check BTC Map. Try again later.', 'Check submission');
  }
  const progress = !record || hub || record.outcome ? null
    : auth ? 4 : record.step === 'review' ? 3 : record.step === 'details' ? 2 : 1;
  const title = hub
    ? 'Your shops'
    : record?.outcome
    ? 'Submission'
    : auth
    ? 'BTC Map sign-in'
    : record?.step === 'details'
    ? 'Shop details'
    : record?.step === 'review'
    ? 'Review your shop'
    : 'Place your shop';
  const transition = useRef(new Animated.Value(1)).current;
  const [motion, setMotion] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (mounted) setMotion(!reduced);
      })
      .catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => setMotion(!reduced));
    return () => {
      mounted = false;
      listener.remove();
    };
  }, []);
  useEffect(() => {
    if (!motion) {
      transition.setValue(1);
      return;
    }
    transition.setValue(0);
    const animation = Animated.timing(transition, { toValue: 1, duration: 180, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [title, transition, motion]);
  const back =
    selectedReceipt ||
    receipts.length > 0 ||
    currentRecord?.outcome ||
    auth ||
    (record && !record.outcome && record.step !== 'location') ||
    editing;
  function previous() {
    if (selectedReceipt || record?.outcome || (!editing && !auth && record?.step === 'location')) {
      Keyboard.dismiss();
      setSelectedReceipt(undefined);
      setHub(true);
      resetStatus();
      setAuth(false);
      notice.dismiss();
      return;
    }
    if (auth) {
      Keyboard.dismiss();
      setAuth(false);
      setPassword('');
      setUsername('');
      setIssue('');
    } else if (editing) {
      Keyboard.dismiss();
      change({ draft: editing, step: 'review' });
      setCustom(!categories.includes(editing.category));
      setExtras(!!(editing.address || editing.website || editing.hours));
      setEditing(null);
      setPartial(false);
      setChecked(false);
      setMatches([]);
      setQuery('');
    } else move(record?.step === 'review' ? 'details' : 'location');
  }
  useEffect(() => {
    if (!focused || Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!locked.current) {
        if (back && !hub) previous();
        else close();
      }
      return true;
    });
    return () => subscription.remove();
  });
  const copy = (s: string) => <Text style={{ color: colors.muted, lineHeight: 22 }}>{s}</Text>;
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'android' ? 'height' : undefined}
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      <TerminalSheetHeader
        title={title}
        onClose={close}
        disabled={busy}
        closeLabel="Close shop submission"
        leading={
          back && !hub ? (
            <GlassIconButton accessibilityLabel="Back" onPress={previous} disabled={busy}>
              <Feather name="chevron-left" size={20} color={colors.primary} />
            </GlassIconButton>
          ) : undefined
        }
      />
      {progress !== null && (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Shop submission"
          accessibilityValue={{ min: 0, max: 4, now: progress, text: `Step ${progress} of 4` }}
          style={styles.progress}
        >
          {[1, 2, 3, 4].map(step => (
            <View key={step} style={[styles.segment, { backgroundColor: step <= progress ? colors.primary : colors.border }]} />
          ))}
        </View>
      )}
      <Animated.ScrollView
        style={{
          opacity: transition,
          transform: [{ translateY: transition.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
        }}
        key={hub ? 'hub' : record?.outcome ?? (auth ? 'auth' : record?.step)}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      >
        {saveFailed && (
          <View style={styles.field}>
            {copy('Changes aren’t saved on this device. Keep this screen open and retry.')}
            {button('Retry saving', () => {
              if (latest.current) change(latest.current);
            })}
          </View>
        )}
        {!record || !d ? (
          loadError ? (
            <>
              {copy('Couldn’t load your saved shops. Your data hasn’t been replaced.')}
              {button(
                'Retry loading draft',
                () => {
                  setLoadError(false);
                  setReload((x) => x + 1);
                },
                true
              )}
            </>
          ) : (
            <ActivityIndicator />
          )
        ) : hub ? (
          <>
            <Text style={[styles.title, { color: colors.primary }]}>Your BTC Map submissions</Text>
            {copy('Open a submission to check its review status.')}
            {currentRecord?.outcome && button('Add another shop', () => startAnother(), true)}
            {!currentRecord?.outcome && currentRecord?.draft.name ? copy('Draft · ' + currentRecord.draft.name) : null}
            {!currentRecord?.outcome &&
              button(
                'Continue draft',
                () => {
                  notice.dismiss();
                  setSelectedReceipt(undefined);
                  setHub(false);
                },
                true
              )}
            {[...(currentRecord?.outcome ? [currentRecord] : []), ...receipts.slice().reverse()].map(
              (receipt, index) => (
                <TouchableOpacity
                  key={index}
                  disabled={busy}
                  accessibilityRole="button"
                  onPress={() => {
                    notice.dismiss();
                    setSelectedReceipt(receipt);
                    setHub(false);
                    resetStatus();
                  }}
                  style={{
                    paddingVertical: 18,
                    borderBottomWidth: 1,
                    borderColor: colors.border,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <View style={{ flex: 1, gap: 6 }}>
                    <Text style={{ fontFamily: 'SpaceMono-Bold', color: colors.primary }}>{receipt.draft.name}</Text>
                    {copy(receipt.id ? 'Submission #' + receipt.id : 'Delivery unconfirmed')}
                  </View>
                  <Feather name="chevron-right" size={20} color={colors.primary} />
                </TouchableOpacity>
              )
            )}
          </>
        ) : record.outcome ? (
          <>
            {status || action === 'Check submission' ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.title, { color: colors.primary }]}>{d.name}</Text>
                {record.id ? copy('Submission #' + record.id) : copy('Delivery unconfirmed')}
                {status ? <Text accessibilityLiveRegion="polite" style={{ color: colors.primary, lineHeight: 22 }}>{status}</Text> : null}
              </View>
            ) : record.outcome === 'received' ? (
              <>
                <View style={{ paddingVertical: 32 }}>
                  <AnimatedSuccess title="Submitted for review" />
                </View>
                {copy(`BTC Map received ${d.name}. Submission #${record.id}.`)}
              </>
            ) : (
              <>
                <View style={{ alignItems: 'center', paddingVertical: 32, gap: 16 }}>
                  <Feather name="help-circle" size={48} color={colors.muted} />
                  <Text style={[styles.title, { color: colors.primary }]}>Delivery unconfirmed</Text>
                </View>
                <Text style={{ color: colors.primary, fontFamily: 'SpaceMono-Bold' }}>{d.name}</Text>
                {copy('We couldn’t confirm delivery. Check the queue before submitting again.')}
              </>
            )}
            {button('Check submission', checkStatus, true)}
            {ticket ? button('View review ticket', () => open(ticket)) : null}
            {listed && (
              <View style={{ gap: 8 }}>
                {listed.name !== d.name && copy(listed.name)}
                <MapView
                  style={[styles.preview, { borderWidth: 1, borderColor: colors.primary }]}
                  initialRegion={focusRegion(listed.pin)}
                  scrollEnabled={false}
                  zoomEnabled={false}
                >
                  <Marker coordinate={listed.pin} pinColor={colors.bitcoin} />
                </MapView>
              </View>
            )}
            {listed
              ? button('View matching shop on map', () => open(listed.url))
              : button('View BTC Map', () => open('https://btcmap.org/map'))}
            {record === currentRecord &&
              record.outcome === 'received' &&
              button('Start another submission', () => startAnother('Start another submission'))}
            {retryConfirmed &&
              record === currentRecord &&
              !record.id &&
              button('Review before retrying', () => {
                resetStatus();
                setSelectedReceipt(undefined);
                setAuth(false);
                setUsername('');
                setPassword('');
                change({ draft: d, step: 'review' });
              })}
          </>
        ) : auth ? (
          <>
            <Text style={[styles.title, { color: colors.primary }]}>Submit with your BTC Map account</Text>
            {copy('BTC Map requires sign-in to link this submission to your account.')}
            <View style={{ padding: 16, backgroundColor: colors.surface, borderRadius: 12, gap: 8 }}>
              <Text style={{ color: colors.primary, fontFamily: 'SpaceMono-Bold' }}>Your sign-in stays private</Text>
              {copy('Credentials go directly to BTC Map. Trustless does not save your password or sign-in token.')}
            </View>
            {field('BTC Map username', username, setUsername)}
            {field('BTC Map password', password, setPassword, true)}
            {button(
              'Sign in and submit',
              () => void run(submit, 'Couldn’t save submission progress on this device.'),
              true
            )}
            {button('Create a BTC Map account', () => open('https://btcmap.org/signup'))}
          </>
        ) : record.step === 'location' ? (
          <>
            {copy('Tap your entrance on the map. We’ll check for nearby listings before you continue.')}
            <View style={{ marginHorizontal: -24, marginTop: -8 }}>
              <TerminalSearchInput
                label="Search street and city"
                value={query}
                disabled={busy}
                searching={action === 'search'}
                onChangeText={setQuery}
                onSubmit={() => locate(true)}
              />
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              disabled={busy}
              onPress={() => locate(false)}
              style={{
                alignSelf: 'flex-start',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                minHeight: 44,
                marginTop: -20,
                marginBottom: -8,
              }}
            >
              {action === 'gps' ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Feather name="navigation" size={16} color={colors.primary} />
              )}
              <Text style={{ color: colors.primary, fontSize: 13 }}>Use my location</Text>
            </TouchableOpacity>
            <MapView
              ref={map}
              style={[styles.map, { borderWidth: 1, borderColor: colors.primary }]}
              initialRegion={
                d.pin
                  ? focusRegion(d.pin)
                  : firstPin.current
                  ? focusRegion(firstPin.current)
                  : { latitude: 20, longitude: 0, latitudeDelta: 110, longitudeDelta: 110 }
              }
              onPress={(e) => {
                if (!locked.current) {
                  setQuery('');
                  setPin(e.nativeEvent.coordinate);
                }
              }}
            >
              {d.pin && <Marker pinColor={colors.bitcoin} key={d.pin.latitude + ',' + d.pin.longitude} coordinate={d.pin} />}
            </MapView>
            {d.pin && copy(`${d.pin.latitude.toFixed(5)}, ${d.pin.longitude.toFixed(5)}`)}
            {partial && copy('Some listings are unavailable. Check BTC Map for your shop before continuing.')}
            {partial && button('Check nearby again', () => confirmPin(true))}
            {matches.length > 0 &&
              copy('Already listed or waiting for review? Open the match and close this sheet if it’s your shop.')}
            {matches.map((m, i) => (
              <View key={i}>{m.url ? button(m.name, () => open(m.url!)) : copy(m.name)}</View>
            ))}
            {copy('Drafts stay on this device. You’ll need a BTC Map account to submit.')}
            {button(
              matches.length ? 'This is a different shop' : partial ? 'Continue anyway' : 'Confirm location',
              () => confirmPin(),
              true
            )}
          </>
        ) : record.step === 'details' ? (
          <>
            {field('Public shop name', d.name, (name) => edit({ name }))}
            {copy('Business category')}
            <View style={styles.wrap}>
              {categories.map((c) =>
                button(
                  label(c),
                  () => {
                    setCustom(false);
                    edit({ category: c });
                  },
                  false,
                  !custom && d.category === c
                )
              )}
              {button(
                'Other',
                () => {
                  if (!custom) {
                    setCustom(true);
                    edit({ category: '' });
                  }
                },
                false,
                custom || (!!d.category && !categories.includes(d.category))
              )}
            </View>
            {(custom || (!!d.category && !categories.includes(d.category))) &&
              field('Business category', d.category, (category) => edit({ category }))}
            {copy('Payments accepted')}
            <View style={styles.wrap}>
              {button('Lightning', () => edit({ lightning: !d.lightning }), false, d.lightning)}
              {button('NFC', () => edit({ nfc: !d.nfc }), false, !!d.nfc)}
              {button('On-chain', () => edit({ onchain: !d.onchain }), false, d.onchain)}
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: extras }}
              onPress={() => {
                Keyboard.dismiss();
                setExtras(!extras);
              }}
              style={{
                borderTopWidth: 1,
                borderColor: colors.border,
                paddingVertical: 20,
                flexDirection: 'row',
                justifyContent: 'space-between',
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.primary, fontFamily: 'SpaceMono-Bold' }}>More shop details</Text>
                {copy('Address, website and opening hours')}
              </View>
              <Feather name={extras ? 'chevron-up' : 'chevron-down'} size={20} color={colors.primary} />
            </TouchableOpacity>
            {extras && (
              <>
                {field('Street address (optional)', d.address, (address) => edit({ address }))}
                {field('Website (optional)', d.website, (website) => edit({ website }))}
                <View style={styles.field}>
                  <Text style={{ color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 14 }}>
                    Opening hours (optional)
                  </Text>
                  <StyledInput
                    accessibilityLabel="Opening hours (optional)"
                    multiline
                    submitBehavior="newline"
                    placeholder={'Mo-Fr 09:00-18:00\nSa 10:00-14:00'}
                    style={{ height: 'auto', minHeight: 90 }}
                    autoCorrect={false}
                    autoCapitalize="none"
                    editable={!busy}
                    maxLength={240}
                    value={d.hours}
                    onChangeText={hours => edit({ hours })}
                  />
                </View>
              </>
            )}
            {button('Review shop', () => review(), true)}
          </>
        ) : (
          <>
            {copy('Check the entrance and public details. BTC Map reviews submissions before listing a shop.')}
            {d.pin && (
              <MapView
                style={[styles.preview, { borderWidth: 1, borderColor: colors.primary }]}
                initialRegion={focusRegion(d.pin)}
                scrollEnabled={false}
                zoomEnabled={false}
              >
                <Marker pinColor={colors.bitcoin} coordinate={d.pin} />
              </MapView>
            )}
            {button('Edit location', () => {
              setEditing(d);
              move('location');
            })}
            <Text style={[styles.title, { color: colors.primary }]}>{d.name}</Text>
            <View style={{ borderTopWidth: 1, borderColor: colors.border }}>
              {[
                ['Coordinates', d.pin ? d.pin.latitude.toFixed(5) + ', ' + d.pin.longitude.toFixed(5) : ''],
                ['Category', label(d.category)],
                [
                  'Payment methods',
                  [d.lightning && 'Lightning', d.onchain && 'On-chain', d.nfc && 'NFC'].filter(Boolean).join(' · '),
                ],
                ['Address', d.address],
                ['Website', d.website],
                ['Opening hours', d.hours],
              ]
                .filter(([, value]) => value)
                .map(([name, value]) => (
                  <View
                    key={name}
                    style={{ paddingVertical: 14, gap: 6, borderBottomWidth: 1, borderColor: colors.border }}
                  >
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{name}</Text>
                    <Text selectable style={{ color: colors.primary, fontSize: 16 }}>
                      {value}
                    </Text>
                  </View>
                ))}
            </View>
            {button('Edit details', () => {
              setEditing(d);
              move('details');
            })}
            {button('Continue to BTC Map sign-in', () => review(true), true)}
          </>
        )}
      </Animated.ScrollView>
      {notice.pill}
    </KeyboardAvoidingView>
  );
}
const styles = StyleSheet.create({
  progress: { flexDirection: 'row', gap: 5, marginHorizontal: 24, marginTop: 14 },
  segment: { flex: 1, height: 3, borderRadius: 2 },
  content: { padding: 24, gap: 14 },
  field: { gap: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: {
    minHeight: 46,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: 8,
  },
  title: { fontSize: 22, fontFamily: 'SpaceMono-Bold' },
  map: { height: 245, borderRadius: 0 },
  preview: { height: 150, borderRadius: 0 },
});
