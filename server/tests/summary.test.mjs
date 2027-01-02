import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareStory} from '../dist/summary.js';

import {gameStats,recordTime,countRound,resetHighlight,versusOrder} from '../dist/highlight.js';

function session(n,config={selectionType:'genre'}) {
  const players=Array.from({length:n},(_,i)=>({id:String(i),avatar:i+1,name:'P'+i}));
  const room={players,gameConfig:config,allSongs:[]};
  room.ready=prepareStory(room,config);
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
test('Versus con posiciones mezcladas muestra solo imágenes del ganador',async t=>{
  t.mock.method(axios,'get',async()=>({data:{}}));
  for(const mode of ['save','eliminate']){
    const room=session(3,{mode,selectionType:'versus',versusConfig:{type:'genre',option1:'Pop',option2:'Rock'}});
    await room.ready;
    vote(room,['a','a','b']);
    const stats=gameStats(room);
    assert.equal(stats.duel.winner,mode==='save'?'Rock':'Pop');
    assert.deepEqual(stats.images,[mode==='save'?'a':'b']);
  }
});
import axios from 'axios';

test('Empate de artistas usa los dos retratos antes que las carátulas',async t=>{
  t.mock.method(axios,'get',async (url,{params}={})=>url.endsWith('/search/artist')
    ? {data:{data:[{name:params.q,picture_big:'foto-'+params.q}]}}
    : {data:{}});
  const room=session(2,{mode:'eliminate',selectionType:'versus',versusConfig:{type:'artist',option1:'Grupo Uno',option2:'Grupo Dos'}});
  await room.ready;
  vote(room,['a','b']);
  assert.deepEqual(gameStats(room).images,['foto-Grupo Uno','foto-Grupo Dos']);
});

test('Empate con canciones mezcladas conserva la carátula de cada lado en orden',async t=>{
  t.mock.method(axios,'get',async()=>({data:{}}));
  const room=session(2,{mode:'save',selectionType:'versus',versusConfig:{type:'genre',option1:'Pop',option2:'Rock'}});
  await room.ready;
  vote(room,['a','b']);
  assert.deepEqual(gameStats(room).images,['b','a']);
});
// Adelantar el reloj de las solicitudes simuladas sin esperar los límites de red.
let clock=Date.now();
test.beforeEach(t=>{t.mock.method(Date,'now',()=>clock+=10000);});
import {story,prepareEditions} from '../dist/summary.js';
import {parseHistory} from '../dist/webHistory.js';

const yearTable=(year)=>'<table class="wikitable"><tr><th>No.</th><th>Title</th><th>Artist</th></tr>'+
  [1,2,3,4,5].map(n=>'<tr><td>'+n+'</td><td>"Song '+n+'"</td><td>Artist '+year+'</td></tr>').join('')+'</table>';

test('consulta cada partida, rota entre salas y congela el dato para todos',async t=>{
  let calls=0;
  t.mock.method(axios,'get',async (url, {params})=>{
    if(url.includes('wikidata')) return {data:{}};
    calls++;
    assert.equal(params.page,'Billboard Year-End Hot 100 singles of 1999');
    return {data:{parse:{text:{'*':yearTable(1999)}}}};
  });
  const seen=new Set();
  for(let i=0;i<5;i++){
    const room={gameConfig:{selectionType:'year',yearRange:{start:1999,end:1999}}};
    await prepareStory(room,room.gameConfig);
    const result=story(room,0,0);
    assert.equal(story(room,0,0),result);
    assert.match(result.fact,/1999/);
    assert.match(result.source,/wikipedia/);
    seen.add(result.fact);
  }
  assert.equal(calls,5);
  assert.equal(seen.size,5);
});

test('Versus consulta ambos rivales y muestra solo el ganador o ninguno en empate',async t=>{
  const calls=[];
  t.mock.method(axios,'get',async (_, {params})=>{
    const year=Number(params.page.slice(-4));
    calls.push(year);
    return {data:{parse:{text:{'*':yearTable(year)}}}};
  });
  for(const mode of ['save','eliminate','tie']){
    const room={gameConfig:{selectionType:'versus',mode,versusConfig:{type:'decade',option1:'1980s',option2:'2000s'}}};
    await prepareStory(room,room.gameConfig);
    const result=story(room,3,mode==='tie'?3:1);
    if(mode==='tie') assert.equal(result.fact,undefined);
    else assert.match(result.fact,mode==='save'?/198\d/:/200\d/);
  }
  assert.equal(calls.length,12);
  for(const decade of [198,200]) assert.equal(calls.filter(year=>Math.floor(year/10)===decade).length,6);
});

test('género usa la web y no reutiliza un dato anterior si falla la fuente',async t=>{
  let fail=false;
  t.mock.method(axios,'get',async (_, {params})=>{
    if(fail) throw Error('offline');
    if(params.action==='query') return {data:{}};
    assert.equal(params.page,'Vallenato');
    return {data:{parse:{text:{'*':'<tr><th>Orígenes musicales</th><td><a href="/wiki/A">Magdalena Grande</a><a href="/wiki/B">Caribe</a></td></tr>'}}}};
  });
  const room={gameConfig:{selectionType:'genre',genre:'vallenato'}};
  await prepareStory(room,room.gameConfig);
  assert.match(story(room,0,0).fact,/Magdalena Grande/);
  fail=true;
  await prepareStory(room,room.gameConfig);
  assert.equal(story(room,0,0).fact,undefined);
});

test('rechaza listas sin título o artista y mensajes demasiado largos',()=>{
  assert.deepEqual(parseHistory(yearTable(1999).replace('Title','Bad'),'url','',1999),[]);
  assert.deepEqual(parseHistory(yearTable('a'.repeat(120)),'url','',1999),[]);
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

test('género admite solo artistas con vínculo explícito y descarta fechas imprecisas',async t=>{
  const {relatedHistory}=await import('../dist/musicHistory.js');
  const artist=(id,genre,precision)=>({id,labels:{es:{value:id}},claims:{
    P136:[{mainsnak:{datavalue:{value:{id:genre}}}}],
    P31:[{mainsnak:{datavalue:{value:{id:'Q5'}}}}],
    P2031:[{mainsnak:{datavalue:{value:{time:'+2004-01-01T00:00:00Z',precision}}}}]
  }});
  t.mock.method(axios,'get',async()=>({data:{entities:{
    Q1:{id:'Q1',sitelinks:{eswiki:{title:'Vallenato'}}},
    Q2:artist('Q2','Q1',9),Q3:artist('Q3','Q4',9),Q5:artist('Q5','Q1',8)
  }}}));
  const result=await relatedHistory('Vallenato','');
  assert.equal(result.length,1);
  assert.match(result[0].fact,/2004.*Q2/);
});

test('un resultado tardío completa la pantalla una sola vez',async t=>{
  let deliver;
  t.mock.method(axios,'get',url=>url.includes('wikidata')?Promise.resolve({data:{}}):new Promise(resolve=>{deliver=resolve}));
  const room={gameConfig:{selectionType:'year',yearRange:{start:1985,end:1985}}};
  let updates=0;
  const pending=prepareStory(room,room.gameConfig,()=>updates++);
  assert.equal(story(room,0,0).fact,undefined);
  deliver({data:{parse:{text:{'*':yearTable(1985)}}}});
  await pending;
  assert.match(story(room,0,0).fact,/1985/);
  assert.equal(updates,1);
});

const duelArtists = {selectionType:'versus',mode:'save',
  versusConfig:{type:'artist',option1:'Olivia Rodrigo',option2:'Billie Eilish'}};

test('se reconocen premios de cantautoras aunque no responda la discografía',async t=>{
  const {additionalFacts}=await import('../dist/musicHistory.js');
  t.mock.method(axios,'get',async (url,{params})=>{
    if(params.action==='wbsearchentities') return {data:{search:[
      {id:'Q1',label:'Olivia Rodrigo',description:'cantautora y actriz estadounidense'}
    ]}};
    if(params.props==='claims') return {data:{entities:{Q1:{claims:{P166:[{
      mainsnak:{datavalue:{value:{id:'Q2'}}},
      qualifiers:{P585:[{datavalue:{value:{time:'+2022-01-01T00:00:00Z',precision:11}}}]}
    }]}}}}};
    if(params.props==='labels') return {data:{entities:{Q2:{labels:{es:{value:'Premio de prueba'}}}}}};
    throw Error('Discografía no disponible');
  });
  const results=await additionalFacts({type:'artist',name:'Olivia Rodrigo'});
  assert.match(results[0].fact,/2022.*Olivia Rodrigo.*Premio de prueba/);
  assert.match(results[0].source,/Q1#P166/);
});

test('Versus 3-2 conserva el álbum del ganador si fallan ambas fuentes externas',async t=>{
  t.mock.method(axios,'get',async (url,{params})=>{
    if(url.endsWith('/search/artist')) return {data:{data:[{name:params.q,id:params.q==='Olivia Rodrigo'?11:22}]}};
    if(url.endsWith('/albums')){
      const id=url.includes('/11/')?11:22;
      const album={record_type:'album',id,title:'Disco '+id,release_date:'2021-01-01'};
      return {data:{data:[album,{...album,release_date:'2099-01-01'},{...album,title:'Deluxe'}]}};
    }
    throw Error('503');
  });
  for(const mode of ['save','eliminate']){
    const room={gameConfig:{...duelArtists,mode}};
    await prepareStory(room,room.gameConfig);
    const result=story(room,3,2);
    const id=mode==='save'?11:22;
    assert.match(result.fact,mode==='save'?/2021.*Olivia Rodrigo.*Disco 11/:/2021.*Billie Eilish.*Disco 22/);
    assert.equal(result.source,'https://www.deezer.com/album/'+id);
    assert.equal(result,story(room,3,2));
  }
});

test('descarta resultados tardíos de una partida reiniciada',async t=>{
  let deliver, updates=0;
  t.mock.method(axios,'get',url=>url.includes('wikidata')?Promise.resolve({data:{}}):new Promise(resolve=>{deliver=resolve}));
  const room={gameConfig:{selectionType:'year',yearRange:{start:1986,end:1986}}};
  const pending=prepareStory(room,room.gameConfig,()=>updates++);
  story(room,0,0);
  resetHighlight(room);
  deliver({data:{parse:{text:{'*':yearTable(1986)}}}});
  await pending;
  assert.equal(updates,0);
  assert.equal(story(room,0,0).fact,undefined);
});

for(const [type,a,b] of [['artist','Uno','Dos'],['genre','salsa','rock'],['year','1991','2002'],['decade','1990s','2000s']]){
  test('Respaldo en vivo sin fuentes principales, normal y versus de '+type,async t=>{
    t.mock.method(axios,'get',async url=>{
      if(!url.includes('/track/')) throw Error('503');
      const id=url.split('/').pop();
      return {data:{id,title:'Tema '+id,artist:{name:id==='11'?'Uno':'Dos'},release_date:(id==='11'?'1991':'2002')+'-03-01'}};
    });
    for(const duel of [false,true]){
      const config=duel?{selectionType:'versus',mode:'eliminate',versusConfig:{type,option1:a,option2:b}}:
        {selectionType:type,[type]:a,[type+'Range']:{start:parseInt(a),end:parseInt(a)}};
      const room={gameConfig:config};
      await prepareStory(room,config);
      const round={songs:duel?[{id:'22'},{id:'11'}]:[{id:'11'}]};
      await prepareEditions(room,round,duel?['11','22']:undefined);
      const result=story(room,3,2);
      assert.match(result.fact,duel?/2002.*Tema 22.*Dos/:/1991.*Tema 11.*Uno/);
      assert.equal(result.source,'https://www.deezer.com/track/'+(duel?'22':'11'));
    }
  });
}
test('no confunde una reedición con un lanzamiento del año seleccionado',async t=>{
  const {editionFact}=await import('../dist/musicHistory.js');
  t.mock.method(axios,'get',async()=>({data:{id:3,title:'Tema',artist:{name:'Artista'},release_date:'2021-03-04'}}));
  assert.deepEqual(await editionFact({type:'year',name:'1991'},{id:'3'}),[]);
  assert.deepEqual(await editionFact({type:'artist',name:'Otra'},{id:'3'}),[]);
});

import {collect,draw,releaseKey,topicKey} from '../dist/factRotation.js';

test('cada hito único tiene un boleto aunque aparezca en varias fuentes',t=>{
  const key=releaseKey('Banda','Debut','2010','album');
  const pool=new Map();
  collect(pool,[
    {fact:'Premio',source:'wikidata'},
    {fact:'Lanzamiento',source:'musicbrainz.org/',eventKey:key},
    {fact:'La banda lanzó su álbum',source:'deezer',eventKey:releaseKey('BANDA','Debut','2010','album')},
    {fact:'Otro',source:'deezer'}
  ]);
  assert.equal(pool.size,3);
  for(let i=0;i<3;i++){
    const mock=t.mock.method(Math,'random',()=>(i+0.5)/3);
    const choice=draw('test'+i,pool);
    assert.equal(choice.fact,['Premio','Lanzamiento','Otro'][i]);
    assert.ok(!('eventKey' in choice));
    mock.mock.restore();
  }
});

test('1000 sorteos por modo excluyen los cinco anteriores y rotan al agotarse',()=>{
  for(const type of ['artist','genre','year','decade']){
    const key=topicKey({type,name:'1970'});
    const pool=new Map();
    collect(pool,Array.from({length:8},(_,i)=>({fact:'Dato '+i,source:'web'})));
    const seen=[];
    for(let i=0;i<1000;i++){
      const fact=draw(key,pool).fact;
      assert.ok(!seen.slice(-5).includes(fact));
      seen.push(fact);
    }
    const two=new Map([...pool].slice(0,2));
    const a=draw(key,two).fact;
    assert.notEqual(draw(key,two).fact,a);
    assert.equal(draw(key,two).fact,a);
  }
  assert.equal(topicKey({type:'decade',name:'1990s'}),topicKey({type:'decade',name:'1990',end:1990}));
});

test('un premio, álbumes, EP, sencillos y canciones compiten juntos sin importar el orden de llegada',async t=>{
  let searches=0;
  t.mock.method(axios,'get',async (url,{params})=>{
    if(url.endsWith('/search/artist')) return {data:{data:[{name:params.q,id:17}]}};
    if(url.endsWith('/albums')) return {data:{data:['album','ep','single','single'].map((record_type,i)=>({
      id:i+1,title:'Disco '+i,record_type,release_date:'2020-01-02'
    }))}};
    if(url.includes('/track/')) return {data:{id:77,title:'Pista',artist:{name:'Grupo'},release_date:'2019-10-10'}};
    if(params.action==='wbsearchentities'){
      searches++;
      return {data:{search:[{id:'Q1',label:'Grupo',description:'banda'}]}};
    }
    if(params.props==='claims') return {data:{entities:{Q1:{claims:{P166:[{
      mainsnak:{datavalue:{value:{id:'Q2'}}},
      qualifiers:{P585:[{datavalue:{value:{time:'+2022-01-01T00:00:00Z',precision:11}}}]}
    }]}}}}};
    if(params.props==='labels') return {data:{entities:{Q2:{labels:{es:{value:'Premio de prueba'}}}}}};
    throw Error('503');
  });
  t.mock.method(Math,'random',()=>0);
  const seen=[];
  for(let i=0;i<6;i++){
    const config={selectionType:'artist',artist:'Grupo'};
    const room={gameConfig:config};
    const pending=prepareStory(room,config);
    if(i%2) await pending;
    await prepareEditions(room,{songs:[{id:'77'}]});
    await pending;
    const result=story(room,0,0);
    assert.equal(story(room,0,0),result);
    seen.push(result.fact);
  }
  assert.equal(searches,6);
  assert.equal(new Set(seen).size,6);
  for(const kind of ['Premio','álbum','EP','sencillo','Pista']) assert.ok(seen.some(text=>text.includes(kind)));
});

test('Versus no consume el hito del perdedor y comparte rotación con el modo normal',async t=>{
  t.mock.method(Math,'random',()=>0);
  t.mock.method(axios,'get',async(_,{params})=>({data:{parse:{text:{'*':yearTable(params.page.slice(-4))}}}}));
  const config={selectionType:'versus',mode:'save',versusConfig:{type:'year',option1:'1976',option2:'1977'}};
  const room={gameConfig:config};
  await prepareStory(room,config);
  assert.match(story(room,3,1).fact,/Song 1/);
  for(const year of [1976,1977]){
    room.gameConfig={selectionType:'year',yearRange:{start:year,end:year}};
    await prepareStory(room,room.gameConfig);
    assert.match(story(room,0,0).fact,year===1976?/Song 2/:/Song 1/);
  }
});

test('rango con pocos datos amplía a otro año sin salir del rango',async t=>{
  const years=[];
  t.mock.method(axios,'get',async(_,{params})=>{
    const year=params.page.slice(-4);
    years.push(year);
    return {data:{parse:{text:{'*':yearTable(year)}}}};
  });
  const config={selectionType:'year',yearRange:{start:2007,end:2008}};
  await prepareStory({gameConfig:config},config);
  assert.deepEqual(years.sort(),['2007','2008']);
});

import {shortlist,prepareTicket} from '../dist/factRotation.js';

test('la muestra de diez representa todas las categorías aunque haya cien sencillos',()=>{
  const pool=new Map();
  const types=['release','award','nomination','career','instruments'];
  for(const category of types) collect(pool,Array.from({length:category==='release'?100:4},
    (_,i)=>({category,fact:category+i,source:'test'})));
  for(let i=0;i<100;i++){
    const ids=shortlist('diversidad',pool);
    assert.equal(new Set(ids).size,10);
    for(const type of types) assert.equal(ids.filter(id=>pool.get(id).category===type).length,2);
  }
});

test('preparar un rival no consume su dato y corta rachas sin favorecer una categoría',t=>{
  const pool=new Map();
  collect(pool,['release','release','release','award'].map((category,i)=>({category,fact:'Hito '+i,source:'test'})));
  t.mock.method(Math,'random',()=>0);
  const first=prepareTicket('racha',pool);
  assert.equal(prepareTicket('racha',pool).id,first.id);
  assert.equal(draw('racha',pool,first).fact,'Hito 0');
  assert.equal(draw('racha',pool).fact,'Hito 1');
  assert.equal(draw('racha',pool).fact,'Hito 3');
  assert.equal(draw('racha',pool).fact,'Hito 2');
});

test('Versus prepara las dos elecciones antes de conocer el marcador',async t=>{
  t.mock.method(axios,'get',async(_,{params})=>({data:{parse:{text:{'*':yearTable(params.page.slice(-4))}}}}));
  let draws=0;
  t.mock.method(Math,'random',()=>{draws++;return 0});
  const config={selectionType:'versus',mode:'save',versusConfig:{type:'year',option1:'1974',option2:'1975'}};
  const room={gameConfig:config};
  await prepareStory(room,config);
  // Un año y una selección por cada rival.
  assert.equal(draws,4);
  const result=story(room,1,3);
  assert.match(result.fact,/1975/);
  assert.equal(draws,4);
  assert.deepEqual(Object.keys(result).sort(),['fact','images','source']);
});

test('clasifica curiosidades verificables sin mezclar entidades con el artista',async t=>{
  const {additionalFacts}=await import('../dist/musicHistory.js');
  const claim=value=>({mainsnak:{datavalue:{value}}});
  t.mock.method(axios,'get',async(url,{params})=>{
    if(params.action==='wbsearchentities') return {data:{search:[{id:'Q1',label:'Banda',description:'banda'}]}};
    if(params.props==='claims') return {data:{entities:{Q1:{claims:{
      P571:[claim({time:'+1999-01-01',precision:9})],P737:[claim({id:'Q2'})],
      P264:[claim({id:'Q3'})],P1303:[claim({id:'Q4'})]
    }}}}};
    if(params.props==='labels') return {data:{entities:{Q2:{labels:{es:{value:'Otra banda'}}},Q4:{labels:{es:{value:'guitarra'}}}}}};
    throw Error('sin discografía');
  });
  const facts=await additionalFacts({type:'artist',name:'Banda'});
  assert.deepEqual(facts.map(f=>f.category).sort(),['career','influences','instruments']);
  assert.ok(facts.every(f=>f.source.includes('/Q1#')));
});

test('si falla la tabla, solo admite ganadores del período con año preciso',async t=>{
  const award=(year,precision=9)=>({mainsnak:{datavalue:{value:{id:'Q'+year}}},
    qualifiers:{P585:[{datavalue:{value:{time:'+'+year+'-01-01',precision}}}]}});
  t.mock.method(axios,'get',async(url,{params})=>{
    if(!url.includes('wikidata')) throw Error('tabla no disponible');
    if(params.props==='claims') return {data:{entities:{Q1065651:{claims:{
      P1346:[award(2000),award(2001,8),award(1999),award(2010)]
    }}}}};
    return {data:{entities:Object.fromEntries(params.ids.split('|').map(id=>[id,{labels:{es:{value:id}}}]))}};
  });
  const {additionalFacts}=await import('../dist/musicHistory.js');
  const facts=await additionalFacts({type:'decade',name:'2000s'});
  assert.equal(facts.length,1);
  assert.match(facts[0].fact,/2000.*Q2000.*MTV/);
  assert.equal(facts[0].category,'award');
});

test('género incorpora instrumentos y subgéneros de la página consultada',()=>{
  const html=['Instrumentos comunes','Subgéneros'].map(h=>'<tr><th>'+h+'</th><td><a href="/wiki/A">Ejemplo</a></td></tr>').join('');
  assert.deepEqual(parseHistory(html,'url','').map(item=>item.category),['instruments','styles']);
});

test('comparaciones solo para fichas completas del artista correcto y sin inventar desempates',async()=>{
  const {albumDetails}=await import('../dist/deezer.js');
  const data=[{title:'Inicio',duration:120},{title:'Final',duration:190}];
  const album={id:7,artist:{id:3},title:'Disco',nb_tracks:2,tracks:{data}};
  assert.deepEqual(albumDetails(album,4,7),[]);
  assert.deepEqual(albumDetails({...album,nb_tracks:8},3,7),[]);
  const facts=albumDetails(album,3,7);
  assert.equal(facts.length,4);
  assert.ok(facts.some(f=>f.fact.includes('Final')&&f.fact.includes('3:10')));
  assert.ok(facts.every(f=>f.source.endsWith('/7')));
  data[0].duration=190;
  assert.ok(!albumDetails(album,3,7).some(f=>f.category==='duration'));
});

test('solo con metadatos del catálogo hay variedad en tres victorias seguidas',async t=>{
  const config={selectionType:'artist',artist:'Artista de prueba'};
  t.mock.method(axios,'get',async url=>{
    if(url.endsWith('/search/artist')) return {data:{data:[{name:config.artist,id:55}]}};
    if(url.endsWith('/albums')) return {data:{data:Array.from({length:20},(_,i)=>({
      id:i+1,record_type:i?'single':'album',title:'Obra '+i,release_date:'2020-03-04'
    }))}};
    if(url.endsWith('/album/1')) return {data:{id:1,artist:{id:55},title:'Obra 0',nb_tracks:2,
      tracks:{data:[{title:'Entrada',duration:150},{title:'Salida',duration:215}]}}};
    throw Error('503');
  });
  const seen=[];
  for(let i=0;i<3;i++){
    const room={gameConfig:config};
    await prepareStory(room,config);
    seen.push(story(room,0,0).fact);
  }
  assert.ok(seen.every(Boolean));
  assert.ok(seen.some(f=>!f.includes('lanzó')));
});

test('Almas gemelas conserva una pareja real y estable cuando hay empates',()=>{
  for(let n=3;n<=8;n++){
    const room=session(n);
    vote(room,Array(n).fill('a'));
    const award=()=>gameStats(room).awards.find(x=>x.title==='Almas gemelas');
    assert.equal(award().people.length,2);
    assert.deepEqual(award().people.map(p=>p.name),['P0','P1']);
    assert.equal(award().detail,'1 de 1 votos en común');
  }
  const room=session(4);
  vote(room,['a','b','a','b']);
  const pair=gameStats(room).awards.find(x=>x.title==='Almas gemelas');
  assert.deepEqual(pair.people.map(p=>p.name),['P0','P2']);
});

test('Un único ganador por premio individual aunque empaten en velocidad o mayoría',async()=>{
  const {podium}=await import('../dist/summary.js');
  const round={votes:['a','a','a','b','b'].map(songId=>({songId}))};
  const players=round.votes.map(({songId},i)=>({id:String(i),name:'P'+i,avatar:i+1,elapsed:i<3?1000:2000,rounds:1,picks:new Map([[round,songId]])}));
  assert.deepEqual(podium(players,{players}).awards.map(a=>a.people.map(p=>p.name)),
    [['P0'],['P3'],['P0'],['P3'],['P0','P1']]);
});
