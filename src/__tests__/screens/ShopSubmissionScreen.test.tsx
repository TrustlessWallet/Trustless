import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import ShopSubmissionScreen from '../../screens/ShopSubmissionScreen';
import { emptyDraft, readShopReceipts, readShop, saveShop } from '../../services/shopSubmission';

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
  await view.findByText('Some nearby listings could not be checked. Confirm the pin to continue.');
  fireEvent.press(view.getByText('Confirm location'));
  fireEvent.changeText(await view.findByLabelText('Public shop name'), 'Corner Cafe');
  fireEvent.press(view.getByText('Cafe'));
  fireEvent.press(view.getByText('Lightning'));
  fireEvent.press(view.getByText('Review shop'));
  fireEvent.press(view.getByText('Continue to BTC Map sign-in'));
  fireEvent.changeText(view.getByLabelText('BTC Map username'), 'account');
  fireEvent.changeText(view.getByLabelText('BTC Map password'), 'example-secret');
  fireEvent.press(view.getByText('Sign in and submit'));
  expect(await view.findByText('Submitted for review')).toBeTruthy();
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
