import AsyncStorage from '@react-native-async-storage/async-storage';
import { emptyDraft, nearby, payload, readShop, removeShop, reviewTicket, saveShop, sendShop, signIn, signOut } from '../../services/shopSubmission';

const draft = { ...emptyDraft, pin: { latitude: 43.55, longitude: 10.31 }, name: 'Cafe', category: 'cafe', lightning: true };
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });
function response(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}
it('posts only reviewed shop fields under the merchant session and revokes that token', async () => {
  const mock = jest.fn().mockResolvedValueOnce(response(200, { token: 'session' }))
    .mockResolvedValueOnce(response(200, { id: 17, origin: 'user' })).mockResolvedValueOnce(response(200, {}));
  global.fetch = mock;
  const token = await signIn('a/b', 'password');
  await expect(sendShop(token, draft)).resolves.toEqual({ id: 17 });
  await signOut(token);
  expect(mock.mock.calls.map(([url]) => url)).toEqual([
    'https://api.btcmap.org/v4/users/a%2Fb/tokens', 'https://api.btcmap.org/v4/place-submissions', 'https://api.btcmap.org/v4/auth/signout',
  ]);
  expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer password');
  expect(mock.mock.calls[1][1].headers.Authorization).toBe('Bearer session');
  expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({ name: 'Cafe', category: 'cafe', lat: 43.55, lon: 10.31, extra_fields: { payment_methods: 'lightning' } });
});
it('keeps ambiguous delivery distinct from rejection and never retries a POST', async () => {
  const mock = jest.fn().mockResolvedValueOnce(response(500, {})).mockResolvedValueOnce(response(200, {})).mockResolvedValueOnce(response(400, {}));
  global.fetch = mock;
  await expect(sendShop('token', draft)).rejects.toThrow();
  await expect(sendShop('token', draft)).rejects.toThrow();
  await expect(sendShop('token', draft)).resolves.toEqual({ rejected: true });
  expect(mock).toHaveBeenCalledTimes(3);
});
it('saves in order, isolates wallets, and prevents a late response restoring a deleted draft', async () => {
  const value = { draft, step: 'review' as const };
  void saveShop('first', value);
  await saveShop('first', { ...value, outcome: 'uncertain' });
  expect((await readShop('first'))?.outcome).toBe('uncertain');
  expect(await readShop('second')).toBeNull();
  await removeShop('first');
  await expect(saveShop('first', value)).rejects.toThrow();
  expect(await AsyncStorage.getItem('@btcMapShop:v1:first')).toBeNull();
});
it('rejects invalid pins and confines review links to BTC Map tickets', () => {
  expect(() => payload({ ...draft, pin: { latitude: 92, longitude: 0 } })).toThrow();
  expect(nearby({ latitude: 0, longitude: 179.9999 }, 0, -179.9999)).toBe(true);
  expect(reviewTicket({ id: 17, name: '', lat: 0, lon: 0, ticket_url: 'https://example.com' })).toBeUndefined();
});
