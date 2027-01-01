// Run after npm run build with node --test artistMode.test.mjs
import test from 'node:test';
test.beforeEach(t=>t.mock.method(axios,'head',async()=>({status:200,headers:{'content-type':'audio/mpeg'}})));
import assert from 'node:assert/strict';
import axios from 'axios';
import { buildDeck } from './dist/artistMode.js';
import { createRoom, startGame, generateRound, resetGame } from './dist/gameManager.js';

const tracks = (n, prefix) => Array.from({length:n}, (_,i) => ({
  id: prefix+i, artist:'Test', name:prefix+i
}));
test('60/40 por partida, sin duplicados y con sustitución en catálogos chicos', () => {
  const top = tracks(50,'T'), albums = tracks(100,'A');
  const deck = buildDeck({top,albums},30,[]);
  assert.equal(deck.filter(s=>s.id.startsWith('T')).length,18);
  assert.equal(new Set(deck).size,30);
  assert.equal(buildDeck({top:[],albums},30,[]).length,30);
  assert.equal(buildDeck({top,albums:[]},100,[]).length,50);
});

test('el historial penaliza sin excluir y pierde peso progresivamente', () => {
  const catalog = { top: tracks(2,'T'), albums:[] };
  const played = new Set(['test/t0']);
  const pick = history => {
    const draws = [0.3, 0.4];
    return buildDeck(catalog,1,history,()=>draws.shift())[0].id;
  };
  assert.equal(pick([]),'T0');
  assert.equal(pick([played]),'T1');
  assert.equal(pick([new Set(),new Set(),new Set(),played]),'T1');
  assert.equal(buildDeck(catalog,2,[played]).length,2);
});

test('reintenta error y búsqueda vacía, combina, deduplica y reutiliza sin repetir consultas', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  // Usar timers reales para las consultas y cancelar sólo la caducidad de la sala.
  const room = createRoom('A','user',1);
  t.mock.timers.reset();
  let search=0, calls=0, concerts=0;
  const track = id => ({id, album:{id:10}, artist:{name:'Test'},title:'Song '+id,preview:'https://cdnt-preview.dzcdn.net/fake'});
  t.mock.method(axios,'get',async (path,{params})=>{
    if(path.includes('/track/')) return {data:track(Number(path.split('/').at(-1)))};
    if(path.endsWith('/album/10'))return {data:{genres:{data:[{name:'Pop'}]}}};
    if(path.endsWith('/search')){concerts++;return {data:{data:[]}}}
    calls++;
    if(path.endsWith('/search/artist')){
      search++;
      if(search===1) return {data:{error:{code:4,type:'QuotaException'}}};
      return {data:{data:search===2?[]:[{id:1,name:'Test'}]}};
    }
    if(path.endsWith('/top')){
      assert.equal(params.limit,50);
      return {data:{data:[track(1),track(2)]}};
    }
    if(path.endsWith('/albums'))return {data:{data:[{id:10}]}};
    return {data:{data:[track(2),{...track(3),title:'Song 1'},track(4),track(5),track(6)]}};
  });
  const config = {mode:'save',selectionType:'artist',artist:'Test',songsPerRound:2,totalRounds:5};
  for(let i=0;i<5;i++){
    assert.ok(await startGame(room.id,config));
    assert.equal(room.totalRounds,2);
    const first=await generateRound(room.id), second=await generateRound(room.id);
    assert.equal(new Set([...first.songs,...second.songs].map(s=>s.name)).size,4);
    assert.equal(await generateRound(room.id),null);
    resetGame(room.id);
  }
  assert.equal(calls,6);
  assert.equal(concerts,2); // live y en vivo, una vez por catálogo incompleto
  assert.equal(search,3);
  assert.equal(await startGame(room.id,{...config,songsPerRound:6}),false);
  assert.equal(room.isGameStarted,false);
  assert.equal(room.totalRounds,0);
});
