import {clean,songKey} from './songRules.js';
import {GENRE_ARTISTS,metadata} from './deezer.js';
import {readFileSync} from 'node:fs';
import type {Song} from './types.js';

const charts:Record<string,number>=JSON.parse(readFileSync(new URL('../data/chartYears.json',import.meta.url),'utf8'));
export const chartYear=(s:Song)=>charts[songKey(s)];
export function periodMatch(s:Song,date?:string){
  const year=s.releaseYear;
  if(!year)return true;
  const release=Number(date?.slice(0,4)),first=chartYear(s);
  // Una reedición tardía no desplaza un éxito anterior.
  if(first && first<year)return false;
  if(release && release<year)return false;
  return release===year || first===year;
}

const names=new Map(Object.entries(GENRE_ARTISTS).map(([g,list])=>[clean(g),new Set(list.map(clean))]));
const belongs=(g:string,a:string)=>names.get(g)?.has(clean(a));
const traditional=/\b(?:vallenat\w*|colombian\w*|cumbia|porro|bambuco|pasillo|joropo|currulao|gaita\w*|carranga|tropical|folclor\w*|folklor\w*|guabina|mapale|chirimia|bullerengue)\b/;
const urban=/\b(?:urban\w*|regga?eton|regueton|perreo|dembow|trap|hip hop|rap|tropipop|electronica|dancehall)\b/;
export function supportsGenre(s:Song,g:string){
  if(g==='colombiano'){
    if(urban.test(clean(s.name+' '+(s.albumName??''))) || [s.artist,...s.credits??[]].some(a=>belongs('reggaeton',a)))return false;
  }
  if(g==='reggaeton' && ['vallenato','bachata','salsa','cumbia','merengue'].some(other=>belongs(other,s.artist))&&!belongs(g,s.artist))return false;
  return true;
}
const tags:Record<string,RegExp>={
  rock:/\b(rock|metal|grunge|punk)\b/, 'rock en espanol':/\b(rock|metal|punk)\b/,
  pop:/\bpop\b/,reggaeton:/\b(reggaeton|urban\w*|latin trap)\b/,
  vallenato:/\bvallenat\w*\b/,colombiano:traditional,
  electronic:/\b(electronic\w*|dance|techno|house)\b/,edm:/\b(dance|electronic\w*)\b/,
  'hip hop':/\b(hip hop|rap)\b/,rap:/\b(hip hop|rap)\b/
};
export async function genreMatch(song:Song,track:Song,albumId?:number){
  const g=song.selectionGenre;
  if(!g)return true;
  if(!supportsGenre(track,g))return false;
  const known=belongs(g,track.artist);
  const consensus=(song.sources??0)>=2;
  const familiar=(song.artistSources??0)>=2;
  if(g!=='colombiano' && g!=='pop' && !g.startsWith('rock') && (consensus||known))return true;
  if(!albumId)return consensus||!!known;
  try{
    const data=await metadata('https://api.deezer.com/album/'+albumId);
    const labels=clean(data.data.data.map((x:any)=>x.name).join(' '));
    if(g==='colombiano'){
      if(urban.test(labels)||/\b(pop|rock|dance|reggae|electronica)\b/.test(labels))return false;
      return !!(consensus||belongs('vallenato',track.artist)||belongs('cumbia',track.artist)||traditional.test(clean(track.name+' '+(track.albumName??''))));
    }
    if(tags[g]?.test(labels) || (' '+labels+' ').includes(' '+g+' '))return true;
    if(g==='pop'||g.startsWith('rock'))return !labels && !!(known||consensus);
    const generic=!labels||/\b(latin|latina|latino|world|musicas del mundo|tropical)\b/.test(labels);
    return !!(known||consensus||(familiar && (generic||g==='reggaeton'&&urban.test(labels))));
  }catch{return false}
}
