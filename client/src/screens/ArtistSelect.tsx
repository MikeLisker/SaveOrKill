import { useState, useEffect } from 'react';
import { socket } from '../socket';

interface Artist {
  name: string;
  image: string;
}

interface ArtistSelectProps {
  onSelect: (artist: string) => void;
}

export default function ArtistSelect({ onSelect }: ArtistSelectProps) {
  const [topArtists, setTopArtists] = useState<Artist[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Artist[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    socket.emit('get-top-artists', (artists: Artist[]) => {
      setTopArtists(artists);
    });
  }, []);

  // Búsqueda en tiempo real
  useEffect(() => {
    if (searchQuery.length >= 2) {
      setIsSearching(true);
      const timeout = setTimeout(() => {
        socket.emit('search-artists', { query: searchQuery }, (results: Artist[]) => {
          setSearchResults(results);
          setIsSearching(false);
        });
      }, 500); // Debounce de 500ms

      return () => clearTimeout(timeout);
    } else {
      setSearchResults([]);
      setIsSearching(false);
    }
  }, [searchQuery]);

  const displayArtists = searchQuery.length >= 2 ? searchResults : topArtists;

  return (
    <>
      <div className="selector-container">
        <h1 className="selector-title">SELECCIONA UN ARTISTA</h1>

        <input
          type="text"
          placeholder="Buscar artista..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="selector-input"
          aria-label="Buscar artista"
        />

        {isSearching && (
          <div className="loading">Buscando...</div>
        )}

        {displayArtists.length > 0 ? (
          <>
            <p style={{ opacity: 0.7, marginBottom: 'clamp(0.8rem, 2vw, 1.5rem)', textAlign: 'center', fontSize: 'clamp(0.85rem, 2vw, 1rem)' }}>
              {searchQuery.length >= 2 ? `${searchResults.length} resultados` : 'Top 20 artistas populares'}
            </p>
            <div className="artist-grid">
              {displayArtists.map((artist) => (
                <button
                  type="button"
                  key={artist.name}
                  onClick={() => onSelect(artist.name)}
                  className="btn btn--tile"
                >
                  {artist.image && (
                    <img
                      src={artist.image}
                      alt=""
                      aria-hidden="true"
                      width={80}
                      height={80}
                      style={{ borderRadius: '50%' }}
                    />
                  )}
                  <span>{artist.name}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <p style={{ opacity: 0.7, textAlign: 'center', fontSize: 'clamp(0.85rem, 2vw, 1rem)' }}>
            {searchQuery.length >= 2 ? 'No se encontraron artistas' : 'Cargando...'}
          </p>
        )}
      </div>
    </>
  );
}
