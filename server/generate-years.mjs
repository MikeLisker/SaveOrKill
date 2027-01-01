// Local, solo metadatos. node generate-years.mjs [inicio] [fin] [--refresh]
import {readFileSync,writeFileSync,mkdirSync,existsSync,renameSync} from 'node:fs';
import axios from 'axios';
import {validVersion,songKey,clean} from './dist/songRules.js';
const dir=new URL('./data/years/',import.meta.url);
mkdirSync(dir,{recursive:true});
const seeds=readFileSync(new URL('../ListasDeezer.csv',import.meta.url),'utf8').trim().split(/\r?\n/);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let next=0;
async function get(path,params){
  for(let attempt=0;attempt<3;attempt++){
    const slot=Math.max(Date.now(),next);next=slot+260;
    await sleep(slot-Date.now());
    try{
      const {data}=await axios.get('https://api.deezer.com/'+path,{params,timeout:8000});
      if(data.error?.code===4){next=Math.max(next,Date.now()+5000);continue}
      if(Array.isArray(data.data))return data.data;
    }catch(e){if(attempt===2) console.warn(path,e.message)}
  }
  return [];
}
async function build(year,seed){
  const query=await Promise.all([String(year),'hits '+year, 'billboard '+year,'éxitos '+year,'top '+year,'best of '+year].map(q=>get('search/playlist',{q,limit:50})));
  const lists=new Map([[seed,'original']]);
  for(let i=0;i<50 && lists.size<30;i++) for(const group of query){
    const row=group[i];if(!row || row.nb_tracks<35 || lists.size>=30)continue;
    const title=clean(row.title);
    if(!title.split(' ').includes(String(year)) || title.replace(String(year),'').match(/\d{2}/))continue;
    if(!/billboard|hits|exitos|top|chart|best|mejor/.test(title) && title!==String(year))continue;
    const owner=row.user?.id;
    if(owner && [...lists.values()].includes(owner))continue;
    lists.set(String(row.id),owner||row.id);
  }
  const found=new Map();
  const count=e=>Object.keys(e.refs).length;
  const eligible=e=>!!e.refs[seed]||count(e)>=2;
  const ids=[...lists.keys()];
  for(let start=0;start<ids.length;start+=8){
    if([...found.values()].filter(eligible).length>=100)break;
    await Promise.all(ids.slice(start,start+8).map(async id=>{
    const rows=await get('playlist/'+id+'/tracks',{limit:200});
    for(const t of rows){
      if(!t.id||!t.artist?.name||!t.preview?.trim()||!validVersion(t.title,t.album?.title,t.title_version)) continue;
      const key=songKey({artist:t.artist.name,name:t.title});
      const entry=found.get(key)??{artist:t.artist.name,name:t.title,rank:t.rank||0,refs:{}};
      entry.refs[id]=String(t.id);
      entry.rank=Math.max(entry.rank,t.rank||0);
      found.set(key,entry);
    }
    }));
  }
  const pool=[...found.values()].filter(eligible)
    .sort((a,b)=>Number(!!b.refs[seed])-Number(!!a.refs[seed]) ||count(b)-count(a)||b.rank-a.rank)
    .slice(0,100);
  // Ordenar por consenso y popularidad, independientemente del origen.
  pool.sort((a,b)=>count(b)-count(a)||b.rank-a.rank);
  const file=new URL(year+'.json',dir),tmp=new URL(year+'.tmp',dir);
  const old=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[];
  if(pool.length && pool.length>=old.length){
    writeFileSync(tmp,JSON.stringify(pool));renameSync(tmp,file);
  }
  console.log(year,lists.size,pool.length);
  if(!pool.length)process.exitCode=1;
}
const args=process.argv.slice(2).filter(x=>x!=='--refresh');
for(const line of seeds){
  const [y,url]=line.split(',');
  if(+y<+(args[0]??1960)||+y>+(args[1]??2026)) continue;
  const existing=new URL(y+'.json',dir);
  if(existsSync(existing)&&!process.argv.includes('--refresh') && JSON.parse(readFileSync(existing,'utf8')).length>=100)continue;
  await build(+y,url.split('/').at(-1));
}
