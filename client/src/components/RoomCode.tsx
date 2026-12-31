import {useEffect,useState} from 'react';
import {copyText} from '../copyText';

export default function RoomCode({code,mode}:{code:string;mode?:'save'|'eliminate'}){
  const [copied,setCopied]=useState(0);
  useEffect(()=>{
    if(!copied)return;
    const timer=setTimeout(()=>setCopied(0),1700);
    return ()=>clearTimeout(timer);
  },[copied]);
  return <div className="room-corner" data-mode={mode}>
    <button className="btn" type="button" aria-label={'Copiar código de sala '+code}
      onClick={async()=>{if(await copyText(code))setCopied(Date.now())}}>
      Sala <strong>{code}</strong>
    </button>
    <span role="status">{copied?'Código copiado':''}</span>
  </div>;
}
