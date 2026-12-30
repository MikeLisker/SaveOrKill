import AvatarPicker from '../components/AvatarPicker';
import type { Room } from '../types';
import { Users, Copy, Edit2, Crown, Play, Loader, Wand2 } from 'lucide-react';
import { socket } from '../socket';
import React from 'react';

interface LobbyProps {
  myId?: string;
  room: Room;
  isHost: boolean;
  onStartGame: () => void;
}

// En la red local por HTTP, Clipboard API puede no estar disponible.
function copyDuringGesture(text: string) {
  let written = false;
  const copy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', text);
    written = true;
  };
  document.addEventListener('copy', copy);
  try {
    return document.execCommand('copy') && written;
  } catch {
    return false;
  } finally {
    document.removeEventListener('copy', copy);
  }
}

export default function Lobby({ myId, room, isHost, onStartGame }: LobbyProps) {
  const [editing, setEditing] = React.useState(false);
  const me = room.players.find(player => player.id === (myId ?? socket.id));
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const copied = copyState === 'copied';
  const [transferringHost, setTransferringHost] = React.useState(false);

  // El enlace cambia con el archivo compilado para evitar HTML antiguo en caché.
  const build = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src.match(/index-([\w-]+)\.js/)?.[1];
  const invitation = 'Save or Kill es un juego de salvar o eliminar canciones. ¡Juguemos!\n' + window.location.origin + '?room=' + room.id + (build ? '&v=' + build : '');
  React.useEffect(() => {
    if (copyState === 'idle') return;
    const timeout = window.setTimeout(() => setCopyState('idle'), 2000);
    return () => window.clearTimeout(timeout);
  }, [copyState]);

  const copyRoomLink = async () => {
    try {
      await navigator.clipboard.writeText(invitation);
      setCopyState('copied');
    } catch {
      setCopyState(copyDuringGesture(invitation) ? 'copied' : 'failed');
    }
  };

  const handleTransferHost = (newHostId: string) => {
    socket.emit('transfer-host', { roomId: room.id, newHostId });
    setTransferringHost(false);
  };

  return (
    <div className="screen-container">
      {editing && me && (
        <AvatarPicker selectedAvatar={me.avatar} onClose={() => setEditing(false)}
          onSelect={avatar => {
            if (avatar !== me.avatar) socket.emit('change-avatar', { roomId: room.id, avatar });
            setEditing(false);
          }} />
      )}
      <div style={{ width: '100%', marginBottom: 'clamp(0.6rem, 0.8vw, 0.8rem)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 'clamp(0.8rem, 1.2vw, 1rem)' }}>
          <h2 style={{ fontSize: 'clamp(1.1rem, 3.2vh + 0.8vw, 2rem)', margin: 0, display: 'flex', alignItems: 'center', gap: 'clamp(8px, 1.6vh + 1vw, 15px)' }}>
            <Users size={28} color="var(--color-principal)" /> JUGADORES <span style={{ opacity: 0.5, fontSize: 'clamp(0.95rem, 2.4vh + 0.6vw, 1.5rem)' }}>({room.players.length})</span>
          </h2>
        </div>

        <div className="players-grid" data-count={room.players.length} style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: 'var(--space-sm)',
          maxWidth: '100%',
          margin: '0 auto var(--space-sm)'
        }}>
          {room.players.map((player) => (
            <div 
              key={player.id} 
              onClick={() => {
                if (transferringHost && isHost && !player.isHost) {
                  handleTransferHost(player.id);
                }
              }}
              style={{
                background: 'rgba(255,255,255,0.05)',
                border: player.isHost ? '2px solid var(--color-principal)' : transferringHost && isHost && !player.isHost ? '2px solid var(--color-principal)' : '1px solid rgba(255,255,255,0.1)',
                borderRadius: 'clamp(12px, 2vw, 16px)',
                padding: 'clamp(0.7rem, 1.5vw, 1rem)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                position: 'relative',
                boxShadow: player.isHost ? '0 0 20px rgba(128, 22, 199, 0.3)' : transferringHost && isHost && !player.isHost ? '0 0 15px rgba(255, 215, 0, 0.3)' : 'none',
                transition: 'all 0.3s',
                cursor: transferringHost && isHost && !player.isHost ? 'pointer' : 'default',
                opacity: transferringHost && !player.isHost && isHost ? 1 : transferringHost && isHost ? 0.5 : 1
              }}>
              {player.isHost && (
                <div style={{ position: 'absolute', top: 'clamp(-18px, -2vw, -12px)', background: '#1E1921', padding: 'clamp(1px, 0.3vw, 2px) clamp(6px, 1vw, 8px)', borderRadius: 'clamp(10px, 1.5vw, 12px)' }}>
                  <Crown size={16} color="#FFD700" fill="#FFD700" />
                </div>
              )}
              <div style={{
                width: 'clamp(38px, 8vh + 2vw, 90px)', height: 'clamp(38px, 8vh + 2vw, 90px)',
                background: player.isHost ? 'var(--color-principal)' : 'rgba(128, 22, 199, 0.2)',
                borderRadius: '50%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                marginBottom: 'clamp(0.6rem, 1.5vw, 1rem)',
                fontSize: 'clamp(1.2rem, 3vw, 1.8rem)',
                fontWeight: 'bold',
                position: 'relative'
              }}>
                {player === me && !transferringHost && (
                  <button type="button" className="lobby-avatar-edit" aria-label="Cambiar mi avatar"
                    onClick={() => setEditing(true)}>
                    <span><Edit2 size={18} color="white" aria-hidden="true" /></span>
                  </button>
                )}
                <img key={player.avatar}
                  src={`/Avatares/${player.avatar}.png`}
                  alt={player.name}
                  style={{
                    width: '100%',
                    height: '100%',
                    borderRadius: '50%', objectFit: 'cover'
                  }}
                />
              </div>
              <span style={{ fontWeight: 700, fontSize: 'clamp(0.8rem, 2vw, 1.1rem)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                {player.name}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="card" style={{ alignItems: 'center', textAlign: 'center', marginBottom: 'var(--space-md)', padding: 'var(--space-sm)', background: 'transparent', border: 'none', boxShadow: 'none' }}>
        <p className="text-small" style={{ marginBottom: 'clamp(0.3rem, 1vw, 0.5rem)', fontSize: 'clamp(0.7rem, 1.5vw, 0.9rem)', opacity: 0.7 }}>SALA DE JUEGO</p>
        <h1 style={{ marginBottom: 'var(--space-md)', fontSize: 'clamp(1.3rem, 4vh + 1vw, 2.5rem)', letterSpacing: 'clamp(2px, 1vw, 6px)' }}>
          {room.id}
        </h1>
        
        <button
          type="button"
          onClick={copyRoomLink}
          aria-live="polite"
          className={`btn ${copied ? 'btn--save' : 'btn--secondary'} btn--sm`}
          style={{ width: 'auto' }}
        >
          {copied ? 'Mensaje copiado' : copyState === 'failed' ? 'No se pudo copiar' : <><Copy size={16} /> Copiar enlace</>}
        </button>
      </div>

      <div style={{ marginTop: 'var(--space-sm)' }}>
        {isHost ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)' }}>
            {transferringHost && (
              <div style={{ 
                background: 'rgba(255, 215, 0, 0.1)', 
                border: '1px solid rgba(255, 215, 0, 0.5)', 
                borderRadius: 'clamp(10px, 1.5vw, 14px)',
                padding: 'clamp(0.8rem, 1.2vw, 1rem)',
                textAlign: 'center',
                fontSize: 'clamp(0.7rem, 1.5vw, 0.9rem)'
              }}>
                Haz clic en un jugador para transferirle el anfitrión
              </div>
            )}
            {/* Acción principal: solo una por pantalla, en rosa */}
            <button
              type="button"
              className="btn btn--primary btn--lg btn--block"
              onClick={onStartGame}
              disabled={room.players.length < 1}
            >
              <Play size={24} fill="currentColor" /> CONFIGURAR PARTIDA
            </button>
            {/* Acción secundaria: contorno neutro, no compite con la anterior */}
            <button
              type="button"
              className="btn btn--secondary btn--block"
              onClick={() => setTransferringHost(!transferringHost)}
              aria-pressed={transferringHost}
            >
              <Wand2 size={20} /> {transferringHost ? 'CANCELAR' : 'CEDER ANFITRIÓN'}
            </button>
          </div>
        ) : (
          <div className="card" style={{ background: 'rgba(128, 22, 199, 0.1)', border: '1px solid var(--color-principal)', marginTop: 'clamp(1rem, 2vw, 1.5rem)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'clamp(0.6rem, 1.5vw, 1rem)' }}>
              <Loader color="#fff" size={24} className="spin" style={{ animation: 'spin 2s linear infinite' }} />
              <div>
                <h3 style={{ margin: 0, fontSize: 'clamp(0.8rem, 2.5vw, 1.1rem)', textAlign: 'left' }}>ESPERANDO AL HOST</h3>
                <p style={{ margin: 0, fontSize: 'clamp(0.6rem, 1.5vw, 0.8rem)', textAlign: 'left', opacity: 0.7 }}>El anfitrión está configurando la partida...</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
