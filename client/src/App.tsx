import Reactions from './components/Reactions';
import {rememberSelection,recentSelections} from './recentSelections';
import GameDialog from './components/GameDialog';
import PreviewBars from './components/PreviewBars';
import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react';
import ServerWait from './screens/ServerWait';
import { SERVER_URL, socket } from './socket';
import type { Room, GameConfig, Round, Vote } from './types';
const AudioReactiveBackground = lazy(() => import('./background/AudioReactiveBackground'));
import Header, { RoundHeading } from './components/Header';
import Home from './screens/Home';
import EnterName from './screens/EnterName';
import Lobby from './screens/Lobby';
import Configure, {type SetupDraft} from './screens/Configure';
import {setVisualMode} from './background/visualState';
import GamePlay from './screens/GamePlay';
import { primeAudio } from './previewAudio';
import VoteResults from './screens/VoteResults';
import GameFinished, { type Highlight, type GameStats } from './screens/GameFinished';
import RoomCode from './components/RoomCode';
import LoadingScreen from './screens/LoadingScreen';
import HostChoice from './screens/HostChoice';
import WaitingForRound from './screens/WaitingForRound';

type Screen = 
  | 'home'
  | 'host-choice'
  | 'enter-name'
  | 'lobby'
  | 'game-mode-select'
  | 'loading'
  | 'gameplay'
  | 'vote-results'
  | 'game-finished'
  | 'waiting-for-round';

interface RoundClock {
  previewId?: number;
  roundNumber: number;
  previewElapsed: number | null;
  votingElapsed: number | null;
}
// El historial pertenece a esta entrada de la pestaña. La clave nunca viaja en el enlace.
const initialLobby = window.history.state?.sokLobby;
const initialSetup: SetupDraft | undefined = window.history.state?.sokSetup;
const seatKeys = new Map<string,string>();
function seatKey(roomId: string) {
  try { return seatKeys.get(roomId) ?? sessionStorage.getItem('seat-' + roomId) ?? undefined; }
  catch { return seatKeys.get(roomId); }
}

type Snapshot = Room & {stats?: GameStats; gameEnded?: boolean; highlight?: Highlight | null; results?: boolean; clock?: RoundClock};

// La pantalla controla la sala, pero nunca se incorpora a la lista de votantes.
function participant(room:Room, id?:string) {
  if (id && room.displayId===id) return {id,name:'Pantalla principal',isHost:true,avatar:0};
  return room.players.find(p=>p.id===id);
}

function App() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [clock, setClock] = useState<{previewId?:number; preview: number | null; voting: number | null}>({preview:null, voting:null});
  const screenRef = useRef<Screen>('home');
  const [currentScreen, setCurrentScreen] = useState<Screen>('home');
  screenRef.current = currentScreen;
  const [screenHistory, setScreenHistory] = useState<Screen[]>(['home']);
  const [room, setRoom] = useState<Room | null>(null);
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [gameConfig, setGameConfig] = useState<Partial<GameConfig>>({});
  const [displayChoice,setDisplayChoice]=useState(false);
  const [playTitle, setPlayTitle] = useState('Escucha las canciones');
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
  const [connectionNotice, setConnectionNotice] = useState(0);
  useEffect(() => {
    if (!connectionNotice) return;
    const timer = window.setTimeout(() => setConnectionNotice(0), 5500);
    return () => window.clearTimeout(timer);
  }, [connectionNotice]);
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

  const [draft, saveDraft] = useState<SetupDraft>();
  const [recovering, setRecovering] = useState(() => !!initialLobby && !!seatKey(initialLobby.roomId));
  const [showRecovery, setShowRecovery] = useState(false);
  useEffect(() => {
    if (!recovering) return;
    const timer = window.setTimeout(() => setShowRecovery(true), 1000);
    return () => { clearTimeout(timer); setShowRecovery(false); };
  }, [recovering]);

  // Si el transporte vuelve pero la sala no contesta, repetir la identificación.
  useEffect(() => {
    if (!recovering || !isConnected) return;
    const timer = window.setTimeout(() => {
      if (membership.current && socket.connected && membership.current.playerId !== socket.id) {
        socket.disconnect().connect();
      }
    }, 10000);
    return () => clearTimeout(timer);
  }, [recovering, isConnected]);

  const [myId, setMyId] = useState(socket.id);
  const membership = useRef<{ roomId:string; playerId:string; playerName:string; playerAvatar:number } | null>(null);
  const rememberPlayer = (state: Room) => {
    const me = participant(state,socket.id);
    if (me) { setMyId(me.id); setRecovering(false); }
    if (me) membership.current = {roomId:state.id, playerId:me.id, playerName:me.name, playerAvatar:me.avatar};
  };

  useEffect(() => {
    if (!room || !membership.current) return;
    const me = participant(room,membership.current?.playerId);
    if (!me) return;
    const configuring = currentScreen === 'game-mode-select' && me.isHost;
    const active = ['gameplay','vote-results','waiting-for-round','game-finished','loading'].includes(currentScreen);
    const seat = active || configuring || (currentScreen === 'lobby' && me.isHost)
      ? {...membership.current,playerAvatar:me.avatar} : null;
    window.history.replaceState({...window.history.state,sokLobby:seat,sokSetup:configuring ? draft : null}, '');
  },[room,currentScreen,draft]);

  const waitingForRoomRef = useRef<number | null>(null);

  /**
   * "Centinela" en el historial del navegador.
   *
   * Mantenemos siempre una entrada extra para poder capturar el botón
   * "atrás" del navegador: al pulsarlo se consume esa entrada, nosotros
   * navegamos hacia atrás DENTRO del juego y volvemos a poner el centinela.
   * Sin esto, "atrás" sacaba al jugador de la web y lo echaba de la partida.
   */
  const sentinelArmedRef = useRef(!!window.history.state?.sokSentinel);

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
    setRecovering(false);
    saveDraft(undefined);
    window.history.replaceState({...window.history.state,sokLobby:null,sokSetup:null}, '');
    if (room) {
      socket.emit('leave-room', { roomId: room.id });
      setRoom(null);
      setGameConfig({});
      setCurrentRound(null);
      setVotes([]);
    }
    
    const returnToChoice = currentScreen==='lobby' && room?.displayId===myId && !!myId;
    requestedRoom.current = null;
    membership.current = null;
    setPendingRoomId(null);
    setIsReconnecting(false);
    roundEndedRef.current = true;
    setDisplayChoice(returnToChoice);
    setCurrentScreen(returnToChoice ? 'host-choice' : 'home');
    setScreenHistory(returnToChoice ? ['home','host-choice'] : ['home']);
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
  const display = !!room?.displayId && room.displayId===myId;
  const getHeaderBack = (): (() => void) | undefined => {
    switch (currentScreen) {
      case 'home':
        return undefined;
      case 'lobby':
        return display && room?.players.length ? confirmLeaveGame : handleLobbyBack;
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
    if (recovering) return true;
    switch (currentScreen) {
      // En el inicio sí dejamos salir del sitio.
      case 'home':
        return false;

      // Salir del lobby implica abandonar la sala.
      case 'lobby':
        if (display && room?.players.length) confirmLeaveGame();
        else handleLobbyBack();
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
      setConnectionNotice(0);
    };
    const onDisconnect = () => {
      setIsConnected(false);
      if (membership.current) setRecovering(true);
    };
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
      const sameRoom = membership.current?.roomId === updatedRoom.id;
      const host = participant(updatedRoom,socket.id)?.isHost;
      clearRoomWait();
      requestedRoom.current = null;
      setErrorMessage(null);
      rememberPlayer(updatedRoom);
      setRoom(updatedRoom);
      if (sameRoom && host) {
        if (screenRef.current === 'game-mode-select') return;
        if (screenRef.current === 'home' && initialSetup && initialLobby?.roomId === updatedRoom.id) {
          saveDraft(initialSetup);
          setSetupStep(initialSetup.step);
          setSetupMode(initialSetup.mode);
          setCurrentScreen('game-mode-select');
          setScreenHistory(['home','lobby','game-mode-select']);
          return;
        }
      }
      saveDraft(undefined);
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
        previewId: value?.previewId,
        preview: value?.previewElapsed == null ? null : now - value.previewElapsed,
        voting: value?.votingElapsed == null ? null : now - value.votingElapsed,
      });
    };
    // Los listeners están montados antes de recibir la primera ronda.
    socket.on('display-clip', (clip:Room['displayClip']) => {
      setRoom(prev=>prev?.displayId ? {...prev,displayClip:clip} : prev);
    });
    socket.on('display-paused',()=>{
      setRoom(prev=>prev && {...prev,displayPaused:true});
    });
    socket.on('display-resumed',({id,clock}:{id:string;clock?:RoundClock})=>{
      setRoom(prev=>prev && {...prev,displayId:id,displayPaused:false});
      if(clock) updateClock(clock);
    });
    socket.on('display-closed',(reason?:string)=>{
      if(!membership.current) return;
      membership.current=null;
      setRecovering(false);
      setRoom(null);
      setCurrentRound(null);
      setShowLeaveConfirm(false);
      setGameConfig({});
      setVotes([]);
      setCurrentScreen('home');
      setScreenHistory(['home']);
      window.history.replaceState({...window.history.state,sokLobby:null,sokSetup:null},'');
      setErrorMessage(reason || 'La pantalla principal cerró la sala.');
    });
    socket.on('previews-started', updateClock);
    socket.on('voting-started', updateClock);

    const restore = (state: Snapshot) => {
      if (membership.current?.roomId !== state.id && requestedRoom.current !== state.id) return;
      if (!participant(state,socket.id)) return;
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
        if (id && ['lobby','game-mode-select'].includes(screenRef.current)) {
          if (!socket.connected) { socket.connect(); return; }
          const previous = socket.id;
          socket.timeout(5000).emit('lobby-ping', (error:Error|null) => {
            if (error && !document.hidden && socket.connected && socket.id === previous &&
                ['lobby','game-mode-select'].includes(screenRef.current) && membership.current?.roomId === id) {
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
      setRoom(prev=>prev?.displayId ? {...prev,displayClip:undefined} : prev);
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
      setCatalogNotice('');
      if (participant(updatedRoom, socket.id)?.isHost) {
        saveDraft(undefined);
        setSetupStep(0);
        setSetupMode('save');
        setScreenHistory(['home','lobby','game-mode-select']);
        setCurrentScreen('game-mode-select');
      }
      setStats(undefined);
      setHighlight(null);
      setGameConfig({});
      setCurrentRound(null);
      setVotes([]);
    });

    socket.on('error', ({ message, canReconnect }: { message: string; canReconnect?: boolean }) => {
      clearRoomWait();
      if (membership.current && membership.current.playerId !== socket.id) {
        setRecovering(false);
        membership.current = null;
        window.history.replaceState({...window.history.state,sokLobby:null,sokSetup:null}, '');
        setRoom(null);
        setCurrentScreen('home');
        setScreenHistory(['home']);
      }
      if (canReconnect) setIsReconnecting(true);
      setErrorMessage(message);
    });

    return () => {
      clearRoomWait();
      socket.off('display-clip');
      socket.off('display-paused');
      socket.off('display-resumed');
      socket.off('display-closed');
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

  const silent = !!room?.displayId && !display;
  const isHost = display || !!room?.players.find(p => p.id === socket.id)?.isHost;

  const renderScreen = () => {
    if (recovering && currentScreen === 'home') return null;
    switch (currentScreen) {
      case 'home':
        return <Home onAction={(action, roomId) => {
          setIsReconnecting(!!roomId && !!seatKey(roomId));
          if (action === 'create') {
            setPendingRoomId(null);
            setDisplayChoice(false);
            navigateTo('host-choice');
          } else {
            setPendingRoomId(roomId || null);
            navigateTo('enter-name');
          }
        }} />;

      case 'host-choice':
        return <HostChoice display={displayChoice} setDisplay={setDisplayChoice} onSelect={principal=>{
          if (!principal) return navigateTo('enter-name');
          if (!socket.connected) {
            socket.connect();
            setConnectionNotice(Date.now());
            return;
          }
          primeAudio(audioRef.current);
          startRoomWait();
          socket.emit('create-room',{display:true});
        }}/>;
      case 'enter-name':
        return <EnterName
          isReconnect={isReconnecting}
          onSubmit={(name, avatar) => {
            if (!socket.connected) {
              setConnectionNotice(Date.now());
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
          onStartGame={() => {saveDraft(undefined);setSetupStep(0);setSetupMode('save');navigateTo('game-mode-select')}}
        />;

      case 'game-mode-select':
        return <Configure draft={draft} saveDraft={saveDraft} step={setupStep} setStep={setSetupStep} mode={setupMode} setMode={setSetupMode}
          start={config=>{
            if (recovering || !socket.connected) return;
            if (display && !room?.players.length) {
              setErrorMessage('Espera a que se una al menos un jugador.');
              return;
            }
            setGameConfig(config);
            setLoadingProgress(null);
            navigateTo('loading');
            socket.emit('start-game',{roomId:room!.id,config,recent:recentSelections(config)});
          }}/>;
      case 'loading':
        return <LoadingScreen mode={gameConfig.mode} progress={loadingProgress} />;

      case 'gameplay':
        if (room?.displayPaused) return null;
        return <GamePlay key={currentRound!.roundNumber}
          multiplayer={room!.players.length > 1} audioRef={audioRef} clock={clock} onTitleChange={setPlayTitle}
          display={display} silent={silent} displayClip={room?.displayClip}
          interrupted={display && recovering}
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
        return <VoteResults display={display}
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
        return <GameFinished display={display}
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

  const headerBack = recovering ? undefined : getHeaderBack();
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
      {recovering && showRecovery && <ServerWait reconnecting />}
      {room?.displayPaused && !recovering && <ServerWait waitingDisplay />}
      <Header showVolume={!silent} onBack={headerBack} showBackButton={!!headerBack}>
        {(currentScreen==='host-choice' || currentScreen==='game-mode-select') &&
          <h1 className="round-heading"><span className="brand-rule"><img src="/Logo/Logo Save or Kill.svg" alt="Save or Kill" /></span></h1>}
        {currentScreen==='game-finished' &&
          <h1 className="round-heading final-title"><span>¡Juego terminado!</span></h1>}
        {tinted && gameConfig.mode &&
          <RoundHeading mode={gameConfig.mode} title={loading ? undefined : currentScreen==='vote-results' ? 'Resultados' : playTitle}/>}
      </Header>
      {!!connectionNotice && !isConnected && !room && (
        <div className="catalog-notice connection-notice" role="status">
          <span className="wait-wave"><PreviewBars/><PreviewBars/></span>
          Sin conexión. Reintentando…
        </div>
      )}
      {room && catalogNotice && <div className="catalog-notice round-notice" data-mode={gameConfig.mode} role="status">{catalogNotice}</div>}
      {updateAvailable && isConnected && !catalogNotice && ['home','enter-name','lobby','game-finished'].includes(currentScreen) && (
        <div className="catalog-notice update-notice">
          Nueva versión
          <button type="button" onClick={() => {
            const url = new URL(location.href);
            if (room) url.searchParams.set('room', room.id);
            url.searchParams.set('v', String(Date.now()));
            location.replace(url.href);
          }}>Actualizar</button>
        </div>
      )}
      {room && <RoomCode key={room.id} code={room.id} mode={gameConfig.mode}/>}
      {room && currentRound && clock.preview!==null &&
        ['gameplay','vote-results','game-finished'].includes(currentScreen) &&
        <Reactions watchOnly={display} players={room.players} roomId={room.id} roundNumber={currentRound.roundNumber} screen={currentScreen}/>}
      <div className="container" data-screen={finishing?'loading':currentScreen} data-finishing={finishing} data-intro={!finishing && currentScreen==='gameplay' && clock.preview===null} key={finishing?'loading':currentScreen}>
        {finishing?<LoadingScreen mode={gameConfig.mode} progress={{loaded:1,total:1}}/>:renderScreen()}

      </div>
      {showLeaveConfirm && !errorMessage && (
        <GameDialog kind="danger" title="¿Salir de la partida?" onClose={() => setShowLeaveConfirm(false)}>
          <p>{display ? 'Si sales, la sala se cerrará para todos.' :
            isHost ? 'Si sales, los demás jugadores podrían quedarse sin partida.' : 'Vas a salir de esta sala.'}</p>
          <div className="game-actions">
            <button type="button" onClick={() => setShowLeaveConfirm(false)}>Cancelar</button>
            <button type="button" className="danger-action" onClick={leaveGameConfirmed}>Salir</button>
          </div>
        </GameDialog>
      )}
      {errorMessage && (
        <GameDialog kind="danger" title="Algo salió mal" onClose={() => setErrorMessage(null)}>
          <p>{errorMessage}</p>
          <button type="button" className="danger-action" onClick={() => setErrorMessage(null)}>Aceptar</button>
        </GameDialog>
      )}
    </>
  );
}

export default App;
