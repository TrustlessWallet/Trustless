import { readMapSnapshot } from '../../services/mapSnapshot';
jest.mock('../../services/mapSnapshot', () => ({ readMapSnapshot: jest.fn(async () => null), saveMapSnapshot: jest.fn() }));
import { btcMapFetcher, BTC_MAP_API_URL, BtcMapElement } from '../../services/btcmap';

// Mock the global fetch function
global.fetch = jest.fn();

describe('btcMapFetcher', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches and returns btc map elements on a successful response', async () => {
    const mockData: BtcMapElement[] = [
      {
        id: 12345,
        lat: 45.0,
        lon: 9.0,
        tags: {
          name: 'Test Merchant',
          'payment:lightning': 'yes',
        },
      },
    ];

    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => [{ id: 12345, lat: 45, lon: 9, updated_at: '2026-01-01T00:00:00Z',
        name: 'Test Merchant', 'osm:payment:lightning': 'yes' }],
    });

    const result = await btcMapFetcher(BTC_MAP_API_URL);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(BTC_MAP_API_URL);
    expect(result).toEqual(mockData);
  });

  it('updates the global cache and evicts deleted places without sending location', async () => {
    const cursor = '2026-01-01T00:00:00Z';
    jest.mocked(readMapSnapshot).mockResolvedValueOnce({ cursor, elements: [{ id: 1 }, { id: 2 }] });
    (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => [
      { id: 1, deleted_at: cursor, updated_at: cursor },
    ] });
    await expect(btcMapFetcher(BTC_MAP_API_URL)).resolves.toEqual([{ id: 2 }]);
    expect(global.fetch).toHaveBeenCalledWith(BTC_MAP_API_URL + '&include_deleted=true&updated_since=' + encodeURIComponent(cursor));
  });

  it('throws an error when the response status is not ok', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 500,
    });

    await expect(btcMapFetcher(BTC_MAP_API_URL)).rejects.toThrow('BTCMap API Error: 500');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('bubbles up standard network errors', async () => {
    const networkError = new Error('Network request failed');
    
    (global.fetch as jest.Mock).mockRejectedValueOnce(networkError);

    await expect(btcMapFetcher(BTC_MAP_API_URL)).rejects.toThrow('Network request failed');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});