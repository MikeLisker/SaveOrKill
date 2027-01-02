import {useEffect,useRef,useState} from 'react';
import {Music,Mic,Calendar,Clock,Swords,ArrowRight,Pencil,Search,X} from 'lucide-react';
import type {GameConfig,GameMode,MusicSelectionType} from '../types';
import {socket} from '../socket';
import {useCatalogSearch,type Artist} from '../useCatalogSearch';
import genrePictures from './genrePictures.json';
import GameDialog from '../components/GameDialog';
import './Configure.css';

const gallery:Record<string,Artist[]>=genrePictures;

type Kind=Exclude<MusicSelectionType,'versus'>;
type Pair=[string,string];
const kinds:Kind[]=['genre','artist','year','decade'];
const modes:MusicSelectionType[]=[...kinds,'versus'];
const labels={genre:'Género',artist:'Artista',year:'Año',decade:'Década',versus:'Versus'};
const icons={genre:Music,artist:Mic,year:Calendar,decade:Clock,versus:Swords};
const clean=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const usable=(src:string)=>src&&!/d41d8cd9|artist\/\//.test(src);
const cache=new Map<string,Promise<string>>();
function photo(name:string){
 const key=clean(name);
 if(!cache.has(key)){
   if(cache.size>=150)cache.delete(cache.keys().next().value!);
   cache.set(key,new Promise<string>(resolve=>socket.timeout(8500).emit('search-artists',{query:name},(err:unknown,rows:Artist[])=>{
     const src=!err&&rows?.find(r=>clean(r.name)===key&&usable(r.image))?.image;
     if(!src)cache.delete(key);
     resolve(src||'');
   })));
 }
 return cache.get(key)!;
}

function Picture({name,kind,src,group=[]}:{name:string;kind:Kind;src?:string;group?:string[]}){
 const Icon=icons[kind];
 const [pictures,setPictures]=useState<string[]>([]);
 const cover=kind==='genre'?gallery[name]:undefined;
 const names=cover?[]:kind==='artist'&&!src?[name]:group;
 const signature=JSON.stringify(names);
 useEffect(()=>{
   let active=true;
   setPictures([]);
   if(names.length)Promise.all(names.map(photo)).then(rows=>{if(active)setPictures(rows.filter(Boolean))});
   return ()=>{active=false};
 },[signature]);
 const images=cover?cover.map(row=>row.image):src&&usable(src)?[src]:pictures;
 return <span className={'face'+(kind==='genre'?' collage':'')}>
   {!images.length?<Icon/>:images.map((url,i)=><img key={url} src={url} loading="lazy" decoding="async" alt="" onError={e=>{
     const img=e.currentTarget;
     if(cover && !img.dataset.retried){
       img.dataset.retried="1";
       void photo(cover[i].name).then(next=>{if(next&&next!==url)img.src=next;else img.hidden=true});
     }else img.hidden=true;
   }}/>)}
 </span>
}

export interface SetupDraft {
 step:number; mode:GameMode; type:MusicSelectionType; duel:Kind;
 songs:number; requested:number; years:[number,number]; decades:[number,number];
 singles:{genre:string;artist:string}; pairs:Record<Kind,Pair>;
}
const defaultArtistPair:Pair=['Olivia Rodrigo','Billie Eilish'];
interface Props {draft?:SetupDraft;saveDraft:(draft:SetupDraft)=>void;step:number;setStep:(s:number)=>void;mode:GameMode;setMode:(m:GameMode)=>void;start:(c:GameConfig)=>void}
export default function Configure({step,setStep,mode,setMode,start,draft,saveDraft}:Props){
 const [type,setType]=useState<MusicSelectionType>(draft?.type ?? 'artist');
 const [duel,setDuel]=useState<Kind>(draft?.duel ?? 'artist');
 const [songs,setSongs]=useState(draft?.songs ?? 3),[requested,setRounds]=useState(draft?.requested ?? 10);
 const [years,setYears]=useState<[number,number]>(draft?.years ?? [2012,2026]),[decades,setDecades]=useState<[number,number]>(draft?.decades ?? [1990,2020]);
 const [singles,setSingles]=useState(draft?.singles ?? {genre:'rock',artist:'Olivia Rodrigo'});
 const [pairs,setPairs]=useState<Record<Kind,Pair>>(draft?.pairs ?? {artist:defaultArtistPair,genre:['rock','pop'],year:['2000','2020'],decade:['1990s','2000s']});
 useEffect(()=>{
   saveDraft({step,mode,type,duel,songs,requested,years,decades,singles,pairs});
 },[saveDraft,step,mode,type,duel,songs,requested,years,decades,singles,pairs]);
 const [slot,setSlot]=useState<number|null>(null),[query,setQuery]=useState('');
 const [artists,setArtists]=useState<Artist[]>([]),[genres,setGenres]=useState<string[]>([]);
 const [bands,setBands]=useState<Record<string,string[]>>({});
 const dialog=useRef<HTMLDialogElement>(null);
 const vs=type==='versus',kind=vs?duel:type,period=type==='year'||type==='decade';
 const count=vs?2:songs,cap=count>=5?10:count>=3?15:20;
 const byYear=kind==='year',unit=byYear?1:10,last=byYear?2026:2020;
 const [first,end]=byYear?years:decades;
 const rounds=period?(end-first)/unit+1:Math.min(requested,cap);
 const fmt=(n:number)=>String(n)+(byYear?'':'s');
 const values=vs?pairs[duel]:period?[]:[singles[type]];
 const help={
   artist:'Juega con canciones de tu artista favorito.',
   genre:'Elige un género y descubre canciones de distintos artistas.',
   year:'Elige un periodo y juega una ronda por cada año.',
   decade:'Elige un periodo y juega una ronda por cada década.',
   versus:'Elige dos rivales y enfréntalos canción por canción.'
 };
 const [matches,searching]=useCatalogSearch<Artist>('artists',query,slot!==null&&kind==='artist',20,280);
 const photos=useRef(new Map<string,string>());
 useEffect(()=>{
   let active=true;
   socket.emit('get-top-genres',(items:string[],covers:Record<string,string[]>)=>{if(active){setGenres(items);setBands(covers||{})}});
   socket.emit('get-top-artists',(items:Artist[])=>{if(active)setArtists(items)});
   return ()=>{active=false};
 },[]);
 useEffect(()=>{if(slot!==null)dialog.current?.showModal()},[slot]);
 const options:Artist[]=kind==='artist'?(query.length>=2?matches:artists):
   (kind==='genre'?genres:Array.from({length:(last-1960)/unit+1},(_,i)=>fmt(last-i*unit)))
   .filter(n=>clean(n).includes(clean(query))).map(name=>({name,image:''}));
 const unique=new Map<string,Artist>();
 for(const item of options)if(!unique.has(clean(item.name))||!usable(unique.get(clean(item.name))!.image))unique.set(clean(item.name),item);
 function choose(item:Artist){
   if(slot===null)return;
   if(kind==='artist'&&usable(item.image))photos.current.set(item.name,item.image);
   if(vs){
     const pair:Pair=[...pairs[duel]];pair[slot]=item.name;setPairs({...pairs,[duel]:pair});
   }else setSingles({...singles,[kind]:item.name});
   dialog.current?.close();
 }
 const [showEasterEgg,setShowEasterEgg]=useState(false);
 function forbiddenDuel(){
   if(!vs||duel!=='artist')return false;
   const rivals=values.map(name=>clean(name).replace(/\s+/g,' '));
   return rivals.includes('olivia rodrigo')&&rivals.includes('michael jackson');
 }
 function goToStep(next:number){
   if(next===3&&forbiddenDuel())setShowEasterEgg(true);
   else setStep(next);
 }
 function anotherVersus(){
   setShowEasterEgg(false);
   setPairs({...pairs,artist:defaultArtistPair});
   setStep(2);
 }
 function submit(){
   if(forbiddenDuel()){setShowEasterEgg(true);return}
   const config:GameConfig={mode,selectionType:type,songsPerRound:count};
   if(!period)config.totalRounds=rounds;
   if(type==='year')config.yearRange={start:first,end};
   if(type==='decade')config.decadeRange={start:first,end};
   if(type==='artist'||type==='genre')config[type]=singles[type];
   if(vs)config.versusConfig={type:duel,option1:values[0],option2:values[1]};
   start(config);
 }
 const selection=period?<div className="period">
  <div className="values"><strong>{fmt(first)}</strong><span>{rounds} {rounds===1?'ronda':'rondas'}</span><strong>{fmt(end)}</strong></div>
  <div className="period-range">
   <div className="period-track"><div style={{left:(first-1960)*100/(last-1960)+'%',right:(last-end)*100/(last-1960)+'%'}}/></div>
   {[first,end].map((v,i)=><input key={i} type="range" min={1960} max={last} step={unit} value={v} aria-label={labels[kind]+(i?' final':' inicial')} onChange={e=>{
     const n=Number(e.target.value);(byYear?setYears:setDecades)(i?[first,Math.max(first,n)]:[Math.min(end,n),end])
   }}/>)}
  </div></div>:<div className="picks">{values.map((name,i)=>
   <div className="entry" key={i}>{i===1&&<em>VS</em>}
    <button className="pick" onClick={()=>{setQuery('');setSlot(i)}} aria-label={'Cambiar '+name}>
     <span className="portrait"><Picture key={name} name={name} kind={kind} group={kind==='genre'?bands[name]:undefined} src={kind==='artist'?photos.current.get(name):undefined}/><i><Pencil/></i></span>
     <b>{name}</b>
    </button>
   </div>)}</div>;
 return <><section className={'configurator v2'+(vs?' versus':'')} data-step={step}>
   <div className="steps">{['Regla','Modo','Música','Rondas'].map((s,i)=><button key={s} aria-current={i===step?'step':undefined} className={i===step?'on':''} onClick={()=>goToStep(i)}>{s}</button>)}</div>
   <h1>{['Elige la regla','¿Cómo quieres jugar?',vs?'Elige a tus rivales':period?'Elige el periodo':'Elige '+(type==='artist'?'un artista':'un género'),'Ajusta tu partida'][step]}</h1>
   <article className="wizard">
    {step===0&&<><div className="rules">{(['save','eliminate'] as const).map((m,i)=>{
     const name=i?'Kill':'Save';
     return <button key={m} aria-pressed={mode===m} className={'rule r'+i+(mode===m?' on':'')} onClick={()=>setMode(m)}><img src={'/iconos/'+name+'-it.svg'} alt=""/>{name}</button>
    })}</div><p>{mode==='save'?'¿Podrás elegir qué canción salvar?':'¿Podrás elegir qué canción eliminar?'}</p></>}
    {step===1&&<div className="modes">{modes.map(m=>{const Icon=icons[m];return <button key={m} className={m===type?'on':''} aria-pressed={m===type} onClick={()=>setType(m)}><Icon/>{labels[m]}</button>})}</div>}
    {step===2&&<>{vs&&<div className="types">{kinds.map(k=><button key={k} className={k===duel?'on':''} aria-pressed={k===duel} onClick={()=>setDuel(k)}>{labels[k]}s</button>)}</div>}{selection}</>}
    {(step===1||step===2)&&<p className="info" aria-live="polite">{help[type]}</p>}
    {step<3?<button className="primary" onClick={()=>goToStep(step+1)}>Continuar <ArrowRight/></button>:<>
     <div className="finalChoice">{selection}</div>
     <div className="settings">
      <div className="amounts">
       {!period&&<><div className="line">Rondas <small>Máx. {cap}</small><output>{rounds}</output></div>
       <div className="adjust setup-rounds"><button disabled={rounds===1} aria-label="Una ronda menos" onClick={()=>setRounds(rounds-1)}>−</button>
       <input aria-label="Rondas" type="range" min={1} max={cap} value={rounds} style={{'--pct':(rounds-1)*100/(cap-1)+'%'} as React.CSSProperties} onChange={e=>setRounds(+e.target.value)}/>
       <button disabled={rounds===cap} aria-label="Una ronda más" onClick={()=>setRounds(rounds+1)}>+</button></div></>}
       {!vs&&<><div className="line">Canciones por ronda</div><div className="numbers">{[2,3,4,5,6].map(n=><button key={n} className={n===songs?'on':''} aria-pressed={n===songs} onClick={()=>setSongs(n)}>{n}</button>)}</div></>}
      </div>
      <div className="finish"><div className="total">{rounds} {rounds===1?'ronda':'rondas'} · {rounds*count} canciones</div>
      <button className="primary" onClick={submit}>Preparar partida <ArrowRight/></button></div>
     </div></>}
   </article>
   <dialog ref={dialog} aria-label={'Elegir '+labels[kind]} onClose={()=>setSlot(null)}>
    <button aria-label="Cerrar" className="close" onClick={()=>dialog.current?.close()}><X/></button>
    <h2>Elige {kind==='decade'?'una':'un'} {labels[kind]} {vs&&(slot??0)+1}</h2>
    <label><Search/><input autoFocus type="search" placeholder={'Buscar '+labels[kind].toLowerCase()+'…'} maxLength={70} value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="list" key={query}>{slot===null?null:searching?<p>Buscando…</p>:unique.size?[...unique.values()].map(item=>
     <button key={item.name} disabled={vs&&clean(item.name)===clean(values[1-(slot??0)])} onClick={()=>choose(item)}>
      <Picture name={item.name} kind={kind} group={kind==='genre'?bands[item.name]:undefined} src={item.image||undefined}/><b>{item.name}</b>
     </button>):<p>Sin resultados. Prueba con otro nombre.</p>}</div>
   </dialog>
 </section>
 {showEasterEgg&&<GameDialog kind="danger" title="ERROR CRÍTICO" onClose={anotherVersus}>
   <p>Este versus NUNCA se podrá hacer.</p>
   <em style={{color:'var(--accent)'}}>Att: Desarrolladores</em>
   <button type="button" onClick={anotherVersus}>Otro Versus</button>
 </GameDialog>}
 </>
}
