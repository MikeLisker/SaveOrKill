import { useEffect, useState } from 'react';
import { socket } from './socket';

export interface Artist { name: string; image: string }

// Respuestas tardías de búsquedas anteriores no deben reemplazar la consulta actual.
export function useCatalogSearch<T extends Artist | string>(
  kind: 'artists' | 'genres', query: string, enabled = true, limit?: number, delay = 500,
) {
  const [results, setResults] = useState<T[]>([]);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const active = enabled && query.length >= (kind === 'artists' ? 2 : 1);
    setResults([]);
    setSearching(active);
    if (!active) return;
    let current = true;
    const timer = window.setTimeout(() => {
      socket.timeout(9000).emit('search-' + kind, { query }, (error: unknown, data: T[]) => {
        if (!current) return;
        setResults(error ? [] : data.slice(0, limit));
        setSearching(false);
      });
    }, delay);
    return () => { current = false; window.clearTimeout(timer); };
  }, [kind, query, enabled, limit, delay]);
  return [results, searching] as const;
}
