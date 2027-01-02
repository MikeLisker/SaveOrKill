import {canVote, previewsDone} from './previewGate.js';
import {reactionGate} from './reactions.js';
// Carga server/.env antes que nada: sin esto, SPOTIFY_CLIENT_ID/SECRET
// nunca llegaban a process.env aunque el archivo existiera.
import 'dotenv/config';
import {resumeSelections} from './artistMode.js';
import {roundMemory,nextArt,clearPlan,pendingRound} from './musicEngine.js';
import { prepareStory, prepareEditions } from './summary.js';
import { randomUUID } from 'node:crypto';
import { versusOrder, gameStats, recordTime, restoreVoter, countRound, finishHighlight, highlights, resetHighlight } from './highlight.js';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import * as path from 'path';
import * as fs from 'fs';
import { fileURLToPath } from 'url';
import * as gameManager from './gameManager.js';
import type { GameConfig, Room, Round } from './types.js';
import * as deezer from './deezer.js';
import * as spotify from './spotify.js';

// Función para serializar Room (remover Maps y Sets que no se pueden enviar por socket.io)
function serializeRoom(room: Room) {
  return {
    id: room.id,
    displayId:room.displayId, displayPaused:room.displayPaused, displayClip:room.displayClip,
    players: room.players,
    gameConfig: room.gameConfig,
    currentRound: room.currentRound,
    totalRounds: room.totalRounds,
    isGameStarted: room.isGameStarted,
    createdAt: room.createdAt,
    waitingPlayers: room.waitingPlayers ? Array.from(room.waitingPlayers) : [],
  };
}

const app = express();
const httpServer = createServer(app);

const currentDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Localiza el build del cliente.
 *
 * Cada hosting arranca el proceso desde un sitio distinto (raíz del repo,
 * carpeta server/, dentro de Docker...). Antes se asumía siempre
 * `cwd()/client/dist`, así que en Render —donde el startCommand hace
 * `cd server`— el servidor no encontraba la web y devolvía
 * "Client build not found". Probamos las ubicaciones habituales.
 */
function resolveClientBuildPath(): string {
  const candidates = [
    path.join(process.cwd(), 'client', 'dist'),         // arranque desde la raíz del repo
    path.join(process.cwd(), '..', 'client', 'dist'),   // arranque desde server/
    path.join(currentDir, '..', 'client', 'dist'),      // Docker: /app/dist -> /app/client/dist
    path.join(currentDir, '..', '..', 'client', 'dist'),// server/dist -> repo/client/dist
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return candidates[0];
}

const clientBuildPath = resolveClientBuildPath();

// Log startup info
console.log('=== Server Starting ===');
console.log('CWD:', process.cwd());
console.log('Client Build Path:', clientBuildPath);
console.log('Client Build exists:', fs.existsSync(clientBuildPath));
console.log('Index.html exists:', fs.existsSync(path.join(clientBuildPath, 'index.html')));

// CORS configuration for Railway and development
const corsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    const allowedOrigins = [
      'https://save-or-eliminate.vercel.app',
      'http://localhost:3000',
      'http://localhost:5173',
      'http://localhost:5174',
      'http://192.168.1.50:5173',
      'http://192.168.1.50:3001',
      'http://192.168.0.15:5173',
      'http://192.168.0.15:3001',
      'http://26.255.231.234:5173',
      'http://26.255.231.234:3001',
    ];
    
    // In production (Railway), allow the same origin
    if (process.env.NODE_ENV === 'production') {
      callback(null, true);
    } else if (
      !origin ||
      allowedOrigins.includes(origin) ||
      // En desarrollo, cualquier puerto de localhost / red local:
      // Vite cambia de puerto solo si el 5173 está ocupado.
      /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+):\d+$/.test(origin)
    ) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  methods: ['GET', 'POST'],
  credentials: true,
};

const io = new Server(httpServer, {
  cors: corsOptions,
  transports: ['websocket', 'polling'],
});

app.use(cors(corsOptions));
app.use(express.json());
app.use(express.static(clientBuildPath, {
  setHeaders(res, file) {
    if (file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-store');
  }
}));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Devuelve el enlace de Spotify de una canción (título + artista).
// Siempre responde 200 con una URL usable: enlace directo al track si se
// encuentra, o enlace de búsqueda en Spotify como respaldo.
app.get('/api/spotify-link', async (req, res) => {
  const name = typeof req.query.name === 'string' ? req.query.name : '';
  const artist = typeof req.query.artist === 'string' ? req.query.artist : '';
  // ISRC de la grabación: hace que la búsqueda en Spotify sea exacta.
  const isrc = typeof req.query.isrc === 'string' ? req.query.isrc : undefined;

  if (!name) {
    return res.status(400).json({ error: 'Falta el parámetro "name"' });
  }

  try {
    const result = await spotify.findTrackUrl(name, artist, isrc);
    res.json(result);
  } catch (error) {
    console.error('[API] /api/spotify-link falló:', (error as any)?.message);
    res.json({
      url: `https://open.spotify.com/search/${encodeURIComponent(`${name} ${artist}`.trim())}`,
      exact: false,
    });
  }
});

// SPA fallback: serve index.html for non-API routes
app.get('*', (_req, res) => {
  const indexPath = path.join(clientBuildPath, 'index.html');
  
  // Check if index.html exists
  if (!fs.existsSync(indexPath)) {
    console.error('[SPA] index.html not found at:', indexPath);
    return res.status(404).send('Client build not found. Please ensure client/dist/index.html exists.');
  }
  
  res.sendFile(indexPath, (err) => {
    if (err) {
      console.error('[SPA] Error serving index.html:', err.message);
      res.status(500).send('Error loading page');
    }
  });
});

/**
 * Temporizadores de ronda por sala.
 *
 * Antes, el paso de "votando" a "resultados" lo decidía cada cliente por su
 * cuenta con su propio contador. Si a alguien no le llegaba el evento
 * `voting-started` (reconexión, bajón de red...) se quedaba colgado en la
 * pantalla de votación mientras el resto avanzaba. Ahora el fin de ronda lo
 * anuncia el servidor a toda la sala, así nadie se queda atrás.
 */
const roundTimers = new Map<string, NodeJS.Timeout>();

/** Duración de la votación en el cliente (15s) + margen de red. */
const VOTING_MS = 15500;

function clearRoundTimer(roomId: string) {
  const timer = roundTimers.get(roomId);
  if (timer) {
    clearTimeout(timer);
    roundTimers.delete(roomId);
  }
}

/**
 * Resuelve en segundo plano los enlaces de Spotify de las canciones de una
 * ronda. No bloquea nada: solo deja la caché caliente para que, cuando el
 * jugador pulse el botón, la URL exacta ya esté lista y no se abra el
 * buscador por llegar tarde.
 */
function preloadSpotifyLinks(songs: Array<{ name: string; artist: string; isrc?: string }>) {
  for (const song of songs) {
    spotify
      .findTrackUrl(song.name, song.artist, song.isrc)
      .catch(() => undefined);
  }
}

function endRound(roomId: string) {
  if (!roundTimers.has(roomId)) return; // ya se cerró esta ronda
  clearRoundTimer(roomId);
  const room = gameManager.getRoom(roomId);
  if (room?.currentRound) {
    finished.add(room.currentRound);
    countRound(room);
  }
  console.log(`[round] Fin de ronda en sala ${roomId}`);
  io.to(roomId).emit('round-ended',room?nextArt(room):undefined);
}

const advancing = new WeakSet<Room>();
// El reloj pertenece a la ronda. Enviamos duraciones y no fechas absolutas
// para que los celulares con la hora desajustada también queden sincronizados.
const previewStart = new WeakMap<Round, number>();
const votingStart = new WeakMap<Round, number>();
function roundClock(round: Round) {
  const now = Date.now();
  const preview = previewStart.get(round);
  const voting = votingStart.get(round);
  return {
    roundNumber: round.roundNumber,
    previewId: preview,
    previewElapsed: preview === undefined ? null : now - preview,
    votingElapsed: voting === undefined ? null : now - voting,
  };
}
const finished = new WeakSet<Round>();


function sendRound(room: Room, round: Round, event: 'game-started' | 'new-round') {
  const config = room.gameConfig!;
  room.displayClip = undefined;
  const offset = round.roundNumber - 1;
  gameManager.clearWaitingPlayers(room.id);
  preloadSpotifyLinks(round.songs);
  void prepareEditions(room,round,versusOrder.get(round));
  // Primera ronda manual. Las siguientes arrancan en el mismo mensaje.
  if (offset > 0) previewStart.set(round, Date.now());
  io.to(room.id).emit(event, {
    memory:roundMemory(room,round.roundNumber),
    clock: roundClock(round),
    round, totalRounds: room.totalRounds, mode: config.mode, selectionType: config.selectionType,
    currentYear: config.selectionType === 'year' && config.yearRange ? config.yearRange.start + offset : null,
    currentDecade: config.selectionType === 'decade' && config.decadeRange ? config.decadeRange.start + offset * 10 : null
  });
}

// El voto de quien se fue sigue en resultados, pero no sustituye al de quien sigue jugando.
function checkVotes(room: Room) {
  const round = room.currentRound;
  const timer = roundTimers.get(room.id);
  if (!round || !timer) return;
  const active = room.players.filter(p => !room.waitingPlayers?.has(p.id));
  if (active.length && active.every(p => round.votes.some(v => v.playerId === p.id))) {
    setTimeout(() => {
      if (roundTimers.get(room.id) === timer) endRound(room.id);
    }, 600);
  }
}

// Una clave privada por pestaña permite recuperar la conexión antes de
// que el servidor detecte el cierre del socket anterior.
const hostReservations = new WeakMap<Room,NodeJS.Timeout>();
const HOST_GRACE_MS = 3 * 60 * 1000;
const seats = new WeakMap<Room, Map<string, string>>();
const displayBreak = new WeakMap<Room,{at:number;timer:NodeJS.Timeout}>();
function closeDisplay(room:Room) {
  clearTimeout(displayBreak.get(room)?.timer);
  displayBreak.delete(room);
  clearRoundTimer(room.id);
  io.to(room.id).emit('display-closed');
  io.in(room.id).socketsLeave(room.id);
  gameManager.closeDisplay(room);
}
function pauseDisplay(room:Room) {
  if (displayBreak.has(room)) return;
  room.displayPaused = true;
  clearRoundTimer(room.id);
  const timer=setTimeout(()=>{
    if (gameManager.getRoom(room.id)===room && room.displayPaused) closeDisplay(room);
  },HOST_GRACE_MS).unref();
  displayBreak.set(room,{at:Date.now(),timer});
  io.to(room.id).emit('display-paused');
}
function resumeDisplay(room:Room) {
  const pause=displayBreak.get(room);
  const round=room.currentRound;
  if (pause) {
    clearTimeout(pause.timer);
    displayBreak.delete(room);
    room.displayPaused=false;
    if (round && !finished.has(round) && !highlights.has(room)) {
      const now=Date.now();
      for (const starts of [previewStart,votingStart]) {
        const start=starts.get(round);
        if (start!==undefined) starts.set(round,start+now-Math.max(start,pause.at));
      }
      const vote=votingStart.get(round);
      if (vote!==undefined) {
        roundTimers.set(room.id,setTimeout(()=>endRound(room.id),Math.max(0,VOTING_MS-(now-vote))));
        checkVotes(room);
      }
    }
  }
  io.to(room.id).emit('display-resumed',{id:room.displayId,clock:round && roundClock(round)});
}
io.on('connection', (socket) => {
  let ownDisplay: Room | undefined;
  function assignSeat(room: Room, previous?: string) {
    const keys = seats.get(room) ?? new Map<string,string>();
    const key = (previous && keys.get(previous)) || keys.get(socket.id) || randomUUID();
    if (previous) keys.delete(previous);
    keys.set(socket.id, key);
    seats.set(room, keys);
    socket.emit('seat', {roomId: room.id, key});
  }
  function hosted(roomId: string) {
    const room = gameManager.getRoom(roomId);
    return room && (room.displayId ? room.displayId===socket.id && !room.displayPaused :
      room.players.some(p => p.id === socket.id && p.isHost)) ? room : undefined;
  }
  // El HTML puede cambiar aunque el proceso del servidor siga activo.
  socket.on('check-client-version', async (version: string) => {
    if (typeof version !== 'string' || !version) return;
    try {
      const html = await fs.promises.readFile(path.join(clientBuildPath,'index.html'),'utf8');
      const latest = html.match(/src="[^"]*\/index-([\w-]+)\.js"/)?.[1];
      if (latest && version !== latest) socket.emit('client-update', latest);
    } catch { /* En desarrollo Vite sirve el HTML por separado. */ }
  });
  console.log('User connected:', socket.id);

  socket.on('create-room', ({ playerName, playerAvatar, display }) => {
    if (ownDisplay && ownDisplay.displayId===socket.id && gameManager.getRoom(ownDisplay.id)===ownDisplay) return;
    ownDisplay=undefined;
    const room = gameManager.createRoom(playerName, socket.id, playerAvatar, display===true);
    if(room.displayId) ownDisplay=room;
    socket.join(room.id);
    assignSeat(room);
    socket.emit('room-created', serializeRoom(room));
    console.log(`Room created: ${room.id} by ${playerName}`);
  });

  type Join = {roomId: string; playerName: string; playerAvatar: number; playerId?: string; key?: string};
  function join({roomId, playerName, playerAvatar, key, playerId}: Join) {
    const room = gameManager.getRoom(roomId);
    if (!room) {
      socket.emit('error', {message: 'La sala no fue encontrada'});
      return;
    }
    if (typeof playerName !== 'string' || !playerName.trim()) return socket.emit('error', {message:'Escribe tu nombre.'});
    const keys = seats.get(room);
    const knownId = key && Array.from(keys ?? []).find(([,value]) => value === key)?.[0];
    if (room.displayId && knownId===room.displayId && playerId===knownId) {
      const old=room.displayId;
      if (old!==socket.id) {
        const previousDisplay=io.sockets.sockets.get(old);
        previousDisplay?.leave(roomId);
        previousDisplay?.emit('display-closed','La pantalla principal se abrió en otra pestaña.');
      }
      room.displayId=socket.id;
      ownDisplay=room;
      assignSeat(room,old);
      resumeDisplay(room);
      socket.join(roomId);
      const round=room.currentRound;
      if(!room.isGameStarted) socket.emit('room-joined',serializeRoom(room));
      else socket.emit('room-rejoined',{...serializeRoom(room),clock:round && roundClock(round),
        gameEnded:highlights.has(room),highlight:highlights.get(room),stats:highlights.has(room)?gameStats(room):undefined,
        results:!!round && finished.has(round),host:true});
      return;
    }
    if (ownDisplay && ownDisplay.displayId!==socket.id) ownDisplay=undefined;
    if (ownDisplay || (room.displayId && knownId===room.displayId)) {
      socket.emit('error',{message:'La pantalla principal ya está conectada. Usa otro dispositivo para jugar.'});
      return;
    }
    // Una pestaña duplicada puede copiar sessionStorage. Solo una reconexión
    // automática con el id y la clave correctos puede relevar un socket vivo.
    const active = room.players.find(p => p.id === socket.id ||
      (p.id === knownId && (playerId === knownId || !io.sockets.sockets.has(p.id))));
    if (active?.isHost) {
      clearTimeout(hostReservations.get(room));
      hostReservations.delete(room);
    }
    if (active && !room.isGameStarted) {
      const previous = active.id;
      if (previous !== socket.id) io.sockets.sockets.get(previous)?.leave(roomId);
      active.id = socket.id;
      assignSeat(room, previous);
      socket.join(roomId);
      socket.emit('room-joined', serializeRoom(room));
      socket.to(roomId).emit('player-joined', serializeRoom(room));
      return;
    }
    if (room.isGameStarted) {
      const absent = room.disconnectedPlayers;
      const previous = active?.id ?? (knownId && absent?.has(knownId) ? knownId : undefined);
      if (!active && room.players.length >= gameManager.MAX_PLAYERS) {
        socket.emit('error', {message: 'La sala está llena. El máximo es de ' + gameManager.MAX_PLAYERS + ' jugadores.'});
        return;
      }
      // Conserva los asientos desconectados mientras quede capacidad.
      if (!previous && absent && room.players.length + absent.size >= gameManager.MAX_PLAYERS) {
        const oldest = absent.keys().next().value;
        if (oldest) {
          absent.delete(oldest);
          keys?.delete(oldest);
        }
      }
      const name = playerName.trim();
      if (active) {
        if (active.id !== socket.id) io.sockets.sockets.get(active.id)?.leave(roomId);
        active.id = socket.id;
        active.name = name;
        active.avatar = playerAvatar;
      } else {
        if (previous) absent?.delete(previous);
        room.players.push({id:socket.id, name, avatar:playerAvatar,
          isHost: !room.displayId && !room.players.some(p => p.isHost)});
      }
      const isHost = room.players.some(p => p.id === socket.id && p.isHost);
      assignSeat(room, previous);
      if (previous) {
        restoreVoter(room, previous, socket.id);
        room.waitingPlayers?.delete(previous);
      }
      socket.join(roomId);
      const round = room.currentRound;
      if (round && !isHost && !(previous && finished.has(round)) && !highlights.has(room)) gameManager.addWaitingPlayer(roomId, socket.id);
      if (round && previous) {
        for (const vote of round.votes) if (vote.playerId === previous) vote.playerId = socket.id;
      }
      const state = serializeRoom(room);
      socket.emit('room-rejoined', {
        ...state, clock: round && roundClock(round), gameEnded: highlights.has(room), highlight: highlights.get(room), stats: highlights.has(room) ? gameStats(room) : undefined,
        results: !!round && finished.has(round), host: isHost
      });
      if (previous) socket.to(roomId).emit('player-reconnected', {room:state, message:name + ' se ha reconectado'});
      else socket.to(roomId).emit('player-joined', state);
      return;
    }
    // Partida no activa: unirse normalmente
    const joinedRoom = gameManager.joinRoom(roomId, playerName, socket.id, playerAvatar);
    if (joinedRoom) {
      assignSeat(joinedRoom);
      socket.join(roomId);
      socket.emit('room-joined', serializeRoom(joinedRoom));
      socket.to(roomId).emit('player-joined', serializeRoom(joinedRoom));
      console.log(`${playerName} joined room ${roomId}`);
    } else {
      socket.emit('error', { message: 'La sala no fue encontrada o está llena' });
    }
  }
  socket.on('join-room', join);
  socket.on('reconnect-room', join);
  socket.on('lobby-ping', (ack:unknown) => {
    if (typeof ack === 'function') ack();
  });

  socket.on('start-game', async ({ roomId, config, recent }: { roomId: string; config: GameConfig; recent?:unknown }) => {
    const room = hosted(roomId);
    if (!room || room.isGameStarted || advancing.has(room)) return;
    if(!room.players.length) {
      socket.emit('game-error',{message:'Espera a que se una al menos un jugador.'});
      return;
    }
    resumeSelections(room,recent);
    resetHighlight(room);
    void prepareStory(room, config, () => {
      if (highlights.has(room) && gameManager.getRoom(roomId) === room) {
        io.to(roomId).emit('game-finished', highlights.get(room), gameStats(room));
      }
    });
    advancing.add(room);
    try {
      io.to(roomId).emit('game-loading', { mode:config.mode, loadedYears: 0, totalYears: 1 });
      const success = await gameManager.startGame(roomId, config,(loadedYears,totalYears)=>{
        io.to(roomId).emit('game-loading',{mode:config.mode,loadedYears,totalYears});
      },()=>{
        io.to(roomId).emit('round-limit',room.totalRounds);
        io.to(roomId).emit('catalog-notice',room.catalogNotice);
      });
      const round = success ? await gameManager.generateRound(roomId) : null;
      if (gameManager.getRoom(roomId) !== room) return;
      if (round) {
        if(room.catalogNotice){
          io.to(roomId).emit('catalog-notice',room.catalogNotice);
          await new Promise(resolve=>setTimeout(resolve,3200));
          if(gameManager.getRoom(roomId)!==room || room.currentRound!==round)return;
        }
        sendRound(room, round, 'game-started');
      } else {
        gameManager.resetGame(roomId);
        const message = config.selectionType === 'artist'
          ? 'No se pudieron cargar suficientes canciones del artista. Intenta de nuevo o elige menos canciones por ronda.'
          : 'No se pudieron cargar suficientes canciones. Intenta de nuevo.';
        io.to(roomId).emit('game-error', { message });
      }
    } finally {
      advancing.delete(room);
    }
  });

  socket.on('start-timer', ({ roomId }) => {
    const room = hosted(roomId);
    if (!room || !canVote(room)) return;
    gameManager.startTimer(roomId);
    io.to(roomId).emit('timer-started');
  });

  socket.on('sync-round', ({roomId}) => {
    const room = gameManager.getRoom(roomId);
    const round = room?.currentRound;
    if (!room || !round || (room.displayId!==socket.id && !room.players.some(p => p.id === socket.id))) return;
    socket.emit('round-snapshot', {
      ...serializeRoom(room), clock: roundClock(round),
      gameEnded: highlights.has(room), highlight: highlights.get(room), stats: highlights.has(room) ? gameStats(room) : undefined, results: finished.has(round)
    });
  });

  const allowReaction=reactionGate();
  socket.on('display-clip',({roomId,index,position,roundNumber}={})=>{
    const room=hosted(roomId);
    const round=room?.currentRound;
    if(!room?.displayId || !round || round.roundNumber!==roundNumber || !previewStart.has(round)
       || votingStart.has(round) || !Number.isInteger(index) || index<0 || index>round.songs.length
       || !Number.isFinite(position) || position<0 || position>60000) return;
    const changed=room.displayClip?.index!==index;
    room.displayClip={index,position,roundNumber};
    if(changed) socket.to(room.id).emit('display-clip',room.displayClip);
  });

  socket.on('reaction',message=>{
    if(typeof message?.roomId!=='string'||!socket.rooms.has(message.roomId))return;
    const room=gameManager.getRoom(message.roomId);
    const round=room?.currentRound;
    if(!room||!round||room.displayPaused||room.displayId===socket.id)return;
    const event=allowReaction(room,socket.id,message,previewStart.get(round));
    if(event)io.to(room.id).volatile.emit('reaction',event);
  });

  socket.on('start-previews', ({ roomId }) => {
    const round = hosted(roomId)?.currentRound;
    if (!round || previewStart.has(round) || round.timerStarted) return;
    previewStart.set(round, Date.now());
    console.log(`[start-previews] Host starting previews in room ${roomId}`);
    io.to(roomId).emit('previews-started', roundClock(round));
  });

  socket.on('previews-done', ({roomId, previewId} = {}, ack) => {
    const room = gameManager.getRoom(roomId);
    const round = room?.currentRound;
    if (!room || !round || typeof ack !== 'function' || typeof previewId !== 'number' ||
        previewStart.get(round) !== previewId || votingStart.has(round) || finished.has(round)) return;
    if (!previewsDone(room,socket.id)) return;
    ack(canVote(room));
  });

  socket.on('start-voting', ({ roomId, previewId }) => {
    const room = hosted(roomId);
    const round = room?.currentRound;
    if (!room || !round || !previewStart.has(round) || previewStart.get(round) !== previewId ||
        !canVote(room) || roundTimers.has(roomId) || finished.has(round)) return;
    console.log(`[start-voting] Host starting voting in room ${roomId}`);
    gameManager.startTimer(roomId);
    votingStart.set(round, Date.now());
    io.to(roomId).emit('voting-started', roundClock(round));

    // El servidor cierra la ronda pase lo que pase con los clientes.
    clearRoundTimer(roomId);
    roundTimers.set(roomId, setTimeout(() => endRound(roomId), VOTING_MS));
  });

  socket.on('toggle-pause', ({ roomId }) => {
    if (!hosted(roomId)) return;
    gameManager.togglePause(roomId);
    const room = gameManager.getRoom(roomId);
    io.to(roomId).emit('timer-paused', { isPaused: room?.currentRound?.isPaused });
  });

  socket.on('submit-vote', ({ roomId, songId }) => {
    if (gameManager.getRoom(roomId)?.displayId===socket.id || !roundTimers.has(roomId) || !gameManager.submitVote(roomId, socket.id, songId)) return;
    const room = gameManager.getRoom(roomId)!;
    const opened = votingStart.get(room.currentRound!);
    if (opened !== undefined) recordTime(room, socket.id, Date.now() - opened);
    io.to(roomId).emit('vote-submitted', { votes: room.currentRound!.votes,
      players: room.players, waitingPlayers: Array.from(room.waitingPlayers ?? []) });
    checkVotes(room);
  });

  socket.on('next-round', async ({ roomId }) => {
    const room = hosted(roomId);
    if (!room?.currentRound || advancing.has(room) || highlights.has(room)) return;
    if (!room.currentRound.timerStarted && !finished.has(room.currentRound)) return;
    advancing.add(room);
    countRound(room);
    clearRoundTimer(roomId);
    try {
      if(pendingRound(room,room.currentRound.roundNumber+1)){
        io.to(roomId).emit('catalog-notice','Preparando la siguiente ronda…');
      }
      const round = await gameManager.generateRound(roomId);
      if (gameManager.getRoom(roomId) !== room || highlights.has(room)) return;
      if (round) sendRound(room, round, 'new-round');
      else if(room.currentRound && room.currentRound.roundNumber<room.totalRounds){
        socket.emit('catalog-notice','No se pudo completar la ronda. Pulsa Siguiente ronda para reintentar.');
      } else {
        clearPlan(room);
        io.to(roomId).emit('game-finished', finishHighlight(room), gameStats(room));
      }
    } finally {
      advancing.delete(room);
    }
  });

  socket.on('end-game', ({ roomId }) => {
    const active = hosted(roomId);
    if (!active?.currentRound || highlights.has(active)) return;
    if (advancing.has(active) && !pendingRound(active,active.currentRound.roundNumber+1)) return;
    console.log(`Host ended game in room ${roomId}`);
    clearRoundTimer(roomId);
    clearPlan(active);
    io.to(roomId).emit('game-finished', finishHighlight(active), gameStats(active));
  });

  socket.on('reset-game', ({ roomId }) => {
    const active = hosted(roomId);
    if (!active || advancing.has(active)) return;
    clearRoundTimer(roomId);
    resetHighlight(active);
    gameManager.resetGame(roomId);
    const room = gameManager.getRoom(roomId);
    if (room) {
      io.to(roomId).emit('game-reset', serializeRoom(room));
    }
  });

  socket.on('get-top-artists', async (callback) => {
    try {
      const artists = await spotify.getTopArtists();
      if (artists.length > 0) {
        callback(artists);
        return;
      }
    } catch (error) {
      console.error('[get-top-artists] Spotify failed, falling back to Deezer:', error);
    }

    const artists = await deezer.getTopArtists();
    callback(artists);
  });

  socket.on('get-top-genres', async (callback) => {
    const genres = await deezer.getTopGenres(100);
    const covers=Object.fromEntries(genres.map(g=>[g,deezer.GENRE_ARTISTS[g==='rock en español'?'rock en espanol':g]?.slice(0,3)??[]]));
    callback(genres,covers);
  });

  socket.on('search-artists', async ({ query }, callback) => {
    try {
      const artists = await spotify.searchArtists(query);
      if (artists.length > 0) {
        callback(artists);
        return;
      }
    } catch (error) {
      console.error('[search-artists] Spotify failed, falling back to Deezer:', error);
    }

    const artists = await deezer.searchArtists(query);
    callback(artists);
  });

  socket.on('search-genres', async ({ query }, callback) => {
    const genres = await deezer.searchGenres(query);
    callback(genres);
  });

  socket.on('leave-room', ({ roomId }) => {
    if (ownDisplay && ownDisplay.id===roomId && ownDisplay.displayId===socket.id) {
      closeDisplay(ownDisplay);
      ownDisplay=undefined;
      return;
    }
    console.log(`Player ${socket.id} is leaving room ${roomId}`);
    const room = gameManager.getRoom(roomId);
    
    if (room) {
      const player = room.players.find((p: any) => p.id === socket.id);
      if (player) {
        const playerName = player.name;
        const wasHost = player.isHost;
        
        if (room.isGameStarted) gameManager.markPlayerDisconnected(roomId, socket.id);
        else gameManager.removePlayer(roomId, socket.id);
        socket.leave(roomId);
        
        // Obtener sala actualizada
        const updatedRoom = gameManager.getRoom(roomId);
        
        if (updatedRoom && (updatedRoom.displayId || updatedRoom.players.length > 0)) {
          // Si el que se fue era host, notificar nuevo host
          checkVotes(updatedRoom);
          if (wasHost) {
            console.log(`Host left room ${roomId}. New host: ${updatedRoom.players[0].name}`);
          }
          
          // Notificar a los jugadores restantes
          io.to(roomId).emit('player-left', {
            room: serializeRoom(updatedRoom),
            message: `${playerName} se ha salido de la partida`
          });
        } else {
          if (!updatedRoom) clearRoundTimer(roomId);
          console.log(`Room ${roomId} empty`);
        }
      }
    }
  });

  socket.on('change-avatar', ({ roomId, avatar } = {}) => {
    if (!Number.isInteger(avatar) || avatar < 1 || avatar > 16) return;
    const room = gameManager.getRoom(roomId);
    if (!room || room.isGameStarted || advancing.has(room)) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.avatar === avatar) return;
    player.avatar = avatar;
    io.to(roomId).emit('avatar-changed', { roomId, playerId: socket.id, avatar });
  });

  socket.on('transfer-host', ({ roomId, newHostId }) => {
    console.log(`Transferring host in room ${roomId} to player ${newHostId}`);
    
    if (!hosted(roomId)) return;
    if (gameManager.getRoom(roomId)?.displayId || gameManager.getRoom(roomId)?.waitingPlayers?.has(newHostId)) return;
    const updatedRoom = gameManager.transferHost(roomId, newHostId);
    if (updatedRoom) {
      const newHostName = updatedRoom.players.find((p: any) => p.id === newHostId)?.name;
      io.to(roomId).emit('host-transferred', {
        room: serializeRoom(updatedRoom),
        message: `${newHostName} es el nuevo anfitrión`
      });
    }
  });

  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
    
    if (ownDisplay?.displayId===socket.id && gameManager.getRoom(ownDisplay.id)===ownDisplay) {
      pauseDisplay(ownDisplay);
      return;
    }
    const result = gameManager.findAndMarkPlayerDisconnected(socket.id);
    if (result) {
      const { roomId, room, playerName } = result;
      if (result.reserveHost) {
        // Se conserva el asiento con su clave para que el enlace siga funcionando.
        const previous = socket.id;
        const timeout = setTimeout(() => {
          if (hostReservations.get(room) !== timeout) return;
          hostReservations.delete(room);
          if (gameManager.getRoom(roomId) !== room ||
              !room.players.some(p => p.id === previous && p.isHost)) return;
          seats.get(room)?.delete(previous);
          gameManager.removePlayer(roomId, previous);
          if (!room.players.length) clearRoundTimer(roomId);
          else if (room.isGameStarted) checkVotes(room);
          if (room.players.length) io.to(roomId).emit('player-left', {
            room: serializeRoom(room), message: playerName + ' se ha desconectado'
          });
        }, HOST_GRACE_MS).unref();
        hostReservations.set(room, timeout);
        return;
      }
      
      if (room.isGameStarted) {
        // Partida activa: notificar que se desconectó pero puede reconectarse
        checkVotes(room);
        io.to(roomId).emit('player-disconnected', {
          room: serializeRoom(room),
          message: `${playerName} se ha desconectado`,
          canReconnect: true
        });
        console.log(`Player ${playerName} disconnected from active game in room ${roomId}`);
      } else if (room.displayId || room.players.length > 0) {
        // Sin partida: notificar salida
        io.to(roomId).emit('player-left', {
          room: serializeRoom(room),
          message: `${playerName} se ha desconectado`
        });
      } else {
        console.log(`Room ${roomId} deleted (no players left)`);
      }
    }
  });

});

const PORT = parseInt(process.env.PORT || '3001', 10);

// Error handling for uncaught exceptions
process.on('uncaughtException', (err) => {
  console.error('=== UNCAUGHT EXCEPTION ===');
  console.error(err);
  process.exit(1);
});

// Error handling for unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('=== UNHANDLED REJECTION ===');
  console.error('Promise:', promise);
  console.error('Reason:', reason);
});

const address=process.env.LOCAL_ONLY==='1'?'127.0.0.1':'0.0.0.0';
httpServer.listen(PORT, address, () => {
  console.log('=== Server Started Successfully ===');
  console.log(`Port: ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`URL: http://${address}:${PORT}`);
  console.log(`Client Build: ${clientBuildPath}`);
});
