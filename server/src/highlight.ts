import type { Room, Round, Song } from './types.js';

type Highlight = Pick<Song, 'name' | 'artist' | 'albumArt'> & { votes: number };

const tallies = new WeakMap<Room, Map<string, Highlight>>();
export type Voter = { id: string; name: string; avatar?: number; elapsed: number; rounds: number; best: number; fastest?: Pick<Song,'name'|'artist'|'albumArt'>; picks: Map<Round,string> };
const voters = new WeakMap<Room, Map<string,Voter>>();
const voted = new WeakMap<Round, Set<Voter>>();
const scores = new WeakMap<Room, [number, number]>();
// Las posiciones de la pantalla se barajan. Conservamos el origen en el servidor.
export const versusOrder = new WeakMap<Round, [string,string]>();

export function restoreVoter(room: Room, previous: string, current: string) {
  const list = voters.get(room);
  const player = list?.get(previous);
  if (!list || !player) return;
  const profile = room.players.find(p => p.id === current);
  if (profile) {
    player.id = current;
    player.name = profile.name;
    player.avatar = profile.avatar;
  }
  list.delete(previous);
  list.set(current, player);
}

export function recordTime(room: Room, id: string, elapsed: number) {
  const round = room.currentRound;
  const player = room.players.find(p => p.id === id);
  if (!round || !player || elapsed < 0) return;
  const list = voters.get(room) ?? new Map<string,Voter>();
  voters.set(room,list);
  const voter: Voter = list.get(id) ?? {id, name: player.name, avatar: player.avatar, elapsed: 0, rounds: 0, best: Infinity, picks: new Map<Round,string>()};
  const seen = voted.get(round) ?? new Set<Voter>();
  if (seen.has(voter)) return;
  seen.add(voter);
  voted.set(round,seen);
  const choice = round.votes.find(v => v.playerId === id);
  if (choice && room.players.length === 1 && !room.disconnectedPlayers?.size) {
    choice.soloTime = { ms: elapsed,
      ...(voter.rounds ? { previousMs: Math.round(voter.elapsed / voter.rounds) } : {}) };
  }
  if (elapsed < voter.best) {
    // El tiempo corresponde al primer voto aceptado, incluso si cambia después.
    const song = round.songs.find(s => s.id === choice?.songId);
    voter.fastest = song && { name: song.name, artist: song.artist, albumArt: song.albumArt };
    voter.best = elapsed;
  }
  voter.elapsed += elapsed;
  voter.rounds++;
  list.set(id,voter);
}

import { podium, story, clearStory, trackDuel } from './summary.js';

export function gameStats(room: Room) {
  const list = Array.from(voters.get(room)?.values() ?? []);
  const solo = list.length === 1 && room.players?.every(p => p.id === list[0].id) ? list[0] : undefined;
  const ranked = list.map(v => ({
    name: v.name, ...(v.avatar != null ? {avatar:v.avatar} : {}), ms: Math.round(v.elapsed / v.rounds), rounds: v.rounds
  })).sort((a,b) => a.ms - b.ms);
  const config = room.gameConfig;
  const duel = config?.selectionType === 'versus' && config.versusConfig;
  const [a,b] = scores.get(room) ?? [0,0];
  const firstWins = config?.mode === 'eliminate' ? a < b : a > b;
  return {
    ranked,
    ...podium(list, room),
    ...(solo?.fastest ? {fastest: {...solo.fastest, ms: solo.best}} : {}),
    ...story(room, a, b),
    unranked: (room.players ?? []).filter(p => !voters.get(room)?.has(p.id))
      .map(({ name, avatar }) => ({ name, avatar })),
    duel: duel ? {
      type: duel.type, options: [duel.option1,duel.option2], votes: [a,b],
      winner: a === b ? null : firstWins ? duel.option1 : duel.option2
    } : null
  };
}

const counted = new WeakSet<Round>();
export const highlights = new WeakMap<Room, Highlight | null>();

export function resetHighlight(room: Room) {
  clearStory(room);
  voters.delete(room);
  scores.delete(room);
  tallies.delete(room);
  highlights.delete(room);
}

// Solo se cuentan votos definitivos, también al terminar antes de tiempo.
export function countRound(room: Room) {
  const round = room.currentRound;
  if (!round || counted.has(round)) return;
  counted.add(round);
  trackDuel(room, round, versusOrder.get(round));
  const tally = tallies.get(room) ?? new Map<string, Highlight>();
  tallies.set(room, tally);
  for (const vote of round.votes) {
    const song = round.songs.find(s => s.id === vote.songId);
    if (!song) continue;
    voters.get(room)?.get(vote.playerId)?.picks.set(round, song.id);
    const order = versusOrder.get(round);
    if (order) {
      const side = order.indexOf(song.id);
      const totals = scores.get(room) ?? [0,0];
      if (side >= 0) totals[side]++;
      scores.set(room, totals);
    }
    const { name, artist, albumArt } = song;
    const key = song.isrc || song.id;
    const entry = tally.get(key) ?? { name, artist, albumArt, votes: 0 };
    entry.votes++;
    tally.set(key, entry);
  }
}

export function finishHighlight(room: Room) {
  if (highlights.has(room)) return highlights.get(room);
  countRound(room);
  const songs = Array.from(tallies.get(room)?.values() ?? []);
  const max = Math.max(0, ...songs.map(s => s.votes));
  const tied = songs.filter(s => s.votes === max);
  const result = tied[Math.floor(Math.random() * tied.length)] ?? null;
  highlights.set(room, result);
  return result;
}
