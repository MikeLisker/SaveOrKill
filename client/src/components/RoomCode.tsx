import {useEffect,useState} from 'react';
import {ManualCopy} from '../components/GameDialog';
import {copyText} from '../copyText';

export default function RoomCode({code,mode}:{code:string;mode?:'save'|'eliminate'}){
  const [manual,setManual]=useState(false);
  const [copied,setCopied]=useState(0);
  useEffect(()=>{
    if(!copied)return;
    const timer=setTimeout(()=>setCopied(0),1700);
    return ()=>clearTimeout(timer);
  },[copied]);
  return <>
    {manual && <ManualCopy text={code} onClose={()=>setManual(false)}/>}
    <div className="room-corner" data-mode={mode}>
    <button className="btn" data-copied={!!copied} type="button" aria-label={'Copiar código de sala '+code}
      onClick={async()=>{if(await copyText(code))setCopied(Date.now());else {setCopied(0);setManual(true)}}}>
      <span className="room-value">Sala <strong>{code}</strong></span>
      <span className="room-confirm" aria-hidden="true"><span>Código copiado</span></span>
    </button>
    <span role="status">{copied?'Código copiado':''}</span>
  </div></>;
}
