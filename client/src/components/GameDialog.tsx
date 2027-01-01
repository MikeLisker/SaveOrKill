import {useLayoutEffect, useRef, type ReactNode} from 'react';

interface Props {
  title: string;
  kind: 'danger' | 'copy' | 'avatars';
  children: ReactNode;
  onClose: () => void;
}

export default function GameDialog({title, kind, children, onClose}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const selected = dialog.querySelector<HTMLElement>('[aria-pressed=true]');
    selected?.focus();
    dialog.querySelector('textarea')?.select();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className={'game-dialog game-dialog--' + kind}
      aria-label={title} role={kind === 'danger' ? 'alertdialog' : 'dialog'}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="game-panel">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

export function ManualCopy({text, onClose}: {text:string; onClose:()=>void}) {
  const label = text.includes('?room=') ? 'Copiar invitación' : 'Copiar código';
  return <GameDialog kind="copy" title={label} onClose={onClose}>
    <p>Selecciona el texto y elige «Copiar».</p>
    <textarea aria-label={label} readOnly value={text} rows={text.includes('?room=') ? 5 : 1}
      onFocus={e => e.currentTarget.select()} />
    <button type="button" onClick={onClose}>Cerrar</button>
  </GameDialog>;
}
