import { versusOrder } from './highlight.js';
import {planGame,nextSongs,clearPlan,pendingRound,waitForRound} from './musicEngine.js';
import type { Room, Player, GameConfig, Round, Song } from './types.js';


export const MAX_PLAYERS = 8;
const rooms = new Map<string, Room>();
const expiry = new Map<string, NodeJS.Timeout>();

function generateRoomId(): string {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

export function createRoom(playerName: string, playerId: string, playerAvatar: number, display = false): Room {
  let roomId = generateRoomId();
  while (rooms.has(roomId)) roomId = generateRoomId();
  
  const room: Room = {
    id: roomId,
    displayId: display ? playerId : undefined,
    players: display ? [] : [{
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
    clearPlan(room);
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
  if (!room.displayId && room.players.length > 0 && !room.players.some((p: Player) => p.isHost)) {
    const next = room.players.find(p => !room.waitingPlayers?.has(p.id)) ?? room.players[0];
    next.isHost = true;
    room.waitingPlayers?.delete(next.id);
  }
  
  // Si no quedan jugadores, eliminar sala
  if (!room.displayId && room.players.length === 0) {
    clearTimeout(expiry.get(roomId));
    expiry.delete(roomId);
    clearPlan(room);
    rooms.delete(roomId);
  }
  
  return true;
}

export function closeDisplay(room:Room) {
  if (!room.displayId || rooms.get(room.id)!==room) return;
  clearTimeout(expiry.get(room.id));
  expiry.delete(room.id);
  clearPlan(room);
  rooms.delete(room.id);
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
    if (!room.displayId && !room.players.some((p: Player) => p.isHost) && room.players.length > 0) {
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

export function findAndMarkPlayerDisconnected(playerId: string): { roomId: string; room: Room; playerName: string; reserveHost?: boolean } | null {
  for (const [roomId, room] of rooms.entries()) {
    const player = room.players.find((p: Player) => p.id === playerId);
    if (player) {
      const playerName = player.name;
      
      // Una suspensión móvil conserva el asiento del host, también en partida.
      if (player.isHost) return { roomId, room, playerName, reserveHost:true };
      if (room.isGameStarted) {
        // Marcar como desconectado si hay partida activa
        const updatedRoom = markPlayerDisconnected(roomId, playerId);
        if (updatedRoom) {
          return { roomId, room: updatedRoom, playerName };
        }
      } else {
        removePlayer(roomId, playerId);
        const updatedRoom = getRoom(roomId);
        return { roomId, room: updatedRoom || room, playerName };
      }
    }
  }
  return null;
}

// ============================================================
// Mantener la apertura y el avance independientes del modo musical.
export async function startGame(roomId:string,config:GameConfig,progress?:(done:number,total:number)=>void,onShortfall?:()=>void):Promise<boolean>{
  const room=rooms.get(roomId);
  if(!room || !room.players.length || room.isGameStarted)return false;
  room.gameConfig=config;
  room.isGameStarted=true;
  try{
    if(await planGame(room,config,progress,onShortfall))return true;
  }catch(error){console.warn('[Catálogo]',(error as Error).message)}
  if(room.gameConfig===config)resetGame(roomId);
  return false;
}

export async function generateRound(roomId:string):Promise<Round|null>{
  const room=rooms.get(roomId);
  const config=room?.gameConfig;
  if(!room||!config)return null;
  const roundNumber=(room.currentRound?.roundNumber??0)+1;
  if(roundNumber>room.totalRounds)return null;
  try{
    if(pendingRound(room,roundNumber))await waitForRound(room,roundNumber);
    if(rooms.get(roomId)!==room||room.gameConfig!==config||roundNumber>room.totalRounds||
       (room.currentRound?.roundNumber??0)+1!==roundNumber)return null;
    const selection=nextSongs(room,roundNumber);
    if(!selection||rooms.get(roomId)!==room||room.gameConfig!==config)return null;
    const round:Round={roundNumber,songs:selection.songs,votes:[],isPaused:false,timerStarted:false,
      ...(config.selectionType==='year' && config.yearRange?{yearLabel:String(config.yearRange.start+roundNumber-1)}:{})};
    if(selection.order)versusOrder.set(round,selection.order);
    room.currentRound=round;
    return round;
  }catch(error){
    console.warn('[Ronda]',(error as Error).message);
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
  
  room.displayClip = undefined;
  room.gameConfig = null;
  room.currentRound = null;
  room.allSongs = [];
  room.usedSongIds.clear();
  room.totalRounds = 0;
  room.isGameStarted = false;
  clearPlan(room);
  room.catalogNotice=undefined;
  room.artistRoundHistory?.clear();
  
  // Limpiar desconectados y jugadores esperando para nueva partida
  room.disconnectedPlayers?.clear();
  room.waitingPlayers?.clear();
  

  
  return true;
}
