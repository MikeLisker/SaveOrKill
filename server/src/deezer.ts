import {readFileSync} from 'node:fs';
import {musicMetadata} from './musicMetadata.js';
import {clean,validVersion,excludedRecording} from './songRules.js';
import type {Fact} from './musicHistory.js';
import {releaseKey} from './factRotation.js';
import { fisherYatesShuffle } from './shuffle.js';
import axios from 'axios';
import type { Song } from './types.js';

// Sólo metadatos. Las muestras aleatorias se vuelven a elegir en cada partida.
type Metadata = { blocked:boolean; data: { data: any[] } };
const pending = new Map<string, Promise<Metadata>>();
// Separar fichas estables de los listados voluminosos para evitar que se expulsen entre sí.
type Entries=Map<string,{expires:number;value:Metadata}>;
const labels:Entries=new Map(), artists:Entries=new Map(), tops:Entries=new Map(), lists:Entries=new Map();
function cacheFor(url:string):[Entries,number,number]{
  if(/\/album\/\d+$/.test(url))return [labels,6000,24*3600000];
  if(url.endsWith('/search/artist'))return [artists,1200,6*3600000];
  if(url.endsWith('/top'))return [tops,400,30*60000];
  return [lists,128,300000];
}
export async function metadata(url: string, options: {params?: Record<string, unknown>} = {}): Promise<Metadata> {
  const key = url + JSON.stringify(options.params);
  const [catalog,limit,ttl]=cacheFor(url);
  const hit = catalog.get(key);
  if(hit){
    catalog.delete(key);
    if(hit.expires>Date.now()){
      catalog.set(key,hit);
      return hit.value;
    }
  }
  const running = pending.get(key);
  if (running) return running;
  const request = musicMetadata(url, { ...options, timeout: 6000 }).then(({data}) => {
    if (data?.error) console.warn('[Deezer]', data.error.code, data.error.type);
    const value = { blocked: /\/album\/\d+$/.test(url) && (!data || !!data.error || !data.genres || excludedRecording(data)), data: { data: Array.isArray(data?.data) ? data.data : (data?.genres?.data??[]) } };
    if (value.data.data.length && !data.error && !value.blocked) {
      if (catalog.size >= limit) catalog.delete(catalog.keys().next().value!);
      catalog.set(key, {expires: Date.now() + ttl, value});
    }
    return value;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

const DEEZER_API = 'https://api.deezer.com';

/**
 * Calcula un score de similitud entre dos nombres de artista (0-1)
 */
export function calculateMatchScore(requested: string, returned: string): number {
  const norm1 = normalizeName(requested);
  const norm2 = normalizeName(returned);
  
  if (norm1 === norm2) return 1.0;
  
  // Substring matching - MÁS RESTRICTIVO
  if (norm1.includes(norm2) || norm2.includes(norm1)) {
    const shorter = norm1.length < norm2.length ? norm1 : norm2;
    const longer = norm1.length < norm2.length ? norm2 : norm1;
    
    // Si uno es substring pero el largo es significativamente más grande (>30%),
    // probablemente sea otro artista (ej: "prince" vs "princeroyce")
    if (longer.length > shorter.length * 1.3) {
      // Penalizar substring parcial
      return 0.65;
    }
    
    return 0.95;
  }
  
  const parts1 = norm1.split(/\s+/).filter(p => p.length > 2);
  const parts2 = norm2.split(/\s+/).filter(p => p.length > 2);
  
  if (parts1.length === 0 || parts2.length === 0) return 0;
  
  const commonParts = parts1.filter(p => parts2.includes(p));
  const overlapRatio = commonParts.length / Math.max(parts1.length, parts2.length);
  
  if (overlapRatio >= 0.5) return 0.8 + (overlapRatio * 0.15);
  return Math.max(0, overlapRatio * 0.6);
}

function normalizeName(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'');
}

export function artistMatchesSelection(selectedArtist: string, actualArtist: string): boolean {
  const selectedNormalized = normalizeName(selectedArtist);
  const actualNormalized = normalizeName(actualArtist);

  if (selectedNormalized === actualNormalized) {
    return true;
  }

  const aliases = ARTIST_NAME_ALIASES[selectedArtist] || [];
  if (aliases.some(alias => normalizeName(alias) === actualNormalized)) {
    return true;
  }

  const reverseAliases = Object.entries(ARTIST_NAME_ALIASES).find(([, values]) =>
    values.some(alias => normalizeName(alias) === selectedNormalized)
  );

  if (reverseAliases) {
    const [canonicalName, canonicalAliases] = reverseAliases;
    if (normalizeName(canonicalName) === actualNormalized) {
      return true;
    }
    if (canonicalAliases.some(alias => normalizeName(alias) === actualNormalized)) {
      return true;
    }
  }

  return calculateMatchScore(selectedArtist, actualArtist) >= 0.95;
}


function normalizeSongIdentity(name: string, artist: string): string {
  const cleanName = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const cleanArtist = artist
    .toLowerCase()
    .replace(/feat\.?/g, ',')
    .replace(/ft\.?/g, ',')
    .replace(/ x /g, ',')
    .replace(/&/g, ',')
    .split(',')
    .map((part) => part.replace(/[^a-z0-9]+/g, ' ').trim())
    .filter(Boolean)
    .sort()
    .join('|');
  return `${cleanName}::${cleanArtist}`;
}

const ARTIST_NAME_ALIASES: { [key: string]: string[] } = {
  'The Beatles': ['The Beatles', 'Beatles', 'The Fab Four'],
  'The Rolling Stones': ['The Rolling Stones', 'Rolling Stones', 'The Stones'],
  'Led Zeppelin': ['Led Zeppelin', 'Led Zepplin', 'Led-Zeppelin'],
  'Pink Floyd': ['Pink Floyd', 'The Pink Floyd'],
  'David Bowie': ['David Bowie', 'Bowie', 'David Robert Jones'],
  'The Who': ['The Who', 'Who', 'The Who Sings'],
  'AC/DC': ['AC/DC', 'ACDC', 'AC DC', 'acdc'],
  'Metallica': ['Metallica', 'METALLICA'],
  'Aerosmith': ['Aerosmith', 'AEROSMITH'],
  'Guns N\' Roses': ['Guns N\' Roses', 'Guns N Roses', 'Guns and Roses', 'Guns Roses'],
  'Queen': ['Queen', 'Queen Greatest Hits'],
  'Jimi Hendrix': ['Jimi Hendrix', 'Jimi Hendrix Experience', 'Hendrix'],
  'Deep Purple': ['Deep Purple', 'Deep Purpel'],
  'The Doors': ['The Doors', 'Doors'],
  'U2': ['U2', 'U 2'],
  'Bruce Springsteen': ['Bruce Springsteen', 'Springsteen', 'Bruce Frederick Springsteen'],
  'Fleetwood Mac': ['Fleetwood Mac', 'Fleetwood-Mac', 'Fleetwood'],
  'The Police': ['The Police', 'Police'],
  'Dire Straits': ['Dire Straits', 'Dire Strait'],
  'Black Sabbath': ['Black Sabbath', 'Black Sabbath and More'],
  'Iron Maiden': ['Iron Maiden', 'IRON MAIDEN'],
  'Pearl Jam': ['Pearl Jam', 'Pearl-Jam'],
  'Radiohead': ['Radiohead', 'Radiohead Thom Yorke'],
  'Linkin Park': ['Linkin Park', 'Linkin-Park'],
  'Bon Jovi': ['Bon Jovi', 'Bon-Jovi'],
  'Van Halen': ['Van Halen', 'Van-Halen', 'Vanhalen'],
  'Red Hot Chili Peppers': ['Red Hot Chili Peppers', 'Red Hot Chilli Peppers', 'RHCP'],
  'Journey': ['Journey', 'Journey Band'],
  'The Kinks': ['The Kinks', 'Kinks'],
  'Genesis': ['Genesis', 'Genesis Plus'],
  'Elton John': ['Elton John', 'Elton', 'Reginald Kenneth Dwight'],
  'Nirvana': ['Nirvana', 'Nirvana Kurt Cobain'],
  'George Michael': ['George Michael', 'George Michael Careless'],
  'Muse': ['Muse', 'MUSE', 'Muse Simulation'],
  'Foo Fighters': ['Foo Fighters', 'Foo-Fighters'],
  'Green Day': ['Green Day', 'Green-Day'],
  'Coldplay': ['Coldplay', 'Cold-Play'],
  'Oasis': ['Oasis', 'Oasis (What\'s the Story)'],
  'Blur': ['Blur', 'Blur Damon Albarn'],
  'The Beach Boys': ['The Beach Boys', 'Beach Boys', 'Beach Boys The']
};

// Listas revisadas con las referencias de género e identidad en el propio catálogo.
// El orden editorial no afecta al sorteo de cada partida.
const genreCatalog: Record<string, {artists: {name:string}[]}> = JSON.parse(
  readFileSync(new URL('../data/genreArtists.json', import.meta.url), 'utf8')
);
export const GENRE_ARTISTS: Record<string,string[]> = Object.fromEntries(
  Object.entries(genreCatalog).map(([genre, entry]) => [genre, entry.artists.map(artist => artist.name)])
);

// Mapeo de años a IDs de playlist en Deezer
export const yearPlaylistMap: Record<number, string> = {
  1960: '15049579303',
  1961: '15049606603',
  1962: '15049668783',
  1963: '15049679003',
  1964: '15049687403',
  1965: '15049696823',
  1966: '15049718563',
  1967: '15049759923',
  1968: '15049768383',
  1969: '15049775003',
  1970: '15049803363',
  1971: '15049809803',
  1972: '15049815683',
  1973: '15049841383',
  1974: '15049855563',
  1975: '15049869143',
  1976: '15049875503',
  1977: '15049880383',
  1978: '15049884343',
  1979: '15049891103',
  1980: '15049895483',
  1981: '15049903103',
  1982: '15049906043',
  1983: '15049911943',
  1984: '15049917983',
  1985: '15049920203',
  1986: '15049924143',
  1987: '15049927103',
  1988: '15049929763',
  1989: '15049934603',
  1990: '15049938383',
  1991: '15049941763',
  1992: '15049951783',
  1993: '15049961643',
  1994: '15049971043',
  1995: '15049979943',
  1996: '15049984763',
  1997: '15049993103',
  1998: '15050001563',
  1999: '15050005863',
  2000: '15050007963',
  2001: '15050016183',
  2002: '15050025763',
  2003: '15050033603',
  2004: '15050036983',
  2005: '15050045343',
  2006: '15050050903',
  2007: '15050057223',
  2008: '15050062083',
  2009: '15050067923',
  2010: '15050073343',
  2011: '15050080963',
  2012: '15050086563',
  2013: '15050095883',
  2014: '15050104103',
  2015: '15050110623',
  2016: '15050120903',
  2017: '15051230463',
  2018: '15051243643',
  2019: '15051259283',
  2020: '15051272523',
  2021: '15051288943',
  2022: '15051312323',
  2023: '15051331663',
  2024: '15051346563',
  2025: '15051365383',
  2026: '16200684123',
};

const GENRE_TOP = 25;

// Aceptamos remasterizaciones de la grabación original. Las etiquetas de
// versiones se filtran sin descartar títulos como "Live Forever" o "Alive".
const variant = /(?:[([–—-]\s*)(?:[^()[\]]*?\s)?(?:remix|mix|live|en vivo|acoustic|unplugged|karaoke|instrumental|demo|cover|bootleg|sped up|slowed|nightcore|mashup|dub|rework|track by track)\b/i;

export async function genreTop(id: number, artist: string, offset=0): Promise<Song[]> {
  const {data} = await metadata(`${DEEZER_API}/artist/${id}/top`, {params:{limit:GENRE_TOP,index:offset}});
  const songs: Song[] = [];
  for (const [index, track] of data.data.slice(0, GENRE_TOP).entries()) {
    if (!track?.id || !track.title || !track.preview?.trim()) continue;
    if (!artistMatchesSelection(artist, track.artist?.name ?? '')) continue;
    if (excludedRecording(track) || !validVersion(track.title,track.album?.title,track.title_version) || variant.test(track.title) || /\b(?:remix|karaoke|bootleg)\b/i.test(track.title)) continue;
    songs.push({
      id:String(track.id), name:track.title, artist:track.artist.name,
      previewUrl:track.preview, albumId:track.album?.id, genrePosition:offset + index + 1,
      albumArt:track.album?.cover_big || track.album?.cover_medium || track.album?.cover || '',
      spotifyUrl:track.link || '', isrc:track.isrc, albumName:track.album?.title
    });
  }
  return songs;
}

// Un sorteo por artista. El orden del proveedor solo delimita el top.
export function genreNames(genre:string){
  const key=Object.keys(GENRE_ARTISTS).find(k=>clean(k)===clean(genre));
  return key?fisherYatesShuffle([...GENRE_ARTISTS[key]]):[];
}
export async function genreArtist(name:string){
  const result=await metadata(DEEZER_API+'/search/artist',{params:{q:name,limit:50}});
  return result.data.data.filter(a=>a.id && a.name && !excludedRecording(a) && clean(a.name)===clean(name))
    .sort((a,b)=>(b.nb_fan||0)-(a.nb_fan||0))[0] as {id:number;name:string}|undefined;
}
export async function searchByGenre(genre:string,limit=2000):Promise<Song[]>{
  const out:Song[]=[];
  for(const name of genreNames(genre)){
    const artist=await genreArtist(name);
    if(artist)out.push(...await genreTop(artist.id,artist.name));
    if(out.length>=limit)break;
  }
  return out.slice(0,limit);
}
async function playlistSongs(year: number, limit: number): Promise<Song[]> {
  const playlist = yearPlaylistMap[year];
  if (!playlist) return [];
  try {
    const response = await metadata(DEEZER_API + '/playlist/' + playlist + '/tracks', {params:{limit}});
    return response.data.data.filter(track => track.preview && track.title && track.artist?.name)
      .map(track => ({
        id: String(track.id), name: track.title, artist: track.artist.name, previewUrl: track.preview,
        albumArt: track.album?.cover_big || track.album?.cover_medium || track.album?.cover || '',
        spotifyUrl: track.link, isrc: track.isrc,
      }));
  } catch (error) {
    console.warn('[Deezer] Error al consultar lista', year, (error as Error).message);
    return [];
  }
}

// Las listas anuales del juego incluyen hasta treinta canciones.
export async function searchByYear(year: number, _limit: number = 30): Promise<Song[]> {
  return playlistSongs(year, Math.max(100,_limit));
}

export async function searchByDecade(startYear: number, endYear: number, limit: number = 50): Promise<Song[]> {
  const songs: Song[] = [];
  for (let first = startYear; first <= endYear; first += 3) {
    const years = Array.from({length: Math.min(3, endYear - first + 1)}, (_, i) => first + i);
    const lists = await Promise.all(years.map(year => playlistSongs(year, limit)));
    songs.push(...lists.flat());
  }
  return songs;
}

export async function getTopTracks(limit: number = 20): Promise<Song[]> {
  try {
    console.log('Getting top tracks from Deezer');
    
    // Obtener el chart global de Deezer
    const response = await metadata(`${DEEZER_API}/chart/0/tracks`, {
      params: { limit }
    });

    if (!response.data.data || response.data.data.length === 0) {
      console.log('No top tracks found');
      return [];
    }

    const tracks = response.data.data
      .filter((track: any) => track.preview)
      .map((track: any) => ({
        id: track.id.toString(),
        name: track.title,
        artist: track.artist.name,
        previewUrl: track.preview,
        albumArt: track.album?.cover_big || track.album?.cover_medium || track.album?.cover || '',
        spotifyUrl: track.link,
          isrc: track.isrc,
      }));

    console.log(`Found ${tracks.length} top tracks`);
    return tracks;
  } catch (error) {
    console.error('Error in getTopTracks:', error);
    return [];
  }
}

export async function getTopArtists(limit: number = 20): Promise<Array<{name: string; image: string}>> {
  const artistNames = [
    'Bruno Mars',
    'Bad Bunny',
    'The Weeknd',
    'Rihanna',
    'Taylor Swift',
    'Justin Bieber',
    'Lady Gaga',
    'Coldplay',
    'Billie Eilish',
    'Drake',
    'J Balvin',
    'Ariana Grande',
    'Ed Sheeran',
    'David Guetta',
    'Shakira',
    'Kendrick Lamar',
    'Maroon 5',
    'Eminem',
    'SZA',
    'Calvin Harris'
  ];

  try {
    // Buscar imagen para cada artista en Deezer
    const artists = await Promise.all(
      artistNames.slice(0, limit).map(async (name) => {
        try {
          const response = await metadata(`${DEEZER_API}/search/artist`, {
            params: { q: name, limit: 1 }
          });
          
          if (response.data.data && response.data.data.length > 0) {
            const artist = response.data.data[0];
            return {
              name: name,
              image: artist.picture_medium || artist.picture || artist.picture_small || ''
            };
          }
        } catch (err) {
          // Ignorar errores individuales y devolver sin imagen
        }
        
        return { name: name, image: '' };
      })
    );

    return artists;
  } catch (error) {
    console.error('Error getting top artists:', error);
    return defaultTopArtists().slice(0, limit);
  }
}

function defaultTopArtists(): Array<{name: string; image: string}> {
  return [
    { name: 'Bruno Mars', image: '' },
    { name: 'Bad Bunny', image: '' },
    { name: 'The Weeknd', image: '' },
    { name: 'Rihanna', image: '' },
    { name: 'Taylor Swift', image: '' },
    { name: 'Justin Bieber', image: '' },
    { name: 'Lady Gaga', image: '' },
    { name: 'Coldplay', image: '' },
    { name: 'Billie Eilish', image: '' },
    { name: 'Drake', image: '' },
    { name: 'J Balvin', image: '' },
    { name: 'Ariana Grande', image: '' },
    { name: 'Ed Sheeran', image: '' },
    { name: 'David Guetta', image: '' },
    { name: 'Shakira', image: '' },
    { name: 'Kendrick Lamar', image: '' },
    { name: 'Maroon 5', image: '' },
    { name: 'Eminem', image: '' },
    { name: 'SZA', image: '' },
    { name: 'Calvin Harris', image: '' }
  ];
}

export async function searchArtists(query: string, limit: number = 10): Promise<Array<{name: string; image: string}>> {
  if (!query || query.length < 2) return [];
  
  try {
    const response = await metadata(`${DEEZER_API}/search/artist`, {
      params: { q: query, limit }
    });

    if (!response.data.data || response.data.data.length === 0) {
      return [];
    }

    return response.data.data.filter((artist:any)=>!excludedRecording(artist)).map((artist: any) => ({
      name: artist.name,
      image: artist.picture_medium || artist.picture || artist.picture_small || ''
    }));
  } catch (error) {
    console.error('Error searching artists:', error);
    return [];
  }
}

const genreOptions = [...new Set(['colombiano','rock','rock en español','pop','pop latino','k-pop','j-pop',
  ...Object.keys(GENRE_ARTISTS).filter(g=>g!=='rock en espanol')])];

export async function getTopGenres(limit: number = 20): Promise<string[]> {
  return genreOptions.slice(0,limit);
}

export async function searchGenres(query: string): Promise<string[]> {
  const key=clean(query??'').replaceAll(' ','');
  if(!key)return getTopGenres(30);
  return genreOptions.filter(g=>clean(g).replaceAll(' ','').includes(key));
}

// Perfil para Versus. No pide pistas adicionales.
export async function artistProfile(name: string) {
  const response = await metadata(DEEZER_API + '/search/artist', { params: { q: name, limit: 50 } });
  const hit = response.data.data.find(row => row.name?.toLowerCase() === name.trim().toLowerCase());
  if (!hit) return;
  return { id: Number.isSafeInteger(hit.id) ? hit.id : undefined, image: hit.picture_big || hit.picture_medium || '' };
}

// Consultar álbumes, EP y sencillos en cada partida.
export async function albumMilestones(id: number, name: string) {
  const response = await axios.get(DEEZER_API + '/artist/' + id + '/albums', {params:{limit:100},timeout:6000});
  if(!Array.isArray(response.data?.data)) return [];
  const today = new Date().toISOString().slice(0,10);
  const kinds=new Map([['album','el álbum'],['ep','el EP'],['single','el sencillo']]);
  const albums = response.data.data.filter((row:any) =>
    kinds.has(row.record_type) && Number.isSafeInteger(row.id) && row.id > 0 &&
    typeof row.title === 'string' && row.title.trim() && !/deluxe|remaster|anniversary|karaoke/i.test(row.title) &&
    /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(row.release_date) &&
    row.release_date <= today && (!row.artist?.id || row.artist.id === id));
  const facts:Fact[] = albums.map((row:any) => ({
    fact: 'En ' + row.release_date.slice(0,4) + ', ' + name + ' lanzó ' + kinds.get(row.record_type) + ' «' + row.title + '».',
    eventKey:releaseKey(name,row.title,row.release_date.slice(0,4),row.record_type),
    source: 'https://www.deezer.com/album/' + row.id
  })).filter((item:{fact:string}) => item.fact.length <= 115);
  const full=albums.filter((row:any)=>row.record_type!=='single');
  const sample=fisherYatesShuffle<{id:number}>(full.length?full:albums).slice(0,2);
  const details=await Promise.all(sample.map(async row=>{
    try {
      const {data}=await axios.get(DEEZER_API+'/album/'+row.id,{timeout:3500,maxContentLength:1500000});
      return albumDetails(data,id,row.id);
    } catch { return []; }
  }));
  return [...facts,...details.flat()];
}

// Usar solo ediciones completas para comparar canciones dentro del disco.
export function albumDetails(album:any,artistId:number,albumId:number):Fact[] {
  if(album?.id!==albumId || album.artist?.id!==artistId || !album.title?.trim?.()) return [];
  const source='https://www.deezer.com/album/'+albumId;
  const title='«'+album.title+'»';
  const facts:Fact[]=[];
  const add=(category:string,fact:string)=>{
    if(fact.length<=115) facts.push({category,fact,source});
  };
  if(typeof album.label==='string' && album.label.trim()) add('labels',title+' se publicó con el sello '+album.label.trim()+'.');
  const tracks=album.tracks?.data;
  if(!Array.isArray(tracks) || tracks.length!==album.nb_tracks || tracks.length<2 || album.tracks.next ||
    !tracks.every(track=>typeof track?.title==='string' && track.title.trim() && Number.isInteger(track.duration) && track.duration>0)) return facts;
  const time=(seconds:number)=>Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  const total=tracks.reduce((sum,track)=>sum+track.duration,0);
  add('album',title+' reúne '+tracks.length+' pistas que suman '+Math.floor(total/60)+' min y '+total%60+' s.');
  add('sequence','«'+tracks[0].title+'» abre '+title+' y «'+tracks.at(-1).title+'» lo cierra.');
  const sorted=[...tracks].sort((a,b)=>a.duration-b.duration);
  const short=sorted[0], long=sorted.at(-1);
  if(long.duration>sorted.at(-2).duration) add('duration','La pista más larga de '+title+' es «'+long.title+'» ('+time(long.duration)+').');
  if(short.duration<sorted[1].duration) add('duration','La pista más corta de '+title+' es «'+short.title+'» ('+time(short.duration)+').');
  return facts;
}
