import type { GameMode } from '../types';

interface GameModeSelectProps {
  onSelect: (mode: GameMode) => void;
}

export default function GameModeSelect({ onSelect }: GameModeSelectProps) {
  return (
    <div className="screen-container">
      <h1>MODO DE JUEGO</h1>
      <p style={{ fontSize: '1.3rem', marginBottom: '3rem' }}>Elige el destino de las canciones</p>
      
      <div className="mode-grid">
        <button type="button" className="btn btn--save btn--hero" onClick={() => onSelect('save')}>
          <img src="/iconos/Save-it.svg" alt="" aria-hidden="true" width={64} height={64} />
          SAVE IT
        </button>

        <button type="button" className="btn btn--kill btn--hero" onClick={() => onSelect('eliminate')}>
          <img src="/iconos/Kill-it.svg" alt="" aria-hidden="true" width={64} height={64} />
          KILL IT
        </button>
      </div>
    </div>
  );
}
