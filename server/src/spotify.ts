import axios from 'axios';
import type { Song } from './types.js';

let spotifyToken: string | null = null;
let tokenExpiry: number = 0;
const DEEZER_API = 'https://api.deezer.com';

type ArtistCard = {
  name: string;
  image: string;
  popularity: number;
  followers: number;
};

type ChartDataSnapshot = {
  dateKey: string;
  topArtists: ArtistCard[];
  popularityMap: Map<string, number>;
};

const SPOTIFY_CHARTS_PUBLIC_API = 'https://charts-spotify-com-service.spotify.com/public/v0/charts';
let chartDataCache: ChartDataSnapshot | null = null;

function normalizeArtistName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function getArtistMatchScore(query: string, artistName: string): number {
  const normalizedQuery = normalizeArtistName(query);
  const normalizedArtist = normalizeArtistName(artistName);

  if (!normalizedQuery || !normalizedArtist) return 0;
  if (normalizedQuery === normalizedArtist) return 1;
  if (normalizedArtist.startsWith(normalizedQuery)) return 0.95;
  if (normalizedArtist.includes(` ${normalizedQuery} `)) return 0.9;
  if (normalizedArtist.includes(normalizedQuery)) return 0.82;

  const queryParts = normalizedQuery.split(/\s+/).filter(Boolean);
  if (!queryParts.length) return 0;

  const matchedParts = queryParts.filter((part) => normalizedArtist.includes(part));
  return matchedParts.length / queryParts.length * 0.7;
}

function getCurrentUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function dedupeArtists(artists: ArtistCard[]): ArtistCard[] {
  const seen = new Set<string>();
  const unique: ArtistCard[] = [];

  for (const artist of artists) {
    const normalized = normalizeArtistName(artist.name);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    unique.push(artist);
  }

  return unique;
}

async function fetchSpotifyChartData(): Promise<ChartDataSnapshot> {
  const response = await axios.get(SPOTIFY_CHARTS_PUBLIC_API, { timeout: 15000 });
  const chartViews = Array.isArray(response.data?.chartEntryViewResponses)
    ? response.data.chartEntryViewResponses
    : [];

  const artistView = chartViews.find((view: any) => view?.displayChart?.chartMetadata?.entityType === 'ARTIST') ?? null;
  const trackView = chartViews.find((view: any) => view?.displayChart?.chartMetadata?.entityType === 'TRACK') ?? null;
  const dateKey = artistView?.displayChart?.date
    ?? trackView?.displayChart?.date
    ?? getCurrentUtcDateKey();

  const popularityMap = new Map<string, number>();
  const topArtists: ArtistCard[] = [];

  if (artistView?.entries) {
    const rankedArtists = artistView.entries
      .map((entry: any) => ({
        name: entry?.artistMetadata?.artistName as string | undefined,
        image: entry?.artistMetadata?.displayImageUri as string | undefined,
        rank: Number(entry?.chartEntryData?.currentRank ?? 0),
      }))
      .filter((artist: { name?: string }) => Boolean(artist.name));

    for (const artist of rankedArtists) {
      const normalized = normalizeArtistName(artist.name);
      if (!normalized) continue;

      const chartBoost = Math.max(1, 1000 - artist.rank);
      popularityMap.set(normalized, Math.max(popularityMap.get(normalized) ?? 0, chartBoost));
      topArtists.push({
        name: artist.name,
        image: artist.image || '',
        popularity: chartBoost,
        followers: chartBoost,
      });
    }
  }

  if (trackView?.entries) {
    for (const entry of trackView.entries) {
      const rank = Number(entry?.chartEntryData?.currentRank ?? 0);
      const chartBoost = Math.max(1, 1000 - rank);
      const artists = Array.isArray(entry?.trackMetadata?.artists) ? entry.trackMetadata.artists : [];

      for (const artist of artists) {
        const normalized = normalizeArtistName(artist?.name ?? '');
        if (!normalized) continue;
        popularityMap.set(normalized, Math.max(popularityMap.get(normalized) ?? 0, chartBoost));
      }
    }
  }

  return {
    dateKey,
    topArtists: dedupeArtists(topArtists),
    popularityMap,
  };
}

async function getSpotifyChartData(): Promise<ChartDataSnapshot> {
  if (chartDataCache) {
    return chartDataCache;
  }

  const snapshot = await fetchSpotifyChartData();
  chartDataCache = snapshot;
  return snapshot;
}

async function getDailyTopArtists(limit: number): Promise<ArtistCard[]> {
  const snapshot = await getSpotifyChartData();
  return snapshot.topArtists.slice(0, limit);
}

let tokenRequest: Promise<string> | undefined;
function getSpotifyToken(): Promise<string> {
  if (!tokenRequest) tokenRequest = requestToken().finally(() => { tokenRequest = undefined; });
  return tokenRequest;
}

async function requestToken(): Promise<string> {
  if (spotifyToken && Date.now() < tokenExpiry) {
    return spotifyToken;
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error('Spotify credentials not configured');
  }

  const response = await axios.post(
    'https://accounts.spotify.com/api/token',
    'grant_type=client_credentials',
    {
      timeout: 6000,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
    }
  );

  spotifyToken = response.data.access_token;
  tokenExpiry = Date.now() + response.data.expires_in * 1000 - 60000;
  return spotifyToken as string;
}

/* ------------------------------------------------------------------ *
 * Resolución de enlace a Spotify
 *
 * Las canciones se obtienen de Deezer/iTunes, así que no traen un ID de
 * Spotify. Aquí buscamos la canción en el catálogo de Spotify por
 * título + artista y devolvemos el enlace directo al track
 * (https://open.spotify.com/intl-es/track/<id>).
 *
 * Si no hay credenciales o no hay coincidencia, devolvemos un enlace de
 * búsqueda en Spotify: nunca dejamos un botón muerto.
 * ------------------------------------------------------------------ */

export interface SpotifyLinkResult {
  url: string;
  /** true = enlace directo al track; false = enlace de búsqueda */
  exact: boolean;
}

const trackLinkCache = new Map<string, SpotifyLinkResult>();

/**
 * Enlace de búsqueda de respaldo. Usa el nombre/artista YA LIMPIOS (sin
 * "(Remastered 2011)", sin "feat. X", con un solo artista principal):
 * antes se usaban tal cual venían de Deezer/iTunes, lo que generaba
 * búsquedas demasiado ruidosas (montones de resultados irrelevantes) o
 * demasiado específicas (Spotify no encontraba nada).
 */
function spotifySearchUrl(name: string, artist: string): string {
  const cleanName = cleanTrackTitle(name) || name;
  const mainArtist = primaryArtist(artist) || artist;
  return `https://open.spotify.com/search/${encodeURIComponent(`${cleanName} ${mainArtist}`.trim())}`;
}

/** Convierte /track/ID en /intl-es/track/ID para abrir Spotify en español. */
function localizeTrackUrl(url: string): string {
  return url.replace('https://open.spotify.com/track/', 'https://open.spotify.com/intl-es/track/');
}

/** Quita sufijos de título que suelen romper la coincidencia exacta. */
function cleanTrackTitle(name: string): string {
  return name
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s*-\s*(remaster|remastered|radio edit|single version|album version|live|mono|stereo|\d{4} remaster).*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Primer artista de una lista tipo "A, B & C" o "A feat. B". */
function primaryArtist(artist: string): string {
  return (artist || '').split(/\s*(?:,|&|feat\.?|ft\.?|con|with|\sx\s)\s*/i)[0].trim();
}

function simplify(value: string): string {
  return (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function looseEquals(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

/* ---- MusicBrainz: ISRC -> enlace de Spotify, SIN credenciales ---------- *
 * MusicBrainz guarda relaciones de URL por grabación, incluidos los enlaces
 * a Spotify. Consultando /isrc/<ISRC>?inc=url-rels obtenemos el track
 * exacto en una sola petición y sin API key.
 *
 * Su política exige un User-Agent identificativo y como máximo 1 petición
 * por segundo, así que las serializamos.
 * ----------------------------------------------------------------------- */

const MUSICBRAINZ_API = 'https://musicbrainz.org/ws/2';
const MB_USER_AGENT = 'SaveOrKill/1.0 ( https://github.com/saveorkill )';
const MB_MIN_GAP_MS = 1200;

let mbChain: Promise<unknown> = Promise.resolve();
let lastMbCall = 0;

/** Encola una llamada a MusicBrainz respetando 1 req/segundo. */
function scheduleMusicBrainz<T>(task: () => Promise<T>): Promise<T> {
  const run = mbChain.then(async () => {
    const wait = MB_MIN_GAP_MS - (Date.now() - lastMbCall);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastMbCall = Date.now();
    return task();
  });
  mbChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * Resultado de una consulta a MusicBrainz.
 *
 * `confirmed` distingue "consultamos y esta canción no tiene enlace a
 * Spotify" (seguro cachear) de "la consulta falló por red/límite de tasa"
 * (NO cachear — si no, un 503 pasajero de MusicBrainz se queda grabado
 * para siempre como si la canción no existiera, y ya no se vuelve a
 * intentar nunca más).
 */
interface MbLookup {
  url: string | null;
  confirmed: boolean;
}

const MB_NOT_FOUND: MbLookup = { url: null, confirmed: true };
const MB_TRANSIENT_FAILURE: MbLookup = { url: null, confirmed: false };

async function findViaMusicBrainz(isrc: string): Promise<MbLookup> {
  try {
    const response = await scheduleMusicBrainz(() =>
      axios.get(`${MUSICBRAINZ_API}/isrc/${encodeURIComponent(isrc)}`, {
        params: { inc: 'url-rels', fmt: 'json' },
        headers: { 'User-Agent': MB_USER_AGENT },
        timeout: 12000,
      })
    );

    const recordings = (response as any)?.data?.recordings ?? [];
    for (const recording of recordings) {
      for (const relation of recording?.relations ?? []) {
        const url: string = relation?.url?.resource ?? '';
        if (url.includes('open.spotify.com/track/')) return { url, confirmed: true };
      }
    }
    return MB_NOT_FOUND;
  } catch (error) {
    const status = (error as any)?.response?.status;
    // 404 = ese ISRC no está en MusicBrainz. Es normal, no es un fallo.
    if (status === 404) return MB_NOT_FOUND;
    console.warn(`[MusicBrainz] Fallo al resolver ISRC ${isrc}${status ? ` (HTTP ${status})` : ''}`);
    return MB_TRANSIENT_FAILURE;
  }
}

/**
 * Segundo intento sin ISRC (o cuando el ISRC no está en MusicBrainz):
 * busca la grabación por título + artista. Cubre bastantes más canciones
 * que el ISRC solo, a costa de peticiones extra, siempre dentro de la
 * misma cola de 1 req/seg.
 *
 * OJO: una misma canción suele tener VARIAS grabaciones en MusicBrainz
 * (single, álbum, remaster...) con el mismo título/artista y la MISMA
 * puntuación de relevancia, pero solo ALGUNA de ellas tiene la relación a
 * Spotify cargada por la comunidad. Probar solo el primer resultado (el
 * comportamiento original) se quedaba corto muy a menudo — hay que ir
 * probando candidatos hasta encontrar el que sí tiene el enlace.
 */
async function findViaMusicBrainzText(name: string, artist: string): Promise<MbLookup> {
  const cleanName = cleanTrackTitle(name) || name;
  const mainArtist = primaryArtist(artist);
  if (!cleanName || !mainArtist) return MB_NOT_FOUND;

  try {
    const searchResponse = await scheduleMusicBrainz(() =>
      axios.get(`${MUSICBRAINZ_API}/recording`, {
        params: {
          query: `recording:"${cleanName}" AND artist:"${mainArtist}"`,
          fmt: 'json',
          limit: 12,
        },
        headers: { 'User-Agent': MB_USER_AGENT },
        timeout: 12000,
      })
    );

    const recordings = (searchResponse as any)?.data?.recordings ?? [];
    // MusicBrainz puntúa cada resultado (0-100); nos quedamos con los
    // candidatos razonables (umbral bajado de 85 a 70: muchas versiones
    // correctas puntúan algo menos por pequeñas diferencias de metadatos,
    // pero siguen siendo la canción correcta) o el primero si ninguno llega.
    const candidates = recordings.filter((r: any) => (r.score ?? 0) >= 70);
    if (!candidates.length && recordings[0]) candidates.push(recordings[0]);

    for (const candidate of candidates) {
      if (!candidate?.id) continue;
      const lookupResponse = await scheduleMusicBrainz(() =>
        axios.get(`${MUSICBRAINZ_API}/recording/${candidate.id}`, {
          params: { inc: 'url-rels', fmt: 'json' },
          headers: { 'User-Agent': MB_USER_AGENT },
          timeout: 12000,
        })
      );

      for (const relation of (lookupResponse as any)?.data?.relations ?? []) {
        const url: string = relation?.url?.resource ?? '';
        if (url.includes('open.spotify.com/track/')) return { url, confirmed: true };
      }
    }
    return MB_NOT_FOUND;
  } catch (error) {
    const status = (error as any)?.response?.status;
    if (status === 404) return MB_NOT_FOUND;
    console.warn(`[MusicBrainz] Fallo en búsqueda por texto "${name}" / "${artist}"${status ? ` (HTTP ${status})` : ''}`);
    return MB_TRANSIENT_FAILURE;
  }
}

/** ISRC primero (si lo hay); si no aparece o falla, título + artista. */
async function resolveViaMusicBrainz(name: string, artist: string, isrc?: string): Promise<MbLookup> {
  if (isrc) {
    const viaIsrc = await findViaMusicBrainz(isrc);
    if (viaIsrc.url) return viaIsrc;
  }
  return findViaMusicBrainzText(name, artist);
}

/**
 * Resuelve el enlace de Spotify de una canción.
 *
 * Orden de intentos:
 *   1. API de Spotify (si hay credenciales) — rápida y con cobertura total.
 *   2. MusicBrainz por ISRC — sin credenciales, devuelve el track exacto.
 *   3. MusicBrainz por título + artista — cuando no hay ISRC o no aparece.
 *   4. Enlace de búsqueda (con el título/artista ya limpios) — último
 *      recurso, nunca deja un botón muerto.
 *
 * El resultado se cachea cuando es fiable (encontrado, o confirmado que no
 * existe) — así una canción que de verdad no está en MusicBrainz no dispara
 * la misma consulta cada vez que se pide su enlace. Un fallo pasajero
 * (503, límite de tasa) NO se cachea, para poder reintentar más tarde.
 *
 * @param isrc Código ISRC de la grabación. Identifica la grabación exacta,
 *             sin ambigüedad por remasterizaciones o versiones en directo.
 */
const lookups = new Map<string, Promise<SpotifyLinkResult>>();

// La precarga y los botones de todos los jugadores comparten la misma consulta.
export function findTrackUrl(name: string, artist: string, isrc?: string) {
  const key = JSON.stringify([name, artist, isrc]);
  const current = lookups.get(key);
  if (current) return current;
  const request = resolveTrackUrl(name, artist, isrc).finally(() => lookups.delete(key));
  lookups.set(key, request);
  return request;
}

async function resolveTrackUrl(
  name: string,
  artist: string,
  isrc?: string
): Promise<SpotifyLinkResult> {
  const fallback: SpotifyLinkResult = { url: spotifySearchUrl(name, artist), exact: false };
  if (!name) return fallback;

  const cacheKey = isrc || `${simplify(name)}::${simplify(artist)}`;
  const cached = trackLinkCache.get(cacheKey);
  if (cached) return cached;
  if (trackLinkCache.size >= 2000) trackLinkCache.delete(trackLinkCache.keys().next().value!);

  // Sin credenciales de Spotify: resolvemos por MusicBrainz.
  if (!process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET) {
    const viaMb = await resolveViaMusicBrainz(name, artist, isrc);
    const result: SpotifyLinkResult = viaMb.url ? { url: localizeTrackUrl(viaMb.url), exact: true } : fallback;
    if (viaMb.url || viaMb.confirmed) trackLinkCache.set(cacheKey, result);
    return result;
  }

  const cleanName = cleanTrackTitle(name) || name;
  const mainArtist = primaryArtist(artist);
  const wantedName = simplify(cleanName);
  const wantedArtist = simplify(mainArtist);

  // El ISRC identifica la grabación exacta: si lo tenemos, va primero.
  const queries = [
    ...(isrc ? [`isrc:${isrc}`] : []),
    `track:"${cleanName}" artist:"${mainArtist}"`,
    `${cleanName} ${mainArtist}`,
    `${name} ${artist}`,
  ];

  try {
    const token = await getSpotifyToken();

    for (let i = 0; i < queries.length; i++) {
      const response = await axios.get('https://api.spotify.com/v1/search', {
        headers: { Authorization: `Bearer ${token}` },
        params: { q: queries[i], type: 'track', limit: 5 },
        timeout: 6000,
      });

      const items = response.data?.tracks?.items ?? [];
      if (!items.length) continue;

      // La búsqueda por ISRC ya es exacta por definición: no hace falta validar.
      const isIsrcQuery = queries[i].startsWith('isrc:');

      const match = isIsrcQuery
        ? items[0]
        : items.find((track: any) => {
            const nameOk = looseEquals(simplify(cleanTrackTitle(track.name)), wantedName);
            const artistOk =
              !wantedArtist ||
              track.artists?.some((a: any) => looseEquals(simplify(a.name), wantedArtist));
            return nameOk && artistOk;
          });

      // En el último intento aceptamos el primer resultado aunque no valide.
      const chosen = match ?? (i === queries.length - 1 ? items[0] : null);

      if (chosen?.external_urls?.spotify) {
        const result: SpotifyLinkResult = {
          url: localizeTrackUrl(chosen.external_urls.spotify),
          exact: true,
        };
        trackLinkCache.set(cacheKey, result);
        return result;
      }
    }

    // La búsqueda en la API no dio nada: probamos por MusicBrainz.
    const viaMb = await resolveViaMusicBrainz(name, artist, isrc);
    const result: SpotifyLinkResult = viaMb.url ? { url: localizeTrackUrl(viaMb.url), exact: true } : fallback;
    if (viaMb.url || viaMb.confirmed) trackLinkCache.set(cacheKey, result);
    return result;
  } catch (error) {
    // Error de red/token: NO cacheamos, para poder reintentar más tarde.
    console.warn('[Spotify] No se pudo resolver el enlace del track:', (error as any)?.message);
    const viaMb = await resolveViaMusicBrainz(name, artist, isrc);
    if (viaMb.url) return { url: localizeTrackUrl(viaMb.url), exact: true };
    return fallback;
  }
}

export async function getTopTracks(market: string = 'US', limit: number = 20): Promise<Song[]> {
  const token = await getSpotifyToken();
  const response = await axios.get(
    'https://api.spotify.com/v1/playlists/37i9dQZEVXbMDoHDwVN2tF/tracks',
    {
      headers: { Authorization: `Bearer ${token}` },
      params: { market, limit },
    }
  );

  return response.data.items.map((item: any) => ({
    id: item.track.id,
    name: item.track.name,
    artist: item.track.artists.map((a: any) => a.name).join(', '),
    previewUrl: item.track.preview_url,
    albumArt: item.track.album.images[0]?.url || '',
    spotifyUrl: item.track.external_urls.spotify,
  }));
}

export async function searchByGenre(genre: string, limit: number = 50): Promise<Song[]> {
  const token = await getSpotifyToken();
  
  try {
    // Buscar playlists del género
    const playlistSearch = await axios.get('https://api.spotify.com/v1/search', {
      headers: { Authorization: `Bearer ${token}` },
      params: { q: genre, type: 'playlist', limit: 3, market: 'US' }
    });

    const allTracks: Song[] = [];
    
    for (const playlist of playlistSearch.data.playlists.items) {
      if (allTracks.length >= limit) break;
      
      const tracksRes = await axios.get(`https://api.spotify.com/v1/playlists/${playlist.id}/tracks`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { limit: 50, market: 'US' }
      });
      
      const tracks = tracksRes.data.items
        .filter((item: any) => item.track && item.track.preview_url)
        .map((item: any) => ({
          id: item.track.id,
          name: item.track.name,
          artist: item.track.artists.map((a: any) => a.name).join(', '),
          previewUrl: item.track.preview_url,
          albumArt: item.track.album.images[0]?.url || '',
          spotifyUrl: item.track.external_urls.spotify,
        }));
      
      allTracks.push(...tracks);
    }
    
    return allTracks.slice(0, limit);
  } catch (error) {
    console.error('Error in searchByGenre:', error);
    return [];
  }
}

export async function searchByArtist(artistName: string, limit: number = 50): Promise<Song[]> {
  const token = await getSpotifyToken();
  
  try {
    console.log(`Searching for tracks by artist: ${artistName}`);
    
    // Buscar playlists relacionadas con el artista
    const playlistSearch = await axios.get('https://api.spotify.com/v1/search', {
      headers: { Authorization: `Bearer ${token}` },
      params: { 
        q: `This Is ${artistName}`, 
        type: 'playlist', 
        limit: 5
      },
    });

    if (!playlistSearch.data.playlists.items.length) {
      console.log('No playlists found, trying alternative search');
      // Buscar con solo el nombre del artista
      const altSearch = await axios.get('https://api.spotify.com/v1/search', {
        headers: { Authorization: `Bearer ${token}` },
        params: { 
          q: artistName, 
          type: 'playlist', 
          limit: 5
        },
      });
      
      if (!altSearch.data.playlists.items.length) {
        console.log('No playlists found for artist');
        return [];
      }
      
      playlistSearch.data.playlists.items = altSearch.data.playlists.items;
    }

    const allTracks: Song[] = [];
    const artistNameLower = artistName.toLowerCase();
    
    // Obtener tracks de las playlists
    for (const playlist of playlistSearch.data.playlists.items) {
      if (allTracks.length >= limit) break;
      
      try {
        console.log(`Fetching tracks from playlist: ${playlist.name}`);
        const tracksRes = await axios.get(`https://api.spotify.com/v1/playlists/${playlist.id}/tracks`, {
          headers: { Authorization: `Bearer ${token}` },
          params: { limit: 50 }
        });
        
        const tracks = tracksRes.data.items
          .filter((item: any) => {
            if (!item.track || !item.track.preview_url) return false;
            // Filtrar para asegurarnos que sea del artista correcto
            const trackArtists = item.track.artists.map((a: any) => a.name.toLowerCase());
            return trackArtists.some((name: string) => 
              name.includes(artistNameLower) || artistNameLower.includes(name)
            );
          })
          .map((item: any) => ({
            id: item.track.id,
            name: item.track.name,
            artist: item.track.artists.map((a: any) => a.name).join(', '),
            previewUrl: item.track.preview_url,
            albumArt: item.track.album.images[0]?.url || '',
            spotifyUrl: item.track.external_urls.spotify,
          }));
        
        allTracks.push(...tracks);
        console.log(`Added ${tracks.length} tracks from ${playlist.name}`);
      } catch (err) {
        console.error('Error fetching playlist tracks:', err);
      }
    }

    // Eliminar duplicados por ID
    const uniqueTracks = allTracks.filter((track: Song, index: number, self: Song[]) =>
      index === self.findIndex((t) => t.id === track.id)
    );

    console.log(`Found ${uniqueTracks.length} unique tracks for ${artistName}`);
    return uniqueTracks.slice(0, limit);
  } catch (error) {
    console.error('Error in searchByArtist:', error);
    return [];
  }
}

export async function searchByYear(year: number, limit: number = 50): Promise<Song[]> {
  const token = await getSpotifyToken();
  
  try {
    const playlistSearch = await axios.get('https://api.spotify.com/v1/search', {
      headers: { Authorization: `Bearer ${token}` },
      params: { q: `${year}`, type: 'playlist', limit: 2, market: 'US' }
    });

    const allTracks: Song[] = [];
    
    for (const playlist of playlistSearch.data.playlists.items) {
      if (allTracks.length >= limit) break;
      
      const tracksRes = await axios.get(`https://api.spotify.com/v1/playlists/${playlist.id}/tracks`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { limit: 50, market: 'US' }
      });
      
      const tracks = tracksRes.data.items
        .filter((item: any) => item.track && item.track.preview_url)
        .map((item: any) => ({
          id: item.track.id,
          name: item.track.name,
          artist: item.track.artists.map((a: any) => a.name).join(', '),
          previewUrl: item.track.preview_url,
          albumArt: item.track.album.images[0]?.url || '',
          spotifyUrl: item.track.external_urls.spotify,
        }));
      
      allTracks.push(...tracks);
    }
    
    return allTracks.slice(0, limit);
  } catch (error) {
    console.error('Error in searchByYear:', error);
    return [];
  }
}

export async function searchByDecade(startYear: number, endYear: number, limit: number = 50): Promise<Song[]> {
  const token = await getSpotifyToken();
  
  try {
    const decade = `${Math.floor(startYear / 10) * 10}s`;
    const playlistSearch = await axios.get('https://api.spotify.com/v1/search', {
      headers: { Authorization: `Bearer ${token}` },
      params: { q: decade, type: 'playlist', limit: 2, market: 'US' }
    });

    const allTracks: Song[] = [];
    
    for (const playlist of playlistSearch.data.playlists.items) {
      if (allTracks.length >= limit) break;
      
      const tracksRes = await axios.get(`https://api.spotify.com/v1/playlists/${playlist.id}/tracks`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { limit: 50, market: 'US' }
      });
      
      const tracks = tracksRes.data.items
        .filter((item: any) => item.track && item.track.preview_url)
        .map((item: any) => ({
          id: item.track.id,
          name: item.track.name,
          artist: item.track.artists.map((a: any) => a.name).join(', '),
          previewUrl: item.track.preview_url,
          albumArt: item.track.album.images[0]?.url || '',
          spotifyUrl: item.track.external_urls.spotify,
        }));
      
      allTracks.push(...tracks);
    }
    
    return allTracks.slice(0, limit);
  } catch (error) {
    console.error('Error in searchByDecade:', error);
    return [];
  }
}

export async function getTopArtists(limit: number = 20): Promise<Array<{ name: string; image: string }>> {
  try {
    const artists = await getDailyTopArtists(limit);
    return artists.map((artist) => ({
      name: artist.name,
      image: artist.image,
    }));
  } catch (error) {
    console.error('Error getting top artists from Spotify charts:', error);
    return [];
  }
}

export async function getTopGenres(limit: number = 20): Promise<string[]> {
  // Los 20 géneros más populares
  const popularGenres = [
    'pop', 'rock', 'hip-hop', 'r&b', 'electronic', 'indie', 'country', 'latin',
    'reggaeton', 'jazz', 'blues', 'classical', 'metal', 'punk', 'folk',
    'soul', 'disco', 'funk', 'reggae', 'k-pop'
  ];
  return popularGenres.slice(0, limit);
}

export async function searchArtists(query: string, limit: number = 10): Promise<Array<{ name: string; image: string }>> {
  if (!query || query.length < 2) return [];

  const chartData = await getSpotifyChartData().catch(() => null);
  const popularityMap = chartData?.popularityMap ?? new Map<string, number>();
  const hasSpotifyCredentials = Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);

  const rankCandidates = (
    candidates: Array<{ name: string; image: string; popularity: number; followers: number }>
  ): Array<{ name: string; image: string }> => {
    const ranked = candidates
      .map((artist) => ({
        ...artist,
        chartBoost: popularityMap.get(normalizeArtistName(artist.name)) ?? 0,
        score:
          (getArtistMatchScore(query, artist.name) * 1000)
          + (popularityMap.get(normalizeArtistName(artist.name)) ?? 0)
          + Math.max(0, Math.min(artist.popularity, 100)),
      }))
      .filter((artist) => artist.score > 0)
      .sort((left, right) => {
        if (right.score !== left.score) return right.score - left.score;
        if (right.popularity !== left.popularity) return right.popularity - left.popularity;
        if (right.followers !== left.followers) return right.followers - left.followers;
        return left.name.localeCompare(right.name);
      })
      .map(({ name, image }) => ({ name, image }));

    const uniqueByName = new Map<string, { name: string; image: string }>();
    for (const artist of ranked) {
      const normalized = normalizeArtistName(artist.name);
      if (!normalized || uniqueByName.has(normalized)) continue;
      uniqueByName.set(normalized, artist);
    }

    return Array.from(uniqueByName.values()).slice(0, limit);
  };

  if (hasSpotifyCredentials) {
    try {
      const token = await getSpotifyToken();
      const response = await axios.get('https://api.spotify.com/v1/search', {
        headers: { Authorization: `Bearer ${token}` },
        params: { q: query, type: 'artist', limit: Math.max(limit * 5, 25), market: 'US' },
        timeout: 12000,
      });

      const rankedArtists = rankCandidates((response.data.artists.items as any[]).map((artist) => ({
          name: artist.name,
          image: artist.images?.[0]?.url || '',
          popularity: artist.popularity ?? 0,
          followers: artist.followers?.total ?? 0,
        })));

      if (rankedArtists.length > 0) {
        return rankedArtists;
      }
    } catch (error) {
      console.error('Error searching artists:', error);
    }
  }

  try {
    const response = await axios.get(`${DEEZER_API}/search/artist`, {
      params: { q: query, limit: Math.max(limit * 5, 25) },
      timeout: 12000,
    });

    return rankCandidates((response.data?.data ?? []).map((artist: any) => ({
      name: artist.name,
      image: artist.picture_medium || artist.picture || artist.picture_small || '',
      popularity: artist.nb_fan ?? 0,
      followers: artist.nb_fan ?? 0,
    })));
  } catch (fallbackError) {
    console.error('Error searching artists fallback:', fallbackError);
    return [];
  }
}

export async function searchGenres(query: string): Promise<string[]> {
  // Filtrar géneros existentes
  const allGenres = [
    'pop', 'rock', 'hip-hop', 'r&b', 'electronic', 'indie', 'country', 'latin',
    'reggaeton', 'jazz', 'blues', 'classical', 'metal', 'punk', 'folk',
    'soul', 'disco', 'funk', 'reggae', 'k-pop', 'rap', 'house', 'techno',
    'dance', 'edm', 'alternative', 'grunge', 'ska', 'gospel', 'bluegrass'
  ];
  
  if (!query) return allGenres.slice(0, 20);
  
  return allGenres.filter(g => g.toLowerCase().includes(query.toLowerCase()));
}
