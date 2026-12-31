import test from 'node:test';
import assert from 'node:assert/strict';
import './catalog.mjs';
import axios from 'axios';
import {GENRE_ARTISTS} from '../dist/deezer.js';
import {clean} from '../dist/songRules.js';
import {createRoom,startGame,generateRound,resetGame} from '../dist/gameManager.js';

test('60 artistas diferentes por cada género',()=>{
  for(const [g,names] of Object.entries(GENRE_ARTISTS)){
    assert.equal(names.length,60,g);
    assert.equal(new Set(names.map(clean)).size,60,g);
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
