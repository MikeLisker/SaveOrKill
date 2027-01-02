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
  rock:/\b(rock|metal|grunge|punk)\b/,
  reggaeton:/\b(reggaeton|regueton)\b/,
  vallenato:/\bvallenat\w*\b/,colombiano:traditional,
  classical:/\b(classical|clasica)\b/,soundtrack:/\b(soundtracks?|bandas? sonoras?|peliculas juegos|films games|films jeux|film scores?|video game scores?|scores de peliculas|scores videojuegos)\b/,
  electronic:/\b(electronic\w*|dance|techno|house)\b/,edm:/\b(dance|electronic\w*)\b/,
  'hip hop':/\b(hip hop|rap)\b/,rap:/\b(hip hop|rap)\b/
};
const broad:Record<string,RegExp>={
  punk:/rock/,metal:/rock/,grunge:/rock|alternative/,indie:/alternative|alternativ[ao]|rock|pop/,
  alternative:/alternativ[ao]/,disco:/dance|pop/,funk:/r b|soul/,soul:/r b/,
  bluegrass:/country/,ska:/reggae|punk|rock/,house:/dance|electronic/,techno:/dance|electronic/,
  'cumbia villera':/cumbia/,popular:/regional mexican|ranchera/,
  nortena:/regional mexican/,ranchera:/regional mexican/
};
const latin=new Set(['popular','reggaeton','vallenato','bachata','cumbia','salsa','merengue','tango','ranchera','nortena','cumbia villera','colombiano']);
const generic=/^(latin|latina|latino|latin music|world|musicas del mundo|tropical|musica tropical)$/;
// Una categoría específica prevalece sobre la etiqueta general del mismo disco.
const latinLabel=/\b(?:latin[oa]?|en espanol|spanish|hispan[oa]|castellano|reggaeton|tropical)\b/;
const kLabel=/\b(?:k ?pop|korean pop|pop coreano)\b/;
const jLabel=/\b(?:j ?pop|japanese pop|pop japones)\b/;
const asianLabel=/\b(?:asiatic[ao]|asian|asia)\b/;
const crossover=/\b(?:pop ?rock|rock ?pop)\b/;
const families=new Set(['pop','rock','rock en espanol','pop latino','k pop','j pop']);

export function suitablePlaylist(g:string,title:string){
  if(!families.has(g))return true;
  const k=kLabel.test(title), j=jLabel.test(title);
  if(g==='k pop')return k&&!j;
  if(g==='j pop')return j&&!k;
  if(k||j||asianLabel.test(title))return false;
  if(g==='pop latino'||g==='rock en espanol')return latinLabel.test(title);
  if(latinLabel.test(title)||/\b(?:exitos|nuevos|clasicos|argentin[oa]|mexican[oa]|colombian[oa]|espana|mexico|argentina|colombia)\b/.test(title))return false;
  return g==='pop'||!/\bpop\b/.test(title)&&!crossover.test(title);
}

// Señales del tema, sin inferir el idioma por el país del intérprete.
function spanishTitle(title:string){
  const core=title.split(/[([]|\s[-–—]\s/)[0];
  return /[¿¡ñ]/i.test(core)||/\b(?:en la|en el|de la|a la|al|el|los|las|una|del|que|para|conmigo|contigo|quiero|eres|amor|corazon|besos?|vida|cuando|donde|nunca|siempre|mujer|suenos?|noche|quieres|ojos|estoy|tienes|como|desde|hasta|quien|fuiste|estar|siento|por|dime|nadie|todo|nada|tu|tus|mis|sin ti|te amo|mi|esta|esa|ese)\b/.test(clean(core));
}
export function familyMatch(g:string,labels:string[],track:Song,sources=0,popRock=false){
  const has=(pattern:RegExp)=>labels.some(l=>pattern.test(l));
  const pop=has(/\bpop\b/), rock=has(/\brock\b/);
  const mixed=(popRock && rock)||has(crossover)||(pop&&rock);
  const k=has(kLabel),j=has(jLabel);
  const asian=has(asianLabel);
  const latinTag=has(latinLabel);
  // El disco ayuda con títulos ambiguos. Una pista en inglés puede compartir disco con otra en español.
  const english=/\b(?:the|you|your|me and|with|my|love|is|when|whenever|wherever|what|who|how|this|that|and|are|i|we|they|she|he|it|of|in|on|to|for|don t)\b/.test(clean(track.name.split(/[([]/)[0]));
  const spanish=spanishTitle(track.name)||(!english && spanishTitle(track.albumName??''));
  const korean=/[\uac00-\ud7af]/.test(track.name);
  const japanese=/[\u3040-\u30ff]/.test(track.name);
  if(g==='k pop'||g==='j pop'){
    if(latinTag || (g==='k pop'?j||japanese:k||korean))return false;
    if(g==='k pop'?k:j)return true;
    if(mixed||spanish)return false;
    return sources>0 && (asian || (pop && (g==='k pop'?korean:japanese)));
  }
  if(k||j||asian||korean||japanese)return false;
  const latin=latinTag||spanish;
  if(g==='pop')return !latin && (pop||mixed);
  if(g==='rock')return !latin && !mixed && tags.rock.test(labels.join(' '));
  if(g==='pop latino'){
    if(has(/\b(?:latin pop|pop latin[oa]?|pop en espanol|spanish pop)\b/))return true;
    return latin && (pop||mixed||sources>=2 && labels.every(l=>generic.test(l)));
  }
  if(mixed||pop)return false;
  if(has(/\b(?:rock latin[oa]?|latin rock|rock en espanol|spanish rock)\b/))return true;
  return (rock || has(/\b(?:alternativ[ao]|alternative|metal|punk)\b/)) &&
    (latin || (sources>=2 && !!belongs(g,track.artist)));
}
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
    if(families.has(g))return familyMatch(g,labels,track,song.sources,song.popRock);
    const known=belongs(g,track.artist);
    const consensus=(song.sources??0)>=2;
    const corroborated=known||consensus||(song.artistSources??0)>=2;
    const specific=labels.filter(l=>!generic.test(l));
    if(g==='colombiano'){
      if(labels.some(l=>urban.test(l)||/\b(pop|rock|dance|reggae|electronic\w*)\b/.test(l)))return false;
      if(specific.length)return specific.some(l=>traditional.test(l));
      return !!(known||belongs('vallenato',track.artist)||belongs('cumbia',track.artist)||traditional.test(clean(track.albumName??'')));
    }

    // Algunas series musicales figuran como infantiles, no como bandas sonoras.
    if(g==='soundtrack' && known && labels.some(l=>/^(infantil|kids|children|enfants|children s music)$/.test(l))){
      const series=clean(track.albumName??'');
      if(clean(track.artist)==='the backyardigans' && /^the backyardigans\b/.test(series))return true;
      if(clean(track.artist)==='the wiggles' && /\b(?:wiggle time|yummy yummy|wiggly tv|ready steady wiggle|wiggle and learn|the wiggles show)\b/.test(series))return true;
    }
    if(labels.some(l=>tags[g]?.test(l)||(' '+l+' ').includes(' '+g+' ')))return true;
    // Una categoría genérica necesita otra señal. Nunca ignorar etiquetas incompatibles.
    if(!specific.length){
      const albumMatch=(' '+clean(track.albumName??'')+' ').includes(' '+g+' ');
      return latin.has(g) && !!((known && (albumMatch || song.sources)) || (consensus && albumMatch));
    }
    return !!(corroborated && broad[g] && specific.every(l=>broad[g].test(l)));
  }catch{return false}
}
