// Solo desarrollo. Una sala aislada por pestaña, sin conexiones al juego.
import {randomUUID} from 'node:crypto';
import {clean,keys} from './dist/songRules.js';
import {selectionHistory} from './dist/artistMode.js';
import express from 'express';
import {fileURLToPath} from 'node:url';
import {GENRE_ARTISTS} from './dist/deezer.js';
import {createRoom,startGame,generateRound,removePlayer,resetGame} from './dist/gameManager.js';
import {versusOrder} from './dist/highlight.js';

const app=express(), port=3043;
const sessions=new Map();
function forget(token){
  const session=sessions.get(token);
  if(!session||session.busy)return;
  removePlayer(session.room.id,'local');
  sessions.delete(token);
}
setInterval(()=>{
  for(const [token,s] of sessions)if(Date.now()-s.last>3600000)forget(token);
},60000).unref();

app.use((req,res,next)=>{
  if(req.headers.host!=='127.0.0.1:'+port)return res.sendStatus(403);
  res.set('Cache-Control','no-store');
  next();
});
app.get('/',(_,res)=>res.sendFile(fileURLToPath(new URL('./simulador.html',import.meta.url))));
app.get('/genres',(_,res)=>res.json(Object.keys(GENRE_ARTISTS)));
app.post('/reset',express.json(),(req,res)=>{
  if(req.headers.origin!=='http://127.0.0.1:'+port||!req.is('application/json'))return res.sendStatus(403);
  forget(req.body.token);
  res.sendStatus(204);
});
app.post('/run',express.json({limit:'2kb'}),async(req,res)=>{
  if(req.headers.origin!=='http://127.0.0.1:'+port || !req.is('application/json'))return res.sendStatus(403);
  const {type,vs,mode,a,b,n,r}=req.body;
  const period=['year','decade'].includes(type),step=type==='year'?1:10;
  const valid=v=>typeof v==='string' && v.trim() && v.length<=100 &&
    (period ? /^\d{4}$/.test(v)&&+v>=1960&&+v<=2025&&+v%step===0 :
    type==='genre'?Object.hasOwn(GENRE_ARTISTS,v):type==='artist');
  if(!valid(a)||typeof vs!=='boolean'||(vs&&(!valid(b)||a.toLowerCase()===b.toLowerCase()||n!==2))||
    !Number.isInteger(n)||n<2||n>6||!Number.isInteger(r)||r<1||r>(n>=5?10:n>=3?15:20)||
    (period&&!vs&&+a+step*(r-1)>2025)||!['save','eliminate'].includes(mode))return res.sendStatus(400);
  const config={mode,selectionType:vs?'versus':type,totalRounds:r,songsPerRound:n};
  if(vs)config.versusConfig={type,option1:a,option2:b};
  else if(period)config[type+'Range']={start:+a,end:+a+step*(r-1)};
  else config[type]=a;
  const token=sessions.has(req.body.token)?req.body.token:randomUUID();
  if(!sessions.has(token))sessions.set(token,{room:createRoom('Simulación','local',1),last:Date.now()});
  const session=sessions.get(token);
  if(session.busy)return res.sendStatus(409);
  session.busy=true;
  const {room}=session,list=[];
  const scope=v=>type+':'+(period?Number(v):clean(v));
  const values=vs?[a,b]:period?Array.from({length:r},(_,i)=>String(+a+i*step)):[a];
  // Copiar antes de generar rondas, pues cada ronda actualiza la memoria del motor.
  const prior=new Map(values.map(v=>[scope(v),selectionHistory(room,scope(v)).slice()]));
  const seenSongs=new Set(),seenArtists=new Set();
  function describe(song,side){
    const past=prior.get(scope(side));
    const ids=keys(song),lead=clean(song.artist);
    const trackAge=past.findIndex(game=>ids.some(k=>game.has(k)))+1;
    const artistAge=past.findIndex(game=>game.has('artist:'+lead))+1;
    const sameSong=ids.some(k=>seenSongs.has(k)),sameArtist=seenArtists.has(lead);
    ids.forEach(k=>seenSongs.add(k));
    seenArtists.add(lead);
    return {name:song.name,artist:song.artist,lead,side:vs?side:'',trackAge,artistAge,sameSong,sameArtist};
  }
  try{
    if(await startGame(room.id,config)){
      for(let i=0;i<room.totalRounds;i++){
        const round=await generateRound(room.id);
        if(!round)break;
        const order=versusOrder.get(round);
        list.push(round.songs.map(song=>describe(song,order?(order[0]===song.id?a:b):values[period?i:0])));
      }
    }
    res.json({token,list,compared:values.map(v=>[v,prior.get(scope(v)).length])});
  }catch{res.sendStatus(502)}
  finally{resetGame(room.id);session.last=Date.now();session.busy=false}
});
app.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port));
