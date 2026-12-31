import {collect,draw,prepareTicket,topicKey,type Pool,type Ticket} from './factRotation.js';
import type { Voter } from './highlight.js';
import type { GameConfig, Room, Round } from './types.js';
import { albumMilestones, artistProfile } from './deezer.js';
import { topics, additionalFacts, editionFact, type Fact } from './musicHistory.js';

type Result = Partial<Fact> & {images?: string[]};
type Story = {
  covers:string[][]; photos:string[]; pools:Pool[]; keys:string[]; tickets:(Ticket|undefined)[];
  attempts:number[]; winner?:number; notify?:()=>void; result?:Result;
};
const stories = new WeakMap<Room, Story>();
export function clearStory(room: Room) { stories.delete(room); }

function accept(room:Room,data:Story,i:number,items:Fact[]) {
  if(!items.length || stories.get(room)!==data) return;
  if(data.result && (data.result.fact || data.winner!==i)) return;
  collect(data.pools[i],items);
  if(data.result) {
    Object.assign(data.result,draw(data.keys[i],data.pools[i]));
    data.notify?.();
  }
}

export async function prepareStory(room: Room, config: GameConfig, notify?:()=>void) {
  const selections=topics(config);
  const data:Story={covers:[[],[]],photos:[],pools:selections.map(()=>new Map()),
    keys:selections.map(topicKey),tickets:[],notify,attempts:[0,0]};
  stories.set(room,data);
  await Promise.all(selections.map(async (topic,i)=>{
    if(typeof topic.name!=='string'||!topic.name.trim()) return;
    const history=additionalFacts(topic).then(pool=>accept(room,data,i,pool));
    const releases=async () => {
      if(topic.type!=='artist') return;
      const profile=await artistProfile(topic.name);
      if(stories.get(room)!==data || !profile) return;
      if(config.selectionType==='versus' && profile.image) {
        data.photos[i]=profile.image;
        if(data.result?.images && data.winner===undefined){
          data.result.images[i]=profile.image;
          data.notify?.();
        }
      }
      if(!profile.id || data.result?.fact) return;
      accept(room,data,i,await albumMilestones(profile.id,topic.name));
    };
    await Promise.allSettled([history,releases()]);
    if(stories.get(room)!==data || data.result) return;
    data.tickets[i]=prepareTicket(data.keys[i],data.pools[i]);
    if(!data.pools[i].size) console.warn('[history] Sin hitos',topic.type,i);
  }));
}

// Conservar el orden de los rivales aunque se mezclen las portadas en pantalla.
export async function prepareEditions(room:Room,round:Round,order?:[string,string]) {
  const data=stories.get(room);
  const config=room.gameConfig;
  if(!data || !config || (config.selectionType==='versus' && !order)) return;
  await Promise.all(topics(config).map(async(topic,i)=>{
    if(data.result?.fact || (data.tickets[i] && data.pools[i].size>=10)) return;
    const limit=data.pools[i].size<6?6:3;
    if(data.attempts[i]>=limit) return;
    const songs=order?round.songs.filter(song=>song.id===order[i]):round.songs;
    for(const song of songs){
      if(data.pools[i].size>=10 || stories.get(room)!==data || data.attempts[i]>=limit || data.result?.fact) break;
      data.attempts[i]++;
      try {
        const extra=await editionFact(topic,song);
        accept(room,data,i,extra);
        if(extra.length && !data.result && stories.get(room)===data) data.tickets[i]=prepareTicket(data.keys[i],data.pools[i]);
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
  if(duel && a===b) return data.result={images:[0,1].map(i=>data.photos[i]||data.covers[i][0]||'')};
  const side=!duel || (room.gameConfig?.mode==='eliminate'?a<b:a>b) ? 0 : 1;
  const selected=data.pools[side] && draw(data.keys[side],data.pools[side],data.tickets[side]);
  if(!selected) console.warn("[history] Esperando hito",room.gameConfig?.selectionType,side);
  data.winner=side;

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
