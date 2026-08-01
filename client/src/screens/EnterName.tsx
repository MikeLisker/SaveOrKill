import { useState, useEffect } from 'react';
import { Edit2, Check } from 'lucide-react';

interface EnterNameProps {
  onSubmit: (name: string, avatar: number, isReconnect?: boolean) => void;
  isReconnect?: boolean;
}

export default function EnterName({ onSubmit, isReconnect = false }: EnterNameProps) {
  const [name, setName] = useState('');
  const [selectedAvatar, setSelectedAvatar] = useState<number>(1);
  const [showAvatarMenu, setShowAvatarMenu] = useState(false);
  const [hoveredOver, setHoveredOver] = useState(false);

  const avatarCount = 16;

  // Generar avatar aleatorio al cargar
  useEffect(() => {
    const randomAvatar = Math.floor(Math.random() * avatarCount) + 1;
    setSelectedAvatar(randomAvatar);
  }, []);

  // Cerrar el selector de avatar con Escape
  useEffect(() => {
    if (!showAvatarMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAvatarMenu(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showAvatarMenu]);

  const handleAvatarSelect = (avatarNum: number) => {
    setSelectedAvatar(avatarNum);
    setShowAvatarMenu(false);
  };

  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, width: '100%', padding: 'var(--space-md)' }}>
        <h1>{isReconnect ? '¿Vuelves a la partida?' : '¿Cuál es tu nombre?'}</h1>
        <div style={{ maxWidth: '600px', margin: '0 auto', width: '100%' }}>

          {/* Avatar Preview with Change Button */}
          <div style={{ textAlign: 'center', marginBottom: 'var(--space-lg)', position: 'relative' }}>
            <button
              type="button"
              onMouseEnter={() => setHoveredOver(true)}
              onMouseLeave={() => setHoveredOver(false)}
              aria-label={`Cambiar avatar (actualmente el ${selectedAvatar})`}
              style={{
                position: 'relative',
                display: 'inline-block',
                cursor: 'pointer',
                padding: 0,
                border: 'none',
                background: 'transparent',
                width: 'auto',
                minHeight: 0,
              }}
              onClick={() => setShowAvatarMenu(true)}
            >
              <div
                style={{
                  width: 'clamp(64px, 13vh + 5vw, 150px)',
                  height: 'clamp(64px, 13vh + 5vw, 150px)',
                  borderRadius: '50%',
                  backgroundColor: '#f5f5f5',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  position: 'relative'
                }}
              >
                <img
                  src={`/Avatares/${selectedAvatar}.png`}
                  alt={`Avatar ${selectedAvatar}`}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover'
                  }}
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = 'none';
                    const parent = (e.target as HTMLImageElement).parentElement;
                    if (parent) {
                      parent.style.backgroundColor = `hsl(${selectedAvatar * 22.5}, 70%, 60%)`;
                      const fallback = document.createElement('div');
                      fallback.textContent = selectedAvatar.toString();
                      fallback.style.fontSize = '64px';
                      fallback.style.fontWeight = 'bold';
                      fallback.style.color = '#fff';
                      fallback.style.textShadow = '0 2px 4px rgba(0,0,0,0.3)';
                      parent.appendChild(fallback);
                    }
                  }}
                />
              </div>

              {/* Indicador de "editar": SIEMPRE visible.
                  Antes solo aparecía con :hover, así que en móvil no había
                  ninguna pista de que el avatar se pudiera cambiar. */}
              <div
                style={{
                  position: 'absolute',
                  bottom: '4px',
                  right: '4px',
                  backgroundColor: 'var(--color-principal)',
                  borderRadius: '50%',
                  width: '36px',
                  height: '36px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 2px 10px rgba(245, 66, 203, 0.5)',
                  border: '2px solid var(--color-bg)',
                  transform: hoveredOver ? 'scale(1.12)' : 'scale(1)',
                  transition: 'transform 0.2s ease',
                }}
              >
                <Edit2 size={18} color="white" />
              </div>
            </button>

            <p style={{ margin: 'var(--space-sm) 0 0', fontSize: '0.9rem' }}>
              ¡Este eres tú! Toca el avatar para cambiarlo
            </p>
          </div>

          {/* Avatar Selection Modal */}
          {showAvatarMenu && (
            <div
              className="modal-backdrop"
              role="presentation"
              onClick={() => setShowAvatarMenu(false)}
            >
              <div
                className="modal modal--wide"
                role="dialog"
                aria-modal="true"
                aria-label="Elige tu avatar"
                onClick={(e) => e.stopPropagation()}
              >
                <h2 className="modal__title">Elige tu Avatar</h2>

                <div className="avatar-grid">
                  {Array.from({ length: avatarCount }, (_, i) => i + 1).map((avatarNum) => (
                    <button
                      type="button"
                      key={avatarNum}
                      onClick={() => handleAvatarSelect(avatarNum)}
                      aria-label={`Avatar ${avatarNum}`}
                      aria-pressed={selectedAvatar === avatarNum}
                      className={`avatar-option ${selectedAvatar === avatarNum ? 'is-selected' : ''}`}
                    >
                      <img
                        src={`/Avatares/${avatarNum}.png`}
                        alt={`Avatar ${avatarNum}`}
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none';
                          const parent = (e.target as HTMLImageElement).parentElement;
                          if (parent) {
                            parent.style.backgroundColor = `hsl(${avatarNum * 22.5}, 70%, 50%)`;
                            const fallback = document.createElement('div');
                            fallback.textContent = avatarNum.toString();
                            fallback.style.fontSize = '32px';
                            fallback.style.fontWeight = 'bold';
                            fallback.style.color = '#fff';
                            fallback.style.textShadow = '0 2px 4px rgba(0,0,0,0.3)';
                            parent.appendChild(fallback);
                          }
                        }}
                      />
                      {selectedAvatar === avatarNum && (
                        <span className="avatar-option__check" aria-hidden="true">
                          <Check size={14} strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Un <form> para que Enter envíe: antes había que apuntar al botón */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim().length > 0) onSubmit(name, selectedAvatar, isReconnect);
            }}
          >
            <input
              type="text"
              placeholder="Tu nombre"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={20}
              autoFocus
              aria-label="Tu nombre"
              enterKeyHint="go"
              style={{ marginBottom: 'var(--space-lg)' }}
            />

            <button
              type="submit"
              className="btn btn--primary btn--lg btn--block"
              disabled={name.trim().length === 0}
            >
              {isReconnect ? 'Reconectar' : 'Continuar'}
            </button>
          </form>
        </div>
      </div>
    </>
  );
}
