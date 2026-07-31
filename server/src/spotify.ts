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

async function getSpotifyToken(): Promise<string> {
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
