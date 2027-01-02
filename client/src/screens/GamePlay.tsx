import RoundLabel from '../components/RoundLabel';
import {TrackGrid,TrackText} from '../components/TrackGrid';
import HostWait from '../components/HostWait';
import { useLayoutEffect, useState, useEffect, useRef, useCallback } from 'react';
import { socket } from '../socket';
import SpotifyButton from '../components/SpotifyButton';
import './PreviewIntro.css';
import { Play, Pause } from 'lucide-react';
import { registerAudioElement } from '../background/audioSource';
import PreviewBars from '../components/PreviewBars';
import { CLIP_MS, playClip, playSequence, primeAudio, type Playback } from '../previewAudio';
import type { Round, GameMode, Song, Vote } from '../types';

// Duración del contador de votación (antes 10s, ahora 15s a petición).
const VOTING_SECONDS = 15;
const playingLabel = 'Reproduciendo';

function VoteClock({seconds, mode}: {seconds:number; mode:GameMode}) {
  return (
    <div className="vote-clock" data-mode={mode} role="timer" aria-label={seconds === 1 ? '1 segundo' : seconds + ' segundos'}>
      <PreviewBars progress={seconds / VOTING_SECONDS} />
      <b key={seconds}>{seconds}</b>
      <PreviewBars progress={seconds / VOTING_SECONDS} />
    </div>
  );
}

interface GamePlayProps {
  onTitleChange: (title: string) => void;
  audioRef: React.RefObject<HTMLAudioElement>;
  multiplayer: boolean;
  clock: { previewId?:number; preview: number | null; voting: number | null };
  round: Round;
  totalRounds: number;
  period?: string;
  roomId: string;
  isHost: boolean;
  display:boolean;
  silent:boolean;
  interrupted:boolean;
  displayClip?: {roundNumber:number;index:number;position:number};
  gameMode: GameMode;
  selectionType?: string;
  votes: Vote[];
  onTimerEnd: () => void;
}

const voteTint=({1:0.14,2:0.24,3:0.35} as Record<string,number>)[new URLSearchParams(location.search).get('tono')??'3']??0.35;


export default function GamePlay({ multiplayer, onTitleChange, round, totalRounds, period, roomId, isHost, display, silent, interrupted, displayClip, gameMode, selectionType, votes, onTimerEnd, clock, audioRef }: GamePlayProps) {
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
  const shared = displayClip?.roundNumber===round.roundNumber ? displayClip : undefined;
  const sharedIndex = clock.voting!==null ? round.songs.length : shared?.index ?? 0;
  const currentPreviewIndex = !started ? -1 : silent ? sharedIndex :
    (display || isHost) && clock.voting!==null ? round.songs.length : clip.index;
  const previewsPlayed = currentPreviewIndex >= round.songs.length;
  const votingStarted = clock.voting !== null && previewsPlayed;
  const [readyFor, setReadyFor] = useState<number>();
  const previewId = clock.previewId;
  const waitingForPlayers = multiplayer && !display && previewId != null && readyFor !== previewId;

  useEffect(() => {
    if (!previewsPlayed || votingStarted || silent || display || !multiplayer || previewId == null) return;
    let disposed = false;
    let retry: number | undefined;
    // Los invitados confirman una vez. Solo el host consulta mientras haya rezagados.
    const confirm = () => {
      if (!socket.connected) return;
      socket.timeout(2000).emit('previews-done', {roomId, previewId}, (error: Error | null, ready: boolean) => {
        if (disposed) return;
        if (error || (isHost && !ready)) {
          retry = window.setTimeout(confirm, 500);
        } else if (isHost) setReadyFor(previewId);
      });
    };
    socket.on('connect', confirm);
    confirm();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      socket.off('connect', confirm);
    };
  }, [previewsPlayed, votingStarted, silent, display, multiplayer, previewId, roomId, isHost]);

  const title = !previewsPlayed ? 'Escucha las canciones'
    : !votingStarted ? 'Repite canciones'
    : display ? 'Votos en directo'
    : gameMode === 'eliminate' ? 'Elige qué canción eliminar' : 'Elige qué canción salvar';
  useLayoutEffect(() => onTitleChange(title), [title, onTitleChange]);

  const voteCounts: Record<string, number> = {};
  for (const vote of votes) voteCounts[vote.songId] = (voteCounts[vote.songId] ?? 0) + 1;
  const myVote = selectedSong ?? votes.find(v => v.playerId === socket.id)?.songId;
  const showingPreview = !previewsPlayed;
  const roundPeriod = selectionType === 'year' && round.yearLabel ? 'Año ' + round.yearLabel : period;
  const timer = clock.voting == null ? VOTING_SECONDS :
    Math.max(0, VOTING_SECONDS - Math.floor(Math.max(0, now - clock.voting) / 1000));
  const song = round.songs[currentPreviewIndex];
  const stop = useCallback(() => {
    window.clearTimeout(replayTimer.current);
    cleanup.current?.();
    cleanup.current = undefined;
  }, []);

  useEffect(() => {
    if(silent) return;
    registerAudioElement(audioRef.current);
    return () => {
      stop();
      registerAudioElement(null);
    };
  }, [audioRef, stop, silent]);

  const tracks = useRef(round.songs);
  useEffect(() => {
    if (!started || silent || !audioRef.current) return;
    if (interrupted) { stop(); setPlayingPreviewId(null); return; }
    if ((isHost && clock.voting !== null) || (display && sharedIndex>=tracks.current.length)) {
      setClip({index:tracks.current.length,remainingMs:0});
      return;
    }
    let sent=-1,last=0;
    const player = playSequence(audioRef.current, tracks.current, () => deadline.current,
      (index, state, remainingMs) => {
        setStatus(state);
        setClip({index, remainingMs});
        if(display && socket.connected && (index!==sent || Date.now()-last>=1000)) {
          sent=index;
          last=Date.now();
          socket.emit('display-clip',{roomId,roundNumber:round.roundNumber,index,position:Math.max(0,CLIP_MS-remainingMs)});
        }
      },display ? shared : undefined);
    sequence.current = player;
    return () => {
      player.dispose();
      sequence.current = undefined;
    };
  }, [started, audioRef, silent, display, interrupted]);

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
  useEffect(() => { if (timer === 0 && !interrupted && !display && !silent) onTimerEnd(); }, [timer, onTimerEnd]);

  useEffect(() => {
    if (!votingStarted) return;
    sequence.current?.dispose();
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
    socket.emit('start-voting', { roomId, previewId });
  };


  return (
    <>
      {started && (!showingPreview || !song) && <RoundLabel round={round} total={totalRounds} period={roundPeriod} />}
      {!started && (
        <section className="preview-intro" data-mode={gameMode}>
          <RoundLabel round={round} total={totalRounds} period={roundPeriod} />
          <div className="preview-wave" aria-hidden="true">
            <PreviewBars />
            <span>{VOTING_SECONDS}<small>s</small></span>
            <PreviewBars />
          </div>
          <p>
            {display ? 'Reproducirás' : silent ? 'Escucharás en la pantalla principal' : 'Escucharás'} <strong>{round.songs.length} canciones</strong>, {CLIP_MS / 1000} segundos de cada una.<br />{' '}
            {display ? 'Los jugadores tendrán' : 'Tendrás'} <strong>{VOTING_SECONDS} segundos para votar</strong> y elegir cuál {gameMode === 'eliminate' ? 'eliminar' : 'salvar'}.
          </p>
          {isHost ? (
            <button
              type="button"
              className="btn btn--white round-action"
              onClick={() => { primeAudio(audioRef.current); socket.emit('start-previews', { roomId }); }}
            >
              Comenzar previews
            </button>
          ) : (
            <HostWait action="inicie las previews" />
          )}
        </section>
      )}

      {showingPreview && currentPreviewIndex >= 0 && currentPreviewIndex < round.songs.length && (
        <section className="live-clip" data-mode={gameMode} data-entering={currentPreviewIndex === 0} data-ending={
          currentPreviewIndex === round.songs.length - 1 && status === 'playing' && clip.remainingMs <= 320
        }>
          <div role="status" className="clip-status">
            {status === 'blocked' || status === 'failed' ? (
              <button type="button" className="btn btn--white round-action" onClick={() => sequence.current?.resume()}>
                <Play size={18} /> {status === 'blocked' ? 'Activar sonido' : 'Reintentar audio'}
              </button>
            ) : !silent && status === 'loading' ? <span className="audio-loading">Cargando audio…</span> : (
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
          <RoundLabel round={round} total={totalRounds} period={roundPeriod} preview />
          <div className="clip-stat clip-count">
            Canción<strong>{currentPreviewIndex + 1}<small> / {round.songs.length}</small></strong>
          </div>
          <div className="clip-steps" role="progressbar" aria-label="Canción"
            aria-valuemin={1} aria-valuenow={currentPreviewIndex + 1} aria-valuemax={round.songs.length}
            aria-valuetext={`Canción ${currentPreviewIndex + 1} de ${round.songs.length}`}>
            <div className="clip-bars">{round.songs.map((track,i) => <i key={track.id} data-lit={i <= currentPreviewIndex}/>)}</div>
            <span>Canción {currentPreviewIndex + 1} / {round.songs.length}</span>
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
          {votingStarted && (
            <VoteClock seconds={timer} mode={gameMode} />
          )}

          <TrackGrid count={round.songs.length}>
            {round.songs.map((song) => {
              const voteCount = voteCounts[song.id] || 0;
              const isSelected = myVote === song.id;
              const isEliminate = gameMode === 'eliminate';
              const canVote = !display && votingStarted && previewsPlayed;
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
                    {!silent && previewsPlayed && !votingStarted && (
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
              {isHost && waitingForPlayers ? (
                <HostWait message="Aún hay jugadores escuchando…" />
              ) : isHost ? (
                <button
                  type="button"
                  className="btn btn--white btn--lg start-vote round-action"
                  onClick={handleStartVoting}

                >
                  {display ? "ABRIR VOTACIÓN" : "VOTAR"}
                </button>
              ) : (
                <>
                  <HostWait action="inicie la votación" />
                  <p className="replay-help">{silent
                    ? 'Pídele al host que repita la canción que te perdiste.'
                    : 'Toca una portada para volver a escuchar la canción.'}</p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
