import {QRCodeSVG} from 'qrcode.react';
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

import {ManualCopy} from '../components/GameDialog';
import {copyText} from '../copyText';

export default function Lobby({ myId, room, isHost, onStartGame }: LobbyProps) {
  const [editing, setEditing] = React.useState(false);
  const me = room.players.find(player => player.id === (myId ?? socket.id));
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const copied = copyState === 'copied';
  const [transferringHost, setTransferringHost] = React.useState(false);

  // El enlace cambia con el archivo compilado para evitar HTML antiguo en caché.
  const build = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src.match(/index-([\w-]+)\.js/)?.[1];
  const display=!!room.displayId && isHost;
  const invitation = 'Save or Kill es un juego de salvar o eliminar canciones. ¡Juguemos!\n' + window.location.origin + '?room=' + room.id + (build ? '&v=' + build : '');
  React.useEffect(() => {
    if (copyState !== 'copied') return;
    const timeout = window.setTimeout(() => setCopyState('idle'), 2000);
    return () => window.clearTimeout(timeout);
  }, [copyState]);

  const copyRoomLink = async () => {
    setCopyState(await copyText(invitation) ? 'copied' : 'failed');
  };

  const handleTransferHost = (newHostId: string) => {
    socket.emit('transfer-host', { roomId: room.id, newHostId });
    setTransferringHost(false);
  };

  return (
    <div className="screen-container lobby" data-display={display}>
      {copyState === 'failed' && <ManualCopy text={invitation} onClose={() => setCopyState('idle')} />}
      {editing && me && (
        <AvatarPicker selectedAvatar={me.avatar} onClose={() => setEditing(false)}
          onSelect={avatar => {
            if (avatar !== me.avatar) socket.emit('change-avatar', { roomId: room.id, avatar });
            setEditing(false);
          }} />
      )}
      <section className="lobby-players">
        <h2><Users color="var(--color-principal)" /> Jugadores <span>({room.players.length})</span></h2>
        {display && !room.players.length && <p className="empty-display">Escanea el código QR con tu celular para unirte.</p>}
        {room.displayId && !display && <p className="empty-display">Escucha en la pantalla principal y vota aquí.</p>}
        <div className="players-grid" data-count={room.players.length}>
          {room.players.map((player) => (
            <div 
              className="lobby-player" data-host={player.isHost} key={player.id} 
              onClick={() => {
                if (transferringHost && isHost && !player.isHost) {
                  handleTransferHost(player.id);
                }
              }}
              style={transferringHost && isHost ? player.isHost ? {opacity:.5} :
                {cursor:'pointer',borderColor:'var(--color-principal)',boxShadow:'0 0 15px #ffd70044'} : undefined}
            >
              {player.isHost && <div className="lobby-crown"><Crown size={16} color="#FFD700" fill="#FFD700" /></div>}
              <div className="lobby-face">
                {player === me && !transferringHost && (
                  <button type="button" className="lobby-avatar-edit" aria-label="Cambiar mi avatar"
                    onClick={() => setEditing(true)}>
                    <span><Edit2 size={18} color="white" aria-hidden="true" /></span>
                  </button>
                )}
                <img src={`/Avatares/${player.avatar}.png`} alt="" />
              </div>
              <b title={player.name}>{player.name}</b>
            </div>
          ))}
        </div>
      </section>
      <section className="lobby-panel">
        {display && <QRCodeSVG className="room-qr" size={240} marginSize={4} level="M" value={invitation.split('\n')[1]} title="Escanea para unirte a la sala"/>}
        <p>SALA DE JUEGO</p>
        <h1>{room.id}</h1>
        <button
          type="button"
          onClick={copyRoomLink}
          aria-live="polite"
          className={`btn ${copied ? 'btn--save' : 'btn--secondary'} btn--sm`}
          style={{ width: 'auto' }}
        >
          {copied ? 'Mensaje copiado' : <><Copy size={16} /> Copiar enlace</>}
        </button>
        {isHost ? (
          <div className="lobby-actions">
            {transferringHost && <span className="lobby-transfer">Elige al nuevo anfitrión</span>}
            {/* Acción principal: solo una por pantalla, en rosa */}
            <button
              type="button"
              className="btn btn--primary btn--lg btn--block"
              onClick={onStartGame}
              disabled={room.players.length < 1}
            >
              <Play size={24} fill="currentColor" /> CONFIGURAR PARTIDA
            </button>
            {!room.displayId &&
            <button
              type="button"
              className="btn btn--secondary btn--block"
              onClick={() => setTransferringHost(!transferringHost)}
              aria-pressed={transferringHost}
            >
              <Wand2 size={20} /> {transferringHost ? 'CANCELAR' : 'CEDER ANFITRIÓN'}
            </button>}
          </div>
        ) : (
          <div className="card" style={{ background: 'rgba(128, 22, 199, 0.1)', border: '1px solid var(--color-principal)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'clamp(0.6rem, 1.5vw, 1rem)' }}>
              <Loader color="#fff" size={24} className="spin" style={{ animation: 'spin 2s linear infinite' }} />
              <div>
                <h3 style={{ margin: 0, fontSize: 'clamp(0.8rem, 2.5vw, 1.1rem)', textAlign: 'left' }}>ESPERANDO AL HOST</h3>
                <p style={{ margin: 0, fontSize: 'clamp(0.6rem, 1.5vw, 0.8rem)', textAlign: 'left', opacity: 0.7 }}>El anfitrión está configurando la partida...</p>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
