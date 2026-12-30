// Después de npm run build, ejecutar node --test tests/game.test.mjs artistMode.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { calls } from './catalog.mjs';
import * as game from '../dist/gameManager.js';
import * as deezer from '../dist/deezer.js';

const config = {mode:'save',songsPerRound:3,totalRounds:2};
function create() { return game.createRoom('Uno','a',1); }

test('salas, traspaso, espera y voto único por jugador', () => {
  const room = create();
  for (let i=1;i<8;i++) assert.ok(game.joinRoom(room.id,'Player'+i,String(i),i));
  assert.equal(game.joinRoom(room.id,'Extra','extra',1),null);
  game.transferHost(room.id,'1');
  assert.equal(room.players.filter(p=>p.isHost).length,1);
  game.removePlayer(room.id,'1');
  assert.equal(room.players.find(p=>p.isHost).id,'a');
  room.isGameStarted=true;
  room.currentRound={roundNumber:1,songs:[{id:'1'},{id:'2'}],votes:[]};
  assert.equal(game.submitVote(room.id,'a','3'),false);
  assert.ok(game.submitVote(room.id,'a','1'));
  assert.ok(game.submitVote(room.id,'a','2'));
  assert.deepEqual(room.currentRound.votes,[{playerId:'a',songId:'2',name:'Uno',avatar:1}]);
  game.addWaitingPlayer(room.id,'2');
  assert.equal(game.submitVote(room.id,'2','1'),false);
  game.markPlayerDisconnected(room.id,'2');
  assert.equal(room.waitingPlayers.size,0);
  game.resetGame(room.id);
  assert.equal(room.currentRound,null);
  assert.equal(room.disconnectedPlayers.size,0);
});

async function play(settings, count) {
  const room=create();
  assert.ok(await game.startGame(room.id,{...config,...settings}));
  assert.equal(room.totalRounds,count);
  const rounds=[];
  for(let i=1;i<=count;i++){
    const round=await game.generateRound(room.id);
    assert.equal(round?.roundNumber,i);
    if (settings.selectionType === 'year') assert.equal(round.yearLabel, String(settings.yearRange.start+i-1));
    assert.equal(round.songs.length,settings.songsPerRound ?? 3);
    rounds.push(round.songs);
  }
  assert.equal(await game.generateRound(room.id),null);
  game.resetGame(room.id);
  assert.equal(room.artistRoundHistory.size,0);
  assert.equal(room.allSongs.length,0);
  game.removePlayer(room.id,'a');
  assert.equal(game.getRoom(room.id),undefined);
  return rounds;
}

test('tres años consecutivos, una solicitud por año y caché reutilizable', async () => {
  const before=calls.length;
  const settings={selectionType:'year',yearRange:{start:1997,end:1999}};
  const rounds=await play(settings,3);
  assert.equal(calls.length-before,3);
  for(let i=0;i<3;i++){
    const year=await deezer.searchByYear(1997+i);
    assert.ok(rounds[i].every(s=>year.some(t=>t.id===s.id)));
  }
  await play(settings,3);
  assert.equal(calls.length-before,3);
});
test('décadas en orden, sin repetir descargas',async()=>{
  const before=calls.length;
  await play({selectionType:'decade',decadeRange:{start:1980,end:1990}},2);
  assert.equal(calls.length-before,20);
});
test('género mantiene artistas separados y canciones únicas', async()=>{
  const rounds=await play({selectionType:'genre',genre:'reggae',mode:'eliminate'},2);
  assert.equal(new Set(rounds.flat().map(s=>s.id)).size,6);
  assert.equal(new Set(rounds.flat().map(s=>s.artist)).size,6);
});
for(const [type,option1,option2] of [['year','2000','2001'],['decade','1970s','1980s'],['genre','reggae','salsa'],['artist','Alfa','Beta']]){
  test('versus '+type+' sin repetición en cada lado',async()=>{
    const rounds=await play({selectionType:'versus',songsPerRound:2,versusConfig:{type,option1,option2}},2);
    assert.equal(new Set(rounds.flat().map(s=>s.id)).size,4);
  });
}
test('consultas simultáneas de artistas se agrupan',async()=>{
  const before=calls.length;
  const [a,b]=await Promise.all([deezer.searchArtists('Consulta'),deezer.searchArtists('Consulta')]);
  assert.deepEqual(a,b);
  assert.equal(calls.length-before,1);
});

test('Si solo queda un invitado en espera, puede dirigir la partida', () => {
  const room = create();
  game.joinRoom(room.id, 'Dos', 'b', 2);
  room.isGameStarted = true;
  room.currentRound = { roundNumber:1, songs:[{id:'1'}], votes:[] };
  game.addWaitingPlayer(room.id, 'b');
  assert.equal(game.submitVote(room.id, 'b', '1'), false);
  game.markPlayerDisconnected(room.id, 'a');
  assert.equal(room.players[0].isHost, true);
  assert.equal(room.waitingPlayers.size, 0);
  assert.equal(game.submitVote(room.id, 'b', '1'), true);
  game.removePlayer(room.id, 'b');
});

test('Rock solo consulta tops, conserva los 40 artistas y soporta 20 rondas de 6', async () => {
  const start = calls.length;
  const songs = await deezer.searchByGenre('Rock');
  const paths = calls.slice(start);
  assert.ok(paths.some(path => path.endsWith('/top')));
  assert.ok(!paths.some(path => path.includes('/album')));
  assert.equal(new Set(songs.map(s => s.artist)).size, 40);
  assert.ok(songs.every(s => s.genrePosition >= 1 && s.genrePosition <= 20));
  const rounds = await play({selectionType:'genre',genre:'rock',totalRounds:20,songsPerRound:6},20);
  assert.equal(new Set(rounds.flat().map(s => s.id)).size,120);
  for (const round of rounds) assert.equal(new Set(round.map(s => s.artist)).size,6);
});

test('Género prioriza éxitos y permite llegar al puesto 20', () => {
  const top = Array.from({length:20}, (_,i) => ({genrePosition:i+1}));
  const counts = Array(20).fill(0);
  for (let i=0;i<55;i++) counts[game.pickGenreSong(top,(i+0.5)/55).genrePosition-1]++;
  assert.deepEqual(counts,[6,6,6,6,6,3,3,3,3,3,1,1,1,1,1,1,1,1,1,1]);
  assert.equal(game.pickGenreSong([top[19]],0.25).genrePosition,20);
});
