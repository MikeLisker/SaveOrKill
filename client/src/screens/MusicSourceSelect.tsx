import { Youtube, Music } from 'lucide-react';

interface MusicSourceSelectProps {
  onSelect: (source: 'spotify' | 'youtube') => void;
}

export default function MusicSourceSelect({ onSelect }: MusicSourceSelectProps) {
  return (
    <>
      <h1>Selecciona la Fuente de Música</h1>
      <p style={{ opacity: 0.8, marginBottom: '40px' }}>
        Elige de dónde quieres obtener la música para el juego
      </p>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
          gap: 'var(--space-md)',
          maxWidth: '800px',
          margin: '0 auto',
          width: '100%',
        }}
      >
        <button
          type="button"
          onClick={() => onSelect('youtube')}
          className="btn btn--tile"
          style={{ alignItems: 'center', padding: 'var(--space-lg)' }}
        >
          <Youtube size={48} color="var(--color-principal)" aria-hidden="true" />
          <span style={{ fontFamily: 'var(--font-title)', fontSize: '1.5rem', letterSpacing: '1px' }}>YouTube</span>
          <span style={{ opacity: 0.75, fontSize: '0.85rem', fontWeight: 400, lineHeight: 1.5 }}>
            Totalmente gratuito · Sin cuenta premium · Gran variedad · Clips de 7 s
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('spotify')}
          className="btn btn--tile"
          style={{ alignItems: 'center', padding: 'var(--space-lg)' }}
        >
          <Music size={48} color="var(--color-principal)" aria-hidden="true" />
          <span style={{ fontFamily: 'var(--font-title)', fontSize: '1.5rem', letterSpacing: '1px' }}>Spotify</span>
          <span style={{ opacity: 0.75, fontSize: '0.85rem', fontWeight: 400, lineHeight: 1.5 }}>
            Previews de 30 s · Requiere credenciales · Catálogo oficial · Metadatos precisos
          </span>
        </button>
      </div>
    </>
  );
}
