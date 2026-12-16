import type { Transaction } from '../types';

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
