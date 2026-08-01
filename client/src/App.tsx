import { useState, useEffect, useRef } from 'react';
import { socket, SERVER_URL } from './socket';
import type { Room, Player, GameConfig, Round, Vote } from './types';
import AudioReactiveBackground from './background/AudioReactiveBackground';
import Header from './components/Header';
import Home from './screens/Home';
import EnterName from './screens/EnterName';
import Lobby from './screens/Lobby';
import GameModeSelect from './screens/GameModeSelect';
import MusicSetupSelect from './screens/MusicSetupSelect';
import GenreSelect from './screens/GenreSelect';
import ArtistSelect from './screens/ArtistSelect';
import YearSelect from './screens/YearSelect';
import DecadeSelect from './screens/DecadeSelect';
import VersusSelect from './screens/VersusSelect';
import GamePlay from './screens/GamePlay';
import VoteResults from './screens/VoteResults';
import GameFinished from './screens/GameFinished';
import LoadingScreen from './screens/LoadingScreen';
import WaitingForRound from './screens/WaitingForRound';

type Screen = 
  | 'home'
  | 'enter-name'
  | 'lobby'
  | 'game-mode-select'
  | 'music-setup-select'
  | 'genre-select'
  | 'artist-select'
  | 'year-select'
  | 'decade-select'
  | 'versus-select'
  | 'loading'
  | 'gameplay'
  | 'vote-results'
  | 'game-finished'
  | 'waiting-for-round';

function App() {
  const [currentScreen, setCurrentScreen] = useState<Screen>('home');
  const [screenHistory, setScreenHistory] = useState<Screen[]>(['home']);
  const [room, setRoom] = useState<Room | null>(null);
  const [playerName, setPlayerName] = useState('');
  const [playerAvatar, setPlayerAvatar] = useState(0);
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [gameConfig, setGameConfig] = useState<Partial<GameConfig>>({});
  const [currentRound, setCurrentRound] = useState<Round | null>(null);
  const [totalRounds, setTotalRounds] = useState(0);
  const [votes, setVotes] = useState<Vote[]>([]);
  const [loadingProgress, setLoadingProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [isConnected, setIsConnected] = useState(socket.connected);
  const isStartingGameRef = useRef(false);
  const waitingForRoomRef = useRef<number | null>(null);

  /**
   * Los listeners de socket se registran UNA sola vez (useEffect con []), así
   * que dentro de ellos `playerName` y compañía se quedaban congelados en su
   * valor inicial ('' y null). La reconexión automática emitía por tanto un
   * join-room con nombre vacío y nunca funcionaba. Con refs siempre leemos
   * el valor actual.
   */
  const pendingRoomIdRef = useRef<string | null>(null);
  const playerNameRef = useRef('');
  const playerAvatarRef = useRef(0);

  pendingRoomIdRef.current = pendingRoomId;
  playerNameRef.current = playerName;
  playerAvatarRef.current = playerAvatar;

  /**
   * "Centinela" en el historial del navegador.
   *
   * Mantenemos siempre una entrada extra para poder capturar el botón
   * "atrás" del navegador: al pulsarlo se consume esa entrada, nosotros
   * navegamos hacia atrás DENTRO del juego y volvemos a poner el centinela.
   * Sin esto, "atrás" sacaba al jugador de la web y lo echaba de la partida.
   */
  const sentinelArmedRef = useRef(false);

  const armSentinel = () => {
    if (!sentinelArmedRef.current) {
      window.history.pushState({ sokSentinel: true }, '');
      sentinelArmedRef.current = true;
    }
  };

  const navigateTo = (screen: Screen) => {
    setCurrentScreen(screen);
    setScreenHistory(prev => [...prev, screen]);
    armSentinel();
  };

  /**
   * Ir a resultados una sola vez por ronda.
   *
   * Puede dispararse por tres vías (el evento del servidor, el contador
   * local y el "han votado todos"). Sin este candado se apilaban entradas
   * duplicadas en el historial y el botón atrás se comportaba raro.
   */
  const roundEndedRef = useRef(false);

  const showVoteResults = () => {
    if (roundEndedRef.current) return;
    roundEndedRef.current = true;
    navigateTo('vote-results');
  };

  const goBack = () => {
    if (screenHistory.length > 1) {
      const newHistory = screenHistory.slice(0, -1);
      setScreenHistory(newHistory);
      setCurrentScreen(newHistory[newHistory.length - 1]);
    }
  };

  // Manejar salida del lobby
  const handleLobbyBack = () => {
    if (room) {
      socket.emit('leave-room', { roomId: room.id });
      setRoom(null);
      setGameConfig({});
      setCurrentRound(null);
      setVotes([]);
    }
    
    // Volver al inicio
    setCurrentScreen('home');
    setScreenHistory(['home']);
  };

  /**
   * Botón "atrás" del header durante una partida en curso (gameplay,
   * resultados, carga, espera, fin de partida): abandonar una sala en
   * marcha afecta al resto de jugadores, así que pedimos confirmación en
   * vez de salir directo con un solo toque accidental.
   */
  const confirmLeaveGame = () => setShowLeaveConfirm(true);
  const leaveGameConfirmed = () => {
    setShowLeaveConfirm(false);
    handleLobbyBack();
  };

  /**
   * Qué debe hacer el botón "atrás" del header según la pantalla actual.
   *
   * El header ahora se monta UNA sola vez aquí (ver el return de abajo) en
   * vez de dentro de cada pantalla: antes, cada pantalla lo declaraba por
   * su cuenta, así que React lo desmontaba y volvía a montar de cero en
   * cada navegación — se "adaptaba" pantalla a pantalla en vez de quedarse
   * fijo desde el primer render.
   */
  const getHeaderBack = (): (() => void) | undefined => {
    switch (currentScreen) {
      case 'home':
        return undefined;
      case 'lobby':
        return handleLobbyBack;
      case 'loading':
      case 'gameplay':
      case 'vote-results':
      case 'game-finished':
      case 'waiting-for-round':
        return confirmLeaveGame;
      default:
        return goBack;
    }
  };

  // Qué debe hacer "atrás" en la pantalla actual.
  // Devuelve true si consumimos el evento (no salimos de la web).
  const handleBrowserBack = (): boolean => {
    switch (currentScreen) {
      // En el inicio sí dejamos salir del sitio.
      case 'home':
        return false;

      // Salir del lobby implica abandonar la sala.
      case 'lobby':
        handleLobbyBack();
        return true;

      // Con la partida en marcha, "atrás" no debe echar al jugador.
      // Lo absorbemos sin hacer nada.
      case 'loading':
      case 'gameplay':
      case 'vote-results':
      case 'waiting-for-round':
      case 'game-finished':
        return true;

      // Pantallas de configuración: retroceder un paso.
      default:
        if (screenHistory.length > 1) {
          goBack();
          return true;
        }
        return false;
    }
  };

  // Ref para que el listener de popstate siempre vea el estado actual
  // (se registra una sola vez, pero currentScreen cambia constantemente).
  const backHandlerRef = useRef(handleBrowserBack);
  backHandlerRef.current = handleBrowserBack;

  /**
   * Estado de la conexión con el servidor.
   *
   * Sin esto, si el servidor no era alcanzable (típico al publicar solo el
   * cliente como sitio estático), pulsar "Continuar" no hacía absolutamente
   * nada y no había forma de saber por qué. Ahora se avisa.
   */
  useEffect(() => {
    const onConnect = () => {
      setIsConnected(true);
      setErrorMessage((prev) => (prev && prev.includes('servidor') ? null : prev));
    };
    const onDisconnect = () => setIsConnected(false);
    const onConnectError = () => setIsConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
    };
  }, []);

  /** Corta la espera de sala y avisa si el servidor no contesta. */
  const clearRoomWait = () => {
    if (waitingForRoomRef.current) {
      window.clearTimeout(waitingForRoomRef.current);
      waitingForRoomRef.current = null;
    }
  };

  const startRoomWait = () => {
    clearRoomWait();
    waitingForRoomRef.current = window.setTimeout(() => {
      setErrorMessage(
        `El servidor no responde (${SERVER_URL}). Comprueba que esté encendido y que ` +
          `la web esté publicada junto al servidor, no como sitio estático.`
      );
    }, 10000);
  };

  useEffect(() => {
    armSentinel();

    const onPopState = () => {
      // El navegador acaba de consumir nuestro centinela.
      sentinelArmedRef.current = false;

      if (backHandlerRef.current()) {
        // Lo gestionamos nosotros: rearmamos para el siguiente "atrás".
        armSentinel();
      }
      // Si no, dejamos que el navegador siga hacia atrás y salga.
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    socket.on('room-created', (newRoom: Room) => {
      clearRoomWait();
      setRoom(newRoom);
      setCurrentScreen('lobby');
    });

    socket.on('room-joined', (updatedRoom: Room) => {
      clearRoomWait();
      setRoom(updatedRoom);
      setCurrentScreen('lobby');
    });

    socket.on('player-joined', (updatedRoom: Room) => {
      setRoom(updatedRoom);
    });

    socket.on('player-left', ({ room, message }: { room: Room; message: string }) => {
      setRoom(room);
      console.log(message);
    });

    socket.on('host-transferred', ({ room, message }: { room: Room; message: string }) => {
      setRoom(room);
      console.log(message);
    });

    socket.on('player-disconnected', ({ room, message, canReconnect }: { room: Room; message: string; canReconnect: boolean }) => {
      setRoom(room);
      console.log(message, canReconnect ? '(puede reconectarse)' : '');
    });

    socket.on('player-reconnected', ({ room, message }: { room: Room; message: string }) => {
      setRoom(room);
      if (room.gameConfig) {
        setGameConfig(room.gameConfig);
      }
      console.log(message);
    });

    socket.on('room-rejoined', (updatedRoom: Room & { waitingPlayers?: string[] }) => {
      console.log('Room rejoined:', updatedRoom);
      setRoom(updatedRoom);
      if (updatedRoom.gameConfig) {
        setGameConfig(updatedRoom.gameConfig);
        console.log('GameConfig restored:', updatedRoom.gameConfig);
      }
      
      // Obtener la ID del socket actual para verificar si está esperando
      const currentPlayerId = socket.id || '';
      const isCurrentPlayerWaiting = (updatedRoom.waitingPlayers?.includes(currentPlayerId)) || false;
      
      if (updatedRoom.isGameStarted && updatedRoom.currentRound) {
        setCurrentRound(updatedRoom.currentRound);
        setTotalRounds(updatedRoom.totalRounds);
        
        // Si el jugador está esperando, mostrar pantalla de espera
        if (isCurrentPlayerWaiting) {
          console.log('Player is waiting for next round');
          setCurrentScreen('waiting-for-round');
        } else {
          setCurrentScreen('gameplay');
          console.log('Restored to gameplay mode, round:', updatedRoom.currentRound.roundNumber);
        }
      } else {
        // Si no hay ronda actual pero el juego empezó, mostrar pantalla de espera
        console.log('Game started but no current round - showing loading screen');
        setCurrentScreen('loading');
      }
    });

    socket.on('game-loading', ({ loadedYears, totalYears }: { loadedYears: number; totalYears: number }) => {
      setLoadingProgress({ loaded: loadedYears, total: totalYears });
      setCurrentScreen('loading');
    });

    socket.on('game-started', ({ round, totalRounds: total, currentYear, currentDecade, selectionType, mode }: { round: Round; totalRounds: number; currentYear?: number; currentDecade?: number; selectionType?: string; mode?: string }) => {
      console.log('Game started event received:', { mode, selectionType, roundNumber: round.roundNumber });
      setCurrentRound(round);
      setTotalRounds(total);
      if (currentYear !== undefined) {
        setGameConfig(prev => ({ ...prev, currentYear, mode: mode as any }));
      }
      if (currentDecade !== undefined) {
        setGameConfig(prev => ({ ...prev, currentDecade, mode: mode as any }));
      }
      if (selectionType !== undefined) {
        setGameConfig(prev => ({ ...prev, selectionType: selectionType as any, mode: mode as any }));
      }
      if (mode !== undefined) {
        setGameConfig(prev => ({ ...prev, mode: mode as any }));
      }
      roundEndedRef.current = false;
      setCurrentScreen('gameplay');
    });

    socket.on('game-error', ({ message }: { message: string }) => {
      isStartingGameRef.current = false;
      setLoadingProgress(null);
      setCurrentScreen('lobby');
      setErrorMessage(message);
    });

    socket.on('timer-started', () => {
      setCurrentRound((prev) => (prev ? { ...prev, timerStarted: true } : prev));
    });

    socket.on('timer-paused', ({ isPaused }: { isPaused: boolean }) => {
      setCurrentRound((prev) => (prev ? { ...prev, isPaused } : prev));
    });

    socket.on('vote-submitted', ({ votes: newVotes }: { votes: Vote[]; players: Player[] }) => {
      setVotes(newVotes);
    });

    socket.on('new-round', ({ round, totalRounds: total, currentYear, currentDecade, selectionType, mode }: { round: Round; totalRounds: number; currentYear?: number; currentDecade?: number; selectionType?: string; mode?: string }) => {
      setCurrentRound(round);
      setTotalRounds(total);
      if (currentYear !== undefined) {
        setGameConfig(prev => ({ ...prev, currentYear }));
      }
      if (currentDecade !== undefined) {
        setGameConfig(prev => ({ ...prev, currentDecade }));
      }
      if (selectionType !== undefined) {
        setGameConfig(prev => ({ ...prev, selectionType: selectionType as any }));
      }
      if (mode !== undefined) {
        setGameConfig(prev => ({ ...prev, mode: mode as any }));
      }
      setVotes([]);
      roundEndedRef.current = false; // nueva ronda: se puede volver a cerrar
      // Siempre mostrar gameplay en nueva ronda (el jugador ya no está esperando)
      setCurrentScreen('gameplay');
    });

    // El servidor decide cuándo acaba la ronda. Así ningún jugador se queda
    // colgado en la votación si perdió algún evento por el camino.
    socket.on('round-ended', () => {
      console.log('[App] round-ended recibido del servidor');
      showVoteResults();
    });

    socket.on('game-finished', () => {
      setCurrentScreen('game-finished');
    });

    socket.on('game-reset', (updatedRoom: Room) => {
      isStartingGameRef.current = false;
      setRoom(updatedRoom);
      setGameConfig({});
      setCurrentRound(null);
      setVotes([]);
      setCurrentScreen('lobby');
    });

    socket.on('error', ({ message, canReconnect }: { message: string; canReconnect?: boolean }) => {
      const roomId = pendingRoomIdRef.current;
      const name = playerNameRef.current;

      if (message === 'Hay una partida en curso. ¿Deseas reconectarte?' && canReconnect && roomId && name) {
        // Intentar reconectar automáticamente con el nombre guardado
        console.log('Intentando reconectar con nombre guardado:', name);
        socket.emit('join-room', { roomId, playerName: name, playerAvatar: playerAvatarRef.current });
      } else if (message.includes('Hay una partida en curso')) {
        setErrorMessage('Hay una partida en curso. ¿Deseas reconectarte?');
        setIsReconnecting(true);
      } else {
        clearRoomWait();
        setErrorMessage(message);
      }
    });

    return () => {
      socket.off('room-created');
      socket.off('room-joined');
      socket.off('player-joined');
      socket.off('player-left');
      socket.off('host-transferred');
      socket.off('player-disconnected');
      socket.off('player-reconnected');
      socket.off('room-rejoined');
      socket.off('game-loading');
      socket.off('game-started');
      socket.off('game-error');
      socket.off('timer-started');
      socket.off('timer-paused');
      socket.off('vote-submitted');
      socket.off('new-round');
      socket.off('round-ended');
      socket.off('game-finished');
      socket.off('game-reset');
      socket.off('error');
    };
  }, []);

  // Detectar parámetro ?room= en URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const roomIdFromUrl = params.get('room');
    if (roomIdFromUrl && roomIdFromUrl.length === 6) {
      setPendingRoomId(roomIdFromUrl);
      // No asumir reconexión - el servidor lo determinará
      setIsReconnecting(false);
      setCurrentScreen('enter-name');
      setScreenHistory(['home', 'enter-name']);
    }
  }, []);

  const isHost = room?.players.find(p => p.id === socket.id)?.isHost || false;

  const renderScreen = () => {
    switch (currentScreen) {
      case 'home':
        return <Home onAction={(action, roomId) => {
          if (action === 'create') {
            navigateTo('enter-name');
          } else {
            setPendingRoomId(roomId || null);
            navigateTo('enter-name');
          }
        }} />;

      case 'enter-name':
        return <EnterName
          isReconnect={isReconnecting}
          onSubmit={(name, avatar) => {
            setPlayerName(name);
            setPlayerAvatar(avatar);

            if (!socket.connected) {
              setErrorMessage(
                `No hay conexión con el servidor (${SERVER_URL}). ` +
                  `Comprueba tu red o que el servidor esté funcionando.`
              );
              return;
            }

            startRoomWait();
            // Siempre intentar unirse primero
            if (pendingRoomId) {
              socket.emit('join-room', { roomId: pendingRoomId, playerName: name, playerAvatar: avatar });
            } else {
              socket.emit('create-room', { playerName: name, playerAvatar: avatar });
            }
          }}
        />;

      case 'lobby':
        return <Lobby
          room={room!}
          isHost={isHost}
          onStartGame={() => navigateTo('game-mode-select')}
        />;

      case 'game-mode-select':
        return <GameModeSelect
          onSelect={(mode) => {
            setGameConfig({ ...gameConfig, mode });
            navigateTo('music-setup-select');
          }}
        />;

      case 'music-setup-select':
        return <MusicSetupSelect
          onSelectType={(type, songsPerRound, totalRounds, yearRange, decadeRange) => {
            const config = { 
              ...gameConfig, 
              selectionType: type,
              songsPerRound: songsPerRound || gameConfig.songsPerRound || 3,
              totalRounds: totalRounds || gameConfig.totalRounds || 10
            } as GameConfig;
            
            if (type === 'genre') {
              setGameConfig(config);
              navigateTo('genre-select');
            } else if (type === 'artist') {
              setGameConfig(config);
              navigateTo('artist-select');
            } else if (type === 'year') {
              const finalConfig = { 
                ...config, 
                yearRange,
                totalRounds: undefined // Dejar que calculateTotalRounds haga el cálculo
              } as GameConfig;
              setGameConfig(finalConfig);
              navigateTo('loading');
              socket.emit('start-game', { roomId: room!.id, config: finalConfig });
            } else if (type === 'decade') {
              const finalConfig = { 
                ...config, 
                decadeRange,
                totalRounds: undefined // Dejar que calculateTotalRounds haga el cálculo
              } as GameConfig;
              setGameConfig(finalConfig);
              navigateTo('loading');
              socket.emit('start-game', { roomId: room!.id, config: finalConfig });
            } else if (type === 'versus') {
              setGameConfig(config);
              navigateTo('versus-select');
            }
          }}
        />;

      case 'genre-select':
        return <GenreSelect
          onSelect={(genre) => {
            const config = { ...gameConfig, genre } as GameConfig;
            navigateTo('loading');
            socket.emit('start-game', { roomId: room!.id, config });
          }}
        />;

      case 'artist-select':
        return <ArtistSelect
          onSelect={(artist) => {
            const config = { ...gameConfig, artist } as GameConfig;
            navigateTo('loading');
            socket.emit('start-game', { roomId: room!.id, config });
          }}
        />;

      case 'year-select':
        return <YearSelect
          onSelect={(yearRange) => {
            const config = { ...gameConfig, yearRange } as GameConfig;
            navigateTo('loading');
            socket.emit('start-game', { roomId: room!.id, config });
          }}
        />;

      case 'decade-select':
        return <DecadeSelect
          onSelect={(decadeRange) => {
            const config = { ...gameConfig, decadeRange } as GameConfig;
            navigateTo('loading');
            socket.emit('start-game', { roomId: room!.id, config });
          }}
        />;

      case 'loading':
        return <LoadingScreen progress={loadingProgress} />;

      case 'versus-select':
        return <VersusSelect
          onSelect={(versusConfig) => {
            const config = { ...gameConfig, versusConfig } as GameConfig;
            navigateTo('loading');
            socket.emit('start-game', { roomId: room!.id, config });
          }}
        />;

      case 'gameplay':
        return <GamePlay
          round={currentRound!}
          totalRounds={totalRounds}
          roomId={room!.id}
          isHost={isHost}
          gameMode={gameConfig.mode!}
          selectionType={gameConfig.selectionType}
          currentYear={gameConfig.currentYear as number | undefined}
          currentDecade={gameConfig.currentDecade as number | undefined}
          onTimerEnd={showVoteResults}
        />;

      case 'vote-results':
        return <VoteResults
          round={currentRound!}
          players={room!.players}
          votes={votes}
          isHost={isHost}
          roomId={room!.id}
          totalRounds={totalRounds}
          onNextRound={() => socket.emit('next-round', { roomId: room!.id })}
          onEndGame={() => socket.emit('end-game', { roomId: room!.id })}
        />;

      case 'game-finished':
        return <GameFinished
          isHost={isHost}
          roomId={room!.id}
          onPlayAgain={() => socket.emit('reset-game', { roomId: room!.id })}
        />;

      case 'waiting-for-round':
        return <WaitingForRound
          roundNumber={currentRound?.roundNumber || 1}
          totalRounds={totalRounds}
        />;

      default:
        return <div>Error: pantalla no encontrada</div>;
    }
  };

  const headerBack = getHeaderBack();

  return (
    <>
      <AudioReactiveBackground />
      <Header onBack={headerBack} showBackButton={!!headerBack} />
      <div className="container">
        {/* Aviso permanente si no hay servidor: antes esto fallaba en silencio */}
        {!isConnected && (
          <div className="connection-banner" role="status">
            <span className="connection-banner__dot" aria-hidden="true" />
            Sin conexión con el servidor — reintentando…
          </div>
        )}

        {renderScreen()}

        {showLeaveConfirm && (
          <div className="modal-backdrop" role="presentation" onClick={() => setShowLeaveConfirm(false)}>
            <div
              className="modal modal--danger"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="leave-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 id="leave-modal-title" className="modal__title">¿Salir de la partida?</h3>
              <p className="modal__body">
                Abandonarás la sala. Si eres el host, el resto de jugadores podría quedarse sin partida.
              </p>
              <div className="btn-row">
                <button type="button" className="btn btn--secondary" onClick={() => setShowLeaveConfirm(false)}>
                  Cancelar
                </button>
                <button type="button" className="btn btn--kill" onClick={leaveGameConfirmed}>
                  Salir
                </button>
              </div>
            </div>
          </div>
        )}

        {errorMessage && (
          <div className="modal-backdrop" role="presentation" onClick={() => setErrorMessage(null)}>
            <div
              className="modal modal--danger"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="error-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 id="error-modal-title" className="modal__title">Error</h3>
              <p className="modal__body">{errorMessage}</p>
              <button type="button" className="btn btn--kill btn--block" onClick={() => setErrorMessage(null)}>
                Aceptar
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export default App;
