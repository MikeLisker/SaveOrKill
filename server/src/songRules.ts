import type {Song} from './types.js';

export function clean(text:string){
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
const alternate=/\b(?:remix(?:es)?|mash[ -]?up|bootleg|nightcore|sped[ -]?up|slowed|karaoke|rework|reverb|tribute to|originally performed by)\b/i;
const version=/\b(?:mix|mezcla|live|en vivo|en directo|unplugged|demo|acoustic|acustic[oa]|cover|instrumental|extended|edit|dub|version|session|rehearsal|track by track|spedup)\b/i;
const remaster=/\b(?:re)?master(?:ed|izado|izada|izacion)?\b/i;
const annotated=/\s*(?:[([]|\s[-–—:]\s)([^)\]]+)/g;
export function validVersion(title:string,album='',tag=''){
  if(typeof title!=='string'||!title.trim() || alternate.test(title) || alternate.test(album) || alternate.test(tag)) return false;
  const labels=[tag||'',...Array.from(title.matchAll(annotated),m=>m[1]),...Array.from((album||"").matchAll(annotated),m=>m[1])];
  if(labels.some(label=>version.test(clean(label).replace(/\b(?:remastered|remaster|original|album|[a-z]+ s) version\b/g,'')))) return false;
  if(/^(?:live (?:at|from|in|on)|en (?:vivo|directo)|mtv unplugged)\b/i.test(title)) return false;
  return !/^(?:live(?:$| (?:at|from|in|on)\b)|en (?:vivo|directo)\b|(?:mtv )?unplugged\b|(?:the )?mixes\b|covers\b|instrumental versions\b|acoustic sessions\b)/i.test(album);
}
export function songKey(s:Pick<Song,'artist'|'name'>){
  const name=s.name.replace(/\s*[([](?:feat\.?|ft\.?|with)\s.*$/i,'')
    .replace(annotated,(full,label)=>remaster.test(label)||/^(?:original|album|[a-z]+.s) version$/i.test(label)?'':full)
    .replace(/[)\]]+$/,'');
  return clean(s.artist)+'/'+(clean(name).replaceAll(' ','')||s.name);
}
export function keys(s:Song){
  return [songKey(s),'id:'+s.id,...(s.isrc?['isrc:'+s.isrc]:[])];
}
export function unique(songs:Song[]){
  const seen=new Set<string>();
  return songs.filter(s=>{
    if(!s.id || !s.artist || (!s.previewUrl?.trim() && !s.references?.length) || !validVersion(s.name,s.albumName)) return false;
    const ids=keys(s);
    if(ids.some(k=>seen.has(k))) return false;
    ids.forEach(k=>seen.add(k));
    return true;
  });
}
