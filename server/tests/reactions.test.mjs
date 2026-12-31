import test from 'node:test';
import assert from 'node:assert/strict';
import {reactionGate,revealStart} from '../dist/reactions.js';

test('Reacciones por sala, ronda y jugador con límite de 2000 ms y avatar del servidor',()=>{
  const gate=reactionGate();
  const round={roundNumber:2,songs:[{},{}],votes:[]};
  const room={id:'ABC123',isGameStarted:true,currentRound:round,players:[{id:'a',avatar:7}],waitingPlayers:new Set()};
  const msg={roomId:room.id,roundNumber:2,index:0,phase:'preview'};
  const send=(now,data={},id='a')=>gate(room,id,{...msg,...data},0,undefined,now);
  assert.equal(gate(room,'a',msg,undefined,undefined,0),undefined);
  assert.equal(send(0,{},'x'),undefined);
  room.waitingPlayers.add('a');
  assert.equal(send(0),undefined);
  room.waitingPlayers.clear();
  for(const data of [{roomId:'OTHER'},{roundNumber:1},{index:-1},{index:5},{index:1.5},{phase:'reveal'}])
    assert.equal(send(0,data),undefined);
  assert.deepEqual(send(0,{avatar:12}),{...msg,avatar:7});
  assert.equal(send(1999),undefined);
  assert.ok(send(2000));
  assert.equal(send(26000),undefined);
  assert.equal(gate(room,'a',msg,0,20000,21000),undefined);
  revealStart.set(round,22000);
  round.votes.push({});
  assert.equal(send(22000),undefined);
  assert.ok(gate(room,'a',{...msg,phase:'reveal'},0,20000,22000));
  assert.equal(send(25400,{phase:'reveal'}),undefined);
});
