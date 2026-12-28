/**
 * Estado visual compartido entre GamePlay y el fondo animado.
 *
 * - `mode`: colorea el fondo según lo que está en juego — vivo/verde si se
 *   está SALVANDO, rojizo si se está ELIMINANDO, neutro fuera de partida.
 * - variación por canción: como no tenemos el BPM real de las canciones
 *   (Deezer/iTunes no lo dan), generamos una velocidad y un desplazamiento
 *   de patrón DETERMINISTAS a partir del id de la canción, para que cada
 *   canción se sienta distinta en vez de repetir siempre el mismo pulso.
 */

export type VisualGameMode = 'idle' | 'save' | 'eliminate';

let mode: VisualGameMode = 'idle';
let songSpeed = 1;
let songSeed = 0;

export function setVisualMode(next: VisualGameMode): void {
  mode = next;
}

export function getVisualMode(): VisualGameMode {
  return mode;
}

function hashString(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) {
    h = (h * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/** Llamar cuando arranca una canción nueva (preview o repetición). */
export function setCurrentSong(songId: string | null | undefined): void {
  if (!songId) return;
  const h = hashString(songId);
  songSpeed = 0.65 + (h % 1000) / 1000; // ~0.65x - 1.65x
  songSeed = ((h >> 10) % 1000) / 1000; // 0..1, desplaza el patrón de ruido
}

export function getSongVariation(): { speed: number; seed: number } {
  return { speed: songSpeed, seed: songSeed };
}
