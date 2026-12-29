import { discography } from './discography.js';
import axios from 'axios';
import { milestones, albums, albumSource } from './milestones.js';
import type {GameConfig} from './types.js';

export type Fact = {fact:string; source:string};
type Topic = {type:string; name:string; end?:number};
const normalize = (s:string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').trim()
  .replace(/^hip hop$/, 'hip-hop').replace(/^regueton$/, 'reggaeton');
const catalog = milestones.map(([year,genres,artists,fact,source])=>({
  year, genre:genres.split(',').map(normalize), artist:artists.split(',').map(normalize),fact,source
}));
for(const [year,artist,album] of albums) {
  catalog.push({year,artist:[normalize(artist)],genre:[],source:albumSource,
    fact:'En '+year+', «'+album+'»'+(artist?' de '+artist:'')+' ganó el Grammy al álbum del año.'});
}

export function topics(config: GameConfig): Topic[] {
  const type=config.selectionType;
  if (type==='versus') {
    const duel=config.versusConfig;
    return duel ? [duel.option1,duel.option2].map(name=>({type:duel.type,name})) : [];
  }
  if (type==='genre'||type==='artist') return [{type,name:config[type] ?? ''}];
  const range=type==='year'?config.yearRange:config.decadeRange;
  return range ? [{type,name:String(range.start),end:range.end}] : [];
}

export function lookup(topic:Topic): Fact[] {
  const {type,name}=topic;
  if (typeof name!=='string' || !name.trim()) return [];
  const key=normalize(name);
  const from=parseInt(name,10);
  const to=(topic.end ?? from)+(type==='decade'?9:0);
  return catalog.filter(row=>type==='artist'||type==='genre' ? row[type].includes(key)
    : row.year>0 && row.year>=from && row.year<=to).map(({fact,source})=>({fact,source}));
}

const cache=new Map<string,{until:number;request:Promise<Fact[]>}>();
async function wiki(params:Record<string,string>) {
  const {data}=await axios.get('https://www.wikidata.org/w/api.php',{
    params:{...params,format:'json'},timeout:4500,maxContentLength:5000000,
    headers:{'User-Agent':'SaveOrKill/1.0 (music history; local game)'}
  });
  return data;
}
async function artistFacts(name:string):Promise<Fact[]> {
  const {search=[]}=await wiki({action:'wbsearchentities',language:'es',uselang:'es',search:name,limit:'8'});
  const candidates=search.filter((item:{id:string;label:string;description:string})=>
    /^Q\d+$/.test(item.id) && normalize(item.label||'')===normalize(name)
    && /cantante|músic[oa]|banda|grupo musical|raper[oa]|compositor|singer|musician|rock band|rapper|disc.jockey/i.test(item.description||''));
  if(candidates.length>1) return [];
  if(!candidates.length) return discography(name);
  const id=candidates[0].id;
  const result=await wiki({action:'wbgetentities',ids:id,props:'claims'});
  const claims=result.entities?.[id]?.claims;
  const mbid=claims?.P434?.find((s:{rank:string})=>s.rank!=='deprecated')?.mainsnak?.datavalue?.value;
  const [prizes,releases]=await Promise.all([
    awards(name,id,claims).catch(()=>[]),
    discography(name,mbid).catch(()=>[])
  ]);
  return [...prizes,...releases];
}

async function awards(name:string,id:string,claims:any):Promise<Fact[]> {
  const prizes=new Map<string,{year:string; nomination:boolean}>();
  const won=claims?.P166 ?? [];
  for (const award of [...won,...(claims?.P1411 ?? [])]) {
    const prize=award.mainsnak?.datavalue?.value?.id;
    const date=award.qualifiers?.P585?.[0]?.datavalue?.value;
    const year=date?.time?.match(/^\+(\d{4})-/)?.[1];
    if (award.rank!=='deprecated' && prize && year && date.precision>=9 && +year<=new Date().getFullYear()) {
      const nomination=!won.includes(award);
      if (!nomination || !prizes.has(prize)) prizes.set(prize,{year,nomination});
    }
  }
  if (!prizes.size) return [];
  const ids=[...prizes.keys()].slice(0,40);
  const {entities}=await wiki({action:'wbgetentities',ids:ids.join('|'),props:'labels',languages:'es|en'});
  return ids.flatMap(q=>{
    const labels=entities?.[q]?.labels;
    const title=labels?.es?.value || labels?.en?.value;
    if (!title || title.length>95 || !/grammy|brit award|premio|music award|rock and roll hall of fame|música|mtv|jun[oó] award/i.test(title)) return [];
    const {year,nomination}=prizes.get(q)!;
    const action=nomination?' obtuvo una nominación a ':' recibió el reconocimiento ';
    return [{fact:'En '+year+', '+name+action+'«'+title+'».',source:'https://www.wikidata.org/wiki/'+id+(nomination?'#P1411':'#P166')}];
  });
}

export function additionalFacts(topic:Topic):Promise<Fact[]> {
  if (topic.type!=='artist'||typeof topic.name!=='string'||!topic.name.trim()||topic.name.length>100) return Promise.resolve([]);
  const key=normalize(topic.name);
  const prior=cache.get(key);
  if(prior && prior.until>Date.now()) return prior.request;
  if(cache.size>=200) cache.delete(cache.keys().next().value!);
  const request=artistFacts(topic.name.trim()).catch(()=>discography(topic.name.trim())).then(facts=>{
    if(!facts.length && cache.get(key)?.request===request) cache.delete(key);
    return facts;
  }).catch(()=>{
    cache.delete(key);
    return [];
  });
  cache.set(key,{request,until:Date.now()+3600000});
  return request;
}
