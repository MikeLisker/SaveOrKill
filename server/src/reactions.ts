import type {Room} from './types.js';

export function reactionGate(){
  let last=-Infinity;
  return (room:Room|undefined,id:string,message:any,preview?:number,now=Date.now())=>{
    const round=room?.currentRound;
    if(!room?.isGameStarted || !round || message?.roomId!==room.id || message.roundNumber!==round.roundNumber ||
       room.waitingPlayers?.has(id) || !Number.isInteger(message.index) || message.index<0 || message.index>=5 ||
       now-last<2000)return;
    const player=room.players.find(p=>p.id===id);
    if(!player)return;
    if(preview===undefined)return;
    last=now;
    return {roomId:room.id,roundNumber:round.roundNumber,index:message.index,
      avatar:Number.isInteger(player.avatar)&&player.avatar>=1&&player.avatar<=16?player.avatar:1};
  };
}
