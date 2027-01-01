import { setPreviewVolume } from '../previewVolume';
import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { ChevronLeft, Volume1, Volume2, VolumeX } from 'lucide-react';

interface HeaderProps {
  onBack?: () => void;
  showBackButton?: boolean;
  children?: React.ReactNode;
  showVolume?: boolean;
}

const VOLUME_KEY = 'musicVolume';
const MUTE_KEY = 'musicMuted';
const LONG_PRESS_MS = 350;

export default function Header({ children, onBack, showBackButton = true, showVolume = true }: HeaderProps) {
  const [volume, setVolume] = useState(() => {
    const saved = localStorage.getItem(VOLUME_KEY);
    const parsed = saved ? parseInt(saved, 10) : NaN;
    return Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : 100;
  });
  const [isMuted, setIsMuted] = useState(() => localStorage.getItem(MUTE_KEY) === 'true');
  const [showBar, setShowBar] = useState(false);

  const [deviceVolume, setDeviceVolume] = useState(false);
  useEffect(() => {
    const onOutput = (event: Event) => setDeviceVolume((event as CustomEvent<boolean>).detail);
    window.addEventListener('preview-native-volume', onOutput);
    return () => window.removeEventListener('preview-native-volume', onOutput);
  }, []);

  const lastAudible = useRef(volume || 10);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<number | null>(null);
  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    const header = wrapper?.parentElement;
    if (!wrapper || !header) return;
    const neighbor = header.querySelector('.round-heading span') ?? wrapper.previousElementSibling;
    function measure() {
      if(neighbor instanceof HTMLElement && neighbor.matches('.round-heading span')){
        const width=neighbor.parentElement!.clientWidth;
        neighbor.style.setProperty('--fit',String(Math.min(1,width/Math.max(1,neighbor.offsetWidth))));
      }
      const gap = wrapper!.getBoundingClientRect().left - (neighbor?.getBoundingClientRect().right ?? 0);
      // Reserva 10 px frente al botón y 14 px junto al título.
      wrapper!.dataset.below = String(gap < 136);
      wrapper!.style.setProperty('--slider-width', (gap < 136 ? 150 : Math.min(168, Math.floor(gap - 24))) + 'px');
    }
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(header);
    if (neighbor) observer?.observe(neighbor);
    if (neighbor?.matches('.round-heading span')) observer?.observe(neighbor.parentElement!);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [children, showVolume, showBackButton]);

  const hasHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  useLayoutEffect(() => {
    document.querySelectorAll('audio').forEach(audio =>
      setPreviewVolume(audio, isMuted ? 0 : volume / 100));
    localStorage.setItem(VOLUME_KEY, volume.toString());
    localStorage.setItem(MUTE_KEY, isMuted ? 'true' : 'false');
  }, [volume, isMuted]);

  // Cerrar la barra al tocar fuera o con Escape.
  useEffect(() => {
    if (!showBar) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) setShowBar(false);
    };
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && setShowBar(false);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showBar]);

  useEffect(() => {
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      if (pressTimer.current) window.clearTimeout(pressTimer.current);
    };
  }, []);

  const openBar = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    setShowBar(true);
  };
  const scheduleHide = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setShowBar(false), 350);
  };

  // Móvil: mantener pulsado abre la barra en vez de silenciar.
  const startPress = () => {
    longPressed.current = false;
    if (hasHover()) return;
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      openBar();
    }, LONG_PRESS_MS);
  };
  const endPress = () => {
    if (pressTimer.current) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  const handleClick = () => {
    if (longPressed.current) {
      longPressed.current = false; // venimos de abrir la barra: no silenciar
      return;
    }
    // Primer toque: mostrar la barra para elegir el volumen (antes silenciaba
    // directo, así que en móvil —sin hover— nunca se veía el control).
    // Con la barra ya abierta, un segundo toque sobre el icono silencia.
    if (!showBar) {
      openBar();
      return;
    }
    if (volume === 0) {
      setVolume(lastAudible.current);
      setIsMuted(false);
    } else setIsMuted(m => !m);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value, 10);
    if (value > 0) lastAudible.current = value;
    setVolume(value);
    if (value > 0 && isMuted) setIsMuted(false); // mover la barra reactiva el sonido
  };

  const silenced = isMuted || volume === 0;
  const Icon = silenced ? VolumeX : volume < 50 ? Volume1 : Volume2;

  return (
    <header className="header-bar" data-volume-open={showBar}>
      {showBackButton && onBack ? (
        <button type="button" onClick={onBack} className="btn back-btn" aria-label="Volver">
          <ChevronLeft size={26} />
        </button>
      ) : (
        <div aria-hidden="true" style={{ width: 'var(--tap)' }} />
      )}

      {children}

      {/* Sonido: clic en el icono silencia. La barra de volumen aparece al
          pasar el ratón (escritorio) o al mantener pulsado (móvil). */}
      {!showVolume ? <div ref={wrapperRef} aria-hidden="true" style={{width:"var(--tap)",flexShrink:0}} /> : (
        <div
          ref={wrapperRef}
          className="sound"
          onMouseEnter={() => hasHover() && openBar()}
          onMouseLeave={() => hasHover() && scheduleHide()}
        >
          <button
            type="button"
            onClick={handleClick}
            onPointerDown={startPress}
            onPointerUp={endPress}
            onPointerCancel={endPress}
            className={`btn sound-btn ${silenced ? 'is-muted' : ''}`}
            aria-expanded={showBar}
            aria-label={!showBar ? 'Volumen' : silenced ? 'Activar sonido' : 'Silenciar'}
            aria-pressed={silenced}
          >
            <Icon size={22} />
          </button>

          <div className="sound__bar" aria-hidden={!showBar}>
            <input
              type="range" tabIndex={showBar ? 0 : -1}
              min="0"
              max="100"
              step="1"
              value={isMuted ? 0 : volume}
              onChange={handleVolumeChange}
              className={`sound__range ${silenced ? 'is-muted' : ''}`}
              style={{ ['--pct' as string]: `${isMuted ? 0 : volume}%` }}
              aria-label={deviceVolume ? "Volumen. Usa los botones del dispositivo para esta canción." : "Volumen"}
              aria-valuetext={silenced ? 'Silenciado' : `${volume} por ciento`}
            />
          </div>
        </div>
      )}
    </header>
  );
}

export function RoundHeading({ mode, title }: { mode: 'save' | 'eliminate'; title?: string }) {
  const label = title ?? (mode === 'save' ? 'Salva una canción' : 'Elimina una canción');
  return (
    <h1 className="round-heading" data-mode={mode} aria-live="polite" aria-atomic="true">
      <span key={label}>{label}</span>
    </h1>
  );
}
