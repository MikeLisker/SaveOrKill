import axios from 'axios';
import type {Fact, Topic} from './musicHistory.js';

const pages:Record<string,string>={
  colombiano:'Música de Colombia', reggaeton:'Reguetón', 'hip-hop':'Hip hop (música)', pop:'Pop (música)', 'r&b':'Rhythm and blues',
  electronic:'Música electrónica',dance:'Música dance',edm:'Música electrónica de baile',
  indie:'Música independiente',alternative:'Rock alternativo',classical:'Música clásica',
  metal:'Heavy metal',folk:'Música folk',disco:'Música disco',salsa:'Salsa (género musical)',
  bachata:'Bachata (música)',cumbia:'Cumbia colombiana',merengue:'Merengue (género musical)',
  gospel:'Góspel',house:'House (música)',soundtrack:'Banda sonora',popular:'Música popular colombiana',
  nortena:'Música norteña','rock en espanol':'Rock en español','k-pop':'K-pop'
};
function plain(s:string) {
  return s.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi,'').replace(/<[^>]+>/g,'')
    .replace(/&(?:nbsp|#160);/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"')
    .replace(/&#(?:39|x27);/g,"'").replace(/&#8203;|\u200b/g,'').replace(/\s+/g,' ').trim();
}

export function parseHistory(html:string,source:string,label:string,year?:number):Fact[] {
  const facts:Fact[]=[];
  const add=(fact:string,category="history")=>{
    if(fact.length<=115 && !/&[#a-z0-9]+;|\[|\]|[{}]/i.test(fact)) facts.push({fact,source,category});
  };
  if(year) {
    const table=html.match(/<table class="wikitable[^>]*>([\s\S]*?)<\/table>/i)?.[1]??'';
    if(!/Title[\s\S]*?Artist/i.test(table)) return [];
    const appearances=new Map<string,Set<string>>();
    for(const [row] of table.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)){
      const cells=Array.from(row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi),m=>plain(m[1]));
      if(cells.length!==3 || !/^(?:[1-9]\d?|100)$/.test(cells[0])) continue;
      const [rank,title,artist]=cells;
      if(!title || !artist) continue;
      if(!appearances.has(artist)) appearances.set(artist,new Set());
      appearances.get(artist)!.add(title);
      add('En '+year+', «'+title.replace(/^"|"$/g,'')+'» de '+artist+' fue n.º '+rank+' del Hot 100 anual de Billboard en EE. UU.',/ featuring | feat\. | & | with /i.test(artist)?'collaboration':'chart');
    }
    for(const [artist,titles] of appearances){
      if(titles.size>1) add(artist+' figuró con al menos '+titles.size+' canciones en el Hot 100 anual de Billboard de '+year+'.','multiple');
    }
    return facts;
  }
  for(const [row] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)){
    const heading=plain(row.split(/<\/th>/i)[0]);
    const value=row.split(/<\/th>/i)[1];
    if(!value) continue;
    if(heading==='Inscripción' && /Patrimonio cultural inmaterial/i.test(plain(html.slice(0,20000)))){
      const date=plain(value).match(/^(\d{4})\b/)?.[1];
      if(date) add('En '+date+', la UNESCO inscribió esta tradición musical en su patrimonio cultural inmaterial.');
    }
    if(/^(Instrumentos comunes|Instrumentos típicos|Instrumentos|Derivados|Subgéneros)$/.test(heading)){
      const instruments=heading.startsWith('Instrumentos');
      for(const link of value.matchAll(/<a\b[^>]*href="\/wiki\/[^":]*"[^>]*>([^<]+)<\/a>/gi)){
        const item=plain(link[1]);
        if(item.length<2 || item.length>45 || /editar|^\d/i.test(item)) continue;
        const phrase=instruments?'Instrumento característico del género · ':
          heading==='Derivados'?'Entre los estilos derivados de este género está ':'Uno de sus subgéneros es ';
        add(phrase+item+'.',instruments?'instruments':'styles');
      }
    }
    if(heading==='Orígenes musicales'){
      const roots=Array.from(value.matchAll(/<a\b[^>]*href="\/wiki\/[^":]*"[^>]*>([^<]+)<\/a>/gi),m=>plain(m[1]))
        .filter(x=>x.length>1 && x.length<36 && !/\d|editar/i.test(x));
      const unique=[...new Set(roots)].slice(0,4);
      if(unique.length>=2) add('Entre las raíces de este género se encuentran '+unique.slice(0,-1).join(', ')+' y '+unique.at(-1)+'.');
    }
    if(heading==='Orígenes culturales'){
      const origin=plain(value).replace(/\.$/,'');
      if(/\d{4}|siglo/i.test(origin) && !/editar|[a-z][A-Z]/.test(origin)) add('Orígenes · '+origin+'.');
    }
  }
  return facts;
}

const queues=new Map<string,number>();
export async function webHistory(topic:Topic,key:string,related:(page:string,html:string,includeOrigin?:boolean)=>Promise<Fact[]>):Promise<Fact[]> {
  const genre=topic.type==='genre';
  const start=parseInt(topic.name,10);
  const end=Math.min((topic.end??start)+(topic.type==='decade'?9:0),new Date().getFullYear()-1);
  if(!genre && (!Number.isInteger(start)||start<1960||start>end)) return [];
  const year=genre?undefined:start+Math.floor(Math.random()*(end-start+1));
  const label=Object.hasOwn(pages,key)?pages[key]:topic.name[0].toUpperCase()+topic.name.slice(1);
  const page=genre?label:'Billboard Year-End Hot 100 singles of '+year;
  const base='https://'+(genre?'es':'en')+'.wikipedia.org';
  const now=Date.now();
  const delay=Math.max(0,(queues.get(base)??0)-now);
  if(delay>20000) return genre ? related(page,'').catch(()=>[]) : [];
  queues.set(base,now+delay+2300);
  if(delay) await new Promise(resolve=>setTimeout(resolve,delay));
  try {
    const {data}=await axios.get(base+'/w/api.php',{params:{action:'parse',page,prop:'text',redirects:1,format:'json'},
      headers:{'User-Agent':'SaveOrKill/1.0 (https://github.com/MikeLisker/SaveOrKill)'},timeout:5500,maxContentLength:3000000});
    const html=data.parse?.text?.['*'];
    if(!html) return genre ? related(page,'').catch(()=>[]) : [];
    const facts=parseHistory(html,base+'/wiki/'+encodeURIComponent(page.replaceAll(' ','_')),label,year);
    if(genre) facts.push(...await related(data.parse.title??page,html,!facts.some(f=>f.fact.startsWith('Orígenes'))).catch(()=>[]));
    if(year && start<end && facts.length<10) {
      // Probar otro año del rango solo si la tabla es escasa.
      const next=start+Math.floor(Math.random()*(end-start));
      const other=next>=year?next+1:next;
      facts.push(...await webHistory({type:'year',name:String(other)},String(other),related));
    }
    return facts;
  } catch(error) {
    console.warn('[history] Wikipedia',topic.type,(error as Error).message);
    if(axios.isAxiosError(error) && error.response?.status===429)
      queues.set(base,Date.now()+1000*Math.max(60,Number(error.response.headers?.['retry-after'])||60));
    return genre ? related(page,'').catch(()=>[]) : [];
  }
}
