import * as Location from 'expo-location';
jest.mock('expo-location', () => ({ requestForegroundPermissionsAsync: jest.fn(), geocodeAsync: jest.fn() }));
import React from 'react';
import { Keyboard } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import ShopSubmissionScreen from '../../screens/ShopSubmissionScreen';
import { archiveShop, emptyDraft, readShopReceipts, readShop, saveShop } from '../../services/shopSubmission';

const mockSetOptions = jest.fn();
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useIsFocused: () => true, useNavigation: () => ({ setOptions: mockSetOptions }) }));
jest.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: { LAYOUT: { inputHeight: 48, radius: 8 }, colors: { primary: '#000', inversePrimary: '#fff', background: '#fff', surface: '#eee', muted: '#444', border: '#ccc', bitcoin: '#f90' } } }) }));
jest.mock('../../components/GlassView', () => ({ GlassView: require('react-native').View }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });
it('restores a reviewed draft, persists uncertainty before posting, and reopens without replaying', async () => {
  const wallet = 'merchant-demo';
  const draft = { ...emptyDraft, name: 'Cafe', category: 'cafe', lightning: true, pin: { latitude: 40, longitude: 10 } };
  await saveShop(wallet, { draft, step: 'review' });
  let markerBeforePost;
  const request = jest.fn(async (url: string) => {
    if (url.endsWith('/place-submissions')) {
      markerBeforePost = (await readShop(wallet))?.outcome;
      throw new Error('Connection lost');
    }
    return { ok: true, status: 200, json: async () => ({ token: 'temporary-token' }) } as Response;
  });
  global.fetch = request as typeof fetch;
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('Continue to BTC Map sign-in'));
  fireEvent.changeText(view.getByLabelText('BTC Map username'), 'merchant-account');
  fireEvent.changeText(view.getByLabelText('BTC Map password'), 'example-password');
  fireEvent.press(view.getByText('Sign in and submit'));
  expect(await view.findByText('Delivery unconfirmed')).toBeTruthy();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  expect(markerBeforePost).toBe('uncertain');
  expect(await readShop(wallet)).toEqual({ draft, step: 'review', outcome: 'uncertain' });
  view.unmount();
  const reopened = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await reopened.findByText('Cafe'));
  expect(await reopened.findByText('Check submission')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
});

it('walks an owner from a confirmed pin to a receipt without saving credentials', async () => {
  const wallet = 'merchant-success';
  const pin = { latitude: 43.55, longitude: 10.31 };
  await saveShop(wallet, { draft: { ...emptyDraft, pin }, step: 'location' });
  const request = jest.fn(async (url: string, options?: RequestInit) => {
    const body = url.includes('/tokens') ? { token: 'short-lived' } :
      url.includes('?source=') ? [] : options?.method === 'POST' ? { id: 8, origin: 'user' } : {};
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  global.fetch = request as typeof fetch;
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('Confirm location'));
  expect(view.getByRole('progressbar').props.accessibilityValue.now).toBe(1);
  await view.findByText('Couldn’t check all nearby listings.');
  fireEvent.press(view.getByText('Continue anyway'));
  fireEvent.changeText(await view.findByLabelText('Public shop name'), 'Corner Cafe');
  expect(view.getByRole('progressbar').props.accessibilityValue.now).toBe(2);
  fireEvent.press(view.getByText('Cafe'));
  fireEvent.press(view.getByText('Lightning'));
  fireEvent.press(view.getByText('Review shop'));
  expect(view.getByRole('progressbar').props.accessibilityValue.now).toBe(3);
  fireEvent.press(view.getByText('Continue to BTC Map sign-in'));
  expect(view.getByRole('progressbar').props.accessibilityValue.now).toBe(4);
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockClear();
  fireEvent.press(view.getByText('Sign in and submit'));
  await view.findByText('Enter your BTC Map username and password.');
  expect(dismiss).not.toHaveBeenCalled();
  dismiss.mockRestore();
  fireEvent.changeText(view.getByLabelText('BTC Map username'), 'account');
  fireEvent.changeText(view.getByLabelText('BTC Map password'), 'example-secret');
  fireEvent.press(view.getByText('Sign in and submit'));
  expect(await view.findByText('Submitted for review')).toBeTruthy();
  expect(view.queryByRole('progressbar')).toBeNull();
  expect(await readShop(wallet)).toEqual({ step: 'review', outcome: 'received', id: 8, draft: {
    ...emptyDraft, pin, name: 'Corner Cafe', category: 'cafe', lightning: true,
  } });
  fireEvent.press(view.getByText('Start another submission'));
  expect(await view.findByText('Confirm location')).toBeTruthy();
  expect((await readShop(wallet))?.draft.name).toBe('');
  expect((await readShopReceipts(wallet))[0].id).toBe(8);
  fireEvent.press(view.getByLabelText('Back'));
  fireEvent.press(view.getByText('Corner Cafe'));
  expect(await view.findByText('Check submission')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Back'));
  fireEvent.press(view.getByText('Continue draft'));
  expect(await view.findByText('Confirm location')).toBeTruthy();
  expect((await readShop(wallet))?.draft.name).toBe('');

});
const shop = { ...emptyDraft, pin: { latitude: 42, longitude: 10 }, name: 'North', category: 'cafe', lightning: true };
function mockResults(rows: unknown, places: unknown) {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true, status: 200, json: async () => url.includes('?source=') ? rows : places,
  } as Response)) as typeof fetch;
}

it('keeps retry eligibility on the checked receipt and returns to a real editable draft', async () => {
  const wallet = 'merchant-retry';
  await archiveShop(wallet, { step: 'review', draft: { ...shop, name: 'South' }, outcome: 'received', id: 20 });
  await saveShop(wallet, { step: 'review', draft: shop, outcome: 'uncertain' });
  mockResults([], []);
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('North'));
  fireEvent.press(view.getByText('Check submission'));
  await view.findByText('Review before retrying');
  fireEvent.press(view.getByLabelText('Back'));
  fireEvent.press(view.getByText('South'));
  expect(view.queryByText('Review before retrying')).toBeNull();
  expect(view.queryByText(/new attempt/)).toBeNull();
  fireEvent.press(view.getByLabelText('Back'));
  fireEvent.press(view.getByText('North'));
  expect(view.queryByText('Review before retrying')).toBeNull();
  fireEvent.press(view.getByText('Check submission'));
  fireEvent.press(await view.findByText('Review before retrying'));
  expect(view.getByText('Edit details')).toBeTruthy();
  expect(await readShop(wallet)).toEqual({ step: 'review', draft: shop });
  expect(global.fetch).toHaveBeenCalledTimes(4);
});

it.each([
  [null, [], /Couldn’t check all/],
  [[], [{ id: 4, name: 'NORTH', lat: 42, lon: 10 }], /same name/],
  [[{ id: 8, name: 'North', lat: 42, lon: 10 }], [], /similar submission/],
] as const)('does not offer a blind retry for incomplete or matching results %#', async (rows, places, message) => {
  const wallet = 'merchant-status';
  await saveShop(wallet, { step: 'review', draft: shop, outcome: 'uncertain' });
  mockResults(rows, places);
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('North'));
  fireEvent.press(view.getByText('Check submission'));
  await view.findByText(message);
  expect(view.queryByText('Review before retrying')).toBeNull();
});

it('restores the original reviewed fields on back and rejects invalid changes', async () => {
  const wallet = 'merchant-edit';
  await saveShop(wallet, { step: 'review', draft: shop });
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('Edit details'));
  expect(view.getByRole('progressbar').props.accessibilityValue.now).toBe(2);
  fireEvent.changeText(view.getByLabelText('Public shop name'), '  ');
  fireEvent.press(view.getByText('Review shop'));
  await view.findByText('Enter the public shop name.');
  fireEvent.press(view.getByLabelText('Back'));
  expect(view.getByText('North')).toBeTruthy();
  expect(view.getByRole('progressbar').props.accessibilityValue.now).toBe(3);
  expect(await readShop(wallet)).toEqual({ draft: shop, step: 'review' });
});

it('requires a deliberate pin and handles an empty search without a network call', async () => {
  mockResults([], []);
  const view = render(<ShopSubmissionScreen walletId="no-pin" initialPin={shop.pin} onClose={jest.fn()} />);
  const search = await view.findByLabelText('Search address');
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockClear();
  fireEvent.press(search);
  await view.findByText('Enter a street and city to search.');
  expect(dismiss).not.toHaveBeenCalled();
  dismiss.mockRestore();
  fireEvent.press(view.getByText('Confirm location'));
  await view.findByText('Tap the map to place your shop first.');
  expect(global.fetch).not.toHaveBeenCalled();
});

it('recovers from denied GPS, searches an address and keeps matches from partially valid results', async () => {
  const wallet = 'merchant-locate';
  (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ granted: false });
  (Location.geocodeAsync as jest.Mock).mockResolvedValueOnce([shop.pin]);
  mockResults([{ name: 'Pending', id: 8, lat: 42, lon: 10 }], [null, { name: 'Listed', id: 9, lat: 42, lon: 10 }]);
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('Use my location'));
  await view.findByText(/Location access is off/);
  fireEvent.changeText(view.getByLabelText('Search street and city'), 'Street, City');
  fireEvent.press(view.getByLabelText('Search address'));
  await view.findByText('42.00000, 10.00000');
  fireEvent.press(view.getByText('Confirm location'));
  await view.findByText('Pending · submitted');
  expect(view.getByText('Listed')).toBeTruthy();
  expect(view.getByText('Check nearby again')).toBeTruthy();
  mockResults([], []);
  fireEvent.press(view.getByText('Check nearby again'));
  await view.findByLabelText('Public shop name');
  expect(view.queryByText('Listed')).toBeNull();
});

it('waits for the original POST when the sheet reopens mid-delivery', async () => {
  const wallet = 'merchant-in-flight';
  await saveShop(wallet, { step: 'review', draft: shop });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const request = jest.fn(async (url: string) => {
    if (url.endsWith('/place-submissions')) await pending;
    const body = url.endsWith('/tokens') ? { token: 'temporary' } : { origin: 'user', id: 33 };
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  global.fetch = request as typeof fetch;
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('Continue to BTC Map sign-in'));
  fireEvent.changeText(view.getByLabelText('BTC Map username'), 'account');
  fireEvent.changeText(view.getByLabelText('BTC Map password'), 'example-secret');
  fireEvent.press(view.getByText('Sign in and submit'));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  view.unmount();
  const next = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  finish();
  await next.findByText('Submission #33');
  expect(request.mock.calls.filter(([url]) => url.endsWith('/place-submissions'))).toHaveLength(1);
});

const reviewIssue = {
  user: { login: 'btcmap-bot' }, number: 123, state: 'closed',
  body: '\nId: 71\nOrigin: user\n\nName (local): North',
  labels: [{ name: 'type/location-submission' }, { name: 'import/user' }],
};

function reviewResponses(issues: unknown[], places: unknown[], comments: unknown[] = []) {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true, status: 200, json: async () => url.includes('?source=') ? [] :
      url.includes('/places/search') ? places : url.endsWith('/comments') ? comments : issues,
  } as Response)) as typeof fetch;
}

it('tracks an archived receipt through review to a renamed published merchant without replacing the draft', async () => {
  const wallet = 'merchant-archive-tracking';
  await archiveShop(wallet, { step: 'review', draft: shop, outcome: 'received', id: 71 });
  await saveShop(wallet, { step: 'details', draft: { ...shop, name: 'Second' } });
  mockResults([{ id: 71, lat: 42, lon: 10, name: 'North', ticket_url: 'https://gitea.btcmap.org/teambtcmap/btcmap-data/issues/123' }], []);
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('North'));
  fireEvent.press(view.getByText('Check submission'));
  expect(await view.findByText('Your submission is open for review.')).toBeTruthy();
  expect(view.getByText('View review ticket')).toBeTruthy();
  reviewResponses([{ ...reviewIssue, labels: [...reviewIssue.labels, { name: 'status/added' }] }],
    [{ id: 98, name: 'North Coffee', lat: 42.0001, lon: 10.0002 }],
    [{ body: 'Added https://btcmap.org/merchant/98' }]);
  fireEvent.press(view.getByText('Check submission'));
  await view.findByText(/pin shows its published location/);
  expect(view.getByText('North Coffee')).toBeTruthy();
  expect(view.getByText('View matching shop on map')).toBeTruthy();
  expect((await readShop(wallet))?.draft.name).toBe('Second');
});

it('does not present a neighboring namesake as an approved shop after rejection', async () => {
  const wallet = 'merchant-rejected';
  await saveShop(wallet, { step: 'review', draft: shop, outcome: 'received', id: 71 });
  reviewResponses([{ ...reviewIssue, labels: [...reviewIssue.labels, { name: 'status/rejected' }] }],
    [{ id: 100, name: 'North', lat: 42, lon: 10 }]);
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('North'));
  fireEvent.press(view.getByText('Check submission'));
  await view.findByText(/declined this submission/);
  expect(view.queryByText('Submitted for review')).toBeNull();
  expect(view.queryByText('View matching shop on map')).toBeNull();
  expect(view.getByText('View review ticket')).toBeTruthy();
});

it('ignores a partial ID, verification ticket, other author and unrelated origins', async () => {
  const wallet = 'merchant-no-outcome';
  await saveShop(wallet, { step: 'review', draft: shop, outcome: 'received', id: 71 });
  reviewResponses([
    { ...reviewIssue, body: 'Id: 710\nOrigin: user' },
    { ...reviewIssue, labels: [{ name: 'type/location-verification' }] },
    { ...reviewIssue, user: { login: 'another' } },
    { ...reviewIssue, body: 'Id: 71\nOrigin: square' },
  ], []);
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('North'));
  fireEvent.press(view.getByText('Check submission'));
  await view.findByText(/has not confirmed the outcome/);
  expect(view.queryByText('View review ticket')).toBeNull();
});

jest.mock('@expo/ui/community/datetime-picker', () => require('react-native').View);

it('adds weekly hours and a dated closure, preserves line breaks through review and restores the draft', async () => {
  const wallet = 'merchant-hours';
  const draft = { ...emptyDraft, name: 'Cafe', category: 'cafe', lightning: true, pin: { latitude: 40, longitude: 10 } };
  await saveShop(wallet, { draft, step: 'details' });
  const view = render(<ShopSubmissionScreen walletId={wallet} onClose={jest.fn()} />);
  fireEvent.press(await view.findByText('More shop details'));
  const press = (label: string) => fireEvent.press(view.getByText(label));
  press('Choose days and times');
  press('Mon');
  press('Wed');
  press('Opens 09:00');
  fireEvent(view.getByTestId('hours-open'), 'valueChange', {}, new Date(2026, 11, 20, 8, 30));
  press('Add hours');
  press('Add more hours');
  press('Specific date');
  fireEvent(view.getByTestId('hours-date'), 'valueChange', {}, new Date(2026, 11, 25));
  press('Closed');
  press('Add hours');
  const input = view.getByLabelText('Opening hours (optional)');
  expect(input.props.multiline).toBe(true);
  expect(input.props.submitBehavior).toBe('newline');
  expect(input.props.value).toBe('Mo,We 08:30-18:00\n2026 Dec 25 off');
  const hours = input.props.value + '\nPH off';
  fireEvent.changeText(input, hours);
  press('Review shop');
  expect(await view.findByText(/Mo,We 08:30/)).toBeTruthy();
  expect((await readShop(wallet))?.draft.hours).toBe(hours);
  press('Edit details');
  expect(view.getByLabelText('Opening hours (optional)').props.value).toBe(hours);
});
