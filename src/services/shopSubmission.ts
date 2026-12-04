import AsyncStorage from '@react-native-async-storage/async-storage';

const api = 'https://api.btcmap.org/v4';
export type Pin = { latitude: number; longitude: number };
export type ShopDraft = {
  pin: Pin | null; name: string; category: string; address: string; website: string;
  hours: string; nfc?: boolean; lightning: boolean; onchain: boolean;
};
export type ShopRecord = { draft: ShopDraft; step: 'location' | 'details' | 'review'; outcome?: 'uncertain' | 'received'; id?: number };
export const emptyDraft: ShopDraft = { pin: null, name: '', category: '', address: '', website: '', hours: '', lightning: false, onchain: false };

export function payload(d: ShopDraft) {
  if (!d.pin || !Number.isFinite(d.pin.latitude) || Math.abs(d.pin.latitude) > 90 ||
    !Number.isFinite(d.pin.longitude) || Math.abs(d.pin.longitude) > 180 ||
    !d.name.trim() || !d.category.trim() || !(d.lightning || d.onchain || d.nfc)) throw new Error('Review your shop details.');
  return { lat: d.pin.latitude, lon: d.pin.longitude, name: d.name.trim(), category: d.category.trim(),
    extra_fields: Object.fromEntries(Object.entries({
      address: d.address.trim(), website: d.website.trim(), opening_hours: d.hours.trim(),
      payment_methods: [d.onchain && 'onchain', d.lightning && 'lightning', d.nfc && 'nfc'].filter(Boolean).join(','),
    }).filter(([, value]) => value)) };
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
  if (!parsed?.draft || !['location', 'details', 'review'].includes(parsed.step)) throw new Error('Unreadable shop draft.');
  return parsed;
}

async function request(path: string, options?: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(api + path, { ...options, credentials: 'omit', signal: controller.signal });
    return { status: response.status, ok: response.ok, body: await response.json().catch(() => null) };
  } finally { clearTimeout(timer); }
}
export async function signIn(username: string, password: string) {
  const res = await request('/users/' + encodeURIComponent(username.trim()) + '/tokens', {
    method: 'POST', headers: { Authorization: 'Bearer ' + password, 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: 'Trustless merchant submission' }),
  });
  if (res.status === 401 || res.status === 404) throw new Error('Check your BTC Map username and password.');
  if (!res.ok || typeof res.body?.token !== 'string' || !res.body.token) throw new Error('BTC Map sign-in is unavailable. Try again.');
  return res.body.token as string;
}
export function signOut(token: string) {
  return request('/auth/signout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(() => {});
}
export async function sendShop(token: string, draft: ShopDraft): Promise<{ id: number } | { rejected: true }> {
  const res = await request('/place-submissions', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(payload(draft)) });
  if ([400, 401, 403, 422, 429].includes(res.status)) return { rejected: true };
  if (!res.ok || res.body?.origin !== 'user' || !Number.isSafeInteger(res.body.id) || res.body.id <= 0) throw new Error('Delivery unknown.');
  return { id: res.body.id };
}
export type OpenShop = { id: number; lat: number; lon: number; name: string; ticket_url?: string };
async function searchShops(path: string): Promise<OpenShop[]> {
  const res = await request(path);
  if (!res.ok || !Array.isArray(res.body)) throw new Error('Review status unavailable.');
  return res.body.filter(row => Number.isSafeInteger(row?.id) && typeof row.name === 'string' &&
    Number.isFinite(row.lat) && Number.isFinite(row.lon));
}
export function openShops() { return searchShops('/place-submissions?source=user'); }
export function nearbyPlaces(pin: Pin) {
  return searchShops(`/places/search/?lat=${pin.latitude}&lon=${pin.longitude}&radius_km=0.08`);
}
export function reviewTicket(row: OpenShop) {
  return row.ticket_url && /^https:\/\/gitea\.btcmap\.org\/teambtcmap\/btcmap-data\/issues\/\d+$/.test(row.ticket_url) ? row.ticket_url : undefined;
}
export function nearby(pin: Pin, lat: number, lon: number) {
  const north = (lat - pin.latitude) * 111320;
  const east = (((lon - pin.longitude + 540) % 360) - 180) * 111320 * Math.cos(pin.latitude * Math.PI / 180);
  return Math.hypot(north, east) <= 80;
}

export function archiveShop(walletId: string, record: ShopRecord) {
  const write = writes.then(async () => {
    const archiveKey = key(walletId) + ':receipts';
    const receipts = JSON.parse(await AsyncStorage.getItem(archiveKey) || '[]') as ShopRecord[];
    await AsyncStorage.setItem(archiveKey, JSON.stringify([...receipts, record]));
  });
  writes = write.catch(() => {});
  return write;
}

export async function readShopReceipts(walletId: string): Promise<ShopRecord[]> {
  await writes;
  return JSON.parse(await AsyncStorage.getItem(key(walletId) + ':receipts') || '[]');
}
