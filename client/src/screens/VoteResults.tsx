import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { Calendar } from 'lucide-react';
import SpotifyButton from '../components/SpotifyButton';
import type { Round, Player, Vote } from '../types';

interface VoteResultsProps {
  round: Round;
  players: Player[];
  votes: Vote[];
  isHost: boolean;
  roomId: string;
  totalRounds: number;
  onNextRound: () => void;
  onEndGame?: () => void;
}

export default function VoteResults({ round, votes, players, isHost, totalRounds, onNextRound, onEndGame }: VoteResultsProps) {
  const getPlayerData = (playerId: string) => {
    const player = players.find(p => p.id === playerId);
    return {
      name: player?.name || 'Desconocido',
      avatar: player?.avatar || 1,
      id: playerId
    };
  };

  // Agrupar votos por canción
  const votesByColor = () => {
    const colorMap: Record<string, any> = {};
    round.songs.forEach(song => {
      colorMap[song.id] = {
        song,
        voters: votes
          .filter(v => v.songId === song.id)
          .map(v => ({
            ...getPlayerData(v.playerId),
            playerId: v.playerId
          }))
      };
    });
    return colorMap;
  };

  const allVotesByColor = votesByColor();
  const songsWithVotes = Object.values(allVotesByColor).filter(item => item.voters.length > 0);
  
  // Obtener la canción con más votos para determinar colores
  const maxVotes = Math.max(...songsWithVotes.map((item: any) => item.voters.length), 0);
  
  const getSongColor = (itemVoters: any[]) => {
    if (itemVoters.length === maxVotes && maxVotes > 0) {
      return 'var(--color-save)'; // Verde - se salva
    }
    return 'var(--color-eliminate)'; // Rojo - se elimina
  };

  // Barras de voto: arrancan en 0 y se llenan hasta su % real al revelar los
  // resultados, en cascada de la más votada a la menos (más claro que un
  // simple `transition: width` porque marca "esto es lo que acaba de pasar").
  const barRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    const ranked = [...songsWithVotes].sort((a: any, b: any) => b.voters.length - a.voters.length);
    const tweens = ranked.map((item: any, index: number) => {
      const el = barRefs.current[item.song.id];
      if (!el) return null;
      const pct = votes.length > 0 ? (item.voters.length / votes.length) * 100 : 0;
      return gsap.fromTo(
        el,
        { width: '0%' },
        { width: `${pct}%`, duration: 0.7, delay: index * 0.08, ease: 'power3.out' }
      );
    });
    return () => tweens.forEach((t) => t?.kill());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round.roundNumber]);

  return (
    <>
      <h1 style={{ fontSize: 'clamp(1.5rem, 5vw, 2.5rem)', marginBottom: 'clamp(0.3rem, 1vw, 0.5rem)' }}>Resultados - Ronda {round.roundNumber}</h1>
      {round.yearLabel && (
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 'clamp(0.3rem, 0.8vw, 0.5rem)',
          background: 'linear-gradient(135deg, var(--color-principal-dark), var(--color-principal))',
          color: '#fff',
          borderRadius: 'var(--radius-pill)',
          padding: 'clamp(0.4rem, 1vw, 0.8rem) clamp(1rem, 2vw, 1.5rem)',
          fontSize: 'clamp(0.85rem, 2.5vw, 1.1rem)',
          fontWeight: 700,
          letterSpacing: 'clamp(1px, 0.3vw, 2px)',
          marginBottom: 'clamp(0.8rem, 1.5vw, 1.2rem)',
          boxShadow: '0 4px 16px rgba(128, 22, 199, 0.4)',
        }}>
          <Calendar size={18} aria-hidden="true" /> {round.yearLabel}
        </div>
      )}

      <div className="vote-summary">
        {songsWithVotes.length > 0 ? (
          <div className={`vote-results-grid vote-results-count-${songsWithVotes.length}`}>
            {songsWithVotes
              .sort((a: any, b: any) => b.voters.length - a.voters.length)
              .map((item: any) => {
                const count = item.voters.length;
                const percentage = votes.length > 0 ? (count / votes.length) * 100 : 0;
                const barColor = getSongColor(item.voters);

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
                          {item.song.name}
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
                    <div className="vote-card-avatars" style={{
                        display: item.voters.length >= 8 ? 'flex' : 'grid',
                        alignItems: 'center',
                        justifyContent: 'center',
                        ...(item.voters.length < 8 && {
                          gridTemplateColumns: 
                            item.voters.length === 1 ? '1fr' :
                            item.voters.length === 2 ? 'repeat(2, 1fr)' :
                            item.voters.length === 3 ? 'repeat(2, 1fr)' :
                            item.voters.length === 4 ? 'repeat(2, 1fr)' :
                            item.voters.length === 5 ? 'repeat(3, 1fr)' :
                            item.voters.length === 6 ? 'repeat(3, 1fr)' :
                            'repeat(3, 1fr)',
                          gap: 'clamp(0.25rem, 0.4vw, 0.4rem)'
                        })
                      }}>
                        {item.voters.length >= 8 ? (
                          <div style={{
                            fontSize: 'clamp(0.85rem, 1.5vw, 1.1rem)',
                            fontWeight: 'bold',
                            color: '#f542cb',
                            textTransform: 'uppercase',
                            letterSpacing: '1px'
                          }}>
                            TODOS
                          </div>
                        ) : (
                          item.voters.map((voter: any, voterIndex: number) => {
                            // Lógica para centrar en layouts asimétricos
                            let shouldCenterInGrid = false;
                            if (item.voters.length === 3 && voterIndex === 2) shouldCenterInGrid = true;
                            if (item.voters.length === 5 && voterIndex >= 3) shouldCenterInGrid = true;
                            if (item.voters.length === 7 && voterIndex >= 6) shouldCenterInGrid = true;

                            return (
                              <div 
                                key={voter.playerId}
                                style={{ 
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  gap: 'clamp(0.05rem, 0.1vw, 0.1rem)',
                                  ...(shouldCenterInGrid && { gridColumn: item.voters.length === 3 ? '1 / 3' : item.voters.length === 5 ? '2 / 3' : '2 / 3' })
                                }}
                              >
                                <img 
                                  src={`/Avatares/${voter.avatar}.png`}
                                  alt={voter.name}
                                  title={voter.name}
                                  style={{
                                      width: 'clamp(35px, 6.4vw, 51px)',
                                      height: 'clamp(35px, 6.4vw, 51px)',
                                    borderRadius: '50%',
                                    border: '2px solid rgba(139, 255, 98, 0.5)',
                                    objectFit: 'cover',
                                    cursor: 'pointer',
                                    transition: 'all 0.2s ease',
                                    boxShadow: '0 2px 8px rgba(0,0,0,0.3)'
                                  }}
                                  onMouseEnter={(e) => {
                                    (e.target as HTMLImageElement).style.transform = 'scale(1.1)';
                                    (e.target as HTMLImageElement).style.borderColor = 'rgba(139, 255, 98, 1)';
                                  }}
                                  onMouseLeave={(e) => {
                                    (e.target as HTMLImageElement).style.transform = 'scale(1)';
                                    (e.target as HTMLImageElement).style.borderColor = 'rgba(139, 255, 98, 0.5)';
                                  }}
                                />
                                <div style={{ 
                                  fontSize: 'clamp(0.6rem, 1vw, 0.75rem)', 
                                  textAlign: 'center',
                                  fontWeight: 600,
                                  color: 'rgba(251, 244, 254, 0.85)',
                                  wordBreak: 'break-word',
                                  lineHeight: '1.1',
                                  maxWidth: 'clamp(50px, 8vw, 80px)'
                                }}>
                                  {voter.name}
                                </div>
                              </div>
                            );
                          })
                        )}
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
            <button type="button" className="btn btn--primary" onClick={onNextRound}>
              Siguiente Ronda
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
        <p style={{ textAlign: 'center', opacity: 0.7, marginTop: '2rem', fontSize: '1.1rem' }}>
          Esperando a que el host continúe...
        </p>
      )}
    </>
  );
}
