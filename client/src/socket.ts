import { io, Socket } from 'socket.io-client';

/**
 * URL del servidor de juego.
 *
 * Clave para el multijugador: se deriva SIEMPRE del hostname por el que se
 * accede a la página. Si se fijara "localhost", cualquier amigo que abriera
 * http://192.168.x.x:5173 intentaría conectarse a su propio ordenador y la
 * partida no avanzaría nunca.
 */
const getServerUrl = () => {
  const { hostname, origin, protocol } = window.location;

  // Escape hatch para casos raros (túnel, dominio distinto, etc.).
  const explicit = import.meta.env?.VITE_SERVER_URL;
  if (explicit) return explicit;

  // En desarrollo el cliente (Vite) y el servidor viven en puertos distintos.
  // Mantenemos el hostname y solo cambiamos el puerto, así funciona igual
  // desde localhost que desde cualquier IP de la red local.
  if (import.meta.env?.DEV) {
    const port = import.meta.env?.VITE_SERVER_PORT || '3001';
    return `${protocol}//${hostname}:${port}`;
  }

  // En producción asumimos que el mismo servidor sirve la web y los sockets
  // (despliegue en Railway/Render con el Dockerfile del repo).
  //
  // OJO: si publicas SOLO el cliente como sitio estático (p. ej. Vercel con
  // el vercel.json de este repo, que compila client/ y nada más), aquí NO
  // hay servidor de sockets y la partida no arrancará nunca. En ese caso
  // define VITE_SERVER_URL con la URL del backend al compilar:
  //   VITE_SERVER_URL=https://tu-servidor.up.railway.app npm run build
  return origin;
};

/** Base del servidor, para llamadas REST (p.ej. /api/spotify-link). */
export const SERVER_URL = getServerUrl();

export const socket: Socket = io(SERVER_URL, {
  // En los túneles, una petición HTTP inicial puede devolver el aviso del
  // proveedor. Abrir WebSocket directamente y conservar polling de respaldo.
  transports: ['websocket', 'polling'],
  tryAllTransports: true,
  autoConnect: true,
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 10000,
  reconnectionAttempts: Infinity,
});
