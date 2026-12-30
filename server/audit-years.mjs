// Herramienta local. Extrae únicamente el primer año observado para las canciones del catálogo.
import {readFileSync,writeFileSync} from 'node:fs';
import {clean,songKey} from './dist/songRules.js';
import {yearPlaylistMap} from './dist/deezer.js';
const charts=JSON.parse(readFileSync(process.argv[2],'utf8'));
const norm=s=>clean(s.split(/\s+(?:feat(?:uring)?\.?|ft\.?|with)\s+/i)[0]).replace(/^the /,'').replaceAll(' ','');
const index=new Map();
for(const {date,data} of charts){
  const year=Number(date.slice(0,4));
  if(!year)throw Error('Fecha inválida');
  for(const t of data){
    const key=norm(t.artist)+'/'+norm(t.song);
    index.set(key,Math.min(year,index.get(key)??year));
  }
}
const output={},counts={manual:0,matched:0,conflict:0,pending:0};
for(let year=1960;year<=2025;year++){
  const tracks=JSON.parse(readFileSync(new URL('./data/years/'+year+'.json',import.meta.url)));
  for(const t of tracks){
    const key=songKey(t);
    const first=index.get(norm(t.artist)+'/'+norm(key.split('/')[1]));
    if(t.refs[yearPlaylistMap[year]])counts.manual++;
    if(first){
      output[key]=first;
      if(first===year)counts.matched++;else counts.conflict++;
    }else counts.pending++;
  }
}
console.log(counts,'Believe',output['cher/believe']);
if(Object.keys(output).length<1000)throw Error('Historial insuficiente');
writeFileSync(new URL('./data/chartYears.json',import.meta.url),JSON.stringify(output,null,1)+'\n');
