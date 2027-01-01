export interface Song {
  selectionGenre?:string;
  popRock?:boolean;
  sources?:number;
  artistSources?:number;
  manual?:boolean;
  rank?:number;
  tier?:number;
  credits?:string[];
  references?:string[];
  albumId?: number;
  genrePosition?: number; // Puesto original en el top del artista, antes de filtrar.
  id: string;
  name: string;
  artist: string;
  previewUrl: string | null;
  albumArt: string;
  /** OJO: para canciones de Deezer aquí va el enlace de DEEZER, no de Spotify. */
  spotifyUrl: string;
  /** Código ISRC: identifica la grabación exacta al buscarla en Spotify. */
  isrc?: string;
  releaseYear?: number;
  albumName?: string;
}

export interface Player {
  id: string;
  name: string;
  isHost: boolean;
  avatar: number;
}

export type GameMode = 'save' | 'eliminate';
export type MusicSelectionType = 'genre' | 'artist' | 'year' | 'decade' | 'versus';

export interface GameConfig {
  mode: GameMode;
  selectionType: MusicSelectionType;
  songsPerRound: number; // 2-6
  totalRounds?: number; // 1-20 (opcional, según tipo de selección)
  
  // Valores según el tipo de selección
  genre?: string;
  artist?: string;
  yearRange?: { start: number; end: number };
  decadeRange?: { start: number; end: number }; // 1960, 1970, etc.
  versusConfig?: {
    type: 'artist' | 'year' | 'genre' | 'decade';
    option1: string;
    option2: string;
  };
}

export interface Vote {
  soloTime?: { ms: number; previousMs?: number };
  name?: string;
  avatar?: number;
  playerId: string;
  songId: string;
}

export interface Round {
  roundNumber: number;
  songs: Song[];
  votes: Vote[];
  isPaused: boolean;
  timerStarted: boolean;
  yearLabel?: string; // Solo para modo por año, ej: "1985"
}

export interface Room {
  displayId?: string;
  displayPaused?: boolean;
  displayClip?: { index:number; position:number; roundNumber:number };
  catalogNotice?:string;
  id: string;
  players: Player[];
  gameConfig: GameConfig | null;
  currentRound: Round | null;
  allSongs: Song[]; // Pool de canciones para toda la partida (modos no-año)
  usedSongIds: Set<string>; // IDs de canciones ya usadas
  totalRounds: number;
  isGameStarted: boolean;
  createdAt: number;
  waitingPlayers?: Set<string>; // IDs de jugadores esperando la siguiente ronda
  disconnectedPlayers?: Map<string, { name: string; avatar: number; isHost: boolean }>;
  // Tracking de artistas por ronda (para distancia mínima)
  artistRoundHistory?: Map<string, number>; // artista -> última ronda en que apareció
}
