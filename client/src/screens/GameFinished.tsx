import { Check, X, RotateCcw, Loader, Users, Layers } from 'lucide-react';
import type { GameMode, Round } from '../types';

export type Highlight = { name: string; artist: string; albumArt: string; votes: number };
export type GameStats = {
  unranked?: {name:string; avatar:number}[];
  ranked: {name: string; avatar?:number; ms: number; rounds: number}[];
  duel: { type: 'artist' | 'genre' | 'decade' | 'year'; options: string[]; votes: number[]; winner: string | null } | null;
};

function VoteTimes({ ranked, unranked = [] }: GameStats) {
  const fast = ranked[0]?.ms;
  const slow = ranked[ranked.length - 1]?.ms;
  const rows = [...ranked, ...unranked.map(player => ({...player, ms:null, rounds:0}))];
  if (!rows.length) return null;
  return (
    <section className="time-board card">
      <h2>Tiempo medio de voto</h2>
      <ol>
        {rows.map(({name, avatar, ms, rounds}, i) => (
          <li key={i}>
            <img src={`/Avatares/${avatar ?? 1}.png`} alt="" />
            <div>
              <strong>{name}</strong>
              <small>
                {fast !== slow && (ms === fast ? 'Más rápido · ' : ms === slow ? 'Más lento · ' : '')}
                {rounds ? rounds + (rounds === 1 ? ' voto' : ' votos') : 'Sin votos'}
              </small>
            </div>
            <b>{ms == null ? '—' : (ms / 1000).toFixed(2).replace('.', ',') + ' s'}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface GameFinishedProps {
  stats?: GameStats;
  highlight?: Highlight | null;
  isHost: boolean;
  round: Round | null;
  mode?: GameMode;
  playerCount: number;
  onPlayAgain: () => void;
}

export default function GameFinished({ stats, highlight, isHost, round, mode, playerCount, onPlayAgain }: GameFinishedProps) {
  const Mark = mode === 'eliminate' ? X : Check;
  const participants = stats?.unranked ? stats.ranked.length + stats.unranked.length : playerCount;
  const duel = stats?.duel;
  const labels = {artist:'Artista', genre:'Género', year:'Año', decade:'Década'};
  const covers = highlight?.albumArt ? [{id:"highlight", albumArt:highlight.albumArt}] : round?.songs.filter(song => song.albumArt).slice(0, 2);
  return (
    <section className="screen-container finale" data-mode={mode}>
      <h1>¡Juego terminado!</h1>
      <div className="finale-grid">
        <div className="record-summary">
          <div className="finale-art" data-featured={!!highlight?.albumArt} aria-hidden="true">
            {covers?.map(song => <img key={song.id} src={song.albumArt} alt="" onError={e => { e.currentTarget.hidden = true; }} />)}
            <div className="finale-vinyl"><Mark strokeWidth={3.5} /></div>
          </div>
          {highlight && (
            <div className="finale-song">
              <span>La más votada · {highlight.votes} {highlight.votes === 1 ? 'voto' : 'votos'}</span>
              <strong>{highlight.name}</strong>
              {highlight.artist}
            </div>
          )}
          {duel && (
            <div className="duel-summary">
              <strong>{duel.winner ? labels[duel.type] + (duel.type === 'decade' ? ' ganadora' : ' ganador') + ' · ' + duel.winner : 'Empate en Versus'}</strong>
              <span>{mode === 'eliminate' ? 'Votos para eliminar' : 'Votos para salvar'}</span>
              {duel.options[0]} {duel.votes[0]} – {duel.votes[1]} {duel.options[1]}
            </div>
          )}
        </div>
        {stats && <VoteTimes {...stats} />}
      </div>
      <div className="finale-content">
        <div className="finale-stats">
          {round && <span><Layers />{round.roundNumber} {round.roundNumber === 1 ? 'ronda' : 'rondas'}</span>}
          <span><Users />{participants} {participants === 1 ? 'jugador' : 'jugadores'}</span>
        </div>
        {isHost ? (
          <button type="button" className="btn btn--primary btn--lg btn--block" onClick={onPlayAgain}>
            <RotateCcw size={20} /> Jugar de nuevo
          </button>
        ) : (
          <p role="status"><Loader size={20} /> Esperando a que el host inicie otra partida…</p>
        )}
      </div>
    </section>
  );
}
