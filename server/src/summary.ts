import type { Voter } from './highlight.js';
import type { GameConfig, Room, Round } from './types.js';
import { artistProfile } from './deezer.js';
import { topics, lookup, additionalFacts, type Fact } from './musicHistory.js';

type Result = Partial<Fact> & {images?: string[]};
type Story = { covers:string[][]; photos:string[]; facts:(Fact | undefined)[]; result?:Result };
const stories = new WeakMap<Room, Story>();
const last = new WeakMap<Room,string>();
export function clearStory(room: Room) { stories.delete(room); }

export function prepareStory(room: Room, config: GameConfig) {
  const data:Story={covers:[[],[]],photos:[],facts:[]};
  stories.set(room,data);
  // La búsqueda comienza con la partida. Nunca esperar a la red al mostrar resultados.
  topics(config).forEach((topic,i)=>{
    const choose=(pool:Fact[])=>{
      const fresh=pool.filter(entry=>entry.fact!==last.get(room));
      const list=fresh.length?fresh:pool;
      return list[Math.floor(Math.random()*list.length)];
    };
    const local=lookup(topic);
    data.facts[i]=choose(local);
    if(topic.type!=='artist' || typeof topic.name!=='string' || !topic.name.trim()) return;
    void additionalFacts(topic).then(extra=>{
      if(data.result || !extra.length) return;
      // Dar a la discografía un solo espacio entre los hitos, aunque haya muchos sencillos.
      const releases=extra.filter(f=>f.source.startsWith('https://musicbrainz.org/'));
      const pool=[...local,...extra.filter(f=>!releases.includes(f))];
      if(releases.length) pool.push(choose(releases));
      data.facts[i]=choose(pool);
    });
    if(config.selectionType==='versus') void artistProfile(topic.name).then(profile=>{
      if(profile?.image) data.photos[i]=profile.image;
    }).catch(()=>{});
  });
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
  const selected=data.facts[side];
  if(selected) last.set(room,selected.fact);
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
