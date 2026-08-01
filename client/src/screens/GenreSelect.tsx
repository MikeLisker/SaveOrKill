import { useState, useEffect } from 'react';
import { socket } from '../socket';

interface GenreSelectProps {
  onSelect: (genre: string) => void;
}

export default function GenreSelect({ onSelect }: GenreSelectProps) {
  const [topGenres, setTopGenres] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<string[]>([]);

  useEffect(() => {
    socket.emit('get-top-genres', (genres: string[]) => {
      setTopGenres(genres);
    });
  }, []);

  // Búsqueda en tiempo real
  useEffect(() => {
    if (searchQuery) {
      socket.emit('search-genres', { query: searchQuery }, (results: string[]) => {
        setSearchResults(results);
      });
    } else {
      setSearchResults([]);
    }
  }, [searchQuery]);

  const displayGenres = searchQuery ? searchResults : topGenres;

  return (
    <>
      <div className="selector-container">
        <h1 className="selector-title">SELECCIONA UN GÉNERO</h1>
        <input
          type="text"
          placeholder="Buscar género..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="selector-input"
          aria-label="Buscar género musical"
        />

        {displayGenres.length > 0 ? (
          <>
            <p className="selector-subtitle" style={{ opacity: 0.7, textAlign: 'center' }}>
              {searchQuery ? `${searchResults.length} resultados` : 'Top 20 géneros populares'}
            </p>
            <div className="selector-grid">
              {displayGenres.map((genre) => (
                <button
                  type="button"
                  key={genre}
                  onClick={() => onSelect(genre)}
                  className="btn btn--tile"
                  style={{ textTransform: 'capitalize' }}
                >
                  {genre}
                </button>
              ))}
            </div>
          </>
        ) : (
          <p style={{ opacity: 0.7, textAlign: 'center' }}>
            {searchQuery ? 'No se encontraron géneros' : 'Cargando...'}
          </p>
        )}
      </div>
    </>
  );
}
