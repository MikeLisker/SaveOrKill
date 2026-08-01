# Desplegar Save IT / Kill IT — gratis

## Por qué Vercel solo no sirve

El `vercel.json` de este repo compila **únicamente** la carpeta `client`:

```json
"buildCommand": "cd client && npm run build",
"outputDirectory": "client/dist"
```

Eso produce un sitio estático. Pero el juego necesita un **servidor de sockets
permanente** para las salas, y Vercel no mantiene conexiones WebSocket abiertas.

Síntoma exacto: la web carga, "Crear Nueva Sala" funciona, metes el nombre…
y no pasa nada. El `create-room` se emite al vacío.

---

## Opción recomendada: Render (gratis, sin tarjeta)

Un único servicio sirve la web **y** los sockets, así que el cliente se conecta
al mismo dominio y no hay que configurar ninguna URL.

### Pasos

1. Sube el repo a GitHub.
2. Entra en <https://render.com> y crea una cuenta (no pide tarjeta).
3. **New → Blueprint**, elige tu repositorio.
   Render leerá el `render.yaml` de la raíz y lo configurará solo.
4. Deploy. Tarda unos minutos la primera vez.
5. Te da una URL tipo `https://saveorkill.onrender.com`. Esa es la que
   compartes con tus amigos.

Si prefieres hacerlo a mano (**New → Web Service**), usa exactamente esto:

- **Build Command:**
  ```
  npm install --prefix client && npm run build --prefix client && npm install --prefix server && npm run build --prefix server
  ```
- **Start Command:**
  ```
  node server/dist/index.js
  ```
- **Environment:** `NODE_ENV=production`
- **NO** definas `PORT`: Render inyecta el suyo y el servidor ya lo respeta.

### La pega del plan gratuito

El servicio **se duerme tras ~15 minutos sin visitas** y tarda **unos 50
segundos en despertar**. O sea: el primero que entre a jugar verá la página
en blanco un rato. A partir de ahí va fluido.

Truco: abre la URL un minuto antes de convocar a la gente.

---

## Alternativa para jugar YA: túnel desde tu PC

Sin desplegar nada, gratis y **sin esperas de arranque**. Lo único: tu
ordenador tiene que estar encendido mientras jugáis.

```bash
# 1. Compila y arranca el servidor de producción
npm install --prefix client && npm run build --prefix client
npm install --prefix server && npm run build --prefix server
NODE_ENV=production PORT=3001 node server/dist/index.js

# 2. En otra terminal, abre un túnel público (Cloudflare, gratis)
npx cloudflared tunnel --url http://localhost:3001
```

Cloudflare te devuelve una URL `https://algo.trycloudflare.com`. Compártela.
Funciona con WebSockets y no pide cuenta.

---

## Si insistes en Vercel para el cliente

Entonces el servidor tiene que estar en otro sitio (Render, por ejemplo) y hay
que decirle al cliente dónde está **al compilar**. En Vercel, añade la variable
de entorno:

```
VITE_SERVER_URL = https://tu-servidor.onrender.com
```

Sin eso, el cliente busca los sockets en el propio dominio de Vercel y no
encuentra nada.

---

## Comprobar que ha ido bien

- `https://tu-url/health` debe devolver `{"status":"ok"}`.
- Abre la web: si arriba sale **"Sin conexión con el servidor"**, el cliente no
  está llegando al backend (revisa `VITE_SERVER_URL` o si el servicio está
  despierto).
- Crea una sala y ábrela en otra pestaña con el código: deben verse los dos
  jugadores en el lobby.

---

## Jugar en la misma red (sin desplegar)

Con el servidor de desarrollo funcionando, tus amigos pueden entrar desde el
móvil usando la IP de tu PC:

```
http://192.168.x.x:5173
```

El cliente deduce el servidor del mismo hostname, así que funciona sin tocar
nada. Ambos dispositivos tienen que estar en el mismo wifi.
