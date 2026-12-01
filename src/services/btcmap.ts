import { readMapSnapshot, saveMapSnapshot } from './mapSnapshot';

export interface BtcMapTags {
  name?: string;
  amenity?: string;
  category?: string;
  'addr:street'?: string;
  'addr:housenumber'?: string;
  'addr:city'?: string;
  'addr:postcode'?: string;
  'payment:lightning'?: string;
  'payment:onchain'?: string;
  'payment:lightning_contactless'?: string;
  opening_hours?: string;
  website?: string;
  [key: string]: any;
}

export interface BtcMapElement {
  id: string | number;
  osm_json?: {
    lat?: number;
    lon?: number;
    center?: {
      lat: number;
      lon: number;
    };
    tags?: BtcMapTags;
    [key: string]: any;
  };
  tags?: BtcMapTags;
  lat?: number | string;
  lon?: number | string;
  [key: string]: any;
}

const osmTags = [
  'shop', 'amenity', 'category', 'leisure', 'tourism', 'office', 'craft',
  'addr:street', 'addr:housenumber', 'addr:city',
  'payment:lightning', 'payment:onchain', 'payment:lightning_contactless',
];
const fields = ['id', 'lat', 'lon', 'name', 'website', 'phone', 'opening_hours', 'updated_at', 'deleted_at',
  ...osmTags.map(tag => `osm:${tag}`)];
export const BTC_MAP_API_URL = 'https://api.btcmap.org/v4/places?fields=' + fields.join(',');

type Place = { id: number; lat?: number; lon?: number; updated_at: string; deleted_at?: string } & Record<string, unknown>;
export type MapSnapshot = { cursor: string; elements: BtcMapElement[] };

export function applyPlaceChanges(previous: MapSnapshot | null, places: Place[]): MapSnapshot {
  const elements = new Map(previous?.elements.map(place => [place.id, place]));
  let cursor = previous?.cursor || '';
  for (const place of places) {
    if (!Number.isSafeInteger(place?.id) || !Number.isFinite(Date.parse(place.updated_at))) {
      throw new Error('Invalid BTC Map update.');
    }
    if (!cursor || Date.parse(place.updated_at) > Date.parse(cursor)) cursor = place.updated_at;
    if (place.deleted_at || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) {
      elements.delete(place.id);
      continue;
    }
    const tags: BtcMapTags = {};
    for (const field of ['name', 'website', 'phone', 'opening_hours', ...osmTags]) {
      const value = place[osmTags.includes(field) ? `osm:${field}` : field];
      if (typeof value === 'string') tags[field] = value;
    }
    elements.set(place.id, { id: place.id, lat: place.lat, lon: place.lon, tags });
  }
  return { cursor, elements: [...elements.values()] };
}

export const btcMapFetcher = async (url: string): Promise<BtcMapElement[]> => {
  const previous = await readMapSnapshot();
  const query = previous?.cursor
    ? `&include_deleted=true&updated_since=${encodeURIComponent(previous.cursor)}` : '';
  const response = await fetch(url + query);
  if (!response.ok) throw new Error(`BTCMap API Error: ${response.status}`);
  const places = await response.json();
  if (!Array.isArray(places)) throw new Error('Invalid BTC Map response.');
  if (previous && !places.length) return previous.elements;
  const snapshot = applyPlaceChanges(previous, places);
  await saveMapSnapshot(snapshot);
  return snapshot.elements;
};
