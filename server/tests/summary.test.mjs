import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareStory} from '../dist/summary.js';
import {lookup,topics} from '../dist/musicHistory.js';
import {gameStats,recordTime,countRound,resetHighlight,versusOrder} from '../dist/highlight.js';

function session(n,config={selectionType:'genre'}) {
  const players=Array.from({length:n},(_,i)=>({id:String(i),avatar:i+1,name:'P'+i}));
  const room={players,gameConfig:config,allSongs:[]};
  prepareStory(room,config);
  return room;
}
function vote(room,ids){
  const round=room.currentRound={songs:['a','b'].map(id=>({id,albumArt:id})),
    votes:ids.map((songId,i)=>({playerId:String(i),songId}))};
  versusOrder.set(round,['b','a']);
  ids.forEach((_,i)=>recordTime(room,String(i),1000+i*400));
  countRound(room);
}
test('solo, pareja y cinco premios con mayoría y tiempos distintos',()=>{
  const one=session(1);vote(one,['a']);assert.equal(gameStats(one).best,1000);
  const two=session(2);vote(two,['a','a']);vote(two,['b','a']);
  assert.deepEqual(gameStats(two).affinity,{same:1,shared:2});
  const many=session(3);vote(many,['a','a','b']);
  const stats=gameStats(many);
  assert.equal(stats.awards.length,5);
  assert.deepEqual(stats.awards.at(-1).people.map(p=>p.name),['P0','P1']);
  assert.equal(stats.awards[3].people[0].avatar,3);
});
test('Versus con posiciones mezcladas muestra solo imágenes del ganador',()=>{
  for(const mode of ['save','eliminate']){
    const room=session(3,{mode,selectionType:'versus',versusConfig:{type:'genre',option1:'Pop',option2:'Rock'}});
    vote(room,['a','a','b']);
    const stats=gameStats(room);
    assert.equal(stats.duel.winner,mode==='save'?'Rock':'Pop');
    assert.deepEqual(stats.images,[mode==='save'?'a':'b']);
  }
});
test('el dato del artista permanece en la partida y alterna al reiniciar',()=>{
  const room=session(1,{selectionType:'artist',artist:'Nirvana'});
  room.allSongs=[];
  const first=gameStats(room).fact;
  assert.equal(gameStats(room).fact,first);
  resetHighlight(room);prepareStory(room,room.gameConfig);
  assert.notEqual(gameStats(room).fact,first);
});

test('cobertura histórica de los géneros y rangos del selector',async()=>{
  const {getTopGenres}=await import('../dist/deezer.js');
  for(const name of await getTopGenres(100)) assert.ok(lookup({type:'genre',name}).length,name);
  for(let year=1960;year<=2025;year++) assert.ok(lookup({type:'year',name:String(year)}).length,String(year));
  for(let year=1960;year<=2020;year+=10) assert.ok(lookup({type:'decade',name:year+'s'}).length);
  for(const entry of lookup(topics({selectionType:'year',yearRange:{start:1992,end:1992}})[0])){
    assert.match(entry.fact,/1992/);
    assert.equal(new URL(entry.source).protocol,'https:');
  }
});

test('se prepara un hito por rival, se muestra solo el ganador y ninguno en empate',()=>{
  for(const [type,option1,option2] of [['genre','rock','reggaeton'],['decade','1990s','2000s'],['year','1990','2012']]){
    const config={selectionType:'versus',versusConfig:{type,option1,option2}};
    const candidates=topics(config).map(lookup);
    assert.equal(candidates.length,2);
    for(const mode of ['save','eliminate']){
      const room=session(3,{...config,mode});
      vote(room,['a','b','a']);
      const stats=gameStats(room);
      assert.ok(candidates[mode==='save'?1:0].some(h=>h.fact===stats.fact && h.source===stats.source));
      assert.doesNotMatch(stats.fact,/Deezer|votos/);
    }
    const tied=session(2,config);
    vote(tied,['a','b']);
    assert.equal(gameStats(tied).fact,undefined);
  }
});

test('los cuatro artistas de los duelos tienen hitos locales y fuente aun sin red',()=>{
  for(const name of ['Gracie Abrams','Billie Eilish','Olivia Rodrigo','Sabrina Carpenter']){
    const entries=lookup({type:'artist',name});
    assert.ok(entries.length>=2);
    for(const item of entries) assert.ok(item.source.startsWith('https://'));
  }
});

test('los puestos anuales distinguen el número uno de otros puestos',()=>{
  const hit=name=>lookup({type:'artist',name}).find(f=>f.source.includes('spotify.com/2024'));
  assert.match(hit('Billie Eilish').fact,/2024.*BIRDS OF A FEATHER.*puesto 3/);
  assert.match(hit('Sabrina Carpenter').fact,/2024.*Espresso.*más escuchada/);
});

test('un artista sin premios conserva sus lanzamientos y descarta los ajenos o futuros',async t=>{
  const {default:axios}=await import('axios');
  const {additionalFacts}=await import('../dist/musicHistory.js');
  const id='fcf8e3cc-40cc-4eb4-b131-05ab436b2be2';
  const row={id,title:'Debut','primary-type':'Album','artist-credit':[{artist:{id}}],'first-release-date':'2019-03-04'};
  let calls=0;
  t.mock.method(axios,'get',async (url,{params})=>{
    calls++;
    if(params.action==='wbsearchentities') return {data:{search:[{label:'Test Band',description:'banda',id:'Q42'}]}};
    if(params.action==='wbgetentities') return {data:{entities:{Q42:{claims:{P434:[{mainsnak:{datavalue:{value:id}}}]}}}}};
    return {data:{'release-groups':[row,{...row,'artist-credit':[]},{...row,'first-release-date':'2099'},{...row,'secondary-types':['Live']}]}};
  });
  const topic={type:'artist',name:'Test Band'};
  const [a,b]=await Promise.all([additionalFacts(topic),additionalFacts(topic)]);
  assert.equal(calls,3);
  assert.deepEqual(a,b);
  assert.equal(a.length,1);
  assert.match(a[0].fact,/4 de marzo de 2019.*Debut.*Test Band/);
  assert.ok(a[0].source.endsWith(id));
});
