import {ArrowRight, Monitor, User} from 'lucide-react';
import './Configure.css';
import './HostChoice.css';

interface Props {
  display: boolean;
  setDisplay: (display:boolean)=>void;
  onSelect: (display:boolean)=>void;
}

export default function HostChoice({display,setDisplay,onSelect}:Props) {
  return <section className="configurator v2 host-choice" data-step="0">
    <h1>¿Cómo quieres jugar?</h1>
    <article className="wizard">
      <div className="rules" role="group" aria-label="Tipo de anfitrión">
        <button type="button" className={'rule'+(!display?' on':'')} aria-pressed={!display} onClick={()=>setDisplay(false)}>
          <User aria-hidden="true"/><span>Jugador</span>
        </button>
        <button type="button" className={'rule'+(display?' on':'')} aria-pressed={display} onClick={()=>setDisplay(true)}>
          <Monitor aria-hidden="true"/><span>Pantalla principal</span>
        </button>
      </div>
      <p aria-live="polite">{display
        ? 'Dirige la partida desde esta pantalla y únete como jugador desde tu celular.'
        : 'Juega con los demás y controla el ritmo de la partida.'}</p>
      <button type="button" className="primary" onClick={()=>onSelect(display)}>Continuar <ArrowRight/></button>
    </article>
  </section>;
}
