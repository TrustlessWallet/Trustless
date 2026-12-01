import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FS from 'expo-file-system/legacy';
import type { MapSnapshot } from './btcmap';

const slotKey = '@btcMapSnapshot:v1';
let current: Promise<MapSnapshot | null> | undefined;
const path = (slot: string) => `${FS.cacheDirectory}btc-map-v1-${slot}.json`;

export function readMapSnapshot(): Promise<MapSnapshot | null> {
  current ??= (async () => {
    const slot = await AsyncStorage.getItem(slotKey);
    if (!FS.cacheDirectory || (slot !== 'a' && slot !== 'b')) return null;
    const value = JSON.parse(await FS.readAsStringAsync(path(slot)));
    return Array.isArray(value?.elements) && Number.isFinite(Date.parse(value.cursor)) ? value as MapSnapshot : null;
  })().catch(() => null);
  return current;
}

export async function saveMapSnapshot(value: MapSnapshot) {
  current = Promise.resolve(value);
  if (!FS.cacheDirectory) return;
  try {
    // Publish the slot only after its complete contents have been written.
    const next = await AsyncStorage.getItem(slotKey) === 'a' ? 'b' : 'a';
    await FS.writeAsStringAsync(path(next), JSON.stringify(value));
    await AsyncStorage.setItem(slotKey, next);
  } catch {
    // Cache eviction or a full disk should still allow this session to display the map.
  }
}
