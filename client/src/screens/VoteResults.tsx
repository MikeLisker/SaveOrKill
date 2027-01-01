import RoundLabel from '../components/RoundLabel';
import {TrackGrid,TrackText} from '../components/TrackGrid';
import HostWait from '../components/HostWait';
import './VoteResults.css';
import {ArrowRight,Check,X} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import SpotifyButton from '../components/SpotifyButton';
import type { Round, Player, Vote, GameMode } from '../types';

const seconds = (ms:number) => (ms / 1000).toFixed(2).replace('.', ',') + ' s';

function SoloTime({time, count, display}: {display:boolean; time:NonNullable<Vote['soloTime']>; count:number}) {
  const {ms,previousMs} = time;
  const delta = previousMs === undefined ? null : Math.round(ms/10) - Math.round(previousMs/10);
  return <div className="rr-solo-time">
    <div>{display ? 'Tiempo de voto' : 'Tu tiempo'}<b>{seconds(ms)}</b></div>
    <div>{previousMs === undefined ? 'Canciones' : 'Media anterior'}
      <b>{previousMs === undefined ? count : seconds(previousMs)}</b>
    </div>
    <span>{delta === null ? 'Primera elección de la partida' :
      delta === 0 ? (display ? 'Igualó su media' : 'Igualaste tu media') :
      `${display ? 'Eligió' : 'Elegiste'} ${seconds(Math.abs(delta)*10)} más ${delta < 0 ? 'rápido' : 'lento'}`}</span>
  </div>;
}

interface VoteResultsProps {
  display: boolean;
  mode: GameMode;
  round: Round;
  players: Player[];
  votes: Vote[];
  isHost: boolean;
  roomId: string;
  totalRounds: number;
  onNextRound: () => void;
  onEndGame?: () => void;
}

export default function VoteResults({ display, mode, round, votes, players, isHost, totalRounds, onNextRound, onEndGame }: VoteResultsProps) {
  const [advancing,setAdvancing]=useState(false);
  useEffect(()=>{
    if(!advancing)return;
    const id=setTimeout(()=>setAdvancing(false),2500);
    return ()=>clearTimeout(id);
  },[advancing]);
  const [revealing,setRevealing]=useState(votes.length>0);
  const stage=useRef<HTMLElement>(null);
  const [regrouped,setRegrouped]=useState(false);
  const initialRects=useRef(new Map<HTMLElement,DOMRect>());
  useLayoutEffect(()=>{
    if (!regrouped) return;
    const positions=Array.from(initialRects.current, ([element,from]) =>
      ({element,from,to:element.getBoundingClientRect()}));
    initialRects.current.clear();
    const animations=positions.map(({element,from,to})=>{
      if (!to.width || !to.height) return;
      const x=from.left+from.width/2-to.left-to.width/2;
      const y=from.top+from.height/2-to.top-to.height/2;
      const scale=from.height/to.height;
      return element.animate?.([
        {transform:`translate(${x}px,${y}px) scale(${scale})`},
        {transform:'none'}
      ],{duration:520,easing:'cubic-bezier(.22,.8,.25,1)'});
    });
    return ()=>animations.forEach(animation=>animation?.cancel());
  },[regrouped]);
  useEffect(()=>{
    const panel=stage.current;
    if(!revealing || !panel) return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const survivors=Array.from(panel.querySelectorAll<HTMLElement>('[data-saved="true"]'));
    const eliminated=panel.querySelectorAll<HTMLElement>('[data-saved="false"]');
    const regroup=survivors.length>0 && eliminated.length>0;

    const center=window.setTimeout(()=>{
      if(!regroup) return;
      if(!reduced){
        // Medir portada y textos por separado antes de cambiar la cuadrícula.
        for(const element of panel.querySelectorAll<HTMLElement>(
          '.round-label, [data-saved="true"] :is(.reveal-art,h3,b)'
        )) initialRects.current.set(element,element.getBoundingClientRect());
      }
      setRegrouped(true);
    },1600);
    const finish=window.setTimeout(()=>setRevealing(false),regroup?3300:2450);
    return ()=>{
      window.clearTimeout(center);
      window.clearTimeout(finish);
    };
  },[revealing]);
  const counts=new Map<string,number>();
  for(const vote of votes) counts.set(vote.songId,(counts.get(vote.songId)??0)+1);
  const maxVotes=Math.max(0,...counts.values());
  const saved=(count:number)=>(count===maxVotes)===(mode==='save');
  const songsWithVotes = round.songs.map(song => ({
    song,
    voters: votes.filter(v => v.songId === song.id).map(({playerId,name,avatar}) => {
      const player = players.find(p => p.id === playerId);
      return {playerId, name: name ?? player?.name ?? 'Invitado', avatar: avatar ?? player?.avatar ?? 1};
    })
  })).filter(item => item.voters.length).sort((a,b) => b.voters.length - a.voters.length);

  const barRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (revealing) return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tweens = songsWithVotes.map((item, index) => {
      const el = barRefs.current[item.song.id];
      if (!el) return null;
      const pct = votes.length > 0 ? (item.voters.length / votes.length) * 100 : 0;
      return gsap.fromTo(
        el,
        { width: '0%' },
        { width: `${pct}%`, duration: reduced ? 0 : 0.7, delay: reduced ? 0 : index * 0.08, ease: 'power3.out' }
      );
    });
    return () => tweens.forEach((t) => t?.kill());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round.roundNumber, revealing]);

  if(revealing && maxVotes>0) {
    const tied=Array.from(counts.values()).filter(n=>n===maxVotes).length>1;
    const visible=regrouped ? round.songs.filter(song=>saved(counts.get(song.id)??0)) : round.songs;
    return <section ref={stage} className={regrouped?'round-reveal regrouped':'round-reveal'} data-all-out={!round.songs.some(song=>saved(counts.get(song.id)??0))} role="status">
      <RoundLabel round={round} total={totalRounds} period={round.yearLabel ? 'Año ' + round.yearLabel : undefined} tied={tied} />
      <TrackGrid count={visible.length}>
        {visible.map(song=>{
          const keep=saved(counts.get(song.id)??0);
          const Icon=keep?Check:X;
          return <div className="song-slot reveal-song" key={song.id} data-saved={keep}>
            <div className="song-card"><div className="song-art reveal-art"><img src={song.albumArt} alt=""/><Icon strokeWidth={3}/></div>
            <h3><TrackText text={song.name}/></h3>
             {visible.length===1 && <p className="saved-artist"><TrackText text={song.artist}/></p>}
            <b>{keep?'Salvada':'Eliminada'}</b></div>
          </div>;
        })}
      </TrackGrid>
    </section>;
  }


  const tied = songsWithVotes.length > 1 && songsWithVotes[1].voters.length === maxVotes;
  const solo = players.length === 1 && votes.length === 1 && !!votes[0].soloTime;
  const hasNext = round.roundNumber < totalRounds;
  return (
    <section className="round-report" data-solo={solo}>
      <RoundLabel round={round} total={totalRounds} period={round.yearLabel ? 'Año ' + round.yearLabel : undefined} tied={tied} />
      {songsWithVotes.length ? (
        <div className="rr-board" data-count={songsWithVotes.length} data-single={songsWithVotes.length === 1} data-tie={tied}>
          {songsWithVotes.map(({song,voters},index) => {
            const count = voters.length;
            return (
              <article key={song.id} className={'rr-card' + (!index && !tied ? ' rr-feature' : '')}
                data-saved={saved(count)} data-lead={count === maxVotes}>
                <div className="rr-art">
                  <img src={song.albumArt} alt="" />
                  <SpotifyButton name={song.name} artist={song.artist} isrc={song.isrc} variant="icon" className="song-corner-spotify" />
                </div>
                <div className="rr-info">
                  <div className="rr-name"><TrackText text={song.name}/></div>
                  <TrackText text={song.artist}/>
                  <strong>{saved(count) ? 'Salvada' : 'Eliminada'}</strong>
                  <div className="rr-people">
                    {voters.map(voter => (
                      <span key={voter.playerId}><img src={`/Avatares/${voter.avatar}.png`} alt="" /><bdi className="rr-voter-name">{voter.name}</bdi></span>
                    ))}
                  </div>
                  <div className="rr-track"><div ref={el=>{barRefs.current[song.id]=el;}} /></div>
                </div>
                {solo && votes[0].soloTime ? <SoloTime display={display} time={votes[0].soloTime} count={round.songs.length}/> :
                <div className="rr-count"><b>{count}</b><span>{count===1?'voto':'votos'} · {Math.round(count*100/votes.length)}%</span></div>}
              </article>
            );
          })}
        </div>
      ) : <p>Nadie votó en esta ronda</p>}
      {isHost ? (
        <div className="rr-actions">
          {hasNext && <button type="button" className="btn btn--white round-action" disabled={advancing} onClick={()=>{setAdvancing(true);onNextRound()}}>
            {advancing?'Entrando…':'Siguiente ronda'}<ArrowRight size={19} aria-hidden="true"/>
          </button>}
          {onEndGame && <button type="button" className="btn rr-end" disabled={advancing} onClick={onEndGame}>
            Acabar partida
          </button>}
        </div>
      ) : <HostWait action="continúe" />}
    </section>
  );
}
