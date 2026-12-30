import {createHash} from 'node:crypto';
import type {Fact, Topic} from './musicHistory.js';

function clean(value:string) {
  return value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

export function topicKey(topic:Topic) {
  const raw=typeof topic.name==='string'?topic.name:'';
  const name=topic.type==='decade'?String(parseInt(raw,10)):clean(raw);
  return JSON.stringify([topic.type,name,topic.end && String(topic.end)!==name?topic.end:null]);
}

// Una edición de una canción y su sencillo del mismo año comparten identidad.
export function releaseKey(artist:string,title:string,year:string,kind:string) {
  return JSON.stringify([clean(artist),clean(title),year,kind]);
}

export type Pool = Map<string,Fact>;
export function collect(pool:Pool,items:Fact[]) {
  for(const {fact,source,eventKey} of items) {
    const id=createHash('sha256').update(eventKey ?? clean(fact)).digest('hex');
    if(!pool.has(id)) pool.set(id,{fact,source});
  }
}

// Solo huellas de lo mostrado, compartidas entre normal y Versus por selección.
const recent=new Map<string,string[]>();
export function draw(key:string,pool:Pool):Fact|undefined {
  if(!pool.size) return;
  const previous=recent.get(key)??[];
  const available=[...pool.keys()].filter(id=>!previous.includes(id));
  // Si todos se han visto, volver al menos reciente de los disponibles.
  const id=available.length?available[Math.floor(Math.random()*available.length)]
    :previous.find(id=>pool.has(id))!;
  recent.delete(key);
  recent.set(key,[...previous.filter(p=>p!==id),id].slice(-5));
  if(recent.size>500) recent.delete(recent.keys().next().value!);
  return pool.get(id);
}
