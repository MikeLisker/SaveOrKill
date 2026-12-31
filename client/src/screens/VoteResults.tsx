import {TrackGrid,TrackText} from '../components/TrackGrid';
import HostWait from '../components/HostWait';
import './VoteResults.css';
import {ArrowRight,Check,X} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import SpotifyButton from '../components/SpotifyButton';
import type { Round, Player, Vote, GameMode } from '../types';

interface VoteResultsProps {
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

export default function VoteResults({ mode, round, votes, players, isHost, totalRounds, onNextRound, onEndGame }: VoteResultsProps) {
  const [advancing,setAdvancing]=useState(false);
  useEffect(()=>{
    if(!advancing)return;
    const id=setTimeout(()=>setAdvancing(false),2500);
    return ()=>clearTimeout(id);
  },[advancing]);
  const [revealing,setRevealing]=useState(votes.length>0);
  const stage=useRef<HTMLElement>(null);
  useEffect(()=>{
    const panel=stage.current;
    if(!revealing || !panel) return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const survivors=Array.from(panel.querySelectorAll<HTMLElement>('[data-saved="true"]'));
    const eliminated=panel.querySelectorAll<HTMLElement>('[data-saved="false"]');
    const regroup=survivors.length>0 && eliminated.length>0;

    // Medir antes y después de retirar las eliminadas. Flex centra las filas
    // restantes, incluso si cambia el número de columnas en vertical.
    const center=window.setTimeout(()=>{
      if(!regroup) return;
      const moving=[panel.querySelector('h1')!, ...survivors];
      const start=moving.map(el=>el.getBoundingClientRect());
      const grid=panel.querySelector<HTMLElement>('.songs-voting-grid')!;
      grid.style.setProperty('--slot-width',survivors[0].getBoundingClientRect().width+'px');
      panel.classList.add('regrouped');
      if(reduced) return;
      const end=moving.map(el=>el.getBoundingClientRect());
      moving.forEach((el,i)=>{
        const dx=start[i].left-end[i].left;
        const dy=start[i].top-end[i].top;
        const scale=start[i].width/end[i].width;
        el.animate?.([
          {transformOrigin:'top left',transform:'translate('+dx+'px,'+dy+'px) scale('+scale+')'},
          {transformOrigin:'top left',transform:'none'}
        ],{duration:490,easing:'cubic-bezier(.22,.8,.25,1)'});
      });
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
    return <section ref={stage} className="round-reveal" data-all-out={!round.songs.some(song=>saved(counts.get(song.id)??0))} role="status">
      <h1>{round.yearLabel ? 'Año '+round.yearLabel : 'Ronda '+round.roundNumber}{tied && ' · Empate'}</h1>
      <TrackGrid count={round.songs.length}>
        {round.songs.map(song=>{
          const keep=saved(counts.get(song.id)??0);
          const Icon=keep?Check:X;
          return <div className="song-slot reveal-song" key={song.id} data-saved={keep}>
            <div className="song-card"><div className="song-art reveal-art"><img src={song.albumArt} alt=""/><Icon strokeWidth={3}/></div>
            <h3><TrackText text={song.name}/></h3>
            <b>{keep?'Salvada':'Eliminada'}</b></div>
          </div>;
        })}
      </TrackGrid>
    </section>;
  }


  const tied = songsWithVotes.length > 1 && songsWithVotes[1].voters.length === maxVotes;
  const hasNext = round.roundNumber < totalRounds;
  return (
    <section className="round-report">
      <header>
        <div className="rr-kicker" style={{color: mode === 'save' ? 'var(--color-save)' : 'var(--color-eliminate)'}}>
          {mode === 'save' ? 'Salvar' : 'Eliminar'} · {round.yearLabel ? 'Año ' + round.yearLabel : 'Ronda ' + round.roundNumber + ' / ' + totalRounds}
        </div>
        <h1>{tied ? 'Empate' : 'Resultados de la ronda'}</h1>
      </header>
      {songsWithVotes.length ? (
        <div className="rr-board" data-single={songsWithVotes.length === 1} data-tie={tied}>
          {songsWithVotes.map(({song,voters},index) => {
            const count = voters.length;
            return (
              <article key={song.id} className={'rr-card' + (!index && !tied ? ' rr-feature' : '')}
                style={!index && !tied ? {gridRow: `1 / span ${Math.max(1,songsWithVotes.length-1)}`} : undefined} data-saved={saved(count)} data-lead={count === maxVotes}>
                <div className="rr-art">
                  <img src={song.albumArt} alt="" />
                  <SpotifyButton name={song.name} artist={song.artist} isrc={song.isrc} variant="icon" className="song-corner-spotify" />
                </div>
                <div className="rr-info">
                  <strong>{saved(count) ? 'Salvada' : 'Eliminada'}</strong>
                  <div className="rr-name"><TrackText text={song.name}/></div>
                  <TrackText text={song.artist}/>
                  <div className="rr-people">
                    {voters.map(voter => (
                      <span key={voter.playerId}><img src={`/Avatares/${voter.avatar}.png`} alt="" />{voter.name}</span>
                    ))}
                  </div>
                  <div className="rr-track"><div ref={el=>{barRefs.current[song.id]=el;}} /></div>
                </div>
                <div className="rr-count"><b>{count}</b><span>{count===1?'voto':'votos'} · {Math.round(count*100/votes.length)}%</span></div>
              </article>
            );
          })}
        </div>
      ) : <p>Nadie votó en esta ronda</p>}
      {isHost ? (
        <div className="rr-actions">
          {hasNext && <button type="button" className="btn btn--primary" disabled={advancing} onClick={()=>{setAdvancing(true);onNextRound()}}>
            {advancing?'Entrando…':'Siguiente ronda'}<ArrowRight size={19} aria-hidden="true"/>
          </button>}
          {onEndGame && <button type="button" className={'btn '+(hasNext?'rr-end':'btn--primary')} disabled={advancing} onClick={onEndGame}>
            Acabar partida
          </button>}
        </div>
      ) : <HostWait action="continúe" />}
    </section>
  );
}
