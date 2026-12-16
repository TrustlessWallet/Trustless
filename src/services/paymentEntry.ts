type Unit = 'BTC' | 'sats';

// Convert decimal digits once, without rounding through a floating-point BTC value.
export function parseSats(text: string, unit: Unit): number | null {
    const value = text.trim().replace(',', '.');
    const valid = unit === 'BTC' ? /^(?:\d+(?:\.\d{0,8})?|\.\d{1,8})$/ : /^\d+$/;
    if (!valid.test(value)) return null;
    const [whole, fraction = ''] = value.split('.');
    const sats = Number(unit === 'BTC' ? whole + fraction.padEnd(8, '0') : whole);
    return Number.isSafeInteger(sats) && sats <= 2100000000000000 ? sats : null;
}

export function formatEntry(sats: number, unit: Unit): string {
    if (unit === 'sats') return String(sats);
    const digits = String(sats).padStart(9, '0');
    const fraction = digits.slice(-8).replace(/0+$/, '');
    return digits.slice(0, -8) + (fraction ? '.' + fraction : '');
}

// Read the invoice amount for display and URI consistency checks. The SDK
// remains responsible for validating the complete invoice before payment.
export function parseBolt11Amount(invoice: string): number | null {
    const match = /^(?:lightning:)?(?:lnbcrt|lntb|lnbc)(\d+)([munp]?)1/i.exec(invoice.trim());
    if (!match) return null;
    const scale: Record<string, number> = { '': 8, m: 5, u: 2, n: -1, p: -4 };
    const places = scale[match[2].toLowerCase()];
    const digits = match[1];
    if (places < 0 && !/^0+$/.test(digits.slice(places))) return null;
    return parseSats(places < 0 ? digits.slice(0, places) : digits + '0'.repeat(places), 'sats');
}

function decode(value: string) {
    try { return decodeURIComponent(value); }
    catch { throw new Error('Invalid payment request encoding.'); }
}

export function parsePaymentEntry(raw: string, mode: 'onchain' | 'lightning'): { recipient: string; sats?: number } {
    const value = raw.trim();
    if (!/^bitcoin:/i.test(value)) {
        if (mode === 'onchain' && /^(lightning:|lnbc|lntb|lnurl)/i.test(value)) {
            throw new Error('Open Lightning to pay this request.');
        }
        return { recipient: mode === 'lightning' ? value.replace(/^lightning:/i, '').trim() : value };
    }
    const [address, query = '', ...extra] = value.slice(8).split('?');
    if (extra.length || value.includes('#')) throw new Error('Invalid Bitcoin payment request.');
    const fields = new Map<string, string>();
    for (const pair of query.split('&')) {
        const separator = pair.indexOf('=');
        const key = decode(separator < 0 ? pair : pair.slice(0, separator)).toLowerCase();
        if (key.startsWith('req-')) throw new Error('This request requires an unsupported payment option.');
        if (key !== 'amount' && key !== 'lightning') continue;
        if (separator < 0 || fields.has(key)) throw new Error('Invalid or duplicate payment field.');
        fields.set(key, decode(pair.slice(separator + 1)));
    }
    const amount = fields.get('amount');
    let sats: number | undefined;
    if (amount !== undefined) {
        const parsed = /^\d+(?:\.\d{1,8})?$/.test(amount) ? parseSats(amount, 'BTC') : null;
        if (!parsed) throw new Error('Invalid Bitcoin request amount.');
        sats = parsed;
    }
    const invoice = fields.get('lightning');
    if (invoice !== undefined) {
        if (!/^(?:lnbcrt|lntb|lnbc)(?:\d+[munp]?)?1[a-z0-9]+$/i.test(invoice)) throw new Error('Invalid Lightning invoice.');
        if (sats !== undefined && parseBolt11Amount(invoice) !== sats) {
            throw new Error('The Lightning and Bitcoin amounts don’t match. Ask for a new request.');
        }
    }
    if (mode === 'lightning') {
        if (!invoice) throw new Error('Open the on-chain wallet to pay this request.');
        return { recipient: invoice };
    }
    if (!address) throw new Error(invoice ? 'Open Lightning to pay this request.' : 'Missing Bitcoin address.');
    return { recipient: address, sats };
}
