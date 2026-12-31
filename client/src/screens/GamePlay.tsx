import {TrackGrid,TrackText} from '../components/TrackGrid';
import HostWait from '../components/HostWait';
import { useState, useEffect, useRef, useCallback } from 'react';
import { socket } from '../socket';
import SpotifyButton from '../components/SpotifyButton';
import { Music, Play, Pause } from 'lucide-react';
import { registerAudioElement } from '../background/audioSource';
import { setVisualMode } from '../background/visualState';
import { CLIP_MS, playClip, playSequence, primeAudio, type Playback } from '../previewAudio';
import type { Round, GameMode, Song, Vote } from '../types';

// Duración del contador de votación (antes 10s, ahora 15s a petición).
const VOTING_SECONDS = 15;
const playingLabel = 'Reproduciendo';
const waveHeights = [55,86,68,100,55,76,96,63,48,65,74,43,53,30,20];

function VoteClock({seconds, mode}: {seconds:number; mode:GameMode}) {
  const bars = waveHeights.map((height, index) => (
    <i key={index} style={{height: height + '%'}}
      data-lit={index * VOTING_SECONDS < seconds * waveHeights.length} />
  ));
  return (
    <div className="vote-clock" data-mode={mode} role="timer" aria-label={seconds === 1 ? '1 segundo' : seconds + ' segundos'}>
      <span aria-hidden="true">{bars}</span>
      <b key={seconds}>{seconds}</b>
      <span aria-hidden="true">{bars}</span>
    </div>
  );
}

interface GamePlayProps {
  audioRef: React.RefObject<HTMLAudioElement>;
  clock: { preview: number | null; voting: number | null };
  round: Round;
  totalRounds: number;
  period?: string;
  roomId: string;
  isHost: boolean;
  gameMode: GameMode;
  selectionType?: string;
  votes: Vote[];
  onTimerEnd: () => void;
}

const voteTint=({1:0.14,2:0.24,3:0.35} as Record<string,number>)[new URLSearchParams(location.search).get('tono')??'3']??0.35;

export default function GamePlay({ round, totalRounds, period, roomId, isHost, gameMode, selectionType, votes, onTimerEnd, clock, audioRef }: GamePlayProps) {
  const [selectedSong, setSelectedSong] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const [status, setStatus] = useState<Playback>('loading');
  const [playingPreviewId, setPlayingPreviewId] = useState<string | null>(null);
  const cleanup = useRef<(() => void) | undefined>();
  const replayTimer = useRef<number>();
  const sequence = useRef<ReturnType<typeof playSequence>>();
  const [clip, setClip] = useState({ index:0, remainingMs:CLIP_MS });
  const deadline = useRef<number | null>(null);
  deadline.current = clock.voting == null ? null : clock.voting + VOTING_SECONDS * 1000;
  const started = clock.preview !== null;
  const currentPreviewIndex = started ? clip.index : -1;
  const previewsPlayed = currentPreviewIndex >= round.songs.length;
  const votingStarted = clock.voting !== null && previewsPlayed;
  const voteCounts: Record<string, number> = {};
  for (const vote of votes) voteCounts[vote.songId] = (voteCounts[vote.songId] ?? 0) + 1;
  const myVote = selectedSong ?? votes.find(v => v.playerId === socket.id)?.songId;
  const showingPreview = !previewsPlayed;
  const timer = clock.voting == null ? VOTING_SECONDS :
    Math.max(0, VOTING_SECONDS - Math.floor(Math.max(0, now - clock.voting) / 1000));
  const song = round.songs[currentPreviewIndex];
  const stop = useCallback(() => {
    window.clearTimeout(replayTimer.current);
    cleanup.current?.();
    cleanup.current = undefined;
  }, []);

  useEffect(() => {
    registerAudioElement(audioRef.current);
    setVisualMode(gameMode === 'eliminate' ? 'eliminate' : 'save');
    return () => {
      stop();
      registerAudioElement(null);
      setVisualMode('idle');
    };
  }, [audioRef, gameMode, stop]);

  const tracks = useRef(round.songs);
  useEffect(() => {
    if (!started || !audioRef.current) return;
    const player = playSequence(audioRef.current, tracks.current, () => deadline.current,
      (index, state, remainingMs) => {
        setStatus(state);
        setClip({index, remainingMs});
      });
    sequence.current = player;
    return () => {
      player.dispose();
      sequence.current = undefined;
    };
  }, [started, audioRef]);

  useEffect(() => {
    if (clock.voting == null) return;
    const refresh = () => setNow(Date.now());
    refresh();
    const interval = window.setInterval(refresh, 250);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [clock.voting]);
  useEffect(() => { if (timer === 0) onTimerEnd(); }, [timer, onTimerEnd]);

  useEffect(() => {
    if (!votingStarted) return;
    stop();
    setPlayingPreviewId(null);
    setStatus('loading');
  }, [votingStarted, stop]);

  const handleSongSelect = (songId: string) => {
    setSelectedSong(songId);
    socket.emit('submit-vote', { roomId, songId });
  };

  const handleReplayPreview = (track: Song) => {
    const finish = () => { stop(); setPlayingPreviewId(null); };
    stop();
    if (playingPreviewId === track.id && status === 'playing') return finish();
    if (!audioRef.current) return;
    setPlayingPreviewId(track.id);
    cleanup.current = playClip(audioRef.current, track, 0, setStatus, finish);
    replayTimer.current = window.setTimeout(finish, CLIP_MS);
  };

  const handleStartVoting = () => {
    stop();
    setPlayingPreviewId(null);
    socket.emit('start-voting', { roomId });
  };


  return (
    <>
      {(!showingPreview || !song) && <h2 className="round-number">
        {selectionType === 'year' && (round.yearLabel || period)
          ? (round.yearLabel ? 'Año ' + round.yearLabel : period)
          : <>Ronda {round.roundNumber}/{totalRounds}{period && <small>{period}</small>}</>}
      </h2>}
      {previewsPlayed && !votingStarted && (
        <h2 className="repeat-title">Repite la canción que te perdiste</h2>
      )}

      {currentPreviewIndex === -1 && (
        <div style={{ textAlign: 'center', padding: 'clamp(0.6rem, 2vw, 1.5rem)' }}>
          <p style={{ fontSize: 'clamp(1.1rem, 2.6vh + 0.5vw, 1.8rem)', marginBottom: 'clamp(1rem, 1.5vw, 1.5rem)' }}>
            Escucharás <strong>{round.songs.length} canciones</strong> con previews de 10 segundos cada una
          </p>
          {isHost ? (
            <button
              type="button"
              className="btn btn--white btn--lg"
              onClick={() => { primeAudio(audioRef.current); socket.emit('start-previews', { roomId }); }}
              style={{ margin: '0 auto' }}
            >
              <Music size={20} /> Comenzar Previews
            </button>
          ) : (
            <HostWait action="inicie las previews" />
          )}
        </div>
      )}

      {showingPreview && currentPreviewIndex >= 0 && currentPreviewIndex < round.songs.length && (
        <section className="live-clip" data-mode={gameMode} data-entering={currentPreviewIndex === 0} data-ending={
          currentPreviewIndex === round.songs.length - 1 && status === 'playing' && clip.remainingMs <= 320
        }>
          <div role="status" className="clip-status">
            {status === 'blocked' || status === 'failed' ? (
              <button type="button" className="btn btn--white" onClick={() => sequence.current?.resume()}>
                <Play size={18} /> {status === 'blocked' ? 'Activar sonido' : 'Reintentar audio'}
              </button>
            ) : status === 'loading' ? <span className="audio-loading">Cargando audio…</span> : (
              <span key={gameMode} className="now-playing" data-mode={gameMode}>
                <span className="play-word">{Array.from(playingLabel, (letter, i) => (
                  <span key={i} style={{animationDelay: i * 88 + 'ms'}}>{letter}</span>
                ))}</span>
                <span className="play-pulse" aria-hidden="true">
                  {[0, 1, 2].map(i => <i key={i} style={{animationDelay: (playingLabel.length + i) * 88 + 'ms'}} />)}
                </span>
              </span>
            )}
          </div>
          <div className="clip-stat clip-round">
            {selectionType === 'year' && (round.yearLabel || period) ? (
              <>Año<strong>{round.yearLabel || period?.replace(/^Año /, '')}</strong></>
            ) : (
              <>Ronda<strong>{round.roundNumber}<small> / {totalRounds}</small></strong>{period && <em>{period}</em>}</>
            )}
          </div>
          <div className="clip-stat clip-count">
            Canción<strong>{currentPreviewIndex + 1}<small> / {round.songs.length}</small></strong>
          </div>
          {/* Conserva la portada anterior durante el fundido y prepara solo la siguiente. */}
          <div className="live-cover">
            {[currentPreviewIndex - 1, currentPreviewIndex, currentPreviewIndex + 1].map(index => {
              const track = round.songs[index];
              if (!track) return null;
              const current = index === currentPreviewIndex;
              return (
                <img key={index} src={track.albumArt} decoding="async"
                  className={current ? 'cover-current' : undefined}
                  alt={current ? 'Carátula de ' + track.name : ''} />
              );
            })}
          </div>
          <div className="live-info">
            <div key={currentPreviewIndex} className={currentPreviewIndex > 0 ? 'clip-enter' : undefined}>
              <h3><TrackText text={song.name}/></h3>
              <p><TrackText text={song.artist}/></p>
            </div>
            {clock.voting !== null && <small>Votación abierta · {timer} s</small>}
          </div>
        </section>
      )}

      {!showingPreview && (
        <>
          {votingStarted && previewsPlayed && (
            <p
              className="voting-hint"
              style={{ color: gameMode === 'eliminate' ? 'var(--color-eliminate)' : 'var(--color-save)' }}
            >
              Elige qué canción {gameMode === 'eliminate' ? 'ELIMINAR' : 'SALVAR'}
            </p>
          )}

          {votingStarted && (
            <VoteClock seconds={timer} mode={gameMode} />
          )}

          <TrackGrid count={round.songs.length}>
            {round.songs.map((song) => {
              const voteCount = voteCounts[song.id] || 0;
              const isSelected = myVote === song.id;
              const isEliminate = gameMode === 'eliminate';
              const canVote = votingStarted && previewsPlayed;
              const accent = isEliminate ? 'var(--color-eliminate)' : 'var(--color-save)';

              return (
                <div className="song-slot" key={song.id}>
                <div
                  className={`song-card ${isSelected ? 'selected' : ''} ${canVote ? 'voting' : ''}`}
                  role={canVote ? 'button' : undefined}
                  tabIndex={canVote ? 0 : undefined}
                  aria-pressed={canVote ? isSelected : undefined}
                  aria-label={canVote ? `Votar por ${song.name} de ${song.artist}` : undefined}
                  onClick={() => (canVote ? handleSongSelect(song.id) : null)}
                  onKeyDown={(e) => {
                    if (canVote && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      handleSongSelect(song.id);
                    }
                  }}
                  style={{
                    cursor: canVote ? 'pointer' : 'default',
                    opacity: previewsPlayed ? 1 : 0.5,
                    ['--card-accent' as string]: accent,
                    ['--vote-tint' as string]: voteTint,
                  }}
                >
                  <div className="song-art" style={{ maxWidth: selectionType === 'versus' ? 'clamp(140px, 38vw, 340px)' : undefined }}>
                    <img
                      src={song.albumArt}
                      alt={`Carátula de ${song.name}`}
                      width={220}
                      height={220}
                      style={{
                        width: '100%',
                        aspectRatio: '1',
                        height: 'auto',
                        display: 'block',
                        objectFit: 'cover',
                        borderRadius: 'var(--radius-md)',
                        boxShadow: '0 10px 30px rgba(0,0,0,0.4)',
                        transition: 'box-shadow 0.3s ease',
                      }}
                    />

                    {canVote && isSelected && <span className="my-vote">Tu voto</span>}
                    {votingStarted && voteCount > 0 && (
                      <div
                        className="vote-badge"
                        style={{
                          backgroundColor: accent,
                          boxShadow: `0 0 20px ${accent}`,
                        }}
                      >
                        {voteCount}
                      </div>
                    )}

                    {/* Rejugar el preview. Visible siempre (antes solo aparecía
                        con :hover, lo que lo hacía inalcanzable en móvil). */}
                    {previewsPlayed && !votingStarted && (
                      <div className="song-preview-overlay" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn song-preview-btn"
                          aria-label={
                            playingPreviewId === song.id
                              ? `Pausar ${song.name}`
                              : `Escuchar ${song.name} otra vez`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            handleReplayPreview(song);
                          }}
                        >
                          {playingPreviewId === song.id && status === 'playing' ? (
                            <Pause aria-hidden="true" fill="currentColor" />
                          ) : (
                            <Play aria-hidden="true" fill="currentColor" />
                          )}
                        </button>
                      </div>
                    )}

                    {/* Guardar en Spotify: anclado a la esquina superior
                        izquierda de la portada. Solo fuera de la votación,
                        para que no compita con el tap del voto. */}
                    {previewsPlayed && !votingStarted && (
                      <SpotifyButton
                        name={song.name}
                        artist={song.artist}
                        isrc={song.isrc}
                        variant="icon"
                        className="song-corner-spotify"
                      />
                    )}
                  </div>

                  <h3><TrackText text={song.name}/></h3>
                  <p><TrackText text={song.artist}/></p>
                </div>
                </div>
              );
            })}
          </TrackGrid>

          {!votingStarted && playingPreviewId && (status === 'failed' || status === 'blocked') && (
            <span role="status">Toca de nuevo para reintentar el audio.</span>
          )}
          {/* Acción de la pantalla: debajo de las canciones, para que quede
              al alcance del pulgar y después de haberlas visto todas. */}
          {!votingStarted && previewsPlayed && (
            <div className="vote-action" style={{ textAlign: 'center', width: '100%' }}>
              {isHost ? (
                <button
                  type="button"
                  className="btn btn--white btn--lg start-vote"
                  onClick={handleStartVoting}

                >
                  VOTAR
                </button>
              ) : (
                <HostWait action="inicie la votación" />
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
