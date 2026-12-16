import AsyncStorage from '@react-native-async-storage/async-storage';
import { getTerminalDatabase, setTerminalDatabaseForTests, transactTerminalDatabase } from '../../services/terminalDatabase';
import { DEFAULT_TERMINAL_RECEIPT_BRANDING, readTerminalReceiptBrandingInDatabase,
  TERMINAL_RECEIPT_BRANDING_KEY, writeTerminalReceiptBrandingInDatabase } from '../../services/terminalReceiptBranding';
import { readTerminalReceiptTemplatesInDatabase, writeTerminalReceiptTemplatesInDatabase } from '../../services/terminalReceiptTemplates';
import { failNextTerminalSqliteWrite, resetTerminalSqlite } from '../helpers/terminalSqlite';

jest.mock('uuid', () => ({ v4: jest.fn(() => '00000000-0000-4000-8000-000000000001') }));

const wallet = 'preferences-atomic';
const branding = { name: 'Coffee', contact: 'coffee@example.com', footer: 'Thanks' };
const template = { id: '00000000-0000-4000-8000-000000000001', name: 'Cafe', branding };

beforeEach(async () => {
  await resetTerminalSqlite();
  jest.clearAllMocks();
});

it('rolls back both preferences when the final write fails in a shared transaction', async () => {
  await expect(transactTerminalDatabase(async db => {
    await writeTerminalReceiptBrandingInDatabase(db, wallet, 'mainnet', branding);
    failNextTerminalSqliteWrite();
    await writeTerminalReceiptTemplatesInDatabase(db, wallet, 'mainnet', [template]);
  })).rejects.toThrow('storage full');
  const db = await getTerminalDatabase();
  expect((await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) AS count FROM terminal_preferences WHERE wallet_id=?', [wallet]))?.count).toBe(0);
});

it('validates legacy data before migration and records an empty row only after a valid read', async () => {
  const key = `${TERMINAL_RECEIPT_BRANDING_KEY}:mainnet:${wallet}`;
  await AsyncStorage.setItem(key, '{broken');
  await expect(transactTerminalDatabase(db => readTerminalReceiptBrandingInDatabase(db, wallet, 'mainnet'))).rejects.toThrow('unreadable');
  const db = await getTerminalDatabase();
  expect(await db.getFirstAsync('SELECT payload FROM terminal_preferences WHERE wallet_id=?', [wallet])).toBeNull();
  await AsyncStorage.removeItem(key);
  expect(await transactTerminalDatabase(db => readTerminalReceiptBrandingInDatabase(db, wallet, 'mainnet')))
    .toEqual(DEFAULT_TERMINAL_RECEIPT_BRANDING);
  expect(await db.getFirstAsync<{ payload: string | null }>(
    'SELECT payload FROM terminal_preferences WHERE wallet_id=?', [wallet])).toEqual({ payload: null });
  await AsyncStorage.setItem(key, JSON.stringify({ version: 1, walletId: wallet, network: 'mainnet', branding }));
  expect(await transactTerminalDatabase(db => readTerminalReceiptBrandingInDatabase(db, wallet, 'mainnet')))
    .toEqual(DEFAULT_TERMINAL_RECEIPT_BRANDING);
});

it('writes and reads both kinds directly inside a caller transaction', async () => {
  await transactTerminalDatabase(async db => {
    await writeTerminalReceiptBrandingInDatabase(db, wallet, 'mainnet', branding);
    await writeTerminalReceiptTemplatesInDatabase(db, wallet, 'mainnet', [template]);
    expect(await readTerminalReceiptBrandingInDatabase(db, wallet, 'mainnet')).toEqual(branding);
    expect(await readTerminalReceiptTemplatesInDatabase(db, wallet, 'mainnet')).toEqual([template]);
  });
});

it('retires old shortcuts on upgrade while preserving receipt settings and unrelated keys', async () => {
  const db = await getTerminalDatabase();
  const oldKey = '@terminalReportPresets:v1:mainnet:shop';
  await AsyncStorage.setItem(oldKey, '[]');
  await AsyncStorage.setItem('other-setting', 'keep');
  await db.execAsync(`
    PRAGMA user_version = 0;
    DROP TABLE terminal_preferences;
    CREATE TABLE terminal_preferences (
      wallet_id TEXT, network TEXT, kind TEXT, payload TEXT,
      PRIMARY KEY(wallet_id, network, kind)
    );
    INSERT INTO terminal_preferences VALUES ('shop','testnet','reports','[]');
    INSERT INTO terminal_preferences VALUES ('shop','mainnet','receipt','keep');
  `);
  await setTerminalDatabaseForTests(null);
  const reopened = await getTerminalDatabase();
  expect(await reopened.getAllAsync('SELECT kind, payload FROM terminal_preferences')).toEqual([
    { kind: 'receipt', payload: 'keep' },
  ]);
  expect(await AsyncStorage.getItem(oldKey)).toBeNull();
  expect(await AsyncStorage.getItem('other-setting')).toBe('keep');
  expect(await reopened.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 1 });
  await reopened.execAsync('DROP TABLE terminal_preferences');
  await setTerminalDatabaseForTests(null);
  await getTerminalDatabase();
});
