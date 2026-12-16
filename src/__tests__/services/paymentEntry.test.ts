import { formatEntry, parseBolt11Amount, parsePaymentEntry, parseSats } from '../../services/paymentEntry';

it.each([0, 1, 21, 10000000, 50000, 100000001, 2099999999999999, 2100000000000000])('round trips %i sats exactly', sats => {
    expect(parseSats(formatEntry(sats, 'BTC'), 'BTC')).toBe(sats);
    expect(parseSats(formatEntry(sats, 'sats'), 'sats')).toBe(sats);
});
it('supports local decimal commas without truncating invalid precision', () => {
    expect(parseSats(',0005', 'BTC')).toBe(50000);
    expect(parseSats('1.000000001', 'BTC')).toBeNull();
    expect(parseSats('1.5', 'sats')).toBeNull();
    expect(parseSats('1e4', 'sats')).toBeNull();
    expect(parseSats('21000000.00000001', 'BTC')).toBeNull();
    expect(parseBolt11Amount('LNBC10000P1xyz')).toBe(1);
    expect(parseBolt11Amount('lnbc10n1xyz')).toBe(1);
});
it('keeps the selected payment method when both options are present', () => {
    const uri = 'BITCOIN:address?label=Store&AMOUNT=0.0005&lightning=lnbc500u1xyz';
    expect(parsePaymentEntry(uri, 'onchain')).toEqual({ recipient: 'address', sats: 50000 });
    expect(parsePaymentEntry(uri, 'lightning')).toEqual({ recipient: 'lnbc500u1xyz' });
});
it.each(['amount=0.1&Amount=1', 'amount=1e2', 'amount=1,2', 'amount=0.000000001', 'req-extra=1',
    'amount=0.1&lightning=lnbc1xyz', 'amount=0.1&lightning=lnbc5u1xyz', 'lightning=%GG', 'amount=-1'])(
    'rejects ambiguous requests with %s', query => {
        expect(() => parsePaymentEntry('bitcoin:address?' + query, 'onchain')).toThrow();
    }
);
