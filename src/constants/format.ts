import type { LightningTransaction, Transaction } from '../types';

export const formatBitcoinAddressShort = (address: string, opts?: { head?: number; tail?: number; separator?: string }) => {
  const head = opts?.head ?? 6;
  const tail = opts?.tail ?? 6;
  const separator = opts?.separator ?? '...';

  if (!address) return address;

  const minLengthToShorten = head + tail + separator.length + 1;
  if (address.length < minLengthToShorten) return address;

  return `${address.substring(0, head)}${separator}${address.substring(address.length - tail)}`;
};

// Identical addresses can occur more than once in an input or output list.
export function transactionCounterparty(tx: Transaction, own: ReadonlySet<string>): string {
  const values = tx.type === 'send'
    ? tx.vout?.map(output => output.scriptpubkey_address)
    : tx.vin?.map(input => input.prevout?.scriptpubkey_address);
  if (!values?.length || values.some(value => !value || value === 'Unknown' || value === 'unknown_script')) return 'Unknown';
  const external = [...new Set(values.filter(value => !own.has(value)))];
  if (external.length > 1) return 'Multiple addresses';
  return external[0] ?? 'Unknown';
}

const btc = new Intl.NumberFormat('en-US', { minimumFractionDigits: 8, maximumFractionDigits: 8 });
export const formatWalletBtc = (sats: number) => btc.format(sats / 100000000).replace(/,/g, ' ');

export function transactionDisplay(tx: Transaction | LightningTransaction) {
  const lightning = 'paymentHash' in tx;
  const status = lightning
    ? tx.status === 'complete' ? 'Completed' : tx.status === 'failed' ? 'Failed' : 'Pending'
    : tx.status?.confirmed ? 'Confirmed' : 'Pending';
  const timestamp = lightning ? tx.paymentTime : tx.status?.block_time;
  const sats = lightning ? Math.floor(tx.amountMsat / 1000) : tx.amount;
  return {
    status,
    date: timestamp ? new Date(timestamp * 1000).toLocaleString() : status === 'Pending' ? 'Pending confirmation' : 'Unknown',
    amount: `${tx.type === 'send' ? '-' : '+'} ${formatWalletBtc(sats)}`,
    description: lightning ? tx.description || 'Lightning payment' : undefined,
  };
}
