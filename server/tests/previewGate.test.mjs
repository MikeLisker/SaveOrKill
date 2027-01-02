import test from 'node:test';
import assert from 'node:assert/strict';
import {canVote,previewsDone} from '../dist/previewGate.js';

function session(count){
  return {currentRound:{},players:Array.from({length:count},(_,i)=>({id:String(i),isHost:i===0})),waitingPlayers:new Set()};
}

test('El host espera al último jugador activo, sin contar confirmaciones duplicadas',()=>{
  for(let n=2;n<=8;n++){
    const room=session(n);
    for(const {id} of room.players){
      assert.equal(canVote(room,100),false);
      previewsDone(room,id,100);
      previewsDone(room,id,101);
    }
    assert.equal(canVote(room,102),true);
    room.currentRound={};
    assert.equal(canVote(room,103),false);
  }
});

test('Los 8 s comienzan al terminar el host y no se reinician por reintentos',()=>{
  const room=session(3);
  previewsDone(room,'1',0);
  assert.equal(canVote(room,20000),false);
  previewsDone(room,'0',20000);
  previewsDone(room,'0',27500);
  assert.equal(canVote(room,27999),false);
  assert.equal(canVote(room,28000),true);
});

test('Una baja desbloquea la votación y quien vuelve esperando no la bloquea',()=>{
  const room=session(3);
  previewsDone(room,'1');
  previewsDone(room,'0');
  assert.equal(canVote(room),false);
  const player=room.players.pop();
  assert.equal(canVote(room),true);
  room.players.push(player);
  room.waitingPlayers.add(player.id);
  assert.equal(previewsDone(room,player.id),false);
  assert.equal(previewsDone(room,'externo'),false);
  assert.equal(canVote(room),true);
});

test('Sin espera en solitario o con pantalla principal',()=>{
  assert.equal(canVote(session(1)),true);
  assert.equal(canVote({...session(8),displayId:'tv'}),true);
});
