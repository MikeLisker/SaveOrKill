import {createHash} from 'node:crypto';
import type { Voter } from './highlight.js';
import type { GameConfig, Room, Round } from './types.js';
import { albumMilestones, artistProfile } from './deezer.js';
import { topics, additionalFacts, editionFact, type Fact } from './musicHistory.js';

type Result = Partial<Fact> & {images?: string[]};
type Story = { covers:string[][]; photos:string[]; facts:{pool:Fact[];pick?:Fact;turn:number;priority:number}[]; attempts:number[]; winner?:number; notify?:()=>void; result?:Result };
const stories = new WeakMap<Room, Story>();
// Solo se guardan huellas de los hitos mostrados, nunca un catálogo de respuestas.
const recent=new Map<string,number>();
const fingerprint=(item:Fact)=>createHash('sha256').update(item.fact.toLowerCase()).digest('hex');
let turn=0;
function choose(pool:Fact[]):Fact|undefined {
  const options=[...new Map(pool.map(item=>[fingerprint(item),item])).values()];
  if(!options.length) return;
  const age=(item:Fact)=>recent.get(fingerprint(item))??0;
  const fresh=options.filter(item=>!age(item));
  const list=fresh.length?fresh:options.sort((a,b)=>age(a)-age(b)).slice(0,Math.max(1,options.length-5));
  const highlights=list.filter(item=>!item.source.includes('musicbrainz.org/'));
  const albums=list.filter(item=>item.fact.includes('salió el álbum'));
  const picks=highlights.length?highlights:albums.length?albums:list;
  return picks[Math.floor(Math.random()*picks.length)];
}
export function clearStory(room: Room) { stories.delete(room); }

function remember(selected:Fact) {
  const key=fingerprint(selected);
  recent.delete(key);
  recent.set(key,++turn);
  if(recent.size>500) recent.delete(recent.keys().next().value!);
}

// Si el resumen ya salió vacío, completar el mismo ganador una sola vez.
function accept(room:Room,data:Story,i:number,pool:Fact[],priority:number) {
  if(!pool.length || stories.get(room)!==data) return;
  if(data.result && (data.result.fact || data.winner!==i)) return;
  if((data.facts[i]?.priority??0)>=priority) return;
  const pick=choose(pool);
  if(!pick) return;
  if(data.result) {
    remember(pick);
    Object.assign(data.result,pick);
    data.notify?.();
  } else data.facts[i]={pool,pick,turn,priority};
}

export async function prepareStory(room: Room, config: GameConfig, notify?:()=>void) {
  const data:Story={covers:[[],[]],photos:[],facts:[],notify,attempts:[0,0]};
  stories.set(room,data);
  await Promise.all(topics(config).map(async (topic,i)=>{
    if(typeof topic.name!=='string'||!topic.name.trim()) return;
    const primary=additionalFacts(topic).then(pool=>accept(room,data,i,pool,3));
    const backup=async () => {
      if(topic.type!=='artist') return;
      const profile=await artistProfile(topic.name);
      if(stories.get(room)!==data || !profile) return;
      if(config.selectionType==='versus' && profile.image) data.photos[i]=profile.image;
      if(!profile.id || data.facts[i]?.priority===3 || data.result?.fact) return;
      accept(room,data,i,await albumMilestones(profile.id,topic.name),2);
    };
    await Promise.allSettled([primary,backup()]);
    if(!data.facts[i] && !data.result) console.warn('[history] Sin hito principal',topic.type,i);
  }));
}

// Conservar el orden de los rivales aunque se mezclen las portadas en pantalla.
export async function prepareEditions(room:Room,round:Round,order?:[string,string]) {
  const data=stories.get(room);
  const config=room.gameConfig;
  if(!data || !config || (config.selectionType==='versus' && !order)) return;
  await Promise.all(topics(config).map(async(topic,i)=>{
    if(data.facts[i] || data.attempts[i]>=3) return;
    const songs=order?round.songs.filter(song=>song.id===order[i]):round.songs;
    for(const song of songs){
      if(stories.get(room)!==data || data.facts[i] || data.attempts[i]>=3 || data.result?.fact) break;
      data.attempts[i]++;
      try {
        accept(room,data,i,await editionFact(topic,song),1);
      } catch(error) {
        console.warn('[history] Error de edición',topic.type,(error as Error).message);
      }
    }
  }));
}

export function trackDuel(room:Room, round:Round, order?:[string,string]) {
  const data=stories.get(room);
  if (!data || !order) return;
  order.forEach((id,i)=>{
    const cover=round.songs.find(s=>s.id===id)?.albumArt;
    if (cover && !data.covers[i].includes(cover) && data.covers[i].length<4) data.covers[i].push(cover);
  });
}

export function story(room:Room,a:number,b:number):Result {
  const data=stories.get(room);
  if(!data) return {};
  if(data.result) return data.result;
  const duel=room.gameConfig?.selectionType==='versus';
  if(duel && a===b) return data.result={};
  const side=!duel || (room.gameConfig?.mode==='eliminate'?a<b:a>b) ? 0 : 1;
  const prepared=data.facts[side];
  // Otra sala puede haber mostrado el mismo hito mientras se jugaba.
  const selected=prepared && prepared.pick && (recent.get(fingerprint(prepared.pick))??0)>prepared.turn
    ? choose(prepared.pool):prepared?.pick;
  if(selected) remember(selected);
  else console.warn("[history] Esperando hito",room.gameConfig?.selectionType,side);
  data.winner=side;
  data.facts=[];
  const images=data.photos[side]?[data.photos[side]]:data.covers[side];
  return data.result={...selected,...(duel?{images}:{})};
}

type Award = { title: string; detail: string; people: {name:string; avatar?:number}[] };
export function podium(list: Voter[], room: Room) {
  const total = list.length + (room.players ?? []).filter(p => !list.some(v => v.id === p.id)).length;
  const awards: Award[] = [];
  const add = (title:string, detail:string, winners:Voter[]) =>
    awards.push({ title, detail, people:winners.map(({name,avatar}) => ({name,avatar})) });
  const seconds = (n:number) => (n / 1000).toFixed(2).replace('.', ',') + ' s';
  if (total === 1 && list.length) return { awards, best: list[0].best };
  const pairs = list.flatMap((one,i) => list.slice(i+1).map(two => {
    let shared = 0, same = 0;
    for (const [r,song] of one.picks) if (two.picks.has(r)) {
      shared++;
      if (two.picks.get(r) === song) same++;
    }
    return {one,two,shared,same};
  })).filter(p => p.shared).sort((a,b) => b.same-a.same || b.same/b.shared-a.same/a.shared);
  const pair = pairs[0];
  if (total === 2) return {awards, affinity: pair && {same:pair.same,shared:pair.shared}};
  if (list.length < 2) return {awards};
  const avg = (v:Voter) => Math.round(v.elapsed/v.rounds);
  const min = Math.min(...list.map(avg)), max = Math.max(...list.map(avg));
  if (min !== max) {
    add('El velocista', seconds(min) + ' de media', list.filter(v=>avg(v)===min));
    add('El indeciso', seconds(max) + ' de media', list.filter(v=>avg(v)===max));
  }
  const scores = list.map(v => {
    let matches=0, rounds=0;
    for (const [r,song] of v.picks) {
      const count = new Map<string,number>();
      for (const vote of r.votes) count.set(vote.songId,(count.get(vote.songId) ?? 0)+1);
      const sorted = [...count].sort((a,b)=>b[1]-a[1]);
      if (r.votes.length < 2 || sorted[0][1] === sorted[1]?.[1]) continue;
      rounds++;
      if (sorted[0][0] === song) matches++;
    }
    return {v,rounds,ratio:matches/rounds};
  }).filter(s=>s.rounds);
  const high=Math.max(...scores.map(s=>s.ratio)), low=Math.min(...scores.map(s=>s.ratio));
  if (high > low) {
    for (const ratio of [high,low]) add(ratio===high?'La voz del pueblo':'El rebelde',
      Math.round(ratio*100)+' % con la opción más votada',scores.filter(s=>s.ratio===ratio).map(s=>s.v));
  }
  if (pair?.same) {
    const tied=pairs.filter(p=>p.same===pair.same && p.shared===pair.shared);
    const duos = tied.map(p=>p.one.name + ' y ' + p.two.name);
    add('Almas gemelas', pair.same+' de '+pair.shared+' votos en común',
      [...new Set(tied.flatMap(p=>[p.one,p.two]))]);
    if (tied.length > 1 && tied.length < pairs.length) {
      awards[awards.length-1].detail += ' · ' + duos.join(' / ');
    }
  }
  return {awards};
}
