import test from 'node:test';
test.beforeEach(t=>t.mock.method(axios,'head',async()=>({status:200,headers:{'content-type':'audio/mpeg'}})));
import assert from 'node:assert/strict';
import axios from 'axios';
import {buildDeck,roomHistory} from '../dist/artistMode.js';
import {validVersion,songKey} from '../dist/songRules.js';
import {createRoom,startGame,resetGame,generateRound} from '../dist/gameManager.js';
import {genreSongs} from '../dist/catalog.js';
import {GENRE_ARTISTS,getTopGenres,searchGenres} from '../dist/deezer.js';

test('Distingue palabras en títulos de etiquetas de versiones',()=>{
  for(const title of ['Live Forever','I Live for You','Mix It Up','Cover Me','Sonata','Tema (2015 Remaster)',"Tema (Taylor's Version)"])assert.ok(validVersion(title),title);
  for(const label of ['(DJ Remix)','[Mashup]','- Live at Wembley','(karaoke)','(Acoustic)','(Instrumental)','- Radio Edit','(En vivo)','(Club Mix)','(Sped Up)'])assert.ok(!validVersion('Tema '+label),label);
  assert.ok(!validVersion('Tema','The Remixes'));
  assert.ok(!validVersion('Tema','Disco','Live'));
  assert.equal(songKey({artist:'A',name:'Tema'}),songKey({artist:'A',name:'Tema (2024 Remaster)'}));
});

test('Cuotas y redistribución para catálogos pequeños',()=>{
 const tracks=Array.from({length:200},(_,i)=>({id:i+'',artist:'B',name:'n'+i,albumName:'a'+i%6}));
 const deck=buildDeck({top:tracks.slice(0,50),albums:tracks.slice(50)},40,[]);
 assert.deepEqual([10,25,50,200].map(n=>deck.filter(s=>Number(s.id)<n).length),[10,18,24,40]);
 assert.equal(buildDeck({top:tracks.slice(0,5),albums:tracks.slice(50)},100,[]).length,100);
});

const config={mode:'save',selectionType:'genre',genre:'colombiano',songsPerRound:3,totalRounds:6};
function track(i){return {id:10000+i,album:{id:980},title:'Tema '+i,preview:'https://cdnt-preview.dzcdn.net/fake',rank:i,artist:{name:GENRE_ARTISTS.colombiano[i%GENRE_ARTISTS.colombiano.length]}}}
function mockLists(url,params){
  if(url.includes('/search/artist'))return {data:{data:[{name:params.q,id:GENRE_ARTISTS.colombiano.indexOf(params.q)+1}]}};
  if(url.endsWith('/top'))return {data:{data:Array.from({length:8},(_,i)=>track(Number(url.split('/').at(-2))-1+i*GENRE_ARTISTS.colombiano.length))}};

  if(url.endsWith('/album/980'))return {data:{genres:{data:[{name:'Cumbia'}]}}};
  if(url.includes('/search/playlist'))return {data:{data:[22,23].map(id=>({id,title:'Fiesta Colombia',nb_tracks:90}))}};
  if(url.includes('/playlist/')){
    const data=Array.from({length:90},(_,i)=>track(i));
    if(url.includes('/22/'))data.push({...track(91),artist:{name:'Solo en una lista'}});
    return {data:{data}};
  }
}
test('Colombiano aparece, rota artistas, sustituye una baja y mantiene 4 partidas por sala',async t=>{
  assert.ok((await getTopGenres()).includes('colombiano'));
  assert.ok((await searchGenres('colomb')).includes('colombiano'));
  let missing=true;
  t.mock.method(axios,'get',async(url,{params})=>{
    const result=mockLists(url,params);if(result)return result;
    if(missing){missing=false;return {data:{}}}
    return {data:track(Number(url.split('/').at(-1))-10000)};
  });
  assert.equal((await genreSongs('colombiano')).length,90);
  const room=createRoom('A','user',1);
  for(let game=0;game<5;game++){
    assert.ok(await startGame(room.id,config));
    const played=new Set(),last=new Map();
    for(let r=1;r<=6;r++){
      const round=await generateRound(room.id);
      assert.equal(round.songs.length,3);
      for(const s of round.songs){
        assert.ok(!played.has(s.id));played.add(s.id);
        assert.ok(!last.has(s.artist)||r-last.get(s.artist)>=3);
        last.set(s.artist,r);
      }
    }
    resetGame(room.id);
  }
  assert.equal(roomHistory(room).length,4);
  assert.equal(roomHistory(createRoom('B','other',1)).length,0);
});

test('Al terminar la carga no requiere red para avanzar y solo registra lo jugado',async t=>{
  let online=true;
  t.mock.method(axios,'get',async (url,{params})=>mockLists(url,params)??({data:online?track(Number(url.split('/').at(-1))-10000):{}}));
  const room=createRoom('A','user',1);
  assert.ok(await startGame(room.id,{...config,totalRounds:10,songsPerRound:6}));
  assert.equal(room.totalRounds,10);
  assert.ok(await generateRound(room.id));
  online=false;
  const calls=axios.get.mock.callCount();
  assert.equal(room.usedSongIds.size,6);
  assert.equal((await generateRound(room.id)).roundNumber,2);
  assert.equal(axios.get.mock.callCount(),calls);
  assert.equal(room.usedSongIds.size,12);
  resetGame(room.id);
});
test('la cabecera debe corresponder a una muestra válida y no seguir redirecciones',async t=>{
  const {previewAvailable}=await import('../dist/catalog.js');
  const url='https://cdnt-preview.dzcdn.net/fake';
  assert.equal(await previewAvailable('https://example.org/fake'),false);
  for(const [status,type,result] of [[200,'audio/mpeg',true],[403,'text/html',false],[200,'text/html',false],[302,'audio/mpeg',false]]){
    axios.head.mock.mockImplementation(async()=>({status,headers:{'content-type':type}}));
    assert.equal(await previewAvailable(url),result);
  }
});

import {pendingRound} from '../dist/musicEngine.js';

test('La tercera ronda espera solo su turno y el historial registra lo mostrado',async t=>{
  let release,checks=0;
  const gate=new Promise(resolve=>{release=resolve});
  t.mock.method(axios,'get',async (url,{params})=>{
    const hit=mockLists(url,params);
    if(hit)return hit;
    if(++checks>6)await gate;
    return {data:track(Number(url.split('/').at(-1))-10000)};
  });
  const room=createRoom('QA','local',1),progress=[];
  t.after(()=>{release();resetGame(room.id)});
  assert.ok(await startGame(room.id,{...config},(i,n)=>progress.push([i,n])));
  assert.deepEqual(progress,[[1,2],[2,2]]);
  assert.equal(checks,6);
  await generateRound(room.id);
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(checks>6);
  assert.equal((await generateRound(room.id)).roundNumber,2);
  assert.equal(room.usedSongIds.size,6);
  const next=generateRound(room.id);
  release();
  assert.equal((await next).roundNumber,3);
  await pendingRound(room,6);
  assert.equal(room.usedSongIds.size,9);
  assert.equal(checks,18);
});

test('Un catálogo agotado en segundo plano recorta solo las rondas pendientes y avisa una vez',async t=>{
  let checks=0,notices=0;
  t.mock.method(axios,'get',async(url,{params})=>mockLists(url,params)??{data:++checks<=6?track(Number(url.split('/').at(-1))-10000):{}});
  const room=createRoom('QA','local',1);
  t.after(()=>resetGame(room.id));
  assert.ok(await startGame(room.id,{...config},undefined,()=>notices++));
  await generateRound(room.id);
  await generateRound(room.id);
  assert.equal(await generateRound(room.id),null);
  assert.equal(room.totalRounds,2);
  assert.equal(notices,1);
  assert.match(room.catalogNotice,/2 rondas completas de las 6/);
});

test('Cancelar una preparación no modifica una partida nueva en la misma sala',async t=>{
  let release,checks=0;
  const gate=new Promise(resolve=>{release=resolve});
  t.mock.method(axios,'get',async(url,{params})=>{
    const hit=mockLists(url,params);
    if(hit)return hit;
    if(++checks>6 && checks<=9)await gate;
    return {data:track(Number(url.split('/').at(-1))-10000)};
  });
  const room=createRoom('QA','local',1);
  t.after(()=>{release();resetGame(room.id)});
  await startGame(room.id,{...config});
  await generateRound(room.id);
  const done=pendingRound(room,6);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(checks,9);
  await generateRound(room.id);
  const waiting=generateRound(room.id);
  resetGame(room.id);
  assert.equal(await waiting,null);
  release();
  assert.ok(await startGame(room.id,{...config,totalRounds:1}));
  await done;
  assert.equal(checks,12);
  assert.equal(room.totalRounds,1);
  assert.equal(room.usedSongIds.size,0);
});
