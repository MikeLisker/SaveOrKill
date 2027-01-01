import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import PreviewBars from '../components/PreviewBars';

export default function ServerWait({reconnecting=false,waitingDisplay=false}:{reconnecting?:boolean;waitingDisplay?:boolean}) {
  const panel = useRef<HTMLDialogElement>(null);
  const [slow, setSlow] = useState(false);

  useLayoutEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 45000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <dialog ref={panel} className="server-wait" aria-labelledby="server-title"
      onCancel={event => event.preventDefault()}>
      <img src="/Logo/Logo Save or Kill.svg" alt="Save or Kill" />
      <div role="status">
        <h1 id="server-title">{waitingDisplay ? 'Partida en pausa' : reconnecting ? 'Reconectando…' : slow ? 'Seguimos intentando conectar' : 'Ya casi estamos'}</h1>
        {(!reconnecting || slow) && <p>{waitingDisplay ? 'Esperando a la pantalla principal…' : slow ? 'Comprueba tu conexión. Volveremos a intentarlo automáticamente.' : 'Estamos preparando el juego para ti.'}</p>}
      </div>
      <div className="wait-wave" aria-hidden="true"><PreviewBars/><PreviewBars/></div>
    </dialog>
  );
}
