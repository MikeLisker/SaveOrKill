import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import './catalog.mjs';
import axios from 'axios';
import {GENRE_ARTISTS} from '../dist/deezer.js';
import {clean} from '../dist/songRules.js';
import {createRoom,startGame,generateRound,resetGame} from '../dist/gameManager.js';

const catalog=JSON.parse(readFileSync(new URL('../data/genreArtists.json',import.meta.url),'utf8'));
test('identidades y referencias de los 44 géneros',()=>{
  assert.equal(Object.keys(catalog).length,44);
  const aliases=[['tupac','2pac'],['jhay cortez','jhayco'],['txt','tomorrow x together'],
    ['cat stevens','yusuf cat stevens'],['johan sebastian bach','johann sebastian bach'],
    ['george friedrich handel','george frideric handel'],['antony santos','anthony santos']];
  for(const [genre,{artists,sources}] of Object.entries(catalog)){
    const identities=new Set(),names=new Set();
    for(const {name,id,source} of artists){
      assert.ok(name.trim() && sources[source],genre+' '+name);
      const url=new URL(sources[source]);
      assert.ok(['everynoise.com','musicbrainz.org'].includes(url.hostname));
      assert.match(id,url.hostname==='musicbrainz.org'?/^[a-f0-9-]{36}$/:/^[a-zA-Z0-9]{22}$/);
      identities.add(id);
      const key=clean(name).replace(/^the /,'').replace(/\b(y|and)\b/g,'').replace(/ +/g,' ').trim();
      names.add(aliases.find(group=>group.includes(key))?.[0]??key);
    }
    assert.equal(identities.size,artists.length,genre);
    assert.equal(names.size,artists.length,genre);
  }
});
test('separación de géneros en los duelos',()=>{
  assert.ok(GENRE_ARTISTS.rock.includes('Alanis Morissette'));
  assert.ok(!GENRE_ARTISTS.pop.includes('Alanis Morissette'));
  for(const genre of ['rock','alternative','pop']) assert.ok(GENRE_ARTISTS[genre].includes('Avril Lavigne'));
  for(const genre of ['rock','metal']) assert.ok(GENRE_ARTISTS[genre].includes('Metallica'));
  for(const [left,right] of [['rock','rock en espanol'],['pop','pop latino'],['reggaeton','vallenato']]){
    const ids=new Set(catalog[left].artists.map(a=>a.id));
    assert.deepEqual(catalog[right].artists.filter(a=>ids.has(a.id)),[]);
  }
});

test('Al menos 90 artistas diferentes por cada género',()=>{
  for(const [g,names] of Object.entries(GENRE_ARTISTS)){
    assert.ok(names.length>=90,g);
    assert.equal(new Set(names.map(clean)).size,names.length,g);
  }
});

test('límites de rondas por cantidad y rango de años',async()=>{
  const r=createRoom('QA','test',1);
  for(const [songsPerRound,totalRounds] of [[2,21],[3,16],[4,16],[5,11],[6,11]]){
    const base={mode:'save',songsPerRound,totalRounds};
    assert.equal(await startGame(r.id,{...base,selectionType:'genre',genre:'rock'}),false);
    assert.equal(await startGame(r.id,{...base,selectionType:'year',yearRange:{start:2000,end:1999+totalRounds}}),false);
  }
});

test('dos partidas completas en la sala reutilizan artistas con canciones diferentes',async()=>{
  const r=createRoom('QA','user',1),ids=new Set();
  for(let game=0;game<2;game++){
    const leads=new Set();
    assert.ok(await startGame(r.id,{mode:'save',selectionType:'genre',genre:'rock',songsPerRound:6,totalRounds:10}));
    for(let n=0;n<10;n++)for(const song of (await generateRound(r.id)).songs){
      leads.add(song.artist);
      ids.add(song.id);
    }
    assert.equal(leads.size,60);
    resetGame(r.id);
  }
  assert.equal(ids.size,120);
});

test('si el top 25 no pasa la validación, se comprueba el puesto 26',async()=>{
  const get=axios.get;
  let pages=0;
  try{
    axios.get=async(url,opts)=>{
      const result=await get(url,opts);
      if(!url.endsWith('/top'))return result;
      if(opts.params.index===25){pages++;return result}
      result.data.data=Array.from({length:25},(_,i)=>({...result.data.data[0],title:'Tema '+i+' (Remix)'}));
      return result;
    };
    const room=createRoom('QA','offset',1);
    assert.ok(await startGame(room.id,{mode:'save',selectionType:'genre',genre:'salsa',songsPerRound:2,totalRounds:1}));
    const round=await generateRound(room.id);
    assert.equal(pages,2);
    assert.deepEqual(round.songs.map(s=>s.genrePosition),[26,26]);
  }finally{axios.get=get}
});

test('La ventana de cuatro partidas no bloquea al artista en la quinta y conserva su top en caché',async t=>{
  const original=GENRE_ARTISTS.rock;
  const room=createRoom('QA','local',1);
  t.after(()=>{GENRE_ARTISTS.rock=original;resetGame(room.id)});
  GENRE_ARTISTS.rock=original.slice(0,2);
  const songs=new Set(),tops=new Set();
  let topCalls=0;
  const get=axios.get;
  t.mock.method(axios,'get',async(url,opts)=>{
    if(url.endsWith('/top')){tops.add(url);topCalls++}
    return get(url,opts);
  });
  for(let i=0;i<5;i++){
    assert.ok(await startGame(room.id,{mode:'save',selectionType:'genre',genre:'rock',songsPerRound:2,totalRounds:1}));
    const {songs:round}=await generateRound(room.id);
    assert.deepEqual(new Set(round.map(s=>s.artist)),new Set(GENRE_ARTISTS.rock));
    round.forEach(s=>songs.add(s.id));
    resetGame(room.id);
  }
  assert.equal(songs.size,10);
  assert.equal(topCalls,tops.size);
});
