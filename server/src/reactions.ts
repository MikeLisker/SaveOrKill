import type {Room, Round} from './types.js';

export const revealStart=new WeakMap<Round,number>();
export function reactionGate(){
  let last=-Infinity;
  return (room:Room|undefined,id:string,message:any,preview?:number,voting?:number,now=Date.now())=>{
    const round=room?.currentRound;
    if(!room?.isGameStarted || !round || message?.roomId!==room.id || message.roundNumber!==round.roundNumber ||
       room.waitingPlayers?.has(id) || !Number.isInteger(message.index) || message.index<0 || message.index>=5 ||
       now-last<2000)return;
    const player=room.players.find(p=>p.id===id);
    if(!player)return;
    const reveal=revealStart.get(round);
    if(message.phase==='preview'){
      if(preview===undefined || voting!==undefined || reveal!==undefined || now-preview>round.songs.length*10000+5000)return;
    }else if(message.phase==='reveal'){
      if(reveal===undefined || !round.votes.length || now-reveal>3300)return;
    }else return;
    last=now;
    return {roomId:room.id,roundNumber:round.roundNumber,phase:message.phase,index:message.index,
      avatar:Number.isInteger(player.avatar)&&player.avatar>=1&&player.avatar<=16?player.avatar:1};
  };
}
