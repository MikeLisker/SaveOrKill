import type {Song} from './types.js';
import {clean,excludedRecording,songKey,validVersion} from './songRules.js';
import {musicMetadata} from './musicMetadata.js';
import {previewAvailable} from './catalog.js';
import {fisherYatesShuffle} from './shuffle.js';

export type Candidate = {id:string; artistId:string; artist:string; albumId:string; name:string};
const live = /^(?:live|en vivo|en directo|(?:mtv )?unplugged)(?: |$)/;
const unofficial = /\b(?:bootleg|unofficial|no oficial|unauthorized|tribute|tributo|karaoke|demo|remix|instrumental|rehearsal|soundcheck|cover|sped up|slowed|radio broadcast)\b/;
const label = /\s*(?:[([]|\s[-–—:]\s)((?:live|en vivo|en directo|(?:mtv )?unplugged)\b[^)\]]*)[)\]]?\s*$/i;

function studioTitle(title:string){
  return title.replace(label,'').trim();
}
function marked(track:any,album:any){
  return live.test(clean(track.title_version||'')) || label.test(track.title) ||
    label.test(album.title||'') || /^(?:live(?:$| (?:at|from|in|on)\b)|en (?:vivo|directo)\b|(?:mtv )?unplugged\b)/.test(clean(album.title||''));
}

// Solo referencias de la discografía del propio artista. No se consulta nada aquí.
export function candidate(track:any,album:any,artist:any):Candidate|undefined{
  if(!album?.id || !track?.id || !track.title || track.artist?.id!==artist.id ||
    !marked(track,album) || excludedRecording(track) || excludedRecording(album))return;
  const name=studioTitle(track.title);
  if(!validVersion(name) || unofficial.test(clean([track.title,track.title_version,album.title].join(' '))))return;
  return {id:String(track.id),artistId:String(artist.id),artist:artist.name,albumId:String(album.id),name};
}

async function details(path:string){
  try{return (await musicMetadata('https://api.deezer.com/'+path,{timeout:3200})).data}
  catch{return undefined}
}
const origins=new WeakMap<Song,Candidate>();
export function isLive(s:Song){return origins.has(s)}
export function work(s:Song){return songKey(origins.get(s)??s)}

async function recording(c:Candidate):Promise<Song|undefined>{
  const t=await details('track/'+c.id);
  if(!t?.isrc || t.readable===false || String(t.id)!==c.id || String(t.artist?.id)!==c.artistId ||
    String(t.album?.id)!==c.albumId || !t.preview)return;
  const verified=candidate(t,t.album,t.artist);
  if(!verified || songKey(verified)!==songKey(c) || !await previewAvailable(t.preview))return;
  const song:Song={id:c.id,artist:c.artist,name:label.test(t.title)?t.title:c.name+' (En vivo)',
    albumName:t.album.title,albumArt:t.album.cover_big||t.album.cover_medium||t.album.cover||'',
    isrc:t.isrc,spotifyUrl:t.link||'',previewUrl:t.preview};
  origins.set(song,c);
  return song;
}
export function renewLive(song:Song){return recording(origins.get(song)!)}

export type Discography={artist:{name:string;id:number};live:Candidate[]};
const expanded=new WeakMap<Discography,Promise<Candidate[]>>();
export function expand(source:Discography){
  const cached=expanded.get(source);
  if(cached)return cached;
  const request=searchLive(source);
  expanded.set(source,request);
  return request;
}

async function searchLive(source:Discography){
  const {artist}=source;
  const candidates=source.live.slice();
  for(const term of ['live','en vivo']){
    try{
      const q='artist:"'+artist.name+'" '+term;
      const {data}=await musicMetadata('https://api.deezer.com/search',{params:{q,limit:100},timeout:3200});
      for(const t of data.data??[]){
        const c=candidate(t,t.album,artist);
        if(c)candidates.push(c);
      }
    }catch{expanded.delete(source)}
  }
  return candidates;
}

export async function* liveReserve(source:Discography,studio:Set<string>,signal:AbortSignal){
  const candidates=await expand(source);
  const albums=new Map<string,boolean>();
  const queue=fisherYatesShuffle([...new Map(candidates.map(c=>[c.id,c])).values()]).sort((a,b)=>Number(studio.has(songKey(b)))-Number(studio.has(songKey(a))));
  const deadline=Date.now()+18000;
  for(const c of queue){
    if(signal.aborted)return;
    if(Date.now()>deadline)return;
    if(!albums.has(c.albumId)){
      const album=await details('album/'+c.albumId);
      albums.set(c.albumId,!!album?.label?.trim() && String(album.id)===c.albumId &&
        String(album.artist?.id)===c.artistId && !excludedRecording(album) &&
        !unofficial.test(clean(album.title+' '+album.label)));
    }
    if(signal.aborted)return;
    if(!albums.get(c.albumId))continue;
    const song=await recording(c);
    if(song)yield song;
  }
}
