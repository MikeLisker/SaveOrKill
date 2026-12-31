import { useState, useEffect } from 'react';
import AvatarPicker, { avatarCount } from '../components/AvatarPicker';
import { Edit2 } from 'lucide-react';

interface EnterNameProps {
  onSubmit: (name: string, avatar: number, isReconnect?: boolean) => void;
  isReconnect?: boolean;
}

export default function EnterName({ onSubmit, isReconnect = false }: EnterNameProps) {
  const [name, setName] = useState('');
  const [selectedAvatar, setSelectedAvatar] = useState<number>(1);
  const [showAvatarMenu, setShowAvatarMenu] = useState(false);

  // Generar avatar aleatorio al cargar
  useEffect(() => {
    const randomAvatar = Math.floor(Math.random() * avatarCount) + 1;
    setSelectedAvatar(randomAvatar);
  }, []);

  const handleAvatarSelect = (avatarNum: number) => {
    setSelectedAvatar(avatarNum);
    setShowAvatarMenu(false);
  };

  return (
    <>
      <div className="screen-container name-entry">
        <div className="name-avatar">
          <button type="button" aria-label={`Cambiar avatar (actualmente el ${selectedAvatar})`}
            onClick={() => setShowAvatarMenu(true)}>
            <img key={selectedAvatar} src={`/Avatares/${selectedAvatar}.png`} alt={`Avatar ${selectedAvatar}`} />
            <span><Edit2 aria-hidden="true" /></span>
          </button>
          <p>Toca el avatar para cambiarlo</p>
        </div>
        <form onSubmit={e => {
          e.preventDefault();
          if (name.trim()) onSubmit(name, selectedAvatar, isReconnect);
        }}>
          <h1>{isReconnect ? '¿Vuelves a la partida?' : '¿Cuál es tu nombre?'}</h1>
          <input type="text" placeholder="Tu nombre" value={name}
            onChange={e => setName(e.target.value)} maxLength={20}
            autoFocus aria-label="Tu nombre" enterKeyHint="go" />
          <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={!name.trim()}>
            {isReconnect ? 'Reconectar' : 'Continuar'}
          </button>
        </form>
      </div>
      {showAvatarMenu && (
        <AvatarPicker selectedAvatar={selectedAvatar} onSelect={handleAvatarSelect}
          onClose={() => setShowAvatarMenu(false)} />
      )}
    </>
  );
}
