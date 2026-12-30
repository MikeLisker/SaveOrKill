import {releaseKey} from './factRotation.js';
import axios from 'axios';
import type {Fact} from './musicHistory.js';

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
let nextRequest=0;
async function query(path:string,params:Record<string,string>,retry=true):Promise<any> {
  const now=Date.now();
  const delay=Math.max(0,nextRequest-now);
  if(delay>16000) return {};
  nextRequest=now+delay+1100;
  if(delay) await new Promise(resolve=>setTimeout(resolve,delay));
  try {
    const {data}=await axios.get('https://musicbrainz.org/ws/2/'+path,{
      params:{...params,fmt:'json'},timeout:5000,maxContentLength:2000000,
      headers:{'User-Agent':'SaveOrKill/1.0 (https://github.com/MikeLisker/SaveOrKill)'}
    });
    return data;
  } catch(error) {
    if(!retry || !axios.isAxiosError(error) || error.response?.status!==503) throw error;
    await new Promise(resolve=>setTimeout(resolve,1600));
    return query(path,params,false);
  }
}

type Release={id:string; title:string; 'primary-type':string; 'secondary-types'?:string[];
  'first-release-date':string; 'artist-credit'?:{artist:{id:string}}[]};

export async function discography(name:string,artist?:string):Promise<Fact[]> {
  if(!artist) {
    const escaped=name.replace(/["\\]/g,'\\$&');
    const data=await query('artist',{query:'artist:"'+escaped+'"',limit:'10'});
    const matches=(data.artists??[]).filter((row:{name:string})=>row.name.toLowerCase()===name.toLowerCase());
    if(matches.length!==1) return [];
    artist=matches[0].id;
  }
  if(!artist || !uuid.test(artist)) return [];
  const data=await query('release-group',{artist,type:'album|single|ep',inc:'artist-credits',limit:'100'});
  const facts:Fact[]=[];
  const types=new Map([['Album','el álbum'],['Single','el sencillo'],['EP','el EP']]);
  for(const row of (data['release-groups']??[]) as Release[]) {
    const kind=types.get(row['primary-type']);
    const date=row['first-release-date'];
    if(!kind || !uuid.test(row.id) || !row.title || row.title.length>85 || row['secondary-types']?.length ||
      !/^(19|20)\d\d(-\d\d){0,2}$/.test(date) || date>new Date().toISOString().slice(0,10) ||
      !row['artist-credit']?.some(c=>c.artist.id===artist)) continue;
    const when=date.length===10
      ?'El '+new Date(date).toLocaleDateString('es-ES',{dateStyle:'long',timeZone:'UTC'})
      :'En '+date.slice(0,4);
    facts.push({eventKey:releaseKey(name,row.title,date.slice(0,4),row['primary-type'].toLowerCase()),fact:when+' salió '+kind+' «'+row.title+'» de '+name+'.',
      source:'https://musicbrainz.org/release-group/'+row.id});
  }
  return facts;
}
