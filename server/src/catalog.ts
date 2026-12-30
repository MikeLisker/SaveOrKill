import {fisherYatesShuffle} from './shuffle.js';
import {periodMatch,chartYear,genreMatch,supportsGenre,suitablePlaylist} from './classification.js';
import axios from 'axios';
import type {Song} from './types.js';
import {clean,songKey,unique,validVersion,excludedRecording} from './songRules.js';
import {metadata,searchByGenre,yearPlaylistMap} from './deezer.js';
import {readFileSync} from 'node:fs';
import {musicMetadata} from './musicMetadata.js';

const base='https://api.deezer.com';
const searches:Record<string,string[]>={
  colombiano:['folclor colombiano','cumbia colombiana','música andina colombiana','vallenato clásico colombiano','bambuco colombiano','porro colombiano','carranga colombiana','joropo colombiano','música tradicional colombiana','gaitas colombianas','tropical colombiano','bullerengue colombiano'],
  pop:['pop hits','pop international','pop rock','pop classics','pop essentials','pop hits 2000s'],
  'pop latino':['pop latino','latin pop','pop en español'],
  'k pop':['k-pop','kpop hits'], 'j pop':['j-pop','jpop hits'],
  rock:['rock classics','rock hits','rock essentials','classic rock','rock anthems','rock legends'], popular:['música popular colombiana','popular colombiano'],
  'rock en espanol':['rock en español','rock latino'], electronic:['electronic hits','electrónica'],
  classical:['classical music','música clásica'],reggaeton:['reggaeton','reggaetón clásicos'],
  'r b':['R&B hits','R&B classics'], 'hip hop':['hip hop hits','hip-hop classics']
};
function convert(t:any):Song|undefined{
  if(excludedRecording(t)||!t?.id||!t.artist?.name||!t.preview?.trim()||!validVersion(t.title,t.album?.title,t.title_version))return;
  return {id:String(t.id),name:t.title,artist:t.artist.name,albumName:t.album?.title,
    albumArt:t.album?.cover_big||t.album?.cover_medium||t.album?.cover||'',spotifyUrl:t.link||'',
    previewUrl:t.preview,isrc:t.isrc,rank:Number(t.rank)||0,
    credits:(t.contributors??[]).filter((a:any)=>!a.role||/^(main|featured)$/i.test(a.role)).map((a:any)=>a.name).filter(Boolean)};
}
async function list(path:string,params:Record<string,string|number>){
  try{return (await metadata(base+path,{params})).data.data}
  catch{return []}
}
async function batches<T,R>(entries:T[],size:number,fn:(x:T)=>Promise<R>){
  const output:R[]=[];
  for(let i=0;i<entries.length;i+=size) output.push(...await Promise.all(entries.slice(i,i+size).map(fn)));
  return output;
}

// Dos listas distintas deben coincidir en la misma canción, no solo en el artista.
async function popRockSongs(){
  const lists=await list('/search/playlist',{q:'pop rock',limit:25});
  const ids=new Set<number>();
  for(const p of lists.sort((a,b)=>(b.nb_fans||0)-(a.nb_fans||0))){
    const title=clean(p.title??'');
    if(p.id && p.nb_tracks>=20 && suitablePlaylist('pop',title) &&
       /\b(pop rock|rock pop)\b/.test(title) && !/\b(covers|tribute|karaoke|remixes|instrumental)\b/.test(title))ids.add(p.id);
    if(ids.size===5)break;
  }
  const pages=await batches([...ids],3,id=>list('/playlist/'+id+'/tracks',{limit:100}));
  const seen=new Set<string>(),confirmed=new Set<string>();
  for(const page of pages){
    const songs=new Set<string>();
    for(const t of page){
      const song=convert(t);
      if(song)songs.add(songKey(song));
    }
    for(const key of songs){
      if(seen.has(key))confirmed.add(key);
      seen.add(key);
    }
  }
  if(!confirmed.size)return confirmed;
  // Algunas listas de pop rock simplemente mezclan ambos géneros.
  const popLists=await list('/search/playlist',{q:'pop hits',limit:25});
  const popIds=new Set<number>();
  for(const p of popLists){
    const title=clean(p.title??'');
    if(p.id && p.nb_tracks>=20 && suitablePlaylist('pop',title) && /\bpop\b/.test(title) &&
      !/\b(rock|covers|tribute|karaoke|remixes|instrumental)\b/.test(title))popIds.add(p.id);
    if(popIds.size===3)break;
  }
  const hits=await batches([...popIds],3,id=>list('/playlist/'+id+'/tracks',{limit:100}));
  const supported=new Set<string>();
  for(const t of hits.flat()){
    const song=convert(t);
    if(song && confirmed.has(songKey(song)))supported.add(songKey(song));
  }
  return supported;
}

export async function genreSongs(genre:string,needed:number):Promise<Song[]> {
  const key=clean(genre);
  const crossover=key==='rock'||key==='pop'?popRockSongs():undefined;
  const terms=searches[key]??[genre,genre+' hits',genre+' classics'];
  const queries=['rock','pop','colombiano'].includes(key)?terms:[...new Set([...terms,genre+' clásicos',genre+' éxitos',genre+' nuevos'])];
  const lists=await batches(queries,3,async q=>{
    const rows=await list('/search/playlist',{q,limit:25});
    const names=key==='colombiano'?['colombia']:key==='popular'?['popular colombiana','popular colombiano']:key==='rock en espanol'?['rock en espanol','rock latino']:key==='pop latino'?['pop latino','latin pop','pop en espanol']:[key,clean(q.split(/ hits| classics/)[0])];
    return rows.filter(p=>{
      const title=clean(p.title??'');
      return suitablePlaylist(key,title) && p.id && p.nb_tracks>=20 && (key!=='colombiano' || !/\b(?:urbano|urbana|reggaeton|trap|tropipop|pop|rock|latam|internacional|global|top 100|crossover)\b/.test(title)) && names.some(n=>n==='colombia'?title.includes(n):(' '+title+' ').includes(' '+n+' ')) &&
        !/\b(tribute|karaoke|covers|remixes|nightcore|sped up|instrumental|lo fi)\b/.test(title);
    }).sort((a,b)=>(b.nb_fans||0)-(a.nb_fans||0));
  });
  const ids=new Set<number>();
  const maxLists=key==='colombiano'?20:18;
  // Conservar las fuentes principales y rotar las secundarias.
  for(const group of lists)group.splice(2,group.length,...fisherYatesShuffle(group.slice(2)));
  for(let i=0;i<25 && ids.size<maxLists;i++) for(const group of fisherYatesShuffle(lists)){
    if(group[i] && ids.size<maxLists)ids.add(group[i].id);
  }
  const pages=await batches([...ids],3,id=>list('/playlist/'+id+'/tracks',{limit:100}));
  const presence=new Map<string,number>();
  const rows=new Map<string,{song:Song;count:number}>();
  for(const page of pages){
    const seen=new Set<string>(),performers=new Set<string>();
    for(const t of page){
      const song=convert(t);if(!song)continue;
      performers.add(clean(song.artist));
      const k=songKey(song);if(seen.has(k))continue;
      seen.add(k);
      const row=rows.get(k)??{song,count:0};
      row.count++;
      if((song.rank??0)>(row.song.rank??0))row.song=song;
      rows.set(k,row);
    }
    for(const name of performers)presence.set(name,(presence.get(name)??0)+1);
  }
  // Evitar que una única lista genérica introduzca éxitos internacionales.
  const consensus=key==='colombiano';
  const candidates=unique([...rows.values()]
    .filter(row=>!consensus || (presence.get(clean(row.song.artist))??0)>=2 || (key==='colombiano' && /bambuco|porro|cumbia|gaita|joropo|carranga|vallenato|folclor/.test(clean(row.song.albumName??''))))
    .sort((a,b)=>b.count-a.count || (b.song.rank??0)-(a.song.rank??0)).map(x=>({...x.song,sources:x.count,artistSources:presence.get(clean(x.song.artist))})));
  // El catálogo de artistas anterior solo se activa si las listas no alcanzan.
  if(!['colombiano','pop latino','j pop'].includes(key) && (candidates.length<needed || new Set(candidates.map(s=>clean(s.artist))).size<Math.min(needed,12))){
    const backup=await searchByGenre(key);
    candidates.push(...unique(backup).sort((a,b)=>(a.genrePosition??20)-(b.genrePosition??20)));
  }
  const mixed=await crossover;
  return unique(candidates).filter(s=>supportsGenre(s,key) && !(key==='rock' && mixed?.has(songKey(s)))).map((song,i,a)=>({...song,popRock:mixed?.has(songKey(song)),selectionGenre:key,tier:i<a.length*.2?0:i<a.length*.5?1:2}));
}

type Entry={artist:string;name:string;refs:Record<string,string>};
function yearItems(year:number):Song[]{
  try{
    const dir=process.env.SAVEORKILL_CATALOG;
    const file=dir?dir+'/'+year+'.json':new URL('../data/years/'+year+'.json',import.meta.url);
    const items:Entry[]=JSON.parse(readFileSync(file,'utf8'));
    return items.map(({artist,name,refs},i):Song=>{
      const ids=[...new Set([refs[yearPlaylistMap[year]],...Object.values(refs)].filter(x=>/^\d+$/.test(x)))];
      return {id:ids[0],name,artist,manual:!!refs[yearPlaylistMap[year]],releaseYear:year,tier:i<20?0:i<50?1:2,
        references:ids,previewUrl:null,albumArt:'',spotifyUrl:''};
    }).filter(x=>x.id && (chartYear(x)??year)>=year);
  }catch{return []}
}

export async function periodSongs(start:number,decade:boolean){
  const years=Array.from({length:decade?10:1},(_,i)=>start+i).filter(y=>yearPlaylistMap[y]);
  const results=await batches(years,3,async year=>{
    const items=yearItems(year);
    if(items.length)return items;
    const rows=await list('/playlist/'+yearPlaylistMap[year]+'/tracks',{limit:100});
    return rows.map(convert).filter((s):s is Song=>!!s).map((s,i)=>({...s,releaseYear:year,tier:i<20?0:i<50?1:2}));
  });
  return unique(results.flat());
}

// HEAD no descarga el audio. No seguir enlaces arbitrarios de terceros.
export async function previewAvailable(url:string):Promise<boolean>{
  let endpoint:URL;
  try{ endpoint=new URL(url) }catch{return false}
  if(endpoint.protocol!=='https:' || endpoint.port || endpoint.username || endpoint.password ||
     !/^cdnt?-preview(?:-[a-z0-9]+)?\.dzcdn\.net$/i.test(endpoint.hostname))return false;
  try{
    const response=await axios.head(url,{timeout:2200,maxRedirects:0,validateStatus:()=>true});
    if(response.status===405)return true; // El proveedor no ofrece HEAD.
    const mime=String(response.headers['content-type']??'');
    return response.status>=200 && response.status<300 && response.headers['content-length']!=='0'
      && (!mime || /^(audio\/|application\/octet-stream)/i.test(mime));
  }catch{return false}
}

// Comprobar metadatos y renovar la URL antes de emitir una ronda común.
// No se guardan fragmentos ni se consulta audio desde el servidor.
export async function resolveTrack(song:Song):Promise<Song|undefined>{
  if(excludedRecording(song))return;
  for(const id of (song.references??[song.id]).slice(0,3)){
    if(!/^\d+$/.test(id))continue;
    for(let attempt=0;attempt<2;attempt++){
      try{
        const {data}=await musicMetadata(base+'/track/'+id,{timeout:3200,maxContentLength:250000});
        if(data.error?.code===4)throw Error('Cuota');
        const track=convert(data);
        if(track && track.id===id && songKey(track)===songKey(song) && periodMatch(song,data.release_date) && await genreMatch(song,track,data.album?.id) && await previewAvailable(track.previewUrl!)){
          return {...track,popRock:song.popRock,sources:song.sources,artistSources:song.artistSources,selectionGenre:song.selectionGenre,releaseYear:song.releaseYear,tier:song.tier,genrePosition:song.genrePosition};
        }
        break;
      }catch{
        if(attempt===0)await new Promise(r=>setTimeout(r,400));
      }
    }
  }
}
