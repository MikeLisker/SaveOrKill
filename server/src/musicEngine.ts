import type {GameConfig,Room,Song} from './types.js';
import {genreSongs,periodSongs,resolveTrack} from './catalog.js';
import {artistDeck,recency,roomHistory,rememberRound} from './artistMode.js';
import {clean,keys,unique} from './songRules.js';
import {fisherYatesShuffle} from './shuffle.js';

type Mode=Exclude<GameConfig['selectionType'],'versus'>;
type Plan={type:Mode; pools:Song[][]; history:Set<string>[]; seen:Set<string>; period?:number};
const plans=new WeakMap<Room,Plan>();
export function clearPlan(room:Room){plans.delete(room)}

async function source(room:Room,type:Mode,value:string,n:number,rounds:number){
  if(type==='artist')return artistDeck(room,value,n,rounds);
  if(type==='genre')return genreSongs(value,n*rounds);
  return periodSongs(parseInt(value,10),type==='decade');
}

export async function planGame(room:Room,config:GameConfig){
  const {selectionType:mode,songsPerRound:n,versusConfig:duel}=config;
  const vs=mode==='versus';
  const type=vs?duel?.type:mode;
  if(!type || !['artist','genre','year','decade'].includes(type) || !Number.isInteger(n)||n<2||n>6 || (vs && n!==2))return false;
  const range=!vs && (type==='year'?config.yearRange:type==='decade'?config.decadeRange:null);
  if(!vs && (type==='year'||type==='decade') && !range)return false;
  const step=type==='year'?1:10;
  if(range && (!Number.isInteger(range.start)||!Number.isInteger(range.end)||range.start<1960||range.end>2025||
      range.end<range.start||range.start%step||range.end%step))return false;
  const wanted=range?(range.end-range.start)/step+1:config.totalRounds??20;
  if(!Number.isInteger(wanted)||wanted<1||wanted>(range?66:20))return false;
  const values=vs?[duel!.option1,duel!.option2]:[range?String(range.start):config.artist && type==='artist'?config.artist:config.genre??''];
  if(values.some(v=>typeof v!=='string'||!v.trim()||v.length>100))return false;
  if(vs && (clean(values[0])===clean(values[1]) || ((type==='year'||type==='decade') && values.some(v=>!/^\d{4}s?$/.test(v) || parseInt(v)<1960 || parseInt(v)>2025 || type==='decade' && parseInt(v)%10!==0))))return false;
  const pools=await Promise.all(values.map(v=>source(room,type,v,vs?1:n,range?1:wanted)));
  if(room.gameConfig!==config)return false;
  const plan:Plan={type,pools,history:[...roomHistory(room)],seen:new Set(),period:range?range.start:undefined};
  plans.set(room,plan);
  const capacity=vs?Math.min(pools[0].length,pools[1].length,Math.floor(unique(pools.flat()).length/2)):
    Math.floor(pools[0].length/n);
  if(!capacity)return false;
  room.totalRounds=range?wanted:Math.min(wanted,capacity);
  if(type==='genre'&&!vs){
    const counts=new Map<string,number>();
    for(const s of pools[0])counts.set(clean(s.artist),(counts.get(clean(s.artist))??0)+1);
    while(room.totalRounds && [...counts.values()].reduce((sum,c)=>sum+Math.min(c,room.totalRounds),0)<room.totalRounds*n)room.totalRounds--;
  }
  if(!room.totalRounds)return false;
  room.catalogNotice=room.totalRounds<wanted?
    'Hay música para '+room.totalRounds+(room.totalRounds===1?' ronda completa':' rondas completas')+' de las '+wanted+' que elegiste.':undefined;
  return true;
}

function artists(s:Song){return [s.artist,...(s.credits??[])].map(clean).filter(Boolean)}
function add(seen:Set<string>,song:Song){for(const k of keys(song))seen.add(k)}
function known(seen:Set<string>,song:Song){return keys(song).some(k=>seen.has(k))}

function choose(plan:Plan,pool:Song[],room:Room,round:number,chosen:Song[]){
  if(plan.type==='artist'){
    const album=chosen.at(-1)?.albumName;
    return pool.slice(0,Math.min(room.gameConfig!.songsPerRound,1+(room.totalRounds-round)*room.gameConfig!.songsPerRound)).find(s=>!album||s.albumName!==album)??pool[0];
  }
  const blocked=new Set(chosen.flatMap(artists));
  const strict=plan.type==='genre';
  let choices=pool.filter(s=>artists(s).every(a=>!blocked.has(a)));
  if(!choices.length)choices=pool.filter(s=>!chosen.some(x=>clean(x.artist)===clean(s.artist)));
  if(!choices.length&&!strict)choices=pool;
  if(!choices.length)return undefined;
  if(strict){
    for(const gap of [2,1]){
      const distant=choices.filter(s=>artists(s).every(a=>round-(room.artistRoundHistory?.get(a)??-10)>gap));
      if(distant.length){choices=distant;break}
    }
  }
  if(plan.type==='decade'){
    const other=choices.filter(s=>!chosen.some(x=>x.releaseYear===s.releaseYear));
    if(other.length)choices=other;
  }
  const tiers=plan.type==='year'?[choices]:[0,1,2].map(t=>choices.filter(s=>s.tier===t));
  const weights=tiers.map((group,i)=>group.length?[.6,.3,.1][i]:0);
  let categoryRoll=Math.random()*weights.reduce((sum,w)=>sum+w,0);
  const category=weights.findIndex(w=>(categoryRoll-=w)<0);
  const scored=(tiers[category]??choices).map(song=>({
    song, weight:recency(song,plan.history)*
      (room.artistRoundHistory?.has(clean(song.artist))?1:1.2)
  }));
  let roll=Math.random()*scored.reduce((sum,row)=>sum+row.weight,0);
  return (scored.find(row=>(roll-=row.weight)<0)??scored.at(-1))?.song;
}

// Confirmar la ronda completa antes de registrar usos o difundirla.
export async function nextSongs(room:Room,round:number){
  const plan=plans.get(room),config=room.gameConfig;
  if(!plan||!config)return;
  const vs=config.selectionType==='versus';
  const period=plan.period===undefined?undefined:plan.period+(round-1)*(plan.type==='year'?1:10);
  const pools=period!==undefined && round>1?[await periodSongs(period,plan.type==='decade')]:plan.pools;
  if(plans.get(room)!==plan)return;
  for(let attempt=0;attempt<(vs?2:1);attempt++){
    const picked:Song[]=[];
    const rejected=new Set<string>();
    const sides=vs?(attempt?[1,0]:[0,1]):Array(config.songsPerRound).fill(0);
    for(let batch=0;batch<4 && picked.filter(Boolean).length<sides.length;batch++){
      const locked=new Set(plan.seen);
      const selected=picked.filter(Boolean);
      selected.forEach(s=>add(locked,s));
      const tasks:{song:Song;index:number}[]=[];
      for(const side of sides){
        const index=vs?side:selected.length;
        if(!vs && selected.length>=sides.length)break;
        if(vs && picked[index])continue;
        const available=pools[side].filter(s=>!known(locked,s)&&!rejected.has(s.id));
        const song=choose(plan,available,room,round,selected);
        if(!song)break;
        selected.push(song);
        add(locked,song);
        tasks.push({song,index});
      }
      if(!tasks.length)break;
      const resolved=await Promise.all(tasks.map(t=>resolveTrack(t.song)));
      if(plans.get(room)!==plan)return;
      const confirmed=new Set(plan.seen);
      picked.filter(Boolean).forEach(s=>add(confirmed,s));
      resolved.forEach((s,i)=>{
        rejected.add(tasks[i].song.id);
        if(!s || known(confirmed,s))return;
        if(plan.type==='genre' && picked.some(p=>p && artists(s).some(a=>artists(p).includes(a))))return;
        add(confirmed,s);
        if(vs)picked[tasks[i].index]=s;
        else picked.push(s);
      });
    }
    if(picked.filter(Boolean).length!==sides.length)continue;
    for(const s of picked){
      add(plan.seen,s);
      room.usedSongIds.add(s.id);
      for(const a of artists(s))room.artistRoundHistory?.set(a,round);
    }
    rememberRound(room,picked,round===1);
    const order: [string,string]|undefined=vs?[picked[0].id,picked[1].id]:undefined;
    return {songs:fisherYatesShuffle(picked),order};
  }
}
