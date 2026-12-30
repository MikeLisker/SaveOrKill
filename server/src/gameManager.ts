import { versusOrder } from './highlight.js';
import { fisherYatesShuffle } from './shuffle.js';
import { artistDeck, rememberRound } from './artistMode.js';
import type { Room, Player, GameConfig, Round, Song } from './types.js';
import * as deezer from './deezer.js';

export const MAX_PLAYERS = 8;
const rooms = new Map<string, Room>();
const expiry = new Map<string, NodeJS.Timeout>();

function normalizeSongKey(song: Song): string {
  const normalizedTitle = song.name
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const normalizedArtist = song.artist
    .toLowerCase()
    .replace(/feat\.?/g, ',')
    .replace(/ft\.?/g, ',')
    .replace(/ x /g, ',')
    .replace(/&/g, ',')
    .split(',')
    .map((part) => part.replace(/[^a-z0-9]+/g, ' ').trim())
    .filter(Boolean)
    .sort()
    .join('|');
  return `${normalizedTitle}::${normalizedArtist}`;
}

function dedupeSongs(songs: Song[]): Song[] {
  const seen = new Set<string>();
  const unique: Song[] = [];
  for (const song of songs) {
    const key = normalizeSongKey(song);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(song);
  }
  return unique;
}

function generateRoomId(): string {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

export function createRoom(playerName: string, playerId: string, playerAvatar: number): Room {
  let roomId = generateRoomId();
  while (rooms.has(roomId)) roomId = generateRoomId();
  
  const room: Room = {
    id: roomId,
    players: [{
      id: playerId,
      name: playerName,
      isHost: true,
      avatar: playerAvatar,
    }],
    gameConfig: null,
    currentRound: null,
    allSongs: [],
    usedSongIds: new Set(),
    totalRounds: 0,
    isGameStarted: false,
    createdAt: Date.now(),
    waitingPlayers: new Set(),
    disconnectedPlayers: new Map(),
    artistRoundHistory: new Map(),
  };
  
  rooms.set(roomId, room);
  expiry.set(roomId, setTimeout(() => {
    rooms.delete(roomId);
    expiry.delete(roomId);
  }, 4 * 60 * 60 * 1000).unref()); // 4 horas
  
  return room;
}

export function getRoom(roomId: string): Room | undefined {
  return rooms.get(roomId);
}

export function joinRoom(roomId: string, playerName: string, playerId: string, playerAvatar: number): Room | null {
  const room = rooms.get(roomId);
  if (!room) return null;
  
  // Limitar a 8 jugadores
  if (room.players.length >= MAX_PLAYERS) return null;
  
  // Verificar que no exista ya
  const existingPlayer = room.players.find(p => p.id === playerId);
  if (existingPlayer) return room;
  
  room.players.push({
    id: playerId,
    name: playerName,
    isHost: false,
    avatar: playerAvatar,
  });
  
  return room;
}

export function removePlayer(roomId: string, playerId: string): boolean {
  const room = rooms.get(roomId);
  if (!room) return false;
  
  room.waitingPlayers?.delete(playerId);
  room.players = room.players.filter((p: Player) => p.id !== playerId);
  
  // Si sale el host, asignar a otro
  if (room.players.length > 0 && !room.players.some((p: Player) => p.isHost)) {
    room.players[0].isHost = true;
  }
  
  // Si no quedan jugadores, eliminar sala
  if (room.players.length === 0) {
    clearTimeout(expiry.get(roomId));
    expiry.delete(roomId);
    rooms.delete(roomId);
  }
  
  return true;
}

export function transferHost(roomId: string, newHostPlayerId: string): Room | null {
  const room = rooms.get(roomId);
  if (!room) return null;
  
  // Encontrar el nuevo host
  const newHost = room.players.find((p: Player) => p.id === newHostPlayerId);
  if (!newHost) return null;
  
  // Remover host anterior de jugadores activos
  room.players.forEach((p: Player) => {
    if (p.isHost) {
      p.isHost = false;
    }
  });
  
  // Buscar y actualizar host anterior en desconectados
  if (room.disconnectedPlayers) {
    for (const [id, disconnectedData] of room.disconnectedPlayers.entries()) {
      if (disconnectedData.isHost) {
        disconnectedData.isHost = false;
        console.log(`[transferHost] Updated disconnected player ${id} to isHost: false`);
      }
    }
  }
  
  // Asignar nuevo host
  newHost.isHost = true;
  
  return room;
}

export function markPlayerDisconnected(roomId: string, playerId: string): Room | null {
  const room = rooms.get(roomId);
  if (!room) return null;
  
  const player = room.players.find((p: Player) => p.id === playerId);
  if (!player) return null;
  
  // Si la partida está activa, marcar como desconectado en lugar de remover
  if (room.isGameStarted) {
    if (!room.disconnectedPlayers) {
      room.disconnectedPlayers = new Map();
    }
    room.waitingPlayers?.delete(playerId);
    room.disconnectedPlayers.set(playerId, {
      name: player.name,
      avatar: player.avatar,
      isHost: player.isHost
    });
    
    console.log(`Marked player ${player.name} (${playerId}) as disconnected from room ${roomId}`);
    
    // Remover de los jugadores activos
    room.players = room.players.filter((p: Player) => p.id !== playerId);
    
    // Si el que se desconectó era host, asignar a otro
    if (!room.players.some((p: Player) => p.isHost) && room.players.length > 0) {
      room.players[0].isHost = true;
      room.waitingPlayers?.delete(room.players[0].id);
      // Limpiar el flag de host de todos los desconectados
      if (room.disconnectedPlayers) {
        for (const [id, disconnectedData] of room.disconnectedPlayers.entries()) {
          if (disconnectedData.isHost) {
            disconnectedData.isHost = false;
            console.log(`[markPlayerDisconnected] Cleared isHost from disconnected player ${id}`);
          }
        }
      }
      console.log(`New host assigned: ${room.players[0].name}`);
    }
    
    return room;
  } else {
    // Si no ha empezado, remover normalmente
    removePlayer(roomId, playerId);
    return room;
  }
}

export function findAndMarkPlayerDisconnected(playerId: string): { roomId: string; room: Room; playerName: string } | null {
  for (const [roomId, room] of rooms.entries()) {
    const player = room.players.find((p: Player) => p.id === playerId);
    if (player) {
      const playerName = player.name;
      
      if (room.isGameStarted) {
        // Marcar como desconectado si hay partida activa
        const updatedRoom = markPlayerDisconnected(roomId, playerId);
        if (updatedRoom) {
          return { roomId, room: updatedRoom, playerName };
        }
      } else {
        // Remover si no hay partida
        removePlayer(roomId, playerId);
        const updatedRoom = getRoom(roomId);
        return { roomId, room: updatedRoom || room, playerName };
      }
    }
  }
  return null;
}

// ============================================================
// Filtro para remover versiones alteradas (mix, remix, instrumental, live, etc)
// Y también filtra canciones sin previewUrl válida
// ============================================================
async function fetchSongsForConfig(config: GameConfig): Promise<Song[]> {
  if (config.selectionType !== 'genre' || !config.genre) return [];
  return deezer.searchByGenre(config.genre);
}

// Un top completo reparte el sorteo entre puestos 1–5, 6–10 y 11–20
// con pesos 6, 3 y 1 por tema. Se recalcula al retirar temas ya usados.
export function pickGenreSong(songs: Song[], roll = Math.random()): Song {
  const weights = songs.map(({genrePosition = 20}) => genrePosition <= 5 ? 6 : genrePosition <= 10 ? 3 : 1);
  let target = roll * weights.reduce((sum, weight) => sum + weight, 0);
  for (let i = 0; i < songs.length; i++) {
    target -= weights[i];
    if (target < 0) return songs[i];
  }
  return songs[songs.length - 1];
}

async function fetchSongsForVersus(type: string, value: string): Promise<Song[]> {
  switch (type) {
    case 'artist':
      return await deezer.searchByArtist(value, 150); // Sin filtros
    case 'year':
      return await deezer.searchByYear(parseInt(value), 25);
    case 'genre':
      // VERSUS GENRE MODE: Get 1 song from 20 different random artists
      return await deezer.searchGenreForVersus(value, 20);
    case 'decade':
      const decade = parseInt(value);
      return await deezer.searchByDecade(decade, decade + 9, 50);
    default:
      return [];
  }
}

function calculateTotalRounds(config: GameConfig, totalSongs: number): number {
  // Si el usuario especificó totalRounds y no es year/decade, usar ese valor
  if (config.totalRounds !== undefined && config.totalRounds > 0 && config.selectionType !== 'year' && config.selectionType !== 'decade') {
    return config.totalRounds;
  }

  switch (config.selectionType) {
    case 'genre':
    case 'artist':
      return 20; // Default si no se especificó totalRounds
      
    case 'year':
      if (config.yearRange) {
        return config.yearRange.end - config.yearRange.start + 1;
      }
      return 10;
      
    case 'decade':
      if (config.decadeRange) {
        return ((config.decadeRange.end - config.decadeRange.start) / 10) + 1;
      }
      return 5;
      
    case 'versus':
      return 20;
      
    default:
      return Math.min(20, Math.floor(totalSongs / config.songsPerRound));
  }
}

// ============================================================
// Inicio del juego: carga diferenciada por modo
// ============================================================

// Una sola ronda de anticipación, sin volver a emitir game-loading durante el juego.
const upcoming = new WeakMap<Room, { period: number; songs: Promise<Song[]> }>();
function loadPeriod(period: number, decade: boolean) {
  return decade ? deezer.searchByDecade(period, period + 9, 100) : deezer.searchByYear(period);
}

export async function startGame(
  roomId: string,
  config: GameConfig
): Promise<boolean> {
  const room = rooms.get(roomId);
  if (!room || room.players.length < 1) {
    console.error(`[StartGame] Room not found or no players: ${roomId}`);
    return false;
  }
  
  console.log(`[StartGame] Starting game - Mode: ${config.selectionType}, songsPerRound: ${config.songsPerRound}, totalRounds from config: ${config.totalRounds}`);
  
  if (room.isGameStarted) return false;
  room.gameConfig = config;
  room.isGameStarted = true;

  try {
    if (config.selectionType === 'year' || config.selectionType === 'decade') {
      room.totalRounds = calculateTotalRounds(config, 0);
      room.allSongs = [];
      upcoming.delete(room);
    } else if (config.selectionType === 'versus' && config.versusConfig) {
      // ---- Modo VERSUS: cargar canciones de ambos artistas por separado ----
      console.log(`[StartGame] Versus mode: ${config.versusConfig.option1} vs ${config.versusConfig.option2}`);
      const type = config.versusConfig.type;
      const option1 = config.versusConfig.option1;
      const option2 = config.versusConfig.option2;

      // Cargar canciones para ambos artistas
      const [songs1, songs2] = await Promise.all([
        fetchSongsForVersus(type, option1), fetchSongsForVersus(type, option2)
      ]);
      if (room.gameConfig !== config) return false;
      const prepare = (songs: Song[]) => fisherYatesShuffle(dedupeSongs(songs).filter(song => song.previewUrl?.trim()));
      room.versusSongsOption1 = prepare(songs1);
      room.versusSongsOption2 = prepare(songs2);
      room.allSongs = []; // No se usa en modo versus
      // Respetar totalRounds del usuario, o 20 por defecto
      room.totalRounds = config.totalRounds && config.totalRounds > 0 ? config.totalRounds : 20;

      console.log(`[Versus Mode] Songs loaded: ${room.versusSongsOption1.length} (${option1}), ${room.versusSongsOption2.length} (${option2}), totalRounds: ${room.totalRounds}`);
    } else {
      // ---- Otros modos: pool global ----
      console.log(`[StartGame] Other mode (${config.selectionType}): fetching songs...`);
      const allSongs = config.selectionType === 'artist'
        ? await artistDeck(room, config.artist ?? '', config.songsPerRound, calculateTotalRounds(config, 0))
        : await fetchSongsForConfig(config);
      console.log(`[StartGame] Fetched ${allSongs.length} songs total`);
      
      if (room.gameConfig !== config) return false;
      room.allSongs = allSongs.filter(song => song.previewUrl?.trim());
      room.totalRounds = calculateTotalRounds(config, room.allSongs.length);
      
      if (config.selectionType === 'artist') {
        room.totalRounds = room.allSongs.length / config.songsPerRound;
        if (!room.totalRounds) {
          resetGame(roomId);
          return false;
        }
        room.usedSongIds.clear();
      }

      console.log(`[StartGame] Final config - Mode: ${config.selectionType}, selectedRounds: ${config.totalRounds}, calculatedRounds: ${room.totalRounds}, songsPerRound: ${config.songsPerRound}`);
    }
    
    console.log(`[StartGame] SUCCESS - totalRounds is ${room.totalRounds}`);
    return true;
  } catch (error) {
    if (config.selectionType === 'artist') resetGame(roomId);
    console.error(`[StartGame] FAILED with error:`, error);
    return false;
  }
}

/**
 * Selecciona canciones con distancia mínima entre artistas.
 * Asegura que el mismo artista no aparezca en rondas consecutive.
 */
function selectSongsWithArtistDistancing(
  songs: Song[],
  songsPerRound: number,
  roundNumber: number,
  room: Room,
  minDistance: number = 1
): Song[] {
  // Extraer artistas únicos de las canciones disponibles
  const artistSongsMap = new Map<string, Song[]>();
  for (const song of songs) {
    if (!artistSongsMap.has(song.artist)) {
      artistSongsMap.set(song.artist, []);
    }
    artistSongsMap.get(song.artist)!.push(song);
  }

  const { artistRoundHistory = new Map() } = room;

  // Intentar seleccionar artistas respetando la distancia deseada
  // Si no hay suficientes, reducir la distancia progresivamente
  let availableArtists: string[] = [];
  let currentMinDistance = minDistance;

  while (availableArtists.length < songsPerRound && currentMinDistance >= 0) {
    availableArtists = [];
    
    for (const artist of artistSongsMap.keys()) {
      const lastRound = artistRoundHistory.get(artist);
      
      // Si nunca apareció o respeta la distancia mínima, está disponible
      if (lastRound === undefined || (roundNumber - lastRound) > currentMinDistance) {
        availableArtists.push(artist);
      }
    }
    
    // Si encontramos suficientes artistas, salir del loop
    if (availableArtists.length >= songsPerRound) {
      break;
    }
    
    // Reducir la distancia y intentar de nuevo
    currentMinDistance--;
  }

  // Si aún no hay suficientes, usar todos los artistas disponibles
  const artistsToUse = availableArtists.length > 0 ? availableArtists : Array.from(artistSongsMap.keys());
  
  // Determinar cuántos artistas seleccionar
  const selectedArtistsCount = Math.min(songsPerRound, artistsToUse.length);
  
  console.log(
    `[SelectSongs] Round ${roundNumber}: ` +
    `Available artists: ${availableArtists.length}/${artistSongsMap.size}, ` +
    `Selecting ${selectedArtistsCount} artists for ${songsPerRound} songs, ` +
    `minDistance: ${currentMinDistance} (requested: ${minDistance})`
  );

  // Seleccionar artistas al azar usando Fisher-Yates shuffle
  const shuffledArtists = fisherYatesShuffle(artistsToUse);
  const selectedArtists = shuffledArtists.slice(0, selectedArtistsCount);

  // Para cada artista, seleccionar 1 canción al azar
  const selectedSongs: Song[] = [];

  for (const artist of selectedArtists) {
    const artistSongs = artistSongsMap.get(artist)!;
    selectedSongs.push(pickGenreSong(artistSongs));

    // Actualizar historial: este artista acaba de aparecer en esta ronda
    if (!room.artistRoundHistory) {
      room.artistRoundHistory = new Map();
    }
    room.artistRoundHistory.set(artist, roundNumber);
  }

  // Hacer shuffle de las canciones finales para que no salgan en orden
  const shuffledSongs = fisherYatesShuffle(selectedSongs);

  return shuffledSongs;
}

export async function generateRound(roomId: string): Promise<Round | null> {
  const room = rooms.get(roomId);
  if (!room || !room.gameConfig) {
    console.error(`[GenerateRound] Room not found or no config for roomId: ${roomId}`);
    return null;
  }
  
  try {
    const config = room.gameConfig;
    const { songsPerRound, selectionType, yearRange, decadeRange, versusConfig } = config;
    const roundNumber = room.currentRound ? room.currentRound.roundNumber + 1 : 1;
    
    // Verificar si ya alcanzamos el total de rondas
    if (roundNumber > room.totalRounds) {
      console.log(`[GenerateRound] Game ended. Round ${roundNumber} exceeds total rounds ${room.totalRounds}`);
      return null;
    }
    
    console.log(`[GenerateRound] Generating round ${roundNumber}/${room.totalRounds} for mode ${selectionType}`);
    
    let selectedSongs: Song[] = [];
    let sides: [string,string] | undefined;
    
    // Para VERSUS mode: 1 canción de cada artista
    if (selectionType === 'versus' && versusConfig && room.versusSongsOption1 && room.versusSongsOption2) {
      if (!room.versusSongsOption1.length || !room.versusSongsOption2.length) return null;
      const left = room.versusSongsOption1;
      const right = room.versusSongsOption2;
      // Si ambos catálogos incluyen el mismo tema, los votos necesitan dos IDs distintos.
      let a = left.length - 1;
      let b = right.length - 1;
      if (left[a].id === right[b].id) {
        const other = right.findIndex(s => s.id !== left[a].id);
        if (other >= 0) b = other;
        else a = left.findIndex(s => s.id !== right[b].id);
        if (a < 0) return null;
      }
      const song1 = left.splice(a,1)[0];
      const song2 = right.splice(b,1)[0];
      sides = [song1.id, song2.id];
      selectedSongs = fisherYatesShuffle([song1, song2]);
      console.log(`[Versus Round ${roundNumber}] Selected songs: ${song1.artist} - ${song1.name} and ${song2.artist} - ${song2.name}`);
    }
    else if ((selectionType === 'year' && yearRange) || (selectionType === 'decade' && decadeRange)) {
      const decade = selectionType === 'decade';
      const step = decade ? 10 : 1;
      const range = decade ? decadeRange! : yearRange!;
      const period = range.start + (roundNumber - 1) * step;
      if (period > range.end) return null;
      const pending = upcoming.get(room);
      upcoming.delete(room);
      let songs = await (pending?.period === period ? pending.songs : loadPeriod(period, decade));
      if (songs.length < songsPerRound) songs = await loadPeriod(period, decade);
      if (room.gameConfig !== config || rooms.get(roomId) !== room || songs.length < songsPerRound) return null;
      selectedSongs = fisherYatesShuffle(songs).slice(0, songsPerRound);
      const next = period + step;
      if (next <= range.end) upcoming.set(room, { period: next, songs: loadPeriod(next, decade) });
    }
    else {
      // Para otros modos (genre, artist, etc.), usar las canciones pre-cargadas
      const availableSongs = room.allSongs.filter(song => !room.usedSongIds.has(song.id));
      
      if (availableSongs.length < songsPerRound) {
        console.log(`Not enough songs: ${availableSongs.length} < ${songsPerRound}`);
        return null;
      }

      // MODE ESPECÍFICO: ARTIST
      // En modo artista, NO usar artist distancing. Solo seleccionar canciones del pool.
      if (selectionType === 'artist') {
        console.log(`[SelectSongs] ARTIST MODE: Selecting ${songsPerRound} songs from ${availableSongs.length} available`);
        selectedSongs = availableSongs.slice(0, songsPerRound);
        rememberRound(room, selectedSongs, roundNumber === 1);
      } else {
        // MODE ESPECÍFICO: GENRE o VERSUS
        // Con múltiples artistas, usar artist distancing
        const totalSongsNeeded = room.totalRounds * songsPerRound;
        const estimatedArtists = 40;
        
        let dynamicMinDistance = Math.max(
          0,
          Math.floor((estimatedArtists / songsPerRound) - (room.totalRounds / 5))
        );
        
        console.log(
          `[DistanceCalc] GENRE/VERSUS MODE - Total songs needed: ${totalSongsNeeded}, ` +
          `Estimated artists: ${estimatedArtists}, ` +
          `Songs per round: ${songsPerRound}, ` +
          `Calculated minDistance: ${dynamicMinDistance}`
        );
        
        selectedSongs = selectSongsWithArtistDistancing(
          availableSongs,
          songsPerRound,
          roundNumber,
          room,
          dynamicMinDistance
        );
      }
      
      // Marcar como usadas
      selectedSongs.forEach(song => room.usedSongIds.add(song.id));
    }
    
    if (!selectedSongs.length) return null;
    const round: Round = {
      roundNumber,
      songs: selectedSongs,
      ...(selectionType === 'year' && yearRange ? {yearLabel: String(yearRange.start + roundNumber - 1)} : {}),
      votes: [],
      isPaused: false,
      timerStarted: false,
    };
    
    if (sides) versusOrder.set(round, sides);
    room.currentRound = round;
    console.log(`Created round ${roundNumber} with ${selectedSongs.length} songs`);
    return round;
  } catch (error) {
    console.error(`[GenerateRound] ERROR:`, error);
    return null;
  }
}

/**
 * Agrega un jugador a la lista de espera para la siguiente ronda
 * Se usa cuando un jugador se conecta de nuevo durante una ronda activa
 */
export function addWaitingPlayer(roomId: string, playerId: string): Room | null {
  const room = rooms.get(roomId);
  if (!room) return null;

  if (!room.waitingPlayers) {
    room.waitingPlayers = new Set();
  }

  room.waitingPlayers.add(playerId);
  console.log(`[WaitingPlayers] Player ${playerId} added to waiting list for room ${roomId}`);
  
  return room;
}

/**
 * Limpia la lista de jugadores esperando cuando comienza una nueva ronda
 */
export function clearWaitingPlayers(roomId: string): Room | null {
  const room = rooms.get(roomId);
  if (!room) return null;

  if (room.waitingPlayers) {
    console.log(`[WaitingPlayers] Clearing waiting players for room ${roomId} (count: ${room.waitingPlayers.size})`);
    room.waitingPlayers.clear();
  }
  
  return room;
}

/**
 * Verifica si un jugador está en la lista de espera
 */
export function isPlayerWaiting(roomId: string, playerId: string): boolean {
  const room = rooms.get(roomId);
  if (!room || !room.waitingPlayers) return false;
  return room.waitingPlayers.has(playerId);
}

export function submitVote(roomId: string, playerId: string, songId: string): boolean {
  const room = rooms.get(roomId);
  if (!room || !room.currentRound) return false;
  
  const voter = room.players.find(player => player.id === playerId);
  if (!voter ||
      !room.currentRound.songs.some(song => song.id === songId)) return false;
  // Si el jugador está esperando, no permitir voto
  if (room.waitingPlayers && room.waitingPlayers.has(playerId)) {
    console.log(`[submitVote] Player ${playerId} is waiting - vote rejected`);
    return false;
  }
  
  room.currentRound.votes = room.currentRound.votes.filter(v => v.playerId !== playerId);
  room.currentRound.votes.push({ playerId, songId, name:voter.name, avatar:voter.avatar });
  
  return true;
}

export function togglePause(roomId: string): boolean {
  const room = rooms.get(roomId);
  if (!room || !room.currentRound) return false;
  
  room.currentRound.isPaused = !room.currentRound.isPaused;
  return true;
}

export function startTimer(roomId: string): boolean {
  const room = rooms.get(roomId);
  if (!room || !room.currentRound) return false;
  
  room.currentRound.timerStarted = true;
  return true;
}

export function resetGame(roomId: string): boolean {
  const room = rooms.get(roomId);
  if (!room) return false;
  
  room.gameConfig = null;
  room.currentRound = null;
  room.allSongs = [];
  room.usedSongIds.clear();
  room.totalRounds = 0;
  room.isGameStarted = false;
  upcoming.delete(room);
  room.artistRoundHistory?.clear();
  room.versusSongsOption1 = undefined;
  room.versusSongsOption2 = undefined;
  
  // Limpiar desconectados y jugadores esperando para nueva partida
  room.disconnectedPlayers?.clear();
  room.waitingPlayers?.clear();
  
  console.log(`[ResetGame] Game reset for room ${roomId} - cleared disconnected and waiting players`);
  
  return true;
}
