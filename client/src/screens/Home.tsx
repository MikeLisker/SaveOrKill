import { useState } from 'react';
import { Play, Users } from 'lucide-react';

interface HomeProps {
  onAction: (action: 'create' | 'join', roomId?: string) => void;
}

export default function Home({ onAction }: HomeProps) {
  const [roomId, setRoomId] = useState('');

  return (
    <div className="screen-container">
      <div className="icon-hero">
        <img src="/Logo/Logo Save or Kill.svg" alt="Save or Kill" style={{ width: 'clamp(150px, 34vh + 8vw, 620px)', height: 'auto' }} />
      </div>
      
      
      <p>Bienvenido al juego musical definitivo.</p>

      <div className="card">
        <button type="button" className="btn btn--primary btn--lg btn--block" onClick={() => onAction('create')}>
          <Play size={20} /> Crear Nueva Sala
        </button>

        <div style={{ position: 'relative', margin: 'var(--space-2xs) 0', textAlign: 'center' }}>
          <span className="text-small">O UNITE A UNA EXISTENTE</span>
        </div>

        <form
          className="grid-2"
          style={{ gridTemplateColumns: '2fr 1fr' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (roomId.length === 6) onAction('join', roomId);
          }}
        >
          <input
            type="text"
            placeholder="CÓDIGO"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value.toUpperCase())}
            maxLength={6}
            aria-label="Código de sala de 6 caracteres"
            autoComplete="off"
            autoCapitalize="characters"
            style={{ letterSpacing: '4px', textTransform: 'uppercase' }}
          />
          <button
            type="submit"
            className="btn btn--secondary"
            disabled={roomId.length !== 6}
          >
            <Users size={20} /> Unirse
          </button>
        </form>
      </div>
    </div>
  );
}
