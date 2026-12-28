import axios from 'axios';
import type { Room, Song } from './types.js';
import { artistMatchesSelection, calculateMatchScore } from './deezer.js';

type Catalog = { top: Song[]; albums: Song[] };
type Entry = { expires: number; catalog: Catalog };
const cache = new Map<string, Entry>();
const pending = new Map<string, Promise<Catalog>>();
const recent = new WeakMap<Room, Set<string>[]>();
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Espaciar las peticiones incluso si dos salas cargan artistas distintos a la vez.
let nextSlot = 0;
async function rows(path: string, params: Record<string, string | number>, attempts = 2): Promise<any[]> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const slot = Math.max(Date.now(), nextSlot);
    nextSlot = slot + 140;
    await delay(slot - Date.now());
    try {
      const { data } = await axios.get('https://api.deezer.com' + path, { params, timeout: 4500 });
      if (data?.error) throw new Error('Deezer ' + data.error.code + ' ' + data.error.type);
      if (!Array.isArray(data?.data)) throw new Error('respuesta sin lista de datos');
      if (!data.data.length && path === '/search/artist') throw new Error('búsqueda vacía');
      return data.data;
    } catch (error) {
      const cause = axios.isAxiosError(error) ? error.response?.status ?? error.code : String(error);
      console.warn('[Artista]', path, attempt, cause);
      if (attempt < attempts) await delay(650 * attempt);
    }
  }
  return [];
}

function identity(song: Song) {
  const title = song.name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/\s*[([](?:feat\.?|ft\.?|with)\s.*$/i, '').replace(/[^\p{L}\p{N}]/gu, '');
  return song.artist.toLowerCase() + '/' + (title || song.id);
}

async function fetchCatalog(name: string): Promise<Catalog> {
  const results = await rows('/search/artist', { q: name, limit: 50 }, 3);
  const artist = results.filter(a => a?.name && calculateMatchScore(name, a.name) >= 0.85)
    .sort((a, b) => calculateMatchScore(name, b.name) - calculateMatchScore(name, a.name)
      || (b.nb_fan || 0) - (a.nb_fan || 0))[0];
  const top: Song[] = [], albums: Song[] = [];
  if (!artist) return { top, albums };
  const base = '/artist/' + artist.id;
  const [hits, releases] = await Promise.all([
    rows(base + '/top', { limit: 50 }), rows(base + '/albums', { limit: 100 })
  ]);
  const seen = new Set<string>();
  function add(list: Song[], track: any, album = track?.album) {
    if (!track?.id || !track.title || !track.preview?.trim() || !artistMatchesSelection(artist.name, track.artist?.name || '')) return;
    if (/\b(remix|remaster(?:ed)?|live|edit|extended|version|mix|karaoke|instrumental|sped[\s-]+up|slowed|nightcore|rework|bootleg|cover|demo|track by track|en vivo)\b/i.test(track.title)) return;
    const song: Song = {
      id: String(track.id), artist: artist.name, name: track.title, previewUrl: track.preview,
      albumArt: album?.cover_big || album?.cover_medium || album?.cover || '',
      spotifyUrl: track.link || '', isrc: track.isrc, albumName: album?.title
    };
    const keys = ['id:' + song.id, identity(song)];
    if (song.isrc) keys.push('isrc:' + song.isrc);
    const duplicate = keys.some(k => seen.has(k));
    keys.forEach(k => seen.add(k));
    if (!duplicate) list.push(song);
  }
  hits.forEach(t => add(top, t));
  // Primero los discos completos. Los sencillos suelen coincidir con el top.
  const queue = releases.filter(a => a?.id).sort((a,b) =>
    Number(b.record_type === 'album') - Number(a.record_type === 'album'));
  const deadline = Date.now() + 18000;
  async function worker() {
    while (queue.length && Date.now() < deadline) {
      const album = queue.shift();
      const tracks = await rows('/album/' + album.id + '/tracks', { limit: 100 });
      tracks.forEach(t => add(albums, t, album));
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  console.log('[Artista]', artist.name, 'top:', top.length, 'adicionales:', albums.length, 'pendientes:', queue.length);
  return { top, albums };
}

async function catalogFor(name: string, minimum: number): Promise<Catalog> {
  const key = name.trim().toLowerCase();
  const now = Date.now();
  for (const [k, entry] of cache) if (entry.expires <= now) cache.delete(k);
  const hit = cache.get(key);
  if (hit && hit.catalog.top.length + hit.catalog.albums.length >= minimum) return hit.catalog;
  const running = pending.get(key);
  if (running) return running;
  const request = fetchCatalog(name).then(catalog => {
    const size = catalog.top.length + catalog.albums.length;
    if (hit && size < hit.catalog.top.length + hit.catalog.albums.length) return hit.catalog;
    if (size) {
      if (cache.size >= 40) cache.delete(cache.keys().next().value!);
      const ttl = catalog.top.length && catalog.albums.length ? 600000 : 30000;
      cache.set(key, { catalog, expires: Date.now() + ttl });
    }
    return catalog;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

// Muestreo ponderado sin reemplazo. Una canción reciente siempre puede volver a salir.
export function buildDeck(catalog: Catalog, count: number, history: Set<string>[], random = Math.random) {
  function ranked(songs: Song[]) {
    return songs.map(song => {
      const age = history.findIndex(game => game.has(identity(song)));
      const weight = [0.25, 0.50, 0.75, 0.90][age] ?? 1;
      return { song, rank: -Math.log(1 - random()) / weight };
    }).sort((a,b) => b.rank - a.rank).map(item => item.song);
  }
  const top = ranked(catalog.top), albums = ranked(catalog.albums);
  const size = Math.min(count, top.length + albums.length);
  const hits = Math.min(top.length, Math.max(size - albums.length, Math.round(size * 0.6)));
  const deck = [...top.slice(top.length - hits), ...albums.slice(albums.length - (size - hits))];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export async function artistDeck(room: Room, name: string, perRound: number, rounds: number) {
  const catalog = await catalogFor(name, perRound);
  const available = catalog.top.length + catalog.albums.length;
  const count = Math.min(rounds, Math.floor(available / perRound)) * perRound;
  return buildDeck(catalog, count, recent.get(room) ?? []);
}

export function rememberRound(room: Room, songs: Song[], first: boolean) {
  const games = recent.get(room) ?? [];
  if (first || !games.length) games.unshift(new Set());
  for (const song of songs) games[0].add(identity(song));
  recent.set(room, games.slice(0, 4));
}
