import test from 'node:test';
import assert from 'node:assert/strict';
import {reactionGate} from '../dist/reactions.js';

test('Reacciones por sala, ronda y jugador con límite de 2000 ms y avatar del servidor',()=>{
  const gate=reactionGate();
  const round={roundNumber:2,songs:[{},{}],votes:[]};
  const room={id:'ABC123',isGameStarted:true,currentRound:round,players:[{id:'a',avatar:7}],waitingPlayers:new Set()};
  const msg={roomId:room.id,roundNumber:2,index:0};
  const send=(now,data={},id='a')=>gate(room,id,{...msg,...data},0,now);
  assert.equal(gate(room,'a',msg,undefined,0),undefined);
  assert.equal(send(0,{},'x'),undefined);
  room.waitingPlayers.add('a');
  assert.equal(send(0),undefined);
  room.waitingPlayers.clear();
  for(const data of [{roomId:'OTHER'},{roundNumber:1},{index:-1},{index:5},{index:1.5}])
    assert.equal(send(0,data),undefined);
  assert.deepEqual(send(0,{avatar:12}),{...msg,avatar:7});
  assert.equal(send(1999),undefined);
  assert.ok(send(2000));
  assert.ok(send(26000));
  assert.ok(send(120000));
  room.isGameStarted=false;
  assert.equal(send(123000),undefined);
});
