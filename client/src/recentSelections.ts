import type {GameConfig} from './types';
const prefix='sok.recent.v1.';
function load(key:string):string[][]{
  try{
    const rows=JSON.parse(localStorage.getItem(prefix+key)??'[]');
    return Array.isArray(rows)?rows.filter(Array.isArray).slice(0,4):[];
  }catch{return []}
}
export function rememberSelection(groups:[string,string[]][],first:boolean){
  for(const [key,values] of groups){
    const games=load(key);
    if(first||!games.length)games.unshift([]);
    games[0]=Array.from(new Set([...games[0],...values]));
    try{localStorage.setItem(prefix+key,JSON.stringify(games.slice(0,4)))}catch{/* La sala conserva su historial. */}
  }
}
export function recentSelections(config:GameConfig){
  const vs=config.selectionType==='versus'?config.versusConfig:undefined;
  const type=vs?.type??config.selectionType;
  const range=type==='year'?config.yearRange:config.decadeRange;
  const step=type==='year'?1:10;
  const values=vs?[vs.option1,vs.option2]:type==='genre'?[config.genre]:type==='artist'?[config.artist]:
    range?Array.from({length:Math.min(66,1+(range.end-range.start)/step)},(_,i)=>String(range.start+i*step)):[];
  return values.map(v=>{
    const name=String(v).toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    const scope=type+':'+(type==='year'||type==='decade'?parseInt(name,10):name);
    return [scope,load(scope)];
  });
}