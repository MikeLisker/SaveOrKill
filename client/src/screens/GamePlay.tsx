import HostWait from '../components/HostWait';
import { useState, useEffect, useRef, useCallback } from 'react';
import { socket } from '../socket';
import SpotifyButton from '../components/SpotifyButton';
import { Music, Play, Pause, Heart, Skull, Check } from 'lucide-react';
import { registerAudioElement } from '../background/audioSource';
import { setVisualMode } from '../background/visualState';
import { CLIP_MS, playClip, playSequence, primeAudio, type Playback } from '../previewAudio';
import type { Round, GameMode, Song, Vote } from '../types';

// Duración del contador de votación (antes 10s, ahora 15s a petición).
const VOTING_SECONDS = 15;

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
      <h2 className="round-number">
        {selectionType === 'year' && (round.yearLabel || period)
          ? (round.yearLabel ? 'Año ' + round.yearLabel : period)
          : <>Ronda {round.roundNumber}/{totalRounds}{period && <small>{period}</small>}</>}
        {showingPreview && song && (
          <span className="preview-count">Canción {currentPreviewIndex + 1}/{round.songs.length}</span>
        )}
      </h2>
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
        <section className="live-clip" data-starting={currentPreviewIndex === 0 && status === 'loading'} data-entering={currentPreviewIndex === 0 && status === 'playing'} data-ending={
          currentPreviewIndex === round.songs.length - 1 && status === 'playing' && clip.remainingMs <= 320
        }>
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
              <h3>{song.name}</h3>
              <p>{song.artist}</p>
            </div>
            <div role="status" className="clip-status">
              {status === 'blocked' || status === 'failed' ? (
                <button type="button" className="btn btn--white" onClick={() => sequence.current?.resume()}>
                  <Play size={18} /> {status === 'blocked' ? 'Activar sonido' : 'Reintentar audio'}
                </button>
              ) : status === 'loading' ? <span className="audio-loading">Cargando audio…</span> : (
                <span className="now-playing" data-mode={gameMode}>Reproduciendo<span aria-hidden="true">...</span></span>
              )}
            </div>
            {clock.voting !== null && <small>Votación abierta · {timer} s</small>}
          </div>
        </section>
      )}

      {!showingPreview && (
        <>
          {votingStarted && (
            <div className="vote-clock" style={{ width: '100%', maxWidth: 'clamp(300px, 90vw, 600px)', margin: 'clamp(0.2rem, 0.5vw, 0.3rem) auto', padding: '0 clamp(0.3rem, 1vw, 0.5rem)' }}>
              <div style={{
                width: '100%',
                height: 'clamp(6px, 1.5vw, 10px)',
                background: 'rgba(255,255,255,0.1)',
                borderRadius: 'clamp(4px, 1vw, 6px)',
                overflow: 'hidden',
                boxShadow: '0 0 15px rgba(0,0,0,0.3)'
              }}>
                <div style={{
                  width: `${(timer / VOTING_SECONDS) * 100}%`,
                  height: '100%',
                  background: '#fff',
                  borderRadius: '6px',
                  transition: 'width 1s linear, box-shadow 0.3s ease',
                  boxShadow: timer <= 3 ? '0 0 20px rgba(250, 86, 73, 0.9)' : '0 0 12px rgba(255, 255, 255, 0.6)'
                }} />
              </div>
              <div style={{ textAlign: 'center', marginTop: 'clamp(0.1rem, 0.5vw, 0.2rem)', fontSize: 'clamp(0.85rem, 3vw, 1rem)', fontWeight: 'bold', color: '#fff' }}>
                {timer}s
              </div>
            </div>
          )}

          {votingStarted && previewsPlayed && (
            <p
              className="voting-hint"
              style={{ color: gameMode === 'eliminate' ? 'var(--color-eliminate)' : 'var(--color-save)' }}
            >
              {gameMode === 'eliminate' ? <Skull size={18} /> : <Heart size={18} />}
              Toca la canción que quieres {gameMode === 'eliminate' ? 'ELIMINAR' : 'SALVAR'}
            </p>
          )}

          <div className="songs-wrap" style={{
            display: 'flex',
            justifyContent: 'center',
            width: '100%',
            padding: '0 clamp(0.5rem, 2vw, 1rem)',
            marginBottom: 'clamp(1rem, 2vw, 1.5rem)'
          }}>
            <div className={`songs-voting-grid songs-grid-count-${round.songs.length}`} style={{
              justifyContent: 'center',
              justifyItems: 'center',
              width: '100%',
              margin: '0 auto'
            }}>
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
                        boxShadow: isSelected
                          ? `0 16px 44px -8px ${accent}`
                          : '0 10px 30px rgba(0,0,0,0.4)',
                        transition: 'box-shadow 0.3s ease',
                      }}
                    />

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

                    {/* Icono de modo persistente: qué pasa si toco esta tarjeta. */}
                    {canVote && !isSelected && (
                      <div
                        className="song-mode-badge"
                        aria-hidden="true"
                        style={{ backgroundColor: accent, opacity: 0.9 }}
                      >
                        {isEliminate ? <Skull size={16} /> : <Heart size={16} />}
                      </div>
                    )}

                    {/* Confirmación clara de que este es tu voto actual. */}
                    {isSelected && votingStarted && (
                      <div
                        className="song-vote-ribbon"
                        style={{ backgroundColor: accent, boxShadow: `0 -6px 20px -4px ${accent}` }}
                      >
                        <Check size={16} /> Tu voto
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

                  <h3>{song.name}</h3>
                  <p>{song.artist}</p>
                </div>
                </div>
              );
            })}
            </div>
          </div>

          {!votingStarted && playingPreviewId && (status === 'failed' || status === 'blocked') && (
            <span role="status">Toca de nuevo para reintentar el audio.</span>
          )}
          {/* Acción de la pantalla: debajo de las canciones, para que quede
              al alcance del pulgar y después de haberlas visto todas. */}
          {!votingStarted && previewsPlayed && (
            <div style={{ textAlign: 'center', marginBottom: 'var(--space-md)', width: '100%' }}>
              {isHost ? (
                <button
                  type="button"
                  className="btn btn--white btn--lg"
                  onClick={handleStartVoting}
                  style={{ width: 'clamp(180px, 60vw, 300px)' }}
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
