import test from 'node:test';
import assert from 'node:assert/strict';
import {familyMatch,suitablePlaylist,genreMatch} from '../dist/classification.js';
import {getTopGenres,searchGenres} from '../dist/deezer.js';
import {clean} from '../dist/songRules.js';
import axios from 'axios';

test('Las seis categorías se pueden elegir y buscar con y sin acentos o guiones',async()=>{
  const all=await getTopGenres();
  for(const g of ['rock','rock en español','pop','pop latino','k-pop','j-pop']){
    assert.ok(all.includes(g));
    assert.ok((await searchGenres(clean(g).replaceAll(' ',''))).includes(g));
  }
  assert.equal(all.length,20);
});

test('El género concreto del álbum prevalece sobre sus etiquetas generales',()=>{
  const check=(labels,expected,name='Song')=>{
    for(const g of ['pop','rock','rock en espanol','pop latino','k pop','j pop']){
      assert.equal(familyMatch(g,labels.map(clean),{artist:'Grupo',name},4),g===expected,labels+' en '+g);
    }
  };
  check(['Pop','Rock'],'pop');
  check(['Pop/Rock','Rock'],'pop');
  check(['Rock alternativo'],'rock');
  check(['Rock','Rock Latino'],'rock en espanol');
  check(['Rock','Latin Rock'],'rock en espanol');
  check(['Pop','Pop Latino'],'pop latino');
  check(['Pop','Latino'],'pop latino');
  check(['Pop','J-Pop'],'j pop');
  check(['Pop','Korean Pop'],'k pop');
  check(['Rock'],'rock en espanol','En la ciudad de la furia');
  check(['Pop'],'pop latino','Te quiero');
  check(['Pop'],'pop','Whenever, Wherever');
});

test('Se filtran las listas mixtas y no se confunden nombres de géneros',()=>{
  for(const l of ['rock en español','Latin rock','rock latino','pop rock','rock pop'])
    assert.equal(suitablePlaylist('rock',clean(l)),false,l);
  for(const l of ['latin pop','pop en español','pop latino','J-Pop','KPOP'])
    assert.equal(suitablePlaylist('pop',clean(l)),false,l);
  assert.ok(suitablePlaylist('pop','pop rock'));
  assert.ok(suitablePlaylist('rock','rock classics'));
});

test('Las listas y el artista no pueden anular una etiqueta específica',async t=>{
  t.mock.method(axios,'get',async()=>({data:{genres:{data:[{name:'Rock'},{name:'Rock Latino'}]}}}));
  const track={artist:'Queen',name:'Tema'};
  assert.equal(await genreMatch({selectionGenre:'rock',sources:9},track,127),false);
  assert.equal(await genreMatch({selectionGenre:'rock en español'},track,127),true);
});

test('Dos listas de pop rock y una de pop reclasifican la pista, sin arrastrar otras del mismo artista',async t=>{
  const {genreSongs,resolveTrack}=await import('../dist/catalog.js');
  const tracks=[1,2,3].map(id=>({id:9000+id,title:'Song '+id,artist:{name:'Same Group'},album:{id:788},preview:'https://cdnt-preview.dzcdn.net/fake'}));
  t.mock.method(axios,'head',async()=>({status:200,headers:{}}));
  t.mock.method(axios,'get',async (url,{params})=>{
    if(url.includes('/search/playlist')){
      const mixed=params.q==='pop rock';
      const ids=mixed?[80,81]:[params.q.startsWith('rock')?82:83];
      return {data:{data:ids.map(id=>({id,title:mixed?'Pop Rock':id===82?'Rock':'Pop',nb_tracks:100}))}};
    }
    if(url.includes('/playlist/'))return {data:{data:url.includes('/81/')?[tracks[0],tracks[0],tracks[2]]:url.includes('/83/')?tracks.slice(0,2):tracks}};
    if(url.includes('/track/'))return {data:tracks.find(x=>url.endsWith('/'+x.id))};
    if(url.endsWith('/album/788'))return {data:{genres:{data:[{name:'Rock'}]}}};
    return {data:{data:[]}};
  });
  const rock=await genreSongs('rock',1),pop=await genreSongs('pop',1);
  assert.deepEqual(rock.map(t=>t.id),['9002','9003']);
  assert.ok(await resolveTrack(rock[0]));
  assert.equal(await resolveTrack(pop.find(t=>t.id==='9003')),undefined);
  const chosen=await resolveTrack(pop.find(t=>t.id==='9001'));
  assert.ok(chosen);
  assert.ok(await resolveTrack(chosen));
  assert.equal(await resolveTrack(pop.find(t=>t.id==='9002')),undefined);
});

test('Los títulos ambiguos usan el idioma del álbum como indicio',()=>{
  const track={artist:'Grupo',name:'Jueves',albumName:'A las cinco en el Astoria'};
  assert.equal(familyMatch('pop',['pop'],track),false);
  assert.equal(familyMatch('pop latino',['pop'],track),true);
  assert.equal(familyMatch('pop',['pop'],{...track,name:'The Other Side'}),true);
  assert.equal(suitablePlaylist('pop','pop exitos'),false);
});
