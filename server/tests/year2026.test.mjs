import test from 'node:test';
import assert from 'node:assert/strict';
import './catalog.mjs';
import {createRoom,startGame,generateRound,resetGame} from '../dist/gameManager.js';
import {yearPlaylistMap} from '../dist/deezer.js';

process.env.SAVEORKILL_CATALOG='synthetic-only';
test('2026 cierra el rango anual y funciona en la decada y en Versus',async()=>{
  assert.equal(yearPlaylistMap[2026],'16200684123');
  const room=createRoom('QA','user',1);
  const config={mode:'save',songsPerRound:2,totalRounds:1};
  for(const settings of [
    {selectionType:'year',yearRange:{start:2026,end:2026},songsPerRound:6},
    {selectionType:'decade',decadeRange:{start:2020,end:2020}},
    {selectionType:'versus',versusConfig:{type:'year',option1:'2026',option2:'2025'}}
  ]){
    assert.ok(await startGame(room.id,{...config,...settings}));
    const round=await generateRound(room.id);
    assert.equal(round.songs.length,settings.songsPerRound??2);
    if(settings.selectionType!=='decade')assert.ok(round.songs.some(s=>s.releaseYear===2026));
    resetGame(room.id);
  }
  assert.equal(await startGame(room.id,{...config,selectionType:'year',yearRange:{start:2027,end:2027}}),false);
});
