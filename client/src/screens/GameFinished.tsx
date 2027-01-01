import {TrackText} from '../components/TrackGrid';
import HostWait from '../components/HostWait';
import { Check, X, Users, Layers } from 'lucide-react';
import type { GameMode, Round } from '../types';

export type Highlight = { name: string; artist: string; albumArt: string; votes: number };
export type GameStats = {
  fastest?: Omit<Highlight,'votes'> & {ms:number};
  fact?: string;
  source?: string;
  images?: string[];
  best?: number;
  affinity?: {same:number; shared:number};
  awards?: {title:string; detail:string; people:{name:string; avatar?:number}[]}[];
  unranked?: {name:string; avatar:number}[];
  ranked: {name: string; avatar?:number; ms: number; rounds: number}[];
  duel: { type: 'artist' | 'genre' | 'decade' | 'year'; options: string[]; votes: number[]; winner: string | null } | null;
};

function VoteTimes({ fastest, duel, ranked, unranked = [], awards, best, affinity }: GameStats) {
  const fast = ranked[0]?.ms;
  const slow = ranked[ranked.length - 1]?.ms;
  const rows = [...ranked, ...unranked.map(player => ({...player, ms:null, rounds:0}))];
  if (!rows.length) return null;
  if (rows.length >= 3) return (
    <section className="time-board card awards">
      <h2>Premios de la partida</h2>
      {!awards?.length && <p>No hubo suficientes votos para repartir premios.</p>}
      <ol>{awards?.map(({title,detail,people}) => (
        <li key={title}>
          <div className="award-faces">{people.map((p,i) =>
            <img key={i} src={`/Avatares/${p.avatar ?? 1}.png`} alt="" />)}</div>
          <div><b>{title}</b><strong>{people.map(p=>p.name).join(' · ')}</strong><small>{detail}</small></div>
        </li>
      ))}</ol>
    </section>
  );
  return (
    <section className="time-board card">
      <h2>{rows.length === 1 ? 'Tu partida' : 'Afinidad musical'}</h2>
      {rows.length === 2 && <div>{affinity ? 'Coincidieron en ' + affinity.same + ' de ' + affinity.shared + (affinity.shared === 1 ? ' ronda' : ' rondas') : 'Sin rondas votadas en común'}</div>}
      {duel && fastest && rows.length === 1 && <div className="duel-fastest">
        <img src={fastest.albumArt} alt="" />
        <div><b>Tu voto más rápido</b><strong><TrackText text={fastest.name}/></strong><small>{fastest.artist} · {(fastest.ms/1000).toFixed(2).replace('.', ',')} s</small></div>
      </div>}
      {best != null && <div>Tu voto más rápido · {(best/1000).toFixed(2).replace('.', ',')} s</div>}
      <small>Tiempo medio de voto</small>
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

function DisplaySummary({stats,rounds}:{stats:GameStats;rounds:number}) {
  const voter=stats.ranked[0];
  const player=voter ?? stats.unranked?.[0];
  if (!player) return null;
  const seconds=(ms?:number)=>ms==null ? '—' : (ms/1000).toFixed(2).replace('.',',')+' s';
  return (
    <section className="time-board card display-summary">
      <header>
        <img src={'/Avatares/'+(player.avatar ?? 1)+'.png'} alt="" />
        <div><small>Resumen de la partida</small><h2>{player.name}</h2></div>
      </header>
      <dl>
        <div><dt>Rondas con voto</dt><dd>{voter?.rounds ?? 0} de {rounds}</dd></div>
        <div><dt>Tiempo medio</dt><dd>{seconds(voter?.ms)}</dd></div>
        <div><dt>Voto más rápido</dt><dd>{seconds(stats.fastest?.ms ?? stats.best)}</dd></div>
      </dl>
      {stats.duel && stats.fastest && <div className="duel-fastest">
        <img src={stats.fastest.albumArt} alt="" />
        <div><strong><TrackText text={stats.fastest.name}/></strong><small>{stats.fastest.artist}</small></div>
      </div>}
    </section>
  );
}

interface GameFinishedProps {
  display: boolean;
  stats?: GameStats;
  highlight?: Highlight | null;
  isHost: boolean;
  round: Round | null;
  mode?: GameMode;
  playerCount: number;
  onPlayAgain: () => void;
}

export default function GameFinished({ display, stats, highlight, isHost, round, mode, playerCount, onPlayAgain }: GameFinishedProps) {
  const Mark = mode === 'eliminate' ? X : Check;
  const participants = stats?.unranked ? stats.ranked.length + stats.unranked.length : playerCount;
  const duel = stats?.duel;
  const labels = {artist:'Artista', genre:'Género', year:'Año', decade:'Década'};
  const winner = duel?.winner;
  const images = stats?.images ?? [];
  const solo = participants === 1;
  const speedy = solo ? stats?.fastest : undefined;
  const featured = solo ? speedy : highlight;
  const seconds = speedy ? (speedy.ms / 1000).toFixed(2).replace('.', ',') : '';
  const quickLabel = display ? 'Decisión más rápida' : mode === 'eliminate' ? 'Tu eliminación más rápida' : '¿Tu favorita?';
  const quickTime = display ? (mode === 'eliminate' ? 'Eliminada en ' : 'Salvada en ') + seconds + ' s' : (mode === 'eliminate' ? 'La eliminaste en ' : 'La salvaste en ') + seconds + ' s';
  const fact = stats?.fact && <div className="finale-fact">
      <strong>¿Sabías que…?</strong>
      {stats.fact}
      {stats.source && <a href={stats.source} target="_blank" rel="noopener noreferrer">
        Fuente · {new URL(stats.source).hostname.replace(/^www\./, '')}
      </a>}
    </div>;
  const total = duel?.votes.reduce((sum,n)=>sum+n,0) ?? 0;
  const covers = featured?.albumArt ? [{id:"highlight", albumArt:featured.albumArt}] : round?.songs.filter(song => song.albumArt).slice(0, 2);
  return (
    <section className="finale" data-mode={mode}>
      <div className="final-layout" data-duel={!!duel}>
        <div className="record-summary">
          {duel ? (
            <div className="winner-panel">
              <h2 className="winner-name">{winner ?? duel.options.join(' · ')}</h2>
              {!winner ? (
                <div className="winner-art tie-art">
                  {duel.options.map((option,i)=>
                    <div key={i}>
                      {images[i] && <img src={images[i]} alt={option} onError={e=>{e.currentTarget.hidden=true;}} />}
                      <span>{option}</span>
                    </div>)}
                </div>
              ) : (
              <div className="winner-art" data-many={images.length >= 4}>
                {images.slice(0,images.length >= 4 ? 4 : 1).map((src,i)=>
                  <img key={i} src={src} alt="" onError={e=>{e.currentTarget.hidden=true;}} />)}
                <span>{winner}</span>
              </div>
              )}
              <div className="duel-details">
                <div className="duel-summary">
                  <h2 className="duel-heading">{winner ? labels[duel.type] + (duel.type === 'decade' ? ' ganadora' : ' ganador') : 'Empate en Versus'}</h2>
                  <div className="duel-score">{duel.options.map((option,i)=>
                    <div key={i} data-win={option===winner}><b>{duel.votes[i]}</b>{option}</div>)}</div>
                  {total > 0 && <div className="duel-meter" aria-hidden="true">
                    {duel.votes.map((n,i)=><i key={i} data-win={duel.options[i]===winner} style={{flexGrow:n}} />)}
                  </div>}
                </div>
                {fact}
              </div>
            </div>
          ) : (
          <div className="finale-art" data-featured={!!featured?.albumArt} aria-hidden="true">
            {covers?.map(song => <img key={song.id} src={song.albumArt} alt="" onError={e => { e.currentTarget.hidden = true; }} />)}
            <div className="finale-vinyl"><Mark strokeWidth={3.5} /></div>
          </div>
          )}
          {!duel && featured && (
            <div className="finale-song">
              <span>{speedy ? quickLabel : <>La más votada · {highlight?.votes} {highlight?.votes === 1 ? 'voto' : 'votos'}</>}</span>
              <strong><TrackText text={featured.name}/></strong>
              {featured.artist}
              {speedy && <small>{quickTime}</small>}
            </div>
          )}
          {!duel && fact}
        </div>
        {stats && (display && solo ? <DisplaySummary stats={stats} rounds={round?.roundNumber ?? 0}/>
          : <VoteTimes {...stats} best={speedy ? undefined : stats.best} />)}
      </div>
      <div className="finale-content">
        <div className="finale-stats">
          {round && <span><Layers />{round.roundNumber} {round.roundNumber === 1 ? 'ronda' : 'rondas'}</span>}
          <span><Users />{participants} {participants === 1 ? 'jugador' : 'jugadores'}</span>
        </div>
        {isHost ? (
          <button type="button" className="btn btn--primary btn--lg btn--block" onClick={onPlayAgain}>
            Volver a jugar
          </button>
        ) : (
          <HostWait action="inicie otra partida" />
        )}
      </div>
    </section>
  );
}
