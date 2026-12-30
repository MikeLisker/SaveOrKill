import Reactions from '../components/Reactions';
import {TrackGrid,TrackText} from '../components/TrackGrid';
import HostWait from '../components/HostWait';
import {Check,X} from 'lucide-react';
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

export default function VoteResults({ roomId, mode, round, votes, players, isHost, totalRounds, onNextRound, onEndGame }: VoteResultsProps) {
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

  const getSongColor = (count: number) =>
    saved(count) ? 'var(--color-save)' : 'var(--color-eliminate)';

  // Barras de voto: arrancan en 0 y se llenan hasta su % real al revelar los
  // resultados, en cascada de la más votada a la menos (más claro que un
  // simple `transition: width` porque marca "esto es lo que acaba de pasar").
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
      <Reactions phase="reveal" roomId={roomId} roundNumber={round.roundNumber}/>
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


  return (
    <>
      <h1 style={{ fontSize: 'clamp(1.5rem, 5vw, 2.5rem)', marginBottom: 'clamp(0.3rem, 1vw, 0.5rem)' }}>
        {round.yearLabel ? 'Año ' + round.yearLabel : 'Resultados - Ronda ' + round.roundNumber}
      </h1>

      <div className="vote-summary">
        {songsWithVotes.length > 0 ? (
          <div className={`vote-results-grid vote-results-count-${songsWithVotes.length}`}>
            {songsWithVotes
              .map(item => {
                const count = item.voters.length;
                const percentage = votes.length > 0 ? (count / votes.length) * 100 : 0;
                const barColor = getSongColor(count);

                return (
                  <div key={item.song.id} className="vote-result-card">
                    <div className="vote-card-top">
                      <div className="vote-card-image">
                        <img
                          src={item.song.albumArt}
                          alt={item.song.name}
                        />
                        {/* Última oportunidad de quedarse la canción: anclado
                            a la esquina superior izquierda de la portada. */}
                        <SpotifyButton
                          name={item.song.name}
                          artist={item.song.artist}
                          isrc={item.song.isrc}
                          variant="icon"
                          className="song-corner-spotify"
                        />
                      </div>

                      <div className="vote-card-song-info">
                        <div style={{ fontWeight: 700, fontSize: 'clamp(0.75rem, 1.6vw, 0.95rem)', marginBottom: 'clamp(0.05rem, 0.15vw, 0.1rem)', wordBreak: 'break-word', lineHeight: '1.2', color: '#fbf4fe' }}>
                          <TrackText text={item.song.name}/>
                        </div>
                        <div style={{ fontSize: 'clamp(0.65rem, 1.1vw, 0.8rem)', opacity: 0.75, fontWeight: 500 }}>
                          {item.song.artist}
                        </div>
                      </div>
                    </div>

                    {/* Barra de progreso, gruesa y a lo ancho de la tarjeta, con el %
                        y el nº de votos superpuestos (antes era una línea de 3-8px
                        apretada junto a los avatares, casi invisible). */}
                    <div className="vote-bar">
                      <div
                        ref={(el) => { barRefs.current[item.song.id] = el; }}
                        className="vote-bar__fill"
                        style={{
                          backgroundColor: barColor,
                          boxShadow: `0 0 14px ${barColor === 'var(--color-save)' ? 'rgba(139, 255, 98, 0.7)' : 'rgba(250, 86, 73, 0.7)'}`
                        }}
                      />
                      <span className="vote-bar__label">
                        {Math.round(percentage)}% · {count} voto{count === 1 ? '' : 's'}
                      </span>
                    </div>

                    {/* Avatares de votantes */}
                    <div className="vote-card-avatars">
                      {item.voters.map(voter => (
                        <div className="round-voter" key={voter.playerId}>
                          <img src={`/Avatares/${voter.avatar}.png`} alt="" />
                          <span>{voter.name}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
          </div>
        ) : (
          <p style={{ textAlign: 'center', opacity: 0.7, width: '100%', fontSize: 'clamp(0.8rem, 2vw, 1rem)' }}>
            Nadie votó en esta ronda
          </p>
        )}
      </div>

      {isHost && (
        <div className="btn-row" style={{ marginTop: 'var(--space-md)', maxWidth: 600, marginInline: 'auto' }}>
          {round.roundNumber < totalRounds && (
            <button type="button" className="btn btn--primary" disabled={advancing} onClick={()=>{setAdvancing(true);onNextRound()}}>
              {advancing?'Entrando…':'Siguiente Ronda'}
            </button>
          )}
          {onEndGame && (
            <button type="button" className="btn btn--secondary" onClick={onEndGame}>
              Acabar Partida
            </button>
          )}
        </div>
      )}

      {!isHost && (
        <HostWait action="continúe" />
      )}
    </>
  );
}
