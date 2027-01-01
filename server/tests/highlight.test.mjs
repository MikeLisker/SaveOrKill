import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countRound, finishHighlight, resetHighlight } from '../dist/highlight.js';

const round = (...ids) => ({
  votes: ids.map((songId, playerId) => ({songId,playerId})),
  songs: ['a','b','c'].map(id => ({id, name:id, artist:'Artist', albumArt:''}))
});

test('Final votes accumulate once across rounds and clear on reset', () => {
  const room = { currentRound: round('a','a','a') };
  countRound(room);
  countRound(room);
  room.currentRound = round('b','b','c');
  assert.equal(finishHighlight(room).name,'a');
  assert.equal(finishHighlight(room).votes,3);
  resetHighlight(room);
  room.currentRound = round();
  assert.equal(finishHighlight(room),null);
});

test('Tie result stays identical on reconnect, excluding lower counts', () => {
  const room = { currentRound: round('a','a','c') };
  countRound(room);
  room.currentRound = round('b','b');
  const pick = finishHighlight(room);
  assert.ok(['a','b'].includes(pick.name));
  assert.equal(pick.votes,2);
  assert.equal(finishHighlight(room),pick);
});

test('Same recording on a different release combines votes', () => {
  const room = { currentRound: round('a','a') };
  room.currentRound.songs[0].isrc = 'recording';
  countRound(room);
  room.currentRound = round('b','c','c');
  room.currentRound.songs[1].isrc = 'recording';
  assert.equal(finishHighlight(room).votes,3);
});

import { gameStats, recordTime, restoreVoter, versusOrder } from '../dist/highlight.js';

test('Average first vote, including a player who reconnects and changes vote', () => {
  const room = {players:[{id:'p',name:'Luz'},{id:'b',name:'Mar'}],currentRound:round('a')};
  recordTime(room,'p',1000);
  recordTime(room,'p',6000);
  recordTime(room,'b',3000);
  room.players[0].id='q';
  restoreVoter(room,'p','q');
  recordTime(room,'q',12000);
  room.currentRound=round('b');
  recordTime(room,'q',2000);
  assert.deepEqual(gameStats(room).ranked, [
    {name:'Luz',ms:1500,rounds:2}, {name:'Mar',ms:3000,rounds:1}
  ]);
  resetHighlight(room);
  assert.equal(gameStats(room).ranked.length,0);
});

for (const type of ['year','artist','genre','decade']) {
  test('Shuffled duel in ' + type + ' counts once, both modes and tie', () => {
    const room = {gameConfig:{selectionType:'versus',mode:'save',
      versusConfig:{type,option1:'A',option2:'B'}},currentRound:round('b','b','a')};
    versusOrder.set(room.currentRound,['b','a']);
    countRound(room);
    countRound(room);
    assert.equal(gameStats(room).duel.winner,'A');
    room.gameConfig.mode='eliminate';
    assert.equal(gameStats(room).duel.winner,'B');
    room.currentRound=round('b');
    versusOrder.set(room.currentRound,['a','b']);
    countRound(room);
    assert.equal(gameStats(room).duel.winner,null);
    assert.deepEqual(gameStats(room).duel.votes,[2,2]);
  });
}

test('A returning player keeps their time with the updated avatar and name', () => {
  const room = {players:[{id:'a',name:'Sol',avatar:3}],currentRound:round('a')};
  recordTime(room,'a',1200);
  room.players=[{id:'b',name:'Luna',avatar:6},{id:'c',name:'Mar',avatar:4}];
  restoreVoter(room,'a','b');
  const stats=gameStats(room);
  assert.deepEqual(stats.ranked,[{name:'Luna',avatar:6,ms:1200,rounds:1}]);
  assert.deepEqual(stats.unranked,[{name:'Mar',avatar:4}]);
});

test('En solitario la canción y el tiempo corresponden al mismo primer voto, incluso tras volver',()=>{
  const room={players:[{id:0,name:'Sol'}],currentRound:round('a')};
  recordTime(room,0,1350);
  countRound(room);
  room.currentRound=round('c');
  recordTime(room,0,410);
  room.currentRound.votes[0].songId='b';
  recordTime(room,0,920);
  countRound(room);
  room.players[0].id='new';
  restoreVoter(room,0,'new');
  const first=gameStats(room).fastest;
  assert.equal(first.name,'c');
  assert.equal(first.ms,410);
  room.currentRound=round();
  countRound(room);
  assert.deepEqual(gameStats(room).fastest,first);
  resetHighlight(room);
  assert.equal(gameStats(room).fastest,undefined);
});
test('Una sala con varios participantes conserva el resumen colectivo aunque vote uno solo',()=>{
  const room={players:[{id:0,name:'Sol'},{id:1,name:'Luz'}],currentRound:round('a')};
  recordTime(room,0,450);
  assert.equal(gameStats(room).fastest,undefined);
  assert.equal(finishHighlight(room).name,'a');
});

test('Solo uses only earlier accepted votes for the comparison', () => {
  const room={players:[{id:0,name:'Mely',avatar:3}],currentRound:round('a')};
  recordTime(room,0,1800);
  assert.deepEqual(room.currentRound.votes[0].soloTime,{ms:1800});
  recordTime(room,0,4000);
  room.currentRound=round('b');
  recordTime(room,0,1300);
  assert.deepEqual(room.currentRound.votes[0].soloTime,{ms:1300,previousMs:1800});
  room.currentRound=round('c');
  recordTime(room,0,1550);
  assert.deepEqual(room.currentRound.votes[0].soloTime,{ms:1550,previousMs:1550});
  resetHighlight(room);
  room.currentRound=round('a');
  recordTime(room,0,750);
  assert.deepEqual(room.currentRound.votes[0].soloTime,{ms:750});
});
test('A single vote in multiplayer does not expose solo timing', () => {
  const room={players:[{id:0},{id:1}],currentRound:round('b')};
  recordTime(room,0,700);
  assert.equal(room.currentRound.votes[0].soloTime,undefined);
});
