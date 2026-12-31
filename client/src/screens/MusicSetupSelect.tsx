import { useState } from 'react';
import type { GameMode, MusicSelectionType } from '../types';
import { Music, Mic, Calendar, Clock, Swords, ArrowRight, Minus, Plus } from 'lucide-react';

interface MusicSetupSelectProps {
  mode: GameMode;
  onSelectType: (type: MusicSelectionType, songsPerRound?: number, totalRounds?: number, yearRange?: {start: number; end: number}, decadeRange?: {start: number; end: number}) => void;
}

export default function MusicSetupSelect({ mode, onSelectType }: MusicSetupSelectProps) {
  const [selectedType, setSelectedType] = useState<MusicSelectionType | null>(null);
  const [songCount, setSongCount] = useState(3);
  const [requestedRounds, setTotalRounds] = useState(10);
  const [startYear, setStartYear] = useState(2011);
  const [endYear, setEndYear] = useState(2025);
  const [startDecade, setStartDecade] = useState(1990);
  const [endDecade, setEndDecade] = useState(2020);
  const MIN_ROUNDS = 1;
  const count = selectedType === 'versus' ? 2 : songCount;
  const MAX_ROUNDS = count >= 5 ? 10 : count >= 3 ? 15 : 20;
  const totalRounds = Math.min(requestedRounds, MAX_ROUNDS);
  const MIN_YEAR = 1960;
  const MAX_YEAR = 2025;
  const MIN_DECADE = 1960;
  const MAX_DECADE = 2020;

  const typeOptions = [
    { type: 'genre' as const, label: 'POR GÉNERO', icon: <Music /> },
    { type: 'artist' as const, label: 'POR ARTISTA', icon: <Mic /> },
    { type: 'year' as const, label: 'POR AÑO', icon: <Calendar /> },
    { type: 'decade' as const, label: 'POR DÉCADA', icon: <Clock /> },
    { type: 'versus' as const, label: 'VERSUS', icon: <Swords /> },
  ] as const;

  const explanations: Record<MusicSelectionType, string> = {
    genre: 'Elige un género y juega con los éxitos de distintos artistas.',
    artist: 'Elige un artista y descubre tanto sus éxitos como canciones de sus álbumes.',
    year: 'Juega una ronda por año, desde el primero que elijas hasta el último.',
    decade: 'Cada ronda recorre una década, de la más antigua a la más reciente.',
    versus: 'Enfrenta dos artistas, géneros, años o décadas. Gana quien reciba ' +
      (mode === 'eliminate' ? 'menos votos para eliminar.' : 'más votos para salvar.')
  };

  const handleConfirm = () => {
    if (selectedType) {
      const finalSongCount = selectedType === 'versus' ? 2 : songCount;
      const finalRounds = (selectedType === 'year' || selectedType === 'decade') ? undefined : totalRounds;
      
      if (selectedType === 'year') {
        onSelectType(selectedType, finalSongCount, finalRounds, { start: startYear, end: endYear });
      } else if (selectedType === 'decade') {
        onSelectType(selectedType, finalSongCount, finalRounds, undefined, { start: startDecade, end: endDecade });
      } else {
        onSelectType(selectedType, finalSongCount, finalRounds);
      }
    }
  };

  const byYear = selectedType === 'year';
  const byPeriod = byYear || selectedType === 'decade';
  const start = byYear ? startYear : startDecade;
  const end = byYear ? endYear : endDecade;
  const step = byYear ? 1 : 10;
  const first = byYear ? MIN_YEAR : MIN_DECADE;
  const last = byYear ? MAX_YEAR : MAX_DECADE;
  const rounds = byPeriod ? (end - start) / step + 1 : totalRounds;

  const percent = (value: number) => (value - first) * 100 / (last - first) + '%';

  return (
    <section className="screen-container setup">
      <h1>Configura tu partida</h1>
      <div className="setup-panel">
        <div className="setup-sources">
          <p className="mode-help" aria-live="polite">
            {selectedType ? explanations[selectedType] : mode === 'eliminate'
              ? 'En cada ronda, vota por la canción que quieres eliminar.'
              : 'En cada ronda, vota por la canción que quieres salvar.'}
          </p>
          <div className="setup-options">
            {typeOptions.map(({ type, label, icon }) => (
              <button className="btn btn--tile" key={type} type="button" aria-pressed={selectedType === type}
                onClick={() => setSelectedType(type)}>
                <span className="btn__icon">{icon}</span>{label}
              </button>
            ))}
          </div>
        </div>
        {selectedType && <div className="setup-settings card">
          {byPeriod ? (
            <div>
              <h2 className="setup-label">{byYear ? 'Años' : 'Décadas'}</h2>
              <div className="period-values">
                <strong>{start}{!byYear && 's'}</strong>
                <span>{rounds} {rounds === 1 ? 'ronda' : 'rondas'}</span>
                <strong>{end}{!byYear && 's'}</strong>
              </div>
              <div className="period-range">
                <div className="period-track">
                  <div style={{left: percent(start), right: percent(last - end + first)}} />
                </div>
                <input type="range" aria-label={byYear ? 'Año inicial' : 'Década inicial'}
                  min={first} max={last} step={step} value={start}
                  onChange={e => {
                    const value=Math.min(end,Number(e.target.value));
                    if(byYear){ setStartYear(value); setEndYear(Math.min(endYear,value+MAX_ROUNDS-1)); }
                    else setStartDecade(value);
                  }} />
                <input type="range" aria-label={byYear ? 'Año final' : 'Década final'}
                  min={first} max={last} step={step} value={end}
                  onChange={e => {
                    const value=Math.max(start,Number(e.target.value));
                    if(byYear){ setEndYear(value); setStartYear(Math.max(startYear,value-MAX_ROUNDS+1)); }
                    else setEndDecade(value);
                  }} />
              </div>
            </div>
          ) : (
            <div>
              <h2 className="setup-label"><label htmlFor="rounds">Rondas · Máx. {MAX_ROUNDS}</label></h2>
              <strong className="round-value">{totalRounds}</strong>
              <div className="setup-rounds">
                <button type="button" className="btn btn--primary" aria-label="Una ronda menos" disabled={totalRounds === MIN_ROUNDS}
                  onClick={() => setTotalRounds(totalRounds - 1)}><Minus /></button>
                <input id="rounds" type="range" min={MIN_ROUNDS} max={MAX_ROUNDS} value={totalRounds}
                  style={{ '--pct': (totalRounds - MIN_ROUNDS) * 100 / (MAX_ROUNDS - MIN_ROUNDS) + '%' } as React.CSSProperties}
                  onChange={e => setTotalRounds(Number(e.target.value))} />
                <button type="button" className="btn btn--primary" aria-label="Una ronda más" disabled={totalRounds === MAX_ROUNDS}
                  onClick={() => setTotalRounds(totalRounds + 1)}><Plus /></button>
              </div>
            </div>
          )}
          <div role="group" aria-label="Canciones por ronda">
            <h2 className="setup-label">Canciones por ronda</h2>
            {selectedType === 'versus' ? (
              <div className="setup-duel"><Swords /> Una canción de cada lado</div>
            ) : (
              <div className="setup-count">
                {[2, 3, 4, 5, 6].map(n => (
                  <button className="btn btn--tile" type="button" key={n} aria-pressed={songCount === n} onClick={() => {
                    setSongCount(n);
                    const cap = n >= 5 ? 10 : n >= 3 ? 15 : 20;
                    setStartYear(Math.max(startYear,endYear-cap+1));
                  }}>{n}</button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="btn btn--primary btn--lg setup-next" onClick={handleConfirm} disabled={!selectedType}>
            {byPeriod ? 'Empezar partida' : 'Continuar'} <ArrowRight />
          </button>
        </div>}
      </div>
    </section>
  );
}
