import { AppState } from 'react-native';
import NfcManager, { NfcTech, Ndef } from 'react-native-nfc-manager';

let nfcManagerStarted = false;
let is_scanning = false;

export const get_is_nfc_scanning = () => is_scanning;

export class NfcCancelledError extends Error {
  constructor() {
    super('NFC scan cancelled');
    this.name = 'NfcCancelledError';
  }
}

export class NfcUnsupportedError extends Error {
  constructor() {
    super('NFC is not supported on this device');
    this.name = 'NfcUnsupportedError';
  }
}

const ensureNfcStarted = async () => {
  if (!nfcManagerStarted) {
    const supported = await NfcManager.isSupported();
    if (!supported) {
      throw new NfcUnsupportedError();
    }
    await NfcManager.start();
    nfcManagerStarted = true;
  }
};

const bytesToString = (bytes: number[]): string => {
  return bytes.map(b => String.fromCharCode(b)).join('');
};

export const scanLightningInvoice = async (): Promise<string> => {

  is_scanning = true;

  try {
    await ensureNfcStarted();

    await NfcManager.requestTechnology(NfcTech.IsoDep);

    // 1. Select NDEF Tag Application (AID: D2760000850101)
    await NfcManager.isoDepHandler.transceive([
      0x00, 0xA4, 0x04, 0x00, 0x07, 0xD2, 0x76, 0x00, 0x00, 0x85, 0x01, 0x01, 0x00
    ]);

    // 2. Select NDEF File (File ID: E104)
    await NfcManager.isoDepHandler.transceive([
      0x00, 0xA4, 0x00, 0x00, 0x02, 0xE1, 0x04, 0x00
    ]);

    // 3. Read File Length (Read 2 bytes starting from offset 0)
    const readLengthResp = await NfcManager.isoDepHandler.transceive([
      0x00, 0xB0, 0x00, 0x00, 0x02
    ]);

    if (readLengthResp.length < 4 || readLengthResp[readLengthResp.length - 2] !== 0x90) {
      throw new Error("Failed to read NDEF file length from smart card.");
    }

    const ndefLength = (readLengthResp[0] << 8) + readLengthResp[1];

    if (ndefLength <= 0) {
      throw new Error("Nothing found. The tag was read but had no payment data on it.");
    }

    // 4. Read Full NDEF File Content (chunked — file may exceed the 255-byte
    // single-READ-BINARY limit, and the offset must be split across P1/P2)
    const CHUNK_SIZE = 0xF0; // 240 bytes per read, safely under the APDU limit
    const contentBytes: number[] = [];
    let bytesRead = 0;

    while (bytesRead < ndefLength) {
      const remaining = ndefLength - bytesRead;
      const readSize = Math.min(CHUNK_SIZE, remaining);

      // Data starts at file offset 2 (the first 2 bytes are the NLEN header)
      const absoluteOffset = 2 + bytesRead;
      const offsetHi = (absoluteOffset >> 8) & 0xFF;
      const offsetLo = absoluteOffset & 0xFF;

      const chunkResp = await NfcManager.isoDepHandler.transceive([
        0x00, 0xB0, offsetHi, offsetLo, readSize
      ]);

      if (chunkResp.length < 2 || chunkResp[chunkResp.length - 2] !== 0x90) {
        throw new Error("Failed to read NDEF content chunk from smart card.");
      }

      const chunkData = chunkResp.slice(0, chunkResp.length - 2); // strip 90 00 status
      contentBytes.push(...chunkData);
      bytesRead += chunkData.length;
    }

    const ndefMessage = Ndef.decodeMessage(contentBytes);

    if (!ndefMessage || ndefMessage.length === 0) {
      throw new Error("Nothing found. The tag was read but had no payment data on it.");
    }

    const ndefRecord = ndefMessage[0];
    const recordPayload = ndefRecord.payload as number[];
    const payloadUint8 = new Uint8Array(recordPayload);

    let payloadStr = '';
    const recordType = ndefRecord.type as number[];
    const typeStr = String.fromCharCode(...recordType);

    if (typeStr === 'U') {
      payloadStr = Ndef.uri.decodePayload(payloadUint8);
    } else if (typeStr === 'T') {
      payloadStr = Ndef.text.decodePayload(payloadUint8);
    } else {
      payloadStr = bytesToString(recordPayload);
    }

    let cleanInvoice = payloadStr.trim();

    // Check if it's wrapped in a BIP21 URI with a lightning parameter
    const lightningParamMatch = cleanInvoice.match(/[?&]lightning=([^&]+)/i);
    if (lightningParamMatch && lightningParamMatch[1]) {
      cleanInvoice = decodeURIComponent(lightningParamMatch[1]);
    } else {
      // Scan using a regex for BOLT11/BOLT12 signatures or LNURL formats
      const boltMatch = cleanInvoice.match(/(ln(bc|tb|rt)[0-9a-z]+|lnurl1[0-9a-z]+)/i);
      if (boltMatch) {
        cleanInvoice = boltMatch[0];
      } else {
        // Fallback cleanup if neither matched (Safe for Lightning Addresses)
        cleanInvoice = cleanInvoice
          .replace(/^bitcoin:\??/i, '')
          .replace(/^lightning:/i, '')
          .trim();
      }
    }

    if (cleanInvoice) {
      return cleanInvoice;
    } else {
      throw new Error("Nothing found. The tag was read but had no payment data on it.");
    }

  } catch (ex: any) {
    if (ex.toString() === 'Error' || ex.message === 'cancelled') {
      throw new NfcCancelledError();
    }
    throw ex;
  } finally {
    NfcManager.cancelTechnologyRequest();
  }
};

export const finish_nfc_scanning = (force: boolean = false) => {
  if (force || AppState.currentState === 'active') {
    is_scanning = false;
  }
};
