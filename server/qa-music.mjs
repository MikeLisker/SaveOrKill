// Diagnóstico de desarrollo: no crea un servidor ni carga archivos de audio.
import {createRoom,startGame,generateRound,resetGame,removePlayer} from './dist/gameManager.js';
import {chartYear} from './dist/classification.js';
import {keys,clean,validVersion} from './dist/songRules.js';
import {readFileSync,existsSync} from 'node:fs';
import axios from 'axios';
const [mode='audit',value='rock',repeat='1',rounds='3',size='3']=process.argv.slice(2);
if(mode==='audit'){
  let total=0,older=0,same=0,unknown=0;
  for(let y=1960;y<=2025;y++){
    const file=new URL('./data/years/'+y+'.json',import.meta.url);
    const rows=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[];
    if(rows.length<100) console.warn('Revisar',y,rows.length);
    if(!rows.length || rows.some(s=>!Object.keys(s.refs).length || !validVersion(s.name)))process.exitCode=1;
    total+=rows.length;
    for(const row of rows){
      const first=chartYear(row);
      if(!first)unknown++;else if(first<y)older++;else if(first===y)same++;
    }
  }
  console.log({total,older,same,unknown,later:total-older-same-unknown});
}else if(mode==='simulate'){
  // Solo datos inventados, sin solicitudes salientes. Ejercicio de salas repetidas.
  process.env.NODE_TEST_CONTEXT='synthetic';
  const {GENRE_ARTISTS:{rock}}=await import('./dist/deezer.js');
  const games=Number(value==='rock'?100:value);
  if(!Number.isInteger(games)||games<1||games>1000)throw Error('Usa 1 a 1000 partidas');
  const room=createRoom('QA','local',1);
  const config={selectionType:'genre',mode:'save',genre:'rock',songsPerRound:3,totalRounds:10};
  const tracks=Array.from({length:rock.length*25},(_,i)=>({id:10000+i,album:{id:999},artist:{name:rock[i%rock.length]},rank:rock.length*25-i,
    title:'Tema '+i,preview:'https://cdnt-preview.dzcdn.net/fake'}));
  axios.head=async()=>({status:200,headers:{}});
  axios.get=async(url,{params}={})=>{
    if(url.endsWith('/search/artist'))return {data:{data:[{name:params.q,id:rock.indexOf(params.q)+1}]}};
    if(url.endsWith('/top'))return {data:{data:tracks.filter(t=>t.artist.name===rock[Number(url.split('/').at(-2))-1]).slice(params.index,params.index+params.limit)}};
    if(url.includes('/track/'))return {data:tracks[Number(url.split('/').pop())-10000]};
    if(url.endsWith('/album/999'))return {data:{genres:{data:[{name:'Rock'}]}}};
    if(url.includes('/search/playlist'))return {data:{data:[{id:1,title:'Rock',nb_tracks:100}]}};
    if(url.includes('/playlist/'))return {data:{data:tracks}};
    throw Error('Consulta inesperada');
  };
  const tiers=[0,0,0];
  const start=Date.now();
  let duplicates=0,near=0,shared=0,total=0,previous=new Set();
  for(let i=0;i<games;i++){
    const seen=new Set(),last=new Map();
    if(!await startGame(room.id,config))throw Error('Fallo de inicio');
    for(let r=1;r<=10;r++){
      const round=await generateRound(room.id);
      if(round?.songs.length!==3)throw Error('Ronda incompleta');
      for(const s of round.songs){
        if(seen.has(s.id))duplicates++;
        if(previous.has(s.id))shared++;
        if(r-(last.get(s.artist)??-5)<3)near++;
        tiers[s.genrePosition<=8?0:s.genrePosition<=16?1:2]++;total++;
        seen.add(s.id);last.set(s.artist,r);
      }
    }
    previous=seen;
    resetGame(room.id);
  }
  removePlayer(room.id,'local');
  console.log({games,total,duplicates,near,shared,tiers,ms:Date.now()-start});
  if(duplicates||near)process.exitCode=1;
}else{
  if(!['genre','artist','year','decade'].includes(mode))throw Error('Modo inválido');
  const [a,b]=value.split('|');
  const count=Number(rounds),per=Number(size),games=Number(repeat);
  if(!Number.isInteger(games)||games<1||games>1000)throw Error('Cantidad de partidas inválida');
  const config={mode:'save',selectionType:b?'versus':mode,songsPerRound:b?2:per,totalRounds:count};
  if(b)config.versusConfig={type:mode,option1:a,option2:b};
  else if(mode==='year'||mode==='decade')config[mode+'Range']={start:+a,end:+a+(count-1)*(mode==='year'?1:10)};
  else config[mode]=a;
  let calls=0;
  axios.interceptors.request.use(c=>{calls++;return c});
  const room=createRoom('QA','local',1);
  let prior=new Set();
  for(let i=0;i<games;i++){
    calls=0;
    const started=Date.now(),seen=new Set(),names=new Map(),albums=new Set(),tiers=[0,0,0];
    const artistBuckets=[0,0,0,0];
    let overlaps=0,duplicates=0,close=0,total=0,completed=0,first=0;
    if(!await startGame(room.id,config)){console.error('No se pudo preparar',value);process.exitCode=1;break}
    for(let r=1;r<=room.totalRounds;r++){
      const round=await generateRound(room.id);
      if(!round||round.songs.length!==config.songsPerRound){process.exitCode=1;break}
      if(!first)first=Date.now()-started;
      for(const song of round.songs){
        const ids=keys(song),artist=clean(song.artist);
        if(ids.some(k=>prior.has(k)))overlaps++;
        if(ids.some(k=>seen.has(k)))duplicates++;
        ids.forEach(k=>seen.add(k));
        if(names.has(artist)&&r-names.get(artist)<3)close++;
        names.set(artist,r);
        if(song.albumName)albums.add(song.albumName);
        if(mode==='artist')artistBuckets[!song.genrePosition?3:song.genrePosition<=10?0:song.genrePosition<=25?1:2]++;
        if(song.tier!=null)tiers[song.tier]++;
        total++;
      }
      completed++;
    }
    console.log({value,game:i+1,completed,total,available:room.totalRounds,artists:names.size,albums:albums.size,
      duplicates,overlaps,close:mode==='artist'?undefined:close,distribution:mode==='artist'?artistBuckets:tiers,calls,firstMs:first,elapsedMs:Date.now()-started});
    if(duplicates)process.exitCode=1;
    prior=seen;
    resetGame(room.id);
  }
  removePlayer(room.id,'local');
}
