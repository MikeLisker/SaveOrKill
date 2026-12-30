import {fisherYatesShuffle} from './shuffle.js';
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
  for(const {fact,source,eventKey,category} of items) {
    const id=createHash('sha256').update(eventKey ?? clean(fact)).digest('hex');
    if(!pool.has(id)) pool.set(id,{fact,source,category:category??(eventKey?'release':'history')});
  }
}

type Memory={ids:string[]; last:string; streak:number};
const recent=new Map<string,Memory>();
export type Ticket={id:string; memory?:Memory};

// Una vuelta por categoría, en orden aleatorio, hasta reunir diez hitos.
export function shortlist(key:string,pool:Pool):string[] {
  const memory=recent.get(key);
  const previous=memory?.ids??[];
  const fresh=[...pool.keys()].filter(id=>!previous.includes(id));
  if(!fresh.length) return previous.filter(id=>pool.has(id)).slice(0,1);
  const groups=new Map<string,string[]>();
  for(const id of fresh){
    const kind=pool.get(id)!.category??'history';
    if(!groups.has(kind)) groups.set(kind,[]);
    groups.get(kind)!.push(id);
  }
  // Cortar rachas de cualquier tipo si hay alternativas nuevas.
  if(memory && memory.streak>=2 && groups.size>1) groups.delete(memory.last);
  const total=fresh.filter(id=>groups.has(pool.get(id)!.category??"history"));
  if(total.length<=10) return total;
  const result:string[]=[];
  while(result.length<10){
    for(const [kind,ids] of fisherYatesShuffle([...groups])){
      const index=Math.floor(Math.random()*ids.length);
      result.push(ids.splice(index,1)[0]);
      if(!ids.length) groups.delete(kind);
      if(result.length===10) break;
    }
  }
  return result;
}

// Preparar no consume el hito. Solo se registra el que ve la sala.
export function prepareTicket(key:string,pool:Pool):Ticket|undefined {
  const list=shortlist(key,pool);
  if(list.length) return {id:list[Math.floor(Math.random()*list.length)],memory:recent.get(key)};
}

export function draw(key:string,pool:Pool,ticket?:Ticket):Fact|undefined {
  const memory=recent.get(key);
  // Si otra sala terminó antes, comprobar de nuevo las exclusiones.
  const pick=ticket && ticket.memory===memory ? ticket : prepareTicket(key,pool);
  if(!pick) return;
  const {fact,source,category='history'}=pool.get(pick.id)!;
  const ids=[...(memory?.ids??[]).filter(id=>id!==pick.id),pick.id].slice(-5);
  recent.delete(key);
  recent.set(key,{ids,last:category,streak:memory?.last===category?memory.streak+1:1});
  if(recent.size>500) recent.delete(recent.keys().next().value!);
  return {fact,source};
}
