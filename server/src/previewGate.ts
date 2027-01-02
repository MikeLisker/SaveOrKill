import type {Room, Round} from './types.js';

// La identidad de la ronda separa también partidas consecutivas en la misma sala.
const progress = new WeakMap<Round, {ready:Set<string>; deadline?:number}>();

export function canVote(room: Room, now = Date.now()) {
  const round = room.currentRound;
  if (!round) return false;
  if (room.displayId) return true;
  const active = room.players.filter(p => !room.waitingPlayers?.has(p.id));
  if (active.length <= 1) return true;
  const state = progress.get(round);
  return !!state && (active.every(p => state.ready.has(p.id)) ||
    (state.deadline !== undefined && now >= state.deadline));
}

export function previewsDone(room: Room, id: string, now = Date.now()) {
  const round = room.currentRound;
  const player = room.players.find(p => p.id === id);
  if (!round || !player || room.displayId || room.waitingPlayers?.has(id)) return false;
  const state = progress.get(round) ?? {ready:new Set<string>(),deadline:undefined};
  state.ready.add(id);
  if (player.isHost) state.deadline ??= now + 8000;
  progress.set(round,state);
  return true;
}
