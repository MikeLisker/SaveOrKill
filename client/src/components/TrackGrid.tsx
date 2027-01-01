import {useLayoutEffect,useRef} from 'react';

export function TrackText({text}:{text:string}){
  const box=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const host=box.current!;
    const ink=host.firstElementChild as HTMLElement;
    const measure=()=>{
      const distance=ink.scrollWidth-host.clientWidth;
      host.classList.toggle('is-long',distance>1);
      host.style.setProperty('--shift',-distance+'px');
      host.style.setProperty('--travel',Math.max(4,distance/42)+'s');
    };
    measure();
    if(typeof ResizeObserver==='undefined'){
      window.addEventListener('resize',measure);
      return ()=>window.removeEventListener('resize',measure);
    }
    const observer=new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(ink);
    return ()=>observer.disconnect();
  },[text]);
  return <span className="track-text" title={text} ref={box}><span>{text}</span></span>;
}

export function TrackGrid({count,children}:{count:number;children:React.ReactNode}){
  return <div className="songs-wrap" style={{'--tracks':count} as React.CSSProperties}>
    <div className={'songs-voting-grid songs-grid-count-'+count+(count>=4?' track-row':'')}>{children}</div>
  </div>;
}