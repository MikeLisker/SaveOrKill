import { useEffect, useRef, useState } from 'react';
import { SERVER_URL } from '../socket';

interface SpotifyButtonProps {
  name: string;
  artist: string;
  /**
   * Código ISRC de la grabación. Cuando hay credenciales de Spotify,
   * permite localizar el track EXACTO sin ambigüedades.
   */
  isrc?: string;
  /** `full` = botón con texto; `icon` = botón circular compacto. */
  variant?: 'full' | 'icon';
  className?: string;
}

/** Enlace de búsqueda: sirve de respaldo si no se puede resolver el track. */
function searchFallback(name: string, artist: string) {
  return `https://open.spotify.com/search/${encodeURIComponent(`${name} ${artist}`.trim())}`;
}

/** Cache en memoria compartida entre pantallas (preview → votación → resultados). */
const linkCache = new Map<string, string>();

const SpotifyIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.52 17.34c-.24.36-.66.48-1.02.24-2.82-1.74-6.36-2.10-10.56-1.14-.42.12-.78-.18-.9-.54-.12-.42.18-.78.54-.9 4.56-1.02 8.52-.6 11.64 1.32.42.18.48.66.3 1.02zm1.44-3.30c-.30.42-.84.60-1.26.30-3.24-1.98-8.16-2.58-11.94-1.38-.48.12-1.02-.12-1.14-.60-.12-.48.12-1.02.60-1.14 4.38-1.32 9.78-.66 13.500 1.62.36.18.54.78.24 1.20zm.12-3.36C15.24 8.46 8.82 8.22 5.10 9.36c-.60.18-1.20-.18-1.38-.72-.18-.60.18-1.20.72-1.38 4.32-1.32 11.34-1.02 15.72 1.56.54.30.72 1.02.42 1.56-.30.42-1.02.60-1.50.30z" />
  </svg>
);

/**
 * Abre la canción en Spotify.
 *
 * El enlace exacto se pide al servidor nada más montar. Si el usuario hace
 * clic antes de que llegue, abrimos una pestaña en blanco de forma síncrona
 * —para que el navegador no la bloquee— y la redirigimos en cuanto tenemos
 * la URL definitiva.
 */
export default function SpotifyButton({
  name,
  artist,
  isrc,
  variant = 'full',
  className = '',
}: SpotifyButtonProps) {
  const cacheKey = `${name}::${artist}`;
  const [href, setHref] = useState(() => linkCache.get(cacheKey) ?? searchFallback(name, artist));
  const [resolved, setResolved] = useState(() => linkCache.has(cacheKey));
  const cancelled = useRef(false);

  const endpoint = () => {
    const params = new URLSearchParams({ name, artist: artist || '' });
    if (isrc) params.set('isrc', isrc);
    return `${SERVER_URL}/api/spotify-link?${params.toString()}`;
  };

  useEffect(() => {
    cancelled.current = false;
    const key = `${name}::${artist}`;

    const cachedLink = linkCache.get(key);
    if (cachedLink) {
      setHref(cachedLink);
      setResolved(true);
      return;
    }

    setHref(searchFallback(name, artist));
    setResolved(false);

    fetch(endpoint())
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled.current || !data?.url) return;
        if (data.exact) linkCache.set(key, data.url);
        setHref(data.url);
        setResolved(!!data.exact);
      })
      .catch(() => {
        /* nos quedamos con el enlace de búsqueda */
      });

    return () => {
      cancelled.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, artist, isrc]);

  /**
   * Solo frenamos la propagación para no votar sin querer al pulsar.
   *
   * El resto lo hace el navegador con el <a target="_blank">. Antes se
   * abría una pestaña en blanco y se redirigía después: si el enlace
   * tardaba se veía `about:blank`, y si el navegador bloqueaba el pop-up
   * el código navegaba la PESTAÑA ACTUAL a Spotify, sacando al jugador de
   * la partida. Nada de tocar la ventana actual.
   */
  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
  };

  const label = `Abrir "${name}" de ${artist} en Spotify`;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={handleClick}
      className={`btn btn--spotify ${variant === 'icon' ? 'btn--icon btn--sm' : 'btn--sm'} ${
        resolved ? '' : 'is-resolving'
      } ${className}`.trim()}
      aria-label={label}
      title={resolved ? label : `${label} (buscando el enlace exacto…)`}
    >
      <SpotifyIcon />
      {variant === 'full' && <span>Guardar en Spotify</span>}
    </a>
  );
}
