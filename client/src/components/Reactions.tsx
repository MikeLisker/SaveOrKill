import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Smile,X} from 'lucide-react';
import {socket} from '../socket';
import './Reactions.css';

const choices=['😍','😭','🤮','🤔','🤘'];
const labels=['Me encanta','Lloro','Qué asco','Pensando','Rock'];
type Props={roomId:string;roundNumber:number;phase:'preview'|'reveal'};
type Message=Props & {index:number;avatar:number};
type Bubble={id:number;emoji:string;avatar:number;right:boolean};

export default function Reactions({roomId,roundNumber,phase}:Props){
  const [open,setOpen]=useState(false);
  const [items,setItems]=useState<Bubble[]>([]);
  const last=useRef(-Infinity);
  const next=useRef(0);
  const bar=useRef<HTMLDivElement>(null);
  const toggle=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    const panel=document.querySelector('.container[data-screen]');
    panel?.classList.add('reaction-space');
    const code=document.querySelector('.room-corner');
    code?.classList.add('with-reactions');
    return ()=>{panel?.classList.remove('reaction-space');code?.classList.remove('with-reactions')};
  },[]);
  useEffect(()=>{
    function receive(msg:Message){
      if(msg.roomId!==roomId||msg.roundNumber!==roundNumber||msg.phase!==phase||!choices[msg.index]||document.hidden)return;
      const id=++next.current;
      const item={id,emoji:choices[msg.index],avatar:msg.avatar,right:id%2===1};
      setItems(list=>[...list.slice(-11),item]);
    }
    socket.on('reaction',receive);
    return ()=>{socket.off('reaction',receive)};
  },[roomId,roundNumber,phase]);
  useEffect(()=>{
    if(!open)return;
    function outside(e:PointerEvent){if(!bar.current?.contains(e.target as Node))setOpen(false)}
    function escape(e:KeyboardEvent){if(e.key==='Escape'){setOpen(false);toggle.current?.focus()}}
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('keydown',escape);
    };
  },[open]);
  function send(index:number){
    const now=performance.now();
    if(!socket.connected||now-last.current<2000)return;
    last.current=now;
    socket.volatile.emit('reaction',{roomId,roundNumber,phase,index});
  }
  return createPortal(<div className="reactions">
    <div className="reaction-stream" aria-hidden="true">
      {items.map(b=><span key={b.id} className="reaction-bubble" data-right={b.right}
        onAnimationEnd={()=>setItems(list=>list.filter(item=>item.id!==b.id))}>
        {b.emoji}<img src={'/Avatares/'+b.avatar+'.png'} alt=""/>
      </span>)}
    </div>
    <div className="reaction-bar" ref={bar}>
      {open && <div className="reaction-options" role="group" aria-label="Reacciones">
        {choices.map((emoji,i)=><button type="button" key={i} aria-label={labels[i]} onClick={()=>send(i)}>{emoji}</button>)}
      </div>}
      <button type="button" className="btn reaction-toggle" ref={toggle} aria-expanded={open}
        aria-label={open?'Cerrar reacciones':'Enviar reacción'} onClick={()=>setOpen(v=>!v)}>
        {open?<X size={22}/>:<Smile size={22}/>}
      </button>
    </div>
  </div>,document.body);
}
