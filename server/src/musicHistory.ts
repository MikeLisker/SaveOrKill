import {releaseKey} from './factRotation.js';
import {webHistory} from './webHistory.js';
import { discography } from './discography.js';
import axios from 'axios';
import type {GameConfig} from './types.js';

export type Fact = {fact:string; source:string; eventKey?:string};
export type Topic = {type:string; name:string; end?:number};
const normalize = (s:string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').trim()
  .replace(/^hip hop$/, 'hip-hop').replace(/^regueton$/, 'reggaeton');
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

async function wiki(params:Record<string,string>) {
  const {data}=await axios.get('https://www.wikidata.org/w/api.php',{
    params:{...params,format:'json'},timeout:4500,maxContentLength:12000000,
    headers:{'User-Agent':'SaveOrKill/1.0 (music history; local game)'}
  });
  return data;
}
async function artistFacts(name:string):Promise<Fact[]> {
  const {search=[]}=await wiki({action:'wbsearchentities',language:'es',uselang:'es',search:name,limit:'8'});
  const candidates=search.filter((item:{id:string;label:string;description:string})=>
    /^Q\d+$/.test(item.id) && normalize(item.label||'')===normalize(name)
    && /cantante|cantautor|songwriter|vocalista|intérprete musical|músic[oa]|banda|grupo musical|raper[oa]|compositor|singer|musician|rock band|rapper|disc.jockey/i.test(item.description||''));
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
  const prizes=new Map<string,{prize:string; year:string; nomination:boolean}>();
  const won=claims?.P166 ?? [];
  for (const award of [...won,...(claims?.P1411 ?? [])]) {
    const prize=award.mainsnak?.datavalue?.value?.id;
    const date=award.qualifiers?.P585?.[0]?.datavalue?.value;
    const year=date?.time?.match(/^\+(\d{4})-/)?.[1];
    if (award.rank!=='deprecated' && prize && year && date.precision>=9 && +year<=new Date().getFullYear()) {
      const nomination=!won.includes(award);
      const key=prize+':'+year;
      if (!nomination || !prizes.has(key)) prizes.set(key,{prize,year,nomination});
    }
  }
  if (!prizes.size) return [];
  const ids=[...new Set([...prizes.values()].map(p=>p.prize))].slice(0,40);
  const {entities}=await wiki({action:'wbgetentities',ids:ids.join('|'),props:'labels',languages:'es|en'});
  return [...prizes.values()].flatMap(({prize:q,year,nomination})=>{
    const labels=entities?.[q]?.labels;
    const title=labels?.es?.value || labels?.en?.value;
    if (!title || title.length>95 || !/grammy|brit award|premio|music award|rock and roll hall of fame|música|mtv|jun[oó] award/i.test(title)) return [];

    const action=nomination?' obtuvo una nominación a ':' recibió el reconocimiento ';
    return [{fact:'En '+year+', '+name+action+'«'+title+'».',source:'https://www.wikidata.org/wiki/'+id+(nomination?'#P1411':'#P166')}];
  });
}


// Consultar entidades enlazadas por la propia página del género.
export async function relatedHistory(page:string,html:string,includeOrigin=true):Promise<Fact[]> {
  const names=new Set<string>();
  for(const m of html.split('id="Referencias"')[0].matchAll(/<a\b[^>]*href="\/wiki\/[^":#]+"[^>]*title="([^"]+)"/g)){
    const name=m[1];
    if(name.length<=65 && !/[:|&]|\b\d{4}\b|^Anexo/.test(name)) names.add(name);
  }
  const titles=[...names];
  for(let i=titles.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [titles[i],titles[j]]=[titles[j],titles[i]];
  }
  const first=await genreBatch(page,titles.slice(0,38),includeOrigin);
  if(first.length>=6 || titles.length<=38) return first;
  const extra=await genreBatch(page,titles.slice(38,76),false).catch(()=>[]);
  return [...first,...extra];
}

async function genreBatch(page:string,titles:string[],includeOrigin:boolean):Promise<Fact[]> {
  const {entities}=await wiki({action:'wbgetentities',sites:'eswiki',titles:[page,...titles].join('|'),
    props:'claims|labels|sitelinks',sitefilter:'eswiki',languages:'es'});
  const items=Object.values<any>(entities??{});
  const genre=items.find(e=>e.sitelinks?.eswiki?.title===page);
  if(!genre) return [];
  const result:Fact[]=[];

  for(const e of items){
    const label=e.labels?.es?.value;
    if(!label||label.length>55) continue;
    const has=(prop:string,id:string)=>e.claims?.[prop]?.some((c:any)=>c.rank!=='deprecated'&&c.mainsnak?.datavalue?.value?.id===id);
    const inception=e===genre;
    if(!inception && !has('P136',genre.id)) continue;
    const prop=inception||has('P31','Q215380')?'P571':
      has('P31','Q5')?'P2031':'P577';
    const years:number[]=[];
    for(const claim of e.claims?.[prop]??[]){
      const val=claim.mainsnak?.datavalue?.value;
      const year=Number(val?.time?.match(/^\+(\d{4})-/)?.[1]);
      if(claim.rank==='deprecated'||!year||year>new Date().getFullYear()) continue;
      if(inception && includeOrigin && val.precision>=8) {
        result.push({fact:'Wikidata sitúa el origen de este género en la década de '+Math.floor(year/10)*10+'.',
          source:'https://www.wikidata.org/wiki/'+e.id+'#P571'});
        break;
      }
      if(val.precision>=9) years.push(year);
    }
    if(!inception && years.length) {
      const event=prop==='P2031'?label+' inició su carrera':prop==='P571'?'se formó '+label:'se publicó «'+label+'»';
      result.push({fact:'En '+Math.min(...years)+' '+event+'.',source:'https://www.wikidata.org/wiki/'+e.id+'#'+prop});
    }
  }
  return result;
}
// La única reutilización ocurre mientras dos solicitudes idénticas siguen en curso.
const pending=new Map<string,Promise<Fact[]>>();
export function additionalFacts(topic:Topic):Promise<Fact[]> {
  if(typeof topic.name!=='string'||!topic.name.trim()||topic.name.length>100) return Promise.resolve([]);
  const name=topic.name.trim();
  const key=normalize(name);
  const id=[topic.type,key,topic.end??''].join(':');
  const prior=pending.get(id);
  if(prior) return prior;
  const jobs=topic.type==='artist'?[artistFacts(name).catch(()=>discography(name))]:[webHistory(topic,key,relatedHistory)];

  const request=Promise.allSettled(jobs).then(results=>results.flatMap(result=>
    result.status==='fulfilled'?result.value.filter(item=>item.fact.length<=115):[]
  )).finally(()=>pending.delete(id));
  pending.set(id,request);
  return request;
}

// Respaldo en vivo de la edición concreta de una canción de esta partida.
// La fecha de la edición no necesariamente es la del estreno original.
export async function editionFact(topic:Topic, song:{id:string;artist:string;name:string}):Promise<Fact[]> {
  if(!/^\d+$/.test(song.id)) return [];
  const {data}=await axios.get('https://api.deezer.com/track/'+song.id,{timeout:4500,maxContentLength:250000});
  const date=data?.release_date;
  if(String(data?.id)!==song.id || typeof data.artist?.name!=='string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) || date>new Date().toISOString().slice(0,10)) return [];
  const time=new Date(date);
  if(!Number.isFinite(+time)||time.toISOString().slice(0,10)!==date) return [];
  const year=time.getUTCFullYear();
  if(year<1900) return [];
  if(topic.type==='year'||topic.type==='decade'){
    const from=parseInt(topic.name,10);
    const to=(topic.end??from)+(topic.type==='decade'?9:0);
    if(!(year>=from && year<=to)) return [];
  }
  if(topic.type==='artist' && normalize(data.artist.name)!==normalize(topic.name)) return [];
  const title=data.title_short||data.title;
  if(typeof title!=='string'||!title.trim()) return [];
  const fact='En '+year+' se publicó esta edición de «'+title+'» de '+data.artist.name+'.';
  return fact.length<=115?[{fact,eventKey:releaseKey(data.artist.name,title,date.slice(0,4),'single'),source:'https://www.deezer.com/track/'+song.id}]:[];
}
