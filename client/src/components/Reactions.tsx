import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Smile,X} from 'lucide-react';
import {socket} from '../socket';
import './Reactions.css';

const choices=['😍','😂','😭','🤮','🤔'];
const labels=['Me encanta','Risa','Lloro','Qué asco','Pensando'];
type Props={watchOnly?:boolean;roomId:string;roundNumber:number;screen:string;players:ReadonlyArray<{avatar:number}>};
type Message=Omit<Props,"screen"|"players"> & {index:number;avatar:number};
type Bubble={id:number;emoji:string;avatar:number;x:number;delay:number};

export default function Reactions({watchOnly,roomId,roundNumber,screen,players}:Props){
  const [open,setOpen]=useState(false);
  const [items,setItems]=useState<Bubble[]>([]);
  const last=useRef(-Infinity);
  const next=useRef(0);
  const bar=useRef<HTMLDivElement>(null);
  const toggle=useRef<HTMLButtonElement>(null);
  // Mantener las miniaturas de la sala listas mientras se juega.
  const avatars=players.map(p=>p.avatar).join(',');
  useEffect(()=>{
    const images=avatars.split(',').filter(Boolean).map(id=>{
      const image=new Image();
      image.decoding='async';
      image.src='/Avatares/reactions/'+id+'.png';
      return image;
    });
    return ()=>{images.length=0};
  },[avatars]);
  useLayoutEffect(()=>{
    const panel=document.querySelector('.container[data-screen]');
    panel?.classList.add('reaction-space');
    const code=document.querySelector('.room-corner');
    code?.classList.add('with-reactions');
    return ()=>{panel?.classList.remove('reaction-space');code?.classList.remove('with-reactions')};
  },[screen]);
  useEffect(()=>{
    // Reserva cada trayectoria hasta que haya espacio vertical para otra burbuja.
    const lanes=new Map<number,number>();
    let frame=0;
    let pending:Message[]=[];
    function reset(){
      if(frame)cancelAnimationFrame(frame);
      frame=0;
      pending=[];
      lanes.clear();
      setItems([]);
    }
    function receive(msg:Message){
      if(msg.roomId!==roomId||msg.roundNumber!==roundNumber||!choices[msg.index]||document.hidden)return;
      pending.push(msg);
      if(!frame)frame=requestAnimationFrame(flush);
    }
    // Una sola lectura del diseño y una actualización por lote.
    function flush(){
      frame=0;
      const batch=pending;
      pending=[];
      const stream=bar.current?.parentElement;
      if(!stream)return;
      const {clientWidth:w,clientHeight:h}=stream;
      const size=Math.min(68,Math.max(34,.056*Math.min(w,h)));
      const cover=document.querySelector('.live-cover')?.getBoundingClientRect();
      const edge=Math.max(6,parseFloat(getComputedStyle(bar.current!).right)||0)-6;
      const margin=Math.max(6,Math.min(edge,cover?cover.left-size-5:edge));
      const round=document.querySelector('.clip-round')?.getBoundingClientRect();
      const band=cover?Math.min(cover.left,w-cover.right,round?.left??w):w/2;
      const count=Math.max(1,Math.floor((band-margin+4)/(size+10)));
      const now=performance.now();
      const available=Array.from({length:2*count},(_,k)=>k%2===0?k/2+1:-(k+1)/2);
      const reduced=window.matchMedia('(prefers-reduced-motion:reduce)').matches;
      const bubbles=batch.map(msg=>{
        const id=++next.current;
        const free=available.filter(k=>(lanes.get(k)??0)<=now);
        const lane=free.length?free[Math.floor(Math.random()*free.length)]:
          available.reduce((a,b)=>lanes.get(a)!<=lanes.get(b)!?a:b);
        const delay=Math.max(0,(lanes.get(lane)??0)-now);
        lanes.set(lane,now+delay+(reduced?760:Math.ceil(2500*(size+9)/(.52*h))));
        const step=Math.max(size,(band-margin)/count);
        const offset=margin+(Math.abs(lane)-1)*step+Math.random()*Math.max(0,step-size-9);
        const left=lane>0?offset:w-offset-size;
        return {id,emoji:choices[msg.index],avatar:msg.avatar,x:left,delay};
      });
      setItems(list=>[...list,...bubbles].slice(-12));
    }
    window.addEventListener('resize',reset);
    socket.on('reaction',receive);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('resize',reset);socket.off('reaction',receive)};
  },[roomId,roundNumber]);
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
    socket.volatile.emit('reaction',{roomId,roundNumber,index});
  }
  return createPortal(<div className="reactions">
    <div className="reaction-stream" aria-hidden="true">
      {items.map(b=><span key={b.id} className="reaction-bubble" style={{left:b.x,animationDelay:b.delay+'ms',animationFillMode:'both'}}
        onAnimationEnd={()=>setItems(list=>list.filter(item=>item.id!==b.id))}>
        {b.emoji}<img decoding="async" src={'/Avatares/reactions/'+b.avatar+'.png'} alt=""/>
      </span>)}
    </div>
    {!watchOnly && <div className="reaction-bar" data-open={open} ref={bar}>
      <div className="reaction-options" data-open={open} aria-hidden={!open} role="group" aria-label="Reacciones">
        {choices.map((emoji,i)=><button type="button" key={i} disabled={!open} aria-label={labels[i]} onClick={()=>send(i)}>{emoji}</button>)}
      </div>
      <button type="button" className="btn reaction-toggle" ref={toggle} aria-expanded={open}
        aria-label={open?'Cerrar reacciones':'Enviar reacción'} onClick={()=>setOpen(v=>!v)}>
        {open?<X size={22}/>:<Smile size={22}/>}
      </button>
    </div>}
  </div>,document.body);
}
