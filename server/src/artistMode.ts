import {musicMetadata} from './musicMetadata.js';
import {clean,songKey as identity,validVersion,excludedRecording} from './songRules.js';
import { fisherYatesShuffle } from './shuffle.js';
import axios from 'axios';
import type { Room, Song } from './types.js';
import { artistMatchesSelection, calculateMatchScore } from './deezer.js';

import {candidate,type Candidate,type Discography} from './artistLive.js';
const reservesByDeck=new WeakMap<Song[],Discography>();
export function liveCandidates(deck:Song[]){return reservesByDeck.get(deck)}

type Catalog = { concerts?:Discography; top: Song[]; albums: Song[]; requested?:number };
type Entry = { expires: number; catalog: Catalog };
const cache = new Map<string, Entry>();
const pending = new Map<string, Promise<Catalog>>();
const recent = new WeakMap<Room, Set<string>[]>();
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function rows(path: string, params: Record<string, string | number>, attempts = 2): Promise<any[]> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const { data } = await musicMetadata('https://api.deezer.com' + path, { params, timeout: 4500 });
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

async function fetchCatalog(name: string, minimum:number): Promise<Catalog> {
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
  const live:Candidate[]=[];
  const seen = new Set<string>();
  function add(list: Song[], track: any, album = track?.album, genrePosition?:number) {
    const concert=candidate(track,album,artist);
    if(concert){live.push(concert);return}
    if (!track?.id || !track.title || !track.preview?.trim() || !artistMatchesSelection(artist.name, track.artist?.name || '')) return;
    if(excludedRecording(track)||excludedRecording(artist)||!validVersion(track.title,album?.title,track.title_version)) return;
    const song: Song = {
      genrePosition, id: String(track.id), artist: artist.name, name: track.title, previewUrl: track.preview,
      albumArt: album?.cover_big || album?.cover_medium || album?.cover || '',
      spotifyUrl: track.link || '', isrc: track.isrc, albumName: album?.title
    };
    const keys = ['id:' + song.id, identity(song)];
    if (song.isrc) keys.push('isrc:' + song.isrc);
    const duplicate = keys.some(k => seen.has(k));
    keys.forEach(k => seen.add(k));
    if (!duplicate) list.push(song);
  }
  hits.forEach((t,i) => add(top,t,t?.album,i+1));
  // Primero los discos completos. Los sencillos suelen coincidir con el top.
  const queue = fisherYatesShuffle(releases.filter(a => a?.id)).sort((a,b) =>
    Number(b.record_type === 'album') - Number(a.record_type === 'album'));
  const initial=queue.length;
  const target=Math.max(40,Math.ceil(minimum*1.5),minimum-top.length+6);
  const deadline = Date.now() + 18000;
  async function worker() {
    while (queue.length && Date.now() < deadline) {
      if(initial-queue.length>=10 && albums.length>=target)break;
      const album = queue.shift();
      const tracks = await rows('/album/' + album.id + '/tracks', { limit: 100 });
      tracks.forEach(t => add(albums, t, album));
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  console.log('[Artista]', artist.name, 'top:', top.length, 'adicionales:', albums.length, 'pendientes:', queue.length);
  return { top, albums, concerts:{artist:{name:artist.name,id:artist.id},live} };
}

async function catalogFor(name: string, minimum: number): Promise<Catalog> {
  const key = name.trim().toLowerCase();
  const now = Date.now();
  for (const [k, entry] of cache) if (entry.expires <= now) cache.delete(k);
  const hit = cache.get(key);
  if (hit && Math.max(hit.catalog.requested??0,hit.catalog.top.length+hit.catalog.albums.length)>=minimum) return hit.catalog;
  const running = pending.get(key);
  if (running) return running;
  const request = fetchCatalog(name,minimum).then(catalog => {
    catalog.requested=minimum;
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

// Cuotas globales. Si falta material en un grupo, el resto absorbe su cuota.
export function buildDeck(catalog: Catalog, count: number, history: Set<string>[], random = Math.random) {
  const size=Math.min(count,catalog.top.length+catalog.albums.length);
  const groups:Song[][]=[[],[],[],catalog.albums];
  catalog.top.forEach((song,i)=>{
    const pos=song.genrePosition??i+1;
    groups[pos<=10?0:pos<=25?1:2].push(song);
  });
  const targets=[.25,.20,.15,.40].map(f=>size*f);
  const quota=targets.map((v,i)=>Math.min(groups[i].length,Math.floor(v)));
  for(let left=size-quota.reduce((s,x)=>s+x,0);left>0;left--){
    let best=-1;
    for(let i=0;i<4;i++){
      if(groups[i].length>quota[i] && (best<0 || targets[i]-quota[i]>targets[best]-quota[best]+1e-8))best=i;
    }
    if(best<0)break;
    quota[best]++;
  }
  const albums=new Map<string,number>();
  const deck:Song[]=[];
  groups.forEach((group,i)=>{
    const pool=group.map(song=>({song,rank:-Math.log(1-random())/Math.max(.000001,recency(song,history))}));
    const score=(p:typeof pool[number])=>p.rank*(1+.5*(albums.get(p.song.albumName??'')??0));
    for(let n=0;n<quota[i];n++){
      const best=pool.reduce((j,p,k)=>score(p)<score(pool[j])?k:j,0);
      const song=pool.splice(best,1)[0].song;
      deck.push(song);
      if(song.albumName)albums.set(song.albumName,(albums.get(song.albumName)??0)+1);
    }
  });
  return fisherYatesShuffle(deck, random);
}

export function recency(song:Song,history:Set<string>[]){
  const age=history.findIndex(game=>game.has(identity(song)) || game.has('id:'+song.id) || !!song.isrc && game.has('isrc:'+song.isrc) || !!song.selectionGenre && game.has('title:'+identity(song).split('/')[1]));
  return [0,.025,.08,.20][age]??1;
}

export function roomHistory(room:Room){return recent.get(room)??[]}

export async function artistDeck(room: Room, name: string, perRound: number, rounds: number) {
  const catalog = await catalogFor(name, perRound*rounds);
  const available = catalog.top.length + catalog.albums.length;
  const count = Math.min(rounds, Math.floor(available / perRound)) * perRound;
  const deck=buildDeck(catalog, count, selectionHistory(room,'artist:'+clean(name)));
  const ids=new Set(deck.map(s=>s.id));
  const reserves=fisherYatesShuffle([...catalog.top,...catalog.albums].filter(s=>!ids.has(s.id)));
  const pool=[...deck,...reserves];
  if(perRound>1 && catalog.concerts)reservesByDeck.set(pool,catalog.concerts);
  return pool;
}

const scoped=new WeakMap<Room,Map<string,Set<string>[]>>();
export function selectionHistory(room:Room,key:string){return scoped.get(room)?.get(key)??[]}

export function rememberRound(room: Room, songs: Song[], first: boolean, groups:Map<string,Song[]>=new Map()) {
  const record=(history:Set<string>[],items:Song[],start:boolean)=>{
    if(start||!history.length)history.unshift(new Set());
    for(const s of items){
      for(const k of historyKeys(s))history[0].add(k);
    }
    return history.slice(0,4);
  };
  recent.set(room,record(roomHistory(room),songs,first));
  const map=scoped.get(room)??new Map<string,Set<string>[]>();
  for(const [key,items] of groups){
    const history=record(map.get(key)??[],items,first||room.gameConfig?.selectionType==='year'||room.gameConfig?.selectionType==='decade');
    map.delete(key);
    map.set(key,history);
  }
  while(map.size>160)map.delete(map.keys().next().value!);
  scoped.set(room,map);
}

// Solo claves musicales, sin datos de jugadores, enlaces o canciones futuras.
export function resumeSelections(room:Room,input:unknown){
  if(!Array.isArray(input))return;
  const map=scoped.get(room)??new Map<string,Set<string>[]>();
  for(const pair of input.slice(0,67)){
    if(!Array.isArray(pair))continue;
    const [key,history]=pair;
    if(typeof key!=='string'||key.length>110||map.has(key)||!Array.isArray(history)||!history.length)continue;
    const games=history.slice(0,4).filter(Array.isArray).map(row=>new Set<string>(
      row.slice(0,600).filter((x:unknown)=>typeof x==='string'&&x.length<=256)));
    if(games.length&&map.size<160)map.set(key,games);
  }
  scoped.set(room,map);
}
export function historyKeys(s:Song){
  return [identity(s),'artist:'+clean(s.artist),'id:'+s.id,...(s.isrc?['isrc:'+s.isrc]:[]),
    ...(s.selectionGenre?['title:'+identity(s).split('/')[1]]:[])];
}
