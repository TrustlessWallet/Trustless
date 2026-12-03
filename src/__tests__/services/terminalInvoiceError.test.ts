import { terminalInvoiceErrorMessage } from '../../services/terminalInvoiceError';

it('recognizes an amount rejection inside the SDK error tuple', () => {
  expect(terminalInvoiceErrorMessage({ tag: 'SparkError', inner: ['Invoice amount is above the maximum'] })).toMatch(/too large/);
});

it('keeps network errors distinct from oversized amounts', () => {
  expect(terminalInvoiceErrorMessage({ tag: 'NetworkError', inner: ['failed to connect'] })).toMatch(/connection/);
});

it('gives an actionable fallback for opaque SDK errors', () => {
  expect(terminalInvoiceErrorMessage(new Error('SdkError.SparkError'))).toBe('Couldn’t generate this Lightning invoice. Try a smaller amount or try again later.');
});
