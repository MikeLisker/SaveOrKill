import GameDialog from './GameDialog';
import { Check } from 'lucide-react';

export const avatarCount = 16;

interface Props {
  selectedAvatar: number;
  onSelect: (avatar: number) => void;
  onClose: () => void;
}

export default function AvatarPicker({ selectedAvatar, onSelect, onClose }: Props) {
  return (
    <GameDialog kind="avatars" title="Elige tu avatar" onClose={onClose}>
      <button type="button" className="avatar-close" aria-label="Cerrar" onClick={onClose}>×</button>
        <div className="avatar-grid">
          {Array.from({ length: avatarCount }, (_, i) => i + 1).map((avatarNum) => (
            <button
              type="button"
              key={avatarNum}
              onClick={() => onSelect(avatarNum)}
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
    </GameDialog>
  );
}
