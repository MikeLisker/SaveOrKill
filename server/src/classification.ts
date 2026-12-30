import {clean,songKey,excludedRecording} from './songRules.js';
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
  rock:/\b(rock|metal|grunge|punk)\b/, 'rock en espanol':/\brock (latino|en espanol)\b/,
  pop:/\bpop\b/,reggaeton:/\b(reggaeton|regueton)\b/,
  vallenato:/\bvallenat\w*\b/,colombiano:traditional,
  classical:/\b(classical|clasica)\b/,soundtrack:/\b(soundtracks?|banda sonora)\b/,
  electronic:/\b(electronic\w*|dance|techno|house)\b/,edm:/\b(dance|electronic\w*)\b/,
  'hip hop':/\b(hip hop|rap)\b/,rap:/\b(hip hop|rap)\b/
};
const broad:Record<string,RegExp>={
  punk:/rock/,metal:/rock/,grunge:/rock|alternative/,indie:/alternative|alternativ[ao]|rock|pop/,
  alternative:/alternativ[ao]/,'k pop':/pop/,disco:/dance|pop/,funk:/r b|soul/,soul:/r b/,
  bluegrass:/country/,ska:/reggae|punk|rock/,house:/dance|electronic/,techno:/dance|electronic/,
  'rock en espanol':/rock/, 'cumbia villera':/cumbia/,popular:/regional mexican|ranchera/,
  nortena:/regional mexican/,ranchera:/regional mexican/
};
const latin=new Set(['popular','reggaeton','vallenato','bachata','cumbia','salsa','merengue','tango','ranchera','nortena','cumbia villera','colombiano']);
const generic=/^(latin|latina|latino|latin music|world|musicas del mundo|tropical|musica tropical)$/;
export async function genreMatch(song:Song,track:Song,albumId?:number){
  const g=clean(song.selectionGenre??'');
  if(excludedRecording(track)||!albumId)return false;
  if(g && !supportsGenre(track,g))return false;
  try{
    const data=await metadata('https://api.deezer.com/album/'+albumId);
    if(data.blocked)return false;
    if(!g)return true;
    const labels:string[]=data.data.data.map((x:any)=>clean(x.name??'')).filter(Boolean);
    if(!labels.length)return false;
    const known=belongs(g,track.artist);
    const consensus=(song.sources??0)>=2;
    const corroborated=known||consensus||(song.artistSources??0)>=2;
    const specific=labels.filter(l=>!generic.test(l));
    if(g==='colombiano'){
      if(labels.some(l=>urban.test(l)||/\b(pop|rock|dance|reggae|electronic\w*)\b/.test(l)))return false;
      if(specific.length)return specific.some(l=>traditional.test(l));
      return !!(belongs('vallenato',track.artist)||belongs('cumbia',track.artist)||traditional.test(clean(track.albumName??'')));
    }
    if(labels.some(l=>tags[g]?.test(l)||(' '+l+' ').includes(' '+g+' ')))return true;
    // Una categoría genérica necesita otra señal. Nunca ignorar etiquetas incompatibles.
    if(!specific.length)return latin.has(g) && !!(consensus && (known || (' '+clean(track.albumName??'')+' ').includes(' '+g+' ')));
    return !!(corroborated && broad[g] && specific.every(l=>broad[g].test(l)));
  }catch{return false}
}
