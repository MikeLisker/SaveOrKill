import { useState, useEffect, useRef } from 'react';
import { socket } from '../socket';
import SpotifyButton from '../components/SpotifyButton';
import { Music, Loader, Play, Pause, Heart, Skull, Check } from 'lucide-react';
import { registerAudioElement, syncShadowAnalysis } from '../background/audioSource';
import { setVisualMode, setCurrentSong } from '../background/visualState';
import type { Round, GameMode } from '../types';

// Duración del contador de votación (antes 10s, ahora 15s a petición).
const VOTING_SECONDS = 15;

interface GamePlayProps {
  round: Round;
  totalRounds: number;
  roomId: string;
  isHost: boolean;
  gameMode: GameMode;
  selectionType?: string;
  currentYear?: number;
  currentDecade?: number;
  onTimerEnd: () => void;
}

// Helper: Reproducir audio simple de 10 segundos
function createSimpleAudio(audioElement: HTMLAudioElement) {
  return {
    play: (onComplete?: () => void) => {
      // Respetar volumen y silencio elegidos en el header.
      // (Antes se forzaba muted = false en cada canción, así que el silencio
      //  se desactivaba solo al empezar la siguiente preview.)
      const savedVolume = parseInt(localStorage.getItem('musicVolume') ?? '100', 10);
      audioElement.volume = Number.isFinite(savedVolume)
        ? Math.min(1, Math.max(0, savedVolume / 100))
        : 1;
      audioElement.currentTime = 0;
      audioElement.muted = localStorage.getItem('musicMuted') === 'true';

      // Flag para asegurar que onComplete se llamara solo UNA VEZ
      let hasCompleted = false;
      let cancelled = false;

      // En móvil (sobre todo Android/Chrome) un `.play()` justo después de
      // cambiar `.src` a veces falla la primera vez porque el elemento
      // todavía está terminando de resetear el pipeline de decodificación
      // (releasing/reallocating el decoder). Un `.load()` explícito antes
      // fuerza ese reset de forma síncrona, y si el primer intento de
      // `.play()` aun así falla por eso, reintentamos una vez tras un
      // pequeño respiro — esto es lo que hacía que "a veces sí, a veces no"
      // sonara, sin que hubiera ningún log de error visible para el usuario.
      audioElement.load();

      const attemptPlay = (isRetry: boolean) => {
        const playPromise = audioElement.play();
        if (playPromise === undefined) return;
        playPromise
          .then(() => {
            console.log(`[Audio] Playing started successfully${isRetry ? ' (retry)' : ''}`);
          })
          .catch(err => {
            console.warn(`[Audio] Playback error${isRetry ? ' on retry' : ''} (will retry or use timeout):`, err.message);
            if (!isRetry && !cancelled) {
              setTimeout(() => {
                if (!cancelled) attemptPlay(true);
              }, 250);
            }
          });
      };
      attemptPlay(false);

      // Detener después de 10 segundos - SIEMPRE
      // Esto asegura que el preview avance aunque el audio falle
      const timeoutId = setTimeout(() => {
        audioElement.pause();
        audioElement.currentTime = 0;
        if (onComplete && !hasCompleted) {
          hasCompleted = true;
          console.log(`[Audio] Calling onComplete after 10s timeout`);
          onComplete();
        }
      }, 10000);

      return () => {
        cancelled = true;
        clearTimeout(timeoutId);
      };
    },

    stop: () => {
      audioElement.pause();
      audioElement.currentTime = 0;
      audioElement.volume = 0;
    }
  };
}

export default function GamePlay({ round, totalRounds, roomId, isHost, gameMode, selectionType, currentYear, currentDecade, onTimerEnd }: GamePlayProps) {
  const [selectedSong, setSelectedSong] = useState<string | null>(null);
  const [currentPreviewIndex, setCurrentPreviewIndex] = useState(round.roundNumber === 1 ? -1 : 0);
  const [previewsPlayed, setPreviewsPlayed] = useState(false);
  const [previewsStarted, setPreviewsStarted] = useState(false);
  const [timer, setTimer] = useState(VOTING_SECONDS);
  const [showingPreview, setShowingPreview] = useState(true);
  const [votingStarted, setVotingStarted] = useState(false);
  const [voteCounts, setVoteCounts] = useState<Record<string, number>>({});
  const [playingPreviewId, setPlayingPreviewId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const playbackCleanupRef = useRef<(() => void) | null>(null);

  // Registrar el <audio> en el analizador del fondo animado (ver
  // ../background/audioSource) para que reaccione a lo que esté sonando.
  useEffect(() => {
    registerAudioElement(audioRef.current);
    return () => registerAudioElement(null);
  }, []);

  // El fondo se tiñe de verde vivo al salvar y de rojo al eliminar; vuelve a
  // neutro al salir de la pantalla de juego.
  useEffect(() => {
    setVisualMode(gameMode === 'eliminate' ? 'eliminate' : 'save');
    return () => setVisualMode('idle');
  }, [gameMode]);

  // Limpiar playback cuando se desmonta el componente
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      if (playbackCleanupRef.current) {
        playbackCleanupRef.current();
      }
    };
  }, []);

  // Reiniciar estado cuando cambia de ronda
  useEffect(() => {
    // Limpiar el playback anterior
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (playbackCleanupRef.current) {
      playbackCleanupRef.current();
      playbackCleanupRef.current = null;
    }
    
    setSelectedSong(null);
    // Ronda 1: mostrar explicación (-1). Ronda 2+: esperar evento del servidor igual que ronda 1
    if (round.roundNumber === 1) {
      setCurrentPreviewIndex(-1);
      setPreviewsPlayed(false);
      setPreviewsStarted(false);
    } else {
      // Ronda 2+: preparar pero esperar evento del servidor
      setCurrentPreviewIndex(0);
      setPreviewsPlayed(false);
      setPreviewsStarted(false); // ← Esperar el evento, no autoplay
    }
    setShowingPreview(true);
    setVotingStarted(false);
    setTimer(VOTING_SECONDS);
    setVoteCounts({});
    setPlayingPreviewId(null);
  }, [round.roundNumber]);

  // Auto-play previews de 10 segundos
  useEffect(() => {
    let cleanupFn: (() => void) | undefined;

    if (previewsStarted && currentPreviewIndex >= 0 && currentPreviewIndex < round.songs.length && !previewsPlayed) {
      const song = round.songs[currentPreviewIndex];
      
      console.log(`[GamePlay PREVIEW] Index ${currentPreviewIndex}/${round.songs.length}: "${song.name}" by ${song.artist}`, {
        hasPreviewUrl: !!song.previewUrl,
        previewUrlLength: song.previewUrl?.length || 0,
        previewUrlValid: !!song.previewUrl && song.previewUrl.trim() !== ''
      });
      
      if (audioRef.current && song.previewUrl && song.previewUrl.trim() !== '') {
        console.log(`[GamePlay PREVIEW] ✓ PLAYING song ${currentPreviewIndex + 1}/${round.songs.length}: ${song.name}`);
        audioRef.current.src = song.previewUrl;
        setCurrentSong(song.id);
        syncShadowAnalysis(song.previewUrl);
        const audioHelper = createSimpleAudio(audioRef.current);
        cleanupFn = audioHelper.play(() => {
          console.log(`[GamePlay PREVIEW] ✓ FINISHED playing song ${currentPreviewIndex + 1}, moving to ${currentPreviewIndex + 2}`);
          setCurrentPreviewIndex(prev => prev + 1);
        });
      } else if (!song.previewUrl || song.previewUrl.trim() === '') {
        // Si no hay preview URL, saltar esta canción y pasar a la siguiente
        console.warn(`[GamePlay PREVIEW] ✗ SKIPPING song ${currentPreviewIndex + 1}/${round.songs.length} (${song.name}): NO PREVIEW URL`);
        setCurrentPreviewIndex(prev => prev + 1);
      } else {
        // Si no hay audioRef, saltar
        console.warn(`[GamePlay PREVIEW] ✗ SKIPPING song ${currentPreviewIndex + 1}/${round.songs.length}: NO AUDIO REF`);
        setCurrentPreviewIndex(prev => prev + 1);
      }
    } else if (previewsStarted && currentPreviewIndex >= round.songs.length && !previewsPlayed) {
      console.log(`[GamePlay PREVIEW] ✓ ALL PREVIEWS FINISHED - Total songs: ${round.songs.length}`);
      setShowingPreview(false);
      setPreviewsPlayed(true);
    }

    return () => {
      if (cleanupFn) cleanupFn();
    };
  }, [currentPreviewIndex, round.roundNumber, previewsPlayed, previewsStarted, round.songs]);

  // Timer countdown
  useEffect(() => {
    if (votingStarted && timer > 0) {
      const interval = setInterval(() => {
        setTimer(prev => prev - 1);
      }, 1000);

      return () => clearInterval(interval);
    }

    if (votingStarted && timer === 0) {
      onTimerEnd();
    }
  }, [votingStarted, timer, onTimerEnd]);

  // Escuchar cambios en votos desde el servidor
  useEffect(() => {
    const handleVoteUpdate = (data: any) => {
      const counts: Record<string, number> = {};
      round.songs.forEach(song => {
        counts[song.id] = data.votes.filter((v: any) => v.songId === song.id).length;
      });
      setVoteCounts(counts);

      // Calcular número de jugadores activos (excluyendo los que están esperando)
      const waitingCount = data.waitingPlayers?.length || 0;
      const activePlayers = data.players.length - waitingCount;
      
      // Si ya votaron todos los activos, cerrar ronda. Usamos >= porque el
      // número de jugadores puede bajar si alguien se desconecta tras votar,
      // y con == la ronda se quedaba colgada para siempre.
      // (El servidor también lo cierra por su cuenta; esto es un respaldo.)
      if (data.votes.length >= activePlayers && votingStarted && activePlayers > 0) {
        console.log(`[GamePlay] All active players voted! Votes: ${data.votes.length}, Active players: ${activePlayers}`);
        setTimeout(() => {
          onTimerEnd();
        }, 500);
      }
    };

    socket.on('vote-submitted', handleVoteUpdate);
    return () => {
      socket.off('vote-submitted', handleVoteUpdate);
    };
  }, [round.songs, votingStarted, onTimerEnd]);

  // Escuchar cuando el host comienza las previews
  useEffect(() => {
    const handlePreviewsStarted = () => {
      console.log('[GamePlay] Previews started event received, round:', round.roundNumber, 'songs:', round.songs.length);
      setPreviewsStarted(true);
      setCurrentPreviewIndex(0); // Pasar de -1 a 0 para comenzar la reproducción
    };

    const handleVotingStarted = () => {
      console.log('[GamePlay] Voting started event received');
      setVotingStarted(true);
    };

    socket.on('previews-started', handlePreviewsStarted);
    socket.on('voting-started', handleVotingStarted);
    return () => {
      socket.off('previews-started', handlePreviewsStarted);
      socket.off('voting-started', handleVotingStarted);
    };
  }, [round.roundNumber]);

  // Host: automáticamente emitir 'start-previews' en ronda 2+ (así todos están sincronizados)
  useEffect(() => {
    if (isHost && round.roundNumber > 1 && !previewsPlayed && !previewsStarted) {
      console.log('[GamePlay] Host auto-starting previews for round', round.roundNumber);
      socket.emit('start-previews', { roomId });
    }
  }, [isHost, round.roundNumber, previewsPlayed, previewsStarted, roomId]);

  const handleSongSelect = (songId: string) => {
    setSelectedSong(songId);
    socket.emit('submit-vote', { roomId, songId });
  };

  const handleReplayPreview = (song: any) => {
    console.log(`[GamePlay] handleReplayPreview called for song: ${song.name}, previewId: ${playingPreviewId}, songId: ${song.id}`);
    
    // Limpiar el playback anterior
    if (playbackCleanupRef.current) {
      playbackCleanupRef.current();
      playbackCleanupRef.current = null;
    }

    if (playingPreviewId === song.id) {
      // Detener reproducción actual
      console.log(`[GamePlay] Stopping playback for ${song.name}`);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      setPlayingPreviewId(null);
    } else {
      // Reproducir preview
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      
      if (audioRef.current && song.previewUrl && song.previewUrl.trim() !== '') {
        console.log(`[GamePlay] Starting preview for ${song.name}, URL: ${song.previewUrl.substring(0, 50)}...`);
        audioRef.current.src = song.previewUrl;
        setCurrentSong(song.id);
        syncShadowAnalysis(song.previewUrl);
        const audioHelper = createSimpleAudio(audioRef.current);
        const cleanup = audioHelper.play(() => {
          console.log(`[GamePlay] Preview finished for ${song.name}, clearing playingPreviewId`);
          setPlayingPreviewId(null);
        });
        playbackCleanupRef.current = cleanup;
        setPlayingPreviewId(song.id);
      } else {
        console.warn(`[GamePlay] Cannot replay preview for ${song.name}: ${!song.previewUrl ? 'no previewUrl' : 'empty previewUrl'}`);
      }
    }
  };

  const handleStartVoting = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayingPreviewId(null);
    socket.emit('start-voting', { roomId });
  };

  return (
    <>
      <audio ref={audioRef} style={{ display: 'none' }} />

      <h1 style={{
        marginTop: 'clamp(-0.5rem, -2vw, 0rem)',
        marginBottom: 'clamp(0.2rem, 0.8vw, 0.4rem)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.2rem',
        ...(previewsPlayed && !votingStarted ? {} : (gameMode === 'save'
          ? {
              color: 'var(--color-save)',
              textShadow: '0 0 20px rgba(139, 255, 98, 0.6), 0 0 40px rgba(139, 255, 98, 0.3)'
            }
          : {
              color: 'var(--color-eliminate)',
              textShadow: '0 0 20px rgba(250, 86, 73, 0.6), 0 0 40px rgba(250, 86, 73, 0.3)'
            }))
      }}>
        {previewsPlayed && !votingStarted ? 'Repite la canción que te perdiste' : (gameMode === 'save' ? 'SALVA UNA CANCIÓN' : 'ELIMINA UNA CANCIÓN')}
      </h1>
      <h2 style={{ marginBottom: 'clamp(0.3rem, 1.2vw, 0.7rem)' }}>
        {selectionType === 'year'
          ? `AÑO ${currentYear}`
          : selectionType === 'decade'
          ? `DÉCADA ${currentDecade}-${(currentDecade || 0) + 9}`
          : `RONDA ${round.roundNumber}/${totalRounds}`
        }
      </h2>

      {currentPreviewIndex === -1 && (
        <div style={{ textAlign: 'center', padding: 'clamp(0.6rem, 2vw, 1.5rem)' }}>
          <p style={{ fontSize: 'clamp(1.1rem, 2.6vh + 0.5vw, 1.8rem)', marginBottom: 'clamp(1rem, 1.5vw, 1.5rem)' }}>
            Escucharás <strong>{round.songs.length} canciones</strong> con previews de 10 segundos cada una
          </p>
          {isHost ? (
            <button
              type="button"
              className="btn btn--white btn--lg"
              onClick={() => socket.emit('start-previews', { roomId })}
              style={{ margin: '0 auto' }}
            >
              <Music size={20} /> Comenzar Previews
            </button>
          ) : (
            <div style={{ fontSize: 'clamp(0.75rem, 2vw, 0.95rem)', opacity: 0.7, textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.8rem' }}>
              <Loader size={20} color="var(--color-principal)" style={{ animation: 'spin 2s linear infinite', display: 'inline-flex' }} />
              Esperando a que el host comience las previews...
            </div>
          )}
        </div>
      )}

      {showingPreview && currentPreviewIndex >= 0 && currentPreviewIndex < round.songs.length && (
        <div style={{ textAlign: 'center', padding: 'clamp(0.3rem, 1vw, 0.5rem)' }}>
          <div className="loading" style={{ marginBottom: 'clamp(0.6rem, 1vw, 0.8rem)', fontSize: 'clamp(1rem, 4vw, 1.2rem)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'clamp(0.3rem, 1vw, 0.5rem)' }}>
            <Music size={24} /> Reproduciendo...
          </div>
          
          <img
            src={round.songs[currentPreviewIndex].albumArt}
            alt={`Carátula de ${round.songs[currentPreviewIndex].name}`}
            width={380}
            height={380}
            style={{
              width: 'clamp(140px, 34vh + 6vw, 400px)',
              aspectRatio: '1',
              height: 'auto',
              borderRadius: 'var(--radius-md)',
              objectFit: 'cover',
              margin: '0 auto var(--space-sm)',
              boxShadow: gameMode === 'eliminate'
                ? '0 20px 60px rgba(250, 86, 73, 0.4)'
                : '0 20px 60px rgba(139, 255, 98, 0.4)'
            }}
          />
          <h3 style={{ fontSize: 'clamp(1.15rem, 3vh + 0.6vw, 2rem)', textAlign: 'center', marginBottom: '0.1rem', overflowWrap: 'anywhere' }}>{round.songs[currentPreviewIndex].name}</h3>
          <p style={{ fontSize: 'clamp(1rem, 2.4vh + 0.5vw, 1.5rem)', opacity: 0.8, textAlign: 'center', overflowWrap: 'anywhere' }}>{round.songs[currentPreviewIndex].artist}</p>
        </div>
      )}

      {!showingPreview && (
        <>
          {votingStarted && (
            <div style={{ width: '100%', maxWidth: 'clamp(300px, 90vw, 600px)', margin: 'clamp(0.2rem, 0.5vw, 0.3rem) auto', padding: '0 clamp(0.3rem, 1vw, 0.5rem)' }}>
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

          <div style={{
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
              const isSelected = selectedSong === song.id;
              const isEliminate = gameMode === 'eliminate';
              const canVote = votingStarted && previewsPlayed;
              const accent = isEliminate ? 'var(--color-eliminate)' : 'var(--color-save)';

              return (
                <div
                  key={song.id}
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
                          {playingPreviewId === song.id ? (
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
              );
            })}
            </div>
          </div>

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
                <div style={{ fontSize: 'clamp(0.75rem, 2vw, 0.95rem)', opacity: 0.7 }}>
                  Esperando a que el host inicie la votación...
                </div>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
