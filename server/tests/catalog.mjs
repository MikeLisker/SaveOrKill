// Catálogo sintético para pruebas locales. Nunca accede a servicios externos.
import axios from 'axios';
export const calls = [];
const artists = new Map();
import {yearPlaylistMap} from '../dist/deezer.js';
const byId=new Map();
axios.head=async()=>({status:200,headers:{}});
const owners = new Map();
axios.get = async (url, {params = {}} = {}) => {
  const path = new URL(url).pathname;

  if (!url.startsWith('https://api.deezer.com/')) throw new Error('Proveedor desactivado en pruebas');
  const id = path.split('/')[2];
  if(path.startsWith('/track/'))return {data:byId.get(id)};
  if(/^\/album\/\d+$/.test(path))return {data:{genres:{data:['Rock','Reggae','Salsa'].map(name=>({name}))}}};
  calls.push(path);
  const year=Object.keys(yearPlaylistMap).find(y=>String(yearPlaylistMap[y])===id);
  const rows = data => {for(const t of data)if(t.preview)byId.set(t.id,t);return {data: {data}}};
  if(path==='/search/playlist')return rows([]);
  if (path === '/search/artist') {
    const name = params.q;
    if (!artists.has(name)) artists.set(name, {name,id:artists.size+1});
    return rows([artists.get(name)]);
  }
  const artist = [...artists.values()].find(a => String(a.id) === id);
  if (path.endsWith('/albums')) {
    return rows(Array.from({length:12},(_,i)=>{
      const album = {id:Number(id)*100+i,title:'Disco '+i};
      owners.set(String(album.id),artist);
      return album;
    }));
  }
  const performer = artist ?? owners.get(id) ?? {name:'Grupo '+id};
  return rows(Array.from({length:Math.min(params.limit,24)},(_,i)=>({
    id:id+'000'+i,release_date:year, title:'Tema '+id+' '+i, artist:path.startsWith('/playlist/')?{name:performer.name+' '+i}:performer, preview:'https://cdnt-preview.dzcdn.net/fake',
    album:{id:777,cover:'/Logo/Logo.svg'},link:''
  })));
};
