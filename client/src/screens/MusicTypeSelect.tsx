import type { MusicSelectionType } from '../types';
import Header from '../components/Header';
import { Music, Mic, Calendar, Clock, Swords } from 'lucide-react';

interface MusicTypeSelectProps {
  onSelect: (type: MusicSelectionType) => void;
  onBack?: () => void;
}

export default function MusicTypeSelect({ onSelect, onBack }: MusicTypeSelectProps) {
  const options = [
    { type: 'genre', label: 'POR GÉNERO', icon: <Music /> },
    { type: 'artist', label: 'POR ARTISTA', icon: <Mic /> },
    { type: 'year', label: 'POR AÑO', icon: <Calendar /> },
    { type: 'decade', label: 'POR DÉCADA', icon: <Clock /> },
    { type: 'versus', label: 'VERSUS', icon: <Swords /> },
  ] as const;

  return (
    <div className="screen-container">
      <Header onBack={onBack} showBackButton={!!onBack} />
      
      <h1>SELECCIÓN DE MÚSICA</h1>
      
      <div className="grid">
        {options.map((opt) => (
          <button
            type="button"
            key={opt.type}
            className="btn btn--tile"
            onClick={() => onSelect(opt.type)}
          >
            <span className="btn__icon">{opt.icon}</span>
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

