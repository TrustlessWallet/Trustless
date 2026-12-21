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

// Keep the editable draft multiline. Only the API needs semicolon-separated rules.
function submittedHours(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/;$/, ''))
    .filter(Boolean)
    .join('; ');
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
        opening_hours: submittedHours(d.hours),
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

async function request(path: string, options?: RequestInit, base = api, timeout = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(base + path, { ...options, credentials: 'omit', signal: controller.signal });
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
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: 'Trustless merchant submission', password }),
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
export type OpenShop = { id: number; lat: number; lon: number; name: string; ticket_url?: string; localized_name?: Record<string, string> };
async function searchShops(path: string): Promise<{ rows: OpenShop[]; complete: boolean }> {
  const res = await request(path);
  if (!res.ok || !Array.isArray(res.body)) throw new Error('Review status unavailable.');
  const rows = res.body.filter(
    (row) =>
      Number.isSafeInteger(row?.id) && row.id > 0 &&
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
  return typeof row.ticket_url === 'string' && /^https:\/\/gitea\.btcmap\.org\/teambtcmap\/btcmap-data\/issues\/\d+$/.test(row.ticket_url)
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

// The v4 queue only contains open submissions. BTC Map's public review
// tracker also contains imports and verifications with overlapping IDs.
const issues = 'https://gitea.btcmap.org/api/v1/repos/teambtcmap/btcmap-data/issues';
type Review = { url: string; state: 'open' | 'added' | 'rejected' | 'closed'; place?: OpenShop };

export async function lookupReview(id: number, candidates: OpenShop[]): Promise<Review | undefined> {
  if (!Number.isSafeInteger(id) || id <= 0) return;
  const result = await request('?state=all&q=Id%3A%20' + id + '&type=issues', undefined, issues, 8000);
  if (!result.ok || !Array.isArray(result.body)) return;
  const matches = result.body.filter((issue) => {
    const labels = Array.isArray(issue?.labels) ? issue.labels.map((label: {name?: string}) => label?.name) : [];
    const lines = typeof issue?.body === 'string' ? issue.body.trim().split(/\r?\n/, 2) : [];
    return issue?.user?.login === 'btcmap-bot' && labels.includes('type/location-submission') &&
      labels.includes('import/user') && lines[0] === 'Id: ' + id && lines[1] === 'Origin: user' &&
      Number.isSafeInteger(issue.number) && issue.number > 0 && ['open', 'closed'].includes(issue.state);
  });
  if (matches.length !== 1) return;
  const issue = matches[0];
  const url = 'https://gitea.btcmap.org/teambtcmap/btcmap-data/issues/' + issue.number;
  if (issue.state === 'open') return { url, state: 'open' };
  const labels = new Set(issue.labels.map((label: { name?: string }) => label?.name));
  const added = labels.has('status/added');
  const rejected = labels.has('status/rejected');
  if (added === rejected) return { url, state: 'closed' };
  if (rejected) return { url, state: 'rejected' };

  // Reviewers sometimes correct the shop name. Only use a merchant ID
  // from the conversation when it also occurs in the local place search.
  const review: Review = { url, state: 'added' };
  if (!candidates.length) return review;
  const comments = await request('/' + issue.number + '/comments', undefined, issues, 6000).catch(() => null);
  if (!comments?.ok || !Array.isArray(comments.body)) return review;
  const ids = new Set<number>();
  for (const comment of comments.body) {
    if (typeof comment?.body !== 'string') continue;
    const links = /https:\/\/btcmap\.org\/merchant\/(\d+)\b/g;
    let match;
    while ((match = links.exec(comment.body))) ids.add(Number(match[1]));
  }
  const places = candidates.filter(place => ids.has(place.id));
  if (places.length === 1) review.place = places[0];
  return review;
}

export function matchingShops(pin: Pin, name: string, rows: OpenShop[]) {
  const normalize = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  const target = normalize(name);
  return rows.filter(row => nearby(pin, row.lat, row.lon) &&
    [row.name, ...Object.values(row.localized_name ?? {})].some(value =>
      typeof value === 'string' && normalize(value) === target));
}
