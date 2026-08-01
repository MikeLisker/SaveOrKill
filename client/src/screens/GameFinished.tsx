import { PartyPopper, RotateCcw, Loader } from 'lucide-react';

interface GameFinishedProps {
  isHost: boolean;
  roomId: string;
  onPlayAgain: () => void;
}

export default function GameFinished({ isHost, onPlayAgain }: GameFinishedProps) {
  return (
    <div className="screen-container">
      <div className="icon-hero">
        <PartyPopper size={72} />
      </div>

      <h1>¡Juego Terminado!</h1>

      <div className="card" style={{ alignItems: 'center', textAlign: 'center' }}>
        <p style={{ marginBottom: 0 }}>Gracias por jugar Save IT / Kill IT</p>

        {isHost ? (
          <button type="button" className="btn btn--primary btn--lg btn--block" onClick={onPlayAgain}>
            <RotateCcw size={20} /> Jugar de Nuevo
          </button>
        ) : (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 'var(--space-sm)',
            opacity: 0.7,
            fontSize: 'clamp(0.8rem, 2vw, 0.95rem)',
          }}>
            <Loader size={20} style={{ animation: 'spin 2s linear infinite' }} />
            Esperando a que el host decida si jugar de nuevo...
          </div>
        )}
      </div>
    </div>
  );
}
