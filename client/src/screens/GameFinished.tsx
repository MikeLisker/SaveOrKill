import { Check, X, RotateCcw, Loader, Users, Layers } from 'lucide-react';
import type { GameMode, Round } from '../types';

export type Highlight = { name: string; artist: string; albumArt: string; votes: number };
export type GameStats = {
  ranked: {name: string; ms: number; rounds: number}[];
  duel: { type: 'artist' | 'genre' | 'decade' | 'year'; options: string[]; votes: number[]; winner: string | null } | null;
};

function VoteTimes({ ranked }: Pick<GameStats,'ranked'>) {
  if (!ranked.length) return null;
  const fast = ranked[0].ms;
  const slow = ranked[ranked.length - 1].ms;
  const groups = fast === slow ? [{label: 'Tiempo medio', ms:fast}] :
    [{label:'Más rápido', ms:fast}, {label:'Más lento', ms:slow}];
  return (
    <div className="vote-times">
      {groups.map(({label,ms}) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{ranked.filter(p => p.ms === ms).map(p => p.name).join(', ')}</strong>
          {(ms / 1000).toFixed(2).replace('.', ',')} s de media
        </div>
      ))}
    </div>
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
  const duel = stats?.duel;
  const labels = {artist:'Artista', genre:'Género', year:'Año', decade:'Década'};
  const covers = highlight?.albumArt ? [{id:"highlight", albumArt:highlight.albumArt}] : round?.songs.filter(song => song.albumArt).slice(0, 2);
  return (
    <section className="screen-container finale" data-mode={mode}>
      <div className="finale-art" data-featured={!!highlight?.albumArt} aria-hidden="true">
        {covers?.map(song => <img key={song.id} src={song.albumArt} alt="" onError={e => { e.currentTarget.hidden = true; }} />)}
        <div className="finale-vinyl"><Mark strokeWidth={3.5} /></div>
      </div>
      <div className="finale-content">
        <div className="finale-brand">Save IT / Kill IT</div>
        <h1>¡Juego terminado!</h1>
        {duel && (
          <div className="duel-summary">
            <strong>{duel.winner ? labels[duel.type] + (duel.type === 'decade' ? ' ganadora' : ' ganador') + ' · ' + duel.winner : 'Empate en Versus'}</strong>
            <span>{mode === 'eliminate' ? 'Votos para eliminar' : 'Votos para salvar'}</span>
            {duel.options[0]} {duel.votes[0]} – {duel.votes[1]} {duel.options[1]}
          </div>
        )}
        {highlight && (
          <div className="finale-song">
            <span>La más votada · {highlight.votes} {highlight.votes === 1 ? 'voto' : 'votos'}</span>
            <strong>{highlight.name}</strong>
            {highlight.artist}
          </div>
        )}
        {stats && <VoteTimes ranked={stats.ranked} />}
        <div className="finale-stats">
          {round && <span><Layers />{round.roundNumber} {round.roundNumber === 1 ? 'ronda' : 'rondas'}</span>}
          <span><Users />{playerCount} {playerCount === 1 ? 'jugador' : 'jugadores'}</span>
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
