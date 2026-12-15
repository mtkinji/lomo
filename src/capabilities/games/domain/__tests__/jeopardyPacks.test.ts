import AsyncStorage from '@react-native-async-storage/async-storage';
import { loadJeopardyPack } from '../jeopardyPacks';
import first from '../../../../../supabase/storage/game-content/jeopardy/v1/game-1-a0c1795838b0.json';
import second from '../../../../../supabase/storage/game-content/jeopardy/v1/game-2-32e074238a2e.json';

const ids = ['game-1-a0c1795838b0', 'game-2-32e074238a2e'];
const original = global.fetch;
afterEach(() => { global.fetch = original; jest.restoreAllMocks(); });

it('downloads only the selected pack, rotates on replay and reuses the cached content offline', async () => {
  await AsyncStorage.clear();
  const fetcher = jest.fn(async (url: string) => {
    const json = url.endsWith('manifest.json') ? { version: 1, packs: ids } : url.includes(ids[0]) ? first : second;
    return { ok: true, json: async () => json } as Response;
  });
  global.fetch = fetcher as typeof fetch;
  jest.spyOn(Math, 'random').mockReturnValue(0);
  expect((await loadJeopardyPack(undefined, 'https://example.test')).id).toBe(ids[0]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect((await loadJeopardyPack(ids[0], 'https://example.test')).id).toBe(ids[1]);
  global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
  expect((await loadJeopardyPack(ids[1], 'https://example.test')).episode).toEqual(first);
});

it('rejects an invalid pack before it reaches a table', async () => {
  await AsyncStorage.clear();
  global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ version: 1, packs: [ids[0]] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...first, opening: { ...first.opening, clues: [] } }) });
  await expect(loadJeopardyPack(undefined, 'https://example.test')).rejects.toThrow();
});
