import AsyncStorage from '@react-native-async-storage/async-storage';

const api = 'https://api.btcmap.org/v4';
export type Pin = { latitude: number; longitude: number };
export type ShopDraft = {
  pin: Pin | null;
  name: string;
  category: string;
  address: string;
  website: string;
  hours: string;
  nfc?: boolean;
  lightning: boolean;
  onchain: boolean;
};
export type ShopRecord = {
  draft: ShopDraft;
  step: 'location' | 'details' | 'review';
  outcome?: 'uncertain' | 'received';
  id?: number;
};
export const emptyDraft: ShopDraft = {
  pin: null,
  name: '',
  category: '',
  address: '',
  website: '',
  hours: '',
  lightning: false,
  onchain: false,
};

export function validPin(pin: Pin | null): pin is Pin {
  return (
    !!pin &&
    Number.isFinite(pin.latitude) &&
    Math.abs(pin.latitude) <= 90 &&
    Number.isFinite(pin.longitude) &&
    Math.abs(pin.longitude) <= 180
  );
}

export function reviewDraft(d: ShopDraft): ShopDraft {
  if (!validPin(d.pin)) throw new Error('Choose a location on the map.');
  if (!d.name.trim()) throw new Error('Enter the public shop name.');
  if (!d.category.trim()) throw new Error('Choose a business category.');
  if (!(d.lightning || d.onchain || d.nfc)) throw new Error('Choose at least one payment method.');
  let website = d.website.trim();
  if (website) {
    if (!/^https?:\/\//i.test(website)) website = 'https://' + website;
    try {
      const parsed = new URL(website);
      if (!parsed.hostname.includes('.') || parsed.username || parsed.password || /\s/.test(website)) throw new Error();
    } catch {
      throw new Error('Enter a website like example.com or leave it blank.');
    }
  }
  return {
    ...d,
    name: d.name.trim(),
    category: d.category.trim(),
    address: d.address.trim(),
    hours: d.hours.trim(),
    website,
  };
}

export function payload(d: ShopDraft) {
  d = reviewDraft(d);
  if (!d.pin) throw new Error('Missing location.');
  return {
    lat: d.pin.latitude,
    lon: d.pin.longitude,
    name: d.name.trim(),
    category: d.category.trim(),
    extra_fields: Object.fromEntries(
      Object.entries({
        address: d.address.trim(),
        website: d.website.trim(),
        opening_hours: d.hours.trim(),
        payment_methods: [d.onchain && 'onchain', d.lightning && 'lightning', d.nfc && 'nfc'].filter(Boolean).join(','),
      }).filter(([, value]) => value)
    ),
  };
}

// Serialize edits and the delivery marker, including across sheet dismiss/reopen.
let writes: Promise<void> = Promise.resolve();
const key = (walletId: string) => '@btcMapShop:v1:' + walletId;
const removed = new Set<string>();
export function removeShop(walletId: string) {
  removed.add(walletId);
  const write = writes.then(() => AsyncStorage.multiRemove([key(walletId), key(walletId) + ':receipts']));
  writes = write.catch(() => {});
  return write;
}
export function saveShop(walletId: string, value: ShopRecord) {
  if (removed.has(walletId)) return Promise.reject(new Error('Wallet was removed.'));
  const serialized = JSON.stringify(value);
  const write = writes.then(() => AsyncStorage.setItem(key(walletId), serialized));
  writes = write.catch(() => {});
  return write;
}
export async function readShop(walletId: string): Promise<ShopRecord | null> {
  await writes;
  const raw = await AsyncStorage.getItem(key(walletId));
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  validateRecord(parsed);
  if (!parsed.outcome && !parsed.draft.pin) parsed.step = 'location';
  return parsed;
}

function validateRecord(value: ShopRecord) {
  const d = value?.draft;
  if (
    !d ||
    !['location', 'details', 'review'].includes(value.step) ||
    ![d.name, d.category, d.address, d.website, d.hours].every((field) => typeof field === 'string') ||
    typeof d.lightning !== 'boolean' ||
    typeof d.onchain !== 'boolean' ||
    (d.nfc !== undefined && typeof d.nfc !== 'boolean') ||
    (d.pin !== null && !validPin(d.pin)) ||
    (value.outcome !== undefined && (!validPin(d.pin) || !['received', 'uncertain'].includes(value.outcome))) ||
    (value.outcome === 'received' && (!Number.isSafeInteger(value.id) || Number(value.id) <= 0))
  ) {
    throw new Error('Unreadable shop record.');
  }
}

async function request(path: string, options?: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(api + path, { ...options, credentials: 'omit', signal: controller.signal });
    return { status: response.status, ok: response.ok, body: await response.json().catch(() => null) };
  } finally {
    clearTimeout(timer);
  }
}
export async function signIn(username: string, password: string) {
  if (['.', '..'].includes(username.trim()) || /[\r\n]/.test(password))
    throw new Error('Check your BTC Map username and password.');
  const res = await request('/users/' + encodeURIComponent(username.trim()) + '/tokens', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + password, 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: 'Trustless merchant submission' }),
  });
  if (res.status === 401 || res.status === 404) throw new Error('Check your BTC Map username and password.');
  if (!res.ok || typeof res.body?.token !== 'string' || !res.body.token)
    throw new Error('BTC Map sign-in is unavailable. Try again.');
  return res.body.token as string;
}
export function signOut(token: string) {
  return request('/auth/signout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(() => {});
}
export async function sendShop(
  token: string,
  draft: ShopDraft
): Promise<{ id: number } | { rejected: true; reason?: 'limit' | 'session' }> {
  const res = await request('/place-submissions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload(draft)),
  });
  if (res.status === 429) return { rejected: true, reason: 'limit' };
  if (res.status === 401) return { rejected: true, reason: 'session' };
  if ([400, 403, 422].includes(res.status)) return { rejected: true };
  if (!res.ok || res.body?.origin !== 'user' || !Number.isSafeInteger(res.body.id) || res.body.id <= 0)
    throw new Error('Delivery unknown.');
  return { id: res.body.id };
}
export type OpenShop = { id: number; lat: number; lon: number; name: string; ticket_url?: string };
async function searchShops(path: string): Promise<{ rows: OpenShop[]; complete: boolean }> {
  const res = await request(path);
  if (!res.ok || !Array.isArray(res.body)) throw new Error('Review status unavailable.');
  const rows = res.body.filter(
    (row) =>
      Number.isSafeInteger(row?.id) &&
      typeof row.name === 'string' &&
      validPin({ latitude: row.lat, longitude: row.lon })
  );
  // Keep valid matches visible, but never infer absence from a partial response.
  return { rows, complete: rows.length === res.body.length };
}
export function openShops() {
  return searchShops('/place-submissions?source=user');
}
export function nearbyPlaces(pin: Pin) {
  return searchShops(`/places/search/?lat=${pin.latitude}&lon=${pin.longitude}&radius_km=0.08`);
}
export function reviewTicket(row: OpenShop) {
  return row.ticket_url && /^https:\/\/gitea\.btcmap\.org\/teambtcmap\/btcmap-data\/issues\/\d+$/.test(row.ticket_url)
    ? row.ticket_url
    : undefined;
}
export function nearby(pin: Pin, lat: number, lon: number) {
  const north = (lat - pin.latitude) * 111320;
  const east = (((lon - pin.longitude + 540) % 360) - 180) * 111320 * Math.cos((pin.latitude * Math.PI) / 180);
  return Math.hypot(north, east) <= 80;
}

export function archiveShop(walletId: string, record: ShopRecord) {
  if (removed.has(walletId)) return Promise.reject(new Error('Wallet was removed.'));
  const write = writes.then(async () => {
    const archiveKey = key(walletId) + ':receipts';
    const receipts = JSON.parse((await AsyncStorage.getItem(archiveKey)) || '[]') as ShopRecord[];
    if (!receipts.some((item) => sameReceipt(item, record))) {
      await AsyncStorage.setItem(archiveKey, JSON.stringify([...receipts, record]));
    }
  });
  writes = write.catch(() => {});
  return write;
}

export async function readShopReceipts(walletId: string): Promise<ShopRecord[]> {
  await writes;
  const rows: ShopRecord[] = JSON.parse((await AsyncStorage.getItem(key(walletId) + ':receipts')) || '[]');
  rows.forEach(validateRecord);
  return rows.filter((row) => !!row.outcome);
}

export function sameReceipt(a: ShopRecord, b: ShopRecord) {
  return a.id !== undefined
    ? a.id === b.id
    : a.outcome === b.outcome && JSON.stringify(a.draft) === JSON.stringify(b.draft);
}
