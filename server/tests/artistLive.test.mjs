import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {planGame,nextSongs,clearPlan,waitForRound} from '../dist/musicEngine.js';

async function run(t,n,options={}){
  const artist={id:80,name:t.name};
  const album={id:31,title:'Directo (En vivo)',artist,label:'Records',...options.album};
  const track=(id,title,album)=>({id,title,artist,album,isrc:'code'+id,preview:'https://cdn-preview.dzcdn.net/'+id});
  const studio=Array.from({length:n},(_,i)=>track(i+1,'Tema '+i,{id:10,title:'Disco'}));
  const live=[{...track(500,'Tema 0 (Live)',album),...options.live}];
  for(let i=1;i<(options.concerts??1);i++)live.push(track(500+i,'Tema '+i+' (En vivo)',album));
  let queries=0,searches=0;
  t.mock.method(axios,'head',async url=>({status:url.endsWith('/'+options.bad)?404:200,headers:{}}));
  t.mock.method(axios,'get',async url=>{
    const path=new URL(url).pathname;
    if(path==='/search'){searches++;return {data:{data:live}}}
    if(path==='/album/10')return {data:{genres:{data:[]}}};
    if(path==='/album/31'){queries++;return {data:album}}
    if(path.startsWith('/track/'))return {data:[...studio,...live].find(s=>path==='/track/'+s.id)};
    return {data:{data:path==='/search/artist'?[artist]:path.endsWith('/albums')?[album]:path.endsWith('/tracks')?(options.searchOnly?[]:live):studio}};
  });
  const gameConfig={selectionType:'artist',artist:artist.name,mode:'save',songsPerRound:options.size??2,totalRounds:options.rounds??2};
  const room={gameConfig,usedSongIds:new Set()};
  t.after(()=>clearPlan(room));
  assert.ok(await planGame(room,gameConfig));
  const rounds=[];
  for(let i=1;i<=room.totalRounds;i++){
    const sent=JSON.stringify(rounds);
    await waitForRound(room,i);
    assert.equal(JSON.stringify(rounds),sent);
    if(i>room.totalRounds)break;
    const {songs}=nextSongs(room,i);
    room.currentRound={roundNumber:i,songs};
    rounds.push(songs);
  }
  return {rounds,queries,searches};
}
test('Estudio completo sin consultar conciertos',async t=>{
  const {rounds,queries,searches}=await run(t,4);
  assert.equal(searches,0);
  assert.equal(queries,0);
  assert.equal(rounds.flat().length,4);
});
for(const bad of [undefined,4])test('Emparejar estudio y directo con déficit '+(bad?'por preview':'inicial'),async t=>{
  const {rounds,queries}=await run(t,bad?4:3,{bad});
  assert.equal(queries,1);
  assert.equal(rounds.length,2);
  assert.ok(rounds.some(r=>r.some(s=>s.id==='500')&&r.some(s=>s.id==='1')));
});
for(const [reason,options] of Object.entries({
  sello:{album:{label:''}},bootleg:{album:{label:'Unofficial'}},artista:{album:{artist:{id:81}}},
  repetida:{live:{isrc:'code1'}},preview:{bad:500},remix:{live:{title:'Tema 0 (Remix Live)'}}
}))test('Descartar directo por '+reason,async t=>assert.equal((await run(t,3,options)).rounds.length,1));
test('Completar 59 de 60 en segundo plano',async t=>{
  const {rounds}=await run(t,59,{size:6,rounds:10});
  assert.equal(rounds.length,10);
  assert.equal(new Set(rounds.flat().map(s=>s.id)).size,60);
});

test('Buscar un directo fuera de la primera página de discos solo al faltar música',async t=>{
  const {rounds,searches}=await run(t,3,{searchOnly:true});
  assert.ok(searches>0);
  assert.equal(rounds.length,2);
});
test('Usar exactamente las tres faltantes y conservar todas las de estudio',async t=>{
  const {rounds}=await run(t,9,{concerts:7,size:4,rounds:3});
  assert.equal(rounds.flat().filter(s=>Number(s.id)>=500).length,3);
  assert.equal(rounds.flat().filter(s=>Number(s.id)<500).length,9);
});
test('Una reserva de estudio sustituye a una preview fallida sin recurrir a conciertos',async t=>{
  const {rounds,queries,searches}=await run(t,5,{bad:1});
  assert.equal(rounds.length,2);
  assert.equal(queries+searches,0);
});
