// Catálogo sintético para pruebas locales. Nunca accede a servicios externos.
import axios from 'axios';
export const calls = [];
const artists = new Map();
const owners = new Map();
axios.get = async (url, {params = {}} = {}) => {
  const path = new URL(url).pathname;
  calls.push(path);
  if (!url.startsWith('https://api.deezer.com/')) throw new Error('Proveedor desactivado en pruebas');
  const id = path.split('/')[2];
  const rows = data => ({data: {data}});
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
    id:id+'-'+i, title:'Tema '+id+' '+i, artist:path.startsWith('/playlist/')?{name:performer.name+' '+i}:performer, preview:'/test-silence.wav',
    album:{cover:'/Logo/Logo.svg'},link:''
  })));
};
