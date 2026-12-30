import type {Song} from './types.js';

export function clean(text:string){
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

// Validar tanto los metadatos originales como los créditos ya normalizados.
const project=/\b(?:covers|cover (?:band|versions?|songs?|bandas?)|banda de covers?|tributo a|tribute (?:to|band)|karaoke|soundalike|originally performed by)\b/;
const synthetic=/\b(?:(?:ai|ia) (?:generated|music|voice|cover|vocals?|generativ[ao])|(?:generated|created|made|powered|generad[ao]|cread[ao]|hech[ao]|voz|cover|musica) (?:by |with |con |por |de |using )?(?:ai|ia|suno|udio|inteligencia artificial)|suno ai|udio ai|generad[ao] por inteligencia artificial|ai produced|ai assisted|ia music)\b/;
function flagged(x:any){
  return x && ['ai_generated','is_ai_generated','generated_by_ai','is_ai','aiGenerated','ai_generated_music','is_ai_content','is_ai_generated_content','is_ai_generated_music','isAiGenerated','isAI','fully_ai_generated','ai_generated_content'].some(k=>/^(true|1|yes|full|fully_generated)$/i.test(String(x[k])));
}
export function excludedRecording(x:any){
  if(!x)return true;
  const people=[x.artist,...(x.contributors??[]),...(x.credits??[]),x.album?.artist];
  if([x,x.album,...people].some(flagged))return true;
  const names=people.map(a=>typeof a==='string'?a:a?.name);
  if(names.some(n=>typeof n==='string' && /\bcover\b/.test(clean(n))))return true;
  return [...names,x.title,x.name,x.title_version,x.albumName,x.album?.title,x.label]
    .some(value=>typeof value==='string' && (project.test(clean(value))||synthetic.test(clean(value))));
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
    if(excludedRecording(s) || !s.id || !s.artist || (!s.previewUrl?.trim() && !s.references?.length) || !validVersion(s.name,s.albumName)) return false;
    const ids=keys(s);
    if(ids.some(k=>seen.has(k))) return false;
    ids.forEach(k=>seen.add(k));
    return true;
  });
}
