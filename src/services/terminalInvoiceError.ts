// UniFFI errors can put the provider's explanation in an inner tuple while
// Error.message only contains the SDK variant name.
export function terminalInvoiceErrorMessage(failure: unknown): string {
  const err = failure as { message?: unknown; inner?: unknown; tag?: unknown } | null;
  const details = [failure, err?.tag, err?.message, ...(Array.isArray(err?.inner) ? err.inner : [])]
    .filter((value): value is string => typeof value === 'string').join(' ');
  if (/amount.{0,90}(?:too (?:large|high)|exceed|above|maximum|out of range|must be (?:less|below|at most))|(?:maximum|max allowed|too large).{0,40}amount|overflow|outside.{0,20}range/i.test(details)) {
    return 'This amount is too large for a Lightning invoice. Enter a smaller amount.';
  }
  if (/time[ -]?out|timed out|offline|NetworkError|network unavailable|not connected/i.test(details)) {
    return 'Couldn’t reach Lightning. Check your connection and try again.';
  }
  return 'Couldn’t generate this Lightning invoice. Try a smaller amount or try again later.';
}
