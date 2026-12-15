import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSupabaseUrl } from '../../../utils/getEnv';
import { isJeopardyEpisode, type JeopardyEpisode } from './jeopardyBoards';

export type JeopardyPack = { id: string; episode: JeopardyEpisode };
type Manifest = { version: 1; packs: string[] };

function manifest(value: unknown): value is Manifest {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('packs' in value)) return false;
  return Array.isArray(value.packs) && value.packs.length > 0 && value.packs.length <= 1024
    && new Set(value.packs).size === value.packs.length
    && value.packs.every(id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id));
}

async function cached(key: string): Promise<unknown> {
  try { return JSON.parse((await AsyncStorage.getItem(key)) ?? 'null'); } catch { return null; }
}

async function download(url: string): Promise<unknown> {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 6000);
  try {
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok) throw new Error('Pack unavailable');
    return await response.json();
  } finally { clearTimeout(timeout); }
}

export function nextPackIndex(ids: string[], previous?: string) {
  const index = previous ? ids.indexOf(previous) : -1;
  return index < 0 ? Math.floor(Math.random() * ids.length) : (index + 1) % ids.length;
}

export async function loadJeopardyPack(previous?: string, root = __DEV__ && process.env.EXPO_PUBLIC_JEOPARDY_PACK_URL
  || `${getSupabaseUrl()}/storage/v1/object/public/game-content/jeopardy/v1`): Promise<JeopardyPack> {
  const indexKey = `jeopardy:${root}:manifest`;
  let catalog = await download(`${root}/manifest.json`).catch(() => null);
  const online = manifest(catalog);
  if (online) await AsyncStorage.setItem(indexKey, JSON.stringify(catalog)).catch(() => {});
  else catalog = await cached(indexKey);
  if (!manifest(catalog)) throw new Error('Connect to download your first Jeopardy game.');
  const { packs } = catalog;
  const next = nextPackIndex(packs, previous);
  for (let offset = 0; offset < packs.length; offset++) {
    const id = packs[(next + offset) % packs.length];
    const key = `jeopardy:${root}:${id}`;
    let episode = await cached(key);
    if (!isJeopardyEpisode(episode) && online && offset === 0) {
      episode = await download(`${root}/${id}.json`).catch(() => null);
      if (isJeopardyEpisode(episode)) await AsyncStorage.setItem(key, JSON.stringify(episode)).catch(() => {});
    }
    if (isJeopardyEpisode(episode)) return { id, episode };
  }
  throw new Error('This game could not be downloaded. Reconnect and try again.');
}
