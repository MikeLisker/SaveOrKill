import type {GameConfig,Room,Song} from './types.js';
import {genreMatch} from './classification.js';
import {genreNames,genreArtist,genreTop} from './deezer.js';
import {genreSongs,popRockSongs,periodSongs,resolveTrack} from './catalog.js';
import {expand,isLive,liveReserve,renewLive,work} from './artistLive.js';
import {liveCandidates,artistDeck,historyKeys,recency,selectionHistory,rememberRound} from './artistMode.js';
import {clean,keys,unique,songKey} from './songRules.js';
import {fisherYatesShuffle} from './shuffle.js';

type Mode=Exclude<GameConfig['selectionType'],'versus'>;
type PreparedRound={songs:Song[];groups:Map<string,Song[]>;order?:[string,string]};
type Plan={
  live?:ReturnType<typeof liveReserve>;
  liveWorks:Set<string>;
  draws?:Awaited<ReturnType<typeof genreDraw>>[];
  type:Mode;
  pools:Song[][];
  scopes:string[];
  last:Map<string,number>;
  rounds:PreparedRound[];
  seen:Set<string>;
  invalid:Set<string>;
  period?:number;
  timer?:NodeJS.Timeout;
  pending:Promise<void>[];
  cancel:AbortController;
  history:Map<string,Set<string>[]>;
  onShortfall?:()=>void;
};
const plans=new WeakMap<Room,Plan>();
export function clearPlan(room:Room){
  const plan=plans.get(room);
  plans.delete(room);
  clearTimeout(plan?.timer);
  plan?.cancel.abort();
}

// Las listas solo aportan evidencia sobre el género de una grabación.
export async function genreDraw(room:Room,value:string){
  const g=clean(value),names=genreNames(g);
  const history=selectionHistory(room,'genre:'+g).slice();
  // Rock y Pop usan la coincidencia de pop rock, no necesitan las demás listas.
  const checkCrossover=g==='pop'||g==='rock';
  const evidence=new Map((checkCrossover?[]:await genreSongs(value)).map(s=>[songKey(s),s]));
  const mixed=checkCrossover?await popRockSongs():new Set<string>();
  const pool:Song[]=[];
  const deferred:Song[]=[];
  // Un artista con muchas ediciones incompatibles no bloquea a los demás.
  async function* candidates(name:string,active:()=>boolean){
    const artist=await genreArtist(name);
    if(!artist||!active())return;
    const seen=new Set<string>();
    for(const offset of [0,25]){
      if(!active())return;
      const page=unique(await genreTop(artist.id,artist.name,offset));
      for(const song of offset?page:fisherYatesShuffle(page)){
        const id=songKey(song);
        if(seen.has(id))continue;
        seen.add(id);
        const candidate={...song,selectionGenre:g,popRock:mixed.has(id),sources:evidence.get(id)?.sources};
        if(recency(candidate,history)<1){deferred.push(candidate);continue}
        yield candidate;
      }
    }
  }
  const queue=names.map(name=>({name,iterator:undefined as ReturnType<typeof candidates>|undefined}));
  const postponed:Song[]=[];
  async function take(allowed:(s:Song)=>boolean,active:()=>boolean):Promise<Song|undefined>{
    const ready=postponed.findIndex(allowed);
    if(ready>=0)return postponed.splice(ready,1)[0];
    while(queue.length && active()){
      const artist=queue.shift()!;
      try{
        for(let turn=1;turn<=3;turn++){
          if(!active())return;
          artist.iterator??=candidates(artist.name,active);
          const item=await artist.iterator.next();
          if(!active())return;
          if(item.done)break;
          const s=item.value;
          pool.push(s);
          if(allowed(s)){
            // Descartar discos incompatibles antes de pedir la ficha de cada pista.
            const eligible=!s.albumId || await genreMatch(s,s,s.albumId);
            if(!active())return;
            const track=eligible?await resolveTrack(s):undefined;
            if(track && allowed(track)){
              if(recency(track,history)===1)return track;
              deferred.push(track);
            }
          }
          if(turn===3)queue.push(artist);
        }
      }catch(error){console.warn('[Género] Falló una consulta de catálogo',g,(error as Error).message)}
    }
    // Una canción anterior solo vuelve si ya no queda una alternativa nueva.
    deferred.sort((a,b)=>recency(b,history)-recency(a,history));
    while(deferred.length && active()){
      const s=deferred.shift()!;
      if(!allowed(s))continue;
      const track=await resolveTrack(s);
      if(track && allowed(track))return track;
    }
  }
  return {pool,take,restore:(song:Song)=>postponed.push(song)};
}

async function source(room:Room,type:Mode,value:string,n:number,rounds:number){
  if(type==='artist')return artistDeck(room,value,n,rounds);

  return periodSongs(parseInt(value,10),type==='decade');
}

export async function planGame(room:Room,config:GameConfig,progress?:(done:number,total:number)=>void,onShortfall?:()=>void){
  const {selectionType:mode,songsPerRound:n,versusConfig:duel}=config;
  const vs=mode==='versus';
  const type=vs?duel?.type:mode;
  if(!type || !['artist','genre','year','decade'].includes(type) || !Number.isInteger(n)||n<2||n>6 || (vs && n!==2))return false;
  const range=!vs && (type==='year'?config.yearRange:type==='decade'?config.decadeRange:null);
  if(!vs && (type==='year'||type==='decade') && !range)return false;
  const step=type==='year'?1:10;
  if(range && (!Number.isInteger(range.start)||!Number.isInteger(range.end)||range.start<1960||range.end>2026||
      range.end<range.start||range.start%step||range.end%step))return false;
  const limit=mode==='year'?2026-1960+1:n>=5?10:n>=3?15:20;
  const wanted=range?(range.end-range.start)/step+1:config.totalRounds??limit;
  if(!Number.isInteger(wanted)||wanted<1||wanted>limit)return false;
  const values=vs?[duel!.option1,duel!.option2]:[range?String(range.start):config.artist && type==='artist'?config.artist:config.genre??''];
  if(values.some(v=>typeof v!=='string'||!v.trim()||v.length>100))return false;
  if(vs && (clean(values[0])===clean(values[1]) || ((type==='year'||type==='decade') && values.some(v=>!/^\d{4}s?$/.test(v) || parseInt(v)<1960 || parseInt(v)>2026 || type==='decade' && parseInt(v)%10!==0))))return false;
  const draws=type==="genre"?await Promise.all(values.map(v=>genreDraw(room,v))):undefined;
  const pools=draws?.map(d=>d.pool)??await Promise.all(values.map(v=>source(room,type,v,vs?1:n,range?1:wanted)));
  if(room.gameConfig!==config)return false;
  const plan:Plan={liveWorks:new Set(),type,draws,pools,cancel:new AbortController(),pending:[],history:new Map(),onShortfall,invalid:new Set(),scopes:values.map(v=>type+':'+(type==='year'||type==='decade'?parseInt(v):clean(v))),last:new Map(),rounds:[],seen:new Set(),period:range?range.start:undefined};
  // Las rondas que ya se hayan mostrado no deben cambiar el sorteo en curso.
  for(const key of plan.scopes)plan.history.set(key,selectionHistory(room,key).slice());
  plans.set(room,plan);
  let capacity=draws?wanted:vs?Math.min(pools[0].length,pools[1].length,Math.floor(unique(pools.flat()).length/2)):
    Math.floor(pools[0].length/n);
  const concerts=mode==='artist' && pools[0].length?liveCandidates(pools[0]):undefined;
  if(concerts && capacity<wanted){
    const available=concerts.live.length?concerts.live:await expand(concerts);
    if(plans.get(room)!==plan)return false;
    if(available.length)capacity=wanted;
  }
  if(!capacity)return false;
  room.totalRounds=range?wanted:Math.min(wanted,capacity);

  if(!room.totalRounds)return false;
  const initial=Math.min(2,room.totalRounds);
  for(let i=1;i<=initial;i++){
    const ready=await prepareRound(room,plan,i);
    if(plans.get(room)!==plan)return false;
    if(!ready){room.totalRounds=plan.rounds.length;break}
    plan.rounds.push(ready);
    progress?.(i,initial);
  }
  if(!plan.rounds.length)return false;
  scheduleRenewal(room,plan);
  room.catalogNotice=room.totalRounds<wanted?shortfall(room.totalRounds,wanted):undefined;
  return true;
}

function shortfall(count:number,wanted:number){
  return 'Hay música para '+count+(count===1?' ronda completa':' rondas completas')+' de las '+wanted+' que elegiste.';
}

// Una única cola por sala mantiene el orden y las exclusiones entre rondas.
// El host solo espera a la ronda solicitada, nunca a las posteriores.
function fillAhead(room:Room,plan:Plan){
  if(plan.pending.length || plan.rounds.length>=room.totalRounds)return;
  let tail=new Promise<void>(resolve=>setImmediate(resolve));
  for(let i=plan.rounds.length+1;i<=room.totalRounds;i++){
    tail=tail.then(async()=>{
      if(plans.get(room)!==plan || i>room.totalRounds)return;
      let ready:PreparedRound|undefined;
      try{ready=await prepareRound(room,plan,i)}
      catch(error){console.warn('[Catálogo] Ronda',i,(error as Error).message)}
      if(plans.get(room)!==plan)return;
      if(ready){plan.rounds.push(ready);return}
      const wanted=room.totalRounds;
      room.totalRounds=plan.rounds.length;
      room.catalogNotice=shortfall(room.totalRounds,wanted);
      plan.onShortfall?.();
    });
    plan.pending[i]=tail;
  }
}

export function pendingRound(room:Room,round:number){
  const plan=plans.get(room);
  if(!plan || round<=plan.rounds.length)return;
  return plan.pending[round];
}

export async function waitForRound(room:Room,round:number){
  const plan=plans.get(room);
  const pending=pendingRound(room,round);
  if(!plan || !pending)return;
  const {signal}=plan.cancel;
  let wake!:()=>void;
  const cancelled=new Promise<void>(resolve=>{wake=resolve});
  signal.addEventListener('abort',wake,{once:true});
  try{await Promise.race([pending,cancelled])}
  finally{signal.removeEventListener('abort',wake)}
}

const artistCache=new WeakMap<Song,string[]>();
export function artists(s:Song){
  const cached=artistCache.get(s);
  if(cached)return cached;
  const guests=s.name.match(/\b(?:feat(?:uring)?|ft)\.?\s+([^\])]+)/i)?.[1]?.split(/,| & | y /i)??[];
  const names=[...new Set([s.artist,...(s.credits??[]),...guests]
    .flatMap(n=>[n,...n.split(/;| \/ | & | feat\.? /i)])
    .map(n=>clean(n).replace(/^(?:los|las) /,'')).filter(Boolean))];
  artistCache.set(s,names);
  return names;
}
function add(seen:Set<string>,song:Song){for(const k of keys(song))seen.add(k);if(song.selectionGenre==='colombiano')seen.add('title:'+clean(song.name))}
function known(seen:Set<string>,song:Song){return keys(song).some(k=>seen.has(k))||song.selectionGenre==='colombiano'&&seen.has('title:'+clean(song.name))}

function draw<T>(items:T[],weight:(entry:T)=>number){
  const scores=items.map(weight);
  let roll=Math.random()*scores.reduce((a,b)=>a+b,0);
  return items.find((_,i)=>(roll-=scores[i])<0)??items.at(-1);
}
export function artistWeight(distance:number){
  return [0,0,0,.05,.15,.30,.50,.75][distance]??1;
}
function choose(plan:Plan,pool:Song[],round:number,chosen:Song[],history:Set<string>[]){
  const weights=new Map(pool.map(s=>[s,recency(s,history)]));
  // Agotar material nuevo antes de recuperar una selección anterior.
  const best=Math.max(...weights.values());
  if(best>=0)pool=pool.filter(s=>weights.get(s)===best);
  if(plan.type==='artist'){
    const album=chosen.at(-1)?.albumName;
    return pool.slice(0,chosen.length?3:1).find(s=>!album||s.albumName!==album)??pool[0];
  }
  const distance=(s:Song)=>Math.min(...artists(s).map(a=>round-(plan.last.get(a)??-100)));
  const unseen=pool.filter(s=>artists(s).every(a=>!plan.last.has(a)));
  if(unseen.length)pool=unseen;
  else for(const gap of [2,1]){
    const far=pool.filter(s=>distance(s)>gap);
    if(far.length){pool=far;break}
  }
  if(plan.type==='decade'){
    const other=pool.filter(s=>!chosen.some(x=>x.releaseYear===s.releaseYear));
    if(other.length)pool=other;
  }
  const groups=new Map<string,Song[]>();
  for(const song of pool){
    const key=artists(song)[0];
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(song);
  }
  const score=(s:Song)=>{
    const hit=plan.type==='year'?1:[1,.83,.62][s.tier??1];
    return (s.manual?1.8:1)*Math.max(.005,weights.get(s)!)*hit;
  };
  const options=draw([...groups.values()],songs=>{
    const a=clean(songs[0].artist);
    const previous=history.findIndex(h=>h.has('artist:'+a));
    const novelty=[.12,.35,.60,.85][previous]??1;

    return novelty*Math.max(...songs.map(s=>Math.max(.01,artistWeight(distance(s)))*score(s)));
  });
  return options && draw(options,s=>score(s)*(plan.type==='year'?1:[1,.85,.70][s.tier??1]));
}
// Completar únicamente una ronda que ya agotó sus opciones de estudio.
async function completeArtist(room:Room,plan:Plan,picked:Song[],size:number){
  const additions:Song[]=[];
  const used=new Set(plan.seen);
  const current=picked.filter(Boolean);
  current.forEach(s=>add(used,s));
  const pending=()=>plan.rounds.slice(room.currentRound?.roundNumber??0);
  const source=liveCandidates(plan.pools[0]);
  if(!source)return false;
  plan.live??=liveReserve(source,new Set(
    [...current,...pending().flatMap(r=>r.songs)].filter(s=>!isLive(s)).map(songKey)
  ),plan.cancel.signal);
  while(current.length+additions.length<size){
    const {value:song,done}=await plan.live.next();
    if(done || plans.get(room)!==plan)return false;
    if(known(used,song) || plan.liveWorks.has(work(song)))continue;
    additions.push(song);
    plan.liveWorks.add(work(song));
    add(used,song);
  }
  // Intercambiar solo dentro de rondas aún no enviadas, una vez asegurada la ronda completa.
  for(const live of additions){
    const key=work(live);
    const ready=pending().find(r=>r.songs.some(s=>!isLive(s)&&songKey(s)===key));
    const spare=ready?.songs.find(s=>!isLive(s)&&!plan.liveWorks.has(songKey(s)));
    if(ready && spare){
      const group=ready.groups.get(plan.scopes[0])!;
      ready.songs[ready.songs.indexOf(spare)]=live;
      group[group.indexOf(spare)]=live;
      current.push(spare);
    }else current.push(live);
    add(plan.seen,live);
  }
  picked.splice(0,picked.length,...current);
  return true;
}

async function prepareRound(room:Room,plan:Plan,round:number){
  const config=room.gameConfig!;
  const vs=config.selectionType==='versus';
  const period=plan.period===undefined?undefined:plan.period+(round-1)*(plan.type==='year'?1:10);
  const pools=period!==undefined && round>1?[await periodSongs(period,plan.type==='decade')]:plan.pools;
  const scopes=period===undefined?plan.scopes:[plan.type+':'+period];
  const sides=vs?[0,1]:Array<number>(config.songsPerRound).fill(0);
  const picked:Song[]=[];
  const locked=new Set(plan.seen);
  const compatible=(s:Song,selected:Song[])=>plan.type==='artist'||!selected.some(p=>p&&artists(p).some(a=>artists(s).includes(a)));
  if(plan.draws){
    const used=(s:Song)=>known(plan.seen,s)||plan.seen.has('lead:'+clean(s.artist));
    const draw=(side:number)=>plan.draws![side].take(s=>!used(s)&&compatible(s,picked),()=>plans.get(room)===plan);
    const batch=await Promise.all(sides.map(draw));
    if(plans.get(room)!==plan)return;
    for(const [i,side] of sides.entries()){
      let song=batch[i];
      if(song&&!used(song)&&!compatible(song,picked)){
          plan.draws[side].restore(song);
          song=undefined;
        }
        if(!song||used(song))song=await draw(side);
      if(!song)return;
      picked.push(song);
      plan.seen.add('lead:'+clean(song.artist));
      add(plan.seen,song);
    }
  }
  const rejected=new Set<string>();
  for(let batch=0;!plan.draws && batch<(config.selectionType==='artist'?pools[0].length:12) && picked.filter(Boolean).length<sides.length;batch++){
    if(plans.get(room)!==plan)return;
    const selected=picked.filter(Boolean);
    const tasks:{song:Song;index:number}[]=[];
    for(const [index,side] of sides.entries()){
      if(picked[index])continue;
      const pool=pools[side].filter(s=>!known(locked,s)&&!plan.invalid.has(scopes[side]+'/'+s.id)&&!rejected.has(s.id)&&compatible(s,selected));
      const song=choose(plan,pool,round,selected,plan.history.get(scopes[side])??selectionHistory(room,scopes[side]));
      if(!song)continue;
      selected.push(song);
      add(locked,song);
      tasks.push({song,index});
    }
    if(!tasks.length){
      if(vs && picked.some(Boolean)){picked.length=0;locked.clear();plan.seen.forEach(k=>locked.add(k));continue}
      break;
    }
    const resolved=await Promise.all(tasks.map(t=>resolveTrack(t.song)));
    if(plans.get(room)!==plan)return;
    resolved.forEach((s,i)=>{
      rejected.add(tasks[i].song.id);
      if(!s)plan.invalid.add(scopes[sides[tasks[i].index]]+'/'+tasks[i].song.id);
      if(!s||known(plan.seen,s)||!compatible(s,picked)||picked.some(p=>p&&p.isrc&&p.isrc===s.isrc))return;
      picked[tasks[i].index]=s;
    });
  }
  if(picked.filter(Boolean).length!==sides.length){
    if(config.selectionType!=='artist' || !pools[0].length || !await completeArtist(room,plan,picked,sides.length))return;
  }
  const groups=new Map<string,Song[]>();
  for(const [i,s] of picked.entries()){
    add(plan.seen,s);
    for(const a of artists(s))plan.last.set(a,round);
    const key=scopes[sides[i]];
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(s);
  }
  const order:[string,string]|undefined=vs?[picked[0].id,picked[1].id]:undefined;
  return {songs:fisherYatesShuffle(picked),order,groups};
}

export function roundMemory(room:Room,round:number){
  const groups=plans.get(room)?.rounds[round-1]?.groups;
  return groups?[...groups].map(([key,songs])=>[key,songs.flatMap(historyKeys)]):[];
}
export function nextArt(room:Room){
  return plans.get(room)?.rounds[room.currentRound?.roundNumber??0]?.songs[0]?.albumArt;
}
export function nextSongs(room:Room,round:number){
  const plan=plans.get(room);
  const ready=plan?.rounds[round-1];
  if(!ready||!plan)return;
  for(const s of ready.songs){
    room.usedSongIds.add(s.id);
    for(const a of artists(s))room.artistRoundHistory?.set(a,round);
  }
  if(round===1)fillAhead(room,plan);
  rememberRound(room,ready.songs,round===1,ready.groups);
  return {songs:ready.songs,order:ready.order};
}

// Revalidar solo rondas próximas. Nunca modificar una ronda ya enviada.
export function expiresSoon(s:Song){
  const expiry=s.previewUrl?.match(/exp(?:=|%3D)(\d+)/i);
  return !!expiry && Number(expiry[1])*1000-Date.now()<240000;
}
async function renew(room:Room,plan:Plan){
  const current=room.currentRound?.roundNumber??0;
  for(const ready of plan.rounds.slice(current,current+2)){
    for(const [scope,group] of ready.groups){
      for(const song of group){
        if(!expiresSoon(song))continue;
        const pending=()=>plans.get(room)===plan && (room.currentRound?.roundNumber??0)<=plan.rounds.indexOf(ready);
        if(!pending())return;
        const updated=isLive(song)?await renewLive(song):await resolveTrack({...song,references:[song.id]});
        if(!pending())return;
        if(updated && !expiresSoon(updated)){song.previewUrl=updated.previewUrl;continue}
        const side=plan.scopes.indexOf(scope);
        const pool=side>=0?plan.pools[side]:await periodSongs(parseInt(scope.split(':')[1]),plan.type==='decade');
        const rest=ready.songs.filter(x=>x!==song);
        const compatible=(s:Song)=>plan.type==='artist'||rest.every(t=>!artists(t).some(a=>artists(s).includes(a)));
        const spare=pool.filter(s=>(!plan.draws||clean(s.artist)===clean(song.artist))&&!known(plan.seen,s)&&compatible(s));
        for(const s of spare.slice(0,4)){
          const replacement=await resolveTrack(s);
          if(!pending())return;
          if(!replacement||known(plan.seen,replacement)||!compatible(replacement))continue;
          add(plan.seen,replacement);
          if(ready.order)ready.order[ready.order.indexOf(song.id)]=replacement.id;
          ready.songs[ready.songs.indexOf(song)]=replacement;
          group[group.indexOf(song)]=replacement;
          break;
        }
      }
    }
  }
}
function scheduleRenewal(room:Room,plan:Plan){
  if(plan.timer)clearTimeout(plan.timer);
  if((room.currentRound?.roundNumber??0)>=plan.rounds.length)return;
  const run=async()=>{
    if(plans.get(room)!==plan)return;
    try{await renew(room,plan)}catch{console.warn('[Catálogo] No se pudo renovar una muestra')}
    if(plans.get(room)===plan && (room.currentRound?.roundNumber??0)<plan.rounds.length){
      plan.timer=setTimeout(run,45000);
      plan.timer.unref();
    }
  };
  plan.timer=setTimeout(run,100);
  plan.timer.unref();
}
