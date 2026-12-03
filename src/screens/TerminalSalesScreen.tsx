import AsyncStorage from '@react-native-async-storage/async-storage';
import { TerminalSearchInput } from '../components/TerminalSearchInput';
import type { TerminalSalesFilter } from '../services/terminalSales';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, ScrollView, RefreshControl, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import TerminalSheetHeader, { TerminalSheetInteractionContext } from './TerminalSheetHeader';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTerminalNotice } from '../components/TerminalNotice';
import { WalletQRCode, walletQRCardStyle } from '../components/WalletQRCode';
import GlassIconButton from '../components/GlassIconButton';
import { Text } from '../components/StyledText';
import { useTheme } from '../contexts/ThemeContext';
import { useWallet } from '../contexts/WalletContext';
import { formatTerminalFiatDisplay, formatFiatMinor, formatTerminalAmount, formatTerminalBasketAmount, formatTerminalSats, TerminalNetwork, TerminalRequest } from '../services/terminal';
import { getTerminalSale, getTerminalSalesSummary, listTerminalSalesPage, subscribeTerminalSales, terminalSaleDisplayStatus, updateTerminalSalePayment, TerminalSale } from '../services/terminalSales';
import { getTerminalRefundTotal, listTerminalRefundsForSale, remainingTerminalRefundSats, subscribeTerminalRefunds, TerminalRefundAttempt } from '../services/terminalRefunds';
import { shareTerminalReceipt } from '../services/terminalReceipt';
import { shareTerminalPdfReceipt } from '../services/terminalReceiptPdfShare';
import { exportTerminalSalesCsv } from '../services/terminalSalesExport';
import { CustomSalesDateRange, localSalesDateKey, SalesPeriod, terminalSalesPeriodBounds } from '../services/terminalSalesPeriod';
import TerminalRefundScreen from './TerminalRefundScreen';
import { TerminalDateRangeDraft } from '../components/TerminalDateRangePicker';
import TerminalSalesPeriodControls from '../components/TerminalSalesPeriodControls';
import { useTerminalProGate } from '../hooks/useTerminalProGate';
import TerminalProBadge from '../components/TerminalProBadge';
import { useTerminalPro } from '../contexts/TerminalProContext';
import { useWalletMode } from '../contexts/WalletModeContext';
import type { TerminalReportSelection } from './TerminalReportsScreen';

type Props = { onOpenBackup?: () => void; walletId: string; network: TerminalNetwork; onClose: () => void; visible?: boolean; onOpenReports?: (selection: TerminalReportSelection) => void; onOpenSale?: (sale: TerminalSale) => void; detailSale?: TerminalSale };
type Cursor = { at: number; id: string };
type SalesSummary = Awaited<ReturnType<typeof getTerminalSalesSummary>>;
type LoadState = {
  identity: string;
  sales: TerminalSale[];
  nextCursor: Cursor | null;
  summary: SalesSummary | null;
  refundedSats: bigint | null;
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  pageLoading: boolean;
  pageError: boolean;
};
const periods: { value: SalesPeriod; title: string; label: string; exportLabel: string }[] = [
  { value: 'today', title: 'Today', label: 'Today sales', exportLabel: 'Export today’s activity' },
  { value: 'week', title: '7 days', label: 'Last 7 days sales', exportLabel: 'Export last 7 days activity' },
  { value: 'month', title: 'Month', label: 'This month sales', exportLabel: 'Export this month’s activity' },
  { value: 'all', title: 'All', label: 'All sales', exportLabel: 'Export all activity' },
  { value: 'custom', title: 'Custom', label: 'Custom sales range', exportLabel: 'Export custom activity' },
];

const formatTime = (timestamp: number) => new Date(timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const formatDate = (timestamp: number) => new Date(timestamp).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const formatLongDate = (timestamp: number) => new Date(timestamp).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const formatBigSats = (value: bigint) => `${value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} sats`;
const safeRefundRemaining = (sale: TerminalSale, attempts: TerminalRefundAttempt[]): number | null => {
  try { return remainingTerminalRefundSats(sale, attempts); } catch { return null; }
};

const saleTime = (sale: TerminalSale) => sale.receivedAt ?? sale.request.createdAt;
const isPaid = (sale: TerminalSale) => sale.status === 'received';
const displayAmount = (request: TerminalRequest) => request.fiat
  ? `${request.fiat.currency === 'USD' ? '$' : request.fiat.currency === 'EUR' ? '€' : 'CHF '}${formatTerminalFiatDisplay(formatFiatMinor(request.fiat.amountMinor))}`
  : request.inputUnit === 'BTC'
    ? `${formatTerminalAmount(request.amountSats, 'BTC')} ₿`
    : `${formatTerminalSats(request.amountSats)} sats`;

function totalsFor(summary: SalesSummary | null): { label: string; amount: string }[] {
  if (!summary) return [];
  const totals = new Map<string, bigint>(Object.entries(summary.fiatMinor).filter((entry): entry is [string, bigint] => entry[1] !== undefined));
  if (summary.bitcoinSats > 0n) totals.set('sats', summary.bitcoinSats);
  const order = ['USD', 'EUR', 'CHF', 'sats'];
  return order.filter(currency => totals.has(currency)).map(currency => {
    const amount = totals.get(currency)!;
    if (currency === 'sats') return { label: 'SATS', amount: `${amount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} sats` };
    const minor = amount.toString().padStart(3, '0');
    const whole = minor.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const prefix = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : 'CHF ';
    return { label: currency, amount: `${prefix}${whole}.${minor.slice(-2)}` };
  });
}

function statusFor(sale: TerminalSale, now: number): { label: string; tone: 'paid' | 'quiet' } {
  switch (terminalSaleDisplayStatus(sale, now)) {
    case 'received': return { label: 'Paid', tone: 'paid' };
    case 'pending': return { label: 'Pending', tone: 'quiet' };
    case 'expired': return { label: 'Expired', tone: 'quiet' };
    default: return { label: 'Unpaid', tone: 'quiet' };
  }
}

export default function TerminalSalesScreen({ walletId, network, onClose, visible = true, onOpenBackup, onOpenReports, onOpenSale, detailSale }: Props) {
  const { theme, isDark } = useTheme();
  const focused = useIsFocused();
  const headerEnabled = useContext(TerminalSheetInteractionContext) && focused;
  const { activeWallet, isLightningInitialized, validateTerminalInvoice, verifyTerminalInvoice } = useWallet();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(theme.colors), [theme]);
  const scope = `${network}:${walletId}`;
  const { cashierState } = useWalletMode();
  const { width, fontScale } = useWindowDimensions();
  const stackItemPrices = fontScale >= 1.4 || width < 350;
  const pro = useTerminalPro();
  const reportOwner = activeWallet?.id === walletId && activeWallet.type !== 'watch-only' && cashierState === 'off';
  const proGate = useTerminalProGate({ allowed: visible && headerEnabled && reportOwner, scope });
  const [periodState, setPeriodState] = useState<{ scope: string; value: SalesPeriod }>({ scope, value: 'today' });
  const period = periodState.scope === scope ? periodState.value : 'today';
  const [customRangeState, setCustomRangeState] = useState<{ scope: string; value: CustomSalesDateRange | null }>({ scope, value: null });
  const customRange = customRangeState.scope === scope ? customRangeState.value : null;
  const [customEditor, setCustomEditor] = useState<{ scope: string; draft: TerminalDateRangeDraft } | null>(null);
  const editingCustom = customEditor?.scope === scope ? customEditor : null;
  const [selected, setSelected] = useState<{ scope: string; id: string } | null>(() => detailSale?.request.walletId === walletId && detailSale.request.network === network ? { scope, id: detailSale.request.id } : null);
  const [now, setNow] = useState(Date.now());
  const day = new Date(now);
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const periodDay = useMemo(() => new Date(dayStart), [dayStart]);
  const range = useMemo(() => terminalSalesPeriodBounds(period, periodDay, customRange ?? undefined), [period, periodDay, customRange]);
  const rangeKey = range ? `${range.start}:${range.end}` : 'all';
  const [search, setSearch] = useState({ scope, query: '' });
  const query = search.scope === scope ? search.query : '';
  const [debounced, setDebounced] = useState({ scope, query: '' });
  useEffect(() => {
    const timer = setTimeout(() => setDebounced({ scope, query: query.trim() }), 180);
    return () => clearTimeout(timer);
  }, [query, scope]);
  const [searchFocused, setSearchFocused] = useState(false);
  useEffect(() => {
    if (!searchFocused) return;
    const subscription = Keyboard.addListener('keyboardDidHide', () => setSearchFocused(false));
    return () => subscription.remove();
  }, [searchFocused]);
  const showSearchResults = searchFocused || !!query.trim();
  const searchTerm = query.trim() && debounced.scope === scope ? debounced.query : '';
  const searchPending = query.trim() !== searchTerm;
  const filter = useMemo(() => searchTerm ? { query: searchTerm } : undefined, [searchTerm]);
  const filterKey = filter ? JSON.stringify(filter) : '';
  const periodIdentity = `${scope}:${period}:${rangeKey}|`;
  const loadIdentity = periodIdentity + filterKey;
  const [checking, setChecking] = useState(false);
  const [qrKey, setQrKey] = useState<string | null>(null);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundState, setRefundState] = useState<{ scope: string; attempts: TerminalRefundAttempt[]; loading: boolean; error: boolean }>({ scope: '', attempts: [], loading: true, error: false });
  const [expandedInvoiceKey, setExpandedInvoiceKey] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<{ key: string; sale: TerminalSale | null }>(() => detailSale?.request.walletId === walletId && detailSale.request.network === network ? { key: `${scope}:${detailSale.request.id}`, sale: detailSale } : { key: '', sale: null });
  const [sharingReceipt, setSharingReceipt] = useState(false);
  const receiptBusy = useRef<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportBusy = useRef(false);
  const refundGeneration = useRef(0);
  const checkBusy = useRef(false);
  const checkEpoch = useRef(0);
  const mounted = useRef(true);
  const [state, setState] = useState<LoadState>({ identity: loadIdentity, sales: [], nextCursor: null, summary: null, refundedSats: null, loading: true, refreshing: false, error: false, pageLoading: false, pageError: false });
  const stateRef = useRef(state);
  stateRef.current = state;
  const periodCache = useRef(new Map<string, LoadState>());
  const pendingPeriodGeneration = useRef(0);
  const [pendingPeriod, setPendingPeriod] = useState<SalesPeriod | null>(null);
  const loadGeneration = useRef(0);
  const pageBusy = useRef(false);
  const refreshInFlight = useRef(0);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const currentLoadIdentity = useRef(loadIdentity);
  currentLoadIdentity.current = loadIdentity;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const selectedKey = useRef('');
  selectedKey.current = selected ? `${selected.scope}:${selected.id}` : '';
  const customRangeKey = customRange ? `${customRange.startDate}:${customRange.endDate}` : '';
  const exportIdentity = `${scope}:${period}:${customRangeKey}:${visible}:${selectedKey.current}`;
  const exportRevision = useRef({ identity: exportIdentity, value: 0 });
  if (exportRevision.current.identity !== exportIdentity) {
    exportRevision.current = { identity: exportIdentity, value: exportRevision.current.value + 1 };
    exportBusy.current = false;
  }

  const refresh = useCallback(async (showLoading = true, userInitiated = false) => {
    const generation = ++loadGeneration.current;
    refreshInFlight.current = generation;
    const identity = loadIdentity;
    const prior = stateRef.current;
    const reuseSummary = showLoading && !userInitiated && prior.identity !== identity &&
      prior.identity.startsWith(periodIdentity) && prior.summary !== null && prior.refundedSats !== null && !prior.error;
    const retainedCount = !showLoading && prior.identity === identity ? Math.max(50, prior.sales.length) : 50;
    pageBusy.current = false;
    if (showLoading) setState(previous => ({
      identity,
      sales: previous.identity === identity ? previous.sales : [],
      nextCursor: previous.identity === identity ? previous.nextCursor : null,
      summary: previous.identity.startsWith(periodIdentity) ? previous.summary : null,
      refundedSats: previous.identity.startsWith(periodIdentity) ? previous.refundedSats : null,
      loading: true, refreshing: userInitiated, error: false, pageLoading: false, pageError: false,
    }));
    else setState(previous => previous.identity === identity ? { ...previous, pageLoading: false, pageError: false } : previous);
    try {
      const [firstPage, summary, refundedSats] = await Promise.all([
        listTerminalSalesPage(walletId, network, { range: filter ? null : range, limit: 50, ...(filter ? { filter } : {}) }),
        reuseSummary ? prior.summary : getTerminalSalesSummary(walletId, network, range),
        reuseSummary ? prior.refundedSats : getTerminalRefundTotal(walletId, network, range),
      ]);
      if (generation !== loadGeneration.current || identity !== currentLoadIdentity.current) return;
      const sales = [...firstPage.items];
      const ids = new Set(sales.map(sale => sale.request.id));
      let nextCursor = firstPage.nextCursor;
      while (!showLoading && sales.length < retainedCount && nextCursor) {
        const page = await listTerminalSalesPage(walletId, network, { range: filter ? null : range, cursor: nextCursor, limit: 50, ...(filter ? { filter } : {}) });
        if (generation !== loadGeneration.current || identity !== currentLoadIdentity.current) return;
        for (const sale of page.items) if (!ids.has(sale.request.id)) { ids.add(sale.request.id); sales.push(sale); }
        nextCursor = page.nextCursor;
      }
      const loaded = { identity, sales, nextCursor, summary, refundedSats, loading: false, refreshing: false, error: false, pageLoading: false, pageError: false };
      periodCache.current.delete(identity);
      periodCache.current.set(identity, loaded);
      if (periodCache.current.size > 6) periodCache.current.delete(periodCache.current.keys().next().value!);
      setState(loaded);
    } catch {
      if (generation !== loadGeneration.current || identity !== currentLoadIdentity.current) return;
      setState(previous => !showLoading && previous.identity === identity && previous.summary !== null
        ? { ...previous, loading: false, refreshing: false, pageLoading: false, pageError: false }
        : { ...previous, identity, sales: [], nextCursor: null, summary: previous.identity.startsWith(periodIdentity) ? previous.summary : null, refundedSats: previous.identity.startsWith(periodIdentity) ? previous.refundedSats : null, loading: false, refreshing: false, error: true, pageLoading: false, pageError: false });
    } finally {
      if (refreshInFlight.current === generation) refreshInFlight.current = 0;
    }
  }, [loadIdentity, walletId, network, range, filter, periodIdentity]);

  const loadNextPage = useCallback(async () => {
    if (!visibleRef.current || pageBusy.current || refreshInFlight.current || state.identity !== loadIdentity || state.loading || state.error || !state.nextCursor) return;
    const generation = loadGeneration.current;
    const identity = loadIdentity;
    const cursor = state.nextCursor;
    pageBusy.current = true;
    setState(previous => previous.identity === identity ? { ...previous, pageLoading: true, pageError: false } : previous);
    try {
      const page = await listTerminalSalesPage(walletId, network, { range: filter ? null : range, cursor, limit: 50, ...(filter ? { filter } : {}) });
      if (generation !== loadGeneration.current || identity !== currentLoadIdentity.current) return;
      setState(previous => {
        if (previous.identity !== identity) return previous;
        const ids = new Set(previous.sales.map(sale => sale.request.id));
        return { ...previous, sales: [...previous.sales, ...page.items.filter(sale => !ids.has(sale.request.id))], nextCursor: page.nextCursor, pageLoading: false, pageError: false };
      });
    } catch {
      if (generation === loadGeneration.current && identity === currentLoadIdentity.current) setState(previous => previous.identity === identity ? { ...previous, pageLoading: false, pageError: true } : previous);
    } finally {
      if (generation === loadGeneration.current && identity === currentLoadIdentity.current) pageBusy.current = false;
    }
  }, [state.identity, state.loading, state.error, state.nextCursor, loadIdentity, walletId, network, range, filter]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; ++checkEpoch.current; ++pendingPeriodGeneration.current; };
  }, []);

  useEffect(() => {
    if (detailSale) return;
    // Preloaded sales stay current through local storage notifications without
    // starting payment checks or visible refresh indicators.
    if (stateRef.current.identity !== loadIdentity || stateRef.current.loading || !stateRef.current.summary) void refresh();
    const unsubscribe = subscribeTerminalSales((changedWallet, changedNetwork) => {
      if (changedWallet === walletId && changedNetwork === network) { periodCache.current.clear(); ++pendingPeriodGeneration.current; setPendingPeriod(null); void refresh(false); }
    });
    return () => { ++loadGeneration.current; pageBusy.current = false; refreshInFlight.current = 0; unsubscribe(); };
  }, [refresh, !!detailSale]);

  useEffect(() => { ++checkEpoch.current; setQrKey(null); setChecking(false); checkBusy.current = false; setSharingReceipt(false); }, [scope, selected?.id, visible]);
  useEffect(() => { setRefundOpen(false); }, [scope, selected?.id]);
  useEffect(() => { ++pendingPeriodGeneration.current; periodCache.current.clear(); setPendingPeriod(null); setSelected(detailSale?.request.walletId === walletId && detailSale.request.network === network ? { scope, id: detailSale.request.id } : null); setPeriodState({ scope, value: 'today' }); setCustomRangeState({ scope, value: null }); setCustomEditor(null); }, [scope, detailSale?.request.id]);
  useEffect(() => { setExporting(false); }, [exportIdentity]);

  const refreshDetail = useCallback(async () => {
    const key = selected?.scope === scope ? `${scope}:${selected.id}` : '';
    if (!key || !selected) { setDetailState({ key: '', sale: null }); return; }
    try {
      const sale = await getTerminalSale(walletId, network, selected.id);
      if (selectedKey.current === key) setDetailState({ key, sale });
    } catch {
      // Keep the last immutable snapshot when an incidental detail refresh fails.
    }
  }, [scope, walletId, network, selected]);

  useEffect(() => {
    void refreshDetail();
    const unsubscribe = subscribeTerminalSales((changedWallet, changedNetwork) => {
      if (changedWallet === walletId && changedNetwork === network) void refreshDetail();
    });
    return unsubscribe;
  }, [walletId, network, refreshDetail]);

  const refreshRefunds = useCallback(async (showLoading = true) => {
    const generation = ++refundGeneration.current;
    const capturedScope = scope;
    const selectedId = selected?.scope === scope ? selected.id : null;
    if (!selectedId) {
      setRefundState({ scope: capturedScope, attempts: [], loading: false, error: false });
      return;
    }
    if (showLoading) setRefundState({ scope: capturedScope, attempts: [], loading: true, error: false });
    try {
      const attempts = await listTerminalRefundsForSale(walletId, network, selectedId);
      if (generation === refundGeneration.current && capturedScope === currentScope.current && selectedKey.current === `${capturedScope}:${selectedId}`) setRefundState({ scope: capturedScope, attempts, loading: false, error: false });
    } catch {
      if (generation === refundGeneration.current && capturedScope === currentScope.current) setRefundState({ scope: capturedScope, attempts: [], loading: false, error: true });
    }
  }, [scope, walletId, network, selected]);

  useEffect(() => {
    void refreshRefunds();
    const unsubscribe = subscribeTerminalRefunds((changedWallet, changedNetwork) => {
      if (changedWallet === walletId && changedNetwork === network) {
        periodCache.current.clear();
        ++pendingPeriodGeneration.current;
        setPendingPeriod(null);
        void refreshRefunds(false);
        if (!detailSale) void refresh(false);
      }
    });
    return () => { ++refundGeneration.current; unsubscribe(); };
  }, [scope, walletId, network, selected?.id, refreshRefunds, refresh, !!detailSale]);

  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(clock);
  }, [visible]);

  const sales = state.identity === loadIdentity ? state.sales : [];
  const loading = state.identity !== loadIdentity || state.loading;
  const error = state.identity === loadIdentity && state.error;
  const summary = state.identity.startsWith(periodIdentity) ? state.summary : null;
  const shown = sales;
  const paidCount = summary?.receivedCount ?? 0;
  const reminderKey = `@terminalBackupPrompt:${scope}`;
  const [backupPrompt, setBackupPrompt] = useState('');
  const backupEligible = visible && headerEnabled && reportOwner && !!onOpenBackup && !detailSale && !selected && !showSearchResults && !proGate.isOpen;
  useEffect(() => {
    let current = true;
    setBackupPrompt('');
    if (backupEligible) {
      void (async () => {
        if (await AsyncStorage.getItem(reminderKey) || !current) return;
        const paid = await listTerminalSalesPage(walletId, network, { range: null, filter: { status: 'received' }, limit: 1 });
        if (current && paid.items.length) setBackupPrompt(reminderKey);
      })().catch(() => {});
    }
    return () => { current = false; };
  }, [backupEligible, reminderKey, walletId, network]);
  const showBackupPrompt = backupEligible && backupPrompt === reminderKey && !!summary;
  useEffect(() => {
    if (showBackupPrompt) void AsyncStorage.setItem(reminderKey, 'shown').catch(() => {});
  }, [showBackupPrompt, reminderKey]);
  const totals = useMemo(() => totalsFor(summary), [summary]);
  const detailKey = selected?.scope === scope ? `${scope}:${selected.id}` : '';
  const notice = useTerminalNotice(detailKey || loadIdentity, visible && focused);
  const detail = detailState.key === detailKey ? detailState.sale ?? undefined : undefined;
  const canShowQr = !!detail && !detail.restored && detail.status === 'unknown' && detail.request.expiresAt > now && activeWallet?.id === walletId && visible && focused;
  const showingQr = canShowQr && qrKey === detailKey;
  useEffect(() => {
    if (!showingQr || !detail) return;
    const remaining = detail.request.expiresAt - Date.now();
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(remaining, 2147483647)));
    return () => clearTimeout(timer);
  }, [showingQr, detail, now]);
  const refundsLoaded = refundState.scope === scope && !refundState.loading && !refundState.error;
  const refunds = refundsLoaded && detail ? refundState.attempts : [];
  const refundRemaining = refundsLoaded && detail && isPaid(detail) ? safeRefundRemaining(detail, refunds) : null;
  const refundsReady = refundsLoaded && refundRemaining !== null;
  const completedRefund = refunds.reduce((total, attempt) => attempt.status === 'complete' ? total + BigInt(attempt.amountSats) : total, 0n);
  const reservedRefund = refunds.reduce((total, attempt) => attempt.status === 'unknown' || attempt.status === 'pending' ? total + BigInt(attempt.amountSats) : total, 0n);
  const refundedSats = state.identity.startsWith(periodIdentity) ? state.refundedSats : null;
  const summaryShape = useRef<{ scope: string; totalRows: number }>({ scope, totalRows: 1 });
  if (summaryShape.current.scope !== scope) summaryShape.current = { scope, totalRows: 1 };
  if (summary) summaryShape.current = { scope, totalRows: Math.max(1, totals.length) };
  const summarySkeleton = !summary;
  const close = () => { ++checkEpoch.current; checkBusy.current = false; onClose(); };
  const checkPayment = async (openQr = false, background = false) => {
    if (!detail || checkBusy.current) return;
    if (!isLightningInitialized || activeWallet?.id !== walletId) { notice.show('Open this wallet and connect to Lightning to check payment.'); return; }
    checkBusy.current = true;
    if (!background) setChecking(true);
    const epoch = checkEpoch.current;
    const request = detail.request;
    const capturedScope = scope;
    const capturedSelection = `${scope}:${detail.request.id}`;
    const stillCurrent = () => mounted.current && visibleRef.current && capturedScope === currentScope.current && capturedSelection === selectedKey.current && epoch === checkEpoch.current;
    try {
      const expiresAt = await validateTerminalInvoice(request.invoice, request.amountSats);
      if (expiresAt !== request.expiresAt) throw new Error('Saved invoice expiry does not match.');
      if (!stillCurrent()) return;
      const result = await verifyTerminalInvoice(request.invoice, request.createdAt, detail.paymentId, true);
      if (!stillCurrent()) return;
      const updated = await updateTerminalSalePayment(request, result);
      if (!stillCurrent()) return;
      setDetailState({ key: capturedSelection, sale: updated });
      setNow(Date.now());
      if (openQr && !updated.restored && updated.status === 'unknown' && expiresAt > Date.now()) {
        setQrKey(capturedSelection);
        return;
      }
      if (!background && updated.status === 'unknown') notice.show('No matching payment found yet. You can check again later.');
    } catch {
      if (stillCurrent() && !background) notice.show('Couldn’t verify this payment. Please try again.');
    } finally {
      if (stillCurrent()) { checkBusy.current = false; if (!background) setChecking(false); }
    }
  };
  const currentCheck = useRef(checkPayment);
  currentCheck.current = checkPayment;
  useEffect(() => {
    if (!showingQr || !isLightningInitialized) return;
    const poll = setInterval(() => { void currentCheck.current(false, true); }, 6000);
    return () => clearInterval(poll);
  }, [showingQr, isLightningInitialized]);
  const shareReceipt = async (format: 'pdf' | 'text') => {
    if (!detail || !isPaid(detail) || !refundsReady || !visibleRef.current) return;
    const epoch = checkEpoch.current;
    if (receiptBusy.current === epoch) return;
    const capturedScope = scope;
    const capturedSelection = `${scope}:${detail.request.id}`;
    const isCurrent = () => mounted.current && visibleRef.current && capturedScope === currentScope.current && capturedSelection === selectedKey.current && epoch === checkEpoch.current;
    receiptBusy.current = epoch; setSharingReceipt(true);
    try { await (format === 'pdf' ? shareTerminalPdfReceipt : shareTerminalReceipt)(detail, refunds, isCurrent); }
    catch { if (isCurrent()) notice.show(format === 'pdf' ? 'Couldn’t create the PDF. Try again or share the text receipt.' : 'Couldn’t share the receipt. Please try again.'); }
    finally {
      if (receiptBusy.current === epoch) receiptBusy.current = null;
      if (isCurrent()) setSharingReceipt(false);
    }
  };

  const exportSales = async () => {
    if (exportBusy.current || !visibleRef.current || selectedKey.current) return;
    const capturedScope = scope;
    const capturedPeriod = period;
    const capturedCustomRange = customRange ? { ...customRange } : undefined;
    const capturedDay = new Date(now);
    const capturedRevision = exportRevision.current.value;
    const isCurrent = () => mounted.current && visibleRef.current && currentScope.current === capturedScope && !selectedKey.current && exportRevision.current.value === capturedRevision;
    exportBusy.current = true;
    setExporting(true);

    try { await exportTerminalSalesCsv({ walletId, network, period: capturedPeriod, day: capturedDay, customRange: capturedCustomRange, isCurrent }); }
    catch (failure) {
      if (isCurrent()) notice.show(failure instanceof Error && failure.message === 'Sharing unavailable on this device.'
        ? failure.message : 'Couldn’t export sales. Try again.');
    } finally {
      if (exportRevision.current.value === capturedRevision) {
        exportBusy.current = false;
        if (mounted.current) setExporting(false);
      }
    }
  };

  const sectionTitle = query.trim() ? 'SEARCH RESULTS · ALL TIME' : period === 'today' ? 'TODAY’S ACTIVITY' : period === 'week' ? 'LAST 7 DAYS’ ACTIVITY' : period === 'month' ? 'THIS MONTH’S ACTIVITY' : period === 'custom' ? 'CUSTOM ACTIVITY' : 'ALL ACTIVITY';

  const selectLoadedPeriod = (nextPeriod: SalesPeriod, nextCustomRange: CustomSalesDateRange | null = customRange) => {
    const generation = ++pendingPeriodGeneration.current;
    ++exportRevision.current.value;
    exportBusy.current = false;
    setExporting(false);
    const nextRange = terminalSalesPeriodBounds(nextPeriod, periodDay, nextCustomRange ?? undefined);
    const nextRangeKey = nextRange ? `${nextRange.start}:${nextRange.end}` : 'all';
    const identity = `${scope}:${nextPeriod}:${nextRangeKey}|${filterKey}`;

    if (identity === loadIdentity) { setPendingPeriod(null); return; }
    const prior = stateRef.current;
    if (prior.identity === loadIdentity && prior.summary && !prior.loading && !prior.error && !refreshInFlight.current) {
      periodCache.current.delete(loadIdentity);
      periodCache.current.set(loadIdentity, { ...prior, pageLoading: false, pageError: false });
      if (periodCache.current.size > 6) periodCache.current.delete(periodCache.current.keys().next().value!);
    }
    const commit = (loaded: LoadState) => {
      if (!mounted.current || generation !== pendingPeriodGeneration.current || scope !== currentScope.current) return;
      ++loadGeneration.current;
      refreshInFlight.current = 0;
      pageBusy.current = false;
      currentLoadIdentity.current = identity;
      setState(loaded);
      setCustomRangeState({ scope, value: nextCustomRange });
      setPeriodState({ scope, value: nextPeriod });
      setPendingPeriod(null);
    };
    const cached = periodCache.current.get(identity);
    if (cached) { commit(cached); return; }
    setPendingPeriod(nextPeriod);
    void Promise.all([
      listTerminalSalesPage(walletId, network, { range: filter ? null : nextRange, limit: 50, ...(filter ? { filter } : {}) }),
      getTerminalSalesSummary(walletId, network, nextRange),
      getTerminalRefundTotal(walletId, network, nextRange),
    ]).then(([firstPage, summary, refundedSats]) => {
      if (!mounted.current || generation !== pendingPeriodGeneration.current || scope !== currentScope.current) return;
      const loaded: LoadState = { identity, sales: firstPage.items, nextCursor: firstPage.nextCursor, summary, refundedSats, loading: false, refreshing: false, error: false, pageLoading: false, pageError: false };
      periodCache.current.delete(identity);
      periodCache.current.set(identity, loaded);
      if (periodCache.current.size > 6) periodCache.current.delete(periodCache.current.keys().next().value!);
      commit(loaded);
    }).catch(() => {
      if (mounted.current && generation === pendingPeriodGeneration.current && scope === currentScope.current) { setPendingPeriod(null); notice.show('Couldn’t open that period. Try again.'); }
    });
  };

  const openCustomEditor = () => {
    ++checkEpoch.current;
    checkBusy.current = false;
    setSelected(null);
    const today = localSalesDateKey(new Date(now));
    setCustomEditor({ scope, draft: customRange ? { ...customRange } : { startDate: today, endDate: today } });
  };
  const applyCustomRange = () => {
    if (!editingCustom || editingCustom.draft.startDate > editingCustom.draft.endDate) return;
    const applied = { ...editingCustom.draft };
    setCustomEditor(null);
    selectLoadedPeriod('custom', applied);
  };

  const header = detailSale ? null : <>
    {!detail ? <TerminalSearchInput compact label="Search all sales" value={query} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)} onChangeText={value => setSearch({ scope, query: value })} /> : null}
    {!showSearchResults || detail ? <TerminalSalesPeriodControls period={period} pendingPeriod={pendingPeriod} customRange={customRange} draft={editingCustom?.draft ?? null} day={day} disabled={!visible || !headerEnabled}
      detailCaption={detail ? formatLongDate(saleTime(detail)) : undefined}
      onSelect={value => {
        if (value === 'custom') { openCustomEditor(); return; }
        ++checkEpoch.current; checkBusy.current = false; setSelected(null); setCustomEditor(null); selectLoadedPeriod(value);
      }} onDraftChange={draft => setCustomEditor({ scope, draft })} onApply={applyCustomRange} onCancel={() => setCustomEditor(null)} /> : null}
    {!detail ? <>
      {!showSearchResults ? <>
      <View style={styles.summary} accessibilityLabel={summarySkeleton ? loading ? 'Loading sales summary' : 'Sales summary unavailable' : 'Sales summary'}>
        <Text style={styles.summaryLabel}>PAID SALES</Text>
        {summarySkeleton ? <View style={styles.skeletonCount} /> : <Text style={styles.paidCount}>{paidCount}</Text>}
        <View style={styles.summaryRule} />
        {summarySkeleton ? Array.from({ length: summaryShape.current.totalRows }, (_, index) => <View key={index} style={styles.totalRow}><View style={styles.skeletonLabel} /><View style={styles.skeletonAmount} /></View>)
          : totals.length ? totals.map(total => <View key={total.label} style={styles.totalRow}><Text style={styles.totalLabel}>{total.label}</Text><Text style={styles.totalAmount}>{total.amount}</Text></View>) : <Text style={styles.noTotals}>No paid sales {period === 'today' ? 'today' : period === 'all' ? 'yet' : 'in this period'}</Text>}
        {summarySkeleton ? <View style={styles.refundedRow}><View style={styles.skeletonLabel} /><View style={styles.skeletonAmount} /></View>
          : refundedSats !== null ? <View style={styles.refundedRow}><Text style={styles.totalLabel}>REFUNDED</Text><Text style={styles.totalAmount}>{formatBigSats(refundedSats)}</Text></View> : null}
        {period !== 'all' ? <Text style={styles.summaryNote}>By local verification date</Text> : null}
      </View>
      {showBackupPrompt ? <View style={styles.summary}>
        <Text style={styles.emptyTitle}>Keep a copy of your sales</Text>
        <Text style={styles.emptyBody}>Your recovery phrase restores wallet keys. An encrypted Terminal backup restores your sales and catalog.</Text>
        <TouchableOpacity accessibilityRole="button" onPress={onOpenBackup}><Text style={styles.emptyTitle}>Open backup</Text></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" onPress={() => {
          setBackupPrompt('');
          void AsyncStorage.setItem(reminderKey, 'dismissed').catch(() => {});
        }}><Text style={styles.emptyBody}>Dismiss reminder</Text></TouchableOpacity>
      </View> : null}
      {onOpenReports && reportOwner ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Open reports" disabled={!visible || !headerEnabled} onPress={() => { const selection = { period, ...(customRange ? { customRange: { ...customRange } } : {}), day: now }; proGate.requirePro(() => onOpenReports(selection)); }} style={styles.reportsRow}>
        <Feather name="bar-chart-2" size={18} color={theme.colors.primary} /><Text style={styles.reportsText}>Reports</Text>{pro.status === 'free' ? <TerminalProBadge /> : null}<Feather name="chevron-right" size={18} color={theme.colors.muted} />
      </TouchableOpacity> : null}
      </> : null}
      <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{sectionTitle}</Text>{query.trim() ? null : summary ? <Text style={styles.sectionCount}>{summary.activityCount}</Text> : <View accessibilityLabel={loading ? 'Loading activity count' : 'Activity count unavailable'} style={styles.skeletonSectionCount} />}</View>
    </> : null}
  </>;

  if (refundOpen && detail && isPaid(detail) && refundsReady) return <TerminalRefundScreen sale={detail} attempts={refundState.attempts} onClose={() => setRefundOpen(false)} visible={visible} />;

  if (detailSale && !detail) return <View style={styles.root}><TerminalSheetHeader title="Sale details" closeLabel="Close sale details" onClose={close} /><View style={styles.empty}><Text style={styles.emptyTitle}>Sale unavailable</Text><Text style={styles.emptyBody}>Close this sheet and try opening the sale again.</Text></View></View>;

  return <><View pointerEvents={proGate.isOpen ? 'none' : 'auto'} style={styles.root}>

    <TerminalSheetHeader title={detail ? 'Sale details' : 'Sales'} closeLabel={detailSale ? "Close sale details" : "Close sales"} onClose={close} disabled={proGate.isOpen} leading={!detail ? <GlassIconButton accessibilityLabel={periods.find(item => item.value === period)!.exportLabel} disabled={exporting || !visible || !headerEnabled} busy={exporting} onPress={() => { void exportSales(); }} visualSize={40} align="flex-start">
        {exporting ? <ActivityIndicator size="small" color={theme.colors.bitcoin} /> : <Feather name="download" size={19} color={theme.colors.primary} />}
    </GlassIconButton> : undefined} />
    {detail ? <ScrollView style={styles.scroll} scrollEventThrottle={16} contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false} contentContainerStyle={[styles.detailContent, { paddingBottom: insets.bottom + 28 }]} showsVerticalScrollIndicator={false}>
      {header}
      <View style={styles.detailCard}>
        <View style={styles.detailStatus}><View style={[styles.statusDot, isPaid(detail) && styles.paidDot]} /><Text allowFontScaling maxFontSizeMultiplier={2} style={[styles.statusText, isPaid(detail) && styles.paidText]}>{statusFor(detail, now).label}</Text></View>
        <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.detailAmount} adjustsFontSizeToFit numberOfLines={1}>{displayAmount(detail.request)}</Text>
        {detail.request.fiat || detail.request.inputUnit === 'BTC' ? <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.detailSats}>{formatTerminalSats(detail.request.amountSats)} sats</Text> : null}
      </View>
      {detail.request.basket ? <View style={styles.itemsDetail}>
        <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.fieldLabel}>ITEMS</Text>
        {detail.request.basket.lines.map(line => <View key={line.itemId} style={[styles.itemsDetailRow, stackItemPrices && styles.itemsDetailRowStacked]}>
          <Text allowFontScaling maxFontSizeMultiplier={2} style={[styles.itemsDetailName, stackItemPrices && styles.itemsDetailNameStacked]}>{line.name} × {line.quantity}</Text>
          <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.itemsDetailPrice}>{formatTerminalBasketAmount(line.total, detail.request.basket!.unit)}</Text>
        </View>)}
        <View style={[styles.itemsDetailRow, stackItemPrices && styles.itemsDetailRowStacked]}><Text allowFontScaling maxFontSizeMultiplier={2} style={[styles.itemsDetailName, stackItemPrices && styles.itemsDetailNameStacked]}>Total</Text><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.itemsDetailPrice}>{formatTerminalBasketAmount(detail.request.basket.total, detail.request.basket.unit)}</Text></View>
      </View> : null}
      <View style={styles.detailsList}>
        <DetailField label="CREATED" value={formatLongDate(detail.request.createdAt)} styles={styles} />
        {detail.receivedAt ? <DetailField label="VERIFIED" value={formatLongDate(detail.receivedAt)} styles={styles} /> : null}
        <DetailField label="EXPIRES" value={formatLongDate(detail.request.expiresAt)} styles={styles} />
        {detail.paymentId ? <DetailField label="PAYMENT ID" value={detail.paymentId} styles={styles} selectable /> : null}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Lightning invoice" accessibilityState={{ expanded: expandedInvoiceKey === detailKey }} onPress={() => setExpandedInvoiceKey(value => value === detailKey ? null : detailKey)} style={styles.disclosureRow}><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.fieldLabel}>INVOICE</Text><Feather name={expandedInvoiceKey === detailKey ? 'chevron-up' : 'chevron-down'} size={18} color={theme.colors.muted} /></TouchableOpacity>
        {expandedInvoiceKey === detailKey ? <Text allowFontScaling maxFontSizeMultiplier={2} selectable style={styles.fieldValue}>{detail.request.invoice}</Text> : null}
        {canShowQr ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Invoice QR code" accessibilityState={{ expanded: showingQr, busy: checking, disabled: checking }} disabled={checking} style={styles.disclosureRow} onPress={() => { if (showingQr) setQrKey(null); else void checkPayment(true); }}>
          <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.fieldLabel}>QR CODE</Text>
          <Feather name={showingQr ? 'chevron-up' : 'chevron-down'} size={18} color={theme.colors.muted} />
        </TouchableOpacity> : null}
        {showingQr ? <View style={styles.qrContent}><View accessible accessibilityLabel="Original Lightning invoice QR" style={walletQRCardStyle(theme, isDark)}>
          <WalletQRCode value={detail.request.invoice.toUpperCase()} />
        </View></View> : null}
      </View>
      {isPaid(detail) ? <View style={styles.checkArea}>
        {refundState.scope === scope && refundState.error ? <><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.checkError}>Refund records unavailable.</Text><TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry refund records" onPress={() => { void refreshRefunds(); }} style={styles.secondaryButton}><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.secondaryText}>Retry</Text></TouchableOpacity></> : null}
        {refundsLoaded && refundRemaining === null ? <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.checkError}>Refund records need attention. Refund and receipt are unavailable.</Text> : null}
        {refundsReady ? <>
          {refunds.length ? <View style={styles.refundSummary}><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.fieldLabel}>REFUNDS</Text>{refunds.map(attempt => <Text key={attempt.id} style={styles.refundSummaryLine}>{formatTerminalSats(attempt.amountSats)} sats · {attempt.status === 'complete' ? 'Sent' : attempt.status === 'failed' ? 'Failed' : attempt.status === 'pending' ? 'Pending' : 'Outcome uncertain'}</Text>)}<Text allowFontScaling maxFontSizeMultiplier={2} style={styles.refundRemaining}>Refunded: {formatBigSats(completedRefund)}</Text>{reservedRefund > 0n ? <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.refundRemaining}>Reserved: {formatBigSats(reservedRefund)}</Text> : null}<Text allowFontScaling maxFontSizeMultiplier={2} style={styles.refundRemaining}>Remaining: {formatTerminalSats(refundRemaining)} sats</Text></View> : null}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Share PDF receipt" accessibilityState={{ disabled: sharingReceipt || !visible, busy: sharingReceipt }} disabled={sharingReceipt || !visible} onPress={() => { void shareReceipt('pdf'); }} style={styles.checkButton}>{sharingReceipt ? <ActivityIndicator size="small" color={theme.colors.bitcoin} /> : <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.checkText}>Share PDF receipt</Text>}</TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Share text receipt" disabled={sharingReceipt || !visible} accessibilityState={{ disabled: sharingReceipt || !visible }} onPress={() => { void shareReceipt('text'); }} style={styles.secondaryButton}><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.secondaryText}>Share text receipt</Text></TouchableOpacity>
          {detail.restored ? <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.checkError}>Restored record. Refund from the original device; this backup may omit later refunds.</Text> : <TouchableOpacity accessibilityRole="button" accessibilityLabel="Refund sale" onPress={() => setRefundOpen(true)} style={styles.secondaryButton}><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.secondaryText}>Refund</Text></TouchableOpacity>}
        </> : refundState.scope !== scope || refundState.loading ? <Text allowFontScaling maxFontSizeMultiplier={2} style={styles.checkError}>Loading refund records…</Text> : null}
      </View> : null}
      {!isPaid(detail) ? <View style={styles.checkArea}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Check payment" disabled={checking} style={styles.checkButton} accessibilityState={{ busy: checking, disabled: checking }} onPress={() => { void checkPayment(); }}><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.checkText}>Check payment</Text></TouchableOpacity>
      </View> : null}
    </ScrollView> : <FlatList
      style={styles.scroll}

      scrollEventThrottle={16}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      data={error || searchPending ? [] : shown}
      keyExtractor={item => item.request.id}
      ListHeaderComponent={header}
      ListHeaderComponentStyle={{ backgroundColor: theme.colors.background }}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 28 }]}
      refreshControl={<RefreshControl refreshing={state.identity === loadIdentity && state.refreshing} onRefresh={() => { ++pendingPeriodGeneration.current; setPendingPeriod(null); periodCache.current.clear(); void refresh(true, true); }} tintColor={theme.colors.bitcoin} colors={[theme.colors.bitcoin]} />}
      onEndReached={() => { if (!searchPending) void loadNextPage(); }}
      onEndReachedThreshold={0.35}
      renderItem={({ item }) => {
        const status = statusFor(item, now);
        return <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${displayAmount(item.request)}, ${status.label}, ${formatLongDate(saleTime(item))}`} style={styles.saleRow} onPress={() => { if (onOpenSale) { onOpenSale(item); return; } ++checkEpoch.current; checkBusy.current = false; setDetailState({ key: `${scope}:${item.request.id}`, sale: item }); setSelected({ scope, id: item.request.id }); }}>
          <View style={[styles.rowIcon, status.tone === 'paid' && styles.paidRowIcon]}><Feather name={status.tone === 'paid' ? 'check' : 'clock'} size={18} color={status.tone === 'paid' ? theme.colors.bitcoin : theme.colors.muted} /></View>
          <View style={styles.rowMiddle}><Text style={styles.rowAmount} numberOfLines={1}>{displayAmount(item.request)}</Text><Text style={styles.rowMeta}>{!query.trim() && period === 'today' ? formatTime(saleTime(item)) : `${formatDate(saleTime(item))} · ${formatTime(saleTime(item))}`}</Text></View>
          <View style={styles.rowEnd}><Text style={[styles.rowStatus, status.tone === 'paid' && styles.paidText]}>{status.label}</Text><Feather name="chevron-right" size={17} color={theme.colors.muted} /></View>
        </TouchableOpacity>;
      }}
      ListEmptyComponent={<View style={styles.empty}>
        {searchPending || (filter && loading) ? <ActivityIndicator accessibilityLabel="Searching sales" size="small" color={theme.colors.bitcoin} />
          : error ? <><Feather name="alert-circle" size={27} color={theme.colors.muted} /><Text style={styles.emptyTitle}>Sales unavailable</Text><Text style={styles.emptyBody}>Couldn’t load saved sales. Try again.</Text><TouchableOpacity accessibilityRole="button" onPress={() => { void refresh(); }} style={styles.retry}><Text style={styles.retryText}>Retry</Text></TouchableOpacity></>
          : loading ? null
            : filter ? <Text style={styles.emptyTitle}>No matching sales</Text>
            : <><Feather name="shopping-bag" size={27} color={theme.colors.muted} /><Text style={styles.emptyTitle}>{period === 'today' ? 'No sales today' : period === 'all' ? 'No sales yet' : 'No sales in this period'}</Text><Text style={styles.emptyBody}>{period === 'today' ? 'New payment requests will appear here.' : period === 'all' ? 'Payment requests from this wallet will appear here.' : 'Payment requests in this period will appear here.'}</Text></>}
      </View>}
      ListFooterComponent={searchPending ? null : state.identity === loadIdentity && state.pageLoading
        ? <View style={styles.pageFooter}><ActivityIndicator size="small" color={theme.colors.bitcoin} /></View>
        : state.identity === loadIdentity && state.pageError
          ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry loading more sales" onPress={() => { void loadNextPage(); }} style={styles.pageFooter}><Feather name="refresh-cw" size={18} color={theme.colors.bitcoin} /></TouchableOpacity>
          : null}
      showsVerticalScrollIndicator={false}
    />}
    {notice.pill}
  </View>{proGate.proSheet}</>;
}

function DetailField({ label, value, styles, selectable = false }: { label: string; value: string; styles: ReturnType<typeof makeStyles>; selectable?: boolean }) {
  return <View style={styles.detailField}><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.fieldLabel}>{label}</Text><Text allowFontScaling maxFontSizeMultiplier={2} style={styles.fieldValue} selectable={selectable}>{value}</Text></View>;
}

function makeStyles(colors: { background: string; primary: string; inversePrimary: string; surface: string; border: string; muted: string; bitcoin: string }) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    scroll: { flex: 1, minHeight: 0 },
    exportError: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 12, marginHorizontal: 24, marginTop: 12 },
    reportsRow: { minHeight: 52, marginHorizontal: 24, marginTop: 16, paddingHorizontal: 16, gap: 12, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 8, backgroundColor: colors.surface },
    reportsText: { flex: 1, color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 14 },
    summary: { minHeight: 216, marginHorizontal: 24, marginTop: 26, padding: 22, borderRadius: 18, backgroundColor: colors.surface },
    summaryLabel: { color: colors.muted, fontFamily: 'SpaceMono-Bold', fontSize: 10, letterSpacing: 1.5 },
    paidCount: { color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 48, lineHeight: 64, marginTop: 3 },
    summaryRule: { height: 1, backgroundColor: colors.border, marginTop: 10, marginBottom: 12 },
    totalRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingVertical: 4, gap: 12 },
    totalLabel: { color: colors.muted, fontFamily: 'SpaceMono-Bold', fontSize: 11, lineHeight: 18 },
    totalAmount: { color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 16, lineHeight: 24, flexShrink: 1, textAlign: 'right' },
    refundedRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.border, marginTop: 12, paddingTop: 12, gap: 12 },
    noTotals: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 12, lineHeight: 24, paddingVertical: 4 },
    summaryNote: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 10, marginTop: 12 },
    skeletonCount: { width: 82, height: 64, borderRadius: 8, backgroundColor: colors.muted, opacity: 0.18, marginTop: 3 },
    skeletonLabel: { width: 48, height: 18, borderRadius: 5, backgroundColor: colors.muted, opacity: 0.18 },
    skeletonAmount: { width: 88, height: 24, borderRadius: 6, backgroundColor: colors.muted, opacity: 0.18 },
    skeletonSectionCount: { width: 24, height: 11, borderRadius: 5, backgroundColor: colors.muted, opacity: 0.18 },
    sectionHeading: { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: 24, marginTop: 35, marginBottom: 9 },
    sectionTitle: { color: colors.muted, fontFamily: 'SpaceMono-Bold', fontSize: 10, letterSpacing: 1.5 },
    sectionCount: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 11 },
    listContent: { paddingTop: 24 },
    saleRow: { minHeight: 82, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.border },
    rowIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', marginRight: 15 },
    paidRowIcon: { backgroundColor: colors.bitcoin + '20' },
    rowMiddle: { flex: 1, minWidth: 0 },
    rowAmount: { color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 15 },
    rowMeta: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 11, marginTop: 5 },
    rowEnd: { flexDirection: 'row', alignItems: 'center', gap: 7, marginLeft: 8 },
    rowStatus: { color: colors.muted, fontFamily: 'SpaceMono-Bold', fontSize: 11 },
    paidText: { color: colors.bitcoin },
    empty: { alignItems: 'center', paddingHorizontal: 28, paddingTop: 38 },
    emptyTitle: { color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 16, marginTop: 12, textAlign: 'center' },
    emptyBody: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 12, lineHeight: 19, marginTop: 8, textAlign: 'center' },
    retry: { marginTop: 20, paddingHorizontal: 24, minHeight: 42, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: colors.border },
    retryText: { color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 12 },
    pageFooter: { minHeight: 54, alignItems: 'center', justifyContent: 'center' },
    detailContent: { paddingTop: 20, paddingBottom: 28 },
    detailCard: { marginHorizontal: 24, padding: 24, backgroundColor: colors.surface, borderRadius: 18 },
    detailStatus: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    statusDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.muted },
    paidDot: { backgroundColor: colors.bitcoin },
    statusText: { color: colors.muted, fontFamily: 'SpaceMono-Bold', fontSize: 12 },
    detailAmount: { color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 31, marginTop: 22 },
    detailSats: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 12, marginTop: 8 },
    itemsDetail: { marginHorizontal: 24, marginTop: 24, padding: 18, borderRadius: 12, backgroundColor: colors.surface },
    itemsDetailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 12 },
    itemsDetailRowStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
    itemsDetailNameStacked: { flex: 0 },
    itemsDetailName: { color: colors.primary, fontSize: 13, flex: 1 },
    itemsDetailPrice: { color: colors.primary, fontFamily: 'SpaceMono-Regular', fontSize: 12, textAlign: 'right', flexShrink: 1 },
    detailsList: { marginHorizontal: 24, marginTop: 24 },
    detailField: { paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: colors.border },
    disclosureRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    qrContent: { alignItems: 'center', paddingTop: 16, paddingBottom: 12 },
    fieldLabel: { color: colors.muted, fontFamily: 'SpaceMono-Bold', fontSize: 10, letterSpacing: 1.2 },
    fieldValue: { color: colors.primary, fontFamily: 'SpaceMono-Regular', fontSize: 12, lineHeight: 20, marginTop: 9 },
    checkArea: { gap: 12, marginHorizontal: 24, marginTop: 24, alignItems: 'center' },
    checkError: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 12, lineHeight: 19, textAlign: 'center', marginBottom: 12 },
    checkButton: { backgroundColor: colors.primary, borderRadius: 8, minHeight: 52, width: '100%', alignItems: 'center', justifyContent: 'center' },
    checkText: { color: colors.inversePrimary, fontFamily: 'SpaceMono-Bold', fontSize: 14, textAlign: 'center' },
    secondaryButton: { borderColor: colors.border, borderWidth: 1, borderRadius: 8, minHeight: 48, width: '100%', alignItems: 'center', justifyContent: 'center' },
    secondaryText: { color: colors.primary, fontFamily: 'SpaceMono-Bold', fontSize: 12, textAlign: 'center' },
    refundSummary: { alignSelf: 'stretch', marginBottom: 22 },
    refundSummaryLine: { color: colors.primary, fontFamily: 'SpaceMono-Regular', fontSize: 12, marginTop: 9 },
    refundRemaining: { color: colors.muted, fontFamily: 'SpaceMono-Regular', fontSize: 12, marginTop: 12 },
  });
}
