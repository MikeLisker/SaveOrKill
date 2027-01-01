import Reactions from './components/Reactions';
import {rememberSelection,recentSelections} from './recentSelections';
import './catalogNotice.css';
import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react';
import ServerWait from './screens/ServerWait';
import { SERVER_URL, socket } from './socket';
import type { Room, GameConfig, Round, Vote } from './types';
const AudioReactiveBackground = lazy(() => import('./background/AudioReactiveBackground'));
import Header, { RoundHeading } from './components/Header';
import Home from './screens/Home';
import EnterName from './screens/EnterName';
import Lobby from './screens/Lobby';
import Configure from './screens/Configure';
import {setVisualMode} from './background/visualState';
import GamePlay from './screens/GamePlay';
import { primeAudio } from './previewAudio';
import VoteResults from './screens/VoteResults';
import GameFinished, { type Highlight, type GameStats } from './screens/GameFinished';
import RoomCode from './components/RoomCode';
import LoadingScreen from './screens/LoadingScreen';
import WaitingForRound from './screens/WaitingForRound';

type Screen = 
  | 'home'
  | 'enter-name'
  | 'lobby'
  | 'game-mode-select'
  | 'loading'
  | 'gameplay'
  | 'vote-results'
  | 'game-finished'
  | 'waiting-for-round';

interface RoundClock {
  roundNumber: number;
  previewElapsed: number | null;
  votingElapsed: number | null;
}
// El historial pertenece a esta entrada de la pestaña. La clave nunca viaja en el enlace.
const initialLobby = window.history.state?.sokLobby;
const seatKeys = new Map<string,string>();
function seatKey(roomId: string) {
  try { return seatKeys.get(roomId) ?? sessionStorage.getItem('seat-' + roomId) ?? undefined; }
  catch { return seatKeys.get(roomId); }
}

type Snapshot = Room & {stats?: GameStats; gameEnded?: boolean; highlight?: Highlight | null; results?: boolean; clock?: RoundClock};

function App() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [clock, setClock] = useState<{preview: number | null; voting: number | null}>({preview:null, voting:null});
  const screenRef = useRef<Screen>('home');
  const [currentScreen, setCurrentScreen] = useState<Screen>('home');
  screenRef.current = currentScreen;
  const [screenHistory, setScreenHistory] = useState<Screen[]>(['home']);
  const [room, setRoom] = useState<Room | null>(null);
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [gameConfig, setGameConfig] = useState<Partial<GameConfig>>({});
  const [setupStep,setSetupStep]=useState(0);
  const [setupMode,setSetupMode]=useState<GameConfig['mode']>('save');
  const [currentRound, setCurrentRound] = useState<Round | null>(null);
  const [totalRounds, setTotalRounds] = useState(0);
  const requestedRoom = useRef<string | null>(null);
  const [stats, setStats] = useState<GameStats>();
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [votes, setVotes] = useState<Vote[]>([]);
  const [finishingLoad,setFinishingLoad]=useState(false);
  const finishing=finishingLoad && currentScreen==='gameplay' && clock.preview===null;
  useEffect(()=>{
    if(!finishingLoad)return;
    if(!finishing){setFinishingLoad(false);return}
    const timeout=setTimeout(()=>setFinishingLoad(false),850);
    return ()=>clearTimeout(timeout);
  },[finishingLoad,finishing]);
  const [loadingProgress, setLoadingProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  useEffect(() => {
    const version = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src.match(/index-([\w-]+)\.js/)?.[1];
    if (!version) return;
    const check = () => {
      if (socket.connected && !document.hidden) socket.emit('check-client-version', version);
    };
    const notify = () => setUpdateAvailable(true);
    socket.on('client-update', notify);
    socket.on('connect', check);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      socket.off('client-update', notify);
      socket.off('connect', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  const [catalogNotice,setCatalogNotice]=useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [isConnected, setIsConnected] = useState(socket.connected);
  // Solo el primer acceso directo puede estar esperando el arranque de Render.
  const [startup, setStartup] = useState<'checking' | 'waiting' | 'done'>(() =>
    !socket.connected && !initialLobby && navigator.onLine &&
    !new URLSearchParams(window.location.search).has('room') &&
    new URL(SERVER_URL, window.location.href).hostname.endsWith('.onrender.com')
      ? 'checking' : 'done'
  );
  const starting = startup !== 'done';
  const directEntry = currentScreen === 'home' || (currentScreen === 'enter-name' && !pendingRoomId);
  useEffect(() => {
    if (!starting) return;
    if (!directEntry || socket.connected || !navigator.onLine || document.hidden) {
      setStartup('done');
      return;
    }

    // Si HTTP responde, una demora del socket por sí sola no indica arranque.
    const controller = new AbortController();
    const finish = () => {
      if (!controller.signal.aborted) setStartup('done');
    };
    const timer = window.setTimeout(() => {
      setStartup(prev => prev === 'checking' ? 'waiting' : prev);
    }, 2000);
    window.addEventListener('offline', finish);
    window.addEventListener('pagehide', finish);
    document.addEventListener('visibilitychange', finish);
    fetch(new URL('/health', SERVER_URL), {
      cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/json' },
    }).then(finish, finish);
    return () => {
      clearTimeout(timer);
      controller.abort();
      window.removeEventListener('offline', finish);
      window.removeEventListener('pagehide', finish);
      document.removeEventListener('visibilitychange', finish);
    };
  }, [starting, directEntry]);

  const [myId, setMyId] = useState(socket.id);
  const membership = useRef<{ roomId:string; playerId:string; playerName:string; playerAvatar:number } | null>(null);
  const rememberPlayer = (state: Room) => {
    const me = state.players.find(p => p.id === socket.id);
    if (me) setMyId(me.id);
    if (me) membership.current = {roomId:state.id, playerId:me.id, playerName:me.name, playerAvatar:me.avatar};
  };

  useEffect(() => {
    if (!room || !membership.current) return;
    const me = room.players.find(p => p.id === membership.current?.playerId);
    const lobby = currentScreen === 'lobby' && me?.isHost
      ? {...membership.current,playerAvatar:me.avatar} : null;
    window.history.replaceState({...window.history.state,sokLobby:lobby}, '');
  },[room,currentScreen]);

  const waitingForRoomRef = useRef<number | null>(null);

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
   * El servidor cierra la ronda y el contador local sirve de respaldo.
   */
  const roundEndedRef = useRef(true);

  const showVoteResults = useCallback(() => {
    if (roundEndedRef.current) return;
    roundEndedRef.current = true;
    setCurrentScreen('vote-results');
  }, []);

  const goBack = () => {
    if(currentScreen==='game-mode-select' && setupStep>0){setSetupStep(setupStep-1);return}
    if (screenHistory.length > 1) {
      const newHistory = screenHistory.slice(0, -1);
      setScreenHistory(newHistory);
      setCurrentScreen(newHistory[newHistory.length - 1]);
    }
  };

  // Manejar salida del lobby
  const handleLobbyBack = () => {
    window.history.replaceState({...window.history.state,sokLobby:null}, '');
    if (room) {
      socket.emit('leave-room', { roomId: room.id });
      setRoom(null);
      setGameConfig({});
      setCurrentRound(null);
      setVotes([]);
    }
    
    // Volver al inicio
    requestedRoom.current = null;
    membership.current = null;
    setPendingRoomId(null);
    setIsReconnecting(false);
    roundEndedRef.current = true;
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
      setStartup('done');
      setIsConnected(true);
      const previous = membership.current;
      if (previous && socket.id !== previous.playerId) {
        socket.emit('reconnect-room', { ...previous, key:seatKey(previous.roomId) });
      }
      setErrorMessage((prev) => (prev && prev.includes('servidor') ? null : prev));
    };
    const onDisconnect = () => setIsConnected(false);
    const onConnectError = () => setIsConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    setIsConnected(socket.connected);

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
      if (socket.connected) setErrorMessage('El servidor tardó demasiado en responder. Inténtalo de nuevo.');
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
    const saveSeat = ({roomId,key}: {roomId:string;key:string}) => {
      seatKeys.set(roomId,key);
      try { sessionStorage.setItem('seat-' + roomId,key); } catch { /* modo privado */ }
    };
    socket.on('seat', saveSeat);
    const enterLobby = (updatedRoom: Room) => {
      clearRoomWait();
      requestedRoom.current = null;
      setErrorMessage(null);
      rememberPlayer(updatedRoom);
      setRoom(updatedRoom);
      setCurrentScreen('lobby');
      setScreenHistory(['home','lobby']);
    };
    socket.on('room-created', enterLobby);
    socket.on('room-joined', enterLobby);
    socket.on('player-joined', setRoom);
    socket.on('avatar-changed', ({ roomId, playerId, avatar }: { roomId: string; playerId: string; avatar: number }) => {
      const me = membership.current;
      if (me?.roomId === roomId && me.playerId === playerId) me.playerAvatar = avatar;
      setRoom(prev => prev?.id === roomId ? {
        ...prev, players: prev.players.map(p => p.id === playerId ? { ...p, avatar } : p)
      } : prev);
    });
    const updatePlayers = ({ room }: { room: Room }) => {
      setRoom(room);
      if (screenRef.current === 'waiting-for-round' && room.players.some(p => p.id === socket.id && p.isHost)) {
        socket.emit('sync-round', {roomId:room.id});
      }
    };
    socket.on('player-left', updatePlayers);
    socket.on('host-transferred', updatePlayers);
    socket.on('player-disconnected', updatePlayers);
    socket.on('player-reconnected', updatePlayers);

    const updateClock = (value?: RoundClock) => {
      const now = Date.now();
      setClock({
        preview: value?.previewElapsed == null ? null : now - value.previewElapsed,
        voting: value?.votingElapsed == null ? null : now - value.votingElapsed,
      });
    };
    // Los listeners están montados antes de recibir la primera ronda.
    socket.on('previews-started', updateClock);
    socket.on('voting-started', updateClock);

    const restore = (state: Snapshot) => {
      if (membership.current?.roomId !== state.id && requestedRoom.current !== state.id) return;
      if (!state.players.some(player => player.id === socket.id)) return;
      requestedRoom.current = null;
      setErrorMessage(null);
      setIsReconnecting(false);
      setStats(state.stats);
      clearRoomWait();
      rememberPlayer(state);
      setRoom(state);
      const round = state.currentRound;
      const config = state.gameConfig;
      const offset = (round?.roundNumber ?? 1) - 1;
      setGameConfig({ ...config,
        currentYear: config?.yearRange ? config.yearRange.start + offset : undefined,
        currentDecade: config?.decadeRange ? config.decadeRange.start + 10 * offset : undefined
      });
      setCurrentRound(round);
      setTotalRounds(state.totalRounds);
      setHighlight(state.highlight ?? null);
      setVotes(round?.votes ?? []);
      updateClock(state.clock);
      const waiting = state.waitingPlayers?.includes(socket.id ?? '');
      roundEndedRef.current = !!waiting || !!state.results || !!state.gameEnded;
      if (state.gameEnded) setCurrentScreen('game-finished');
      else if (!round) setCurrentScreen('loading');
      else if (waiting) setCurrentScreen('waiting-for-round');
      else if (state.results) setCurrentScreen('vote-results');
      else setCurrentScreen('gameplay');
    };
    socket.on('room-rejoined', restore);
    socket.on('round-snapshot', restore);
    let syncTimer: number | undefined;
    const sync = () => {
      window.clearTimeout(syncTimer);
      if (document.hidden) return;
      syncTimer = window.setTimeout(() => {
        const id = membership.current?.roomId;
        if (id && screenRef.current === 'lobby') {
          if (!socket.connected) { socket.connect(); return; }
          const previous = socket.id;
          socket.timeout(5000).emit('lobby-ping', (error:Error|null) => {
            if (error && !document.hidden && socket.connected && socket.id === previous &&
                screenRef.current === 'lobby' && membership.current?.roomId === id) {
              socket.disconnect().connect();
            }
          });
        }
        if (id && socket.connected && ['gameplay','vote-results','waiting-for-round','loading'].includes(screenRef.current)) {
          socket.emit('sync-round', {roomId:id});
        }
      }, 60);
    };
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pageshow', sync);
    window.addEventListener('focus', sync);

    let noticeTimer:number|undefined;
    socket.on('round-limit',setTotalRounds);
    socket.on('catalog-notice',(message:string)=>{
      window.clearTimeout(noticeTimer);
      setCatalogNotice(message);
      noticeTimer=window.setTimeout(()=>setCatalogNotice(''),4500);
    });
    socket.on('game-loading', ({ loadedYears, totalYears, mode }: { mode?:GameConfig['mode']; loadedYears: number; totalYears: number }) => {
      if(mode)setGameConfig(prev=>prev.mode===mode?prev:{...prev,mode});
      setLoadingProgress({ loaded: loadedYears, total: totalYears });
      setCurrentScreen('loading');
    });

    const receiveRound = ({ memory, round, clock, totalRounds: total, currentYear, currentDecade, selectionType, mode }: {
      memory?:[string,string[]][]; round: Round; clock: RoundClock; totalRounds: number; currentYear?: number | null; currentDecade?: number | null;
      selectionType: GameConfig['selectionType']; mode: GameConfig['mode'];
    }) => {
      if(memory)rememberSelection(memory,round.roundNumber===1||selectionType==='year'||selectionType==='decade');
      setCatalogNotice('');
      updateClock(clock);
      setCurrentRound(round);
      setTotalRounds(total);
      setFinishingLoad(round.roundNumber===1 && clock?.previewElapsed==null);
      setLoadingProgress(null);
      setGameConfig(prev => ({ ...prev, currentYear: currentYear ?? undefined,
        currentDecade: currentDecade ?? undefined, selectionType, mode }));
      setVotes(round.votes);
      roundEndedRef.current = false;
      setCurrentScreen('gameplay');
    };
    socket.on('game-started', receiveRound);
    socket.on('new-round', receiveRound);

    socket.on('game-error', ({ message }: { message: string }) => {
      setLoadingProgress(null);
      setCurrentScreen('lobby');
      setScreenHistory(['home','lobby']);
      setErrorMessage(message);
    });

    socket.on('timer-started', () => {
      setCurrentRound((prev) => (prev ? { ...prev, timerStarted: true } : prev));
    });

    socket.on('timer-paused', ({ isPaused }: { isPaused: boolean }) => {
      setCurrentRound((prev) => (prev ? { ...prev, isPaused } : prev));
    });

    socket.on('vote-submitted', ({ votes: newVotes }: { votes: Vote[] }) => {
      setVotes(newVotes);
    });

    socket.on('round-ended', (cover?:string) => {
      if(cover && /^https:\/\/[^/]+\.dzcdn\.net\//i.test(cover)){
        const next=new Image();
        next.src=cover;
        void next.decode?.().catch(()=>{});
      }
      // Abrir la conexión al CDN sin adelantar la reproducción.
      if(cover && !document.querySelector('link[data-preview-host]')){
        const hint=document.createElement('link');
        hint.rel='preconnect';
        hint.href='https://cdnt-preview.dzcdn.net';
        hint.dataset.previewHost='true';
        document.head.appendChild(hint);
      }
      showVoteResults();
    });

    socket.on('game-finished', (result?: Highlight | null, summary?: GameStats) => {
      setStats(summary);
      setHighlight(result ?? null);
      roundEndedRef.current = true;
      setCurrentScreen('game-finished');
    });

    socket.on('game-reset', (updatedRoom: Room) => {
      enterLobby(updatedRoom);
      setStats(undefined);
      setHighlight(null);
      setGameConfig({});
      setCurrentRound(null);
      setVotes([]);
    });

    socket.on('error', ({ message, canReconnect }: { message: string; canReconnect?: boolean }) => {
      clearRoomWait();
      if (membership.current && membership.current.playerId !== socket.id) {
        membership.current = null;
        window.history.replaceState({...window.history.state,sokLobby:null}, '');
        setRoom(null);
        setCurrentScreen('home');
        setScreenHistory(['home']);
      }
      if (canReconnect) setIsReconnecting(true);
      setErrorMessage(message);
    });

    return () => {
      clearRoomWait();
      socket.off('room-created');
      socket.off('room-joined');
      socket.off('player-joined');
      socket.off('avatar-changed');
      socket.off('player-left');
      socket.off('host-transferred');
      socket.off('player-disconnected');
      socket.off('player-reconnected');
      socket.off('seat', saveSeat);
      socket.off('room-rejoined', restore);
      socket.off('round-snapshot', restore);
      socket.off('previews-started', updateClock);
      socket.off('voting-started', updateClock);
      window.clearTimeout(syncTimer);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('pageshow', sync);
      socket.off('round-limit',setTotalRounds);
      socket.off('catalog-notice');
      window.clearTimeout(noticeTimer);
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
    if (initialLobby && seatKey(initialLobby.roomId)) {
      if (!membership.current) {
        membership.current = initialLobby;
        if (socket.connected) socket.emit('reconnect-room', {...initialLobby,key:seatKey(initialLobby.roomId)});
      }
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const roomIdFromUrl = params.get('room');
    if (roomIdFromUrl && roomIdFromUrl.length === 6) {
      setPendingRoomId(roomIdFromUrl);
      // No asumir reconexión - el servidor lo determinará
      setIsReconnecting(!!seatKey(roomIdFromUrl));
      setCurrentScreen('enter-name');
      setScreenHistory(['home', 'enter-name']);
    }
  }, []);

  const isHost = room?.players.find(p => p.id === socket.id)?.isHost || false;

  const renderScreen = () => {
    switch (currentScreen) {
      case 'home':
        return <Home onAction={(action, roomId) => {
          setIsReconnecting(!!roomId && !!seatKey(roomId));
          if (action === 'create') {
            setPendingRoomId(null);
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
            if (!socket.connected) {
              setErrorMessage("Aún no hay conexión con el servidor. Inténtalo de nuevo en unos segundos.");
              socket.connect();
              return;
            }

            primeAudio(audioRef.current);
            startRoomWait();
            requestedRoom.current = pendingRoomId;
            if (pendingRoomId) {
              socket.emit(isReconnecting ? 'reconnect-room' : 'join-room', { key:seatKey(pendingRoomId), roomId: pendingRoomId, playerName: name, playerAvatar: avatar });
            } else {
              socket.emit('create-room', { playerName: name, playerAvatar: avatar });
            }
          }}
        />;

      case 'lobby':
        return <Lobby
          myId={myId}
          room={room!}
          isHost={isHost}
          onStartGame={() => {setSetupStep(0);setSetupMode('save');navigateTo('game-mode-select')}}
        />;

      case 'game-mode-select':
        return <Configure step={setupStep} setStep={setSetupStep} mode={setupMode} setMode={setSetupMode}
          start={config=>{
            setGameConfig(config);
            setLoadingProgress(null);
            navigateTo('loading');
            socket.emit('start-game',{roomId:room!.id,config,recent:recentSelections(config)});
          }}/>;
      case 'loading':
        return <LoadingScreen mode={gameConfig.mode} progress={loadingProgress} />;

      case 'gameplay':
        return <GamePlay key={currentRound!.roundNumber}
          audioRef={audioRef} clock={clock}
          round={currentRound!}
          totalRounds={totalRounds}
          period={gameConfig.selectionType === 'year' && gameConfig.currentYear
            ? 'Año ' + gameConfig.currentYear
            : gameConfig.selectionType === 'decade' && gameConfig.currentDecade
              ? 'Década ' + gameConfig.currentDecade + '–' + (gameConfig.currentDecade + 9)
              : undefined}
          roomId={room!.id}
          isHost={isHost}
          gameMode={gameConfig.mode!}
          selectionType={gameConfig.selectionType}
          votes={votes}
          onTimerEnd={showVoteResults}
        />;

      case 'vote-results':
        return <VoteResults
          mode={gameConfig.mode!}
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
          stats={stats}
          highlight={highlight}
          isHost={isHost}
          round={currentRound}
          mode={gameConfig.mode}
          playerCount={room!.players.length}
          onPlayAgain={() => socket.emit('reset-game', { roomId: room!.id })}
        />;

      case 'waiting-for-round':
        return <WaitingForRound year={currentRound?.yearLabel}
          roundNumber={currentRound?.roundNumber || 1}
          totalRounds={totalRounds}
        />;

      default:
        return <div>Error: pantalla no encontrada</div>;
    }
  };

  const headerBack = getHeaderBack();
  const loading=currentScreen==='loading'||finishing;
  const tinted=loading||currentScreen==='gameplay'||currentScreen==='vote-results';
  useEffect(()=>{
    if(!tinted||!gameConfig.mode)return;
    setVisualMode(gameConfig.mode);
    return ()=>setVisualMode('idle');
  },[tinted,gameConfig.mode]);

  return (
    <>
      <Suspense fallback={null}><AudioReactiveBackground /></Suspense>
      <audio ref={audioRef} hidden preload="auto" />
      {directEntry && startup === "waiting" && !isConnected && <ServerWait />}
      <Header onBack={headerBack} showBackButton={!!headerBack}>
        {currentScreen==='game-mode-select' && (setupStep===0
          ? <h1 className="round-heading"><span className="brand-rule"><img src="/Logo/Logo Save or Kill.svg" alt="Save or Kill" /></span></h1>
          : <RoundHeading mode={setupMode}/>)}
        {tinted && gameConfig.mode &&
          <RoundHeading mode={gameConfig.mode}/>}
      </Header>
      {room && catalogNotice && <div className="catalog-notice" role="status">{catalogNotice}</div>}
      {room && <RoomCode key={room.id} code={room.id} mode={gameConfig.mode}/>}
      {room && currentRound && clock.preview!==null &&
        ['gameplay','vote-results','game-finished'].includes(currentScreen) &&
        <Reactions players={room.players} roomId={room.id} roundNumber={currentRound.roundNumber} screen={currentScreen}/>}
      <div className="container" data-screen={finishing?'loading':currentScreen} data-finishing={finishing} data-intro={!finishing && currentScreen==='gameplay' && clock.preview===null} key={finishing?'loading':currentScreen}>
        {updateAvailable && isConnected && ['home','enter-name','lobby','game-finished'].includes(currentScreen) && (
          <button type="button" className="btn btn--primary" onClick={() => {
            const url = new URL(location.href);
            if (room) url.searchParams.set('room', room.id);
            url.searchParams.set('v', String(Date.now()));
            location.replace(url.href);
          }}>Nueva versión · Actualizar</button>
        )}
        {finishing?<LoadingScreen mode={gameConfig.mode} progress={{loaded:1,total:1}}/>:renderScreen()}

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
