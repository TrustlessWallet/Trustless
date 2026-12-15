const mockPro = { status: 'pro', pending: false, plans: [], busy: false, loadingPlans: false, error: null, loadPlans: jest.fn(), refresh: jest.fn().mockResolvedValue(undefined), purchase: jest.fn(), restore: jest.fn(), manage: jest.fn() };
jest.mock('../../contexts/TerminalProContext', () => ({ useTerminalPro: () => mockPro }));
jest.mock('../../contexts/WalletModeContext', () => ({ useWalletMode: () => ({ cashierState: 'off' }) }));
import { resetTerminalSqlite } from '../helpers/terminalSqlite';
import * as salesStore from '../../services/terminalSales';
import * as receiptService from '../../services/terminalReceipt';
import * as pdfReceiptService from '../../services/terminalReceiptPdfShare';
import * as refundStore from '../../services/terminalRefunds';
import React from 'react';
import { AccessibilityInfo, RefreshControl } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import TerminalSalesScreen from '../../screens/TerminalSalesScreen';
import { useWallet } from '../../contexts/WalletContext';
import { recordTerminalSale, updateTerminalSalePayment } from '../../services/terminalSales';
import { TerminalRequest } from '../../services/terminal';
import { exportTerminalSalesCsv } from '../../services/terminalSalesExport';
import { GlassView } from '../../components/GlassView';

jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useIsFocused: () => true }));

jest.mock('../../contexts/WalletContext', () => ({ useWallet: jest.fn() }));
jest.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: { LAYOUT: { radius: 8, inputHeight: 56 }, colors: { background: '#fff', primary: '#000', inversePrimary: '#fff', surface: '#eee', muted: '#888', border: '#ccc', bitcoin: '#f90' } } }) }));
jest.mock('../../components/GlassView', () => ({ GlassView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('uuid', () => ({ v4: () => 'refund-test-id' }));
jest.mock('../../services/terminalSalesExport', () => ({ exportTerminalSalesCsv: jest.fn() }));
jest.mock('../../services/terminalSalesComparison', () => ({ ...jest.requireActual('../../services/terminalSalesComparison'), getTerminalSalesComparison: jest.fn(() => new Promise(() => undefined)) }));
jest.mock('../../services/terminalItemPerformance', () => ({ getTerminalItemPerformance: jest.fn(() => new Promise(() => undefined)), formatTerminalItemGross: jest.fn() }));

const validateTerminalInvoice = jest.fn();
const verifyTerminalInvoice = jest.fn();
const now = Date.now();
const request = (id: string, walletId = 'wallet-a', amountSats = 1200): TerminalRequest => ({
  id, walletId, network: 'mainnet', invoice: `lnbc${id}abc`, amountSats,
  createdAt: now, expiresAt: now + 60_000,
});

beforeEach(async () => {
  mockPro.status = 'pro';
  await AsyncStorage.clear();
  await resetTerminalSqlite();
  jest.restoreAllMocks();
  validateTerminalInvoice.mockReset();
  verifyTerminalInvoice.mockReset();
  (exportTerminalSalesCsv as jest.Mock).mockReset().mockResolvedValue(true);
  (useWallet as jest.Mock).mockReturnValue({
    activeWallet: { id: 'wallet-a' }, isLightningInitialized: true,
    validateTerminalInvoice, verifyTerminalInvoice,
  });
});

it('exports the selected period once per share and keeps the action off sale details', async () => {
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
  expect(exportTerminalSalesCsv).not.toHaveBeenCalled();
  let finishShare!: (value: boolean) => void;
  (exportTerminalSalesCsv as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finishShare = resolve; }));
  const button = view.getByLabelText(/^Export (today’s|all) activity$/);
  await act(async () => { fireEvent.press(button); });
  await act(async () => { fireEvent.press(button); });
  expect(exportTerminalSalesCsv).toHaveBeenCalledTimes(1);
  expect(exportTerminalSalesCsv).toHaveBeenCalledWith(expect.objectContaining({ walletId: 'wallet-a', network: 'mainnet', period: 'today', day: expect.any(Date), isCurrent: expect.any(Function) }));
  expect(view.getByLabelText(/^Export (today’s|all) activity$/).props.accessibilityState.busy).toBe(true);
  expect(view.UNSAFE_getAllByType(GlassView)[0].props.interactive).toBe(false);
  await act(async () => { finishShare(true); });
  await act(async () => { fireEvent.press(view.getByLabelText('All sales')); });
  await act(async () => { fireEvent.press(view.getByLabelText(/^Export (today’s|all) activity$/)); });
  expect(exportTerminalSalesCsv).toHaveBeenLastCalledWith(expect.objectContaining({ period: 'all' }));
  await recordTerminalSale(request('detail'));
  await waitFor(() => expect(view.getByLabelText(/1 200 sats, Unpaid/)).toBeTruthy());
  await act(async () => { fireEvent.press(view.getByLabelText(/1 200 sats, Unpaid/)); });
  expect(view.queryByLabelText(/^Export (today’s|all) activity$/)).toBeNull();
});

it('stops a pending export after leaving the list and shows genuine share errors only in the current view', async () => {
  let finishShare!: (value: boolean) => void;
  (exportTerminalSalesCsv as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finishShare = resolve; }));
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
  await act(async () => { fireEvent.press(view.getByLabelText(/^Export (today’s|all) activity$/)); });
  const options = (exportTerminalSalesCsv as jest.Mock).mock.calls[0][0];
  expect(options.isCurrent()).toBe(true);
  await recordTerminalSale(request('detail'));
  await waitFor(() => expect(view.getByLabelText(/1 200 sats, Unpaid/)).toBeTruthy());
  await act(async () => { fireEvent.press(view.getByLabelText(/1 200 sats, Unpaid/)); });
  expect(options.isCurrent()).toBe(false);
  await act(async () => { finishShare(false); });
  await act(async () => { fireEvent.press(view.getByLabelText('Today sales')); });
  (exportTerminalSalesCsv as jest.Mock).mockRejectedValueOnce(new Error('Share failed'));
  await act(async () => { fireEvent.press(view.getByLabelText(/^Export (today’s|all) activity$/)); });
  await waitFor(() => expect(view.getByText('Couldn’t export sales. Try again.')).toBeTruthy());
  view.rerender(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} visible={false} />);
  expect(options.isCurrent()).toBe(false);
});

it('shows paid totals by original denomination and includes unpaid activity', async () => {
  const fiat = { ...request('fiat'), amountSats: 100000, fiat: { currency: 'USD' as const, amountMinor: 10000, rate: '100000', fetchedAt: now } };
  await recordTerminalSale(fiat);
  await updateTerminalSalePayment(fiat, { status: 'received' });
  const sats = request('sats');
  await recordTerminalSale(sats);
  await updateTerminalSalePayment(sats, { status: 'received' });
  await recordTerminalSale(request('unpaid'));
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('2')).toBeTruthy());
  expect(view.getAllByText('$100.00').length).toBeGreaterThan(0);
  expect(view.getAllByText('1 200 sats').length).toBeGreaterThan(0);
  expect(view.getByText('Unpaid')).toBeTruthy();
  expect(view.getByText('By local verification date')).toBeTruthy();
});

it('hides the previous wallet’s sales as soon as scope changes', async () => {
  await recordTerminalSale(request('first'));
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('1 200 sats')).toBeTruthy());
  view.rerender(<TerminalSalesScreen walletId="wallet-b" network="mainnet" onClose={jest.fn()} />);
  expect(view.queryByText('1 200 sats')).toBeNull();
  await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
});

it('checks one selected sale only on request and records a verified payment', async () => {
  const sale = request('manual');
  await recordTerminalSale(sale);
  validateTerminalInvoice.mockResolvedValue(sale.expiresAt);
  verifyTerminalInvoice.mockResolvedValue({ status: 'received', paymentId: 'payment-one' });
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('1 200 sats')).toBeTruthy());
  expect(verifyTerminalInvoice).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(view.getByLabelText(/1 200 sats, Unpaid/)); });
  await act(async () => { fireEvent.press(view.getByLabelText('Check payment')); });
  await waitFor(() => expect(verifyTerminalInvoice).toHaveBeenCalledWith(sale.invoice, sale.createdAt, undefined, true));
  await waitFor(() => expect(view.getByText('Paid')).toBeTruthy());
  expect(view.getByText('VERIFIED')).toBeTruthy();
  await waitFor(() => expect(view.getByLabelText('Share text receipt')).toBeTruthy());
  expect(view.getByLabelText('Refund sale')).toBeTruthy();
});

it('shows a retry state when saved sales cannot be read', async () => {
  jest.spyOn(salesStore, 'listTerminalSalesPage').mockRejectedValueOnce(new Error('read failed'));
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('Sales unavailable')).toBeTruthy());
  expect(view.getByText('Retry')).toBeTruthy();
  expect(view.queryByText('No paid sales today')).toBeNull();
});

it('keeps paid details open but blocks refund actions for inconsistent refund totals', async () => {
  const sale = request('overrefund');
  await recordTerminalSale(sale);
  await updateTerminalSalePayment(sale, { status: 'received' });
  const attempt = (id: string, invoice: string) => ({
    id, walletId: 'wallet-a', network: 'mainnet', saleId: sale.id, saleInvoice: sale.invoice,
    invoice, amountSats: 1000, feeSats: 0, quoteExpiresAt: now + 60_000,
    createdAt: now, status: 'complete', updatedAt: now,
  });
  jest.spyOn(refundStore, 'listTerminalRefundsForSale').mockResolvedValue([attempt('one', 'lnbcfirstrefund'), attempt('two', 'lnbcsecondrefund')] as any);
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByLabelText(/1 200 sats, Paid/)).toBeTruthy());
  await act(async () => { fireEvent.press(view.getByLabelText(/1 200 sats, Paid/)); });
  await waitFor(() => expect(view.getByText('Refund records need attention. Refund and receipt are unavailable.')).toBeTruthy());
  expect(view.queryByLabelText('Refund sale')).toBeNull();
  expect(view.queryByLabelText('Share text receipt')).toBeNull();
});


it('does not reveal pull-to-refresh while opening, but shows it for a user refresh', async () => {
  let finishRead!: (value: { items: never[]; nextCursor: null }) => void;
  const readMock = jest.spyOn(salesStore, 'listTerminalSalesPage').mockImplementation(() =>
    new Promise(resolve => { finishRead = resolve; }));
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  try {
    await waitFor(() => expect(finishRead).toBeDefined());
    expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
    expect(view.queryByText('Loading sales…')).toBeNull();
    await act(async () => { finishRead({ items: [], nextCursor: null }); });
    await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
    fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
    await waitFor(() => expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(true));
    await act(async () => { finishRead({ items: [], nextCursor: null }); });
    await waitFor(() => expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false));
  } finally {
    readMock.mockRestore();
  }
});

it('filters paid and unpaid activity by local verification date across the four periods', async () => {
  const today = new Date();
  const at = (daysBack: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysBack, 12).getTime();
  const older = { ...request('older'), createdAt: at(8), expiresAt: at(8) + 60_000 };
  const verifiedToday = { ...request('verifiedtoday', 'wallet-a', 2100), createdAt: at(8), expiresAt: at(8) + 60_000 };
  const inWeek = { ...request('week', 'wallet-a', 3200), createdAt: at(6), expiresAt: at(6) + 60_000 };
  const unpaidToday = { ...request('unpaidtoday', 'wallet-a', 4300), createdAt: at(0), expiresAt: at(0) + 60_000 };
  await recordTerminalSale(older);
  await updateTerminalSalePayment(older, { status: 'received' }, at(8));
  await recordTerminalSale(verifiedToday);
  await updateTerminalSalePayment(verifiedToday, { status: 'received' }, at(0));
  await recordTerminalSale(inWeek);
  await updateTerminalSalePayment(inWeek, { status: 'received' }, at(6));
  await recordTerminalSale(unpaidToday);

  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByLabelText(/2 100 sats, Paid/)).toBeTruthy());
  expect(view.queryByLabelText(/3 200 sats, Paid/)).toBeNull();
  expect(view.getByText('By local verification date')).toBeTruthy();
  await act(async () => { fireEvent.press(view.getByLabelText('Last 7 days sales')); });
  expect(view.getByLabelText(/2 100 sats, Paid/)).toBeTruthy();
  expect(view.getByLabelText(/3 200 sats, Paid/)).toBeTruthy();
  expect(view.queryByLabelText(/1 200 sats, Paid/)).toBeNull();
  expect(view.getByText('5 300 sats')).toBeTruthy();
  expect(view.getByText('LAST 7 DAYS’ ACTIVITY')).toBeTruthy();
  const start = new Date(at(6)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const end = new Date(at(0)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  expect(view.getByText(`${start} – ${end}`)).toBeTruthy();
  await act(async () => { fireEvent.press(view.getByLabelText('This month sales')); });
  expect(view.getByText('THIS MONTH’S ACTIVITY')).toBeTruthy();
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  expect(view.getByText(`${monthStart} – ${end}`)).toBeTruthy();
  await act(async () => { fireEvent.press(view.getByLabelText('All sales')); });
  expect(view.getByLabelText(/1 200 sats, Paid/)).toBeTruthy();
  expect(view.getByText('6 500 sats')).toBeTruthy();
});

it('shows completed refunds in a period even when no sale is listed there', async () => {
  const today = new Date();
  const at = (daysBack: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysBack, 12).getTime();
  const sale = { ...request('refundedold'), createdAt: at(8), expiresAt: at(8) + 60_000 };
  await recordTerminalSale(sale);
  await updateTerminalSalePayment(sale, { status: 'received' }, at(8));
  const paid = await salesStore.getTerminalSale('wallet-a', 'mainnet', sale.id);
  const attempt = await refundStore.reserveTerminalRefund(paid!, { id: 'refund-only', invoice: 'lnbcrefundonly', amountSats: 500, feeSats: 0, quoteExpiresAt: Date.now() + 60000 });
  await refundStore.updateTerminalRefund(attempt, { status: 'complete' }, at(0));
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('500 sats')).toBeTruthy());
  await act(async () => { fireEvent.press(view.getByLabelText('Last 7 days sales')); });
  expect(view.getByText('No sales in this period')).toBeTruthy();
  expect(view.getByText('No paid sales in this period')).toBeTruthy();
  expect(view.getByText('500 sats')).toBeTruthy();
  expect(view.queryByLabelText(/1 200 sats, Paid/)).toBeNull();
});

it('keeps the chosen period when returning from details and resets it for a new wallet', async () => {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 12).getTime();
  await recordTerminalSale({ ...request('yesterday'), createdAt: yesterday, expiresAt: yesterday + 60_000 });
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
  await act(async () => { fireEvent.press(view.getByLabelText('Last 7 days sales')); });
  await act(async () => { fireEvent.press(view.getByLabelText(/1 200 sats, Expired/)); });
  expect(view.getByText('Sale details')).toBeTruthy();
  await act(async () => { fireEvent.press(view.getByLabelText('Last 7 days sales')); });
  expect(view.getByLabelText('Last 7 days sales').props.accessibilityState.selected).toBe(true);
  expect(view.getByLabelText(/1 200 sats, Expired/)).toBeTruthy();
  view.rerender(<TerminalSalesScreen walletId="wallet-b" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByLabelText('Today sales').props.accessibilityState.selected).toBe(true));
  expect(view.queryByLabelText(/1 200 sats, Expired/)).toBeNull();
});

it('invalidates pending export callbacks when period changes, even if it changes back', async () => {
  let finish!: (value: boolean) => void;
  (exportTerminalSalesCsv as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
  await act(async () => { fireEvent.press(view.getByLabelText('Export today’s activity')); });
  const first = (exportTerminalSalesCsv as jest.Mock).mock.calls[0][0];
  expect(first.isCurrent()).toBe(true);
  await act(async () => { fireEvent.press(view.getByLabelText('Last 7 days sales')); });
  expect(first.isCurrent()).toBe(false);
  await act(async () => { fireEvent.press(view.getByLabelText('Today sales')); });
  expect(first.isCurrent()).toBe(false);
  await act(async () => { finish(false); });
  await act(async () => { fireEvent.press(view.getByLabelText('Export today’s activity')); });
  expect(exportTerminalSalesCsv).toHaveBeenLastCalledWith(expect.objectContaining({ period: 'today', day: expect.any(Date) }));
  expect(exportTerminalSalesCsv).toHaveBeenCalledTimes(2);
});


it('keeps Sales minimal and passes a copied selection to Reports without loading either report', async () => {
  const onOpenReports = jest.fn();
  const comparisons = require('../../services/terminalSalesComparison').getTerminalSalesComparison as jest.Mock;
  const items = require('../../services/terminalItemPerformance').getTerminalItemPerformance as jest.Mock;
  comparisons.mockClear(); items.mockClear();
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} onOpenReports={onOpenReports} />);
  await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
  expect(view.queryByLabelText('Period comparison')).toBeNull();
  expect(view.queryByLabelText('Top items')).toBeNull();
  expect(comparisons).not.toHaveBeenCalled();
  expect(items).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('Last 7 days sales'));
  await waitFor(() => expect(view.getByLabelText('Last 7 days sales').props.accessibilityState.selected).toBe(true));
  expect(view.queryByText('Pro')).toBeNull();
  fireEvent.press(view.getByLabelText('Open reports'));
  expect(onOpenReports).toHaveBeenCalledWith(expect.objectContaining({ period: 'week', day: expect.any(Number) }));
  expect(view.getByLabelText('Last 7 days sales').props.accessibilityState.selected).toBe(true);
});


it('blocks both receipt formats during sharing and invalidates the request when hidden', async () => {
  const sale = request('branded');
  await recordTerminalSale(sale);
  await updateTerminalSalePayment(sale, { status: 'received', paymentId: 'paid' });
  let finish!: () => void;
  const pdfShare = jest.spyOn(pdfReceiptService, 'shareTerminalPdfReceipt').mockResolvedValue(undefined);
  const share = jest.spyOn(receiptService, 'shareTerminalReceipt').mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByLabelText(/1 200 sats, Paid/)).toBeTruthy());
  fireEvent.press(view.getByLabelText(/1 200 sats, Paid/));
  await waitFor(() => expect(view.getByLabelText('Share text receipt')).toBeTruthy());
  fireEvent.press(view.getByLabelText('Share text receipt'));
  fireEvent.press(view.getByLabelText('Share text receipt'));
  fireEvent.press(view.getByLabelText('Share PDF receipt'));
  expect(share).toHaveBeenCalledTimes(1);
  expect(pdfShare).not.toHaveBeenCalled();
  const guard = share.mock.calls[0][2]!;
  expect(guard()).toBe(true);
  view.rerender(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} visible={false} />);
  expect(guard()).toBe(false);
  await act(async () => finish());
});

 it('opens PDF sharing by default and keeps text sharing available after a PDF error', async () => {
  const sale = request('pdf');
  await recordTerminalSale(sale);
  await updateTerminalSalePayment(sale, { status: 'received', paymentId: 'paid' });
  const pdfShare = jest.spyOn(pdfReceiptService, 'shareTerminalPdfReceipt').mockRejectedValue(new Error('unsupported font'));
  const textShare = jest.spyOn(receiptService, 'shareTerminalReceipt').mockResolvedValue(undefined);
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} />);
  await waitFor(() => expect(view.getByLabelText(/1 200 sats, Paid/)).toBeTruthy());
  fireEvent.press(view.getByLabelText(/1 200 sats, Paid/));
  await waitFor(() => expect(view.getByLabelText('Share PDF receipt')).toBeTruthy());
  await act(async () => fireEvent.press(view.getByLabelText('Share PDF receipt')));
  expect(pdfShare).toHaveBeenCalledTimes(1);
  expect(view.getByText('Couldn’t create the PDF. Try again or share the text receipt.')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByLabelText('Share text receipt')));
  expect(textShare).toHaveBeenCalledTimes(1);
});

it('opens sale details through navigation without replacing the Sales list or changing its period', async () => {
  const sale = request('separatesheet');
  await recordTerminalSale(sale);
  await updateTerminalSalePayment(sale, { status: 'received', paymentId: 'paid' });
  const onOpenSale = jest.fn();
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onOpenSale={onOpenSale} onClose={jest.fn()} />);
  fireEvent.press(view.getByLabelText('Last 7 days sales'));
  await waitFor(() => expect(view.getByLabelText(/1 200 sats, Paid/)).toBeTruthy());
  fireEvent.press(view.getByLabelText(/1 200 sats, Paid/));
  expect(onOpenSale).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ id: 'separatesheet' }) }));
  expect(view.queryByText('Sale details')).toBeNull();
  expect(view.getByLabelText('Last 7 days sales').props.accessibilityState.selected).toBe(true);
  expect(view.getByLabelText(/1 200 sats, Paid/)).toBeTruthy();
});

it('shows a dedicated scoped detail sheet without period filters or list queries', async () => {
  const requested = request('detailsheet');
  const sale = { request: requested, status: 'received' as const, receivedAt: now, updatedAt: now, paymentId: 'paid' };
  await recordTerminalSale(requested);
  await updateTerminalSalePayment(requested, { status: 'received', paymentId: 'paid' });
  const list = jest.spyOn(salesStore, 'listTerminalSalesPage');
  let refundChanged!: (walletId: string, network: 'mainnet' | 'testnet') => void;
  jest.spyOn(refundStore, 'subscribeTerminalRefunds').mockImplementation(listener => { refundChanged = listener; return () => undefined; });
  const close = jest.fn();
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" detailSale={sale} onClose={close} />);
  expect(view.getByText('Sale details')).toBeTruthy();
  expect(view.queryByLabelText('Today sales')).toBeNull();
  await waitFor(() => expect(view.getByLabelText('Share PDF receipt')).toBeTruthy());
  expect(list).not.toHaveBeenCalled();
  await act(async () => refundChanged('wallet-a', 'mainnet'));
  expect(list).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('Close sale details'));
  expect(close).toHaveBeenCalledTimes(1);
});

it('keeps the selected sales period and raw CSV free when a Reports upgrade is canceled', async () => {
  mockPro.status = 'free';
  const open = jest.fn();
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} onOpenReports={open} />);
  await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
  fireEvent.press(view.getByLabelText('Last 7 days sales'));
  await waitFor(() => expect(view.getByLabelText('Last 7 days sales').props.accessibilityState.selected).toBe(true));
  expect(view.getByText('Pro')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Open reports'));
  expect(open).not.toHaveBeenCalled();
  expect(view.getByText('Terminal Pro')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Close Terminal Pro'));
  expect(view.getByLabelText('Last 7 days sales').props.accessibilityState.selected).toBe(true);
  await act(async () => fireEvent.press(view.getByLabelText('Export last 7 days activity')));
  expect(exportTerminalSalesCsv).toHaveBeenCalledWith(expect.objectContaining({ period: 'week' }));
});


it('does not label Reports as an upgrade for an active subscriber', async () => {
  const open = jest.fn();
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" onClose={jest.fn()} onOpenReports={open} />);
  await waitFor(() => expect(view.getByText('No sales today')).toBeTruthy());
  expect(view.queryByText('Pro')).toBeNull();
  fireEvent.press(view.getByLabelText('Open reports'));
  expect(open).toHaveBeenCalledTimes(1);
});

it('offers backup once on the owner Sales list even when the paid sale was yesterday', async () => {
  const yesterday = now - 86_400_000;
  const sale = { ...request('previous'), createdAt: yesterday, expiresAt: yesterday + 60_000 };
  await recordTerminalSale(sale);
  await updateTerminalSalePayment(sale, { status: 'received' }, yesterday);
  const props = { walletId: 'wallet-a', network: 'mainnet' as const, onClose: jest.fn(), onOpenBackup: jest.fn() };
  const view = render(<TerminalSalesScreen {...props} visible={false} />);
  expect(view.queryByText('Keep a copy of your sales')).toBeNull();
  view.rerender(<TerminalSalesScreen {...props} visible />);
  await waitFor(() => expect(view.getByText('Keep a copy of your sales')).toBeTruthy());
  expect(props.onOpenBackup).not.toHaveBeenCalled();
  view.unmount();
  const next = render(<TerminalSalesScreen {...props} />);
  await waitFor(() => expect(next.getByText('No sales today')).toBeTruthy());
  expect(next.queryByText('Keep a copy of your sales')).toBeNull();
});

it('reopens the original QR and hides it when payment is pending', async () => {
  const saved = await recordTerminalSale(request('reopen'));
  validateTerminalInvoice.mockResolvedValue(saved.request.expiresAt);
  verifyTerminalInvoice.mockResolvedValueOnce({ status: 'unknown' }).mockResolvedValueOnce({ status: 'pending' });
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" detailSale={saved} onClose={jest.fn()} />);
  await act(async () => { fireEvent.press(view.getByLabelText('Invoice QR code')); });
  expect(view.getByLabelText('Original Lightning invoice QR')).toBeTruthy();
  expect(validateTerminalInvoice).toHaveBeenCalledWith(saved.request.invoice, saved.request.amountSats);
  await act(async () => { fireEvent.press(view.getByLabelText('Check payment')); });
  expect(view.queryByLabelText('Original Lightning invoice QR')).toBeNull();
  expect(view.queryByLabelText('Invoice QR code')).toBeNull();
});

it('keeps an expired invoice out of the QR viewer and reports a payment check separately from its actions', async () => {
  // Exercise explicit dismissal here. AppNotice tests drive animation time separately.
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const saved = await recordTerminalSale({ ...request('expired'), createdAt: now - 120000, expiresAt: now - 60000 });
  validateTerminalInvoice.mockResolvedValue(saved.request.expiresAt);
  verifyTerminalInvoice.mockResolvedValue({ status: 'unknown' });
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" detailSale={saved} onClose={jest.fn()} />);
  expect(view.queryByLabelText('Invoice QR code')).toBeNull();
  await act(async () => { fireEvent.press(view.getByLabelText('Check payment')); });
  expect(view.getByText('No matching payment found yet. You can check again later.')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Dismiss message'));
  await waitFor(() => expect(view.queryByText(/No matching payment/)).toBeNull());
  expect(view.getByLabelText('Check payment')).toBeTruthy();
});

it('keeps the QR disclosure available and an expanded QR visible through a no-match check', async () => {
  const sale = await recordTerminalSale(request('stillopen'));
  validateTerminalInvoice.mockResolvedValue(sale.request.expiresAt);
  verifyTerminalInvoice.mockResolvedValue({ status: 'unknown' });
  const view = render(<TerminalSalesScreen walletId="wallet-a" network="mainnet" detailSale={sale} onClose={jest.fn()} />);
  await act(async () => fireEvent.press(view.getByLabelText('Check payment')));
  expect(view.getByLabelText('Invoice QR code')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Dismiss message'));
  await act(async () => fireEvent.press(view.getByLabelText('Invoice QR code')));
  await act(async () => fireEvent.press(view.getByLabelText('Check payment')));
  expect(view.getByLabelText('Original Lightning invoice QR')).toBeTruthy();
  expect(view.getByLabelText('Invoice QR code').props.accessibilityState.expanded).toBe(true);
  fireEvent.press(view.getByLabelText('Dismiss message'));
  expect(view.getByLabelText('Original Lightning invoice QR')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Invoice QR code'));
  expect(view.queryByLabelText('Original Lightning invoice QR')).toBeNull();
  expect(view.getByLabelText('Invoice QR code').props.accessibilityState.expanded).toBe(false);
});
