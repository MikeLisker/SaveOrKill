import { useEffect, useState } from 'react';
import { Hourglass } from 'lucide-react';

interface WaitingForRoundProps {
  year?: string;
  roundNumber: number;
  totalRounds: number;
}

/**
 * Nota: esta pantalla usaba clases de Tailwind, que este proyecto no tiene
 * instalado — se renderizaba completamente sin estilos. Reescrita con el
 * sistema de estilos real de la app.
 */
export default function WaitingForRound({ year, roundNumber, totalRounds }: WaitingForRoundProps) {
  const [dots, setDots] = useState('');

  useEffect(() => {
    const interval = setInterval(() => {
      setDots(prev => (prev.length < 3 ? prev + '.' : ''));
    }, 500);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="screen-container">

      <div className="icon-hero">
        <Hourglass size={64} />
      </div>

      <h1>Espera un Momento</h1>
      <p>Te reconectaste durante esta ronda</p>

      <div className="card" style={{ alignItems: 'center', textAlign: 'center' }}>
        <div style={{ fontSize: 'clamp(1rem, 3vw, 1.25rem)', fontWeight: 600 }}>
          {roundNumber >= totalRounds ? 'Esperando el resultado final' : 'Esperando a la siguiente ronda'}{dots}
        </div>

        <div style={{
          display: 'inline-flex',
          alignSelf: 'center',
          padding: 'var(--space-2xs) var(--space-md)',
          borderRadius: 'var(--radius-pill)',
          background: 'rgba(128, 22, 199, 0.18)',
          border: '1px solid var(--color-principal)',
          fontFamily: 'var(--font-bold)',
          fontWeight: 700,
          fontSize: 'clamp(0.8rem, 2vw, 0.95rem)',
        }}>
          {year ? 'Año ' + year : 'Ronda ' + roundNumber + ' de ' + totalRounds}
        </div>

        <p style={{ margin: 0, fontSize: 'clamp(0.78rem, 2vw, 0.9rem)' }}>
          {roundNumber >= totalRounds ? 'Esta es la última ronda. Verás el resumen cuando termine la partida.' : 'Entrarás automáticamente cuando el anfitrión inicie la próxima ronda.'}
        </p>
      </div>

      {/* Puntos de carga */}
      <div style={{ display: 'flex', justifyContent: 'center', gap: 'var(--space-xs)', marginTop: 'var(--space-lg)' }}>
        {[0, 0.2, 0.4].map((delay) => (
          <span
            key={delay}
            style={{
              width: 10,
              height: 10,
              borderRadius: '50%',
              background: 'var(--color-principal)',
              animation: 'pulse 1.2s ease-in-out infinite',
              animationDelay: `${delay}s`,
            }}
          />
        ))}
      </div>
    </div>
  );
}
